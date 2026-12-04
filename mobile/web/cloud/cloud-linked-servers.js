/**
 * Federated self-hosted Wisle-Cloud directory, non-secret local cache,
 * and one-click node switching helpers (`mobile/web/cloud/cloud-linked-servers.js`).
 */

import {
  CloudGatewayError,
  apiJson,
  normalizeSafeExternalHttpUrl,
} from './cloud-api.js';
import { startExternalAuth } from './cloud-client.js';
import { formatCloudUiError, isSameCloudSession } from './cloud-session-ops.js';
import { CLOUD_LINKED_SERVERS_KEY, normalizeServerUrl } from './cloud-store.js';

const OIDC_PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   serverOrigin: string,
 *   serverId: string | null,
 *   oidcProviderId: string,
 *   oidcClientId: string,
 *   redirectUri: string,
 *   allowAnyWisleUser: boolean,
 *   createdAtMs: number,
 *   updatedAtMs: number,
 *   lastUsedAtMs: number | null,
 * }} CloudLinkedServer
 * @typedef {{
 *   server: CloudLinkedServer,
 *   oidcClientSecret: string,
 *   oidcIssuer: string,
 *   oidcEnvSnippet: string,
 * }} CloudLinkedServerSecretResult
 * @typedef {{
 *   key: string,
 *   seq: number,
 *   actionSeq: number,
 *   loaded: boolean,
 *   loading: boolean,
 *   busy: boolean,
 *   enabled: boolean,
 *   cached: boolean,
 *   issuer: string,
 *   servers: CloudLinkedServer[],
 *   error: string,
 *   message: string,
 *   nameInput: string,
 *   originInput: string,
 *   allowAnyInput: boolean,
 *   secretResult: {
 *     serverId: string,
 *     serverName: string,
 *     oidcClientSecret: string,
 *     oidcEnvSnippet: string,
 *     copied: boolean,
 *   } | null,
 *   pendingSwitchUrl: string,
 *   pendingSwitchLabel: string,
 * }} LinkedServersUiState
 * @typedef {import('./cloud-store.js').CloudSessionState} CloudSessionState
 */

/** @param {unknown} val @returns {val is Record<string, any>} */
function isPlainObject(val) {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

/** @param {unknown} val @param {string} fieldName @param {number} maxLen @returns {string} */
function requireNonEmptyText(val, fieldName, maxLen) {
  if (typeof val !== 'string') {
    throw new CloudGatewayError(`${fieldName} 不能为空`, { code: 'VALIDATION_ERROR', status: 400 });
  }
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > maxLen || /[\0\r\n]/.test(trimmed)) {
    throw new CloudGatewayError(`${fieldName} 格式无效`, { code: 'VALIDATION_ERROR', status: 400 });
  }
  return trimmed;
}

/** @param {unknown} val @param {string} fieldName @returns {string} */
function requireMultilineSnippet(val, fieldName) {
  if (typeof val !== 'string') {
    throw new CloudGatewayError(`服务器未返回有效的 ${fieldName}`, { code: 'INVALID_RESPONSE', status: 500 });
  }
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 8192 || trimmed.includes('\0')) {
    throw new CloudGatewayError(`服务器未返回有效的 ${fieldName}`, { code: 'INVALID_RESPONSE', status: 500 });
  }
  return trimmed;
}

/** @param {unknown} val @returns {number} */
function toFiniteMs(val) {
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : 0;
}

/** @param {unknown} val @returns {number | null} */
function toNullableMs(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : null;
}

