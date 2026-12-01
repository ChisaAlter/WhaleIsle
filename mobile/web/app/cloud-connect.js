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
  fetchServerInfo,
  loginWithPassword,
  loginWithToken,
  logoutCloudSession,
} from '../cloud/cloud-client.js';
import { buttonBusy, clearButtonBusy } from '../ui/button-busy.js?v=20261021-button-feedback';
import { setToast } from './chrome.js?v=20261117-app-split';
import { cloudDockEl } from './context.js?v=20261117-app-split';
import { descNode, ghostButton, groupNode, hairRow, primaryButton, sectionNode, valueNode } from './nodes.js?v=20261117-app-split';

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
};

function syncInitialFormFromStorage() {
  if (form.initialized) return;
  form.initialized = true;
  const saved = loadCloudState(localStorage);
  form.serverKind = saved.serverMode === 'self-hosted' ? 'self-hosted' : 'official';
  form.serverUrl = saved.serverMode === 'self-hosted' ? saved.serverOrigin : '';
  form.authKind = saved.serverMode === 'self-hosted' ? 'password' : 'token';
}

function effectiveServerUrl() {
  return form.serverKind === 'official' ? OFFICIAL_CLOUD_URL : form.serverUrl;
}

/**
 * Render the «Wisle 云端空间（24/7 在线）» card inside `#cloud-dock`.
 * Coexists alongside saved computers and QR pairing on the connect screen.
 * @param {{ busy?: boolean, onConnect?: (spaceId?: string) => Promise<void> | void }} [handlers]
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

  if (session) {
    renderSignedInCard(card, session, { busy, onConnect: handlers.onConnect });
  } else {
    renderSignedOutCard(card, { busy, onConnect: handlers.onConnect });
  }

  cloudDockEl.append(card);
}

function renderSignedInCard(card, session, { busy, onConnect }) {
  const userLabel = session.user?.displayName || session.user?.username || 'Wisle 用户';
  const serverLabel = session.serverDisplayName || session.serverOrigin;
  const meta = document.createElement('div');
  meta.className = 'cloud-meta';
  meta.textContent = `${userLabel} · ${serverLabel}`;
  card.append(meta);

  const spaces = session.spaces.length
    ? session.spaces
    : (session.activeSpaceId ? [{ id: session.activeSpaceId, name: session.activeSpaceId, role: '' }] : []);
  let selectedSpaceId = session.activeSpaceId || spaces[0]?.id || '';

  if (spaces.length > 0) {
    const select = document.createElement('select');
    select.className = 'cloud-select';
    select.disabled = busy;
    select.setAttribute('aria-label', '选择 Wisle 云端空间');
    for (const space of spaces) {
      const opt = document.createElement('option');
      opt.value = space.id;
      opt.textContent = space.role ? `${space.name} (${space.role})` : space.name;
      if (space.id === selectedSpaceId) opt.selected = true;
      select.append(opt);
    }
    select.addEventListener('change', () => {
      selectedSpaceId = select.value;
      setActiveCloudSpace(selectedSpaceId, localStorage);
      renderCloudDock({ busy, onConnect });
    });
    card.append(select);
  }

  if (form.error) {
    const errEl = document.createElement('p');
    errEl.className = 'cloud-error';
    errEl.textContent = form.error;
    card.append(errEl);
  }

  const actions = document.createElement('div');
  actions.className = 'cloud-actions';

  const connectBtn = document.createElement('button');
  connectBtn.type = 'button';
  connectBtn.className = 'primary-btn cloud-connect-btn';
  connectBtn.disabled = busy;
  connectBtn.textContent = '直连云端空间';
  buttonBusy(connectBtn, form.submitting, { label: '连接中…' });
  connectBtn.addEventListener('click', () => {
    form.error = '';
    void onConnect?.(selectedSpaceId);
  });

  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'ghost-btn';
  refreshBtn.disabled = busy;
  refreshBtn.textContent = '刷新空间';
  buttonBusy(refreshBtn, form.refreshing, { label: '刷新中…' });
  refreshBtn.addEventListener('click', async () => {
    form.refreshing = true;
    form.error = '';
    renderCloudDock({ busy: true, onConnect });
    try {
      const me = await loginWithToken(session.serverOrigin, session.accessToken, {
        spaceId: selectedSpaceId,
      });
      saveCloudSession({
        serverOrigin: session.serverOrigin,
        serverMode: session.serverMode,
        serverDisplayName: session.serverDisplayName,
        serverId: session.serverId,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        user: me.user,
        spaces: me.spaces,
        activeSpaceId: me.activeSpace?.id || selectedSpaceId,
      }, localStorage);
      setToast('云端空间已更新', { tone: 'success' });
    } catch (error) {
      form.error = error?.message || '刷新云端空间失败';
    } finally {
      form.refreshing = false;
      renderCloudDock({ busy: false, onConnect });
    }
  });

  const logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'ghost-btn';
  logoutBtn.disabled = busy;
  logoutBtn.textContent = '退出登录';
  logoutBtn.addEventListener('click', () => {
    void logoutCloudSession(session.serverOrigin, session.accessToken, session.refreshToken).catch(() => {});
    clearCloudSession(localStorage, { keepServer: true });
    form.error = '';
    form.expanded = false;
    setToast('已退出 Wisle 云端账号', { tone: 'info' });
    renderCloudDock({ busy: false, onConnect });
  });

  actions.append(connectBtn, refreshBtn, logoutBtn);
  card.append(actions);
}

function renderSignedOutCard(card, { busy, onConnect }) {
  const lead = document.createElement('div');
  lead.className = 'cloud-meta';
  lead.textContent = '支持官方云或自建 Wisle-Cloud，不经过本机电脑也能随时对话与审批。';
  card.append(lead);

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

  const formWrap = document.createElement('form');
  formWrap.className = 'cloud-form';

  const serverTabs = document.createElement('div');
  serverTabs.className = 'cloud-tabs';
  for (const [kind, label] of [['official', '官方云'], ['self-hosted', '自建服务器']]) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'cloud-tab';
    tab.textContent = label;
    tab.disabled = busy;
    tab.setAttribute('aria-pressed', String(form.serverKind === kind));
    tab.addEventListener('click', () => {
      form.serverKind = kind;
      if (kind === 'official') form.authKind = 'token';
      form.probeNote = '';
      form.error = '';
      renderCloudDock({ busy, onConnect });
    });
    serverTabs.append(tab);
  }
  formWrap.append(serverTabs);

  if (form.serverKind === 'self-hosted') {
    const serverRow = document.createElement('div');
    serverRow.className = 'cloud-actions';
    const urlInput = document.createElement('input');
    urlInput.className = 'cloud-input';
    urlInput.style.flex = '1';
    urlInput.type = 'url';
    urlInput.placeholder = '例如 https://wisle.example.com 或 http://127.0.0.1:8787';
    urlInput.value = form.serverUrl;
    urlInput.disabled = busy;
    urlInput.addEventListener('input', () => { form.serverUrl = urlInput.value; });

    const probeBtn = document.createElement('button');
    probeBtn.type = 'button';
    probeBtn.className = 'ghost-btn';
    probeBtn.disabled = busy || form.probing;
    probeBtn.textContent = form.probing ? '探测中…' : '探测';
    probeBtn.addEventListener('click', async () => {
      form.probing = true;
      form.error = '';
      form.probeNote = '';
      renderCloudDock({ busy, onConnect });
      try {
        const origin = normalizeServerUrl(effectiveServerUrl());
        const info = await fetchServerInfo(origin);
        const methods = Array.isArray(info?.authMethods) ? info.authMethods.join(', ') : '';
        form.probeNote = `${info?.displayName || origin} (${info?.serverMode || 'self-hosted'})${methods ? ` · 支持 ${methods}` : ''}`;
        if (Array.isArray(info?.authMethods) && !info.authMethods.includes('password')) {
          form.authKind = 'token';
        }
      } catch (error) {
        form.error = error?.message || '无法连接该 Wisle 服务器';
      } finally {
        form.probing = false;
        renderCloudDock({ busy, onConnect });
      }
    });
    serverRow.append(urlInput, probeBtn);
    formWrap.append(serverRow);
  } else {
    const officialInfo = document.createElement('p');
    officialInfo.className = 'cloud-info';
    officialInfo.textContent = `服务器：${OFFICIAL_CLOUD_URL}`;
    formWrap.append(officialInfo);
  }

  if (form.probeNote) {
    const note = document.createElement('p');
    note.className = 'cloud-info';
    note.textContent = form.probeNote;
    formWrap.append(note);
  }

  const authTabs = document.createElement('div');
  authTabs.className = 'cloud-tabs';
  for (const [kind, label] of [['password', '账密登录'], ['token', 'Token 登录']]) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'cloud-tab';
    tab.textContent = label;
    tab.disabled = busy;
    tab.setAttribute('aria-pressed', String(form.authKind === kind));
    tab.addEventListener('click', () => {
      form.authKind = kind;
      form.error = '';
      renderCloudDock({ busy, onConnect });
    });
    authTabs.append(tab);
  }
  formWrap.append(authTabs);

  if (form.authKind === 'password') {
    const userInput = document.createElement('input');
    userInput.className = 'cloud-input';
    userInput.type = 'text';
    userInput.autocomplete = 'username';
    userInput.placeholder = '用户名或邮箱';
    userInput.value = form.usernameOrEmail;
    userInput.disabled = busy;
    userInput.addEventListener('input', () => { form.usernameOrEmail = userInput.value; });

    const passInput = document.createElement('input');
    passInput.className = 'cloud-input';
    passInput.type = 'password';
    passInput.autocomplete = 'current-password';
    passInput.placeholder = '密码';
    passInput.value = form.password;
    passInput.disabled = busy;
    passInput.addEventListener('input', () => { form.password = passInput.value; });

    formWrap.append(userInput, passInput);
  } else {
    const tokenInput = document.createElement('input');
    tokenInput.className = 'cloud-input';
    tokenInput.type = 'password';
    tokenInput.autocomplete = 'off';
    tokenInput.placeholder = '粘贴 Wisle Bearer JWT Token';
    tokenInput.value = form.token;
    tokenInput.disabled = busy;
    tokenInput.addEventListener('input', () => { form.token = tokenInput.value; });
    formWrap.append(tokenInput);
  }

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

  formWrap.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.submitting) return;
    form.submitting = true;
    form.error = '';
    renderCloudDock({ busy: true, onConnect });
    try {
      const origin = normalizeServerUrl(effectiveServerUrl());
      const info = await fetchServerInfo(origin);
      const authMethods = Array.isArray(info?.authMethods) ? info.authMethods : [];
      if (form.authKind === 'password' && authMethods.length > 0 && !authMethods.includes('password')) {
        form.authKind = 'token';
        throw new Error('该服务器未开启账密登录（官方云请改用 Wisle Token 登录）');
      }

      let accessToken = '';
      let refreshToken = '';
      let expiresAtMs = null;
      let user = null;
      let spaces = [];
      let activeSpaceId = '';

      if (form.authKind === 'password') {
        const res = await loginWithPassword(origin, {
          usernameOrEmail: form.usernameOrEmail,
          password: form.password,
        });
        accessToken = res.accessToken;
        refreshToken = res.refreshToken || '';
        expiresAtMs = Number.isFinite(res.expiresInSec) ? Date.now() + res.expiresInSec * 1000 : null;
        user = res.user;
        activeSpaceId = res.defaultSpace?.id || '';
        spaces = res.defaultSpace ? [res.defaultSpace] : [];
      } else {
        accessToken = form.token.trim();
      }

      const me = await loginWithToken(origin, accessToken, { spaceId: activeSpaceId });
      user = me.user || user;
      spaces = me.spaces?.length ? me.spaces : spaces;
      activeSpaceId = me.activeSpace?.id || activeSpaceId || spaces[0]?.id || '';

      saveCloudSession({
        serverOrigin: origin,
        serverMode: info?.serverMode === 'official' ? 'official' : 'self-hosted',
        serverDisplayName: info?.displayName || (origin === OFFICIAL_CLOUD_URL ? 'Wisle Cloud' : origin),
        serverId: info?.serverId || '',
        accessToken,
        refreshToken,
        expiresAtMs,
        user,
        spaces,
        activeSpaceId,
      }, localStorage);

      form.password = '';
      form.token = '';
      form.expanded = false;
      form.submitting = false;
      renderCloudDock({ busy: false, onConnect });
      await onConnect?.(activeSpaceId);
    } catch (error) {
      form.submitting = false;
      form.error = error?.message || '云端登录失败';
      renderCloudDock({ busy: false, onConnect });
    }
  });

  formWrap.append(submitBtn);
  card.append(formWrap);
}

/**
 * Render Wisle Cloud space switcher and logout controls inside Settings -> 连接详情.
 */
