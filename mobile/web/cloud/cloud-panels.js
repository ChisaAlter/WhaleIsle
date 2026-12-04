import { normalizeSafeExternalHttpUrl } from './cloud-api.js';
import {
  appendSubscriptionControls,
  billingStatusSuffix,
  buildSubscriptionCardRows,
  extractSubscription,
  formatComputeHours,
  formatPlanTierLabel,
} from './cloud-subscription-panel.js';

/**
 * @typedef {{
 *   sectionNode: (title: string | null, desc: string | null, ...children: Node[]) => HTMLElement,
 *   groupNode: (...rows: Node[]) => HTMLElement,
 *   hairRow: (label: string, hint: string, control: Node) => HTMLElement,
 *   valueNode: (text: string) => HTMLElement,
 *   descNode: (text: string, cls?: string) => HTMLElement,
 *   ghostButton: (label: string, onClick: () => void) => HTMLButtonElement,
 *   primaryButton: (label: string, onClick: () => void) => HTMLButtonElement,
 * }} CloudSettingsUi
 * @typedef {import('./cloud-api.js').CloudAuthProvider} CloudAuthProvider
 * @typedef {import('./cloud-api.js').CloudBillingSummary} CloudBillingSummary
 * @typedef {import('./cloud-api.js').CloudSubscriptionSummary} CloudSubscriptionSummary
 */

/**
 * Format integer cents into a readable currency string.
 * @param {number} cents
 * @param {string} [currency]
 * @returns {string}
 */
export function formatBillingCents(cents, currency = 'USD') {
  const num = Number(cents);
  const safeCents = Number.isFinite(num) ? num : 0;
  const amount = (safeCents / 100).toFixed(2);
  const code = String(currency || 'USD').trim().toUpperCase();
  if (code === 'CNY' || code === 'RMB') return `¥${amount}`;
  if (code === 'USD') return `$${amount}`;
  return `${amount} ${code}`;
}

/**
 * Build concise one-line billing status text for the connect dock.
 * @param {CloudBillingSummary | null | undefined} billing
 * @returns {string}
 */
export function formatBillingSummaryLine(billing) {
  if (!billing) return '';
  const balance = formatBillingCents(billing.balanceCents, billing.currency);
  const used = formatBillingCents(billing.usedThisPeriodCents, billing.currency);
  const quota = billing.quotaLimitCents !== null && billing.quotaLimitCents !== undefined
    ? formatBillingCents(billing.quotaLimitCents, billing.currency)
    : '不限额';
  const sub = extractSubscription(billing);
  const suffix = billingStatusSuffix(billing, sub);
  if (!sub) {
    return `余额 ${balance} · 本期已用 ${used} / 配额 ${quota}${suffix}`;
  }
  const plan = formatPlanTierLabel(sub);
  if (sub.planId === 'free' && sub.enforcementEnabled) {
    return `${plan} · 云沙箱 0 分钟（本地/自建免费） · 余额 ${balance}${suffix}`;
  }
  if (sub.includedComputeMinutes > 0 || sub.remainingComputeMinutes > 0) {
    const h1 = formatComputeHours(sub.remainingComputeMinutes, 60);
    const h2 = formatComputeHours(sub.remainingComputeMinutes, 120);
    return `${plan} · 剩余 ${sub.remainingComputeMinutes} 分钟（1C/2G ${h1}h · 2C/4G ${h2}h） · 并发 ${sub.activeSandboxes}/${sub.maxConcurrentSandboxes} · 余额 ${balance}${suffix}`;
  }
  return `${plan} · 并发 ${sub.activeSandboxes}/${sub.maxConcurrentSandboxes} · 余额 ${balance} · 本期已用 ${used}${suffix}`;
}

/**
 * Open an external authorization URL after validating strict `http:` / `https:` origin.
 * @param {string} rawUrl
 * @returns {{ ok: boolean, url: string, opened: boolean }}
 */
export function openSafeExternalBrowserUrl(rawUrl) {
  const safeUrl = normalizeSafeExternalHttpUrl(rawUrl);
  const opener = typeof globalThis.open === 'function' ? globalThis.open : null;
  const opened = opener ? Boolean(opener(safeUrl, '_blank', 'noopener,noreferrer')) : false;
  return { ok: true, url: safeUrl, opened };
}

/**
 * @param {string} status
 * @returns {string}
 */