/** @param {string} host @returns {boolean} */
function isLocalOrPrivateHost(host) {
  const clean = host.trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (clean === 'localhost' || clean === '127.0.0.1' || clean === '::1') return true;
  const parts = clean.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = nums;
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

/**
 * Validate a strict bare server origin (`https://` or local/private `http://` without path, query, hash, or credentials).
 * @param {unknown} rawOrigin
 * @returns {string}
 */
export function validateLinkedServerOrigin(rawOrigin) {
  const raw = typeof rawOrigin === 'string' ? rawOrigin.trim() : '';
  if (/[?#]/.test(raw)) {
    throw new CloudGatewayError('联邦节点地址必须是纯源地址，不可包含路径、参数或锚点', {
      code: 'VALIDATION_ERROR',
      status: 400,
    });
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw) && !/^https?:\/\//i.test(raw)) {
    throw new CloudGatewayError('联邦节点地址仅支持 http 或 https 协议', {
      code: 'VALIDATION_ERROR',
      status: 400,
    });
  }
  const normalized = normalizeServerUrl(raw);
  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new CloudGatewayError('服务器地址格式无效', { code: 'VALIDATION_ERROR', status: 400 });
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new CloudGatewayError('服务器地址不可包含内嵌账号密码', { code: 'VALIDATION_ERROR', status: 400 });
  }
  if ((parsed.pathname !== '' && parsed.pathname !== '/') || parsed.search !== '' || parsed.hash !== '') {
    throw new CloudGatewayError('联邦节点地址必须是纯源地址，不可包含路径、参数或锚点', {
      code: 'VALIDATION_ERROR',
      status: 400,
    });
  }
  if (parsed.hostname === '0.0.0.0' || parsed.hostname === '::' || parsed.hostname === '[::]') {
    throw new CloudGatewayError('服务器地址不可使用未指定绑定地址', { code: 'VALIDATION_ERROR', status: 400 });
  }
  if (parsed.protocol === 'http:' && !isLocalOrPrivateHost(parsed.hostname)) {
    throw new CloudGatewayError('公网联邦节点必须使用 HTTPS 加密地址', { code: 'VALIDATION_ERROR', status: 400 });
  }
  return parsed.origin;
}

/** @param {unknown} val @returns {string} */
function normalizeProviderId(val) {
  if (val === undefined || val === null || val === '') return 'wisle';
  const clean = requireNonEmptyText(val, 'oidcProviderId', 64);
  if (!OIDC_PROVIDER_ID_RE.test(clean)) {
    throw new CloudGatewayError('OIDC 提供方标识格式无效', { code: 'VALIDATION_ERROR', status: 400 });
  }
  return clean;
}

/**
 * Normalize one non-sensitive linked-server entry and strip any secret properties.
 * @param {unknown} raw
 * @returns {CloudLinkedServer}
 */
export function normalizeLinkedServerItem(raw) {
  if (!isPlainObject(raw)) {
    throw new CloudGatewayError('服务器返回的联邦节点格式无效', { code: 'INVALID_RESPONSE', status: 500 });
  }
  return {
    id: requireNonEmptyText(raw.id, 'server.id', 128),
    name: requireNonEmptyText(raw.name, 'server.name', 80),
    serverOrigin: validateLinkedServerOrigin(raw.serverOrigin),
    serverId: typeof raw.serverId === 'string' && raw.serverId.trim() ? raw.serverId.trim() : null,
    oidcProviderId: normalizeProviderId(raw.oidcProviderId),
    oidcClientId: requireNonEmptyText(raw.oidcClientId, 'server.oidcClientId', 128),
    redirectUri: requireNonEmptyText(raw.redirectUri, 'server.redirectUri', 1024),
    allowAnyWisleUser: raw.allowAnyWisleUser === true,
    createdAtMs: toFiniteMs(raw.createdAtMs),
    updatedAtMs: toFiniteMs(raw.updatedAtMs),
    lastUsedAtMs: toNullableMs(raw.lastUsedAtMs),
  };
}

/**
 * @param {unknown} data
 * @param {string} fallbackIssuer
 * @returns {CloudLinkedServerSecretResult}
 */
