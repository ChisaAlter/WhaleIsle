/**
 * Persistent store for Wisle-Cloud connection settings and JWT session.
 * Mirrors the localStorage durability contract used by `chisacode/session.js`
 * while keeping cloud credentials strictly isolated from local device secrets.
 */

export const OFFICIAL_CLOUD_URL = 'https://whaleisle.net';
const LEGACY_PLACEHOLDER_OFFICIAL_ORIGINS = new Set([
  'https://cloud.wisle.ai',
  'https://cloud.wisle.dev',
]);
const CLOUD_SESSION_KEY = 'dsh-wisle-cloud-session';
export const CLOUD_LINKED_SERVERS_KEY = 'dsh-wisle-linked-servers';

/**
 * @typedef {{ id: string, username: string, email: string, displayName: string, authProvider: string }} CloudUserSummary
 * @typedef {{
 *   id: string,
 *   name: string,
 *   kind: string,
 *   role: string,
 *   ownerUserId: string,
 *   blockServerFallback: boolean,
 *   sandboxMachineSize: string,
 *   sandboxMachineSizeExplicit?: boolean | null,
 *   sandboxConfigAllowed?: boolean | null,
 * }} CloudSpaceSummary
 * @typedef {{
 *   serverOrigin: string,
 *   serverMode: 'official' | 'self-hosted',
 *   serverDisplayName: string,
 *   serverId: string,
 *   accessToken: string,
 *   refreshToken: string,
 *   expiresAtMs: number | null,
 *   activeSpaceId: string,
 *   user: CloudUserSummary | null,
 *   spaces: CloudSpaceSummary[],
 *   savedAt: number,
 * }} CloudSessionState
 */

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
  const candidate = withDefaultScheme(text);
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

