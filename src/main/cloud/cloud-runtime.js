'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { atomicWriteFileSync } = require('../../shared/fs-safe');
const { loadWorkspaceAuthority } = require('../workspace-authority');
const { createCloudApiClient } = require('./cloud-api');
const {
  DAY_MS,
  RUN_DEFAULT_ALLOWLIST,
  performHandoffToCloud,
  performHandoffToLocal,
  resolveStandingPathPrefixes,
  runNativeTrustDialog,
} = require('./cloud-handoff');
const { createCloudProxyServer } = require('./cloud-proxy');
const { createPhase2CloudOps } = require('./cloud-phase2-ops');
const { tryGetDesktopDshHome } = require('../../shared/dsh-home');
const { CloudBackedCredentialProvider } = require('./credential-broker');
const { createCloudError, errorMessageOf, isPlainObject, normalizeNonEmptyId, normalizeServerOrigin } = require('./crypto-envelope');
const { createDeepLinkCoordinator } = require('./deep-link');
const { createCloudDeviceStore, DEVICE_STATES } = require('./device-store');
const { createDeviceTrustManager } = require('./device-trust');
const handoffSnapshot = require('./handoff-snapshot');
const { createOAuthPkceManager } = require('./oauth-pkce');
const { createCloudSessionStore } = require('./session-store');
const { createTunnelClient } = require('./tunnel-client');
const { createTunnelDispatcher } = require('./tunnel-dispatch');
const { MAX_STANDING_GRANT_TTL_MS, READ_ONLY_METHODS } = require('./trust-policy');

const DEFAULT_OFFICIAL_SERVER_ORIGIN = 'https://whaleisle.net';
const LEGACY_PLACEHOLDER_OFFICIAL_ORIGINS = new Set(['https://cloud.wisle.ai', 'https://cloud.wisle.dev']);
const SERVER_PREF_FILENAME = 'cloud-server.json';
const TUNNEL_CAPABILITIES = Object.freeze(['worktree', 'handoff', 'dev-loop', 'ports', 'fs', 'subprocess']);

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
 * Create the main-process Wisle Cloud runtime orchestrator integrating
 * `sessionStore`, `deviceStore`, `deviceTrust`, `oauthPkce`, `deepLink`,
 * `tunnelClient`, `credentialBroker`, `cloudProxy`, and native confirmations.
 * @param {{
 *   userDataDir: string,
 *   dshHome?: string,
 *   safeStorage?: import('./crypto-envelope').SafeStorageLike | null,
 *   clientVersion?: string,
 *   officialServerOrigin?: string,
 *   presentNativeMessageBox?: (options: Record<string, any>) => Promise<{ response?: number, checkboxChecked?: boolean }>,
 *   workspaceAuthority?: ReturnType<typeof loadWorkspaceAuthority> | (() => ReturnType<typeof loadWorkspaceAuthority>),
 *   fetchImpl?: typeof fetch,
 *   openExternal?: (url: string) => Promise<boolean>,
 *   webSocketFactory?: (url: string, opts: { headers: Record<string, string> }) => any,
 *   getAllowedProxyOrigin?: () => string | null,
 *   isLauncherPackage?: () => boolean,
 *   deepLinkCoordinator?: ReturnType<typeof createDeepLinkCoordinator>,
 *   now?: () => number,
 *   log?: (line: string) => void,
 * }} options
 */
