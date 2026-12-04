import { buildMobileWsUrl, normalizeServerUrl } from './cloud-store.js';
import {
  CloudGatewayError,
  authErrorFromClose,
  createCloudId,
  exportCloudSessionBundle,
  fetchAuthProviders,
  fetchBillingSummary,
  fetchCurrentUser,
  fetchServerInfo,
  importCloudSessionBundle,
  isAuthClose,
  loginWithPassword,
  loginWithToken,
  logoutCloudSession,
  normalizeSafeExternalHttpUrl,
  redeemSubscriptionCode,
  refreshCloudToken,
  startExternalAuth,
  updateSpaceSandboxConfig,
} from './cloud-api.js';
import {
  buildWsProtocols,
  dispatchTrackedFrame,
  emitGatewayMuxFrame,
  parseGatewayJson,
  rejectPendingMap,
  resolveGatewayPong,
  resolveGatewayRpcResponse,
  sendGatewayJson,
  sendMuxSubscribeFrame,
} from './cloud-frames.js';

export {
  CloudGatewayError,
  exportCloudSessionBundle,
  fetchAuthProviders,
  fetchBillingSummary,
  fetchCurrentUser,
  fetchServerInfo,
  importCloudSessionBundle,
  loginWithPassword,
  loginWithToken,
  logoutCloudSession,
  normalizeSafeExternalHttpUrl,
  redeemSubscriptionCode,
  startExternalAuth,
  updateSpaceSandboxConfig,
};

const LONG_HOST_METHODS = new Set([
  'pluginManager.installBundle',
  'pluginManager.removeBundle',
  'pluginManager.waitForInstall',
]);

/**
 * @typedef {{ status: 'disconnected' | 'connecting' | 'connected', reason?: string, attempt?: number }} CloudConnectionState
 * @typedef {{ rpcId?: string, envelope: any }} CloudMuxFrame
 * @typedef {{
 *   resolve: (ack: any) => void,
 *   reject: (err: Error) => void,
 *   isReconnect: boolean,
 *   settled: boolean,
 *   handshakeDone: boolean,
 *   canCarrySubprotocol: boolean,
 *   connectTimer: ReturnType<typeof setTimeout>,
 * }} OpenAttemptContext
 */

/**
 * WebSocket client for Wisle-Cloud `WSS /mobile/v2/ws`.
 * Exposes the same transport contract as ChisaCode `DaemonClient` (`hostRpc`,
 * `gitRpc`, `subscribeHostMux`/`onMux`, `subscribeConnectionStatus`,
 * `getConnectionState`, `ensureConnected`, `checkLiveness`,
 * `subscribeTransportMode`, `getTransportMode`, `close`).
 */