function formatBillingStatusLabel(status) {
  if (status === 'active') return '正常';
  if (status === 'quota_exceeded') return '超出配额 (402)';
  if (status === 'frozen') return '已冻结';
  return status || '正常';
}

/**
 * Render third-party OAuth/OIDC provider buttons for the signed-out cloud login form.
 * @param {{
 *   providers: CloudAuthProvider[],
 *   loading?: boolean,
 *   error?: string,
 *   pendingUrl?: string,
 *   busy?: boolean,
 *   onStartProvider: (provider: CloudAuthProvider) => void,
 * }} params
 * @returns {HTMLElement}
 */
export function renderExternalAuthProvidersBlock({
  providers,
  loading = false,
  error = '',
  pendingUrl = '',
  busy = false,
  onStartProvider,
}) {
  const wrap = document.createElement('div');
  wrap.className = 'cloud-oauth-block';

  if (loading && providers.length === 0) {
    const note = document.createElement('p');
    note.className = 'cloud-info';
    note.textContent = '正在加载第三方登录方式…';
    wrap.append(note);
  }

  if (providers.length > 0) {
    const label = document.createElement('p');
    label.className = 'cloud-info';
    label.textContent = '第三方账号快捷登录：';
    const list = document.createElement('div');
    list.className = 'cloud-oauth-list';
    for (const provider of providers) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ghost-btn cloud-oauth-btn';
      btn.disabled = busy;
      btn.textContent = `使用 ${provider.name} 登录`;
      btn.addEventListener('click', () => onStartProvider(provider));
      list.append(btn);
    }
    wrap.append(label, list);
  }

  if (pendingUrl) {
    try {
      const safeHref = normalizeSafeExternalHttpUrl(pendingUrl);
      const linkRow = document.createElement('p');
      linkRow.className = 'cloud-info';
      const anchor = document.createElement('a');
      anchor.className = 'cloud-oauth-link';
      anchor.href = safeHref;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = '如未自动跳转，点此打开授权页';
      linkRow.append(anchor, document.createTextNode('（完成后可粘贴得到的 Bearer Token 登录）'));
      wrap.append(linkRow);
    } catch {
      /* Ignore unsafe pending URLs */
    }
  }

  if (error) {
    const errEl = document.createElement('p');
    errEl.className = 'cloud-error';
    errEl.textContent = error;
    wrap.append(errEl);
  }

  return wrap;
}

/**
 * @param {CloudBillingSummary} billing
 * @param {CloudSubscriptionSummary | null} sub
 * @param {CloudSettingsUi} ui
 * @returns {HTMLElement}
 */
function buildBillingSummaryCard(billing, sub, ui) {
  const { groupNode, hairRow, valueNode } = ui;
  const quotaText = billing.quotaLimitCents !== null && billing.quotaLimitCents !== undefined
    ? formatBillingCents(billing.quotaLimitCents, billing.currency)
    : '不限额';
  return groupNode(
    ...(sub ? buildSubscriptionCardRows(sub, ui) : []),
    hairRow('账户状态', '', valueNode(formatBillingStatusLabel(billing.status))),
    hairRow('可用余额', '', valueNode(formatBillingCents(billing.balanceCents, billing.currency))),
    hairRow('本期已用', '', valueNode(formatBillingCents(billing.usedThisPeriodCents, billing.currency))),
    hairRow('周期配额上限', '', valueNode(quotaText)),
  );
}

/**
 * @param {HTMLElement} wrap
 * @param {CloudBillingSummary} billing
 * @param {CloudSettingsUi} ui
 */
function appendBillingLedgerRows(wrap, billing, ui) {
  if (!Array.isArray(billing.items) || billing.items.length === 0) return;
  const { hairRow, valueNode, descNode } = ui;
  const ledgerTitle = descNode('近期账本流水：', 'row-desc');
  const ledgerList = document.createElement('div');
  ledgerList.className = 'group';
  for (const item of billing.items.slice(0, 3)) {
    const sign = item.amountCents > 0 ? '+' : '';
    const text = `${sign}${formatBillingCents(item.amountCents, item.currency)}`;
    ledgerList.append(hairRow(item.description || item.kind || '变动', '', valueNode(text)));
  }
  wrap.append(ledgerTitle, ledgerList);
}

/**
 * @param {HTMLElement} options
 * @param {CloudSettingsUi} ui
 * @param {boolean} loading
 * @param {string} error
 * @param {HTMLButtonElement} refreshBtn
 */
