'use strict';

const os = require('node:os');
const path = require('node:path');
const { loadWorkspaceAuthority } = require('../workspace-authority');
const { createCloudApiClient } = require('./cloud-api');
const { createLinkedServersOps } = require('./cloud-linked-servers');
const { performHandoffToCloud, performHandoffToLocal, runNativeTrustDialog } = require('./cloud-handoff');
const { createCloudProxyServer } = require('./cloud-proxy');
const { createPhase2CloudOps } = require('./cloud-phase2-ops');
const {
  TUNNEL_CAPABILITIES, resolveConfiguredOfficialOrigin, resolveUserAvatarUrl, loadServerPreference,
  saveServerPreference, formatCloudRuntimeState, normalizeSpaceSummary, mergeUpdatedSpace, resolveSignInProfile,
  resolveTokenExpiresAtMs, pickInitialSpaceId, computeNextUserProfile, captureExpectedSession,
  matchesExpectedSession, computeNextSpacesSync, buildStandingGrantPayload, createAuthAttemptController,
  resolveServerTargetOrigin, probeServerInfoForAuth, resolveTargetOriginAndPersist, formatDesktopCloudStatus,
} = require('./cloud-runtime-helpers');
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
  const officialOrigin = resolveConfiguredOfficialOrigin(options.officialServerOrigin);
  const clientVersion = typeof options.clientVersion === 'string' && options.clientVersion.trim()
    ? options.clientVersion.trim()
    : '0.0.0';
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const log = typeof options.log === 'function' ? options.log : () => {};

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
  let profileSyncSeq = 0;
  serverConfig = loadServerPreference(userDataDir, officialOrigin);

  const oauthPkce = createOAuthPkceManager({ now, openExternal: options.openExternal, fetchImpl });
  const authAttempts = createAuthAttemptController({
    oauthPkce,
    emitStateChanged: () => emitStateChanged(),
  });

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
    const { signInPending, pendingAuthorizeUrl } = authAttempts.getPendingState();
    return formatCloudRuntimeState({
      activeSession,
      signInPending,
      pendingAuthorizeUrl,
      officialOrigin,
      serverConfig,
      serverInfo,
      spaces,
      activeSpaceId,
      deviceState: getCurrentDeviceState(),
      trust: deviceTrust.load(),
      tunnelConnected: Boolean(tunnelClient.getState().connected),
      activeTunnelTasks: activeShellWork(),
      proxyBaseUrl: cloudProxy.getBaseUrl(),
    });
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
   * @param {Record<string, any> | null | undefined} me
   * @param {{ serverOrigin: string, userId?: string | null, accessToken?: string } | null} [expectedSession]
   * @param {number | null} [expectedProfileSeq]
   */
  function syncActiveUserProfile(me, expectedSession = null, expectedProfileSeq = null) {
    if (expectedProfileSeq !== null && expectedProfileSeq !== profileSyncSeq) return false;
    if (!matchesExpectedSession(activeSession, expectedSession) || !activeSession) return false;
    const synced = computeNextSpacesSync(spaces, activeSpaceId, me);
    spaces = synced.spaces;
    activeSpaceId = synced.activeSpaceId;
    const profile = computeNextUserProfile(activeSession, me?.user, activeSpaceId);
    if (profile.changed) {
      activeSession = sessionStore.save(profile.nextSession);
    }
    return profile.changed || synced.changed;
  }

  /** @param {string} serverOrigin @param {Record<string, any>} authPayload @param {string | null} [preferredSpaceId] @param {number | null} [expectedGen] */
  async function completeSignIn(serverOrigin, authPayload, preferredSpaceId = null, expectedGen = null) {
    const cleanOrigin = normalizeServerOrigin(serverOrigin);
    const accessToken = normalizeNonEmptyId(authPayload.accessToken, 'accessToken', 16_384);
    const { user, resolvedSpaces, defaultSpace } = await resolveSignInProfile(apiClient, cleanOrigin, accessToken, authPayload);
    if (expectedGen !== null) {
      authAttempts.assertCurrent(expectedGen);
    }
    const userId = normalizeNonEmptyId(user?.id, 'user.id', 256);
    const chosenSpaceId = pickInitialSpaceId(preferredSpaceId, defaultSpace, resolvedSpaces);
    if (expectedGen !== null) {
      authAttempts.commitIfCurrent(expectedGen);
    }

    activeSession = sessionStore.save({
      serverOrigin: cleanOrigin,
      userId,
      email: typeof user?.email === 'string' ? user.email : null,
      displayName: typeof user?.displayName === 'string' ? user.displayName : null,
      avatarUrl: resolveUserAvatarUrl(cleanOrigin, user?.avatarUrl) || '',
      accessToken,
      refreshToken: typeof authPayload.refreshToken === 'string' ? authPayload.refreshToken : null,
      expiresAtMs: resolveTokenExpiresAtMs(authPayload, now),
      activeSpaceId: chosenSpaceId,
    });
    spaces = resolvedSpaces.map(normalizeSpaceSummary);
    activeSpaceId = chosenSpaceId;
    profileSyncSeq += 1;
    linkedServersOps.reconcileAccountCache({ serverOrigin: cleanOrigin, userId });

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
      const startupCaptured = captureExpectedSession(activeSession);
      const startupProfileSeq = ++profileSyncSeq;
      try {
        const me = await apiClient.fetchCurrentUser(activeSession.serverOrigin, activeSession.accessToken);
        syncActiveUserProfile(me, startupCaptured, startupProfileSeq);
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
    await authAttempts.invalidate();
    await tunnelClient.stop({ keepDispatcher: false });
    await cloudProxy.stop();
    emitStateChanged();
  }

  /** @param {{ mode: 'official' | 'self-hosted', serverOrigin?: string, verify?: boolean }} payload */
  async function setServer(payload) {
    const { mode, targetOrigin, verify } = resolveServerTargetOrigin(payload, officialOrigin);
    if (await authAttempts.invalidate()) {
      emitStateChanged();
    }
    let probedInfo = null;
    try {
      probedInfo = await apiClient.getServerInfo(targetOrigin);
    } catch (error) {
      if (verify) throw error;
      probedInfo = null;
    }
    serverConfig = saveServerPreference(userDataDir, mode, targetOrigin);
    serverInfo = probedInfo;
    profileSyncSeq += 1;
    emitStateChanged();
    return getState();
  }

  /** @param {string | undefined} requestedOrigin */
  function resolveAuthTargetOrigin(requestedOrigin) {
    const resolved = resolveTargetOriginAndPersist(requestedOrigin, serverConfig, userDataDir, officialOrigin);
    serverConfig = resolved.nextServerConfig;
    return resolved.targetOrigin;
  }

  /**
   * @param {{
   *   requestedOrigin?: string,
   *   spaceId?: string | null,
   *   requireOAuthEnabled?: boolean,
   *   buildAuthOptions: (ctx: { targetOrigin: string, serverInfo: Record<string, any> | null }) => {
   *     serverOrigin: string,
   *     authorizationEndpoint?: string,
   *     tokenEndpoint?: string,
   *     spaceId?: string,
   *     scope?: string,
   *   },
   * }} params
   */
  async function runBrowserSignIn({ requestedOrigin, spaceId = null, requireOAuthEnabled = false, buildAuthOptions }) {
    const targetOrigin = resolveAuthTargetOrigin(requestedOrigin);
    const gen = await authAttempts.begin('browser');
    try {
      const probedInfo = await probeServerInfoForAuth(apiClient, targetOrigin, () => authAttempts.assertCurrent(gen));
      authAttempts.assertCurrent(gen);
      serverInfo = probedInfo;
      if (requireOAuthEnabled && serverInfo && serverInfo.oauth && serverInfo.oauth.enabled === false) {
        throw createCloudError('OAUTH_UNAVAILABLE', '当前服务器未开启浏览器授权登录，请使用账号密码登录');
      }
      authAttempts.enterBrowserWait(gen);
      const authOutcome = await oauthPkce.authenticateWithBrowser({
        ...buildAuthOptions({ targetOrigin, serverInfo }),
        onFlowReady: (/** @type {import('./oauth-pkce').OAuthPkceFlowHandle} */ flow) => authAttempts.onFlowReady(gen, flow),
      });
      authAttempts.assertCurrent(gen);
      return await completeSignIn(targetOrigin, authOutcome.tokens, spaceId, gen);
    } finally {
      authAttempts.clearIfCurrent(gen);
    }
  }

  /** @param {{ serverOrigin?: string, spaceId?: string }} [opts] */
  async function signInOAuth(opts = {}) {
    const spaceId = typeof opts?.spaceId === 'string' && opts.spaceId.trim() ? opts.spaceId.trim() : null;
    return await runBrowserSignIn({
      requestedOrigin: opts?.serverOrigin,
      spaceId,
      requireOAuthEnabled: true,
      buildAuthOptions: ({ targetOrigin, serverInfo: info }) => ({
        serverOrigin: targetOrigin,
        authorizationEndpoint: info?.oauth?.authorizationEndpoint,
        tokenEndpoint: info?.oauth?.tokenEndpoint,
        spaceId: typeof opts?.spaceId === 'string' ? opts.spaceId : undefined,
      }),
    });
  }

  async function cancelSignIn() {
    await authAttempts.invalidate();
    emitStateChanged();
    return getState();
  }

  /** @param {{ email: string, password: string, displayName?: string, register?: boolean, serverOrigin?: string }} payload */
  async function signInPassword(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'signInPassword payload must be an object');
    }
    const targetOrigin = resolveAuthTargetOrigin(payload.serverOrigin);
    const gen = await authAttempts.begin('password');
    try {
      const tokens = await apiClient.signInWithPassword(targetOrigin, {
        email: payload.email,
        password: payload.password,
        displayName: payload.displayName,
        register: Boolean(payload.register),
      });
      authAttempts.assertCurrent(gen);
      return await completeSignIn(targetOrigin, tokens, null, gen);
    } finally {
      authAttempts.clearIfCurrent(gen);
    }
  }

  async function signOut() {
    await authAttempts.invalidate();
    const previousSession = activeSession;
    credentialBroker.clearCache();
    linkedServersOps.clearCache();
    sessionStore.clear();
    deviceStore.markAllSignedOut();
    activeSession = null;
    spaces = [];
    activeSpaceId = null;
    profileSyncSeq += 1;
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
    const captured = captureExpectedSession(activeSession);
    if (captured) {
      const reqProfileSeq = ++profileSyncSeq;
      const [devOutcome, meOutcome] = await Promise.allSettled([
        apiClient.listDevices(captured.serverOrigin, captured.accessToken, targetSpaceId),
        apiClient.fetchCurrentUser(captured.serverOrigin, captured.accessToken),
      ]);
      if (meOutcome.status === 'fulfilled' && meOutcome.value && syncActiveUserProfile(meOutcome.value, captured, reqProfileSeq)) {
        emitStateChanged();
      }
      if (devOutcome.status === 'rejected') throw devOutcome.reason;
      if (matchesExpectedSession(activeSession, captured)) {
        const res = devOutcome.value;
        serverDevices = Array.isArray(res?.items) ? res.items : (Array.isArray(res) ? res : []);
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
  async function grantStanding(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'grantStanding payload must be an object');
    }
    const { ttlDays, input } = buildStandingGrantPayload(payload, activeSpaceId, authority());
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
    runBrowserSignIn,
    getServerOrigin: () => serverConfig.serverOrigin,
    getActiveSession: () => activeSession,
    getActiveSpaceId: () => activeSpaceId,
    updateSpaceSummary: (space, expectedSession) => {
      if (expectedSession && !matchesExpectedSession(activeSession, expectedSession)) return false;
      profileSyncSeq += 1;
      spaces = mergeUpdatedSpace(spaces, space);
      emitStateChanged();
      return true;
    },
    refreshActiveUserProfile: async (expectedSession) => {
      if (!expectedSession || !matchesExpectedSession(activeSession, expectedSession)) return false;
      const reqProfileSeq = ++profileSyncSeq;
      const me = await apiClient.fetchCurrentUser(expectedSession.serverOrigin, expectedSession.accessToken);
      if (me && syncActiveUserProfile(me, expectedSession, reqProfileSeq)) {
        emitStateChanged();
        return true;
      }
      return false;
    },
    getDefaultDshHome: () => (typeof options.dshHome === 'string' && options.dshHome.trim() ? options.dshHome.trim() : tryGetDesktopDshHome()),
    clientVersion,
    now,
  });

  const getDesktopCloudStatus = () => formatDesktopCloudStatus(getState());

  const linkedServersOps = createLinkedServersOps({
    userDataDir,
    officialOrigin,
    fetchImpl,
    getActiveSession: () => activeSession,
    setServer,
    signInOAuth,
    signInExternalOAuth: phase2Ops.signInExternalOAuth,
    now,
  });

  function buildHandoffContext() {
    return {
      session: activeSession ? { serverOrigin: activeSession.serverOrigin, accessToken: activeSession.accessToken } : null,
      authority: authority(),
      apiClient,
      trackTask: trackHandoffTask,
    };
  }

  return {
    start,
    stop,
    getState,
    listAuthProviders: phase2Ops.listAuthProviders,
    signInExternalOAuth: phase2Ops.signInExternalOAuth,
    getBillingSummary: phase2Ops.getBillingSummary,
    redeemSubscriptionCode: phase2Ops.redeemSubscriptionCode,
    setSpaceSandboxConfig: phase2Ops.setSpaceSandboxConfig,
    exportSessionToCloud: phase2Ops.exportSessionToCloud,
    importSessionFromCloud: phase2Ops.importSessionFromCloud,
    listLinkedServers: linkedServersOps.listLinkedServers,
    createLinkedServer: linkedServersOps.createLinkedServer,
    updateLinkedServer: linkedServersOps.updateLinkedServer,
    rotateLinkedServerSecret: linkedServersOps.rotateLinkedServerSecret,
    deleteLinkedServer: linkedServersOps.deleteLinkedServer,
    switchLinkedServer: linkedServersOps.switchLinkedServer,
    getDesktopCloudStatus,
    handleDesktopCredentialRequest: (/** @type {any} */ req) => credentialBroker.handleDesktopControlRequest(req, { spaceId: activeSpaceId }),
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
    handoffToLocal: (/** @type {Record<string, any>} */ payload) => performHandoffToLocal(buildHandoffContext(), payload),
    handoffToCloud: (/** @type {Record<string, any>} */ payload) => performHandoffToCloud(buildHandoffContext(), payload),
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
  createCloudRuntime,
};
