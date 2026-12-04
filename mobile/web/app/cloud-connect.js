// app/cloud-connect.js — Wisle-Cloud connection dock & Space switcher UI.
import {
  OFFICIAL_CLOUD_URL,
  clearCloudSession,
  loadCloudSession,
  loadCloudState,
  normalizeServerUrl,
  saveCloudSession,
  setActiveCloudSpace,
} from '../cloud/cloud-store.js';
import {
  CloudGatewayClient,
  fetchAuthProviders,
  fetchServerInfo,
  loginWithPassword,
  loginWithToken,
  logoutCloudSession,
  startExternalAuth,
} from '../cloud/cloud-client.js';
import {
  billingCacheKey,
  createLinkedServersUiState,
  formatCloudUiError,
  isSameCloudSession,
  loadBillingSummaryState,
  mergeRefreshedSpacesPreservingPatched,
  resetCloudSessionUiCache,
  resetCloudSpaceUiCache,
  resolveActiveCloudSpace,
  runCloudBundleExport,
  runCloudBundleImport,
  runSpaceSandboxConfigUpdate,
  runSubscriptionRedeem,
} from '../cloud/cloud-session-ops.js';
import { applyLinkedSwitchForm } from '../cloud/cloud-linked-servers.js';
import { mountLinkedServersSection } from '../cloud/cloud-linked-servers-panel.js';
import {
  buildCloudSummaryLabels,
  downloadExportedBundleJson,
  openSafeExternalBrowserUrl,
  renderBillingSummarySection,
  renderBundleMigrationSection,
  renderCloudCredentialInputs,
  renderCloudServerSelector,
  renderCloudSpaceSwitcherGroup,
  renderExternalAuthProvidersBlock,
  renderSignedInCloudCardBody,
} from '../cloud/cloud-panels.js';
import { buttonBusy, clearButtonBusy } from '../ui/button-busy.js?v=20261021-button-feedback';
import { setToast } from './chrome.js?v=20261117-app-split';
import { cloudDockEl } from './context.js?v=20261117-app-split';
import { descNode, ghostButton, groupNode, hairRow, primaryButton, sectionNode, valueNode } from './nodes.js?v=20261117-app-split';

/**
 * @typedef {import('../cloud/cloud-store.js').CloudSessionState} CloudSessionState
 * @typedef {import('../cloud/cloud-store.js').CloudSpaceSummary} CloudSpaceSummary
 * @typedef {import('../cloud/cloud-api.js').CloudAuthProvider} CloudAuthProvider
 * @typedef {import('../cloud/cloud-api.js').CloudBillingSummary} CloudBillingSummary
 * @typedef {{ busy?: boolean, onConnect?: (spaceId?: string) => Promise<void> | void, hasSession?: boolean }} CloudDockHandlers
 */

const form = {
  expanded: false,
  serverKind: 'official',
  serverUrl: '',
  authKind: 'token',
  usernameOrEmail: '',
  password: '',
  token: '',
  probing: false,
  submitting: false,
  refreshing: false,
  probeNote: '',
  error: '',
  initialized: false,
  /** @type {CloudAuthProvider[]} */
  providers: [],
  providersOrigin: '',
  providersLoading: false,
  providersError: '',
  externalAuthUrl: '',
  /** @type {CloudBillingSummary | null} */
  billing: null,
  billingKey: '',
  billingLoading: false,
  billingError: '',
  billingSeq: 0,
  redeemCode: '',
  redeemBusy: false,
  redeemMessage: '',
  redeemError: '',
  redeemSeq: 0,
  machineSizeBusy: false,
  machineSizeMessage: '',
  machineSizeError: '',
  machineSizeSeq: 0,
  spacesSyncSeq: 0,
  spacePatchSeqById: /** @type {Record<string, number>} */ ({}),
  patchedSpaceFieldsById: /** @type {Record<string, any>} */ ({}),
  bundleBusy: false,
  /** @type {Record<string, any> | null} */
  bundleExported: null,
  bundleImportText: '',
  bundleMessage: '',
  bundleError: '',
  switchLoginOpen: false,
  linkedServers: createLinkedServersUiState(),
};

/**
 * @param {unknown} error
 * @param {string} fallback
 * @returns {string}
 */
