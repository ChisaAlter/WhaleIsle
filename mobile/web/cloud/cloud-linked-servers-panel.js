/**
 * DOM builders for Category 2A Federated Self-Hosted Servers in Mobile Web Settings (`连接详情`).
 * Zero innerHTML usage (enforced by `whaleisle/no-raw-html`).
 */

import {
  loadLinkedServersState,
  runCreateLinkedServer,
  runDeleteLinkedServer,
  runRotateLinkedServerSecret,
  runSwitchLinkedNode,
  runToggleLinkedServerPolicy,
} from './cloud-linked-servers.js';
import { openSafeExternalBrowserUrl } from './cloud-panels.js';

/**
 * @typedef {import('./cloud-panels.js').CloudSettingsUi} CloudSettingsUi
 * @typedef {import('./cloud-store.js').CloudSessionState} CloudSessionState
 * @typedef {import('./cloud-linked-servers.js').CloudLinkedServer} CloudLinkedServer
 * @typedef {import('./cloud-linked-servers.js').LinkedServersUiState} LinkedServersUiState
 */

/** @param {string} text @returns {Promise<boolean>} */
async function copyTextSafe(text) {
  const nav = typeof globalThis !== 'undefined' ? globalThis.navigator : null;
  if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
    await nav.clipboard.writeText(text);
    return true;
  }
  const doc = typeof document !== 'undefined' ? document : null;
  if (doc?.createElement && doc?.body) {
    const ta = doc.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    doc.body.appendChild(ta);
    ta.select?.();
    const ok = typeof doc.execCommand === 'function' ? doc.execCommand('copy') : false;
    ta.remove();
    return Boolean(ok);
  }
  return false;
}

/**
 * @param {CloudSettingsUi} ui
 * @param {LinkedServersUiState} state
 * @param {() => void} onRefresh
 * @param {(msg: string, opts: { tone: string }) => void} [onToast]
 * @returns {HTMLElement | null}
 */
function renderSecretReceiptBox(ui, state, onRefresh, onToast) {
  const receipt = state.secretResult;
  if (!receipt) return null;
  const wrap = document.createElement('div');
  wrap.className = 'cloud-billing-wrap cloud-linked-secret';
  wrap.setAttribute('data-linked-secret', 'true');

  wrap.append(ui.descNode(`节点「${receipt.serverName}」的一次性 .env 配置（仅显示本次，关闭后不再保留）：`, 'cloud-info'));
  const pre = document.createElement('pre');
  pre.className = 'cloud-linked-snippet';
  pre.textContent = receipt.oidcEnvSnippet || receipt.oidcClientSecret;
  wrap.append(pre);

  const actions = document.createElement('div');
  actions.className = 'cloud-actions';
  const copyBtn = ui.primaryButton(receipt.copied ? '已复制 .env 配置' : '复制 .env 配置', async () => {
    try {
      const ok = await copyTextSafe(receipt.oidcEnvSnippet || receipt.oidcClientSecret);
      if (ok && state.secretResult) {
        state.secretResult.copied = true;
        onToast?.('已复制自建节点 .env 配置', { tone: 'success' });
        onRefresh();
      }
    } catch {
      onToast?.('无法访问剪贴板，请手动全选复制', { tone: 'error' });
    }
  });
  const dismissBtn = ui.ghostButton('我已复制，关闭', () => {
    state.secretResult = null;
    onRefresh();
  });
  actions.append(copyBtn, dismissBtn);
  wrap.append(actions);
  return wrap;
}

/**
 * @param {CloudSettingsUi} ui
 * @param {CloudLinkedServer} server
 * @param {{
 *   isCurrent: boolean,
 *   canManage: boolean,
 *   busy: boolean,
 *   onConnect: (srv: CloudLinkedServer) => void,
 *   onTogglePolicy: (srv: CloudLinkedServer) => void,
 *   onRotate: (srv: CloudLinkedServer) => void,
 *   onDelete: (srv: CloudLinkedServer) => void,
 * }} handlers
 * @returns {HTMLElement}
 */