function parseLinkedSecretReceipt(data, fallbackIssuer) {
  if (!isPlainObject(data)) {
    throw new CloudGatewayError('服务器未返回有效的 OIDC 客户端凭据', { code: 'INVALID_RESPONSE', status: 500 });
  }
  const server = normalizeLinkedServerItem(data.server);
  const oidcClientSecret = requireNonEmptyText(data.oidcClientSecret, 'oidcClientSecret', 512);
  const oidcEnvSnippet = requireMultilineSnippet(data.oidcEnvSnippet, 'oidcEnvSnippet');
  const oidcIssuer = typeof data.oidcIssuer === 'string' && data.oidcIssuer.trim()
    ? validateLinkedServerOrigin(data.oidcIssuer)
    : fallbackIssuer;
  return { server, oidcClientSecret, oidcIssuer, oidcEnvSnippet };
}

/**
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {import('./cloud-api.js').CloudApiOptions} [options]
 * @returns {Promise<{ enabled: boolean, oidcIssuer: string | null, servers: CloudLinkedServer[] }>}
 */
export async function fetchLinkedServers(serverUrl, accessToken, options = {}) {
  const token = String(accessToken || '').trim();
  if (!token) throw new CloudGatewayError('缺少 Wisle 登录凭据', { code: 'UNAUTHORIZED', status: 401 });
  try {
    const data = await apiJson(serverUrl, '/api/v1/linked-servers', {
      method: 'GET',
      accessToken: token,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
    });
    const enabled = data?.enabled === true;
    const rawIssuer = typeof data?.oidcIssuer === 'string' && data.oidcIssuer.trim()
      ? validateLinkedServerOrigin(data.oidcIssuer)
      : null;
    const rawServers = Array.isArray(data?.servers) ? data.servers : [];
    return {
      enabled,
      oidcIssuer: rawIssuer,
      servers: rawServers.map(normalizeLinkedServerItem),
    };
  } catch (error) {
    if (error instanceof CloudGatewayError && error.status === 404) {
      return { enabled: false, oidcIssuer: null, servers: [] };
    }
    throw error;
  }
}

/**
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {{ name: string, serverOrigin: string, oidcProviderId?: string, allowAnyWisleUser?: boolean }} payload
 * @param {import('./cloud-api.js').CloudApiOptions} [options]
 * @returns {Promise<CloudLinkedServerSecretResult>}
 */
