'use strict';

const wsPkg = require('ws');
const { DEVICE_STATES } = require('./device-store');
const { createCloudError, errorCodeOf, errorMessageOf, isPlainObject, normalizeServerOrigin } = require('./crypto-envelope');

const WebSocketCtor = wsPkg.WebSocket || wsPkg;

const PROTOCOL_VERSION = '1.0';
const DEFAULT_BASE_RECONNECT_MS = 1000;
const DEFAULT_MAX_RECONNECT_MS = 30_000;
const DEFAULT_CAPABILITIES = Object.freeze([
  'worktree',
  'handoff',
  'dev-loop',
  'ports',
  'fs',
  'subprocess',
]);

/**
 * Derive outbound WSS endpoint URL from HTTP(S) `serverOrigin`.
 * @param {string} serverOrigin
 * @returns {string}
 */
function buildTunnelWebSocketUrl(serverOrigin) {
  const origin = normalizeServerOrigin(serverOrigin);
  const parsed = new URL(origin);
  const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProtocol}//${parsed.host}/api/v1/devices/tunnel`;
}

/**
 * Default WebSocket connection factory backed by `ws`.
 * @param {string} url
 * @param {{ headers: Record<string, string> }} wsOptions
 * @returns {any}
 */
function defaultWebSocketFactory(url, wsOptions) {
  return new WebSocketCtor(url, { headers: wsOptions.headers });
}

/**
 * Classify server hello error / close code into terminal device state updates.
 * @param {number} closeCode
 * @param {string} closeReason
 * @param {string} [errorCode]
 * @returns {{ terminalState: string, reason: string, minClientVersion?: string } | null}
 */
function classifyTerminalDisconnect(closeCode, closeReason, errorCode = '') {
  const combined = `${errorCode} ${closeReason}`.toLowerCase();
  if (closeCode === 4003 || errorCode === 'DEVICE_REVOKED') {
    const reason = combined.includes('second-factor') || combined.includes('second_factor')
      ? 'second-factor'
      : 'revoked';
    return { terminalState: DEVICE_STATES.TOMBSTONE, reason };
  }
  if (closeCode === 4009 || errorCode === 'DEVICE_VERSION_TOO_OLD') {
    const versionMatch = String(closeReason || '').match(/(\d+\.\d+\.\d+)/);
    return {
      terminalState: DEVICE_STATES.STOPPED,
      reason: 'update-required',
      minClientVersion: versionMatch ? versionMatch[1] : '0.0.0',
    };
  }
  if (closeCode === 4004 || errorCode === 'DEVICE_NOT_FOUND') {
    return { terminalState: DEVICE_STATES.ORPHANED, reason: 'device-not-found' };
  }
  if (closeCode === 4001 || errorCode === 'UNAUTHORIZED') {
    return { terminalState: DEVICE_STATES.BROKEN, reason: 'unauthorized' };
  }
  if (closeCode === 4008 || errorCode === 'SESSION_REPLACED') {
    return { terminalState: 'session-replaced', reason: 'session-replaced' };
  }
  return null;
}

/**
 * Format a `device.pong` frame matching `Wisle-Cloud` `TunnelFrameSchema`:
 * `{ type: 'device.pong', seq?: int, tsMs: number, activeJobs: int }`.
 * @param {Record<string, any>} frame
 * @param {unknown} activeList
 * @returns {Record<string, any>}
 */
function buildDevicePongFrame(frame, activeList) {
  const tsMs = typeof frame.tsMs === 'number'
    ? frame.tsMs
    : (typeof frame.ts === 'number' ? frame.ts : Date.now());
  /** @type {Record<string, any>} */
  const pong = {
    type: 'device.pong',
    tsMs,
    activeJobs: Array.isArray(activeList) ? activeList.length : 0,
  };
  if (Number.isInteger(frame.seq)) {
    pong.seq = frame.seq;
  }
  return pong;
}

