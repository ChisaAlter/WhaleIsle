import { buildMobileWsUrl, normalizeServerUrl } from './cloud-store.js';

const CLIENT_VERSION = '0.4.0';
const SUBPROTOCOL_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const LONG_HOST_METHODS = new Set([
  'pluginManager.installBundle',
  'pluginManager.removeBundle',
  'pluginManager.waitForInstall',
]);

export class CloudGatewayError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string, status?: number, retryable?: boolean }} [meta]
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = 'CloudGatewayError';
    this.code = meta.code || 'CLOUD_GATEWAY_ERROR';
    this.status = meta.status ?? 0;
    this.retryable = meta.retryable === true;
  }
}

function createId(prefix = 'req') {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '')}`;
  }
  const bytes = globalThis.crypto?.getRandomValues?.(new Uint8Array(8));
  const hex = bytes
    ? Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    : `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  return `${prefix}_${hex}`;
}

function authErrorFromClose(code, reason) {
  const cleanReason = String(reason || '').trim();
  if (code === 4003 || cleanReason === 'RBAC_SPACE_ACCESS_DENIED') {
    return new CloudGatewayError('没有访问该云端空间的权限（4003）', {
      code: 'RBAC_SPACE_ACCESS_DENIED',
      status: 403,
      retryable: false,
    });
  }
  return new CloudGatewayError(
    cleanReason && cleanReason !== 'UNAUTHORIZED'
      ? `云端登录认证失败：${cleanReason}`
      : '云端登录凭据无效或已过期，请重新登录',
    {
      code: cleanReason || 'UNAUTHORIZED',
      status: 401,
      retryable: false,
    },
  );
}

function isAuthClose(code, reason) {
  if (code === 4001 || code === 4003 || code === 4401) return true;
  const text = String(reason || '').trim();
  return text === 'UNAUTHORIZED'
    || text === 'AUTH_TIMEOUT'
    || text === 'JWT_IN_QUERY_FORBIDDEN'
    || text === 'RBAC_SPACE_ACCESS_DENIED';
}

async function readEnvelope(response) {
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || payload?.ok === false) {
    const err = payload?.error;
    const message = (typeof err?.message === 'string' && err.message.trim())
      || (typeof payload?.message === 'string' && payload.message.trim())
      || `云端请求失败（HTTP ${response.status}）`;
    throw new CloudGatewayError(message, {
      code: typeof err?.code === 'string' ? err.code : `HTTP_${response.status}`,
      status: response.status,
      retryable: err?.retryable === true || response.status >= 500,
    });
  }
  if (payload && typeof payload === 'object' && payload.ok === true && 'data' in payload) {
    return payload.data;
  }
  return payload;
}

