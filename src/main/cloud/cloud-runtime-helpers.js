'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFileSync } = require('../../shared/fs-safe');
const { constantTimeEqual } = require('../../shared/secret');
const { DAY_MS, RUN_DEFAULT_ALLOWLIST, resolveStandingPathPrefixes } = require('./cloud-handoff');
const { createCloudError, isPlainObject, normalizeNonEmptyId, normalizeServerOrigin } = require('./crypto-envelope');
const { MAX_STANDING_GRANT_TTL_MS, READ_ONLY_METHODS } = require('./trust-policy');

const DEFAULT_OFFICIAL_SERVER_ORIGIN = 'https://whaleisle.net';
const LEGACY_PLACEHOLDER_OFFICIAL_ORIGINS = new Set(['https://cloud.wisle.ai', 'https://cloud.wisle.dev']);
const SERVER_PREF_FILENAME = 'cloud-server.json';
const TUNNEL_CAPABILITIES = Object.freeze(['worktree', 'handoff', 'dev-loop', 'ports', 'fs', 'subprocess']);

/**
 * Resolve configured official Wisle Cloud server origin from explicit option or environment.
 * @param {string | undefined} rawOption
 * @returns {string}
 */
function resolveConfiguredOfficialOrigin(rawOption) {
  const rawOfficialOrigin = typeof rawOption === 'string'
    ? rawOption.trim()
    : (typeof process.env.WISLE_OFFICIAL_CLOUD_ORIGIN === 'string' && process.env.WISLE_OFFICIAL_CLOUD_ORIGIN.trim()
      ? process.env.WISLE_OFFICIAL_CLOUD_ORIGIN.trim()
      : DEFAULT_OFFICIAL_SERVER_ORIGIN);
  return rawOfficialOrigin ? normalizeServerOrigin(rawOfficialOrigin) : '';
}

/**
 * Resolve user avatar path/URL against the server origin.
 * @param {string} serverOrigin
 * @param {unknown} rawAvatarUrl
 * @returns {string | null}
 */
