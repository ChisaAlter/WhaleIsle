import { normalizeCloudSpaceSummary, normalizeServerUrl } from './cloud-store.js';
import {
  normalizeBillingAccount,
  normalizeBillingLedgerItems,
  normalizeSubscriptionSummary,
} from './cloud-billing.js';

const CLOUD_CLIENT_VERSION = '0.4.0';
const VALID_REDEEM_PLAN_IDS = new Set(['pro', 'max']);
const VALID_REDEEM_ACTIONS = new Set(['activate', 'extend', 'upgrade']);
const SUB_BOOL_FIELDS = ['allowCloudSandbox', 'allowHandoff', 'allowBundleSync', 'enforcementEnabled'];
const SUB_NUM_FIELDS = ['includedComputeMinutes', 'usedComputeMinutes', 'remainingComputeMinutes'];
const SPACE_BOOL_FIELDS = ['sandboxMachineSizeExplicit', 'sandboxConfigAllowed'];

/**
 * @param {unknown} val
 * @returns {val is Record<string, any>}
 */
function isPlainObject(val) {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

/**
 * @param {unknown} val
 * @returns {string}
 */
function strictExactString(val) {
  return typeof val === 'string' ? val : '';
}

/**
 * @param {unknown} val
 * @returns {boolean}
 */
function isStrictNonEmptyId(val) {
  return typeof val === 'string' && val.length > 0 && val.trim() === val;
}

/**
 * @param {Record<string, any>} obj
 * @param {string[]} keys
 * @returns {boolean}
 */
function hasRequiredBooleans(obj, keys) {
  return keys.every((key) => typeof obj[key] === 'boolean');
}

/**
 * @param {Record<string, any>} obj
 * @param {string[]} keys
 * @returns {boolean}
 */
function hasRequiredNonNegativeNumbers(obj, keys) {
  return keys.every((key) => typeof obj[key] === 'number' && Number.isFinite(obj[key]) && obj[key] >= 0);
}

/**
 * @param {unknown} rawUrl
 * @returns {string}
 */
export function normalizeSafeExternalHttpUrl(rawUrl) {
  const text = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!text) {
    throw new CloudGatewayError('缺少外部授权链接', { code: 'VALIDATION_ERROR', status: 400 });
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new CloudGatewayError('外部授权链接格式无效', { code: 'VALIDATION_ERROR', status: 400 });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new CloudGatewayError('外部授权链接仅支持 http 或 https 协议', { code: 'VALIDATION_ERROR', status: 400 });
  }
  if (parsed.username || parsed.password) {
    throw new CloudGatewayError('外部授权链接不可包含内嵌凭据', { code: 'VALIDATION_ERROR', status: 400 });
  }
  return parsed.toString();
}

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
 * @returns {Promise<{ accessToken: string, user: any, activeSpace: import('./cloud-store.js').CloudSpaceSummary | null, spaces: import('./cloud-store.js').CloudSpaceSummary[] }>}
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
  const activeSpace = normalizeCloudSpaceSummary(me?.activeSpace);
  const rawSpaces = Array.isArray(me?.spaces) ? me.spaces : (activeSpace ? [activeSpace] : []);
  const spaces = rawSpaces
    .map((/** @type {unknown} */ item) => normalizeCloudSpaceSummary(item))
    .filter((/** @type {import('./cloud-store.js').CloudSpaceSummary | null} */ item) => item !== null);
  return {
    accessToken: token,
    user: me?.user || null,
    activeSpace,
    spaces: spaces.length > 0 ? spaces : (activeSpace ? [activeSpace] : []),
  };
}

export const fetchCurrentUser = loginWithToken;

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

/**
 * @typedef {{ id: string, name: string, kind: string, startUrl: string }} CloudAuthProvider
 * @typedef {{
 *   provider: string,
 *   name?: string,
 *   kind?: string,
 *   authorizeUrl: string,
 *   state?: string,
 *   nonce?: string,
 *   callbackUrl?: string,
 *   expiresAtMs?: number | null,
 * }} CloudExternalAuthStart
 * @typedef {import('./cloud-billing.js').CloudSubscriptionSummary} CloudSubscriptionSummary
 * @typedef {import('./cloud-billing.js').CloudRedeemResult} CloudRedeemResult
 * @typedef {import('./cloud-billing.js').CloudBillingAccount} CloudBillingAccount
 * @typedef {import('./cloud-billing.js').CloudBillingLedgerItem} CloudBillingLedgerItem
 * @typedef {import('./cloud-billing.js').CloudBillingSummary} CloudBillingSummary
 */