function renderEmptyBillingSection(options, ui, loading, error, refreshBtn) {
  const { sectionNode, descNode } = ui;
  const fallbackWrap = document.createElement('div');
  fallbackWrap.className = 'cloud-billing-wrap';
  fallbackWrap.append(
    descNode(loading ? '正在查询云端账户余额与周期配额…' : (error || '暂未加载到余额与配额信息。'), error ? 'cloud-error' : 'row-desc'),
    refreshBtn,
  );
  options.append(sectionNode('账户余额与周期配额', null, fallbackWrap));
}

/**
 * Render account balance, subscription quota, redemption input, space machine spec selector,
 * and recent ledger rows inside Settings -> 连接详情.
 * @param {{
 *   options: HTMLElement,
 *   ui: CloudSettingsUi,
 *   billing: CloudBillingSummary | null,
 *   loading?: boolean,
 *   error?: string,
 *   busy?: boolean,
 *   onRefresh: () => void,
 *   activeSpace?: CloudSpaceSummary | null,
 *   currentUserId?: string,
 *   redeemCode?: string,
 *   redeemBusy?: boolean,
 *   redeemMessage?: string,
 *   redeemError?: string,
 *   onRedeemCodeInput?: (code: string) => void,
 *   onRedeemSubmit?: () => void,
 *   machineSizeBusy?: boolean,
 *   machineSizeMessage?: string,
 *   machineSizeError?: string,
 *   onMachineSizeChange?: (machineSize: string) => void,
 * }} params
 */
export function renderBillingSummarySection(params) {
  const { options, ui, billing, loading = false, error = '', busy = false, onRefresh } = params;
  const { sectionNode, descNode, ghostButton } = ui;
  const refreshBtn = ghostButton(loading ? '正在刷新余额…' : '刷新余额与配额', onRefresh);
  refreshBtn.disabled = busy || loading;

  if (!billing) {
    renderEmptyBillingSection(options, ui, loading, error, refreshBtn);
    return;
  }

  const sub = extractSubscription(billing);
  const wrap = document.createElement('div');
  wrap.className = 'cloud-billing-wrap';
  wrap.append(buildBillingSummaryCard(billing, sub, ui));
  appendBillingLedgerRows(wrap, billing, ui);
  wrap.append(refreshBtn);
  if (error) wrap.append(descNode(error, 'cloud-error'));

  if (sub) {
    appendSubscriptionControls({
      wrap,
      ui,
      sub,
      activeSpace: params.activeSpace ?? null,
      currentUserId: params.currentUserId ?? '',
      busy,
      redeemCode: params.redeemCode ?? '',
      redeemBusy: params.redeemBusy ?? false,
      redeemMessage: params.redeemMessage ?? '',
      redeemError: params.redeemError ?? '',
      onRedeemCodeInput: params.onRedeemCodeInput,
      onRedeemSubmit: params.onRedeemSubmit,
      machineSizeBusy: params.machineSizeBusy ?? false,
      machineSizeMessage: params.machineSizeMessage ?? '',
      machineSizeError: params.machineSizeError ?? '',
      onMachineSizeChange: params.onMachineSizeChange,
    });
  }

  options.append(sectionNode('账户余额与周期配额', '由 Wisle-Cloud 账本实时结算，余额不足或超限时将拒绝新推理任务（HTTP 402）。', wrap));
}

/**
 * Render Portable Session Bundle v1 export and import controls inside Settings -> 连接详情.
 * @param {{
 *   options: HTMLElement,
 *   ui: CloudSettingsUi,
 *   sessionId: string,
 *   spaceId: string,
 *   busy?: boolean,
 *   exportedBundle?: Record<string, any> | null,
 *   importText: string,
 *   message?: string,
 *   error?: string,
 *   onExport: () => void,
 *   onDownloadBundle: () => void,
 *   onImportTextChange: (next: string) => void,
 *   onImportSubmit: () => void,
 * }} params
 */
