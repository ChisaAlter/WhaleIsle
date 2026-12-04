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
import {
  isDeviceBlocked,
  isRoutableRemoteDevice,
  normalizeDeviceState,
  resolveCloudBridge,
} from './cloud-store.js';
import {
  createHarnessRpcBackend,
  trimTrailingSlashes,
} from './harness-rpc-backend.js';

const { createWisleCloudMultiplexer, decodeCloudId } = muxPkg;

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
 * Resolve target device ID for `cloud-local-target` routing.
 * Prefers an explicitly selected remote device when present.
 * @param {Record<string, any>} state
 */
function pickLocalDeviceId(state) {
  if (typeof state.targetDeviceId === 'string' && state.targetDeviceId.trim()) {
    return state.targetDeviceId.trim();
  }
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
function createTargetResolver(getState, getCreateOverride) {
  return (ctx) => {
    const override = typeof getCreateOverride === 'function' ? getCreateOverride(ctx) : null;
    if (override) {
      return override;
    }
    if (ctx?.inferredTarget?.backend === 'local') {
      return { backend: 'local', mode: 'local' };
    }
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
      const targetId = typeof state.targetDeviceId === 'string' ? state.targetDeviceId.trim() : '';
      if (targetId && !isRoutableRemoteDevice(state, targetId)) {
        return { backend: 'local', mode: 'local' };
      }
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
 * Build a Harness HTTP + `/api/remote.mux` WS backend descriptor.
 * Defaults to `credentials: 'omit'` + `wisle.v1` when `spaceId` is set, and `credentials: 'include'` for local fallback.
 * @param {{
 *   spaceId: string | null,
 *   baseUrl: string,
 *   credentials?: 'include' | 'omit' | 'same-origin',
 *   wsProtocols?: string[],
 *   isAvailable: () => boolean,
 *   fetchImpl?: typeof fetch,
 *   wsFactory?: (url: string, protocols?: string[]) => any,
 *   locationObj?: any,
 * }} params
 */
export function createHttpBackendDescriptor(params) {
  return createHarnessRpcBackend(params);
}

/**
 * Wrap pre-existing window transport hooks as a multiplexer local backend descriptor.
 * When `originalTransport` is omitted (standard Electron / web boot before transport hook),
 * preserves `credentials: 'include'` and speaks Harness JSON RPC + `/api/remote.mux` WS.
 * @param {any} originalTransport
 * @param {any} originalFileUpload
 * @param {typeof fetch} [fetchImpl]
 * @param {(url: string, protocols?: string[]) => any} [wsFactory]
 * @param {any} [locationObj]
 */
function buildLocalBackend(originalTransport, originalFileUpload, fetchImpl, wsFactory, locationObj) {
  const fallback = createHarnessRpcBackend({
    spaceId: null,
    baseUrl: '',
    credentials: 'include',
    isAvailable: () => true,
    fetchImpl,
    wsFactory,
    locationObj,
  });
  return {
    isAvailable: () => true,
    fetch: originalFileUpload && typeof originalFileUpload.fetch === 'function'
      ? originalFileUpload.fetch.bind(originalFileUpload)
      : fallback.fetch,
    rpc: originalTransport && originalTransport.rpc
      ? originalTransport.rpc
      : fallback.rpc,
    dispose: () => {
      if (!originalTransport?.rpc) fallback.dispose();
    },
  };
}

/**
 * Build cloud backend descriptors pointed at `${proxyBaseUrl}/${spaceId}/spaces/${spaceId}`
 * so `cloud-proxy` strips `/cloud-proxy/<spaceId>` and forwards `/spaces/<spaceId>/api/*` + `/api/remote.mux`.
 * @param {Record<string, any>} state
 * @param {() => Record<string, any>} readState
 * @param {((spaceId: string, state: Record<string, any>) => any)} [customFactory]
 * @param {{ fetchImpl?: typeof fetch, wsFactory?: (url: string, protocols?: string[]) => any }} [opts]
 */
function buildCloudBackends(state, readState, customFactory, opts = {}) {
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
      const encodedSpace = encodeURIComponent(spaceId);
      descriptors.push(createHarnessRpcBackend({
        spaceId,
        baseUrl: `${baseRoot}/${encodedSpace}/spaces/${encodedSpace}`,
        credentials: 'omit',
        wsProtocols: ['wisle.v1'],
        fetchImpl: opts.fetchImpl,
        wsFactory: opts.wsFactory,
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
 *   wsFactory?: (url: string, protocols?: string[]) => any,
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
      dispose: () => undefined,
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
  let activeLocalBackend = null;
  let activeCloudBackends = [];
  let attachedSignature = '';
  let disposed = false;
  /** @type {(() => void) | null} */
  let offCloud = null;

  const getEffectiveState = () => {
    if (!store) return latestState;
    const snap = store.getSnapshot();
    return snap.loaded ? snap : latestState;
  };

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

  const disposeBackends = (list) => {
    for (const item of list) {
      try {
        item?.dispose?.();
      } catch {
        /* Ignore backend disposer error. */
      }
    }
  };

  const attachMux = (state) => {
    const cloudList = buildCloudBackends(state, getEffectiveState, options.createCloudBackend, {
      fetchImpl: options.fetchImpl,
      wsFactory: options.wsFactory,
    });
    const primary = cloudList[0] || null;
    if (!mux) {
      const localBackend = typeof options.createLocalBackend === 'function'
        ? options.createLocalBackend(original.transport, original.fileUpload)
        : buildLocalBackend(
          original.transport,
          original.fileUpload,
          options.fetchImpl,
          options.wsFactory,
          win?.location,
        );
      activeLocalBackend = localBackend;
      activeCloudBackends = cloudList;
      mux = createWisleCloudMultiplexer({
        local: localBackend,
        cloud: primary,
        clouds: cloudList,
        targetResolver: createTargetResolver(
          getEffectiveState,
          (ctx) => (typeof store?.matchCreateTargetOverride === 'function' ? store.matchCreateTargetOverride(ctx) : null),
        ),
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
              const rawMode = response.value.targetMode;
              const execKind = response.value.executionTarget?.kind;
              const parsed = decodeCloudId(response.value.sessionId);
              const mode = rawMode === 'local-target' || rawMode === 'cloud-local-target' || execKind === 'local-daemon'
                ? 'cloud-local-target'
                : (parsed ? 'cloud-sandbox' : 'local');
              const deviceId = String(
                response.value.targetDeviceId
                || response.value.executionTarget?.deviceId
                || '',
              ).trim();
              store.recordSessionTarget(response.value.sessionId, mode, {
                spaceId: parsed?.spaceId || '',
                deviceId,
              });
            }
            return response;
          },
          open: (channel, endpoint, payload, signal, uplink) => muxRpc.open(channel, endpoint, payload, signal, uplink),
        };
        win.__DSH_TRANSPORT__ = { ...(original.transport || {}), rpc: wrappedRpc };
        win.__DSH_FILE_UPLOAD__ = mux.fileUpload;
      }
      return;
    }
    const prevClouds = activeCloudBackends;
    activeCloudBackends = cloudList;
    mux.setCloud(primary, cloudList);
    disposeBackends(prevClouds);
  };

  const detachMux = () => {
    if (!mux) return false;
    mux.dispose();
    mux = null;
    disposeBackends(activeCloudBackends);
    activeCloudBackends = [];
    try {
      activeLocalBackend?.dispose?.();
    } catch {
      /* Ignore local backend disposer error. */
    }
    activeLocalBackend = null;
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