export async function createLinkedServer(serverUrl, accessToken, payload, options = {}) {
  const token = String(accessToken || '').trim();
  if (!token) throw new CloudGatewayError('缺少 Wisle 登录凭据', { code: 'UNAUTHORIZED', status: 401 });
  const body = {
    name: requireNonEmptyText(payload?.name, '节点名称', 80),
    serverOrigin: validateLinkedServerOrigin(payload?.serverOrigin),
    oidcProviderId: normalizeProviderId(payload?.oidcProviderId),
    allowAnyWisleUser: Boolean(payload?.allowAnyWisleUser),
  };
  const data = await apiJson(serverUrl, '/api/v1/linked-servers', {
    method: 'POST',
    accessToken: token,
    body,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  return parseLinkedSecretReceipt(data, normalizeServerUrl(serverUrl));
}

/**
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {string} id
 * @param {{ name?: string, serverId?: string | null, allowAnyWisleUser?: boolean }} payload
 * @param {import('./cloud-api.js').CloudApiOptions} [options]
 * @returns {Promise<CloudLinkedServer>}
 */
export async function updateLinkedServer(serverUrl, accessToken, id, payload, options = {}) {
  const token = String(accessToken || '').trim();
  if (!token) throw new CloudGatewayError('缺少 Wisle 登录凭据', { code: 'UNAUTHORIZED', status: 401 });
  const cleanId = requireNonEmptyText(id, 'server.id', 128);
  /** @type {Record<string, any>} */
  const body = {};
  if (payload?.name !== undefined) body.name = requireNonEmptyText(payload.name, '节点名称', 80);
  if (payload?.serverId !== undefined) {
    body.serverId = payload.serverId === null ? null : requireNonEmptyText(payload.serverId, 'serverId', 128);
  }
  if (payload?.allowAnyWisleUser !== undefined) body.allowAnyWisleUser = Boolean(payload.allowAnyWisleUser);
  if (Object.keys(body).length === 0) {
    throw new CloudGatewayError('缺少要更新的节点字段', { code: 'VALIDATION_ERROR', status: 400 });
  }
  const data = await apiJson(serverUrl, `/api/v1/linked-servers/${encodeURIComponent(cleanId)}`, {
    method: 'PATCH',
    accessToken: token,
    body,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  return normalizeLinkedServerItem(isPlainObject(data?.server) ? data.server : data);
}

/**
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {string} id
 * @param {import('./cloud-api.js').CloudApiOptions} [options]
 * @returns {Promise<CloudLinkedServerSecretResult>}
 */
export async function rotateLinkedServerSecret(serverUrl, accessToken, id, options = {}) {
  const token = String(accessToken || '').trim();
  if (!token) throw new CloudGatewayError('缺少 Wisle 登录凭据', { code: 'UNAUTHORIZED', status: 401 });
  const cleanId = requireNonEmptyText(id, 'server.id', 128);
  const data = await apiJson(serverUrl, `/api/v1/linked-servers/${encodeURIComponent(cleanId)}/rotate-secret`, {
    method: 'POST',
    accessToken: token,
    body: {},
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  return parseLinkedSecretReceipt(data, normalizeServerUrl(serverUrl));
}

/**
 * @param {string} serverUrl
 * @param {string} accessToken
 * @param {string} id
 * @param {import('./cloud-api.js').CloudApiOptions} [options]
 */
export async function deleteLinkedServer(serverUrl, accessToken, id, options = {}) {
  const token = String(accessToken || '').trim();
  if (!token) throw new CloudGatewayError('缺少 Wisle 登录凭据', { code: 'UNAUTHORIZED', status: 401 });
  const cleanId = requireNonEmptyText(id, 'server.id', 128);
  await apiJson(serverUrl, `/api/v1/linked-servers/${encodeURIComponent(cleanId)}`, {
    method: 'DELETE',
    accessToken: token,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
}

/**
 * @param {Storage | null | undefined} [storage]
 * @returns {{ officialOrigin: string, officialUserId: string, updatedAtMs: number, servers: CloudLinkedServer[] }}
 */
export function loadCachedLinkedServers(storage = globalThis.localStorage) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { officialOrigin: '', officialUserId: '', updatedAtMs: 0, servers: [] };
  }
  try {
    const raw = storage.getItem(CLOUD_LINKED_SERVERS_KEY);
    if (!raw) return { officialOrigin: '', officialUserId: '', updatedAtMs: 0, servers: [] };
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed) || !Array.isArray(parsed.servers)) {
      return { officialOrigin: '', officialUserId: '', updatedAtMs: 0, servers: [] };
    }
    const officialOrigin = typeof parsed.officialOrigin === 'string' && parsed.officialOrigin.trim()
      ? validateLinkedServerOrigin(parsed.officialOrigin)
      : '';
    const officialUserId = typeof parsed.officialUserId === 'string' ? parsed.officialUserId.trim() : '';
    return {
      officialOrigin,
      officialUserId,
      updatedAtMs: toFiniteMs(parsed.updatedAtMs),
      servers: parsed.servers.map(normalizeLinkedServerItem),
    };
  } catch {
    return { officialOrigin: '', officialUserId: '', updatedAtMs: 0, servers: [] };
  }
}

/**
 * Persist ONLY non-secret linked server metadata so switching into a self-hosted node can still
 * offer the official-account server directory for quick node switching.
 * @param {{ officialOrigin: string, officialUserId?: string, servers: CloudLinkedServer[] }} payload
 * @param {Storage | null | undefined} [storage]
 */
function saveCachedLinkedServers({ officialOrigin, officialUserId = '', servers }, storage = globalThis.localStorage) {
  if (!storage || typeof storage.setItem !== 'function') return;
  const cleanServers = Array.isArray(servers) ? servers.map(normalizeLinkedServerItem) : [];
  const cleanOrigin = officialOrigin ? validateLinkedServerOrigin(officialOrigin) : '';
  storage.setItem(CLOUD_LINKED_SERVERS_KEY, JSON.stringify({
    version: 1,
    officialOrigin: cleanOrigin,
    officialUserId: String(officialUserId || '').trim(),
    updatedAtMs: Date.now(),
    servers: cleanServers,
  }));
}

/** @param {Storage | null | undefined} [storage] */
function clearCachedLinkedServers(storage = globalThis.localStorage) {
  if (!storage || typeof storage.removeItem !== 'function') return;
  storage.removeItem(CLOUD_LINKED_SERVERS_KEY);
}

/** @param {CloudSessionState} session @returns {string} */
function sessionLinkedKey(session) {
  return `${session.serverOrigin}::${session.serverMode}::${session.user?.id || ''}`;
}

/** @param {LinkedServersUiState} state @param {string} key */
function prepareLinkedLoadKey(state, key) {
  if (state.key !== key) {
    state.secretResult = null;
    state.pendingSwitchUrl = '';
    state.pendingSwitchLabel = '';
    state.message = '';
  }
  state.key = key;
  return (state.seq += 1);
}

/** @param {LinkedServersUiState} state @param {Storage | null | undefined} storage @param {string | null} [issuerOverride] */
function applyCachedDirectoryToState(state, storage, issuerOverride = null) {
  const cached = loadCachedLinkedServers(storage);
  state.loaded = true;
  state.loading = false;
  state.enabled = false;
  state.cached = cached.servers.length > 0;
  state.issuer = issuerOverride || cached.officialOrigin || '';
  state.servers = cached.servers;
  state.error = '';
}

/** @param {LinkedServersUiState} state @param {{ enabled: boolean, oidcIssuer: string | null, servers: CloudLinkedServer[] }} res @param {CloudSessionState} session @param {string} sessionUid @param {Storage | null | undefined} storage */
function applyFetchedLinkedServers(state, res, session, sessionUid, storage) {
  state.loaded = true;
  if (!res.enabled) {
    applyCachedDirectoryToState(state, storage, res.oidcIssuer);
    return;
  }
  const issuer = res.oidcIssuer || session.serverOrigin;
  state.enabled = true;
  state.cached = false;
  state.issuer = issuer;
  state.servers = res.servers;
  saveCachedLinkedServers({ officialOrigin: issuer, officialUserId: sessionUid, servers: res.servers }, storage);
}

/** @param {{ state: LinkedServersUiState, seq: number, session: CloudSessionState, sessionUid: string, storage: Storage | null | undefined, fetchImpl?: typeof fetch, getLiveState?: () => { session: CloudSessionState | null }, onDone?: () => void }} params */
async function fetchOfficialLinkedServers({ state, seq, session, sessionUid, storage, fetchImpl, getLiveState, onDone }) {
  const isSameActive = () => state.seq === seq && (!getLiveState || isSameCloudSession(getLiveState()?.session, session));
  try {
    const res = await fetchLinkedServers(session.serverOrigin, session.accessToken, { fetchImpl });
    if (!isSameActive()) return;
    applyFetchedLinkedServers(state, res, session, sessionUid, storage);
  } catch (error) {
    if (isSameActive()) state.error = formatCloudUiError(error, '无法加载已关联自建服务器');
  } finally {
    if (isSameActive()) {
      state.loading = false;
      onDone?.();
    }
  }
}

/**
 * @param {{
 *   state: LinkedServersUiState,
 *   session: CloudSessionState,
 *   force?: boolean,
 *   storage?: Storage | null,
 *   fetchImpl?: typeof fetch,
 *   getLiveState?: () => { session: CloudSessionState | null },
 *   onDone?: () => void,
 * }} params
 */
export async function loadLinkedServersState({
  state,
  session,
  force = false,
  storage = globalThis.localStorage,
  fetchImpl,
  getLiveState,
  onDone,
}) {
  const key = sessionLinkedKey(session);
  if (!force && state.key === key && (state.loaded || state.loading)) return;
  const seq = prepareLinkedLoadKey(state, key);
  if (session.serverMode !== 'official') {
    applyCachedDirectoryToState(state, storage);
    onDone?.();
    return;
  }
  const prevCached = loadCachedLinkedServers(storage);
  const sessionUid = String(session.user?.id || '').trim();
  if (prevCached.officialUserId && sessionUid && prevCached.officialUserId !== sessionUid) {
    clearCachedLinkedServers(storage);
  }
  state.loading = true;
  state.error = '';
  if (force) onDone?.();
  await fetchOfficialLinkedServers({ state, seq, session, sessionUid, storage, fetchImpl, getLiveState, onDone });
}

/**
 * @param {{
 *   state: LinkedServersUiState,
 *   session: CloudSessionState,
 *   storage?: Storage | null,
 *   fetchImpl?: typeof fetch,
 *   getLiveState?: () => { session: CloudSessionState | null },
 *   onRefresh?: () => void,
 *   onToast?: (msg: string, opts: { tone: string }) => void,
 * }} params
 */
export async function runCreateLinkedServer({ state, session, storage = globalThis.localStorage, fetchImpl, getLiveState, onRefresh, onToast }) {
  if (state.busy) return;
  const actionSeq = (state.actionSeq += 1);
  state.busy = true;
  state.error = '';
  state.message = '';
  onRefresh?.();
  const stillSame = () => state.actionSeq === actionSeq && (!getLiveState || isSameCloudSession(getLiveState()?.session, session));
  try {
    const receipt = await createLinkedServer(session.serverOrigin, session.accessToken, {
      name: state.nameInput,
      serverOrigin: state.originInput,
      allowAnyWisleUser: state.allowAnyInput,
    }, { fetchImpl });
    if (!stillSame()) return;
    state.seq += 1;
    const nextServers = [...state.servers.filter((s) => s.id !== receipt.server.id), receipt.server];
    state.servers = nextServers;
    state.issuer = receipt.oidcIssuer || state.issuer || session.serverOrigin;
    state.nameInput = '';
    state.originInput = '';
    state.allowAnyInput = false;
    state.secretResult = {
      serverId: receipt.server.id,
      serverName: receipt.server.name,
      oidcClientSecret: receipt.oidcClientSecret,
      oidcEnvSnippet: receipt.oidcEnvSnippet,
      copied: false,
    };
    state.message = `已注册节点「${receipt.server.name}」，请立即复制下方 .env 配置`;
    saveCachedLinkedServers({ officialOrigin: state.issuer, officialUserId: String(session.user?.id || ''), servers: nextServers }, storage);
    onToast?.(`已注册自建节点 ${receipt.server.name}`, { tone: 'success' });
  } catch (error) {
    if (stillSame()) state.error = formatCloudUiError(error, '添加自建服务器失败');
  } finally {
    if (stillSame()) {
      state.busy = false;
      onRefresh?.();
    }
  }
}

/**
 * @param {{
 *   state: LinkedServersUiState,
 *   session: CloudSessionState,
 *   server: CloudLinkedServer,
 *   storage?: Storage | null,
 *   fetchImpl?: typeof fetch,
 *   getLiveState?: () => { session: CloudSessionState | null },
 *   onRefresh?: () => void,
 *   onToast?: (msg: string, opts: { tone: string }) => void,
 * }} params
 */
export async function runToggleLinkedServerPolicy({ state, session, server, storage = globalThis.localStorage, fetchImpl, getLiveState, onRefresh, onToast }) {
  if (state.busy) return;
  const actionSeq = (state.actionSeq += 1);
  state.busy = true;
  state.error = '';
  state.message = '';
  onRefresh?.();
  const stillSame = () => state.actionSeq === actionSeq && (!getLiveState || isSameCloudSession(getLiveState()?.session, session));
  try {
    const updated = await updateLinkedServer(
      session.serverOrigin,
      session.accessToken,
      server.id,
      { allowAnyWisleUser: !server.allowAnyWisleUser },
      { fetchImpl },
    );
    if (!stillSame()) return;
    state.seq += 1;
    state.servers = state.servers.map((s) => (s.id === updated.id ? updated : s));
    state.message = `已切换「${updated.name}」为${updated.allowAnyWisleUser ? '允许所有 Wisle 用户' : '仅本人账号'}`;
    saveCachedLinkedServers({ officialOrigin: state.issuer || session.serverOrigin, officialUserId: String(session.user?.id || ''), servers: state.servers }, storage);
    onToast?.('节点访问策略已更新', { tone: 'success' });
  } catch (error) {
    if (stillSame()) state.error = formatCloudUiError(error, '更新节点策略失败');
  } finally {
    if (stillSame()) {
      state.busy = false;
      onRefresh?.();
    }
  }
}

/**
 * @param {{
 *   state: LinkedServersUiState,
 *   session: CloudSessionState,
 *   server: CloudLinkedServer,
 *   storage?: Storage | null,
 *   fetchImpl?: typeof fetch,
 *   getLiveState?: () => { session: CloudSessionState | null },
 *   onRefresh?: () => void,
 *   onToast?: (msg: string, opts: { tone: string }) => void,
 * }} params
 */
export async function runRotateLinkedServerSecret({ state, session, server, storage = globalThis.localStorage, fetchImpl, getLiveState, onRefresh, onToast }) {
  if (state.busy) return;
  const actionSeq = (state.actionSeq += 1);
  state.busy = true;
  state.error = '';
  state.message = '';
  onRefresh?.();
  const stillSame = () => state.actionSeq === actionSeq && (!getLiveState || isSameCloudSession(getLiveState()?.session, session));
  try {
    const receipt = await rotateLinkedServerSecret(session.serverOrigin, session.accessToken, server.id, { fetchImpl });
    if (!stillSame()) return;
    state.seq += 1;
    state.servers = state.servers.map((s) => (s.id === receipt.server.id ? receipt.server : s));
    state.secretResult = {
      serverId: receipt.server.id,
      serverName: receipt.server.name,
      oidcClientSecret: receipt.oidcClientSecret,
      oidcEnvSnippet: receipt.oidcEnvSnippet,
      copied: false,
    };
    state.message = `已轮换「${receipt.server.name}」密钥，请更新自建服务器 .env`;
    saveCachedLinkedServers({ officialOrigin: state.issuer || session.serverOrigin, officialUserId: String(session.user?.id || ''), servers: state.servers }, storage);
    onToast?.('节点密钥已轮换', { tone: 'success' });
  } catch (error) {
    if (stillSame()) state.error = formatCloudUiError(error, '轮换节点密钥失败');
  } finally {
    if (stillSame()) {
      state.busy = false;
      onRefresh?.();
    }
  }
}

/**
 * @param {{
 *   state: LinkedServersUiState,
 *   session: CloudSessionState,
 *   server: CloudLinkedServer,
 *   storage?: Storage | null,
 *   fetchImpl?: typeof fetch,
 *   getLiveState?: () => { session: CloudSessionState | null },
 *   onRefresh?: () => void,
 *   onToast?: (msg: string, opts: { tone: string }) => void,
 * }} params
 */
export async function runDeleteLinkedServer({ state, session, server, storage = globalThis.localStorage, fetchImpl, getLiveState, onRefresh, onToast }) {
  if (state.busy) return;
  const actionSeq = (state.actionSeq += 1);
  state.busy = true;
  state.error = '';
  state.message = '';
  onRefresh?.();
  const stillSame = () => state.actionSeq === actionSeq && (!getLiveState || isSameCloudSession(getLiveState()?.session, session));
  try {
    await deleteLinkedServer(session.serverOrigin, session.accessToken, server.id, { fetchImpl });
    if (!stillSame()) return;
    state.seq += 1;
    state.servers = state.servers.filter((s) => s.id !== server.id);
    if (state.secretResult?.serverId === server.id) state.secretResult = null;
    state.message = `已移除节点「${server.name}」`;
    saveCachedLinkedServers({ officialOrigin: state.issuer || session.serverOrigin, officialUserId: String(session.user?.id || ''), servers: state.servers }, storage);
    onToast?.('自建节点已移除', { tone: 'success' });
  } catch (error) {
    if (stillSame()) state.error = formatCloudUiError(error, '删除自建服务器失败');
  } finally {
    if (stillSame()) {
      state.busy = false;
      onRefresh?.();
    }
  }
}

/**
 * Apply target node switch parameters onto `cloud-connect.js` form state.
 * @param {Record<string, any>} form
 * @param {{ mode: 'official' | 'self-hosted', serverOrigin: string, authorizeUrl: string }} prep
 */
export function applyLinkedSwitchForm(form, prep) {
  form.switchLoginOpen = true;
  form.serverKind = prep.mode;
  form.serverUrl = prep.serverOrigin;
  form.authKind = 'token';
  form.expanded = true;
  form.probeNote = '';
  form.error = '';
  form.providersError = '';
  form.providers = [];
  form.providersOrigin = '';
  form.externalAuthUrl = prep.authorizeUrl;
}

/**
 * Initiate one-click switching between Official Cloud and a linked self-hosted node.
 * @param {{
 *   state: LinkedServersUiState,
 *   target: { mode: 'official' } | { mode: 'self-hosted', serverOrigin: string, oidcProviderId?: string, name?: string },
 *   session?: CloudSessionState | null,
 *   getLiveState?: () => { session: CloudSessionState | null },
 *   startExternalAuthImpl?: typeof startExternalAuth,
 *   fetchImpl?: typeof fetch,
 *   onOpenExternal?: (url: string) => { url: string, opened: boolean },
 *   onPrepareSwitch?: (prep: { mode: 'official' | 'self-hosted', serverOrigin: string, authorizeUrl: string }) => void,
 *   onRefresh?: () => void,
 *   onToast?: (msg: string, opts: { tone: string }) => void,
 * }} params
 */
export async function runSwitchLinkedNode({
  state,
  target,
  session = null,
  getLiveState,
  startExternalAuthImpl = startExternalAuth,
  fetchImpl,
  onOpenExternal,
  onPrepareSwitch,
  onRefresh,
  onToast,
}) {
  if (state.busy) return;
  state.secretResult = null;
  state.error = '';
  state.message = '';
  if (target.mode === 'official') {
    state.pendingSwitchUrl = '';
    state.pendingSwitchLabel = '';
    onToast?.('正在切回官方云登录页', { tone: 'info' });
    onPrepareSwitch?.({ mode: 'official', serverOrigin: '', authorizeUrl: '' });
    return;
  }
  const actionSeq = (state.actionSeq += 1);
  state.busy = true;
  onRefresh?.();
  const stillSame = () => state.actionSeq === actionSeq && (!getLiveState || !session || isSameCloudSession(getLiveState()?.session, session));
  try {
    const cleanOrigin = validateLinkedServerOrigin(target.serverOrigin);
    const providerId = normalizeProviderId(target.oidcProviderId);
    const started = await startExternalAuthImpl(cleanOrigin, providerId, { clientId: 'wisle-mobile-web' }, { fetchImpl });
    if (!stillSame()) return;
    const launched = onOpenExternal
      ? onOpenExternal(started.authorizeUrl)
      : { url: normalizeSafeExternalHttpUrl(started.authorizeUrl), opened: false };
    state.pendingSwitchUrl = launched.url;
    state.pendingSwitchLabel = target.name || cleanOrigin;
    state.message = `已打开 ${state.pendingSwitchLabel} 的 Wisle OIDC 授权，请完成后粘贴 Token 登录`;
    onToast?.(launched.opened ? `已打开 ${state.pendingSwitchLabel} 授权页` : '请点击下方链接完成节点授权', { tone: 'info' });
    onPrepareSwitch?.({ mode: 'self-hosted', serverOrigin: cleanOrigin, authorizeUrl: launched.url });
  } catch (error) {
    if (stillSame()) state.error = formatCloudUiError(error, '发起节点 OIDC 切换失败');
  } finally {
    if (stillSame()) {
      state.busy = false;
      onRefresh?.();
    }
  }
}