export function renderBundleMigrationSection({
  options,
  ui,
  sessionId,
  spaceId,
  busy = false,
  exportedBundle = null,
  importText,
  message = '',
  error = '',
  onExport,
  onDownloadBundle,
  onImportTextChange,
  onImportSubmit,
}) {
  const { sectionNode, descNode, ghostButton, primaryButton } = ui;
  const wrap = document.createElement('div');
  wrap.className = 'cloud-bundle-wrap';

  const exportRow = document.createElement('div');
  exportRow.className = 'cloud-actions';
  const exportBtn = primaryButton(busy ? '导出处理中…' : '导出当前会话 Bundle', onExport);
  exportBtn.disabled = busy || !sessionId || !spaceId;
  exportRow.append(exportBtn);

  if (exportedBundle) {
    const downloadBtn = ghostButton('下载 JSON 文件', onDownloadBundle);
    downloadBtn.disabled = busy;
    exportRow.append(downloadBtn);
  }
  wrap.append(exportRow);

  if (!sessionId) {
    wrap.append(descNode('先打开一个云端会话即可导出其 Portable Session Bundle v1。', 'row-desc'));
  } else if (exportedBundle) {
    const digest = String(exportedBundle.bundleSha256 || '').slice(0, 16);
    const idLabel = exportedBundle.bundleId || exportedBundle.sessionId || sessionId;
    wrap.append(descNode(`已生成 Bundle：${idLabel}${digest ? ` · sha256:${digest}…` : ''}`, 'cloud-info'));
  }

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.json,application/json';
  fileInput.className = 'cloud-bundle-file';
  fileInput.disabled = busy;
  fileInput.setAttribute('aria-label', '选择 Portable Session Bundle JSON 文件');
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    void file.text().then((content) => onImportTextChange(content)).catch(() => {
      /* File read failure leaves textarea untouched. */
    });
  });

  const textarea = document.createElement('textarea');
  textarea.className = 'cloud-bundle-textarea';
  textarea.rows = 3;
  textarea.disabled = busy;
  textarea.placeholder = '粘贴 Portable Session Bundle v1 JSON（含 manifest、eventsGzipBase64 与 bundleSha256）';
  textarea.value = importText;
  textarea.setAttribute('aria-label', 'Portable Session Bundle JSON');
  textarea.addEventListener('input', () => onImportTextChange(textarea.value));

  const importBtn = ghostButton(busy ? '导入处理中…' : '导入会话 Bundle 到当前空间', onImportSubmit);
  importBtn.disabled = busy || !spaceId || !importText.trim();

  wrap.append(fileInput, textarea, importBtn);
  if (message) wrap.append(descNode(message, 'cloud-info'));
  if (error) wrap.append(descNode(error, 'cloud-error'));

  options.append(sectionNode(
    '会话迁移（Portable Bundle v1）',
    '结构化导出与校验导入会话记录（含事件与 SHA-256 校验），不拷贝 SQLite 文件。',
    wrap,
  ));
}

/**
 * @typedef {import('./cloud-store.js').CloudSessionState} CloudSessionState
 * @typedef {import('./cloud-store.js').CloudSpaceSummary} CloudSpaceSummary
 */

/**
 * Compute readable metadata labels for Settings -> 连接详情.
 * @param {Record<string, any>} cloud
 * @param {CloudSessionState | null} session
 */
export function buildCloudSummaryLabels(cloud, session) {
  const userLabel = cloud.user?.displayName || cloud.user?.username || session?.user?.displayName || '已登录';
  const serverLabel = cloud.serverDisplayName || cloud.serverOrigin || session?.serverOrigin || '';
  const spaceLabel = cloud.spaceName || cloud.spaceId || '默认空间';
  const statusLabel = [cloud.role || 'member', cloud.runtimeState || 'running'].filter(Boolean).join(' · ');
  const spaces = Array.isArray(cloud.spaces) && cloud.spaces.length ? cloud.spaces : (session?.spaces || []);
  return { userLabel, serverLabel, spaceLabel, statusLabel, spaces };
}

/**
 * Trigger a browser download for an exported Portable Session Bundle JSON.
 * @param {Record<string, any> | null} bundle
 * @param {string} fallbackSessionId
 */