/**
 * @param {unknown} raw
 * @param {string} [fallback]
 * @returns {string}
 */
function nonEmptyString(raw, fallback = '') {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : fallback;
}

/**
 * @param {unknown} rawStart
 * @param {string} fallbackStart
 * @returns {string}
 */
function sanitizeProviderStartUrl(rawStart, fallbackStart) {
  if (typeof rawStart !== 'string' || !rawStart.trim()) return fallbackStart;
  const trimmed = rawStart.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    return normalizeSafeExternalHttpUrl(trimmed);
  } catch {
    return '';
  }
}

/**
 * @param {any} item
 * @returns {CloudAuthProvider | null}
 */
function normalizeAuthProvider(item) {
  if (!item || typeof item !== 'object') return null;
  const id = nonEmptyString(item.id);
  if (!id) return null;
  const fallbackStart = `/api/v1/auth/external/${encodeURIComponent(id)}/start`;
  return {
    id,
    name: nonEmptyString(item.name, id),
    kind: nonEmptyString(item.kind, 'oidc'),
    startUrl: sanitizeProviderStartUrl(item.startUrl, fallbackStart),
  };
}

/**
 * List enabled third-party OAuth/OIDC login providers (`GET /api/v1/auth/providers`).
 * @param {string} serverUrl
 * @param {CloudApiOptions} [options]
 * @returns {Promise<CloudAuthProvider[]>}
 */
