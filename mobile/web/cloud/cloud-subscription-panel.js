/**
 * @typedef {import('./cloud-billing.js').CloudBillingSummary} CloudBillingSummary
 * @typedef {import('./cloud-billing.js').CloudSubscriptionSummary} CloudSubscriptionSummary
 * @typedef {import('./cloud-store.js').CloudSpaceSummary} CloudSpaceSummary
 * @typedef {{
 *   sectionNode: (title: string | null, desc: string | null, ...children: Node[]) => HTMLElement,
 *   groupNode: (...rows: Node[]) => HTMLElement,
 *   hairRow: (label: string, hint: string, control: Node) => HTMLElement,
 *   valueNode: (text: string) => HTMLElement,
 *   descNode: (text: string, cls?: string) => HTMLElement,
 *   ghostButton: (label: string, onClick: () => void) => HTMLButtonElement,
 *   primaryButton: (label: string, onClick: () => void) => HTMLButtonElement,
 * }} CloudSettingsUi
 */

const MACHINE_SPEC_OPTIONS = [
  ['s_1c2g', '1C/2G (1x)'],
  ['m_2c4g', '2C/4G (2x)'],
];

/**
 * @param {CloudBillingSummary | null | undefined} billing
 * @returns {CloudSubscriptionSummary | null}
 */
export function extractSubscription(billing) {
  return billing?.subscription ?? billing?.account?.subscription ?? null;
}

/**
 * @param {CloudSubscriptionSummary} sub
 * @returns {string}
 */
export function formatPlanTierLabel(sub) {
  const id = String(sub.planId || '').trim().toLowerCase();
  if (id === 'free') return 'Free';
  if (id === 'pro') return 'Pro';
  if (id === 'max') return 'Max';
  return sub.planName || sub.planId || 'Free';
}

/**
 * @param {string} status
 * @returns {string}
 */
function formatSubscriptionStatusLabel(status) {
  const labels = /** @type {Record<string, string>} */ ({
    active: '正常',
    expired: '已过期',
    canceled: '已取消',
    cancelled: '已取消',
    past_due: '待续费',
  });
  return labels[status] || status || '正常';
}

/**
 * @param {number} minutes
 * @param {number} divisor
 * @returns {string}
 */
export function formatComputeHours(minutes, divisor) {
  const safeMinutes = Number.isFinite(Number(minutes)) ? Math.max(0, Number(minutes)) : 0;
  const hours = safeMinutes / divisor;
  return Number.isInteger(hours) ? String(hours) : String(Number(hours.toFixed(1)));
}

/**
 * @param {number | null | undefined} timestampMs
 * @returns {string}
 */
function formatSubscriptionPeriodEnd(timestampMs) {
  if (timestampMs === null || timestampMs === undefined || !Number.isFinite(Number(timestampMs))) return '';
  try {
    return new Date(Number(timestampMs)).toLocaleDateString('zh-CN');
  } catch {
    return '';
  }
}

/**
 * @param {CloudBillingSummary} billing
 * @param {CloudSubscriptionSummary | null} sub
 * @returns {string}
 */
export function billingStatusSuffix(billing, sub) {
  if (billing.status === 'quota_exceeded') return ' · 配额已超限';
  if (billing.status === 'frozen') return ' · 已冻结';
  if (sub?.status === 'expired') return ' · 订阅已过期';
  return '';
}

/**
 * @param {CloudSubscriptionSummary} sub
 * @returns {string}
 */
function formatRemainingMinutesText(sub) {
  if (sub.planId === 'free' && sub.enforcementEnabled) {
    return '0 分钟（仅本地与自建）';
  }
  if (sub.includedComputeMinutes > 0 || sub.remainingComputeMinutes > 0) {
    const h1 = formatComputeHours(sub.remainingComputeMinutes, 60);
    const h2 = formatComputeHours(sub.remainingComputeMinutes, 120);
    const total = sub.includedComputeMinutes > 0
      ? `${sub.remainingComputeMinutes} / ${sub.includedComputeMinutes}`
      : String(sub.remainingComputeMinutes);
    return `${total} 分钟（1C/2G ${h1}h · 2C/4G ${h2}h）`;
  }
  return sub.enforcementEnabled ? '0 分钟' : '自建不限时长';
}

/**
 * @param {CloudSubscriptionSummary} sub
 * @param {CloudSettingsUi} ui
 * @returns {HTMLElement[]}
 */
