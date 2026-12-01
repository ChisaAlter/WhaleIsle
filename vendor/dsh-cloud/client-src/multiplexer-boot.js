/**
 * Browser-side cloud-multiplexer bootstrap bridge (`multiplexer-boot.js`).
 *
 * When Wisle Cloud is signed in and `proxyBaseUrl` is ready, initializes and
 * dynamically updates `createWisleCloudMultiplexer` on `window.__DSH_TRANSPORT__`
 * and `window.__DSH_FILE_UPLOAD__`.
 * Enforces `deviceState` tombstone/foreign/broken/canConnect isolation, and
 * performs zero mutations in signed-out desktop or pure local `dsh web`.
 */

import muxPkg from '../../../src/shared/cloud-multiplexer/index.js';
import { isDeviceBlocked, normalizeDeviceState, resolveCloudBridge } from './cloud-store.js';

const { createWisleCloudMultiplexer, decodeCloudId } = muxPkg;

/**
 * Strip trailing slashes from an origin / proxy base URL.
 * @param {string} url
 * @returns {string}
 */
function trimTrailingSlashes(url) {
  return String(url || '').replace(/\/+$/, '');
}

/**
 * Resolve active Space ID fallback from state.
 * @param {Record<string, any>} state
 */
function pickSpaceId(state) {
  if (state.activeSpaceId) return state.activeSpaceId;
  const first = Array.isArray(state.spaces) ? state.spaces[0] : null;
  return first?.spaceId || first?.id || '';
}

/**
 * Resolve local device ID for `cloud-local-target` routing.
 * @param {Record<string, any>} state
 */
function pickLocalDeviceId(state) {
  if (state.deviceState?.deviceId) return state.deviceState.deviceId;
  const localDev = Array.isArray(state.devices)
    ? state.devices.find((d) => Boolean(d?.isCurrent || d?.current))
    : null;
  return localDev?.deviceId || localDev?.id || 'local-desktop';
}

/**
 * Resolve multiplexer `session/create` & `workspace/create` execution target
 * from the active cloud UI state.
 * @param {() => Record<string, any>} getState
 */
export function createTargetResolver(getState) {
  return () => {
    const state = getState();
    const target = state.executionTarget;
    if (!state.signedIn || !state.proxyBaseUrl || isDeviceBlocked(state) || target === 'local') {
      return { backend: 'local', mode: 'local' };
    }
    const spaceId = pickSpaceId(state);
    if (!spaceId) {
      return { backend: 'local', mode: 'local' };
    }
    if (target === 'cloud-local-target') {
      return {
        backend: 'cloud',
        spaceId,
        mode: 'local-target',
        executionTarget: {
          kind: 'local-daemon',
          deviceId: pickLocalDeviceId(state),
        },
      };
    }
    return { backend: 'cloud', spaceId, mode: 'sandbox' };
  };
}

/**
 * Parse SSE lines (`data: {...}\n\n`) from a fetch ReadableStream into async frames.
 * @param {ReadableStream<Uint8Array>} body
 * @param {AbortSignal} signal
 */
async function* readSseFrames(body, signal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (!signal?.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx = buffer.indexOf('\n\n');
      while (idx !== -1) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const data = chunk
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('');
        if (data) {
          yield JSON.parse(data);
        }
        idx = buffer.indexOf('\n\n');
      }
    }
  } finally {
    await reader.cancel().catch(() => { /* stream already closed */ });
  }
}

/**
 * Build a lightweight browser HTTP+SSE backend descriptor pointed at `${proxyBaseUrl}/spaces/${spaceId}`
 * or local `/api` fallback. Never transmits cloud tokens from browser memory.
 * @param {{ spaceId: string | null, baseUrl: string, isAvailable: () => boolean, fetchImpl?: typeof fetch }} params
 */
export function createHttpBackendDescriptor({ spaceId, baseUrl, isAvailable, fetchImpl = globalThis.fetch }) {
  const root = trimTrailingSlashes(baseUrl);
  const apiFetch = typeof fetchImpl === 'function' ? fetchImpl.bind(globalThis) : null;

  return {
    spaceId,
    isAvailable,
    fetch(input, init) {
      if (!apiFetch) return Promise.reject(new Error('fetch is unavailable'));
      const raw = typeof input === 'string' ? input : String(input || '');
      const clean = raw.replace(/^\/+/, '');
      const url = root ? `${root}/${clean}` : `/${clean}`;
      return apiFetch(url, { ...init, credentials: 'omit' });
    },
    rpc: {
      async call(channel, endpoint, payload, opts) {
        if (!apiFetch) return { ok: false, error: { message: 'fetch is unavailable' } };
        const cleanEndpoint = String(endpoint || '').replace(/^\/+/, '');
        const base = trimTrailingSlashes(String(channel || '/api'));
        const url = root ? `${root}${base.startsWith('/') ? base : `/${base}`}/${cleanEndpoint}` : `${base}/${cleanEndpoint}`;
        const res = await apiFetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload === undefined ? {} : payload),
          credentials: 'omit',
          signal: opts?.signal,
        });
        return res.json();
      },
      open(channel, endpoint, payload, signal) {
        return (async function* streamGenerator() {
          if (!apiFetch) return;
          const cleanEndpoint = String(endpoint || '').replace(/^\/+/, '');
          const base = trimTrailingSlashes(String(channel || '/api'));
          const url = root ? `${root}${base.startsWith('/') ? base : `/${base}`}/${cleanEndpoint}` : `${base}/${cleanEndpoint}`;
          const res = await apiFetch(url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'text/event-stream',
            },
            body: JSON.stringify(payload === undefined ? {} : payload),
            credentials: 'omit',
            signal,
          });
          if (!res.ok || !res.body) {
            throw new Error(`Stream ${cleanEndpoint} failed (${res.status})`);
          }
          yield* readSseFrames(res.body, signal);
        }());
      },
    },
  };
}