async function apiJson(serverUrl, path, {
  method = 'GET',
  accessToken = '',
  spaceId = '',
  body = undefined,
  fetchImpl = globalThis.fetch,
  signal = undefined,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new CloudGatewayError('当前环境不支持网络请求', { code: 'FETCH_UNAVAILABLE' });
  }
  const origin = normalizeServerUrl(serverUrl);
  const headers = {
    Accept: 'application/json',
    'X-Wisle-Client-Version': CLIENT_VERSION,
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  if (spaceId) {
    headers['X-Wisle-Space-Id'] = spaceId;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
  }
  const response = await fetchImpl(`${origin}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  return readEnvelope(response);
}

/**
 * Discover server capabilities and authentication methods (`GET /api/v1/server-info`).
 * @param {string} serverUrl
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [options]
 */
export async function fetchServerInfo(serverUrl, options = {}) {
  return apiJson(serverUrl, '/api/v1/server-info', {
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
}

/**
 * Self-hosted password login (`POST /api/v1/auth/login`).
 * @param {string} serverUrl
 * @param {{ usernameOrEmail: string, password: string }} credentials
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [options]
 */
export async function loginWithPassword(serverUrl, { usernameOrEmail, password }, options = {}) {
  const user = String(usernameOrEmail || '').trim();
  const pass = String(password || '');
  if (!user || !pass) {
    throw new CloudGatewayError('请输入账号和密码', { code: 'VALIDATION_ERROR', status: 400 });
  }
  return apiJson(serverUrl, '/api/v1/auth/login', {
    method: 'POST',
    body: { usernameOrEmail: user, password: pass },
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
}

/**
 * Verify a Wisle Bearer JWT and load user/spaces summary (`GET /api/v1/auth/me`).
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {{ spaceId?: string, fetchImpl?: typeof fetch, signal?: AbortSignal }} [options]
 */
export async function loginWithToken(serverUrl, accessToken, options = {}) {
  const token = String(accessToken || '').trim();
  if (!token) {
    throw new CloudGatewayError('请输入 Wisle Bearer Token', { code: 'VALIDATION_ERROR', status: 400 });
  }
  const me = await apiJson(serverUrl, '/api/v1/auth/me', {
    accessToken: token,
    spaceId: options.spaceId || '',
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  return {
    accessToken: token,
    user: me?.user || null,
    activeSpace: me?.activeSpace || null,
    spaces: Array.isArray(me?.spaces) ? me.spaces : (me?.activeSpace ? [me.activeSpace] : []),
  };
}

/**
 * List spaces accessible to the current JWT (`GET /api/v1/spaces`).
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [options]
 */
export async function listCloudSpaces(serverUrl, accessToken, options = {}) {
  const data = await apiJson(serverUrl, '/api/v1/spaces', {
    accessToken,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  return Array.isArray(data?.items) ? data.items : (Array.isArray(data) ? data : []);
}

/**
 * Rotate refresh token (`POST /api/v1/auth/oauth/token`).
 * @param {string} serverUrl
 * @param {string} refreshToken
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [options]
 */
export async function refreshCloudToken(serverUrl, refreshToken, options = {}) {
  return apiJson(serverUrl, '/api/v1/auth/oauth/token', {
    method: 'POST',
    body: { grantType: 'refresh_token', refreshToken },
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
}

/**
 * Best-effort server logout (`POST /api/v1/auth/logout`).
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {string} [refreshToken]
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
export async function logoutCloudSession(serverUrl, accessToken, refreshToken = '', options = {}) {
  if (!accessToken) return { loggedOut: true };
  return apiJson(serverUrl, '/api/v1/auth/logout', {
    method: 'POST',
    accessToken,
    body: refreshToken ? { refreshToken } : {},
    fetchImpl: options.fetchImpl,
  });
}

/**
 * WebSocket client for Wisle-Cloud `WSS /mobile/v2/ws`.
 * Exposes the same transport contract as ChisaCode `DaemonClient` (`hostRpc`,
 * `gitRpc`, `subscribeHostMux`/`onMux`, `subscribeConnectionStatus`,
 * `getConnectionState`, `ensureConnected`, `checkLiveness`,
 * `subscribeTransportMode`, `getTransportMode`, `close`) so mobile/web UI
 * reuses 100% of chat, approval, files, Git, and Whale UI logic unchanged.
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
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.authFallbackTimer = null;
    this.connectPromise = null;
    this.socket = null;
    this.helloAck = null;
    this.authError = null;
    this.lastInboundAt = 0;
    this.pingSeq = 0;
    this.refreshAttemptedForAttempt = false;

    this.connectionState = { status: 'disconnected', reason: '', attempt: 0 };
    this.statusListeners = new Set();
    this.transportListeners = new Set();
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

  getConnectionState() {
    return { ...this.connectionState };
  }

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

  setReconnectEnabled(enabled) {
    this.reconnectEnabled = Boolean(enabled);
    if (!this.reconnectEnabled && this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  ensureConnected() {
    if (this.closed || this.authError) return;
    if (this.isConnected || this.connectPromise) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    void this.#openConnection({ isReconnect: true }).catch(() => {
      // Errors drive status transitions and reconnect scheduling internally.
    });
  }

  /**
   * Open the initial WebSocket session and await `mobile.hello_ack`.
   * Rejects on authentication rejection, close, or timeout.
   */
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

  #rejectInflight(error) {
    for (const [id, entry] of this.pendingRequests.entries()) {
      clearTimeout(entry.timer);
      this.pendingRequests.delete(id);
      entry.reject(error);
    }
    for (const [id, entry] of this.pendingSpaceSelects.entries()) {
      clearTimeout(entry.timer);
      this.pendingSpaceSelects.delete(id);
      entry.reject(error);
    }
    for (const [seq, entry] of this.pendingPings.entries()) {
      clearTimeout(entry.timer);
      this.pendingPings.delete(seq);
      entry.reject(error);
    }
  }

  #sendFrame(frame) {
    const ws = this.socket;
    if (!ws || ws.readyState !== 1) {
      throw new CloudGatewayError('云端连接已断开，草稿已保留', {
        code: 'CONNECTION_CLOSED',
        retryable: true,
      });
    }
    ws.send(JSON.stringify(frame));
  }

  #sendMuxSubscribe() {
    if (!this.isConnected || this.muxListeners.size === 0) return;
    this.#sendFrame({
      type: 'dshd.host.mux.subscribe',
      requestId: createId('mux'),
      ...(this.spaceId ? { spaceId: this.spaceId } : {}),
    });
  }

  #startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (!Number.isFinite(this.heartbeatIntervalMs) || this.heartbeatIntervalMs <= 0) return;
    this.heartbeatTimer = setInterval(() => {
      if (!this.isConnected) return;
      const elapsed = Date.now() - this.lastInboundAt;
      if (this.heartbeatTimeoutMs > 0 && elapsed > this.heartbeatTimeoutMs) {
        try {
          this.socket?.close(4008, 'HEARTBEAT_TIMEOUT');
        } catch { /* ignore */ }
        return;
      }
      try {
        this.#sendFrame({ type: 'mobile.ping', seq: ++this.pingSeq });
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
        // Reconnect scheduling continues inside #openConnection close handler.
      });
    }, delay);
  }

  #openConnection({ isReconnect }) {
    if (this.connectPromise) return this.connectPromise;

    this.#setConnectionState({
      status: 'connecting',
      reason: isReconnect ? 'reconnecting' : '',
      attempt: this.reconnectAttempt,
    });

    const promise = new Promise((resolve, reject) => {
      let settled = false;
      let handshakeDone = false;

      const wsUrl = buildMobileWsUrl(this.serverUrl, this.spaceId);
      const canCarrySubprotocol = SUBPROTOCOL_TOKEN_RE.test(this.accessToken);
      const protocols = canCarrySubprotocol
        ? ['wisle.v1', `bearer.${this.accessToken}`]
        : ['wisle.v1'];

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

      const connectTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.#clearConnectionTimers();
        try { ws.close(4000, 'CONNECT_TIMEOUT'); } catch { /* ignore */ }
        const timeoutErr = new CloudGatewayError('连接 Wisle 云端网关超时', {
          code: 'CONNECT_TIMEOUT',
          retryable: true,
        });
        if (isReconnect) {
          this.#scheduleReconnect(timeoutErr.message);
        } else {
          this.#setConnectionState({ status: 'disconnected', reason: timeoutErr.message });
        }
        reject(timeoutErr);
      }, this.connectTimeoutMs);

      const finishConnect = (ack) => {
        if (settled) return;
        settled = true;
        handshakeDone = true;
        clearTimeout(connectTimer);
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
        this.#sendMuxSubscribe();
        this.onSpaceChanged?.(ack);
        resolve(ack);
      };

      const failAttempt = async (error, { authRejected = false } = {}) => {
        if (this.socket !== ws) return;
        clearTimeout(connectTimer);
        this.#clearConnectionTimers();
        this.socket = null;
        this.#rejectInflight(error);

        if (authRejected && await this.#tryRefreshToken()) {
          if (!settled) {
            settled = true;
            this.connectPromise = null;
            this.#openConnection({ isReconnect }).then(resolve, reject);
          } else if (this.reconnectEnabled && !this.closed) {
            this.#scheduleReconnect('令牌已刷新，正在重连');
          }
          return;
        }

        if (authRejected) {
          this.authError = error;
          this.reconnectEnabled = false;
          this.onAuthError?.(error);
          this.#setConnectionState({ status: 'disconnected', reason: error.message });
          if (!settled) {
            settled = true;
            reject(error);
          }
          return;
        }

        if (!settled) {
          settled = true;
          if (isReconnect && this.reconnectEnabled && !this.closed) {
            this.#scheduleReconnect(error.message);
          } else {
            this.#setConnectionState({ status: 'disconnected', reason: error.message });
          }
          reject(error);
          return;
        }

        if (this.closed) {
          this.#setConnectionState({ status: 'disconnected', reason: 'closed' });
        } else if (this.reconnectEnabled) {
          this.#scheduleReconnect(error.message);
        } else {
          this.#setConnectionState({ status: 'disconnected', reason: error.message });
        }
      };

      ws.addEventListener('open', () => {
        if (this.closed || this.socket !== ws) {
          try { ws.close(1000, 'Client closed'); } catch { /* ignore */ }
          return;
        }
        this.lastInboundAt = Date.now();
        const sendFirstFrameAuth = () => {
          if (this.closed || this.socket !== ws || handshakeDone || ws.readyState !== 1) return;
          ws.send(JSON.stringify({
            type: 'mobile.auth',
            token: this.accessToken,
            ...(this.spaceId ? { spaceId: this.spaceId } : {}),
          }));
        };
        if (!canCarrySubprotocol || this.firstFrameAuthDelayMs === 0) {
          sendFirstFrameAuth();
        } else {
          this.authFallbackTimer = setTimeout(sendFirstFrameAuth, this.firstFrameAuthDelayMs);
        }
      });

      ws.addEventListener('message', (event) => {
        if (this.closed || this.socket !== ws) return;
        this.lastInboundAt = Date.now();
        let frame;
        try {
          frame = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
        } catch {
          return;
        }
        if (!frame || typeof frame !== 'object') return;

        if (frame.type === 'mobile.hello_ack') {
          if (!handshakeDone) {
            finishConnect(frame);
          } else {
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
          return;
        }

        if (frame.type === 'mobile.pong') {
          const seq = typeof frame.seq === 'number' ? frame.seq : null;
          if (seq !== null && this.pendingPings.has(seq)) {
            const entry = this.pendingPings.get(seq);
            clearTimeout(entry.timer);
            this.pendingPings.delete(seq);
            entry.resolve();
          } else if (this.pendingPings.size > 0) {
            for (const [k, entry] of this.pendingPings.entries()) {
              clearTimeout(entry.timer);
              this.pendingPings.delete(k);
              entry.resolve();
            }
          }
          return;
        }

        if (frame.type === 'dshd.host.rpc.response' || frame.type === 'dshd.git.rpc.response') {
          const payload = frame.payload;
          const requestId = typeof payload?.requestId === 'string' ? payload.requestId : '';
          if (requestId && this.pendingSpaceSelects.has(requestId)) {
            const pendingSelect = this.pendingSpaceSelects.get(requestId);
            clearTimeout(pendingSelect.timer);
            this.pendingSpaceSelects.delete(requestId);
            if (payload?.ok === true) {
              pendingSelect.resolve(payload.value ?? this.helloAck);
            } else {
              pendingSelect.reject(new CloudGatewayError(
                String(payload?.error || '切换云端空间失败'),
                { code: 'SPACE_SELECT_FAILED' },
              ));
            }
            return;
          }
          if (requestId && this.pendingRequests.has(requestId)) {
            const entry = this.pendingRequests.get(requestId);
            clearTimeout(entry.timer);
            this.pendingRequests.delete(requestId);
            entry.resolve(payload);
          }
          return;
        }

        if (frame.type === 'dshd.host.mux.frame') {
          const muxFrame = {
            rpcId: frame.payload?.rpcId,
            envelope: frame.payload?.envelope ?? null,
          };
          for (const listener of [...this.muxListeners]) {
            try {
              listener(muxFrame);
            } catch { /* isolate consumer errors */ }
          }
        }
      });

      ws.addEventListener('error', () => {
        // Browser WebSockets emit 'error' right before 'close'; let 'close' carry the reason/code
        // unless the socket never transitions to close.
      });

      ws.addEventListener('close', (event) => {
        const code = event?.code ?? 1006;
        const reason = event?.reason ?? '';
        const authRejected = isAuthClose(code, reason);
        const error = authRejected
          ? authErrorFromClose(code, reason)
          : new CloudGatewayError(
            this.closed ? '连接已关闭' : (reason || `云端连接已断开 (${code})`),
            { code: 'CONNECTION_CLOSED', retryable: !this.closed },
          );
        void failAttempt(error, { authRejected });
      });
    }).finally(() => {
      if (this.connectPromise === promise) {
        this.connectPromise = null;
      }
    });

    this.connectPromise = promise;
    return promise;
  }

  /**
   * Call a ChisaCode v2 Host RPC method (`dshd.host.rpc.request`).
   * Returns `{ requestId, ok, value, error }` identically to `DaemonClient.hostRpc`.
   * @param {string} method
   * @param {unknown} [payload]
   * @param {string} [requestId]
   */
  async hostRpc(method, payload = {}, requestId = undefined) {
    if (!this.isConnected) {
      throw new CloudGatewayError('云端连接已断开，草稿已保留', {
        code: 'CONNECTION_CLOSED',
        retryable: true,
      });
    }
    const resolvedId = requestId || createId('rpc');
    const timeoutMs = LONG_HOST_METHODS.has(method) ? 720_000 : this.rpcTimeoutMs;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(resolvedId);
        reject(new CloudGatewayError(`云端请求超时：${method}`, { code: 'RPC_TIMEOUT', retryable: true }));
      }, timeoutMs);
      this.pendingRequests.set(resolvedId, { resolve, reject, timer });
      try {
        this.#sendFrame({
          type: 'dshd.host.rpc.request',
          requestId: resolvedId,
          method,
          payload,
          ...(this.spaceId ? { spaceId: this.spaceId } : {}),
        });
      } catch (err) {
        clearTimeout(timer);
        this.pendingRequests.delete(resolvedId);
        reject(err);
      }
    });
  }

  /**
   * Call a ChisaCode v2 Git RPC action (`dshd.git.rpc.request`).
   * Returns `{ requestId, ok, value, error }` identically to `DaemonClient.gitRpc`.
   * @param {string} action
   * @param {string} cwd
   * @param {unknown} [payload]
   * @param {string} [requestId]
   */
  async gitRpc(action, cwd = '.', payload = {}, requestId = undefined) {
    if (!this.isConnected) {
      throw new CloudGatewayError('云端连接已断开，草稿已保留', {
        code: 'CONNECTION_CLOSED',
        retryable: true,
      });
    }
    const resolvedId = requestId || createId('git');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(resolvedId);
        reject(new CloudGatewayError(`云端 Git 请求超时：${action}`, { code: 'GIT_TIMEOUT', retryable: true }));
      }, this.gitTimeoutMs);
      this.pendingRequests.set(resolvedId, { resolve, reject, timer });
      try {
        this.#sendFrame({
          type: 'dshd.git.rpc.request',
          requestId: resolvedId,
          action,
          cwd: cwd || '.',
          payload,
          ...(this.spaceId ? { spaceId: this.spaceId } : {}),
        });
      } catch (err) {
        clearTimeout(timer);
        this.pendingRequests.delete(resolvedId);
        reject(err);
      }
    });
  }

  /**
   * Subscribe to Space Mux frames (`dshd.host.mux.frame`).
   * Mirrors `DaemonClient.subscribeHostMux`.
   * @param {(frame: { rpcId?: string, envelope: any }) => void} onFrame
   * @returns {() => void}
   */
  subscribeHostMux(onFrame) {
    if (typeof onFrame !== 'function') return () => {};
    const wasEmpty = this.muxListeners.size === 0;
    this.muxListeners.add(onFrame);
    if (wasEmpty && this.isConnected) {
      try {
        this.#sendMuxSubscribe();
      } catch { /* ignore */ }
    }
    return () => {
      if (!this.muxListeners.delete(onFrame)) return;
      if (this.muxListeners.size === 0 && this.isConnected) {
        try {
          this.#sendFrame({
            type: 'dshd.host.mux.unsubscribe',
            requestId: createId('mux'),
          });
        } catch { /* ignore */ }
      }
    };
  }

  /**
   * Alias of `subscribeHostMux` for direct callers using `onMux(listener)`.
   * @param {(frame: { rpcId?: string, envelope: any }) => void} onFrame
   * @returns {() => void}
   */
  onMux(onFrame) {
    return this.subscribeHostMux(onFrame);
  }

  /**
   * Switch the active Space on the open WebSocket connection (`mobile.space.select`).
   * @param {string} spaceId
   * @param {string} [spaceName]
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
    const requestId = createId('spc');
    if (spaceName) this.spaceName = spaceName;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingSpaceSelects.delete(requestId);
        reject(new CloudGatewayError('切换云端空间超时', { code: 'SPACE_SELECT_TIMEOUT', retryable: true }));
      }, this.rpcTimeoutMs);
      this.pendingSpaceSelects.set(requestId, { spaceId: target, resolve, reject, timer });
      try {
        this.#sendFrame({
          type: 'mobile.space.select',
          requestId,
          spaceId: target,
        });
      } catch (err) {
        clearTimeout(timer);
        this.pendingSpaceSelects.delete(requestId);
        reject(err);
      }
    });
  }

  /**
   * Probe socket liveness with `mobile.ping` / `mobile.pong`.
   * @param {{ timeoutMs?: number }} [params]
   */
  async checkLiveness(params = {}) {
    if (!this.isConnected) {
      throw new CloudGatewayError('云端连接已断开', { code: 'CONNECTION_CLOSED', retryable: true });
    }
    const timeoutMs = params?.timeoutMs ?? 3_000;
    const seq = ++this.pingSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingPings.delete(seq);
        reject(new CloudGatewayError('云端心跳探测超时', { code: 'PING_TIMEOUT', retryable: true }));
      }, timeoutMs);
      this.pendingPings.set(seq, { resolve, reject, timer });
      try {
        this.#sendFrame({ type: 'mobile.ping', seq });
      } catch (err) {
        clearTimeout(timer);
        this.pendingPings.delete(seq);
        reject(err);
      }
    });
  }

  /**
   * Close the WebSocket and cancel reconnects and pending requests.
   */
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
      try {
        ws.close(1000, 'Client closed');
      } catch { /* ignore */ }
    }
    this.#setConnectionState({ status: 'disconnected', reason: 'closed' });
  }
}