function errorMessage(error, fallback) {
  return formatCloudUiError(error, fallback);
}

function resetCloudUiSessionCache() {
  resetCloudSessionUiCache(form);
}

/** @param {string} [overrideSpaceId] */
function getLiveCloudState(overrideSpaceId) {
  const liveSession = loadCloudSession(localStorage);
  return {
    session: liveSession,
    spaceId: typeof overrideSpaceId === 'string' ? overrideSpaceId : (liveSession?.activeSpaceId || ''),
  };
}

function syncInitialFormFromStorage() {
  if (form.initialized) return;
  form.initialized = true;
  const saved = loadCloudState(localStorage);
  if (saved.serverMode === 'self-hosted') {
    form.serverKind = 'self-hosted';
    form.serverUrl = saved.serverOrigin;
    form.authKind = 'password';
    return;
  }
  const pageOrigin = typeof globalThis.location?.origin === 'string' ? globalThis.location.origin : '';
  const pagePath = typeof globalThis.location?.pathname === 'string' ? globalThis.location.pathname : '';
  const hostedOnCustomOrigin =
    !saved.accessToken &&
    saved.savedAt === 0 &&
    /^https?:\/\//i.test(pageOrigin) &&
    pageOrigin !== OFFICIAL_CLOUD_URL &&
    pagePath.startsWith('/mobile');
  if (hostedOnCustomOrigin) {
    form.serverKind = 'self-hosted';
    form.serverUrl = pageOrigin;
    form.authKind = 'password';
    return;
  }
  form.serverKind = 'official';
  form.serverUrl = '';
  form.authKind = 'token';
}

function effectiveServerUrl() {
  return form.serverKind === 'official' ? OFFICIAL_CLOUD_URL : form.serverUrl;
}

/**
 * @param {string} origin
 * @param {CloudDockHandlers} handlers
 * @param {boolean} [force]
 */
async function loadAuthProvidersForOrigin(origin, handlers, force = false) {
  if (!force && form.providersOrigin === origin && !form.providersError) return;
  if (form.providersLoading && form.providersOrigin === origin) return;
  form.providersOrigin = origin;
  form.providersLoading = true;
  form.providersError = '';
  if (force) renderCloudDock(handlers);
  try {
    const list = await fetchAuthProviders(origin);
    if (form.providersOrigin === origin) {
      form.providers = list;
    }
  } catch {
    if (form.providersOrigin === origin) {
      form.providers = [];
    }
  } finally {
    if (form.providersOrigin === origin) {
      form.providersLoading = false;
      renderCloudDock(handlers);
    }
  }
}

/**
 * Render the «Wisle 云端空间（24/7 在线）» card inside `#cloud-dock`.
 * Coexists alongside saved computers and QR pairing on the connect screen.
 * @param {CloudDockHandlers} [handlers]
 */
export function renderCloudDock(handlers = {}) {
  if (!cloudDockEl) return;
  syncInitialFormFromStorage();
  const busy = Boolean(handlers.busy) || form.submitting || form.refreshing;
  clearButtonBusy(cloudDockEl);
  cloudDockEl.replaceChildren();

  const session = loadCloudSession(localStorage);
  const card = document.createElement('div');
  card.className = 'cloud-card';

  const head = document.createElement('div');
  head.className = 'cloud-head';
  const titleWrap = document.createElement('span');
  titleWrap.className = 'cloud-head-title';
  titleWrap.textContent = 'Wisle 云端空间（24/7 在线）';
  const badge = document.createElement('span');
  badge.className = 'cloud-badge';
  badge.textContent = session ? '已登录' : '云端';
  head.append(titleWrap, badge);
  card.append(head);

  if (session && !form.switchLoginOpen) {
    renderSignedInCard(card, session, { busy, onConnect: handlers.onConnect });
  } else {
    renderSignedOutCard(card, { busy, onConnect: handlers.onConnect, hasSession: Boolean(session) });
  }

  cloudDockEl.append(card);
}

/**
 * @param {CloudSessionState} session
 * @param {string} selectedSpaceId
 * @param {CloudDockHandlers} handlers
 */