export function buildSubscriptionCardRows(sub, ui) {
  const { hairRow, valueNode } = ui;
  const rows = [
    hairRow('当前方案', '', valueNode(`${formatPlanTierLabel(sub)}（${formatSubscriptionStatusLabel(sub.status)}）`)),
    hairRow('剩余算力', '', valueNode(formatRemainingMinutesText(sub))),
  ];
  const expiryText = formatSubscriptionPeriodEnd(sub.currentPeriodEndMs);
  if (expiryText) {
    rows.push(hairRow('到期时间', '', valueNode(expiryText)));
  }
  rows.push(hairRow('并发沙箱', '', valueNode(`${sub.activeSandboxes} / ${sub.maxConcurrentSandboxes}`)));
  return rows;
}

/**
 * @param {{
 *   ui: CloudSettingsUi,
 *   activeSpace: CloudSpaceSummary | null,
 *   currentUserId: string,
 *   busy: boolean,
 *   redeemCode: string,
 *   redeemBusy: boolean,
 *   redeemMessage: string,
 *   redeemError: string,
 *   onRedeemCodeInput?: (code: string) => void,
 *   onRedeemSubmit?: () => void,
 * }} params
 * @returns {HTMLElement}
 */
function renderRedeemCodeBlock({
  ui,
  activeSpace,
  currentUserId,
  busy,
  redeemCode,
  redeemBusy,
  redeemMessage,
  redeemError,
  onRedeemCodeInput,
  onRedeemSubmit,
}) {
  const { descNode, primaryButton } = ui;
  const block = document.createElement('div');
  block.className = 'cloud-billing-wrap';

  const uid = String(currentUserId || '').trim();
  const ownerId = String(activeSpace?.ownerUserId || '').trim();
  const isSharedNonOwner = Boolean(
    activeSpace?.id && (
      uid
        ? ownerId !== uid
        : (ownerId && String(activeSpace?.role || '').trim().toLowerCase() !== 'owner')
    ),
  );
  if (isSharedNonOwner) {
    block.append(descNode('当前为他人共享空间，兑换码将激活到个人账户（不会更改此共享空间配额）。', 'cloud-info'));
  }

  const row = document.createElement('div');
  row.className = 'cloud-redeem-row';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'cloud-input';
  input.placeholder = '输入订阅兑换码激活 Pro / Max';
  input.value = redeemCode;
  input.disabled = busy || redeemBusy;
  input.setAttribute('aria-label', '订阅兑换码');

  const submitBtn = primaryButton(redeemBusy ? '兑换中…' : '兑换激活', () => onRedeemSubmit?.());
  submitBtn.disabled = busy || redeemBusy || !String(redeemCode || '').trim();
  input.addEventListener('input', () => {
    const nextVal = input.value;
    submitBtn.disabled = busy || redeemBusy || !nextVal.trim();
    onRedeemCodeInput?.(nextVal);
  });

  row.append(input, submitBtn);
  block.append(row);
  if (redeemMessage) block.append(descNode(redeemMessage, 'cloud-info'));
  if (redeemError) block.append(descNode(redeemError, 'cloud-error'));
  return block;
}

/**
 * @param {boolean} isEnforcedFree
 * @param {CloudSpaceSummary | null} activeSpace
 * @param {boolean} isAdminOrOwner
 * @returns {string}
 */
function resolveMachineSpecHint(isEnforcedFree, activeSpace, isAdminOrOwner) {
  if (isEnforcedFree) return 'Free 套餐在官方云仅支持本地与自建模式，激活兑换码后可调整云沙箱规格。';
  if (!activeSpace?.id) return '请先选择云端空间。';
  if (!isAdminOrOwner) return '仅空间 Owner 或 Admin 可修改云沙箱算力规格。';
  return '2C/4G 规格按 2x 扣减算力分钟。';
}

/**
 * @param {{
 *   sub: CloudSubscriptionSummary,
 *   currentSize: string,
 *   disabled: boolean,
 *   onMachineSizeChange?: (machineSize: string) => void,
 * }} params
 * @returns {HTMLSelectElement}
 */