/**
 * Wrap pre-existing window transport hooks as a multiplexer local backend descriptor.
 * @param {any} originalTransport
 * @param {any} originalFileUpload
 * @param {typeof fetch} [fetchImpl]
 */
function buildLocalBackend(originalTransport, originalFileUpload, fetchImpl) {
  const fallback = createHttpBackendDescriptor({
    spaceId: null,
    baseUrl: '',
    isAvailable: () => true,
    fetchImpl,
  });
  return {
    isAvailable: () => true,
    fetch: originalFileUpload && typeof originalFileUpload.fetch === 'function'
      ? originalFileUpload.fetch.bind(originalFileUpload)
      : fallback.fetch,
    rpc: originalTransport && originalTransport.rpc
      ? originalTransport.rpc
      : fallback.rpc,
  };
}

/**
 * Build cloud backend descriptors from current cloud state.
 * @param {Record<string, any>} state
 * @param {() => Record<string, any>} readState
 * @param {((spaceId: string, state: Record<string, any>) => any)} [customFactory]
 */
function buildCloudBackends(state, readState, customFactory) {
  if (!state.signedIn || !state.proxyBaseUrl) return [];
  const spaceIds = new Set();
  if (typeof state.activeSpaceId === 'string' && state.activeSpaceId) {
    spaceIds.add(state.activeSpaceId);
  }
  for (const sp of Array.isArray(state.spaces) ? state.spaces : []) {
    const id = typeof sp === 'string' ? sp : (sp?.spaceId || sp?.id);
    if (typeof id === 'string' && id) spaceIds.add(id);
  }
  const baseRoot = trimTrailingSlashes(state.proxyBaseUrl);
  const descriptors = [];
  for (const spaceId of spaceIds) {
    if (typeof customFactory === 'function') {
      descriptors.push(customFactory(spaceId, state));
    } else {
      descriptors.push(createHttpBackendDescriptor({
        spaceId,
        baseUrl: `${baseRoot}/spaces/${encodeURIComponent(spaceId)}`,
        isAvailable: () => {
          const cur = readState();
          return Boolean(
            cur.signedIn
            && cur.proxyBaseUrl
            && !isDeviceBlocked(cur)
          );
        },
      }));
    }
  }
  return descriptors;
}

/**
 * Restore or clear window transport globals to their exact pre-bootstrap values.
 * @param {any} win
 * @param {{ hadTransport: boolean, transport: any, hadFileUpload: boolean, fileUpload: any }} snapshot
 */
function restoreWindowGlobals(win, snapshot) {
  if (!win) return;
  if (snapshot.hadTransport) win.__DSH_TRANSPORT__ = snapshot.transport;
  else delete win.__DSH_TRANSPORT__;
  if (snapshot.hadFileUpload) win.__DSH_FILE_UPLOAD__ = snapshot.fileUpload;
  else delete win.__DSH_FILE_UPLOAD__;
}

/**
 * Bootstrap and maintain `createWisleCloudMultiplexer` on `window.__DSH_TRANSPORT__`
 * and `window.__DSH_FILE_UPLOAD__`.
 * @param {{
 *   cloudApi?: any,
 *   cloudStore?: any,
 *   connection?: { reconnect?: () => void } | null,
 *   getConnection?: () => ({ reconnect?: () => void } | null | undefined),
 *   windowObj?: any,
 *   createLocalBackend?: (origTransport: any, origUpload: any) => any,
 *   createCloudBackend?: (spaceId: string, state: Record<string, any>) => any,
 *   fetchImpl?: typeof fetch,
 * }} [options]
 */
