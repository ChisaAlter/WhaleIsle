/**
 * Harness Gateway HTTP + WebSocket (`/api/remote.mux`) backend carrier for `dsh-cloud`.
 *
 * Aligns both local fallback and Wisle Cloud proxy backends with Harness
 * `@deepseek-ai/dsh-client-connection` and `@deepseek-ai/dsh-api-gateway`:
 * - Local fallback uses `credentials: 'include'` (never strips host `dsh` Cookie).
 * - Cloud proxy backends enforce `credentials: 'omit'` and subprotocol `['wisle.v1']`.
 * - Unary `rpc.call` uses Harness `{ type: 'client-request', rpcId, method, payload }`
 *   envelopes and decodes `server-response` JSON and `multipart/form-data` attachments.
 * - Streaming `rpc.open` multiplexes logical streams over one persistent `/api/remote.mux`
 *   WebSocket per backend using `RemoteStreamClientMessage` / `RemoteStreamServerMessage`.
 */

let nextIdCounter = 0;

/**
 * Strip trailing slashes from a URL path or base URL.
 * @param {string} url
 * @returns {string}
 */
export function trimTrailingSlashes(url) {
  return String(url || '').replace(/\/+$/, '');
}

/**
 * Generate a correlation ID for RPC requests and multiplexed logical streams.
 * @returns {string}
 */
function nextCorrelationId() {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  nextIdCounter += 1;
  return `wisle-${Date.now()}-${nextIdCounter}`;
}

/**
 * Build an `Error` annotated with `dshRemoteStreamFailure` for `@deepseek-ai/dsh-api-gateway`.
 * @param {string} message
 * @param {{ kind: 'remote', code: string, details: Record<string, any> } | { kind: 'carrier' }} marker
 */
function createMarkedStreamError(message, marker) {
  const err = /** @type {Error & { code?: string, details?: any, dshRemoteStreamFailure?: any }} */ (new Error(message));
  err.code = marker.kind === 'remote' ? marker.code : 'gateway/carrier-lost';
  if (marker.kind === 'remote') err.details = marker.details;
  err.dshRemoteStreamFailure = marker;
  return err;
}

/**
 * Extract an optional `AbortSignal` from either an `AbortSignal` or `{ signal }`.
 * @param {unknown} signalOrOpts
 * @returns {AbortSignal | undefined}
 */
function extractAbortSignal(signalOrOpts) {
  if (!signalOrOpts || typeof signalOrOpts !== 'object') return undefined;
  const obj = /** @type {any} */ (signalOrOpts);
  if (typeof obj.aborted === 'boolean' && typeof obj.addEventListener === 'function') {
    return /** @type {AbortSignal} */ (obj);
  }
  if (obj.signal && typeof obj.signal.aborted === 'boolean') {
    return obj.signal;
  }
  return undefined;
}

/**
 * Resolve WebSocket URL for `<baseUrl>/api/remote.mux` or same-origin `/api/remote.mux`.
 * @param {string} baseUrl
 * @param {string} channel
 * @param {any} [locationObj]
 * @returns {string}
 */
export function resolveRemoteMuxWsUrl(baseUrl, channel = '/api', locationObj) {
  const root = trimTrailingSlashes(baseUrl);
  const cleanChannel = `/${trimTrailingSlashes(String(channel || '/api')).replace(/^\/+/, '')}`;
  if (root) {
    const target = `${root}${cleanChannel}/remote.mux`;
    const parsed = new URL(target, 'http://127.0.0.1');
    parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return parsed.toString();
  }
  const win = typeof globalThis !== 'undefined' ? /** @type {any} */ (globalThis).window : null;
  const loc = locationObj || win?.location || globalThis.location;
  if (loc && typeof loc.host === 'string' && loc.host) {
    const wsProto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProto}//${loc.host}${cleanChannel}/remote.mux`;
  }
  return `ws://127.0.0.1${cleanChannel}/remote.mux`;
}

function createStreamInbox() {
  /** @type {Array<{ kind: 'item', value: unknown } | { kind: 'end' } | { kind: 'error', error: unknown }>} */
  const entries = [];
  /** @type {(() => void) | null} */
  let waiter = null;
  let closed = false;

  const wake = () => {
    const fn = waiter;
    waiter = null;
    if (fn) fn();
  };

  return {
    pushItem(value) {
      if (closed) return;
      entries.push({ kind: 'item', value });
      wake();
    },
    end() {
      if (closed) return;
      closed = true;
      entries.push({ kind: 'end' });
      wake();
    },
    fail(error) {
      if (closed) return;
      closed = true;
      entries.push({ kind: 'error', error });
      wake();
    },
    async next() {
      while (entries.length === 0) {
        await new Promise((resolve) => {
          waiter = () => resolve(undefined);
        });
      }
      return entries.shift();
    },
  };
}