async function refreshCloudSpacesFromSession(session, selectedSpaceId, handlers) {
  form.refreshing = true;
  form.error = '';
  renderCloudDock({ busy: true, onConnect: handlers.onConnect });
  try {
    const syncSeq = (form.spacesSyncSeq || 0) + 1;
    form.spacesSyncSeq = syncSeq;
    const patchSnapshot = { ...(form.spacePatchSeqById || {}) };
    const me = await loginWithToken(session.serverOrigin, session.accessToken, {
      spaceId: selectedSpaceId,
    });
    if (!isSameCloudSession(loadCloudSession(localStorage), session) || form.spacesSyncSeq !== syncSeq) return;
    const mergedSpaces = mergeRefreshedSpacesPreservingPatched(me.spaces, patchSnapshot, form);
    saveCloudSession({
      serverOrigin: session.serverOrigin,
      serverMode: session.serverMode,
      serverDisplayName: session.serverDisplayName,
      serverId: session.serverId,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      user: me.user,
      spaces: mergedSpaces,
      activeSpaceId: me.activeSpace?.id || selectedSpaceId,
    }, localStorage);
    await loadBillingSummaryState({
      form,
      session,
      spaceId: me.activeSpace?.id || selectedSpaceId,
      force: true,
      getLiveState: () => getLiveCloudState(),
      onDone: () => renderCloudDock({ busy: false, onConnect: handlers.onConnect }),
    });
    setToast('云端空间已更新', { tone: 'success' });
  } catch (error) {
    form.error = errorMessage(error, '刷新云端空间失败');
  } finally {
    form.refreshing = false;
    renderCloudDock({ busy: false, onConnect: handlers.onConnect });
  }
}

/**
 * @param {HTMLElement} card
 * @param {CloudSessionState} session
 * @param {CloudDockHandlers} handlers
 */
function renderSignedInCard(card, session, { busy = false, onConnect }) {
  const spaces = session.spaces.length
    ? session.spaces
    : (session.activeSpaceId ? [{ id: session.activeSpaceId, name: session.activeSpaceId, role: '', kind: 'personal', ownerUserId: '', blockServerFallback: false, sandboxMachineSize: 's_1c2g' }] : []);
  const selectedSpaceId = session.activeSpaceId || spaces[0]?.id || '';

  void loadBillingSummaryState({
    form,
    session,
    spaceId: selectedSpaceId,
    getLiveState: () => getLiveCloudState(),
    onDone: () => renderCloudDock({ onConnect }),
  });

  renderSignedInCloudCardBody({
    card,
    session,
    spaces,
    selectedSpaceId,
    billing: form.billing,
    busy,
    submitting: form.submitting,
    refreshing: form.refreshing,
    error: form.error,
    applyButtonBusy: buttonBusy,
    onSpaceSelect: (nextSpaceId) => {
      setActiveCloudSpace(nextSpaceId, localStorage);
      resetCloudSpaceUiCache(form);
      renderCloudDock({ busy, onConnect });
    },
    onConnect: (spaceId) => {
      form.error = '';
      void onConnect?.(spaceId);
    },
    onRefresh: (spaceId) => {
      void refreshCloudSpacesFromSession(session, spaceId, { onConnect });
    },
    onLogout: () => {
      void logoutCloudSession(session.serverOrigin, session.accessToken, session.refreshToken).catch(() => {
        /* Best-effort remote logout; local credentials are cleared below regardless. */
      });
      clearCloudSession(localStorage, { keepServer: true });
      resetCloudUiSessionCache();
      form.switchLoginOpen = false;
      form.error = '';
      form.expanded = false;
      setToast('已退出 Wisle 云端账号', { tone: 'info' });
      renderCloudDock({ busy: false, onConnect });
    },
  });
}

/** @param {CloudDockHandlers} handlers */
async function probeConfiguredServer({ onConnect }) {
  form.probing = true;
  form.error = '';
  form.probeNote = '';
  form.providersError = '';
  renderCloudDock({ busy: true, onConnect });
  try {
    const origin = normalizeServerUrl(effectiveServerUrl());
    const [info, providers] = await Promise.all([
      fetchServerInfo(origin),
      fetchAuthProviders(origin).catch(() => []),
    ]);
    form.providers = providers;
    form.providersOrigin = origin;
    const methods = Array.isArray(info?.authMethods) ? info.authMethods.join(', ') : '';
    form.probeNote = `${info?.displayName || origin} (${info?.serverMode || 'self-hosted'})${methods ? ` · 支持 ${methods}` : ''}`;
    if (Array.isArray(info?.authMethods) && !info.authMethods.includes('password')) {
      form.authKind = 'token';
    }
  } catch (error) {
    form.error = errorMessage(error, '无法连接该 Wisle 服务器');
  } finally {
    form.probing = false;
    renderCloudDock({ busy: false, onConnect });
  }
}