export function bootstrapCloudMultiplexer(options = {}) {
  const win = options.windowObj ?? (typeof globalThis !== 'undefined' ? /** @type {any} */ (globalThis).window : null);
  const cloudApi = resolveCloudBridge(options.cloudApi);
  const store = options.cloudStore || null;

  if (!cloudApi) {
    return {
      isActive: () => false,
      getMux: () => null,
      sync: async () => false,
      dispose: () => {},
    };
  }

  const original = {
    hadTransport: Boolean(win && Object.prototype.hasOwnProperty.call(win, '__DSH_TRANSPORT__')),
    transport: win ? win.__DSH_TRANSPORT__ : undefined,
    hadFileUpload: Boolean(win && Object.prototype.hasOwnProperty.call(win, '__DSH_FILE_UPLOAD__')),
    fileUpload: win ? win.__DSH_FILE_UPLOAD__ : undefined,
  };

  let latestState = store ? store.getSnapshot() : { signedIn: false, proxyBaseUrl: null, deviceState: normalizeDeviceState('unpaired') };
  let mux = null;
  let attachedSignature = '';
  let disposed = false;
  /** @type {(() => void) | null} */
  let offCloud = null;

  const getEffectiveState = () => (store ? store.getSnapshot() : latestState);

  const triggerReconnect = () => {
    const conn = (typeof options.getConnection === 'function' ? options.getConnection() : null) || options.connection || null;
    if (conn && typeof conn.reconnect === 'function') {
      try {
        conn.reconnect();
      } catch {
        /* Keep transport switch resilient if connection loop has not started yet. */
      }
    }
  };

  const computeSignature = (state) => {
    const spaces = Array.isArray(state.spaces) ? state.spaces : [];
    const spaceIds = Array.from(new Set([
      typeof state.activeSpaceId === 'string' ? state.activeSpaceId : '',
      ...spaces.map((sp) => (typeof sp === 'string' ? sp : (sp?.spaceId || sp?.id || ''))),
    ].filter(Boolean)));
    return `${state.activeSpaceId || ''}|${trimTrailingSlashes(state.proxyBaseUrl)}|${spaceIds.join(',')}`;
  };

  const attachMux = (state) => {
    const cloudList = buildCloudBackends(state, getEffectiveState, options.createCloudBackend);
    const primary = cloudList[0] || null;
    if (!mux) {
      const localBackend = typeof options.createLocalBackend === 'function'
        ? options.createLocalBackend(original.transport, original.fileUpload)
        : buildLocalBackend(original.transport, original.fileUpload, options.fetchImpl);
      mux = createWisleCloudMultiplexer({
        local: localBackend,
        cloud: primary,
        clouds: cloudList,
        targetResolver: createTargetResolver(getEffectiveState),
      });
      if (win) {
        const muxRpc = mux.transport.rpc;
        const wrappedRpc = {
          call: async (channel, endpoint, payload, callOpts) => {
            const response = await muxRpc.call(channel, endpoint, payload, callOpts);
            if (
              endpoint === 'session/create'
              && response?.ok
              && response?.value?.sessionId
              && store
            ) {
              const mode = response.value.targetMode === 'local-target'
                ? 'cloud-local-target'
                : (decodeCloudId(response.value.sessionId) ? 'cloud-sandbox' : 'local');
              store.recordSessionTarget(response.value.sessionId, mode);
            }
            return response;
          },
          open: (channel, endpoint, payload, signal) => muxRpc.open(channel, endpoint, payload, signal),
        };
        win.__DSH_TRANSPORT__ = { ...(original.transport || {}), rpc: wrappedRpc };
        win.__DSH_FILE_UPLOAD__ = mux.fileUpload;
      }
      return;
    }
    mux.setCloud(primary, cloudList);
  };

  const detachMux = () => {
    if (!mux) return false;
    mux.dispose();
    mux = null;
    attachedSignature = '';
    restoreWindowGlobals(win, original);
    return true;
  };

  const applyState = (rawState) => {
    if (disposed || !rawState || typeof rawState !== 'object') return false;
    latestState = {
      ...latestState,
      ...rawState,
      deviceState: rawState.deviceState !== undefined
        ? normalizeDeviceState(rawState.deviceState, latestState.deviceState)
        : latestState.deviceState,
    };
    const ready = Boolean(
      latestState.signedIn
      && typeof latestState.proxyBaseUrl === 'string'
      && latestState.proxyBaseUrl.trim() !== ''
      && !isDeviceBlocked(latestState)
    );
    if (!ready) {
      if (detachMux()) triggerReconnect();
      return false;
    }
    const wasActive = mux !== null;
    const prevSignature = attachedSignature;
    const nextSignature = computeSignature(latestState);
    attachMux(latestState);
    attachedSignature = nextSignature;
    if (!wasActive || prevSignature !== nextSignature) {
      triggerReconnect();
    }
    return true;
  };

  const sync = async () => {
    try {
      const raw = await cloudApi.getState();
      return applyState(raw);
    } catch {
      /* Preserve local transport on failed state probe. */
      return false;
    }
  };

  if (typeof cloudApi.onStateChanged === 'function') {
    const unsub = cloudApi.onStateChanged((nextState) => {
      applyState(nextState);
    });
    offCloud = typeof unsub === 'function' ? unsub : null;
  }

  return {
    isActive: () => mux !== null,
    getMux: () => mux,
    applyState,
    sync,
    dispose: () => {
      disposed = true;
      if (offCloud) {
        offCloud();
        offCloud = null;
      }
      detachMux();
    },
  };
}