function resolveUserAvatarUrl(serverOrigin, rawAvatarUrl) {
  if (typeof rawAvatarUrl !== 'string') return null;
  const trimmed = rawAvatarUrl.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/') && serverOrigin) {
    try {
      return new URL(trimmed, serverOrigin).toString();
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Persist server preference atomically (best-effort during legacy migrations).
 * @param {string} serverPrefPath
 * @param {'official' | 'self-hosted'} mode
 * @param {string} serverOrigin
 */
function persistServerPrefBestEffort(serverPrefPath, mode, serverOrigin) {
  try {
    atomicWriteFileSync(serverPrefPath, JSON.stringify({ mode, serverOrigin }, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch {
    /* Best-effort migration cleanup. */
  }
}

/**
 * Load and migrate persisted server preference from `userDataDir/cloud-server.json`.
 * @param {string} userDataDir
 * @param {string} officialOrigin
 * @returns {{ mode: 'official' | 'self-hosted', serverOrigin: string }}
 */
function loadServerPreference(userDataDir, officialOrigin) {
  const serverPrefPath = path.join(userDataDir, SERVER_PREF_FILENAME);
  try {
    const parsed = JSON.parse(fs.readFileSync(serverPrefPath, 'utf8'));
    if (isPlainObject(parsed)) {
      const rawMode = parsed.mode === 'self-hosted' ? 'self-hosted' : 'official';
      const rawOrigin = typeof parsed.serverOrigin === 'string' ? parsed.serverOrigin.trim() : '';
      const cleanedRaw = rawOrigin.replace(/\/+$/, '');
      if (rawMode === 'official') {
        const nextMode = /** @type {'official' | 'self-hosted'} */ (officialOrigin ? 'official' : 'self-hosted');
        const nextOrigin = officialOrigin || '';
        if (!officialOrigin || cleanedRaw !== officialOrigin.replace(/\/+$/, '')) {
          persistServerPrefBestEffort(serverPrefPath, nextMode, nextOrigin);
        }
        return { mode: nextMode, serverOrigin: nextOrigin };
      }
      if (!rawOrigin || LEGACY_PLACEHOLDER_OFFICIAL_ORIGINS.has(cleanedRaw)) {
        if (officialOrigin) {
          persistServerPrefBestEffort(serverPrefPath, 'official', officialOrigin);
          return { mode: 'official', serverOrigin: officialOrigin };
        }
        return { mode: 'self-hosted', serverOrigin: '' };
      }
      return { mode: 'self-hosted', serverOrigin: normalizeServerOrigin(rawOrigin) };
    }
  } catch {
    // Missing/corrupt non-secret server preference safely falls back to configured default.
  }
  return officialOrigin
    ? { mode: 'official', serverOrigin: officialOrigin }
    : { mode: 'self-hosted', serverOrigin: '' };
}

/**
 * Save server mode and origin preference to disk.
 * @param {string} userDataDir
 * @param {'official' | 'self-hosted'} mode
 * @param {string} serverOrigin
 * @returns {{ mode: 'official' | 'self-hosted', serverOrigin: string }}
 */
function saveServerPreference(userDataDir, mode, serverOrigin) {
  const serverPrefPath = path.join(userDataDir, SERVER_PREF_FILENAME);
  fs.mkdirSync(path.dirname(serverPrefPath), { recursive: true });
  atomicWriteFileSync(serverPrefPath, JSON.stringify({ mode, serverOrigin }, null, 2), { encoding: 'utf8', mode: 0o600 });
  return { mode, serverOrigin };
}

/**
 * Normalize a SpaceSummary entry while preserving fields and defaulting `sandboxMachineSize`.
 * @param {any} space
 */
function normalizeSpaceSummary(space) {
  if (!isPlainObject(space)) return space;
  const rawSize = typeof space.sandboxMachineSize === 'string' ? space.sandboxMachineSize.trim() : '';
  const sandboxMachineSize = rawSize === 'm_2c4g' ? 'm_2c4g' : 's_1c2g';
  return {
    ...space,
    sandboxMachineSize,
    sandboxConfigAllowed: typeof space.sandboxConfigAllowed === 'boolean' ? space.sandboxConfigAllowed : null,
  };
}

/**
 * Upsert an updated SpaceSummary into `spaces` preserving existing metadata.
 * @param {Array<Record<string, any>>} spaces
 * @param {unknown} updatedSpace
 * @returns {Array<Record<string, any>>}
 */
function mergeUpdatedSpace(spaces, updatedSpace) {
  if (!isPlainObject(updatedSpace)) return spaces;
  const normalized = normalizeSpaceSummary(updatedSpace);
  const targetId = normalized.id || normalized.spaceId;
  if (!targetId) return spaces;
  let found = false;
  const next = spaces.map((sp) => {
    const spId = sp?.id || sp?.spaceId;
    if (spId === targetId) {
      found = true;
      return normalizeSpaceSummary({ ...sp, ...normalized });
    }
    return sp;
  });
  return found ? next : [...next, normalized];
}

/**
 * Format public Wisle Cloud runtime state snapshot for IPC & listeners.
 * @param {{
 *   activeSession: import('./session-store').CloudSessionRecord | null,
 *   signInPending: boolean,
 *   pendingAuthorizeUrl: string | null,
 *   officialOrigin: string,
 *   serverConfig: { mode: 'official' | 'self-hosted', serverOrigin: string },
 *   serverInfo: Record<string, any> | null,
 *   spaces: Array<Record<string, any>>,
 *   activeSpaceId: string | null,
 *   deviceState: Record<string, any>,
 *   trust: Record<string, any>,
 *   tunnelConnected: boolean,
 *   activeTunnelTasks: Array<Record<string, any>>,
 *   proxyBaseUrl: string | null,
 * }} snapshotInput
 */
function formatCloudRuntimeState({
  activeSession,
  signInPending,
  pendingAuthorizeUrl,
  officialOrigin,
  serverConfig,
  serverInfo,
  spaces,
  activeSpaceId,
  deviceState,
  trust,
  tunnelConnected,
  activeTunnelTasks,
  proxyBaseUrl,
}) {
  return {
    signedIn: Boolean(activeSession && activeSession.accessToken),
    signInPending,
    authorizeUrl: signInPending ? pendingAuthorizeUrl : null,
    officialAvailable: Boolean(officialOrigin),
    serverOrigin: activeSession ? activeSession.serverOrigin : serverConfig.serverOrigin,
    serverMode: serverConfig.mode,
    serverInfo,
    user: activeSession
      ? {
        id: activeSession.userId,
        email: activeSession.email || null,
        displayName: activeSession.displayName || null,
        avatarUrl: resolveUserAvatarUrl(activeSession.serverOrigin, activeSession.avatarUrl) || null,
      }
      : null,
    activeSpaceId,
    spaces: spaces.map((s) => normalizeSpaceSummary(s)),
    deviceState,
    trustMode: {
      mode: trust.mode,
      effectiveMode: trust.effectiveMode,
      sealIntact: trust.sealIntact,
      tamperDetected: trust.tamperDetected,
      keychainUnavailable: trust.keychainUnavailable,
      lockedToEnforce: trust.lockedToEnforce,
      canDowngrade: trust.canDowngrade,
      canIssueStandingGrant: trust.canIssueStandingGrant,
      reason: trust.reason,
    },
    standingGrants: trust.standingGrants.map((/** @type {Record<string, any>} */ g) => ({ ...g })),
    tunnelConnected,
    activeTunnelTasks,
    proxyBaseUrl: activeSession ? proxyBaseUrl : null,
  };
}

/**
 * Hydrate missing user profile or space list from `/api/v1/auth/me`.
 * @param {{ fetchCurrentUser: (origin: string, token: string) => Promise<any> }} apiClient
 * @param {string} cleanOrigin
 * @param {string} accessToken
 * @param {Record<string, any>} authPayload
 */
async function resolveSignInProfile(apiClient, cleanOrigin, accessToken, authPayload) {
  let user = isPlainObject(authPayload.user) ? authPayload.user : null;
  let resolvedSpaces = Array.isArray(authPayload.spaces) ? authPayload.spaces : [];
  const defaultSpace = isPlainObject(authPayload.defaultSpace) ? authPayload.defaultSpace : null;
  if (defaultSpace && resolvedSpaces.length === 0) resolvedSpaces = [defaultSpace];
  if (user && resolvedSpaces.length > 0) {
    return { user, resolvedSpaces, defaultSpace };
  }
  try {
    const me = await apiClient.fetchCurrentUser(cleanOrigin, accessToken);
    if (isPlainObject(me?.user)) user = me.user;
    if (Array.isArray(me?.spaces) && me.spaces.length > 0) resolvedSpaces = me.spaces;
    if (!defaultSpace && isPlainObject(me?.activeSpace) && resolvedSpaces.length === 0) resolvedSpaces = [me.activeSpace];
  } catch (error) {
    if (!user) throw error;
  }
  return { user, resolvedSpaces, defaultSpace };
}

/**
 * @param {Record<string, any>} authPayload
 * @param {() => number} now
 */
function resolveTokenExpiresAtMs(authPayload, now) {
  if (Number.isFinite(authPayload.expiresInSec)) return now() + Number(authPayload.expiresInSec) * 1000;
  return Number.isFinite(authPayload.expiresAtMs) ? Number(authPayload.expiresAtMs) : null;
}

/**
 * @param {string | null} preferredSpaceId
 * @param {Record<string, any> | null} defaultSpace
 * @param {Array<Record<string, any>>} resolvedSpaces
 */
function pickInitialSpaceId(preferredSpaceId, defaultSpace, resolvedSpaces) {
  if (typeof preferredSpaceId === 'string' && preferredSpaceId.trim()) return preferredSpaceId.trim();
  if (defaultSpace && typeof defaultSpace.id === 'string') return defaultSpace.id;
  return resolvedSpaces[0] && typeof resolvedSpaces[0].id === 'string' ? resolvedSpaces[0].id : null;
}

/**
 * Compute updated session record when `/auth/me` carries changed profile fields.
 * @param {import('./session-store').CloudSessionRecord} activeSession
 * @param {unknown} user
 * @param {string | null} activeSpaceId
 * @returns {{ changed: boolean, nextSession: import('./session-store').CloudSessionRecord }}
 */
function computeNextUserProfile(activeSession, user, activeSpaceId) {
  if (!isPlainObject(user)) {
    return { changed: false, nextSession: activeSession };
  }
  const nextEmail = typeof user.email === 'string' ? user.email.trim() : (activeSession.email || '');
  const nextDisplayName = typeof user.displayName === 'string'
    ? user.displayName.trim()
    : (activeSession.displayName || '');
  const nextAvatarUrl = resolveUserAvatarUrl(activeSession.serverOrigin, user.avatarUrl) || '';
  const changed = nextEmail !== (activeSession.email || '')
    || nextDisplayName !== (activeSession.displayName || '')
    || nextAvatarUrl !== (activeSession.avatarUrl || '');
  if (!changed) {
    return { changed: false, nextSession: activeSession };
  }
  return {
    changed: true,
    nextSession: {
      ...activeSession,
      email: nextEmail,
      displayName: nextDisplayName,
      avatarUrl: nextAvatarUrl,
      activeSpaceId: activeSpaceId || activeSession.activeSpaceId || '',
    },
  };
}

/**
 * Validate and build a standing-grant payload for local issuance and remote sync.
 * @param {Record<string, any>} payload
 * @param {string | null} activeSpaceId
 * @param {any} authority
 */
function buildStandingGrantPayload(payload, activeSpaceId, authority) {
  const spaceId = normalizeNonEmptyId(payload.spaceId || activeSpaceId, 'spaceId', 256);
  const rawScope = payload.scope || payload.allowedTier;
  if (rawScope !== 'read-only' && rawScope !== 'run') {
    throw createCloudError('FORBIDDEN_STANDING_GRANT_TOOL', "standing-grant scope must be 'read-only' or 'run'");
  }
  const ttlDays = payload.ttlDays !== undefined ? Number(payload.ttlDays) : 7;
  if (!Number.isFinite(ttlDays) || ttlDays <= 0 || ttlDays * DAY_MS > MAX_STANDING_GRANT_TTL_MS) {
    throw createCloudError('VALIDATION_ERROR', 'standing-grant ttlDays must be between 1 and 30 days');
  }
  const toolAllowlist = Array.isArray(payload.toolAllowlist) && payload.toolAllowlist.length > 0
    ? payload.toolAllowlist
    : (rawScope === 'read-only' ? Array.from(READ_ONLY_METHODS) : [...RUN_DEFAULT_ALLOWLIST]);
  const pathPrefixes = resolveStandingPathPrefixes(authority, payload, rawScope);
  return {
    ttlDays,
    input: {
      spaceId,
      botId: typeof payload.botId === 'string' && payload.botId.trim() ? payload.botId.trim() : 'space-actor',
      deviceId: typeof payload.deviceId === 'string' && payload.deviceId.trim() ? payload.deviceId.trim() : null,
      logicalRepoKey: typeof payload.logicalRepoKey === 'string' ? payload.logicalRepoKey.trim() : '',
      allowedTier: /** @type {'read-only' | 'run'} */ (rawScope),
      toolAllowlist,
      pathPrefixes,
      commandPrefixes: Array.isArray(payload.commandPrefixes) ? payload.commandPrefixes : [],
      ttlMs: Math.trunc(ttlDays * DAY_MS),
      label: typeof payload.label === 'string' ? payload.label : '',
    },
  };
}

/**
 * Capture minimal session identity before an async operation.
 * @param {import('./session-store').CloudSessionRecord | null | undefined} session
 * @returns {{ serverOrigin: string, userId: string, accessToken: string } | null}
 */
function captureExpectedSession(session) {
  if (!session) return null;
  return {
    serverOrigin: session.serverOrigin,
    userId: session.userId,
    accessToken: session.accessToken,
  };
}

/**
 * Single owner of in-flight auth attempt generation, browser-wait state, and PKCE disposal.
 * @param {{
 *   oauthPkce: ReturnType<import('./oauth-pkce').createOAuthPkceManager>,
 *   emitStateChanged: () => void,
 * }} deps
 */
function createAuthAttemptController({ oauthPkce, emitStateChanged }) {
  let seq = 0;
  /** @type {{ gen: number, kind: 'browser' | 'password', pendingBrowser: boolean, authorizeUrl: string | null } | null} */
  let active = null;

  /** @param {number} gen */
  function isCurrent(gen) {
    return active?.gen === gen;
  }

  /** @param {number} gen */
  function assertCurrent(gen) {
    if (!isCurrent(gen)) {
      throw createCloudError('OAUTH_CANCELLED', 'OAuth sign-in cancelled');
    }
  }

  function getPendingState() {
    const pendingBrowser = Boolean(active?.pendingBrowser);
    return {
      signInPending: pendingBrowser,
      pendingAuthorizeUrl: pendingBrowser ? active?.authorizeUrl || null : null,
    };
  }

  /** @param {'browser' | 'password'} kind */
  async function begin(kind) {
    const gen = ++seq;
    const hadPending = Boolean(active && (active.pendingBrowser || active.authorizeUrl));
    active = { gen, kind, pendingBrowser: false, authorizeUrl: null };
    if (hadPending) {
      emitStateChanged();
    }
    await oauthPkce.dispose();
    assertCurrent(gen);
    return gen;
  }

  /** @param {number} gen */
  function enterBrowserWait(gen) {
    assertCurrent(gen);
    if (!active) return;
    active.pendingBrowser = true;
    active.authorizeUrl = null;
    emitStateChanged();
  }

  /** @param {number} gen @param {import('./oauth-pkce').OAuthPkceFlowHandle} flow */
  function onFlowReady(gen, flow) {
    if (!isCurrent(gen) || !active) {
      void flow.cancel('OAuth sign-in cancelled').catch(() => undefined);
      return;
    }
    active.authorizeUrl = typeof flow.authorizationUrl === 'string' ? flow.authorizationUrl : null;
    emitStateChanged();
  }

  /** @param {number} gen */
  function commitIfCurrent(gen) {
    assertCurrent(gen);
    active = null;
  }

  /** @param {number} gen */
  function clearIfCurrent(gen) {
    if (!isCurrent(gen)) return;
    const hadPending = Boolean(active && (active.pendingBrowser || active.authorizeUrl));
    active = null;
    if (hadPending) {
      emitStateChanged();
    }
  }

  async function invalidate() {
    seq += 1;
    const hadPending = Boolean(active && (active.pendingBrowser || active.authorizeUrl));
    active = null;
    await oauthPkce.dispose();
    return hadPending;
  }

  return {
    getPendingState,
    isCurrent,
    assertCurrent,
    begin,
    enterBrowserWait,
    onFlowReady,
    commitIfCurrent,
    clearIfCurrent,
    invalidate,
  };
}

/**
 * Check whether `activeSession` still matches an async-captured session identity.
 * @param {import('./session-store').CloudSessionRecord | null | undefined} activeSession
 * @param {{ serverOrigin: string, userId?: string | null, accessToken?: string } | null | undefined} expectedSession
 * @returns {boolean}
 */
function matchesExpectedSession(activeSession, expectedSession) {
  if (!expectedSession) return Boolean(activeSession);
  return Boolean(
    activeSession
    && activeSession.serverOrigin === expectedSession.serverOrigin
    && constantTimeEqual(activeSession.accessToken || '', expectedSession.accessToken || '')
    && (!expectedSession.userId || activeSession.userId === expectedSession.userId),
  );
}

/**
 * Serialize Space summaries with sorted object keys to avoid key-order false diffs.
 * @param {Array<Record<string, any>>} list
 * @returns {string}
 */
function canonicalSpacesJson(list) {
  return JSON.stringify((list || []).map((item) => {
    if (!isPlainObject(item)) return item;
    /** @type {Record<string, any>} */
    const sorted = {};
    for (const key of Object.keys(item).sort()) sorted[key] = item[key];
    return sorted;
  }));
}

/**
 * Compute updated `spaces` and `activeSpaceId` from `/api/v1/auth/me` and whether either changed.
 * @param {Array<Record<string, any>>} prevSpaces
 * @param {string | null} prevActiveSpaceId
 * @param {Record<string, any> | null | undefined} me
 */
function computeNextSpacesSync(prevSpaces, prevActiveSpaceId, me) {
  let spaces = prevSpaces;
  let spacesChanged = false;
  if (Array.isArray(me?.spaces)) {
    const prevNormalized = (prevSpaces || []).map(normalizeSpaceSummary);
    const nextSpaces = me.spaces.map(normalizeSpaceSummary);
    spacesChanged = canonicalSpacesJson(nextSpaces) !== canonicalSpacesJson(prevNormalized);
    spaces = nextSpaces;
  }
  let activeSpaceId = prevActiveSpaceId;
  let spaceIdChanged = false;
  if (!prevActiveSpaceId && isPlainObject(me?.activeSpace) && typeof me.activeSpace.id === 'string' && me.activeSpace.id.trim()) {
    activeSpaceId = me.activeSpace.id.trim();
    spaceIdChanged = true;
  }
  return {
    spaces,
    activeSpaceId,
    changed: spacesChanged || spaceIdChanged,
  };
}

/**
 * @param {unknown} payload
 * @param {string} officialOrigin
 * @returns {{ mode: 'official' | 'self-hosted', targetOrigin: string, verify: boolean }}
 */
function resolveServerTargetOrigin(payload, officialOrigin) {
  if (!isPlainObject(payload) || (payload.mode !== 'official' && payload.mode !== 'self-hosted')) {
    throw createCloudError('VALIDATION_ERROR', "mode must be 'official' or 'self-hosted'");
  }
  if (payload.mode === 'official') {
    if (!officialOrigin) {
      throw createCloudError('OFFICIAL_CLOUD_UNAVAILABLE', '当前未配置官方云服务，请使用自建服务器');
    }
    return { mode: 'official', targetOrigin: officialOrigin, verify: Boolean(payload.verify) };
  }
  const rawOrigin = typeof payload.serverOrigin === 'string' ? payload.serverOrigin.trim() : '';
  if (!rawOrigin) {
    throw createCloudError('SERVER_ORIGIN_REQUIRED', '请填写服务器地址');
  }
  return { mode: 'self-hosted', targetOrigin: normalizeServerOrigin(rawOrigin), verify: Boolean(payload.verify) };
}

/**
 * @param {{ getServerInfo: (origin: string) => Promise<any> }} apiClient
 * @param {string} targetOrigin
 * @param {() => void} [onBeforeThrow]
 */
async function probeServerInfoForAuth(apiClient, targetOrigin, onBeforeThrow) {
  try {
    return await apiClient.getServerInfo(targetOrigin);
  } catch (error) {
    if (error && /** @type {any} */ (error).code === 'SERVER_UNREACHABLE') {
      onBeforeThrow?.();
      throw error;
    }
    return null;
  }
}

/**
 * Resolve requested vs configured server origin for auth flows, updating stored preference if switched.
 * @param {string | undefined} requestedOrigin
 * @param {{ mode: 'official' | 'self-hosted', serverOrigin: string }} currentConfig
 * @param {string} userDataDir
 * @param {string} officialOrigin
 * @returns {{ targetOrigin: string, nextServerConfig: { mode: 'official' | 'self-hosted', serverOrigin: string } }}
 */
function resolveTargetOriginAndPersist(requestedOrigin, currentConfig, userDataDir, officialOrigin) {
  const candidate = typeof requestedOrigin === 'string' && requestedOrigin.trim()
    ? requestedOrigin.trim()
    : currentConfig.serverOrigin;
  if (!candidate) {
    throw createCloudError('SERVER_ORIGIN_REQUIRED', '请先填写服务器地址');
  }
  const targetOrigin = normalizeServerOrigin(candidate);
  let nextServerConfig = currentConfig;
  if (targetOrigin !== currentConfig.serverOrigin) {
    const nextMode = officialOrigin && targetOrigin === officialOrigin ? 'official' : 'self-hosted';
    nextServerConfig = saveServerPreference(userDataDir, nextMode, targetOrigin);
  }
  return { targetOrigin, nextServerConfig };
}

/**
 * Format public desktop cloud status payload for `getDesktopCloudStatus`.
 * @param {Record<string, any>} snapshot
 */
function formatDesktopCloudStatus(snapshot) {
  return {
    ok: true,
    signedIn: snapshot.signedIn,
    serverOrigin: snapshot.serverOrigin || null,
    activeSpaceId: snapshot.activeSpaceId || null,
    deviceId: snapshot.deviceState?.deviceId || null,
  };
}

module.exports = {
  TUNNEL_CAPABILITIES,
  resolveConfiguredOfficialOrigin,
  resolveUserAvatarUrl,
  loadServerPreference,
  saveServerPreference,
  formatCloudRuntimeState,
  normalizeSpaceSummary,
  mergeUpdatedSpace,
  resolveSignInProfile,
  resolveTokenExpiresAtMs,
  pickInitialSpaceId,
  computeNextUserProfile,
  captureExpectedSession,
  matchesExpectedSession,
  computeNextSpacesSync,
  buildStandingGrantPayload,
  createAuthAttemptController,
  resolveServerTargetOrigin,
  probeServerInfoForAuth,
  resolveTargetOriginAndPersist,
  formatDesktopCloudStatus,
};