function buildMachineSpecSelect({ sub, currentSize, disabled, onMachineSizeChange }) {
  const select = document.createElement('select');
  select.className = 'cloud-select';
  select.disabled = disabled;
  select.setAttribute('aria-label', '当前空间云沙箱算力规格');
  const allowed = Array.isArray(sub.allowedMachineSizes) ? sub.allowedMachineSizes : [];
  const enforceAllowed = Boolean(sub.enforcementEnabled && allowed.length > 0);
  for (const [value, label] of MACHINE_SPEC_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    if (enforceAllowed && !allowed.includes(value)) opt.disabled = true;
    if (currentSize === value) opt.selected = true;
    select.append(opt);
  }
  select.value = currentSize;
  select.addEventListener('change', () => onMachineSizeChange?.(select.value));
  return select;
}

/**
 * @param {{
 *   ui: CloudSettingsUi,
 *   sub: CloudSubscriptionSummary,
 *   activeSpace: CloudSpaceSummary | null,
 *   busy: boolean,
 *   machineSizeBusy: boolean,
 *   machineSizeMessage: string,
 *   machineSizeError: string,
 *   onMachineSizeChange?: (machineSize: string) => void,
 * }} params
 * @returns {HTMLElement}
 */
function renderSandboxSpecBlock({
  ui,
  sub,
  activeSpace,
  busy,
  machineSizeBusy,
  machineSizeMessage,
  machineSizeError,
  onMachineSizeChange,
}) {
  const { groupNode, hairRow, descNode } = ui;
  const block = document.createElement('div');
  block.className = 'cloud-billing-wrap';

  const role = String(activeSpace?.role || '').trim().toLowerCase();
  const isAdminOrOwner = role === 'owner' || role === 'admin';
  const canConfigure =
    typeof activeSpace?.sandboxConfigAllowed === 'boolean'
      ? activeSpace.sandboxConfigAllowed
      : isAdminOrOwner;
  const isEnforcedFree = Boolean(sub.enforcementEnabled && sub.planId === 'free');
  const currentSize = activeSpace?.sandboxMachineSize === 'm_2c4g' ? 'm_2c4g' : 's_1c2g';
  const disabled = busy || machineSizeBusy || !activeSpace?.id || isEnforcedFree || !canConfigure;

  const select = buildMachineSpecSelect({ sub, currentSize, disabled, onMachineSizeChange });
  const hint = resolveMachineSpecHint(isEnforcedFree, activeSpace, canConfigure);
  block.append(groupNode(hairRow('当前空间算力规格', hint, select)));
  if (machineSizeMessage) block.append(descNode(machineSizeMessage, 'cloud-info'));
  if (machineSizeError) block.append(descNode(machineSizeError, 'cloud-error'));
  return block;
}

/**
 * Append subscription notice, code redemption form, and active space machine spec selector.
 * @param {{
 *   wrap: HTMLElement,
 *   ui: CloudSettingsUi,
 *   sub: CloudSubscriptionSummary,
 *   activeSpace: CloudSpaceSummary | null,
 *   currentUserId?: string,
 *   busy: boolean,
 *   redeemCode: string,
 *   redeemBusy: boolean,
 *   redeemMessage: string,
 *   redeemError: string,
 *   onRedeemCodeInput?: (code: string) => void,
 *   onRedeemSubmit?: () => void,
 *   machineSizeBusy: boolean,
 *   machineSizeMessage: string,
 *   machineSizeError: string,
 *   onMachineSizeChange?: (machineSize: string) => void,
 * }} params
 */
export function appendSubscriptionControls({
  wrap,
  ui,
  sub,
  activeSpace,
  currentUserId = '',
  busy,
  redeemCode,
  redeemBusy,
  redeemMessage,
  redeemError,
  onRedeemCodeInput,
  onRedeemSubmit,
  machineSizeBusy,
  machineSizeMessage,
  machineSizeError,
  onMachineSizeChange,
}) {
  if (sub.planId === 'free' && sub.enforcementEnabled) {
    wrap.append(ui.descNode('Free 方案在官方云仅支持本地电脑与自建服务（0 分钟云沙箱算力），激活 Pro / Max 兑换码即可开启云端沙箱。', 'cloud-info'));
  }
  wrap.append(
    renderRedeemCodeBlock({
      ui,
      activeSpace,
      currentUserId,
      busy,
      redeemCode,
      redeemBusy,
      redeemMessage,
      redeemError,
      onRedeemCodeInput,
      onRedeemSubmit,
    }),
    renderSandboxSpecBlock({
      ui,
      sub,
      activeSpace,
      busy,
      machineSizeBusy,
      machineSizeMessage,
      machineSizeError,
      onMachineSizeChange,
    }),
  );
}