export class CloudGatewayClient {
  /**
   * @param {{
   *   serverUrl: string,
   *   accessToken: string,
   *   refreshToken?: string,
   *   spaceId?: string,
   *   spaceName?: string,
   *   serverDisplayName?: string,
   *   webSocketFactory?: (url: string, protocols?: string[]) => WebSocket,
   *   fetchImpl?: typeof fetch,
   *   onTokenRefreshed?: (tokens: { accessToken: string, refreshToken?: string, expiresInSec?: number }) => void,
   *   onAuthError?: (error: Error) => void,
   *   onSpaceChanged?: (ack: Record<string, any>) => void,
   *   connectTimeoutMs?: number,
   *   rpcTimeoutMs?: number,
   *   gitTimeoutMs?: number,
   *   heartbeatIntervalMs?: number,
   *   heartbeatTimeoutMs?: number,
   *   reconnectBaseDelayMs?: number,
   *   reconnectMaxDelayMs?: number,
   *   firstFrameAuthDelayMs?: number,
   * }} options
   */
  constructor(options) {
    this.serverUrl = normalizeServerUrl(options.serverUrl);
    this.accessToken = String(options.accessToken || '').trim();
    this.refreshToken = String(options.refreshToken || '').trim();
    this.spaceId = String(options.spaceId || '').trim();
    this.spaceName = String(options.spaceName || '').trim();
    this.serverDisplayName = String(options.serverDisplayName || 'Wisle Cloud').trim();
    this.webSocketFactory = options.webSocketFactory
      || ((url, protocols) => new globalThis.WebSocket(url, protocols));
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.onTokenRefreshed = options.onTokenRefreshed || null;
    this.onAuthError = options.onAuthError || null;
    this.onSpaceChanged = options.onSpaceChanged || null;

    this.connectTimeoutMs = options.connectTimeoutMs ?? 15_000;
    this.rpcTimeoutMs = options.rpcTimeoutMs ?? 30_000;
    this.gitTimeoutMs = options.gitTimeoutMs ?? 120_000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 25_000;
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 75_000;
    this.reconnectBaseDelayMs = options.reconnectBaseDelayMs ?? 1_000;
    this.reconnectMaxDelayMs = options.reconnectMaxDelayMs ?? 15_000;
    this.firstFrameAuthDelayMs = options.firstFrameAuthDelayMs ?? 80;

    this.closed = false;
    this.reconnectEnabled = true;
    this.reconnectAttempt = 0;
    /** @type {ReturnType<typeof setTimeout> | null} */
    this.reconnectTimer = null;
    /** @type {ReturnType<typeof setInterval> | null} */
    this.heartbeatTimer = null;
    /** @type {ReturnType<typeof setTimeout> | null} */
    this.authFallbackTimer = null;
    /** @type {Promise<any> | null} */
    this.connectPromise = null;
    /** @type {WebSocket | null} */
    this.socket = null;
    /** @type {Record<string, any> | null} */
    this.helloAck = null;
    /** @type {Error | null} */
    this.authError = null;
    this.lastInboundAt = 0;
    this.pingSeq = 0;
    this.refreshAttemptedForAttempt = false;

    /** @type {CloudConnectionState} */
    this.connectionState = { status: 'disconnected', reason: '', attempt: 0 };
    /** @type {Set<(state: CloudConnectionState) => void>} */
    this.statusListeners = new Set();
    /** @type {Set<(mode: string) => void>} */
    this.transportListeners = new Set();
    /** @type {Set<(frame: CloudMuxFrame) => void>} */
    this.muxListeners = new Set();
    /** @type {Map<string, { resolve: (val: any) => void, reject: (err: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
    this.pendingRequests = new Map();
    /** @type {Map<string, { spaceId: string, resolve: (ack: any) => void, reject: (err: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
    this.pendingSpaceSelects = new Map();
    /** @type {Map<number, { resolve: () => void, reject: (err: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
    this.pendingPings = new Map();
  }

  get isConnected() {
    return this.connectionState.status === 'connected' && this.socket?.readyState === 1;
  }

  get isConnecting() {
    return this.connectionState.status === 'connecting';
  }

  getAuthError() {
    return this.authError;
  }

  /** @returns {CloudConnectionState} */
  getConnectionState() {
    return { ...this.connectionState };
  }

  /**
   * @param {(state: CloudConnectionState) => void} listener
   * @returns {() => void}
   */
  subscribeConnectionStatus(listener) {
    if (typeof listener !== 'function') return () => {};
    this.statusListeners.add(listener);
    try {
      listener(this.getConnectionState());
    } catch { /* ignore listener errors */ }
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  getTransportMode() {
    return 'cloud';
  }

  /**
   * @param {(mode: string) => void} listener
   * @returns {() => void}
   */
  subscribeTransportMode(listener) {
    if (typeof listener !== 'function') return () => {};
    this.transportListeners.add(listener);
    try {
      listener('cloud');
    } catch { /* ignore */ }
    return () => {
      this.transportListeners.delete(listener);
    };
  }

  getLastServerInfoMessage() {
    return {
      hostname: this.spaceName || this.serverDisplayName || 'Wisle 云端空间',
      serverMode: 'cloud',
      spaceId: this.spaceId,
    };
  }

  /** @param {boolean} enabled */
  setReconnectEnabled(enabled) {
    this.reconnectEnabled = Boolean(enabled);
    if (!this.reconnectEnabled && this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  ensureConnected() {
    if (this.closed || this.authError || this.isConnected || this.connectPromise) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    void this.#openConnection({ isReconnect: true }).catch(() => {
      // Errors drive status transitions and reconnect scheduling internally.
    });
  }

  async connect() {
    if (this.closed) {
      throw new CloudGatewayError('云端连接已关闭', { code: 'CLIENT_CLOSED' });
    }
    if (!this.accessToken) {
      throw new CloudGatewayError('缺少 Wisle 登录凭据，请重新登录', { code: 'UNAUTHORIZED', status: 401 });
    }
    if (this.isConnected) return this.helloAck;
    this.authError = null;
    this.refreshAttemptedForAttempt = false;
    return this.#openConnection({ isReconnect: false });
  }

  /** @param {CloudConnectionState} next */
  #setConnectionState(next) {
    const prev = this.connectionState;
    if (
      prev.status === next.status
      && (prev.reason || '') === (next.reason || '')
      && (prev.attempt || 0) === (next.attempt || 0)
    ) {
      return;
    }
    this.connectionState = {
      status: next.status,
      ...(next.reason ? { reason: next.reason } : {}),
      ...(typeof next.attempt === 'number' ? { attempt: next.attempt } : {}),
    };
    const snapshot = this.getConnectionState();
    for (const listener of [...this.statusListeners]) {
      try {
        listener(snapshot);
      } catch { /* ignore listener failure */ }
    }
  }

  #clearConnectionTimers() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.authFallbackTimer) {
      clearTimeout(this.authFallbackTimer);
      this.authFallbackTimer = null;
    }
  }

  /** @param {Error} error */
  #rejectInflight(error) {
    rejectPendingMap(this.pendingRequests, error);
    rejectPendingMap(this.pendingSpaceSelects, error);
    rejectPendingMap(this.pendingPings, error);
  }

  #startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (!Number.isFinite(this.heartbeatIntervalMs) || this.heartbeatIntervalMs <= 0) return;
    this.heartbeatTimer = setInterval(() => {
      if (!this.isConnected) return;
      const elapsed = Date.now() - this.lastInboundAt;
      if (this.heartbeatTimeoutMs > 0 && elapsed > this.heartbeatTimeoutMs) {
        try { this.socket?.close(4008, 'HEARTBEAT_TIMEOUT'); } catch { /* ignore */ }
        return;
      }
      try {
        sendGatewayJson(this.socket, { type: 'mobile.ping', seq: ++this.pingSeq });
      } catch { /* ignore */ }
    }, this.heartbeatIntervalMs);
  }

  async #tryRefreshToken() {
    if (!this.refreshToken || this.refreshAttemptedForAttempt) return false;
    this.refreshAttemptedForAttempt = true;
    try {
      const refreshed = await refreshCloudToken(this.serverUrl, this.refreshToken, {
        fetchImpl: this.fetchImpl,
      });
      if (!refreshed?.accessToken) return false;
      this.accessToken = refreshed.accessToken;
      if (refreshed.refreshToken) this.refreshToken = refreshed.refreshToken;
      this.onTokenRefreshed?.(refreshed);
      return true;
    } catch {
      return false;
    }
  }

  /** @param {string} reason */
  #scheduleReconnect(reason) {
    if (this.closed || !this.reconnectEnabled || this.authError) {
      this.#setConnectionState({ status: 'disconnected', reason });
      return;
    }
    if (this.reconnectTimer) return;
    this.reconnectAttempt += 1;
    const delay = Math.min(
      this.reconnectMaxDelayMs,
      this.reconnectBaseDelayMs * (2 ** Math.max(0, this.reconnectAttempt - 1)),
    );
    this.#setConnectionState({ status: 'connecting', reason, attempt: this.reconnectAttempt });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closed || !this.reconnectEnabled || this.authError) return;
      void this.#openConnection({ isReconnect: true }).catch(() => {
        // Reconnect scheduling continues inside #failAttempt close handler.
      });
    }, delay);
  }

  /** @param {{ isReconnect: boolean }} opts */
  #openConnection({ isReconnect }) {
    if (this.connectPromise) return this.connectPromise;

    this.#setConnectionState({
      status: 'connecting',
      reason: isReconnect ? 'reconnecting' : '',
      attempt: this.reconnectAttempt,
    });

    const promise = new Promise((resolve, reject) => {
      const wsUrl = buildMobileWsUrl(this.serverUrl, this.spaceId);
      const { canCarrySubprotocol, protocols } = buildWsProtocols(this.accessToken);
      /** @type {WebSocket} */
      let ws;
      try {
        ws = this.webSocketFactory(wsUrl, protocols);
      } catch (err) {
        const failure = err instanceof Error ? err : new Error(String(err));
        this.#setConnectionState({ status: 'disconnected', reason: failure.message });
        reject(failure);
        return;
      }

      this.socket = ws;
      /** @type {OpenAttemptContext} */
      const ctx = {
        resolve,
        reject,
        isReconnect,
        settled: false,
        handshakeDone: false,
        canCarrySubprotocol,
        connectTimer: setTimeout(() => this.#onConnectTimeout(ws, ctx), this.connectTimeoutMs),
      };
      this.#attachSocketHandlers(ws, ctx);
    }).finally(() => {
      if (this.connectPromise === promise) {
        this.connectPromise = null;
      }
    });

    this.connectPromise = promise;
    return promise;
  }

  /**
   * @param {WebSocket} ws
   * @param {OpenAttemptContext} ctx
   */
  #onConnectTimeout(ws, ctx) {
    if (ctx.settled) return;
    ctx.settled = true;
    this.#clearConnectionTimers();
    try { ws.close(4000, 'CONNECT_TIMEOUT'); } catch { /* ignore */ }
    const timeoutErr = new CloudGatewayError('连接 Wisle 云端网关超时', {
      code: 'CONNECT_TIMEOUT',
      retryable: true,
    });
    if (ctx.isReconnect) {
      this.#scheduleReconnect(timeoutErr.message);
    } else {
      this.#setConnectionState({ status: 'disconnected', reason: timeoutErr.message });
    }
    ctx.reject(timeoutErr);
  }

  /**
   * @param {WebSocket} ws
   * @param {OpenAttemptContext} ctx
   */
  #attachSocketHandlers(ws, ctx) {
    ws.addEventListener('open', () => this.#handleSocketOpen(ws, ctx));
    ws.addEventListener('message', (event) => this.#handleSocketMessage(ws, event, ctx));
    ws.addEventListener('error', () => {
      // Browser WebSockets emit 'error' right before 'close'; close owns teardown.
    });
    ws.addEventListener('close', (event) => this.#handleSocketClose(ws, event, ctx));
  }

  /**
   * @param {WebSocket} ws
   * @param {OpenAttemptContext} ctx
   */
  #handleSocketOpen(ws, ctx) {
    if (this.closed || this.socket !== ws) {
      try { ws.close(1000, 'Client closed'); } catch { /* ignore */ }
      return;
    }
    this.lastInboundAt = Date.now();
    const sendFirstFrameAuth = () => {
      if (this.closed || this.socket !== ws || ctx.handshakeDone || ws.readyState !== 1) return;
      ws.send(JSON.stringify({
        type: 'mobile.auth',
        token: this.accessToken,
        ...(this.spaceId ? { spaceId: this.spaceId } : {}),
      }));
    };
    if (!ctx.canCarrySubprotocol || this.firstFrameAuthDelayMs === 0) {
      sendFirstFrameAuth();
    } else {
      this.authFallbackTimer = setTimeout(sendFirstFrameAuth, this.firstFrameAuthDelayMs);
    }
  }

  /**
   * @param {Record<string, any>} ack
   * @param {OpenAttemptContext} ctx
   */
  #finishConnect(ack, ctx) {
    if (ctx.settled) return;
    ctx.settled = true;
    ctx.handshakeDone = true;
    clearTimeout(ctx.connectTimer);
    if (this.authFallbackTimer) {
      clearTimeout(this.authFallbackTimer);
      this.authFallbackTimer = null;
    }
    this.reconnectAttempt = 0;
    this.refreshAttemptedForAttempt = false;
    this.lastInboundAt = Date.now();
    this.helloAck = ack;
    if (typeof ack?.spaceId === 'string' && ack.spaceId) {
      this.spaceId = ack.spaceId;
    }
    this.#setConnectionState({ status: 'connected' });
    this.#startHeartbeat();
    if (this.isConnected && this.muxListeners.size > 0) {
      sendMuxSubscribeFrame(this.socket, this.spaceId);
    }
    this.onSpaceChanged?.(ack);
    ctx.resolve(ack);
  }

  /**
   * @param {WebSocket} ws
   * @param {MessageEvent} event
   * @param {OpenAttemptContext} ctx
   */
  #handleSocketMessage(ws, event, ctx) {
    if (this.closed || this.socket !== ws) return;
    this.lastInboundAt = Date.now();
    const frame = parseGatewayJson(event.data);
    if (!frame) return;
    if (frame.type === 'mobile.hello_ack') {
      this.#handleHelloAckFrame(frame, ctx);
    } else if (frame.type === 'mobile.pong') {
      resolveGatewayPong(this.pendingPings, frame);
    } else if (frame.type === 'dshd.host.rpc.response' || frame.type === 'dshd.git.rpc.response') {
      resolveGatewayRpcResponse(this.pendingSpaceSelects, this.pendingRequests, frame, this.helloAck);
    } else if (frame.type === 'dshd.host.mux.frame') {
      emitGatewayMuxFrame(this.muxListeners, frame);
    }
  }

  /**
   * @param {Record<string, any>} frame
   * @param {OpenAttemptContext} ctx
   */
  #handleHelloAckFrame(frame, ctx) {
    if (!ctx.handshakeDone) {
      this.#finishConnect(frame, ctx);
      return;
    }
    this.helloAck = frame;
    if (typeof frame.spaceId === 'string' && frame.spaceId) {
      this.spaceId = frame.spaceId;
    }
    for (const [reqId, pending] of this.pendingSpaceSelects.entries()) {
      if (!pending.spaceId || pending.spaceId === frame.spaceId) {
        clearTimeout(pending.timer);
        this.pendingSpaceSelects.delete(reqId);
        pending.resolve(frame);
      }
    }
    this.onSpaceChanged?.(frame);
  }

  /**
   * @param {WebSocket} ws
   * @param {CloseEvent} event
   * @param {OpenAttemptContext} ctx
   */
  #handleSocketClose(ws, event, ctx) {
    const code = event?.code ?? 1006;
    const reason = event?.reason ?? '';
    const authRejected = isAuthClose(code, reason);
    const error = authRejected
      ? authErrorFromClose(code, reason)
      : new CloudGatewayError(
        this.closed ? '连接已关闭' : (reason || `云端连接已断开 (${code})`),
        { code: 'CONNECTION_CLOSED', retryable: !this.closed },
      );
    void this.#failAttempt(ws, error, ctx, { authRejected });
  }

  /**
   * @param {WebSocket} ws
   * @param {Error} error
   * @param {OpenAttemptContext} ctx
   * @param {{ authRejected?: boolean }} [opts]
   */
  async #failAttempt(ws, error, ctx, { authRejected = false } = {}) {
    if (this.socket !== ws) return;
    clearTimeout(ctx.connectTimer);
    this.#clearConnectionTimers();
    this.socket = null;
    this.#rejectInflight(error);

    if (authRejected && await this.#tryRefreshToken()) {
      this.#resumeAfterTokenRefresh(ctx);
      return;
    }
    if (authRejected) {
      this.authError = error;
      this.reconnectEnabled = false;
      this.onAuthError?.(error);
      this.#setConnectionState({ status: 'disconnected', reason: error.message });
      if (!ctx.settled) {
        ctx.settled = true;
        ctx.reject(error);
      }
      return;
    }
    this.#settleOrScheduleReconnect(error, ctx);
  }

  /** @param {OpenAttemptContext} ctx */
  #resumeAfterTokenRefresh(ctx) {
    if (!ctx.settled) {
      ctx.settled = true;
      this.connectPromise = null;
      this.#openConnection({ isReconnect: ctx.isReconnect }).then(ctx.resolve, ctx.reject);
    } else if (this.reconnectEnabled && !this.closed) {
      this.#scheduleReconnect('令牌已刷新，正在重连');
    }
  }

  /**
   * @param {Error} error
   * @param {OpenAttemptContext} ctx
   */
  #settleOrScheduleReconnect(error, ctx) {
    if (!ctx.settled) {
      ctx.settled = true;
      if (ctx.isReconnect && this.reconnectEnabled && !this.closed) {
        this.#scheduleReconnect(error.message);
      } else {
        this.#setConnectionState({ status: 'disconnected', reason: error.message });
      }
      ctx.reject(error);
      return;
    }
    if (this.closed) {
      this.#setConnectionState({ status: 'disconnected', reason: 'closed' });
    } else if (this.reconnectEnabled) {
      this.#scheduleReconnect(error.message);
    } else {
      this.#setConnectionState({ status: 'disconnected', reason: error.message });
    }
  }

  /**
   * @param {string} method
   * @param {unknown} [payload]
   * @param {string} [requestId]
   * @returns {Promise<any>}
   */
  async hostRpc(method, payload = {}, requestId = undefined) {
    if (!this.isConnected) {
      throw new CloudGatewayError('云端连接已断开，草稿已保留', { code: 'CONNECTION_CLOSED', retryable: true });
    }
    const resolvedId = requestId || createCloudId('rpc');
    const timeoutMs = LONG_HOST_METHODS.has(method) ? 720_000 : this.rpcTimeoutMs;
    return dispatchTrackedFrame(
      this.socket,
      this.pendingRequests,
      resolvedId,
      timeoutMs,
      `云端请求超时：${method}`,
      'RPC_TIMEOUT',
      {
        type: 'dshd.host.rpc.request',
        requestId: resolvedId,
        method,
        payload,
        ...(this.spaceId ? { spaceId: this.spaceId } : {}),
      },
    );
  }

  /**
   * @param {string} action
   * @param {string} [cwd]
   * @param {unknown} [payload]
   * @param {string} [requestId]
   * @returns {Promise<any>}
   */
  async gitRpc(action, cwd = '.', payload = {}, requestId = undefined) {
    if (!this.isConnected) {
      throw new CloudGatewayError('云端连接已断开，草稿已保留', { code: 'CONNECTION_CLOSED', retryable: true });
    }
    const resolvedId = requestId || createCloudId('git');
    return dispatchTrackedFrame(
      this.socket,
      this.pendingRequests,
      resolvedId,
      this.gitTimeoutMs,
      `云端 Git 请求超时：${action}`,
      'GIT_TIMEOUT',
      {
        type: 'dshd.git.rpc.request',
        requestId: resolvedId,
        action,
        cwd: cwd || '.',
        payload,
        ...(this.spaceId ? { spaceId: this.spaceId } : {}),
      },
    );
  }

  /**
   * @param {(frame: CloudMuxFrame) => void} onFrame
   * @returns {() => void}
   */
  subscribeHostMux(onFrame) {
    if (typeof onFrame !== 'function') return () => {};
    const wasEmpty = this.muxListeners.size === 0;
    this.muxListeners.add(onFrame);
    if (wasEmpty && this.isConnected) {
      try { sendMuxSubscribeFrame(this.socket, this.spaceId); } catch { /* ignore */ }
    }
    return () => {
      if (!this.muxListeners.delete(onFrame)) return;
      if (this.muxListeners.size === 0 && this.isConnected) {
        try {
          sendGatewayJson(this.socket, {
            type: 'dshd.host.mux.unsubscribe',
            requestId: createCloudId('mux'),
          });
        } catch { /* ignore */ }
      }
    };
  }

  /**
   * @param {(frame: CloudMuxFrame) => void} onFrame
   * @returns {() => void}
   */
  onMux(onFrame) {
    return this.subscribeHostMux(onFrame);
  }

  /**
   * @param {string} spaceId
   * @param {string} [spaceName]
   * @returns {Promise<any>}
   */
  async selectSpace(spaceId, spaceName = '') {
    const target = String(spaceId || '').trim();
    if (!target) {
      throw new CloudGatewayError('缺少目标空间 ID', { code: 'VALIDATION_ERROR' });
    }
    if (!this.isConnected) {
      this.spaceId = target;
      if (spaceName) this.spaceName = spaceName;
      throw new CloudGatewayError('云端连接已断开，请重连后切换空间', {
        code: 'CONNECTION_CLOSED',
        retryable: true,
      });
    }
    const requestId = createCloudId('spc');
    if (spaceName) this.spaceName = spaceName;
    return dispatchTrackedFrame(
      this.socket,
      this.pendingSpaceSelects,
      requestId,
      this.rpcTimeoutMs,
      '切换云端空间超时',
      'SPACE_SELECT_TIMEOUT',
      { type: 'mobile.space.select', requestId, spaceId: target },
      { spaceId: target },
    );
  }

  /**
   * @param {{ timeoutMs?: number }} [params]
   * @returns {Promise<void>}
   */
  async checkLiveness(params = {}) {
    if (!this.isConnected) {
      throw new CloudGatewayError('云端连接已断开', { code: 'CONNECTION_CLOSED', retryable: true });
    }
    const timeoutMs = params?.timeoutMs ?? 3_000;
    const seq = ++this.pingSeq;
    return dispatchTrackedFrame(
      this.socket,
      this.pendingPings,
      seq,
      timeoutMs,
      '云端心跳探测超时',
      'PING_TIMEOUT',
      { type: 'mobile.ping', seq },
    );
  }

  /** @returns {Promise<void>} */
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.reconnectEnabled = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.#clearConnectionTimers();
    this.#rejectInflight(new CloudGatewayError('连接已关闭', { code: 'CLIENT_CLOSED' }));
    const ws = this.socket;
    this.socket = null;
    if (ws) {
      try { ws.close(1000, 'Client closed'); } catch { /* ignore */ }
    }
    this.#setConnectionState({ status: 'disconnected', reason: 'closed' });
  }
}