/**
 * @param {CloudAuthProvider} provider
 * @param {CloudDockHandlers} handlers
 */
async function handleExternalAuthClick(provider, handlers) {
  form.providersError = '';
  form.externalAuthUrl = '';
  try {
    const origin = normalizeServerUrl(effectiveServerUrl());
    const started = await startExternalAuth(origin, provider.id, { clientId: 'wisle-mobile-web' });
    const launch = openSafeExternalBrowserUrl(started.authorizeUrl);
    form.externalAuthUrl = launch.url;
    form.authKind = 'token';
    setToast(launch.opened ? `已在浏览器打开 ${provider.name} 登录` : `请点开 ${provider.name} 授权链接完成登录`, {
      tone: 'info',
    });
  } catch (error) {
    form.providersError = errorMessage(error, `启动 ${provider.name} 登录失败`);
  } finally {
    renderCloudDock(handlers);
  }
}

/**
 * @param {string} origin
 * @returns {Promise<{ accessToken: string, refreshToken: string, expiresAtMs: number | null, user: any, spaces: CloudSpaceSummary[], activeSpaceId: string }>}
 */
async function resolveInitialCredentials(origin) {
  if (form.authKind !== 'password') {
    return {
      accessToken: form.token.trim(),
      refreshToken: '',
      expiresAtMs: null,
      user: null,
      spaces: [],
      activeSpaceId: '',
    };
  }
  const res = await loginWithPassword(origin, {
    usernameOrEmail: form.usernameOrEmail,
    password: form.password,
  });
  return {
    accessToken: res.accessToken,
    refreshToken: res.refreshToken || '',
    expiresAtMs: Number.isFinite(res.expiresInSec) ? Date.now() + res.expiresInSec * 1000 : null,
    user: res.user,
    spaces: res.defaultSpace ? [res.defaultSpace] : [],
    activeSpaceId: res.defaultSpace?.id || '',
  };
}

/**
 * @param {string} origin
 * @param {Record<string, any> | null} info
 */
async function authenticateWithServer(origin, info) {
  const authMethods = Array.isArray(info?.authMethods) ? info.authMethods : [];
  if (form.authKind === 'password' && authMethods.length > 0 && !authMethods.includes('password')) {
    form.authKind = 'token';
    throw new Error('该服务器未开启账密登录（官方云请改用 Wisle Token 登录）');
  }
  const initial = await resolveInitialCredentials(origin);
  const me = await loginWithToken(origin, initial.accessToken, { spaceId: initial.activeSpaceId });
  const resolvedSpaces = me.spaces.length ? me.spaces : initial.spaces;
  const resolvedActiveSpace = me.activeSpace?.id || initial.activeSpaceId || resolvedSpaces[0]?.id || '';
  return {
    serverOrigin: origin,
    serverMode: info?.serverMode === 'official' ? 'official' : 'self-hosted',
    serverDisplayName: info?.displayName || (origin === OFFICIAL_CLOUD_URL ? 'Wisle Cloud' : origin),
    serverId: info?.serverId || '',
    accessToken: initial.accessToken,
    refreshToken: initial.refreshToken,
    expiresAtMs: initial.expiresAtMs,
    user: me.user || initial.user,
    spaces: resolvedSpaces,
    activeSpaceId: resolvedActiveSpace,
  };
}

/** @param {CloudDockHandlers['onConnect']} onConnect */
async function handleCloudLoginSubmit(onConnect) {
  if (form.submitting) return;
  form.submitting = true;
  form.error = '';
  renderCloudDock({ busy: true, onConnect });
  try {
    const origin = normalizeServerUrl(effectiveServerUrl());
    const info = await fetchServerInfo(origin);
    const sessionPatch = await authenticateWithServer(origin, info);
    saveCloudSession(sessionPatch, localStorage);
    resetCloudUiSessionCache();
    form.password = '';
    form.token = '';
    form.expanded = false;
    form.switchLoginOpen = false;
    form.submitting = false;
    renderCloudDock({ busy: false, onConnect });
    await onConnect?.(sessionPatch.activeSpaceId);
  } catch (error) {
    form.submitting = false;
    form.error = errorMessage(error, '云端登录失败');
    renderCloudDock({ busy: false, onConnect });
  }
}