function handleServerMuxFrame(text, streams) {
  if (typeof text !== 'string') {
    throw createMarkedStreamError('api gateway: Remote stream WebSocket requires text messages', { kind: 'carrier' });
  }
  const frame = JSON.parse(text);
  const stream = frame && typeof frame === 'object' ? streams.get(frame.streamId) : null;
  if (!stream) return;
  if (frame.type === 'item') {
    stream.inbox.pushItem(frame.value);
    return;
  }
  stream.stopPump?.();
  if (frame.type === 'end') {
    stream.inbox.end();
    return;
  }
  if (frame.type === 'error') {
    const errObj = frame.error && typeof frame.error === 'object' ? frame.error : {};
    const msg = typeof errObj.message === 'string' ? errObj.message : 'Remote stream error';
    const code = typeof errObj.code === 'string' ? errObj.code : 'gateway/internal';
    const details = errObj.details && typeof errObj.details === 'object' ? errObj.details : {};
    stream.inbox.fail(createMarkedStreamError(msg, { kind: 'remote', code, details }));
  }
}

function pumpStreamUplink(socket, streamId, uplink, signal, inbox) {
  let stopping = false;
  const iterator = uplink[Symbol.asyncIterator]();
  const stop = () => {
    stopping = true;
    void iterator.return?.().catch(() => undefined);
  };
  const onAbort = () => stop();
  signal?.addEventListener?.('abort', onAbort, { once: true });

  const done = (async () => {
    try {
      while (!stopping && !signal?.aborted && socket.readyState === 1) {
        const next = await iterator.next();
        if (stopping || signal?.aborted || socket.readyState !== 1) return;
        if (next.done) {
          socket.send(JSON.stringify({ type: 'end', streamId }));
          return;
        }
        socket.send(JSON.stringify({ type: 'item', streamId, value: next.value }));
      }
    } catch (error) {
      inbox.fail(error);
    } finally {
      signal?.removeEventListener?.('abort', onAbort);
    }
  })();

  return { stop, done };
}

/**
 * Create one shared `/api/remote.mux` WebSocket multiplex client per backend.
 * Ensures local Host Token peer limits (1 mux WS per peer) are respected across all streams.
 * @param {{ wsUrl: string, protocols?: string[], wsFactory?: (url: string, protocols?: string[]) => any }} opts
 */