function renderLinkedServerItem(ui, server, { isCurrent, canManage, busy, onConnect, onTogglePolicy, onRotate, onDelete }) {
  const row = document.createElement('div');
  row.className = 'cloud-linked-item';
  row.setAttribute('data-linked-item', server.id);

  const policy = server.allowAnyWisleUser ? '允许所有 Wisle 用户' : '仅本人账号';
  const title = document.createElement('div');
  title.className = 'cloud-head-title';
  title.textContent = isCurrent ? `${server.name}（当前）` : server.name;

  const meta = document.createElement('div');
  meta.className = 'cloud-meta';
  meta.textContent = `${server.serverOrigin} · ${policy}`;

  const actions = document.createElement('div');
  actions.className = 'cloud-actions';
  const switchBtn = isCurrent
    ? ui.ghostButton('已连接当前节点', () => {})
    : ui.primaryButton('直连切换', () => onConnect(server));
  switchBtn.disabled = busy || isCurrent;
  switchBtn.setAttribute('data-linked-action', 'connect');
  actions.append(switchBtn);

  if (canManage) {
    const toggleBtn = ui.ghostButton('切换策略', () => onTogglePolicy(server));
    toggleBtn.disabled = busy;
    toggleBtn.setAttribute('data-linked-action', 'toggle-policy');

    const rotateBtn = ui.ghostButton('轮换密钥', () => onRotate(server));
    rotateBtn.disabled = busy;
    rotateBtn.setAttribute('data-linked-action', 'rotate');

    const delBtn = ui.ghostButton('移除', () => onDelete(server));
    delBtn.disabled = busy;
    delBtn.setAttribute('data-linked-action', 'delete');
    actions.append(toggleBtn, rotateBtn, delBtn);
  }

  row.append(title, meta, actions);
  return row;
}

/**
 * @param {CloudSettingsUi} ui
 * @param {LinkedServersUiState} state
 * @param {() => void} onSubmit
 * @returns {HTMLElement}
 */
function renderCreateLinkedServerForm(ui, state, onSubmit) {
  const box = document.createElement('div');
  box.className = 'cloud-form';
  box.setAttribute('data-linked-form', 'true');

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'cloud-input';
  nameInput.placeholder = '节点名称（例如 Tokyo VPS）';
  nameInput.value = state.nameInput;
  nameInput.disabled = state.busy;
  nameInput.setAttribute('aria-label', '自建节点名称');

  const originInput = document.createElement('input');
  originInput.type = 'url';
  originInput.className = 'cloud-input';
  originInput.placeholder = '服务器源地址（例如 https://vps.example.com）';
  originInput.value = state.originInput;
  originInput.disabled = state.busy;
  originInput.setAttribute('aria-label', '自建服务器地址');

  const checkLabel = document.createElement('label');
  checkLabel.className = 'cloud-linked-check';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = state.allowAnyInput;
  checkbox.disabled = state.busy;
  checkbox.addEventListener('change', () => {
    state.allowAnyInput = checkbox.checked;
  });
  const checkText = document.createElement('span');
  checkText.textContent = '允许所有 Wisle 用户通过 OIDC 登录该自建节点';
  checkLabel.append(checkbox, checkText);

  const submitBtn = ui.primaryButton(state.busy ? '提交中…' : '添加并生成 OIDC 配置', onSubmit);
  const refreshDisabled = () => {
    submitBtn.disabled = state.busy || !state.nameInput.trim() || !state.originInput.trim();
  };
  refreshDisabled();
  nameInput.addEventListener('input', () => {
    state.nameInput = nameInput.value;
    refreshDisabled();
  });
  originInput.addEventListener('input', () => {
    state.originInput = originInput.value;
    refreshDisabled();
  });

  box.append(nameInput, originInput, checkLabel, submitBtn);
  return box;
}

/**
 * Render the Category 2A linked servers panel inside `Settings -> 连接详情`.
 * @param {{
 *   options: HTMLElement,
 *   ui: CloudSettingsUi,
 *   session: CloudSessionState,
 *   state: LinkedServersUiState,
 *   onRefresh: () => void,
 *   onCreate: () => void,
 *   onTogglePolicy: (srv: CloudLinkedServer) => void,
 *   onRotateSecret: (srv: CloudLinkedServer) => void,
 *   onDelete: (srv: CloudLinkedServer) => void,
 *   onSwitchNode: (target: { mode: 'official' } | { mode: 'self-hosted', serverOrigin: string, oidcProviderId?: string, name?: string }) => void,
 *   onRefreshSection: () => void,
 *   onToast?: (msg: string, opts: { tone: string }) => void,
 * }} params
 */