/**
 * @param {HTMLElement} card
 * @param {CloudDockHandlers} handlers
 */
function renderSignedOutCard(card, { busy = false, onConnect, hasSession = false }) {
  const lead = document.createElement('div');
  lead.className = 'cloud-meta';
  lead.textContent = '支持官方云或自建 Wisle-Cloud，不经过本机电脑也能随时对话与审批。';
  card.append(lead);
  if (hasSession && form.switchLoginOpen) {
    card.append(ghostButton('返回当前节点', () => { form.switchLoginOpen = false; renderCloudDock({ busy, onConnect }); }));
  }

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'ghost-btn';
  toggle.disabled = busy;
  toggle.textContent = form.expanded ? '收起云端登录' : '登录 Wisle 云端空间';
  toggle.setAttribute('aria-expanded', form.expanded ? 'true' : 'false');
  toggle.addEventListener('click', () => {
    form.expanded = !form.expanded;
    form.error = '';
    renderCloudDock({ busy, onConnect });
  });
  card.append(toggle);

  if (!form.expanded) return;

  try {
    const candidate = normalizeServerUrl(effectiveServerUrl());
    void loadAuthProvidersForOrigin(candidate, { busy, onConnect });
  } catch {
    /* Wait until user types a valid self-hosted URL. */
  }

  const formWrap = document.createElement('form');
  formWrap.className = 'cloud-form';
  renderCloudServerSelector({
    formWrap,
    serverKind: form.serverKind,
    serverUrl: form.serverUrl,
    officialUrl: OFFICIAL_CLOUD_URL,
    busy,
    probing: form.probing,
    probeNote: form.probeNote,
    onServerKindChange: (kind) => {
      form.serverKind = kind;
      if (kind === 'official') form.authKind = 'token';
      form.probeNote = '';
      form.error = '';
      form.providersError = '';
      form.externalAuthUrl = '';
      form.providersOrigin = '';
      renderCloudDock({ busy, onConnect });
    },
    onServerUrlInput: (val) => { form.serverUrl = val; },
    onProbe: () => { void probeConfiguredServer({ onConnect }); },
  });
  renderCloudCredentialInputs({
    formWrap,
    authKind: form.authKind,
    usernameOrEmail: form.usernameOrEmail,
    password: form.password,
    token: form.token,
    busy,
    onAuthKindChange: (kind) => {
      form.authKind = kind;
      form.error = '';
      renderCloudDock({ busy, onConnect });
    },
    onUsernameInput: (val) => { form.usernameOrEmail = val; },
    onPasswordInput: (val) => { form.password = val; },
    onTokenInput: (val) => { form.token = val; },
  });

  formWrap.append(renderExternalAuthProvidersBlock({
    providers: form.providers,
    loading: form.providersLoading,
    error: form.providersError,
    pendingUrl: form.externalAuthUrl,
    busy,
    onStartProvider: (provider) => { void handleExternalAuthClick(provider, { onConnect }); },
  }));

  if (form.error) {
    const errEl = document.createElement('p');
    errEl.className = 'cloud-error';
    errEl.textContent = form.error;
    formWrap.append(errEl);
  }

  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'primary-btn';
  submitBtn.disabled = busy;
  submitBtn.textContent = '登录并进入云端空间';
  buttonBusy(submitBtn, form.submitting, { label: '登录中…' });

  formWrap.addEventListener('submit', (event) => {
    event.preventDefault();
    void handleCloudLoginSubmit(onConnect);
  });

  formWrap.append(submitBtn);
  card.append(formWrap);
}

/**
 * Render Wisle Cloud space switcher, billing quota, and Bundle migration inside Settings -> 连接详情.
 * @param {{
 *   options: HTMLElement,
 *   state: Record<string, any>,
 *   onSwitchSpace?: (spaceId: string) => Promise<void> | void,
 *   onDisconnect?: () => void,
 *   onLogoutAccount?: () => void,
 *   onRefresh?: () => void,
 *   onSessionImported?: (result: Record<string, any>) => Promise<void> | void,
 * }} params
 */