/** @param {string} text */
function withDefaultScheme(text) {
  if (/^wss:\/\//i.test(text)) return `https://${text.slice(6)}`;
  if (/^ws:\/\//i.test(text)) return `http://${text.slice(5)}`;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) return text;
  const isLocal = /^(?:localhost|127\.0\.0\.1|\[::1\]|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(text);
  return `${isLocal ? 'http' : 'https'}://${text}`;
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
 * @returns {CloudUserSummary | null}
 */
function normalizeUserSummary(user) {
  if (!user || typeof user !== 'object') return null;
  const raw = /** @type {Record<string, unknown>} */ (user);
  const id = pickTrimmed(raw.id);
  const username = pickTrimmed(raw.username);
  const email = pickTrimmed(raw.email);
  const displayName = pickTrimmed(raw.displayName);
  const authProvider = pickTrimmed(raw.authProvider);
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
 * @returns {CloudSpaceSummary | null}
 */
export function normalizeCloudSpaceSummary(space) {
  if (!space || typeof space !== 'object') return null;
  const raw = /** @type {Record<string, unknown>} */ (space);
  const id = pickTrimmed(raw.id);
  if (!id) return null;
  const name = pickTrimmed(raw.name) || id;
  const rawSize = pickTrimmed(raw.sandboxMachineSize);
  return {
    id,
    name,
    kind: pickTrimmed(raw.kind, 'personal') || 'personal',
    role: pickTrimmed(raw.role, 'member') || 'member',
    ownerUserId: pickTrimmed(raw.ownerUserId),
    blockServerFallback: raw.blockServerFallback === true,
    sandboxMachineSize: rawSize || 's_1c2g',
    ...(typeof raw.sandboxMachineSizeExplicit === 'boolean'
      ? { sandboxMachineSizeExplicit: raw.sandboxMachineSizeExplicit }
      : {}),
    ...(typeof raw.sandboxConfigAllowed === 'boolean'
      ? { sandboxConfigAllowed: raw.sandboxConfigAllowed }
      : {}),
  };
}

/**
 * @param {unknown} spaces
 * @returns {CloudSpaceSummary[]}
 */
function normalizeSpaces(spaces) {
  if (!Array.isArray(spaces)) return [];
  const seen = new Set();
  /** @type {CloudSpaceSummary[]} */
  const out = [];
  for (const item of spaces) {
    const normalized = normalizeCloudSpaceSummary(item);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    out.push(normalized);
  }
  return out;
}

/**
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
function pickTrimmed(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback;
}

/**
 * @param {unknown} value
 * @param {number | null} fallback
 * @returns {number | null}
 */
function resolveExpiresAt(value, fallback) {
  if (value === null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return fallback;
}

/** @returns {CloudSessionState} */
function emptyCloudState() {
  return {
    serverOrigin: OFFICIAL_CLOUD_URL,
    serverMode: 'official',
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
}

/**
 * @param {unknown} rawOrigin
 * @param {unknown} rawMode
 * @returns {{ serverOrigin: string, serverMode: 'official' | 'self-hosted' }}
 */
function resolveStoredServer(rawOrigin, rawMode) {
  let serverOrigin = OFFICIAL_CLOUD_URL;
  let migratedLegacy = false;
  const candidate = pickTrimmed(rawOrigin);
  if (candidate) {
    try {
      const normalized = normalizeServerUrl(candidate);
      if (LEGACY_PLACEHOLDER_OFFICIAL_ORIGINS.has(normalized)) {
        serverOrigin = OFFICIAL_CLOUD_URL;
        migratedLegacy = true;
      } else {
        serverOrigin = normalized;
      }
    } catch {
      serverOrigin = OFFICIAL_CLOUD_URL;
    }
  }
  if (migratedLegacy) {
    return { serverOrigin: OFFICIAL_CLOUD_URL, serverMode: 'official' };
  }
  if (rawMode === 'official' || rawMode === 'self-hosted') {
    return { serverOrigin, serverMode: rawMode };
  }
  return {
    serverOrigin,
    serverMode: serverOrigin === OFFICIAL_CLOUD_URL ? 'official' : 'self-hosted',
  };
}

/**
 * @param {string} raw
 * @returns {CloudSessionState}
 */
function parseCloudSessionJson(raw) {
  const parsed = /** @type {Record<string, unknown> | null} */ (JSON.parse(raw));
  if (!parsed || typeof parsed !== 'object') return emptyCloudState();
  const { serverOrigin, serverMode } = resolveStoredServer(parsed.serverOrigin, parsed.serverMode);
  const spaces = normalizeSpaces(parsed.spaces);
  const activeSpaceId = pickTrimmed(parsed.activeSpaceId) || (spaces[0]?.id || '');
  return {
    serverOrigin,
    serverMode,
    serverDisplayName: pickTrimmed(parsed.serverDisplayName),
    serverId: pickTrimmed(parsed.serverId),
    accessToken: pickTrimmed(parsed.accessToken),
    refreshToken: pickTrimmed(parsed.refreshToken),
    expiresAtMs: resolveExpiresAt(parsed.expiresAtMs, null),
    activeSpaceId,
    user: normalizeUserSummary(parsed.user),
    spaces,
    savedAt: Number(parsed.savedAt) || 0,
  };
}

/**
 * @param {Storage | null | undefined} [storage]
 * @returns {CloudSessionState}
 */
export function loadCloudState(storage = globalThis.localStorage) {
  if (!storage || typeof storage.getItem !== 'function') return emptyCloudState();
  try {
    const raw = storage.getItem(CLOUD_SESSION_KEY);
    return raw ? parseCloudSessionJson(raw) : emptyCloudState();
  } catch {
    return emptyCloudState();
  }
}

/**
 * Load an authenticated Wisle-Cloud session, or null when signed out.
 * @param {Storage | null | undefined} [storage]
 * @returns {CloudSessionState | null}
 */
export function loadCloudSession(storage = globalThis.localStorage) {
  const state = loadCloudState(storage);
  if (!state.serverOrigin || !state.accessToken) return null;
  return state;
}

/**
 * @param {Record<string, unknown>} patch
 * @param {CloudSessionState} current
 * @returns {{ serverOrigin: string, serverMode: 'official' | 'self-hosted' }}
 */
function resolveMergedServer(patch, current) {
  const rawOrigin = typeof patch.serverOrigin === 'string' ? patch.serverOrigin : current.serverOrigin;
  const normalized = normalizeServerUrl(rawOrigin || OFFICIAL_CLOUD_URL);
  const migratedLegacy = LEGACY_PLACEHOLDER_OFFICIAL_ORIGINS.has(normalized);
  const serverOrigin = migratedLegacy ? OFFICIAL_CLOUD_URL : normalized;
  const rawMode = patch.serverMode;
  const serverMode = migratedLegacy
    ? 'official'
    : (rawMode === 'official' || rawMode === 'self-hosted'
      ? rawMode
      : (serverOrigin === OFFICIAL_CLOUD_URL ? 'official' : 'self-hosted'));
  return { serverOrigin, serverMode };
}

/**
 * Persist/merge Wisle-Cloud session fields.
 * @param {Record<string, unknown>} patch
 * @param {Storage | null | undefined} [storage]
 * @returns {CloudSessionState}
 */
export function saveCloudSession(patch, storage = globalThis.localStorage) {
  const safePatch = patch && typeof patch === 'object' ? patch : {};
  const current = loadCloudState(storage);
  const { serverOrigin, serverMode } = resolveMergedServer(safePatch, current);
  const spaces = safePatch.spaces !== undefined ? normalizeSpaces(safePatch.spaces) : current.spaces;
  const nextActive = typeof safePatch.activeSpaceId === 'string'
    ? safePatch.activeSpaceId.trim()
    : current.activeSpaceId;
  const next = {
    serverOrigin,
    serverMode,
    serverDisplayName: pickTrimmed(safePatch.serverDisplayName, current.serverDisplayName),
    serverId: pickTrimmed(safePatch.serverId, current.serverId),
    accessToken: pickTrimmed(safePatch.accessToken, current.accessToken),
    refreshToken: pickTrimmed(safePatch.refreshToken, current.refreshToken),
    expiresAtMs: resolveExpiresAt(safePatch.expiresAtMs, current.expiresAtMs),
    activeSpaceId: nextActive || spaces[0]?.id || '',
    user: safePatch.user !== undefined ? normalizeUserSummary(safePatch.user) : current.user,
    spaces,
    savedAt: typeof safePatch.savedAt === 'number' && Number.isFinite(safePatch.savedAt)
      ? safePatch.savedAt
      : Date.now(),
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
 * @returns {CloudSessionState}
 */
export function setActiveCloudSpace(spaceId, storage = globalThis.localStorage) {
  const trimmed = String(spaceId || '').trim();
  if (!trimmed) return loadCloudState(storage);
  return saveCloudSession({ activeSpaceId: trimmed }, storage);
}

/**
 * Merge an updated Space summary (for example after changing sandboxMachineSize)
 * into the persisted cloud session when present.
 * @param {unknown} space
 * @param {Storage | null | undefined} [storage]
 * @returns {CloudSessionState | null}
 */
export function updateStoredCloudSpace(space, storage = globalThis.localStorage) {
  const normalized = normalizeCloudSpaceSummary(space);
  const current = loadCloudSession(storage);
  if (!normalized || !current) return current;
  let found = false;
  const nextSpaces = current.spaces.map((item) => {
    if (item.id !== normalized.id) return item;
    found = true;
    return {
      ...item,
      ...normalized,
      name: normalized.name || item.name,
      role: normalized.role || item.role,
    };
  });
  if (!found) nextSpaces.push(normalized);
  return saveCloudSession({ spaces: nextSpaces }, storage);
}

/**
 * Clear stored Wisle-Cloud JWT and user credentials on logout.
 * @param {Storage | null | undefined} [storage]
 * @param {{ keepServer?: boolean }} [options]
 * @returns {CloudSessionState | null}
 */
export function clearCloudSession(storage = globalThis.localStorage, { keepServer = false } = {}) {
  if (!storage) return null;
  if (typeof storage.removeItem === 'function') {
    storage.removeItem(CLOUD_LINKED_SERVERS_KEY);
  }
  if (!keepServer) {
    if (typeof storage.removeItem === 'function') {
      storage.removeItem(CLOUD_SESSION_KEY);
    }
    return null;
  }
  const current = loadCloudState(storage);
  /** @type {CloudSessionState} */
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