export function renderLinkedServersSection({
  options,
  ui,
  session,
  state,
  onRefresh,
  onCreate,
  onTogglePolicy,
  onRotateSecret,
  onDelete,
  onSwitchNode,
  onRefreshSection,
  onToast,
}) {
  const wrap = document.createElement('div');
  wrap.className = 'cloud-billing-wrap';
  wrap.setAttribute('data-linked-section', 'true');

  const isSelfHosted = session.serverMode === 'self-hosted';
  const currentRow = ui.hairRow(
    '当前节点',
    '',
    ui.valueNode(isSelfHosted ? `自建 · ${session.serverOrigin}` : `官方云 · ${session.serverOrigin}`),
  );
  wrap.append(ui.groupNode(currentRow));

  const topActions = document.createElement('div');
  topActions.className = 'cloud-actions';
  if (session.serverMode === 'official') {
    const refreshBtn = ui.ghostButton(state.loading ? '刷新中…' : '刷新节点列表', onRefresh);
    refreshBtn.disabled = state.loading || state.busy;
    topActions.append(refreshBtn);
  } else {
    const officialBtn = ui.primaryButton('切回官方云', () => onSwitchNode({ mode: 'official' }));
    officialBtn.disabled = state.busy;
    officialBtn.setAttribute('data-linked-action', 'switch-official');
    topActions.append(officialBtn);
  }
  wrap.append(topActions);

  if (state.cached && !state.enabled) {
    wrap.append(ui.descNode('当前处于自建节点，已从本地非敏感缓存显示你的官方账号节点目录；切回官方云可新增或管理节点。', 'cloud-info'));
  }

  const secretBox = renderSecretReceiptBox(ui, state, onRefreshSection, onToast);
  if (secretBox) wrap.append(secretBox);

  if (state.pendingSwitchUrl) {
    const openPendingBtn = ui.ghostButton(`重新打开 ${state.pendingSwitchLabel || '自建节点'} 授权页`, () => {
      openSafeExternalBrowserUrl(state.pendingSwitchUrl);
    });
    wrap.append(openPendingBtn);
  }

  if (state.servers.length === 0) {
    wrap.append(ui.descNode(state.loading ? '正在加载已关联自建节点…' : '尚未关联自建 Wisle-Cloud 服务器。', 'cloud-info'));
  } else {
    const listWrap = document.createElement('div');
    listWrap.className = 'cloud-billing-wrap';
    for (const srv of state.servers) {
      listWrap.append(renderLinkedServerItem(ui, srv, {
        isCurrent: session.serverOrigin === srv.serverOrigin,
        canManage: state.enabled,
        busy: state.busy,
        onConnect: (target) => onSwitchNode({
          mode: 'self-hosted',
          serverOrigin: target.serverOrigin,
          oidcProviderId: target.oidcProviderId || 'wisle',
          name: target.name,
        }),
        onTogglePolicy,
        onRotate: onRotateSecret,
        onDelete,
      }));
    }
    wrap.append(listWrap);
  }

  if (state.message) wrap.append(ui.descNode(state.message, 'cloud-info'));
  if (state.error) wrap.append(ui.descNode(state.error, 'cloud-error'));
  if (state.enabled) wrap.append(renderCreateLinkedServerForm(ui, state, onCreate));

  options.append(ui.sectionNode(
    '联邦自建服务器（Category 2A）',
    '用你的 Wisle 账号做 OIDC 身份源，免去自建节点重复注册密码。',
    wrap,
  ));
}

/**
 * Convenience coordinator binding REST actions, session race checks, and DOM rendering
 * for `renderCloudDetailsSection`.
 * @param {{
 *   options: HTMLElement,
 *   ui: CloudSettingsUi,
 *   session: CloudSessionState,
 *   state: LinkedServersUiState,
 *   getLiveState: () => { session: CloudSessionState | null },
 *   onRefresh?: () => void,
 *   onPrepareSwitch?: (prep: { mode: 'official' | 'self-hosted', serverOrigin: string, authorizeUrl: string }) => void,
 *   onToast?: (msg: string, opts: { tone: string }) => void,
 * }} params
 */
export function mountLinkedServersSection({
  options,
  ui,
  session,
  state,
  getLiveState,
  onRefresh,
  onPrepareSwitch,
  onToast,
}) {
  const notifyRefresh = () => onRefresh?.();
  void loadLinkedServersState({ state, session, getLiveState, onDone: notifyRefresh });
  renderLinkedServersSection({
    options,
    ui,
    session,
    state,
    onRefresh: () => void loadLinkedServersState({ state, session, force: true, getLiveState, onDone: notifyRefresh }),
    onCreate: () => void runCreateLinkedServer({ state, session, getLiveState, onRefresh: notifyRefresh, onToast }),
    onTogglePolicy: (srv) => void runToggleLinkedServerPolicy({ state, session, server: srv, getLiveState, onRefresh: notifyRefresh, onToast }),
    onRotateSecret: (srv) => void runRotateLinkedServerSecret({ state, session, server: srv, getLiveState, onRefresh: notifyRefresh, onToast }),
    onDelete: (srv) => void runDeleteLinkedServer({ state, session, server: srv, getLiveState, onRefresh: notifyRefresh, onToast }),
    onSwitchNode: (target) => void runSwitchLinkedNode({
      state,
      target,
      session,
      getLiveState,
      onOpenExternal: openSafeExternalBrowserUrl,
      onPrepareSwitch,
      onRefresh: notifyRefresh,
      onToast,
    }),
    onRefreshSection: notifyRefresh,
    onToast,
  });
}
