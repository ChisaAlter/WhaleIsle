/**
 * Persistent store for Wisle-Cloud connection settings and JWT session.
 * Mirrors the localStorage durability contract used by `chisacode/session.js`
 * while keeping cloud credentials strictly isolated from local device secrets.
 */

export const OFFICIAL_CLOUD_URL = 'https://cloud.wisle.ai';
export const CLOUD_SESSION_KEY = 'dsh-wisle-cloud-session';

/**
 * Normalize a Wisle-Cloud HTTP(S) origin URL.
 * Rejects non-HTTP(S) schemes and credentials embedded in the URL.
 * @param {string} rawUrl
 * @returns {string}
 */
export function normalizeServerUrl(rawUrl) {
  const text = String(rawUrl || '').trim();
  if (!text) {
    throw new Error('请输入 Wisle 服务器地址');
  }
  let candidate = text;
  if (/^wss:\/\//i.test(candidate)) {
    candidate = `https://${candidate.slice(6)}`;
  } else if (/^ws:\/\//i.test(candidate)) {
    candidate = `http://${candidate.slice(5)}`;
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    const isLocal = /^(?:localhost|127\.0\.0\.1|\[::1\]|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(candidate);
    candidate = `${isLocal ? 'http' : 'https'}://${candidate}`;
  }
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Wisle 服务器地址格式无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Wisle 服务器地址仅支持 http 或 https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('服务器地址不可包含内嵌账号密码');
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${pathname}`;
}

/**
 * Build the `WSS /mobile/v2/ws` endpoint URL for a Wisle-Cloud origin.
 * Never places tokens/JWT into the URL query string (mobile-gateway-v1 §1.1).
 * @param {string} serverUrl
 * @param {string} [spaceId]
 * @returns {string}
 */
export function buildMobileWsUrl(serverUrl, spaceId = '') {
  const normalized = normalizeServerUrl(serverUrl);
  const parsed = new URL(normalized);
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  const basePath = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = `${basePath}/mobile/v2/ws`;
  parsed.search = '';
  parsed.hash = '';
  const trimmedSpace = String(spaceId || '').trim();
  if (trimmedSpace) {
    parsed.searchParams.set('spaceId', trimmedSpace);
  }
  return parsed.toString();
}

/**
 * @param {unknown} user
 * @returns {{ id: string, username: string, email: string, displayName: string, authProvider: string } | null}
 */
export function normalizeUserSummary(user) {
  if (!user || typeof user !== 'object') return null;
  const raw = /** @type {Record<string, unknown>} */ (user);
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  const email = typeof raw.email === 'string' ? raw.email.trim() : '';
  const displayName = typeof raw.displayName === 'string' ? raw.displayName.trim() : '';
  const authProvider = typeof raw.authProvider === 'string' ? raw.authProvider.trim() : '';
  if (!id && !username && !email && !displayName) return null;
  return {
    id,
    username,
    email,
    displayName: displayName || username || email || id,
    authProvider,
  };
}

/**
 * @param {unknown} space
 * @returns {{ id: string, name: string, kind: string, role: string, ownerUserId: string, blockServerFallback: boolean } | null}
 */
export function normalizeSpaceSummary(space) {
  if (!space || typeof space !== 'object') return null;
  const raw = /** @type {Record<string, unknown>} */ (space);
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return null;
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
    kind: typeof raw.kind === 'string' ? raw.kind.trim() : 'personal',
    role: typeof raw.role === 'string' ? raw.role.trim() : 'member',
    ownerUserId: typeof raw.ownerUserId === 'string' ? raw.ownerUserId.trim() : '',
    blockServerFallback: raw.blockServerFallback === true,
  };
}

/**
 * @param {unknown} spaces
 * @returns {Array<{ id: string, name: string, kind: string, role: string, ownerUserId: string, blockServerFallback: boolean }>}
 */
function normalizeSpaces(spaces) {
  if (!Array.isArray(spaces)) return [];
  const seen = new Set();
  const out = [];
  for (const item of spaces) {
    const normalized = normalizeSpaceSummary(item);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    out.push(normalized);
  }
  return out;
}

/**
 * @param {Storage | null | undefined} storage
 * @returns {{
 *   serverOrigin: string,
 *   serverMode: 'official' | 'self-hosted',
 *   serverDisplayName: string,
 *   serverId: string,
 *   accessToken: string,
 *   refreshToken: string,
 *   expiresAtMs: number | null,
 *   activeSpaceId: string,
 *   user: ReturnType<typeof normalizeUserSummary>,
 *   spaces: ReturnType<typeof normalizeSpaces>,
 *   savedAt: number,
 * }}
 */
export function loadCloudState(storage = globalThis.localStorage) {
  const empty = {
    serverOrigin: OFFICIAL_CLOUD_URL,
    serverMode: /** @type {'official' | 'self-hosted'} */ ('official'),
    serverDisplayName: 'Wisle Cloud',
    serverId: '',
    accessToken: '',
    refreshToken: '',
    expiresAtMs: null,
    activeSpaceId: '',
    user: null,
    spaces: [],
    savedAt: 0,
  };
  if (!storage || typeof storage.getItem !== 'function') return empty;
  try {
    const raw = storage.getItem(CLOUD_SESSION_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    let serverOrigin = OFFICIAL_CLOUD_URL;
    if (typeof parsed.serverOrigin === 'string' && parsed.serverOrigin.trim()) {
      try {
        serverOrigin = normalizeServerUrl(parsed.serverOrigin);
      } catch {
        serverOrigin = OFFICIAL_CLOUD_URL;
      }
    }
    const serverMode = parsed.serverMode === 'self-hosted' || (parsed.serverMode !== 'official' && serverOrigin !== OFFICIAL_CLOUD_URL)
      ? 'self-hosted'
      : 'official';
    const spaces = normalizeSpaces(parsed.spaces);
    const activeSpaceId = typeof parsed.activeSpaceId === 'string' && parsed.activeSpaceId.trim()
      ? parsed.activeSpaceId.trim()
      : (spaces[0]?.id || '');
    return {
      serverOrigin,
      serverMode,
      serverDisplayName: typeof parsed.serverDisplayName === 'string' ? parsed.serverDisplayName.trim() : '',
      serverId: typeof parsed.serverId === 'string' ? parsed.serverId.trim() : '',
      accessToken: typeof parsed.accessToken === 'string' ? parsed.accessToken.trim() : '',
      refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken.trim() : '',
      expiresAtMs: typeof parsed.expiresAtMs === 'number' && Number.isFinite(parsed.expiresAtMs) ? parsed.expiresAtMs : null,
      activeSpaceId,
      user: normalizeUserSummary(parsed.user),
      spaces,
      savedAt: Number(parsed.savedAt) || 0,
    };
  } catch {
    return empty;
  }
}

/**
 * Load an authenticated Wisle-Cloud session, or null when signed out.
 * @param {Storage | null | undefined} [storage]
 */
export function loadCloudSession(storage = globalThis.localStorage) {
  const state = loadCloudState(storage);
  if (!state.serverOrigin || !state.accessToken) return null;
  return state;
}

/**
 * Persist/merge Wisle-Cloud session fields.
 * @param {Record<string, unknown>} patch
 * @param {Storage | null | undefined} [storage]
 */
export function saveCloudSession(patch, storage = globalThis.localStorage) {
  const current = loadCloudState(storage);
  const rawOrigin = typeof patch?.serverOrigin === 'string' ? patch.serverOrigin : current.serverOrigin;
  const serverOrigin = normalizeServerUrl(rawOrigin || OFFICIAL_CLOUD_URL);
  const inferredMode = serverOrigin === OFFICIAL_CLOUD_URL ? 'official' : 'self-hosted';
  const serverMode = patch?.serverMode === 'official' || patch?.serverMode === 'self-hosted'
    ? patch.serverMode
    : inferredMode;

  const spaces = patch?.spaces !== undefined ? normalizeSpaces(patch.spaces) : current.spaces;
  const nextActiveSpace = typeof patch?.activeSpaceId === 'string'
    ? patch.activeSpaceId.trim()
    : current.activeSpaceId;
  const activeSpaceId = nextActiveSpace || spaces[0]?.id || '';

  const next = {
    serverOrigin,
    serverMode,
    serverDisplayName: typeof patch?.serverDisplayName === 'string'
      ? patch.serverDisplayName.trim()
      : current.serverDisplayName,
    serverId: typeof patch?.serverId === 'string' ? patch.serverId.trim() : current.serverId,
    accessToken: typeof patch?.accessToken === 'string' ? patch.accessToken.trim() : current.accessToken,
    refreshToken: typeof patch?.refreshToken === 'string' ? patch.refreshToken.trim() : current.refreshToken,
    expiresAtMs: patch?.expiresAtMs === null || (typeof patch?.expiresAtMs === 'number' && Number.isFinite(patch.expiresAtMs))
      ? patch.expiresAtMs
      : current.expiresAtMs,
    activeSpaceId,
    user: patch?.user !== undefined ? normalizeUserSummary(patch.user) : current.user,
    spaces,
    savedAt: typeof patch?.savedAt === 'number' && Number.isFinite(patch.savedAt) ? patch.savedAt : Date.now(),
  };

  if (storage && typeof storage.setItem === 'function') {
    storage.setItem(CLOUD_SESSION_KEY, JSON.stringify(next));
  }
  return next;
}

/**
 * Update the persisted active Space ID for an existing cloud session.
 * @param {string} spaceId
 * @param {Storage | null | undefined} [storage]
 */
export function setActiveCloudSpace(spaceId, storage = globalThis.localStorage) {
  const trimmed = String(spaceId || '').trim();
  if (!trimmed) return loadCloudState(storage);
  return saveCloudSession({ activeSpaceId: trimmed }, storage);
}

/**
 * Clear stored Wisle-Cloud JWT and user credentials on logout.
 * @param {Storage | null | undefined} [storage]
 * @param {{ keepServer?: boolean }} [options]
 */
export function clearCloudSession(storage = globalThis.localStorage, { keepServer = false } = {}) {
  if (!storage) return null;
  if (!keepServer) {
    if (typeof storage.removeItem === 'function') {
      storage.removeItem(CLOUD_SESSION_KEY);
    }
    return null;
  }
  const current = loadCloudState(storage);
  const cleaned = {
    serverOrigin: current.serverOrigin,
    serverMode: current.serverMode,
    serverDisplayName: current.serverDisplayName,
    serverId: current.serverId,
    accessToken: '',
    refreshToken: '',
    expiresAtMs: null,
    activeSpaceId: '',
    user: null,
    spaces: [],
    savedAt: 0,
  };
  if (typeof storage.setItem === 'function') {
    storage.setItem(CLOUD_SESSION_KEY, JSON.stringify(cleaned));
  }
  return cleaned;
}