export function createRemoteMuxSocketClient({ wsUrl, protocols, wsFactory }) {
  /** @type {any} */
  let activeSocket = null;
  /** @type {Promise<any> | null} */
  let connectingPromise = null;
  let disposed = false;
  /** @type {Map<string, { inbox: ReturnType<typeof createStreamInbox>, stopPump?: () => void }>} */
  const streams = new Map();

  const failAllStreams = (error) => {
    for (const stream of streams.values()) {
      stream.stopPump?.();
      stream.inbox.fail(error);
    }
    streams.clear();
  };

  const openPhysicalSocket = () => {
    const createWs = typeof wsFactory === 'function'
      ? wsFactory
      : (url, protos) => {
        const WsCtor = globalThis.WebSocket;
        if (typeof WsCtor !== 'function') throw new Error('WebSocket is unavailable');
        return Array.isArray(protos) && protos.length > 0 ? new WsCtor(url, protos) : new WsCtor(url);
      };
    const socket = createWs(wsUrl, protocols);
    return new Promise((resolve, reject) => {
      let settled = false;
      const dropSocket = (msg) => {
        const carrierErr = createMarkedStreamError(msg, { kind: 'carrier' });
        if (activeSocket === socket) {
          activeSocket = null;
          failAllStreams(carrierErr);
        }
        if (!settled) {
          settled = true;
          reject(carrierErr);
        }
      };
      const onOpen = () => {
        settled = true;
        activeSocket = socket;
        resolve(socket);
      };
      const onMessage = (event) => {
        try {
          handleServerMuxFrame(event?.data, streams);
        } catch (err) {
          const carrierErr = createMarkedStreamError('api gateway: invalid Remote stream frame', { kind: 'carrier' });
          if (activeSocket === socket) activeSocket = null;
          failAllStreams(err instanceof Error ? err : carrierErr);
          socket.close?.(4002, 'invalid Remote stream frame');
        }
      };
      socket.addEventListener('open', onOpen, { once: true });
      socket.addEventListener('message', onMessage);
      socket.addEventListener('error', () => dropSocket('api gateway: Remote stream WebSocket error'));
      socket.addEventListener('close', () => dropSocket('api gateway: Remote stream WebSocket closed'), { once: true });
    });
  };

  const ensureSocket = async (signal) => {
    if (disposed) {
      throw createMarkedStreamError('api gateway: Remote stream client disposed', { kind: 'carrier' });
    }
    if (activeSocket && activeSocket.readyState === 1) return activeSocket;
    if (!connectingPromise) {
      connectingPromise = openPhysicalSocket().finally(() => {
        connectingPromise = null;
      });
    }
    if (!signal) return connectingPromise;
    if (signal.aborted) throw signal.reason || new Error('Aborted');
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(signal.reason || new Error('Aborted'));
      signal.addEventListener('abort', onAbort, { once: true });
      connectingPromise.then(
        (sock) => {
          signal.removeEventListener('abort', onAbort);
          resolve(sock);
        },
        (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      );
    });
  };

  const sendOpenFrame = (socket, streamId, endpoint, payload) => {
    socket.send(JSON.stringify({
      type: 'open',
      streamId,
      endpoint: String(endpoint || '').replace(/^\/+/, ''),
      payload: payload ?? {},
    }));
  };

  const sendCancelFrame = (socket, streamId) => {
    if (!socket || socket.readyState !== 1) return;
    try {
      socket.send(JSON.stringify({ type: 'cancel', streamId }));
    } catch {
      /* Ignore cancel send errors on closing socket. */
    }
  };

  async function* drainStreamInbox(inbox, signal, onTerminal) {
    while (true) {
      const frame = await inbox.next();
      signal?.throwIfAborted?.();
      if (frame.kind === 'item') {
        yield frame.value;
        continue;
      }
      onTerminal();
      if (frame.kind === 'error') throw frame.error;
      return;
    }
  }

  async function* open(endpoint, payload, signal, uplink) {
    signal?.throwIfAborted?.();
    const streamId = nextCorrelationId();
    const inbox = createStreamInbox();
    /** @type {{ inbox: ReturnType<typeof createStreamInbox>, stopPump?: () => void }} */
    const entry = { inbox };
    const onAbort = () => inbox.fail(signal?.reason || new Error('Aborted'));
    signal?.addEventListener?.('abort', onAbort, { once: true });

    let socket = null;
    let opened = false;
    let terminal = false;
    let pump = null;
    try {
      socket = await ensureSocket(signal);
      signal?.throwIfAborted?.();
      streams.set(streamId, entry);
      sendOpenFrame(socket, streamId, endpoint, payload);
      opened = true;
      if (uplink !== undefined) {
        pump = pumpStreamUplink(socket, streamId, uplink, signal, inbox);
        entry.stopPump = pump.stop;
      }
      yield* drainStreamInbox(inbox, signal, () => { terminal = true; });
    } finally {
      signal?.removeEventListener?.('abort', onAbort);
      streams.delete(streamId);
      pump?.stop();
      if (opened && !terminal) sendCancelFrame(socket, streamId);
      if (pump) await pump.done;
    }
  }

  const dispose = () => {
    disposed = true;
    const sock = activeSocket;
    activeSocket = null;
    failAllStreams(createMarkedStreamError('api gateway: Remote stream client disposed', { kind: 'carrier' }));
    try {
      sock?.close?.(1000, 'disposed');
    } catch {
      /* Ignore socket close error on dispose. */
    }
  };

  return { open, dispose };
}