export function renderCloudDetailsSection({
  options,
  state,
  onSwitchSpace,
  onDisconnect,
  onLogoutAccount,
  onRefresh,
  onSessionImported,
}) {
  const cloud = state.cloud;
  if (!cloud) return;
  const session = loadCloudSession(localStorage);
  const { userLabel, serverLabel, spaceLabel, statusLabel, spaces } = buildCloudSummaryLabels(cloud, session);
  const settingsUi = { sectionNode, groupNode, hairRow, valueNode, descNode, ghostButton, primaryButton };

  options.append(sectionNode(
    'Wisle 账号与云空间',
    null,
    groupNode(
      hairRow('Wisle 账号', '', valueNode(userLabel)),
      hairRow('服务器', '', valueNode(serverLabel)),
      hairRow('当前空间', '', valueNode(spaceLabel)),
      hairRow('权限 / 状态', '', valueNode(statusLabel)),
    ),
  ));

  const switcherGroup = renderCloudSpaceSwitcherGroup({ spaces, activeSpaceId: cloud.spaceId, onSwitchSpace });
  if (switcherGroup) {
    options.append(sectionNode('切换云端空间', '切换后立即同步目标空间的会话与审批队列。', switcherGroup));
  }

  if (session) {
    const activeSpace = resolveActiveCloudSpace(spaces, cloud);
    const currentSpaceId = String(cloud.spaceId || '');
    const getLiveState = () => getLiveCloudState(String(state.cloud?.spaceId || ''));
    if (form.billingKey && form.billingKey !== billingCacheKey(session, currentSpaceId)) resetCloudSpaceUiCache(form);
    void loadBillingSummaryState({ form, session, spaceId: currentSpaceId, getLiveState, onDone: () => onRefresh?.() });
    renderBillingSummarySection({
      options,
      ui: settingsUi,
      billing: form.billing,
      loading: form.billingLoading,
      error: form.billingError,
      busy: form.bundleBusy,
      activeSpace,
      currentUserId: String(session.user?.id || ''),
      redeemCode: form.redeemCode,
      redeemBusy: form.redeemBusy,
      redeemMessage: form.redeemMessage,
      redeemError: form.redeemError,
      onRedeemCodeInput: (next) => {
        form.redeemCode = next;
        form.redeemError = '';
        form.redeemMessage = '';
      },
      onRedeemSubmit: () => {
        void runSubscriptionRedeem({ form, session, cloud, spaceId: currentSpaceId, activeSpace, getLiveState, onRefresh, onToast: setToast });
      },
      machineSizeBusy: form.machineSizeBusy,
      machineSizeMessage: form.machineSizeMessage,
      machineSizeError: form.machineSizeError,
      onMachineSizeChange: (machineSize) => {
        void runSpaceSandboxConfigUpdate({ form, session, cloud, spaceId: currentSpaceId, machineSize, getLiveState, onRefresh, onToast: setToast });
      },
      onRefresh: () => {
        void loadBillingSummaryState({ form, session, spaceId: currentSpaceId, force: true, getLiveState, onDone: () => onRefresh?.() });
      },
    });
    renderBundleMigrationSection({
      options,
      ui: settingsUi,
      sessionId: String(state.sessionId || ''),
      spaceId: String(cloud.spaceId || ''),
      busy: form.bundleBusy,
      exportedBundle: form.bundleExported,
      importText: form.bundleImportText,
      message: form.bundleMessage,
      error: form.bundleError,
      onExport: () => {
        void runCloudBundleExport({
          form,
          session,
          spaceId: String(cloud.spaceId || ''),
          sessionId: String(state.sessionId || ''),
          onRefresh,
          onDownload: downloadExportedBundleJson,
          onToast: setToast,
        });
      },
      onDownloadBundle: () => downloadExportedBundleJson(form.bundleExported, String(state.sessionId || '')),
      onImportTextChange: (next) => {
        form.bundleImportText = next;
        form.bundleError = '';
      },
      onImportSubmit: () => {
        void runCloudBundleImport({
          form,
          session,
          spaceId: String(cloud.spaceId || ''),
          onRefresh,
          onSessionImported,
          onToast: setToast,
        });
      },
    });
    mountLinkedServersSection({
      options, ui: settingsUi, session, state: form.linkedServers, getLiveState, onRefresh, onToast: setToast,
      onPrepareSwitch: (prep) => { applyLinkedSwitchForm(form, prep); onDisconnect?.(); },
    });
  }

  const disconnectBtn = ghostButton('断开云端连接（保留登录）', () => onDisconnect?.());
  const logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'danger-btn';
  logoutBtn.textContent = '退出 Wisle 账号';
  logoutBtn.addEventListener('click', () => {
    resetCloudUiSessionCache();
    onLogoutAccount?.();
  });

  options.append(sectionNode(null, '退出 Wisle 账号会清除本机保存的 JWT；云端空间会话不受影响。', disconnectBtn));
  options.append(sectionNode(null, null, logoutBtn));
  options.append(descNode('云端空间 24/7 在线，不依赖桌面端常驻。', 'row-desc settings-note'));
}