export function renderCloudDetailsSection({ options, state, onSwitchSpace, onDisconnect, onLogoutAccount }) {
  const cloud = state.cloud;
  if (!cloud) return;
  const session = loadCloudSession(localStorage);
  const userLabel = cloud.user?.displayName || cloud.user?.username || session?.user?.displayName || '已登录';
  const serverLabel = cloud.serverDisplayName || cloud.serverOrigin || session?.serverOrigin || '';
  const spaces = cloud.spaces?.length ? cloud.spaces : (session?.spaces || []);

  options.append(sectionNode(
    'Wisle 账号与云空间',
    null,
    groupNode(
      hairRow('Wisle 账号', '', valueNode(userLabel)),
      hairRow('服务器', '', valueNode(serverLabel)),
      hairRow('当前空间', '', valueNode(cloud.spaceName || cloud.spaceId || '默认空间')),
      hairRow('权限 / 状态', '', valueNode([cloud.role || 'member', cloud.runtimeState || 'running'].filter(Boolean).join(' · '))),
    ),
  ));

  if (spaces.length > 0) {
    const spaceGroup = document.createElement('div');
    spaceGroup.className = 'group';
    for (const space of spaces) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sheet-item mode-row';
      const active = space.id === cloud.spaceId;
      btn.setAttribute('aria-pressed', String(active));
      const main = document.createElement('span');
      main.className = 'sheet-item-main';
      const title = document.createElement('span');
      title.textContent = space.name;
      const hint = document.createElement('span');
      hint.className = 'sheet-hint';
      hint.textContent = `${space.kind === 'team' ? '团队空间' : '个人空间'} · ${space.role || 'member'}`;
      main.append(title, hint);
      btn.append(main);
      if (active) {
        const mark = document.createElement('span');
        mark.className = 'mode-current';
        mark.textContent = '当前';
        btn.append(mark);
      }
      btn.addEventListener('click', () => {
        if (!active) void onSwitchSpace?.(space.id);
      });
      spaceGroup.append(btn);
    }
    options.append(sectionNode('切换云端空间', '切换后立即同步目标空间的会话与审批队列。', spaceGroup));
  }

  const disconnectBtn = ghostButton('断开云端连接（保留登录）', () => onDisconnect?.());
  const logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'danger-btn';
  logoutBtn.textContent = '退出 Wisle 账号';
  logoutBtn.addEventListener('click', () => onLogoutAccount?.());

  options.append(sectionNode(null, '退出 Wisle 账号会清除本机保存的 JWT；云端空间会话不受影响。', disconnectBtn));
  options.append(sectionNode(null, null, logoutBtn));
  options.append(descNode('云端空间 24/7 在线，不依赖桌面端常驻。', 'row-desc settings-note'));
}

/**
 * Establish a `CloudGatewayClient` session from stored Wisle-Cloud credentials.
 * @param {{ spaceId?: string, signal?: AbortSignal, onSpaceSync?: (ack: any, client: CloudGatewayClient) => void }} [options]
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
  const closeOnAbort = () => { void client.close().catch(() => {}); };
  signal?.addEventListener('abort', closeOnAbort, { once: true });
  let ack;
  try {
    ack = await client.connect();
  } finally {
    signal?.removeEventListener('abort', closeOnAbort);
  }
  if (signal?.aborted) {
    await client.close();
    return null;
  }
  const resolvedSpaceId = ack?.spaceId || targetSpaceId;
  if (resolvedSpaceId) setActiveCloudSpace(resolvedSpaceId, localStorage);
  const matched = session.spaces.find((s) => s.id === resolvedSpaceId) || spaceObj;
  const resolvedName = matched?.name || spaceName;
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