export async function fetchAuthProviders(serverUrl, options = {}) {
  const data = await apiJson(serverUrl, '/api/v1/auth/providers', {
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  const list = Array.isArray(data?.providers) ? data.providers : (Array.isArray(data) ? data : []);
  /** @type {CloudAuthProvider[]} */
  const out = [];
  for (const item of list) {
    const provider = normalizeAuthProvider(item);
    if (provider) out.push(provider);
  }
  return out;
}

/**
 * @param {Record<string, unknown>} params
 * @returns {URLSearchParams}
 */
function buildExternalAuthQuery(params) {
  const query = new URLSearchParams({ format: 'json' });
  const keys = ['clientId', 'redirectUri', 'codeChallenge', 'codeChallengeMethod', 'state', 'scope'];
  for (const key of keys) {
    const val = nonEmptyString(params[key]);
    if (val) query.set(key, val);
  }
  return query;
}

/**
 * @param {any} data
 * @param {string} cleanProvider
 * @returns {CloudExternalAuthStart}
 */
function normalizeExternalAuthResponse(data, cleanProvider) {
  const authorizeUrl = normalizeSafeExternalHttpUrl(data?.authorizeUrl);
  /** @type {CloudExternalAuthStart} */
  const res = {
    provider: nonEmptyString(data?.provider, cleanProvider),
    authorizeUrl,
    expiresAtMs: typeof data?.expiresAtMs === 'number' ? data.expiresAtMs : null,
  };
  if (typeof data?.name === 'string') res.name = data.name;
  if (typeof data?.kind === 'string') res.kind = data.kind;
  if (typeof data?.state === 'string') res.state = data.state;
  if (typeof data?.nonce === 'string') res.nonce = data.nonce;
  if (typeof data?.callbackUrl === 'string') res.callbackUrl = data.callbackUrl;
  return res;
}

/**
 * Start a third-party OAuth/OIDC flow and return a validated HTTP(S) `authorizeUrl`
 * (`GET /api/v1/auth/external/:provider/start`).
 * @param {string} serverUrl
 * @param {string} provider
 * @param {{
 *   clientId?: string,
 *   redirectUri?: string,
 *   codeChallenge?: string,
 *   codeChallengeMethod?: string,
 *   state?: string,
 *   scope?: string,
 * }} [params]
 * @param {CloudApiOptions} [options]
 * @returns {Promise<CloudExternalAuthStart>}
 */
export async function startExternalAuth(serverUrl, provider, params = {}, options = {}) {
  const cleanProvider = nonEmptyString(provider);
  if (!cleanProvider) {
    throw new CloudGatewayError('缺少第三方登录提供方 ID', { code: 'VALIDATION_ERROR', status: 400 });
  }
  const query = buildExternalAuthQuery(params);
  const path = `/api/v1/auth/external/${encodeURIComponent(cleanProvider)}/start?${query.toString()}`;
  const data = await apiJson(serverUrl, path, {
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  return normalizeExternalAuthResponse(data, cleanProvider);
}

/**
 * Fetch billing account balance, periodic quota usage, and recent ledger entries
 * (`GET /api/v1/billing/account` + `GET /api/v1/billing/ledger`).
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {{
 *   spaceId?: string,
 *   limit?: number,
 *   offset?: number,
 *   kind?: string,
 *   includeLedger?: boolean,
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 * }} [options]
 * @returns {Promise<CloudBillingSummary>}
 */
export async function fetchBillingSummary(serverUrl, accessToken, options = {}) {
  const token = String(accessToken || '').trim();
  if (!token) {
    throw new CloudGatewayError('缺少 Wisle 登录凭据', { code: 'UNAUTHORIZED', status: 401 });
  }
  const spaceId = typeof options.spaceId === 'string' ? options.spaceId.trim() : '';
  const limit = Number.isInteger(options.limit) && Number(options.limit) > 0 ? Number(options.limit) : 10;
  const offset = Number.isInteger(options.offset) && Number(options.offset) >= 0 ? Number(options.offset) : 0;
  const accountQuery = spaceId ? `?spaceId=${encodeURIComponent(spaceId)}` : '';
  const ledgerParams = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (spaceId) ledgerParams.set('spaceId', spaceId);
  if (typeof options.kind === 'string' && options.kind.trim()) ledgerParams.set('kind', options.kind.trim());

  const accountPromise = apiJson(serverUrl, `/api/v1/billing/account${accountQuery}`, {
    accessToken: token,
    spaceId,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  const ledgerPromise = options.includeLedger === false
    ? Promise.resolve({ items: [], total: 0, limit, offset })
    : apiJson(serverUrl, `/api/v1/billing/ledger?${ledgerParams.toString()}`, {
      accessToken: token,
      spaceId,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
    }).catch((err) => {
      if (err instanceof CloudGatewayError && err.status === 404) {
        return { items: [], total: 0, limit, offset };
      }
      throw err;
    });

  const [rawAccount, rawLedger] = await Promise.all([accountPromise, ledgerPromise]);
  const account = normalizeBillingAccount(rawAccount);
  const items = normalizeBillingLedgerItems(rawLedger, account.currency);
  return {
    account,
    items,
    total: Number.isFinite(Number(rawLedger?.total)) ? Number(rawLedger.total) : items.length,
    limit: Number.isFinite(Number(rawLedger?.limit)) ? Number(rawLedger.limit) : limit,
    offset: Number.isFinite(Number(rawLedger?.offset)) ? Number(rawLedger.offset) : offset,
    ...account,
  };
}

/**
 * Export a cloud Space session into a Portable Session Bundle v1 payload
 * (`POST /api/v1/spaces/:spaceId/sessions/:sessionId/export`).
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {string} spaceId
 * @param {string} sessionId
 * @param {{ body?: Record<string, unknown>, fetchImpl?: typeof fetch, signal?: AbortSignal }} [options]
 * @returns {Promise<Record<string, any>>}
 */
export async function exportCloudSessionBundle(serverUrl, accessToken, spaceId, sessionId, options = {}) {
  const token = String(accessToken || '').trim();
  const cleanSpace = String(spaceId || '').trim();
  const cleanSession = String(sessionId || '').trim();
  if (!token) throw new CloudGatewayError('缺少 Wisle 登录凭据', { code: 'UNAUTHORIZED', status: 401 });
  if (!cleanSpace || !cleanSession) {
    throw new CloudGatewayError('导出会话包需要有效的空间与会话 ID', { code: 'VALIDATION_ERROR', status: 400 });
  }
  const apiPath = `/api/v1/spaces/${encodeURIComponent(cleanSpace)}/sessions/${encodeURIComponent(cleanSession)}/export`;
  return apiJson(serverUrl, apiPath, {
    method: 'POST',
    accessToken: token,
    spaceId: cleanSpace,
    body: options.body ?? {},
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
}

/**
 * Import a Portable Session Bundle v1 payload into a target cloud Space
 * (`POST /api/v1/spaces/:spaceId/sessions/import`).
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {string} spaceId
 * @param {Record<string, any>} bundle
 * @param {CloudApiOptions} [options]
 * @returns {Promise<Record<string, any>>}
 */
export async function importCloudSessionBundle(serverUrl, accessToken, spaceId, bundle, options = {}) {
  const token = String(accessToken || '').trim();
  const cleanSpace = String(spaceId || '').trim();
  if (!token) throw new CloudGatewayError('缺少 Wisle 登录凭据', { code: 'UNAUTHORIZED', status: 401 });
  if (!cleanSpace) {
    throw new CloudGatewayError('导入会话包需要目标空间 ID', { code: 'VALIDATION_ERROR', status: 400 });
  }
  if (!bundle || typeof bundle !== 'object' || !bundle.manifest || typeof bundle.manifest !== 'object') {
    throw new CloudGatewayError('会话 Bundle 缺少有效的 manifest', { code: 'VALIDATION_ERROR', status: 400 });
  }
  if (typeof bundle.eventsGzipBase64 !== 'string' && typeof bundle.eventsBase64 !== 'string') {
    throw new CloudGatewayError('会话 Bundle 缺少压缩或编码后的事件流', { code: 'VALIDATION_ERROR', status: 400 });
  }
  const apiPath = `/api/v1/spaces/${encodeURIComponent(cleanSpace)}/sessions/import`;
  return apiJson(serverUrl, apiPath, {
    method: 'POST',
    accessToken: token,
    spaceId: cleanSpace,
    body: bundle,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
}

/**
 * @param {Record<string, any>} rawSub
 * @param {string} subPlan
 * @returns {boolean}
 */
function hasValidRedeemSubscription(rawSub, subPlan) {
  const subId = isStrictNonEmptyId(rawSub.subscriptionId);
  return (
    subId &&
    VALID_REDEEM_PLAN_IDS.has(subPlan) &&
    hasRequiredBooleans(rawSub, SUB_BOOL_FIELDS) &&
    hasRequiredNonNegativeNumbers(rawSub, SUB_NUM_FIELDS)
  );
}

/**
 * @param {Record<string, any>} rawRedemption
 * @param {string} expectedPlan
 * @returns {boolean}
 */
function hasValidRedeemRecord(rawRedemption, expectedPlan) {
  const redId = isStrictNonEmptyId(rawRedemption.id);
  const redAction = strictExactString(rawRedemption.action);
  const grantedValid =
    typeof rawRedemption.grantedMinutes === 'number' &&
    Number.isFinite(rawRedemption.grantedMinutes) &&
    rawRedemption.grantedMinutes >= 0;
  const daysValid =
    typeof rawRedemption.durationDays === 'number' &&
    Number.isFinite(rawRedemption.durationDays) &&
    rawRedemption.durationDays > 0;
  return (
    redId &&
    strictExactString(rawRedemption.planId) === expectedPlan &&
    VALID_REDEEM_ACTIONS.has(redAction) &&
    grantedValid &&
    daysValid
  );
}

/**
 * @param {unknown} data
 * @returns {CloudRedeemResult}
 */
function parseRedeemReceipt(data) {
  if (!isPlainObject(data) || !isPlainObject(data.subscription) || !isPlainObject(data.redemption)) {
    throw new CloudGatewayError('服务器未返回有效的订阅兑换凭据', { code: 'INVALID_RESPONSE', status: 500 });
  }
  const rawSub = data.subscription;
  const subPlan = strictExactString(rawSub.planId);
  if (!hasValidRedeemSubscription(rawSub, subPlan) || !hasValidRedeemRecord(data.redemption, subPlan)) {
    throw new CloudGatewayError('服务器未返回有效的订阅兑换凭据', { code: 'INVALID_RESPONSE', status: 500 });
  }
  return {
    subscription: normalizeSubscriptionSummary(rawSub),
    redemption: data.redemption,
  };
}

/**
 * Redeem a Wisle Cloud subscription code (`POST /api/v1/billing/redeem`).
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {string} code
 * @param {{ spaceId?: string, fetchImpl?: typeof fetch, signal?: AbortSignal }} [options]
 * @returns {Promise<CloudRedeemResult>}
 */
export async function redeemSubscriptionCode(serverUrl, accessToken, code, options = {}) {
  const token = String(accessToken || '').trim();
  const cleanCode = String(code || '').trim();
  const spaceId = typeof options.spaceId === 'string' ? options.spaceId.trim() : '';
  if (!token) throw new CloudGatewayError('缺少 Wisle 登录凭据', { code: 'UNAUTHORIZED', status: 401 });
  if (!cleanCode) {
    throw new CloudGatewayError('请输入订阅兑换码', { code: 'VALIDATION_ERROR', status: 400 });
  }
  const data = await apiJson(serverUrl, '/api/v1/billing/redeem', {
    method: 'POST',
    accessToken: token,
    spaceId,
    body: spaceId ? { code: cleanCode, spaceId } : { code: cleanCode },
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  return parseRedeemReceipt(data);
}

/**
 * @param {Record<string, any>} rawSpace
 * @param {string} cleanSpace
 * @returns {boolean}
 */
function hasValidUpdatedSpaceFields(rawSpace, cleanSpace) {
  if (strictExactString(rawSpace.id) !== cleanSpace) return false;
  const size = strictExactString(rawSpace.sandboxMachineSize);
  if (size !== 's_1c2g' && size !== 'm_2c4g') return false;
  if (!hasRequiredBooleans(rawSpace, SPACE_BOOL_FIELDS)) return false;
  return (
    'ownerUserId' in rawSpace &&
    (rawSpace.ownerUserId === null || isStrictNonEmptyId(rawSpace.ownerUserId))
  );
}

/**
 * @param {unknown} data
 * @param {string} cleanSpace
 * @returns {import('./cloud-store.js').CloudSpaceSummary}
 */
function parseUpdatedSpaceSandbox(data, cleanSpace) {
  if (!isPlainObject(data)) {
    throw new CloudGatewayError('服务器未返回有效的空间算力配置', { code: 'INVALID_RESPONSE', status: 500 });
  }
  if (data.space !== undefined && data.space !== null && !isPlainObject(data.space)) {
    throw new CloudGatewayError('服务器未返回有效的空间算力配置', { code: 'INVALID_RESPONSE', status: 500 });
  }
  const rawSpace = isPlainObject(data.space) ? data.space : data;
  const normalized = isPlainObject(rawSpace) && hasValidUpdatedSpaceFields(rawSpace, cleanSpace)
    ? normalizeCloudSpaceSummary(rawSpace)
    : null;
  if (!normalized) {
    throw new CloudGatewayError('服务器未返回有效的空间算力配置', { code: 'INVALID_RESPONSE', status: 500 });
  }
  return normalized;
}

/**
 * Update the sandbox machine specification for a Space (`PATCH /api/v1/spaces/:spaceId/sandbox-config`).
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {string} spaceId
 * @param {string} machineSize
 * @param {CloudApiOptions} [options]
 * @returns {Promise<import('./cloud-store.js').CloudSpaceSummary>}
 */
export async function updateSpaceSandboxConfig(serverUrl, accessToken, spaceId, machineSize, options = {}) {
  const token = String(accessToken || '').trim();
  const cleanSpace = String(spaceId || '').trim();
  const cleanSize = String(machineSize || '').trim();
  if (!token) throw new CloudGatewayError('缺少 Wisle 登录凭据', { code: 'UNAUTHORIZED', status: 401 });
  if (!cleanSpace) {
    throw new CloudGatewayError('更新算力规格需要有效的空间 ID', { code: 'VALIDATION_ERROR', status: 400 });
  }
  if (cleanSize !== 's_1c2g' && cleanSize !== 'm_2c4g') {
    throw new CloudGatewayError('算力规格仅支持 1C/2G (s_1c2g) 或 2C/4G (m_2c4g)', { code: 'VALIDATION_ERROR', status: 400 });
  }
  const apiPath = `/api/v1/spaces/${encodeURIComponent(cleanSpace)}/sandbox-config`;
  const data = await apiJson(serverUrl, apiPath, {
    method: 'PATCH',
    accessToken: token,
    spaceId: cleanSpace,
    body: { machineSize: cleanSize },
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  return parseUpdatedSpaceSandbox(data, cleanSpace);
}