/**
 * @param {CloudGatewayClient} client
 * @param {CloudSessionState} session
 * @param {Record<string, any> | null} ack
 * @param {string} targetSpaceId
 * @param {string} defaultName
 */
function buildCloudPairedRecord(client, session, ack, targetSpaceId, defaultName) {
  const resolvedSpaceId = ack?.spaceId || targetSpaceId;
  if (resolvedSpaceId) setActiveCloudSpace(resolvedSpaceId, localStorage);
  const matched = session.spaces.find((s) => s.id === resolvedSpaceId) || session.spaces[0] || null;
  const resolvedName = matched?.name || defaultName;
  return {
    client,
    serverId: `cloud:${session.serverId || session.serverOrigin}:${resolvedSpaceId || 'default'}`,
    spaceId: resolvedSpaceId,
    spaceName: resolvedName,
    computerName: resolvedName,
    serverOrigin: session.serverOrigin,
    serverDisplayName: session.serverDisplayName || session.serverOrigin,
    user: session.user,
    spaces: session.spaces,
    role: ack?.role || matched?.role || 'member',
    runtimeState: ack?.runtimeState || 'running',
    boundDeviceId: ack?.boundDeviceId || '',
    transportMode: 'cloud',
    getTransportMode: () => 'cloud',
    refreshComputerName: () => resolvedName,
    getAuthError: () => client.getAuthError(),
  };
}

/**
 * Establish a `CloudGatewayClient` session from stored Wisle-Cloud credentials.
 * @param {{
 *   spaceId?: string,
 *   signal?: AbortSignal,
 *   onSpaceSync?: (ack: Record<string, any>, client: CloudGatewayClient) => void,
 * }} [options]
 */
export async function openCloudPairedConnection({ spaceId = '', signal, onSpaceSync } = {}) {
  const session = loadCloudSession(localStorage);
  if (!session) throw new Error('请先登录 Wisle 云端账号');
  const targetSpaceId = spaceId || session.activeSpaceId || session.spaces[0]?.id || '';
  const spaceObj = session.spaces.find((s) => s.id === targetSpaceId) || session.spaces[0] || null;
  const spaceName = spaceObj?.name || session.serverDisplayName || 'Wisle 云端空间';
  const client = new CloudGatewayClient({
    serverUrl: session.serverOrigin,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    spaceId: targetSpaceId,
    spaceName,
    serverDisplayName: session.serverDisplayName,
    onTokenRefreshed: (tokens) => {
      saveCloudSession({
        accessToken: tokens.accessToken,
        ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
      }, localStorage);
    },
    onSpaceChanged: (ack) => onSpaceSync?.(ack, client),
  });
  const closeOnAbort = () => {
    void client.close().catch(() => {
      /* Abort signal already rejects or tears down the attempt; ignore duplicate close errors. */
    });
  };
  signal?.addEventListener('abort', closeOnAbort, { once: true });
  let ack = null;
  try {
    ack = await client.connect();
  } finally {
    signal?.removeEventListener('abort', closeOnAbort);
  }
  if (signal?.aborted) {
    await client.close();
    return null;
  }
  return buildCloudPairedRecord(client, session, ack, targetSpaceId, spaceName);
}