export function downloadExportedBundleJson(bundle, fallbackSessionId) {
  if (!bundle || typeof Blob === 'undefined' || typeof URL?.createObjectURL !== 'function') return;
  const jsonText = JSON.stringify(bundle, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = `session-${bundle.sessionId || fallbackSessionId || 'export'}.wisle-bundle.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/**
 * Build the Space switcher group element for Settings -> 连接详情.
 * @param {{
 *   spaces: CloudSpaceSummary[],
 *   activeSpaceId: string,
 *   onSwitchSpace?: (spaceId: string) => Promise<void> | void,
 * }} params
 * @returns {HTMLElement | null}
 */
export function renderCloudSpaceSwitcherGroup({ spaces, activeSpaceId, onSwitchSpace }) {
  if (!spaces.length) return null;
  const spaceGroup = document.createElement('div');
  spaceGroup.className = 'group';
  for (const space of spaces) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sheet-item mode-row';
    const active = space.id === activeSpaceId;
    btn.setAttribute('aria-pressed', String(active));
    const main = document.createElement('span');
    main.className = 'sheet-item-main';
    const title = document.createElement('span');
    title.textContent = space.name;
    const hint = document.createElement('span');
    hint.className = 'sheet-hint';
    const specTag = space.sandboxMachineSize === 'm_2c4g' ? '2C/4G (2x)' : '1C/2G (1x)';
    hint.textContent = `${space.kind === 'team' ? '团队空间' : '个人空间'} · ${space.role || 'member'} · ${specTag}`;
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
  return spaceGroup;
}

/**
 * Render signed-in Wisle Cloud dock controls (user, billing summary, Space select, actions).
 * @param {{
 *   card: HTMLElement,
 *   session: CloudSessionState,
 *   spaces: CloudSpaceSummary[],
 *   selectedSpaceId: string,
 *   billing: CloudBillingSummary | null,
 *   busy: boolean,
 *   submitting: boolean,
 *   refreshing: boolean,
 *   error: string,
 *   applyButtonBusy: (button: HTMLButtonElement, isBusy: boolean, opts?: { label?: string }) => unknown,
 *   onSpaceSelect: (nextSpaceId: string) => void,
 *   onConnect: (spaceId: string) => void,
 *   onRefresh: (spaceId: string) => void,
 *   onLogout: () => void,
 * }} params
 */
export function renderSignedInCloudCardBody({
  card,
  session,
  spaces,
  selectedSpaceId,
  billing,
  busy,
  submitting,
  refreshing,
  error,
  applyButtonBusy,
  onSpaceSelect,
  onConnect,
  onRefresh,
  onLogout,
}) {
  const userLabel = session.user?.displayName || session.user?.username || 'Wisle 用户';
  const serverLabel = session.serverDisplayName || session.serverOrigin;
  const meta = document.createElement('div');
  meta.className = 'cloud-meta';
  meta.textContent = `${userLabel} · ${serverLabel}`;
  card.append(meta);

  if (billing) {
    const billingLine = document.createElement('div');
    billingLine.className = 'cloud-info';
    billingLine.textContent = formatBillingSummaryLine(billing);
    card.append(billingLine);
  }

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
    select.addEventListener('change', () => onSpaceSelect(select.value));
    card.append(select);
  }

  if (error) {
    const errEl = document.createElement('p');
    errEl.className = 'cloud-error';
    errEl.textContent = error;
    card.append(errEl);
  }

  const actions = document.createElement('div');
  actions.className = 'cloud-actions';

  const connectBtn = document.createElement('button');
  connectBtn.type = 'button';
  connectBtn.className = 'primary-btn cloud-connect-btn';
  connectBtn.disabled = busy;
  connectBtn.textContent = '直连云端空间';
  applyButtonBusy(connectBtn, submitting, { label: '连接中…' });
  connectBtn.addEventListener('click', () => onConnect(selectedSpaceId));

  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'ghost-btn';
  refreshBtn.disabled = busy;
  refreshBtn.textContent = '刷新空间';
  applyButtonBusy(refreshBtn, refreshing, { label: '刷新中…' });
  refreshBtn.addEventListener('click', () => onRefresh(selectedSpaceId));

  const logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'ghost-btn';
  logoutBtn.disabled = busy;
  logoutBtn.textContent = '退出登录';
  logoutBtn.addEventListener('click', onLogout);

  actions.append(connectBtn, refreshBtn, logoutBtn);
  card.append(actions);
}

/**
 * Append official/self-hosted server selector controls inside the cloud login form.
 * @param {{
 *   formWrap: HTMLElement,
 *   serverKind: string,
 *   serverUrl: string,
 *   officialUrl: string,
 *   busy: boolean,
 *   probing: boolean,
 *   probeNote: string,
 *   onServerKindChange: (kind: string) => void,
 *   onServerUrlInput: (url: string) => void,
 *   onProbe: () => void,
 * }} params
 */
export function renderCloudServerSelector({
  formWrap,
  serverKind,
  serverUrl,
  officialUrl,
  busy,
  probing,
  probeNote,
  onServerKindChange,
  onServerUrlInput,
  onProbe,
}) {
  const serverTabs = document.createElement('div');
  serverTabs.className = 'cloud-tabs';
  for (const [kind, label] of [['official', '官方云'], ['self-hosted', '自建服务器']]) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'cloud-tab';
    tab.textContent = label;
    tab.disabled = busy;
    tab.setAttribute('aria-pressed', String(serverKind === kind));
    tab.addEventListener('click', () => onServerKindChange(kind));
    serverTabs.append(tab);
  }
  formWrap.append(serverTabs);

  if (serverKind === 'self-hosted') {
    const serverRow = document.createElement('div');
    serverRow.className = 'cloud-actions';
    const urlInput = document.createElement('input');
    urlInput.className = 'cloud-input';
    urlInput.style.flex = '1';
    urlInput.type = 'url';
    urlInput.placeholder = '例如 https://wisle.example.com 或 http://127.0.0.1:8787';
    urlInput.value = serverUrl;
    urlInput.disabled = busy;
    urlInput.addEventListener('input', () => onServerUrlInput(urlInput.value));

    const probeBtn = document.createElement('button');
    probeBtn.type = 'button';
    probeBtn.className = 'ghost-btn';
    probeBtn.disabled = busy || probing;
    probeBtn.textContent = probing ? '探测中…' : '探测';
    probeBtn.addEventListener('click', onProbe);
    serverRow.append(urlInput, probeBtn);
    formWrap.append(serverRow);
  } else {
    const officialInfo = document.createElement('p');
    officialInfo.className = 'cloud-info';
    officialInfo.textContent = `服务器：${officialUrl}`;
    formWrap.append(officialInfo);
  }

  if (probeNote) {
    const note = document.createElement('p');
    note.className = 'cloud-info';
    note.textContent = probeNote;
    formWrap.append(note);
  }
}

/**
 * Append password or Bearer token input tabs inside the cloud login form.
 * @param {{
 *   formWrap: HTMLElement,
 *   authKind: string,
 *   usernameOrEmail: string,
 *   password: string,
 *   token: string,
 *   busy: boolean,
 *   onAuthKindChange: (kind: string) => void,
 *   onUsernameInput: (val: string) => void,
 *   onPasswordInput: (val: string) => void,
 *   onTokenInput: (val: string) => void,
 * }} params
 */
export function renderCloudCredentialInputs({
  formWrap,
  authKind,
  usernameOrEmail,
  password,
  token,
  busy,
  onAuthKindChange,
  onUsernameInput,
  onPasswordInput,
  onTokenInput,
}) {
  const authTabs = document.createElement('div');
  authTabs.className = 'cloud-tabs';
  for (const [kind, label] of [['password', '账密登录'], ['token', 'Token 登录']]) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'cloud-tab';
    tab.textContent = label;
    tab.disabled = busy;
    tab.setAttribute('aria-pressed', String(authKind === kind));
    tab.addEventListener('click', () => onAuthKindChange(kind));
    authTabs.append(tab);
  }
  formWrap.append(authTabs);

  if (authKind === 'password') {
    const userInput = document.createElement('input');
    userInput.className = 'cloud-input';
    userInput.type = 'text';
    userInput.autocomplete = 'username';
    userInput.placeholder = '用户名或邮箱';
    userInput.value = usernameOrEmail;
    userInput.disabled = busy;
    userInput.addEventListener('input', () => onUsernameInput(userInput.value));

    const passInput = document.createElement('input');
    passInput.className = 'cloud-input';
    passInput.type = 'password';
    passInput.autocomplete = 'current-password';
    passInput.placeholder = '密码';
    passInput.value = password;
    passInput.disabled = busy;
    passInput.addEventListener('input', () => onPasswordInput(passInput.value));

    formWrap.append(userInput, passInput);
  } else {
    const tokenInput = document.createElement('input');
    tokenInput.className = 'cloud-input';
    tokenInput.type = 'password';
    tokenInput.autocomplete = 'off';
    tokenInput.placeholder = '粘贴 Wisle Bearer JWT Token';
    tokenInput.value = token;
    tokenInput.disabled = busy;
    tokenInput.addEventListener('input', () => onTokenInput(tokenInput.value));
    formWrap.append(tokenInput);
  }
}