function setBinaryAttachmentAtPath(root, pathSegments, bytes) {
  let parent = root;
  let key = 'value';
  for (const seg of pathSegments) {
    const current = Reflect.get(parent, key);
    if (!current || typeof current !== 'object') {
      throw new TypeError('connection: invalid binary response path');
    }
    parent = current;
    key = seg;
  }
  Object.defineProperty(parent, key, {
    value: bytes,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

async function parseMultipartServerResponse(response, expectedRpcId) {
  const form = await response.formData();
  const metadataRaw = form.get('metadata');
  if (typeof metadataRaw !== 'string') {
    throw new TypeError('connection: invalid binary response fields');
  }
  const envelope = JSON.parse(metadataRaw);
  const decoded = unwrapServerEnvelope(envelope, expectedRpcId);
  if (!decoded.ok) return decoded;
  const root = { value: decoded.value };
  const attachments = Array.isArray(envelope.attachments) ? envelope.attachments : [];
  for (const att of attachments) {
    const part = form.get(att.part);
    if (part && typeof part === 'object' && typeof part.arrayBuffer === 'function' && Array.isArray(att.path)) {
      const bytes = new Uint8Array(await part.arrayBuffer());
      setBinaryAttachmentAtPath(root, att.path, bytes);
    }
  }
  return { ok: true, value: root.value };
}

function unwrapServerEnvelope(envelope, expectedRpcId) {
  if (envelope && typeof envelope === 'object' && envelope.type === 'server-response') {
    if (typeof envelope.rpcId === 'string' && envelope.rpcId !== expectedRpcId) {
      return {
        ok: false,
        error: {
          code: 'gateway/carrier-lost',
          message: `rpcId mismatch: sent ${expectedRpcId}, got ${envelope.rpcId}`,
          details: {},
        },
      };
    }
    if (envelope.result && typeof envelope.result === 'object') return envelope.result;
  }
  if (envelope && typeof envelope === 'object' && 'ok' in envelope) {
    return envelope;
  }
  return { ok: true, value: envelope };
}

async function parseHttpRpcResponse(response, channel, cleanEndpoint, expectedRpcId) {
  if (!response.ok) {
    let parsedErr = null;
    try {
      parsedErr = await response.json();
    } catch {
      parsedErr = null;
    }
    if (parsedErr && typeof parsedErr === 'object' && parsedErr.ok === false && parsedErr.error) {
      return parsedErr;
    }
    const errObj = parsedErr?.error && typeof parsedErr.error === 'object' ? parsedErr.error : {};
    return {
      ok: false,
      error: {
        code: errObj.code || (response.status === 401 ? 'gateway/unauthorized' : 'gateway/carrier-lost'),
        message: errObj.message || `transport failure for ${channel}/${cleanEndpoint}: HTTP ${response.status}`,
        details: { status: response.status },
      },
    };
  }
  const mediaType = response.headers?.get?.('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType === 'multipart/form-data') {
    return parseMultipartServerResponse(response, expectedRpcId);
  }
  const json = await response.json();
  return unwrapServerEnvelope(json, expectedRpcId);
}

/**
 * Create a Harness Gateway HTTP + `/api/remote.mux` WS backend descriptor.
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
export function createHarnessRpcBackend({
  spaceId,
  baseUrl,
  credentials,
  wsProtocols,
  isAvailable,
  fetchImpl = globalThis.fetch,
  wsFactory,
  locationObj,
}) {
  const root = trimTrailingSlashes(baseUrl);
  const apiFetch = typeof fetchImpl === 'function' ? fetchImpl.bind(globalThis) : null;
  const effectiveCreds = credentials || (spaceId ? 'omit' : 'include');
  const effectiveProtocols = Array.isArray(wsProtocols) ? wsProtocols : (spaceId ? ['wisle.v1'] : undefined);
  const muxClients = new Map();

  const getMuxClient = (channel) => {
    const ch = `/${trimTrailingSlashes(String(channel || '/api')).replace(/^\/+/, '')}`;
    let client = muxClients.get(ch);
    if (!client) {
      client = createRemoteMuxSocketClient({
        wsUrl: resolveRemoteMuxWsUrl(root, ch, locationObj),
        protocols: effectiveProtocols,
        wsFactory,
      });
      muxClients.set(ch, client);
    }
    return client;
  };

  return {
    spaceId,
    isAvailable,
    fetch(input, init) {
      if (!apiFetch) return Promise.reject(new Error('fetch is unavailable'));
      const raw = typeof input === 'string' ? input : String(input || '');
      const clean = raw.replace(/^\/+/, '');
      const url = root ? `${root}/${clean}` : `/${clean}`;
      return apiFetch(url, { ...init, credentials: effectiveCreds });
    },
    rpc: {
      async call(channel, endpoint, payload, signalOrOpts) {
        if (!apiFetch) {
          return { ok: false, error: { code: 'gateway/unavailable', message: 'fetch is unavailable', details: {} } };
        }
        const cleanEndpoint = String(endpoint || '').replace(/^\/+/, '');
        const base = trimTrailingSlashes(String(channel || '/api'));
        const normChannel = base.startsWith('/') ? base : `/${base}`;
        const url = root ? `${root}${normChannel}/${cleanEndpoint}` : `${normChannel}/${cleanEndpoint}`;
        const rpcId = nextCorrelationId();
        const signal = extractAbortSignal(signalOrOpts);
        const res = await apiFetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            type: 'client-request',
            rpcId,
            method: cleanEndpoint,
            payload: payload === undefined ? {} : payload,
          }),
          credentials: effectiveCreds,
          ...(signal ? { signal } : {}),
        });
        return parseHttpRpcResponse(res, normChannel, cleanEndpoint, rpcId);
      },
      open(channel, endpoint, payload, signal, uplink) {
        if (channel !== '/api') {
          throw new Error(`connection: streams require the /api channel, got ${JSON.stringify(channel)}`);
        }
        return getMuxClient(channel).open(endpoint, payload, signal, uplink);
      },
    },
    dispose() {
      for (const client of muxClients.values()) client.dispose();
      muxClients.clear();
    },
  };
}