function createCloudRuntime(options) {
  if (!options || typeof options.userDataDir !== 'string' || !options.userDataDir.trim()) {
    throw createCloudError('VALIDATION_ERROR', 'createCloudRuntime requires userDataDir');
  }
  const userDataDir = path.resolve(options.userDataDir.trim());
  const rawOfficialOrigin = typeof options.officialServerOrigin === 'string'
    ? options.officialServerOrigin.trim()
    : (typeof process.env.WISLE_OFFICIAL_CLOUD_ORIGIN === 'string' && process.env.WISLE_OFFICIAL_CLOUD_ORIGIN.trim()
      ? process.env.WISLE_OFFICIAL_CLOUD_ORIGIN.trim()
      : DEFAULT_OFFICIAL_SERVER_ORIGIN);
  const officialOrigin = rawOfficialOrigin ? normalizeServerOrigin(rawOfficialOrigin) : '';
  const clientVersion = typeof options.clientVersion === 'string' && options.clientVersion.trim()
    ? options.clientVersion.trim()
    : '0.0.0';
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const log = typeof options.log === 'function' ? options.log : () => {};
  const serverPrefPath = path.join(userDataDir, SERVER_PREF_FILENAME);

  /** @returns {ReturnType<typeof loadWorkspaceAuthority>} */
  function authority() {
    if (typeof options.workspaceAuthority === 'function') {
      return options.workspaceAuthority();
    }
    return options.workspaceAuthority || loadWorkspaceAuthority();
  }

  /** @type {Set<(state: any) => void>} */
  const stateListeners = new Set();
  /** @type {Map<string, { kind: 'cloud-handoff', id: string, method: string, spaceId: string, startedAtMs: number }>} */
  const activeHandoffTasks = new Map();

  const apiClient = createCloudApiClient({ fetchImpl });
  const sessionStore = createCloudSessionStore({ userDataDir, safeStorage: options.safeStorage, now });
  const deviceStore = createCloudDeviceStore({ userDataDir, safeStorage: options.safeStorage, now });

  /** @param {Record<string, any>} prompt */
  const confirmNative = (prompt) => runNativeTrustDialog(options.presentNativeMessageBox, prompt);

  const deviceTrust = createDeviceTrustManager({
    userDataDir,
    safeStorage: options.safeStorage,
    confirmNative,
    workspaceAuthority: authority(),
    now,
  });

  /** @type {{ mode: 'official' | 'self-hosted', serverOrigin: string }} */
  let serverConfig = { mode: officialOrigin ? 'official' : 'self-hosted', serverOrigin: officialOrigin };
  /** @type {Record<string, any> | null} */
  let serverInfo = null;
  /** @type {import('./session-store').CloudSessionRecord | null} */
  let activeSession = null;
  /** @type {Array<Record<string, any>>} */
  let spaces = [];
  /** @type {string | null} */
  let activeSpaceId = null;
  let signInPending = false;
  let pendingAuthorizeUrl = /** @type {string | null} */ (null);
  serverConfig = loadServerPreference();

  const oauthPkce = createOAuthPkceManager({ now, openExternal: options.openExternal, fetchImpl });

  const handleDeepLink = async (/** @type {import('./deep-link').ParsedWisleDeepLink} */ link) => {
    if (link.route === 'auth/callback') {
      oauthPkce.consumeDeepLinkCallback(link.rawUrl);
    }
  };
  const deepLinkCoordinator = options.deepLinkCoordinator || createDeepLinkCoordinator({
    isLauncherPackage: options.isLauncherPackage,
    log,
    onDeepLink: handleDeepLink,
  });
  if (options.deepLinkCoordinator) {
    deepLinkCoordinator.setHandler(handleDeepLink);
  }

  const dispatcher = createTunnelDispatcher({
    deviceTrust,
    workspaceAuthority: () => authority(),
    handoffApi: handoffSnapshot,
    getDeviceId: () => getCurrentDeviceState().deviceId,
    confirmAction: confirmNative,
    auditLog: (entry) => log(`[cloud-audit] ${JSON.stringify(entry)}`),
    onTasksChanged: () => emitStateChanged(),
    now,
  });

  const tunnelClient = createTunnelClient({
    dispatcher,
    deviceStore,
    deviceTrust,
    webSocketFactory: options.webSocketFactory,
    onStateChanged: () => emitStateChanged(),
    log,
  });

  const credentialBroker = new CloudBackedCredentialProvider({
    userDataDir,
    fetchImpl,
    now,
    getSession: () => (activeSession
      ? { serverOrigin: activeSession.serverOrigin, accessToken: activeSession.accessToken, activeSpaceId }
      : null),
  });

  const cloudProxy = createCloudProxyServer({
    fetchImpl,
    getAllowedOrigin: options.getAllowedProxyOrigin,
    getSession: () => (activeSession
      ? { serverOrigin: activeSession.serverOrigin, accessToken: activeSession.accessToken }
      : null),
  });

  /** @returns {{ mode: 'official' | 'self-hosted', serverOrigin: string }} */
  function loadServerPreference() {
    try {
      const parsed = JSON.parse(fs.readFileSync(serverPrefPath, 'utf8'));
      if (isPlainObject(parsed)) {
        const rawMode = parsed.mode === 'self-hosted' ? 'self-hosted' : 'official';
        const rawOrigin = typeof parsed.serverOrigin === 'string' ? parsed.serverOrigin.trim() : '';
        const cleanedRaw = rawOrigin.replace(/\/+$/, '');
        if (rawMode === 'official') {
          if (officialOrigin) {
            const migrated = { mode: /** @type {const} */ ('official'), serverOrigin: officialOrigin };
            if (cleanedRaw !== officialOrigin.replace(/\/+$/, '')) {
              try {
                atomicWriteFileSync(serverPrefPath, JSON.stringify(migrated, null, 2), { encoding: 'utf8', mode: 0o600 });
              } catch { /* best effort */ }
            }
            return migrated;
          }
          const migrated = { mode: /** @type {const} */ ('self-hosted'), serverOrigin: '' };
          try {
            atomicWriteFileSync(serverPrefPath, JSON.stringify(migrated, null, 2), { encoding: 'utf8', mode: 0o600 });
          } catch {
            /* Best-effort migration cleanup. */
          }
          return migrated;
        }
        if (!rawOrigin || LEGACY_PLACEHOLDER_OFFICIAL_ORIGINS.has(cleanedRaw)) {
          if (officialOrigin) {
            const migrated = { mode: /** @type {const} */ ('official'), serverOrigin: officialOrigin };
            try {
              atomicWriteFileSync(serverPrefPath, JSON.stringify(migrated, null, 2), { encoding: 'utf8', mode: 0o600 });
            } catch { /* best effort */ }
            return migrated;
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

  /** @param {'official' | 'self-hosted'} mode @param {string} serverOrigin */
  function saveServerPreference(mode, serverOrigin) {
    fs.mkdirSync(path.dirname(serverPrefPath), { recursive: true });
    atomicWriteFileSync(serverPrefPath, JSON.stringify({ mode, serverOrigin }, null, 2), { encoding: 'utf8', mode: 0o600 });
    serverConfig = { mode, serverOrigin };
  }

  function getCurrentDeviceState() {
    if (!activeSpaceId) {
      return {
        state: DEVICE_STATES.UNPAIRED,
        reason: activeSession ? 'no-active-space' : 'not-signed-in',
        deviceId: null,
        serverId: null,
        minClientVersion: null,
        matchedUserId: activeSession ? activeSession.userId : null,
      };
    }
    const evaluated = deviceStore.getDeviceState({
      serverOrigin: activeSession ? activeSession.serverOrigin : serverConfig.serverOrigin,
      spaceId: activeSpaceId,
      currentUserId: activeSession ? activeSession.userId : null,
      clientVersion,
    });
    const { deviceSecret: _omit, ...publicState } = evaluated;
    return publicState;
  }

  function activeShellWork() {
    return [...dispatcher.activeShellWork(), ...Array.from(activeHandoffTasks.values())];
  }

  function getState() {
    const trust = deviceTrust.load();
    const tunnelState = tunnelClient.getState();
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
      spaces: spaces.map((s) => ({ ...s })),
      deviceState: getCurrentDeviceState(),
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
      standingGrants: trust.standingGrants.map((g) => ({ ...g })),
      tunnelConnected: Boolean(tunnelState.connected),
      activeTunnelTasks: activeShellWork(),
      proxyBaseUrl: activeSession ? cloudProxy.getBaseUrl() : null,
    };
  }

  function emitStateChanged() {
    const snapshot = getState();
    for (const listener of stateListeners) {
      try {
        listener(snapshot);
      } catch (error) {
        log(`cloud state listener error: ${errorMessageOf(error)}`);
      }
    }
  }

  /** @param {string} serverOrigin @param {string} accessToken @param {string} spaceId @param {string} [deviceId] */
  async function registerRemoteDevice(serverOrigin, accessToken, spaceId, deviceId) {
    const reg = await apiClient.registerDevice(serverOrigin, accessToken, {
      deviceId,
      spaceId,
      name: os.hostname() || 'wisle-desktop',
      platform: process.platform,
      arch: process.arch,
      clientVersion,
      capabilities: [...TUNNEL_CAPABILITIES],
    });
    return {
      deviceId: reg.deviceId,
      deviceSecret: reg.deviceSecret,
      serverId: reg.serverId || serverInfo?.serverId,
    };
  }

  async function ensureDeviceConnected() {
    if (!activeSession || !activeSpaceId) return;
    const serverOrigin = activeSession.serverOrigin;
    const accessToken = activeSession.accessToken;
    const userId = activeSession.userId;
    const reconciled = deviceStore.reconcileSession({
      serverOrigin,
      spaceId: activeSpaceId,
      userId,
      clientVersion,
    });

    if (reconciled.state === DEVICE_STATES.TOMBSTONE || reconciled.state === DEVICE_STATES.FOREIGN || reconciled.state === DEVICE_STATES.STOPPED) {
      await tunnelClient.stop({ keepDispatcher: true });
      return;
    }

    const registerFn = (/** @type {{ spaceId: string, deviceId?: string }} */ params) =>
      registerRemoteDevice(serverOrigin, accessToken, params.spaceId, params.deviceId);

    if (reconciled.needsTokenHeal) {
      await deviceStore.healMissingToken({
        serverOrigin,
        spaceId: activeSpaceId,
        userId,
        serverId: serverInfo?.serverId || undefined,
        clientVersion,
        registerDevice: registerFn,
      });
    } else if (reconciled.state === DEVICE_STATES.UNPAIRED) {
      const deviceId = reconciled.deviceId || deviceStore.getOrCreateDeviceId({ serverOrigin, spaceId: activeSpaceId }).deviceId;
      const reg = await registerFn({ spaceId: activeSpaceId, deviceId });
      deviceStore.savePairing({
        serverOrigin,
        spaceId: activeSpaceId,
        userId,
        serverId: reg.serverId,
        deviceId: reg.deviceId,
        deviceSecret: reg.deviceSecret,
      });
    }

    const latest = deviceStore.getDeviceState({ serverOrigin, spaceId: activeSpaceId, currentUserId: userId, clientVersion });
    if (latest.state === DEVICE_STATES.ACTIVE && latest.deviceId && latest.deviceSecret) {
      await tunnelClient.connect({
        serverOrigin,
        spaceId: activeSpaceId,
        deviceId: latest.deviceId,
        deviceSecret: latest.deviceSecret,
        clientVersion,
      });
    }
  }

  /**
   * Hydrate missing user profile or space list from `/api/v1/auth/me`.
   * @param {string} cleanOrigin
   * @param {string} accessToken
   * @param {Record<string, any>} authPayload
   */
  async function resolveSignInProfile(cleanOrigin, accessToken, authPayload) {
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

  /** @param {Record<string, any>} authPayload */
  function resolveTokenExpiresAtMs(authPayload) {
    if (Number.isFinite(authPayload.expiresInSec)) return now() + Number(authPayload.expiresInSec) * 1000;
    return Number.isFinite(authPayload.expiresAtMs) ? Number(authPayload.expiresAtMs) : null;
  }

  /** @param {string | null} preferredSpaceId @param {Record<string, any> | null} defaultSpace @param {Array<Record<string, any>>} resolvedSpaces */
  function pickInitialSpaceId(preferredSpaceId, defaultSpace, resolvedSpaces) {
    if (typeof preferredSpaceId === 'string' && preferredSpaceId.trim()) return preferredSpaceId.trim();
    if (defaultSpace && typeof defaultSpace.id === 'string') return defaultSpace.id;
    return resolvedSpaces[0] && typeof resolvedSpaces[0].id === 'string' ? resolvedSpaces[0].id : null;
  }

  /** @param {Record<string, any> | null | undefined} me */
  function syncActiveUserProfile(me) {
    if (!activeSession) return false;
    let changed = false;
    if (Array.isArray(me?.spaces)) spaces = me.spaces;
    if (!activeSpaceId && isPlainObject(me?.activeSpace) && typeof me.activeSpace.id === 'string') {
      activeSpaceId = me.activeSpace.id;
    }
    if (isPlainObject(me?.user)) {
      const nextEmail = typeof me.user.email === 'string' ? me.user.email.trim() : (activeSession.email || '');
      const nextDisplayName = typeof me.user.displayName === 'string'
        ? me.user.displayName.trim()
        : (activeSession.displayName || '');
      const nextAvatarUrl = resolveUserAvatarUrl(activeSession.serverOrigin, me.user.avatarUrl) || '';
      if (
        nextEmail !== (activeSession.email || '')
        || nextDisplayName !== (activeSession.displayName || '')
        || nextAvatarUrl !== (activeSession.avatarUrl || '')
      ) {
        activeSession = sessionStore.save({
          ...activeSession,
          email: nextEmail,
          displayName: nextDisplayName,
          avatarUrl: nextAvatarUrl,
          activeSpaceId: activeSpaceId || activeSession.activeSpaceId || '',
        });
        changed = true;
      }
    }
    return changed;
  }

  /** @param {string} serverOrigin @param {Record<string, any>} authPayload @param {string | null} [preferredSpaceId] */
  async function completeSignIn(serverOrigin, authPayload, preferredSpaceId = null) {
    const cleanOrigin = normalizeServerOrigin(serverOrigin);
    const accessToken = normalizeNonEmptyId(authPayload.accessToken, 'accessToken', 16_384);
    const { user, resolvedSpaces, defaultSpace } = await resolveSignInProfile(cleanOrigin, accessToken, authPayload);
    const userId = normalizeNonEmptyId(user?.id, 'user.id', 256);
    const chosenSpaceId = pickInitialSpaceId(preferredSpaceId, defaultSpace, resolvedSpaces);

    activeSession = sessionStore.save({
      serverOrigin: cleanOrigin,
      userId,
      email: typeof user?.email === 'string' ? user.email : null,
      displayName: typeof user?.displayName === 'string' ? user.displayName : null,
      avatarUrl: resolveUserAvatarUrl(cleanOrigin, user?.avatarUrl) || '',
      accessToken,
      refreshToken: typeof authPayload.refreshToken === 'string' ? authPayload.refreshToken : null,
      expiresAtMs: resolveTokenExpiresAtMs(authPayload),
      activeSpaceId: chosenSpaceId,
    });
    spaces = resolvedSpaces;
    activeSpaceId = chosenSpaceId;

    await cloudProxy.start();
    try {
      serverInfo = await apiClient.getServerInfo(cleanOrigin);
    } catch {
      // Non-fatal if /server-info is unreachable after auth token exchange.
    }
    try {
      await ensureDeviceConnected();
    } catch (error) {
      log(`cloud device registration deferred: ${errorMessageOf(error)}`);
    }
    emitStateChanged();
    return getState();
  }

  async function start() {
    try {
      deviceTrust.ensureInitialized();
    } catch (error) {
      log(`cloud trust initialization locked fail-closed: ${errorMessageOf(error)}`);
    }
    try {
      const loaded = sessionStore.load();
      activeSession = loaded.status === 'ok' && loaded.session ? loaded.session : null;
    } catch (error) {
      log(`cloud session load failed closed: ${errorMessageOf(error)}`);
      activeSession = null;
    }
    if (activeSession) {
      serverConfig = {
        mode: officialOrigin && activeSession.serverOrigin === officialOrigin ? 'official' : 'self-hosted',
        serverOrigin: activeSession.serverOrigin,
      };
      activeSpaceId = activeSession.activeSpaceId || null;
      await cloudProxy.start();
      try {
        const me = await apiClient.fetchCurrentUser(activeSession.serverOrigin, activeSession.accessToken);
        syncActiveUserProfile(me);
      } catch (error) {
        log(`cloud startup session validation skipped: ${errorMessageOf(error)}`);
      }
      try {
        await ensureDeviceConnected();
      } catch (error) {
        log(`cloud startup device connect deferred: ${errorMessageOf(error)}`);
      }
    }
    await deepLinkCoordinator.flush();
    emitStateChanged();
    return getState();
  }

  async function stop() {
    await oauthPkce.dispose();
    await tunnelClient.stop({ keepDispatcher: false });
    await cloudProxy.stop();
    emitStateChanged();
  }

  /** @param {{ mode: 'official' | 'self-hosted', serverOrigin?: string, verify?: boolean }} payload */
  async function setServer(payload) {
    if (!isPlainObject(payload) || (payload.mode !== 'official' && payload.mode !== 'self-hosted')) {
      throw createCloudError('VALIDATION_ERROR', "mode must be 'official' or 'self-hosted'");
    }
    if (payload.mode === 'official' && !officialOrigin) {
      throw createCloudError('OFFICIAL_CLOUD_UNAVAILABLE', '当前未配置官方云服务，请使用自建服务器');
    }
    let targetOrigin = '';
    if (payload.mode === 'official') {
      targetOrigin = officialOrigin;
    } else {
      const rawOrigin = typeof payload.serverOrigin === 'string' ? payload.serverOrigin.trim() : '';
      if (!rawOrigin) {
        throw createCloudError('SERVER_ORIGIN_REQUIRED', '请填写服务器地址');
      }
      targetOrigin = normalizeServerOrigin(rawOrigin);
    }
    if (signInPending) {
      signInPending = false;
      pendingAuthorizeUrl = null;
      await oauthPkce.dispose();
    }
    let probedInfo = null;
    try {
      probedInfo = await apiClient.getServerInfo(targetOrigin);
    } catch (error) {
      if (payload.verify) {
        throw error;
      }
      probedInfo = null;
    }
    saveServerPreference(payload.mode, targetOrigin);
    serverInfo = probedInfo;
    emitStateChanged();
    return getState();
  }

  /** @param {string | undefined} requestedOrigin */
  function resolveAuthTargetOrigin(requestedOrigin) {
    const candidate = typeof requestedOrigin === 'string' && requestedOrigin.trim()
      ? requestedOrigin.trim()
      : serverConfig.serverOrigin;
    if (!candidate) {
      throw createCloudError('SERVER_ORIGIN_REQUIRED', '请先填写服务器地址');
    }
    const targetOrigin = normalizeServerOrigin(candidate);
    if (targetOrigin !== serverConfig.serverOrigin) {
      const nextMode = officialOrigin && targetOrigin === officialOrigin ? 'official' : 'self-hosted';
      saveServerPreference(nextMode, targetOrigin);
    }
    return targetOrigin;
  }

  /** @param {{ serverOrigin?: string, spaceId?: string }} [opts] */
  async function signInOAuth(opts = {}) {
    const targetOrigin = resolveAuthTargetOrigin(opts?.serverOrigin);
    try {
      serverInfo = await apiClient.getServerInfo(targetOrigin);
    } catch (error) {
      if (error && /** @type {any} */ (error).code === 'SERVER_UNREACHABLE') {
        throw error;
      }
      serverInfo = null;
    }
    if (serverInfo && serverInfo.oauth && serverInfo.oauth.enabled === false) {
      throw createCloudError('OAUTH_UNAVAILABLE', '当前服务器未开启浏览器授权登录，请使用账号密码登录');
    }
    signInPending = true;
    pendingAuthorizeUrl = null;
    emitStateChanged();
    try {
      const authOutcome = await oauthPkce.authenticateWithBrowser({
        serverOrigin: targetOrigin,
        authorizationEndpoint: serverInfo?.oauth?.authorizationEndpoint,
        tokenEndpoint: serverInfo?.oauth?.tokenEndpoint,
        spaceId: typeof opts?.spaceId === 'string' ? opts.spaceId : undefined,
        onFlowReady: (/** @type {any} */ flow) => {
          pendingAuthorizeUrl = typeof flow?.authorizationUrl === 'string' ? flow.authorizationUrl : null;
          emitStateChanged();
        },
      });
      signInPending = false;
      pendingAuthorizeUrl = null;
      return await completeSignIn(targetOrigin, authOutcome.tokens, opts?.spaceId || null);
    } finally {
      if (signInPending || pendingAuthorizeUrl) {
        signInPending = false;
        pendingAuthorizeUrl = null;
        emitStateChanged();
      }
    }
  }

  async function cancelSignIn() {
    signInPending = false;
    pendingAuthorizeUrl = null;
    await oauthPkce.dispose();
    emitStateChanged();
    return getState();
  }

  /** @param {{ email: string, password: string, displayName?: string, register?: boolean, serverOrigin?: string }} payload */
  async function signInPassword(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'signInPassword payload must be an object');
    }
    const targetOrigin = resolveAuthTargetOrigin(payload.serverOrigin);
    const tokens = await apiClient.signInWithPassword(targetOrigin, {
      email: payload.email,
      password: payload.password,
      displayName: payload.displayName,
      register: Boolean(payload.register),
    });
    return await completeSignIn(targetOrigin, tokens, null);
  }

  async function signOut() {
    const previousSession = activeSession;
    credentialBroker.clearCache();
    sessionStore.clear();
    deviceStore.markAllSignedOut();
    activeSession = null;
    spaces = [];
    activeSpaceId = null;
    emitStateChanged();
    await Promise.all([
      cloudProxy.stop({ drainTimeoutMs: 300 }),
      tunnelClient.stop({ keepDispatcher: false }),
    ]);
    if (previousSession) {
      try {
        await apiClient.logout(previousSession.serverOrigin, previousSession.accessToken, previousSession.refreshToken);
      } catch {
        // Remote logout revocation is best-effort; local credentials must still clear.
      }
    }
    emitStateChanged();
    return getState();
  }

  /** @param {{ spaceId: string, action: 'replace' | 'cancel' }} payload */
  async function confirmForeignDevice(payload) {
    if (!isPlainObject(payload) || (payload.action !== 'replace' && payload.action !== 'cancel')) {
      throw createCloudError('VALIDATION_ERROR', "action must be 'replace' or 'cancel'");
    }
    if (!activeSession) {
      throw createCloudError('CLOUD_NOT_SIGNED_IN', 'Must sign in before confirming foreign device');
    }
    const spaceId = normalizeNonEmptyId(payload.spaceId, 'spaceId', 256);
    if (payload.action === 'cancel') {
      await tunnelClient.stop({ keepDispatcher: true });
      emitStateChanged();
      return getState();
    }

    const origin = activeSession.serverOrigin;
    const token = activeSession.accessToken;
    await deviceStore.confirmReplaceForeign({
      serverOrigin: origin,
      spaceId,
      newUserId: activeSession.userId,
      confirmed: true,
      registerDevice: (params) => registerRemoteDevice(origin, token, params.spaceId, params.deviceId),
    });
    activeSpaceId = spaceId;
    await ensureDeviceConnected();
    emitStateChanged();
    return getState();
  }

  /** @param {{ spaceId?: string }} [opts] */
  async function listDevices(opts = {}) {
    const targetSpaceId = typeof opts?.spaceId === 'string' && opts.spaceId.trim()
      ? opts.spaceId.trim()
      : (activeSpaceId || undefined);
    const localDevices = deviceStore.listDevices({
      currentUserId: activeSession ? activeSession.userId : null,
      clientVersion,
    });
    /** @type {any[]} */
    let serverDevices = [];
    if (activeSession) {
      const [res, me] = await Promise.all([
        apiClient.listDevices(activeSession.serverOrigin, activeSession.accessToken, targetSpaceId),
        apiClient.fetchCurrentUser(activeSession.serverOrigin, activeSession.accessToken).catch(() => null),
      ]);
      serverDevices = Array.isArray(res?.items) ? res.items : (Array.isArray(res) ? res : []);
      if (me && syncActiveUserProfile(me)) {
        emitStateChanged();
      }
    }
    return { localDevices, serverDevices };
  }

  /** @param {{ deviceId: string, reason?: 'revoked' | 'second-factor' }} payload */
  async function revokeDevice(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'revokeDevice payload must be an object');
    }
    if (!activeSession) {
      throw createCloudError('CLOUD_NOT_SIGNED_IN', 'Cloud sign-in required to revoke device');
    }
    const deviceId = normalizeNonEmptyId(payload.deviceId, 'deviceId', 256);
    const reason = payload.reason === 'second-factor' ? 'second-factor' : 'revoked';
    await apiClient.revokeDevice(activeSession.serverOrigin, activeSession.accessToken, deviceId, reason);

    const matchingLocal = deviceStore.listDevices({
      currentUserId: activeSession.userId,
      clientVersion,
    }).filter((entry) => entry.deviceId === deviceId);

    for (const slot of matchingLocal) {
      deviceStore.markTombstone({ serverOrigin: slot.serverOrigin, spaceId: slot.spaceId, userId: activeSession.userId, reason });
    }
    if (getCurrentDeviceState().deviceId === deviceId || matchingLocal.length > 0) {
      await tunnelClient.stop({ keepDispatcher: true });
    }
    emitStateChanged();
    return { revoked: true, deviceId, state: getState() };
  }

  /** @param {{ mode: 'enforce' | 'observe' | 'off', reason?: string }} payload */
  async function setTrustMode(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'setTrustMode payload must be an object');
    }
    await deviceTrust.setMode(payload.mode, { reason: payload.reason || '' });
    tunnelClient.notifyTrustStateChanged();
    emitStateChanged();
    return getState();
  }

  /** @param {Record<string, any>} payload */
  function buildStandingGrantPayload(payload) {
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
    const pathPrefixes = resolveStandingPathPrefixes(authority(), payload, rawScope);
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

  /** @param {Record<string, any>} payload */
  async function grantStanding(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'grantStanding payload must be an object');
    }
    const { ttlDays, input } = buildStandingGrantPayload(payload);
    const { grant } = await deviceTrust.issueStandingGrant(input);

    if (activeSession) {
      try {
        await apiClient.createStandingGrantRemote(activeSession.serverOrigin, activeSession.accessToken, input.spaceId, {
          botId: grant.botId,
          deviceId: grant.deviceId,
          logicalRepoKey: grant.logicalRepoKey || null,
          allowedTier: grant.allowedTier,
          toolAllowlist: grant.toolAllowlist,
          pathPrefixes: grant.pathPrefixes,
          commandPrefixes: grant.commandPrefixes,
          ttlDays: Math.max(1, Math.round(ttlDays)),
          localAttestation: JSON.stringify(grant.localAttestation),
        });
      } catch (error) {
        log(`remote standing-grant sync skipped: ${errorMessageOf(error)}`);
      }
    }
    emitStateChanged();
    return { grant, state: getState() };
  }

  /** @param {{ grantId: string }} payload */
  async function revokeStanding(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'revokeStanding payload must be an object');
    }
    const grantId = normalizeNonEmptyId(payload.grantId, 'grantId', 256);
    deviceTrust.revokeStandingGrant(grantId);
    if (activeSession && activeSpaceId) {
      try {
        await apiClient.revokeStandingGrantRemote(activeSession.serverOrigin, activeSession.accessToken, activeSpaceId, grantId);
      } catch (error) {
        log(`remote standing-grant revoke skipped: ${errorMessageOf(error)}`);
      }
    }
    emitStateChanged();
    return getState();
  }

  /** @param {{ kind: 'cloud-handoff', id: string, method: string, spaceId: string }} task */
  function trackHandoffTask(task) {
    activeHandoffTasks.set(task.id, { ...task, startedAtMs: now() });
    emitStateChanged();
    return () => {
      activeHandoffTasks.delete(task.id);
      emitStateChanged();
    };
  }

  /** @param {(state: any) => void} listener */
  function onStateChanged(listener) {
    if (typeof listener !== 'function') return () => {};
    stateListeners.add(listener);
    return () => {
      stateListeners.delete(listener);
    };
  }

  const phase2Ops = createPhase2CloudOps({
    apiClient,
    oauthPkce,
    getServerOrigin: () => serverConfig.serverOrigin,
    getServerInfo: () => serverInfo,
    setServerInfo: (info) => { serverInfo = info; },
    resolveAuthTargetOrigin,
    completeSignIn,
    getActiveSession: () => activeSession,
    getActiveSpaceId: () => activeSpaceId,
    getDefaultDshHome: () => (typeof options.dshHome === 'string' && options.dshHome.trim()
      ? options.dshHome.trim()
      : tryGetDesktopDshHome()),
    clientVersion,
    now,
  });

  function getDesktopCloudStatus() {
    const snapshot = getState();
    return {
      ok: true,
      signedIn: snapshot.signedIn,
      serverOrigin: snapshot.serverOrigin || null,
      activeSpaceId: snapshot.activeSpaceId || null,
      deviceId: snapshot.deviceState?.deviceId || null,
    };
  }

  return {
    start,
    stop,
    getState,
    listAuthProviders: phase2Ops.listAuthProviders,
    signInExternalOAuth: phase2Ops.signInExternalOAuth,
    getBillingSummary: phase2Ops.getBillingSummary,
    exportSessionToCloud: phase2Ops.exportSessionToCloud,
    importSessionFromCloud: phase2Ops.importSessionFromCloud,
    getDesktopCloudStatus,
    handleDesktopCredentialRequest: (/** @type {any} */ request) => credentialBroker.handleDesktopControlRequest(
      request,
      { spaceId: activeSpaceId },
    ),
    setServer,
    signInOAuth,
    cancelSignIn,
    signInPassword,
    signOut,
    confirmForeignDevice,
    listDevices,
    revokeDevice,
    setTrustMode,
    grantStanding,
    revokeStanding,
    listSyncedCredentials: (/** @type {{ spaceId?: string }} */ opts = {}) => credentialBroker.listSyncedCredentials(opts),
    setCredentialSync: (/** @type {any} */ payload) => credentialBroker.setCredentialSync(payload),
    setModelRouting: (/** @type {{ spaceId?: string, policy: Record<string, any> }} */ payload) => {
      const updated = credentialBroker.setModelRouting(payload);
      emitStateChanged();
      return updated;
    },
    handoffToLocal: (/** @type {Record<string, any>} */ payload) => performHandoffToLocal({
      session: activeSession ? { serverOrigin: activeSession.serverOrigin, accessToken: activeSession.accessToken } : null,
      authority: authority(),
      apiClient,
      trackTask: trackHandoffTask,
    }, payload),
    handoffToCloud: (/** @type {Record<string, any>} */ payload) => performHandoffToCloud({
      session: activeSession ? { serverOrigin: activeSession.serverOrigin, accessToken: activeSession.accessToken } : null,
      authority: authority(),
      apiClient,
      trackTask: trackHandoffTask,
    }, payload),
    onStateChanged,
    activeShellWork,
    deepLinkCoordinator,
    credentialBroker,
    cloudProxy,
    tunnelClient,
    deviceStore,
    deviceTrust,
    sessionStore,
  };
}

module.exports = {
  DEFAULT_OFFICIAL_SERVER_ORIGIN,
  createCloudRuntime,
};