/**
 * Outbound WSS device tunnel client connecting to `/api/v1/devices/tunnel`.
 * Handles backoff reconnect, `tombstone` & `stopped(update-required)` persistence,
 * `device.ping` -> `device.pong` active task reporting, and gated `rpc.request` dispatch.
 * @param {{
 *   dispatcher: { dispatch: (req: any) => Promise<any>, activeShellWork: () => any[], dispose: () => Promise<void> },
 *   deviceStore: {
 *     markTombstone: (opts: any) => any,
 *     markStopped: (opts: any) => any,
 *     markOrphaned: (opts: any) => any,
 *     markBroken: (opts: any) => any,
 *   },
 *   deviceTrust: { load: () => { effectiveMode: string, tamperDetected: boolean } },
 *   webSocketFactory?: (url: string, opts: { headers: Record<string, string> }) => any,
 *   baseReconnectMs?: number,
 *   maxReconnectMs?: number,
 *   randomFn?: () => number,
 *   onStateChanged?: (snapshot: { connected: boolean, connecting: boolean, terminalState: string | null, lastError: string | null }) => void,
 *   log?: (line: string) => void,
 * }} options
 */
function createTunnelClient(options) {
  if (!options || !options.dispatcher || !options.deviceStore || !options.deviceTrust) {
    throw createCloudError('VALIDATION_ERROR', 'createTunnelClient requires dispatcher, deviceStore, and deviceTrust');
  }

  const wsFactory = typeof options.webSocketFactory === 'function' ? options.webSocketFactory : defaultWebSocketFactory;
  const baseReconnectMs = Number.isFinite(options.baseReconnectMs) && Number(options.baseReconnectMs) > 0
    ? Number(options.baseReconnectMs)
    : DEFAULT_BASE_RECONNECT_MS;
  const maxReconnectMs = Number.isFinite(options.maxReconnectMs) && Number(options.maxReconnectMs) >= baseReconnectMs
    ? Number(options.maxReconnectMs)
    : DEFAULT_MAX_RECONNECT_MS;
  const randomFn = typeof options.randomFn === 'function' ? options.randomFn : () => Math.random();
  const onStateChanged = typeof options.onStateChanged === 'function' ? options.onStateChanged : () => {};
  const log = typeof options.log === 'function' ? options.log : () => {};

  /** @type {{ serverOrigin: string, spaceId: string, deviceId: string, deviceSecret: string, clientVersion: string } | null} */
  let currentTarget = null;
  /** @type {any} */
  let socket = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let reconnectTimer = null;
  let stoppedManually = true;
  let connected = false;
  let connecting = false;
  let reconnectAttempt = 0;
  let generation = 0;
  /** @type {string | null} */
  let terminalState = null;
  /** @type {string | null} */
  let lastError = null;
  /** @type {{ minClientVersion?: string, errorCode?: string, reason?: string } | null} */
  let pendingHelloError = null;

  function emitState() {
    onStateChanged({
      connected,
      connecting,
      terminalState,
      lastError,
    });
  }

  function clearReconnectTimer() {
    if (!reconnectTimer) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  /** @param {Record<string, any>} payload */
  function sendFrame(payload) {
    if (!socket || socket.readyState !== 1) return false;
    try {
      socket.send(JSON.stringify(payload));
      return true;
    } catch (error) {
      log(`tunnel send failed: ${errorMessageOf(error)}`);
      return false;
    }
  }

  /**
   * Persist terminal server close/error into `deviceStore` and prevent further reconnects.
   * @param {{ terminalState: string, reason: string, minClientVersion?: string }} verdict
   */
  function applyTerminalVerdict(verdict) {
    if (!currentTarget) return;
    stoppedManually = true;
    connected = false;
    connecting = false;
    clearReconnectTimer();
    terminalState = verdict.terminalState;
    lastError = verdict.reason;

    if (verdict.terminalState === DEVICE_STATES.TOMBSTONE) {
      options.deviceStore.markTombstone({
        serverOrigin: currentTarget.serverOrigin,
        spaceId: currentTarget.spaceId,
        deviceId: currentTarget.deviceId,
        reason: verdict.reason === 'second-factor' ? 'second-factor' : 'revoked',
      });
    } else if (verdict.terminalState === DEVICE_STATES.STOPPED) {
      options.deviceStore.markStopped({
        serverOrigin: currentTarget.serverOrigin,
        spaceId: currentTarget.spaceId,
        minClientVersion: verdict.minClientVersion || pendingHelloError?.minClientVersion || '0.0.0',
      });
    } else if (verdict.terminalState === DEVICE_STATES.ORPHANED) {
      options.deviceStore.markOrphaned({
        serverOrigin: currentTarget.serverOrigin,
        spaceId: currentTarget.spaceId,
        reason: verdict.reason,
      });
    } else if (verdict.terminalState === DEVICE_STATES.BROKEN) {
      options.deviceStore.markBroken({
        serverOrigin: currentTarget.serverOrigin,
        spaceId: currentTarget.spaceId,
        reason: verdict.reason,
      });
    }
    emitState();
  }

  function scheduleReconnect() {
    clearReconnectTimer();
    if (stoppedManually || !currentTarget) return;
    const exp = Math.min(maxReconnectMs, baseReconnectMs * (2 ** Math.min(10, reconnectAttempt)));
    const jitter = Math.floor(exp * 0.15 * Math.max(0, Math.min(1, randomFn())));
    const delayMs = exp + jitter;
    reconnectAttempt += 1;
    const expectedGen = generation;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (stoppedManually || expectedGen !== generation || !currentTarget) return;
      openSocket();
    }, delayMs);
    if (typeof reconnectTimer.unref === 'function') reconnectTimer.unref();
  }

  /** @param {Record<string, any>} frame */
  async function handleRpcRequestFrame(frame) {
    const rpcId = typeof frame.rpcId === 'string' ? frame.rpcId : '';
    try {
      const result = await options.dispatcher.dispatch(frame);
      if (rpcId) {
        sendFrame({ type: 'rpc.response', rpcId, ok: true, result });
      }
    } catch (error) {
      if (rpcId) {
        sendFrame({
          type: 'rpc.response',
          rpcId,
          ok: false,
          error: { code: errorCodeOf(error), message: errorMessageOf(error) },
        });
      }
    }
  }

  /** @param {any} rawData */
  function handleIncomingData(rawData) {
    let text = '';
    if (typeof rawData === 'string') text = rawData;
    else if (Buffer.isBuffer(rawData)) text = rawData.toString('utf8');
    else if (rawData instanceof ArrayBuffer) text = Buffer.from(rawData).toString('utf8');
    else if (ArrayBuffer.isView(rawData)) text = Buffer.from(rawData.buffer, rawData.byteOffset, rawData.byteLength).toString('utf8');
    if (!text) return;

    let frame;
    try {
      frame = JSON.parse(text);
    } catch {
      return;
    }
    if (!isPlainObject(frame) || typeof frame.type !== 'string') return;

    if (frame.type === 'device.hello_ack') {
      connected = true;
      connecting = false;
      reconnectAttempt = 0;
      terminalState = null;
      lastError = null;
      emitState();
      return;
    }

    if (frame.type === 'device.hello_error') {
      pendingHelloError = {
        errorCode: typeof frame.code === 'string' ? frame.code : '',
        minClientVersion: typeof frame.minClientVersion === 'string' ? frame.minClientVersion : undefined,
        reason: typeof frame.message === 'string' ? frame.message : undefined,
      };
      const verdict = classifyTerminalDisconnect(0, pendingHelloError.minClientVersion || '', pendingHelloError.errorCode);
      if (verdict) {
        if (pendingHelloError.minClientVersion) verdict.minClientVersion = pendingHelloError.minClientVersion;
        applyTerminalVerdict(verdict);
      }
      return;
    }

    if (frame.type === 'device.ping') {
      sendFrame(buildDevicePongFrame(frame, options.dispatcher.activeShellWork()));
      return;
    }

    if (frame.type === 'rpc.request') {
      void handleRpcRequestFrame(frame);
    }
  }

  function openSocket() {
    if (!currentTarget || stoppedManually) return;
    const expectedGen = generation;
    const wsUrl = buildTunnelWebSocketUrl(currentTarget.serverOrigin);
    const headers = {
      'X-Wisle-Device-Id': currentTarget.deviceId,
      Authorization: `Device ${currentTarget.deviceSecret}`,
      'X-Wisle-Client-Version': currentTarget.clientVersion,
      'X-Wisle-Protocol-Version': PROTOCOL_VERSION,
    };
    connecting = true;
    connected = false;
    pendingHelloError = null;
    emitState();

    const ws = wsFactory(wsUrl, { headers });
    socket = ws;

    const onOpen = () => {
      if (expectedGen !== generation || socket !== ws) return;
      const trust = options.deviceTrust.load();
      sendFrame({
        type: 'device.hello',
        deviceId: currentTarget?.deviceId,
        deviceSecret: currentTarget?.deviceSecret,
        clientVersion: currentTarget?.clientVersion,
        protocolVersion: PROTOCOL_VERSION,
        trustMode: trust.effectiveMode,
        sealIntact: !trust.tamperDetected,
        capabilities: DEFAULT_CAPABILITIES,
      });
    };

    const onMessage = (/** @type {any} */ arg) => {
      if (expectedGen !== generation || socket !== ws) return;
      const data = arg && typeof arg === 'object' && 'data' in arg && !Buffer.isBuffer(arg) ? arg.data : arg;
      handleIncomingData(data);
    };

    const onError = (/** @type {any} */ err) => {
      if (expectedGen !== generation || socket !== ws) return;
      lastError = errorMessageOf(err);
    };

    const onClose = (/** @type {any} */ codeOrEvent, /** @type {any} */ reasonArg) => {
      if (expectedGen !== generation || socket !== ws) return;
      socket = null;
      connected = false;
      connecting = false;
      const code = typeof codeOrEvent === 'number'
        ? codeOrEvent
        : (codeOrEvent && typeof codeOrEvent.code === 'number' ? codeOrEvent.code : 1006);
      const reason = Buffer.isBuffer(reasonArg)
        ? reasonArg.toString('utf8')
        : (typeof reasonArg === 'string'
          ? reasonArg
          : (codeOrEvent && typeof codeOrEvent.reason === 'string' ? codeOrEvent.reason : ''));

      const verdict = classifyTerminalDisconnect(code, reason, pendingHelloError?.errorCode || '');
      if (verdict) {
        if (pendingHelloError?.minClientVersion) verdict.minClientVersion = pendingHelloError.minClientVersion;
        applyTerminalVerdict(verdict);
        return;
      }
      if (stoppedManually) {
        emitState();
        return;
      }
      emitState();
      scheduleReconnect();
    };

    if (typeof ws.on === 'function') {
      ws.on('open', onOpen);
      ws.on('message', onMessage);
      ws.on('error', onError);
      ws.on('close', onClose);
    } else if (typeof ws.addEventListener === 'function') {
      ws.addEventListener('open', onOpen);
      ws.addEventListener('message', onMessage);
      ws.addEventListener('error', onError);
      ws.addEventListener('close', onClose);
    }
  }

  /**
   * Start connecting outbound tunnel for a paired active device slot.
   * @param {{
   *   serverOrigin: string,
   *   spaceId: string,
   *   deviceId: string,
   *   deviceSecret: string,
   *   clientVersion?: string,
   * }} target
   */
  async function connect(target) {
    await stop({ keepDispatcher: true });
    currentTarget = {
      serverOrigin: normalizeServerOrigin(target.serverOrigin),
      spaceId: target.spaceId,
      deviceId: target.deviceId,
      deviceSecret: target.deviceSecret,
      clientVersion: target.clientVersion || '0.0.0',
    };
    stoppedManually = false;
    reconnectAttempt = 0;
    terminalState = null;
    lastError = null;
    generation += 1;
    openSocket();
  }

  /**
   * Disconnect cleanly and optionally stop local dev loops / port forwards.
   * @param {{ keepDispatcher?: boolean }} [stopOpts]
   */
  async function stop(stopOpts = {}) {
    generation += 1;
    stoppedManually = true;
    clearReconnectTimer();
    connected = false;
    connecting = false;
    const ws = socket;
    socket = null;
    if (ws) {
      try {
        if (typeof ws.close === 'function') ws.close(1000, 'client-disconnect');
      } catch {
        // Closing already-terminated socket is harmless during shutdown.
      }
    }
    if (!stopOpts.keepDispatcher) {
      await options.dispatcher.dispose();
    }
    emitState();
  }

  /**
   * Broadcast an updated `.seal` trust state frame if tunnel is connected.
   */
  function notifyTrustStateChanged() {
    const trust = options.deviceTrust.load();
    sendFrame({
      type: 'device.trust_state',
      trustMode: trust.effectiveMode,
      sealIntact: !trust.tamperDetected,
    });
  }

  return {
    connect,
    stop,
    notifyTrustStateChanged,
    getState: () => ({
      connected,
      connecting,
      terminalState,
      lastError,
      activeTasks: options.dispatcher.activeShellWork(),
    }),
  };
}

module.exports = {
  PROTOCOL_VERSION,
  DEFAULT_CAPABILITIES,
  buildTunnelWebSocketUrl,
  classifyTerminalDisconnect,
  createTunnelClient,
};
