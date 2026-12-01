import { normalizeServerUrl } from './cloud-store.js';

export const CLOUD_CLIENT_VERSION = '0.4.0';

/**
 * @typedef {{
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 * }} CloudApiOptions
 * @typedef {{
 *   spaceId?: string,
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 * }} CloudTokenLoginOptions
 */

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

/**
 * @param {string} [prefix]
 * @returns {string}
 */
export function createCloudId(prefix = 'req') {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '')}`;
  }
  const bytes = globalThis.crypto?.getRandomValues?.(new Uint8Array(8));
  const hex = bytes
    ? Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    : `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  return `${prefix}_${hex}`;
}

/**
 * @param {number} code
 * @param {string} reason
 * @returns {CloudGatewayError}
 */
export function authErrorFromClose(code, reason) {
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

/**
 * @param {number} code
 * @param {string} reason
 * @returns {boolean}
 */
export function isAuthClose(code, reason) {
  if (code === 4001 || code === 4003 || code === 4401) return true;
  const text = String(reason || '').trim();
  return text === 'UNAUTHORIZED'
    || text === 'AUTH_TIMEOUT'
    || text === 'JWT_IN_QUERY_FORBIDDEN'
    || text === 'RBAC_SPACE_ACCESS_DENIED';
}

/**
 * @param {Response} response
 * @returns {Promise<any>}
 */
async function readEnvelope(response) {
  /** @type {any} */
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

/**
 * @param {string} serverUrl
 * @param {string} path
 * @param {{
 *   method?: string,
 *   accessToken?: string,
 *   spaceId?: string,
 *   body?: unknown,
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 * }} [opts]
 * @returns {Promise<any>}
 */
async function apiJson(serverUrl, path, opts = {}) {
  const {
    method = 'GET',
    accessToken = '',
    spaceId = '',
    body = undefined,
    fetchImpl = globalThis.fetch,
    signal = undefined,
  } = opts;
  if (typeof fetchImpl !== 'function') {
    throw new CloudGatewayError('当前环境不支持网络请求', { code: 'FETCH_UNAVAILABLE' });
  }
  const origin = normalizeServerUrl(serverUrl);
  /** @type {Record<string, string>} */
  const headers = {
    Accept: 'application/json',
    'X-Wisle-Client-Version': CLOUD_CLIENT_VERSION,
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (spaceId) headers['X-Wisle-Space-Id'] = spaceId;
  if (body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';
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
 * @param {CloudApiOptions} [options]
 * @returns {Promise<any>}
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
 * @param {CloudApiOptions} [options]
 * @returns {Promise<any>}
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
 * @param {CloudTokenLoginOptions} [options]
 * @returns {Promise<{ accessToken: string, user: any, activeSpace: any, spaces: any[] }>}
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
 * @param {CloudApiOptions} [options]
 * @returns {Promise<any[]>}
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
 * @param {CloudApiOptions} [options]
 * @returns {Promise<any>}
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
 * @param {CloudApiOptions} [options]
 * @returns {Promise<any>}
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
