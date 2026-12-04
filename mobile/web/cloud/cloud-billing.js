/**
 * @typedef {{
 *   subscriptionId: string,
 *   ownerUserId: string,
 *   planId: string,
 *   planName: string,
 *   status: string,
 *   billingCycle: string,
 *   source: string,
 *   includedComputeMinutes: number,
 *   usedComputeMinutes: number,
 *   remainingComputeMinutes: number,
 *   currentPeriodStartMs: number | null,
 *   currentPeriodEndMs: number | null,
 *   activeSandboxes: number,
 *   maxConcurrentSandboxes: number,
 *   allowedMachineSizes: string[],
 *   defaultMachineSize: string | null,
 *   sandboxDiskGb: number,
 *   bundleStorageGb: number,
 *   allowCloudSandbox: boolean,
 *   allowHandoff: boolean,
 *   allowBundleSync: boolean,
 *   maxSyncedCredentials: number,
 *   enforcementEnabled: boolean,
 * }} CloudSubscriptionSummary
 * @typedef {{
 *   subscription: CloudSubscriptionSummary | null,
 *   redemption: Record<string, any> | null,
 * }} CloudRedeemResult
 * @typedef {{
 *   accountId: string,
 *   ownerUserId: string,
 *   balanceCents: number,
 *   currency: string,
 *   quotaLimitCents: number | null,
 *   usedThisPeriodCents: number,
 *   status: string,
 *   periodStartMs: number | null,
 *   updatedAtMs: number | null,
 *   subscription?: CloudSubscriptionSummary | null,
 * }} CloudBillingAccount
 * @typedef {{
 *   id: string,
 *   kind: string,
 *   amountCents: number,
 *   balanceAfterCents: number,
 *   currency: string,
 *   description: string,
 *   spaceId: string | null,
 *   createdAtMs: number,
 * }} CloudBillingLedgerItem
 * @typedef {{
 *   account: CloudBillingAccount,
 *   items: CloudBillingLedgerItem[],
 *   total: number,
 *   limit: number,
 *   offset: number,
 *   balanceCents: number,
 *   currency: string,
 *   quotaLimitCents: number | null,
 *   usedThisPeriodCents: number,
 *   status: string,
 *   periodStartMs: number | null,
 *   updatedAtMs: number | null,
 *   subscription?: CloudSubscriptionSummary | null,
 * }} CloudBillingSummary
 */

/**
 * @param {unknown} raw
 * @param {string} [fallback]
 * @returns {string}
 */
function nonEmptyString(raw, fallback = '') {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : fallback;
}

/**
 * @param {unknown} raw
 * @param {number} fallback
 * @returns {number}
 */
function finiteNumber(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * @param {unknown} raw
 * @returns {number | null}
 */
function nullableNumber(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {string} planId
 * @returns {string}
 */
function defaultPlanName(planId) {
  if (planId === 'pro') return 'Pro';
  if (planId === 'max') return 'Max';
  return 'Free';
}

/**
 * Normalize optional subscription summary embedded in `/api/v1/billing/account` or `/api/v1/billing/redeem`.
 * @param {any} raw
 * @returns {CloudSubscriptionSummary | null}
 */
export function normalizeSubscriptionSummary(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const planId = nonEmptyString(raw.planId, 'free').toLowerCase();
  const includedComputeMinutes = finiteNumber(raw.includedComputeMinutes, 0);
  const usedComputeMinutes = finiteNumber(raw.usedComputeMinutes, 0);
  const defaultRemaining = Math.max(0, includedComputeMinutes - usedComputeMinutes);
  const allowedMachineSizes = Array.isArray(raw.allowedMachineSizes)
    ? raw.allowedMachineSizes
      .map((/** @type {unknown} */ item) => nonEmptyString(item))
      .filter((/** @type {string} */ item) => Boolean(item))
    : [];
  const defaultMachineSize = nonEmptyString(raw.defaultMachineSize) || null;
  return {
    subscriptionId: typeof raw.subscriptionId === 'string' ? raw.subscriptionId : '',
    ownerUserId: typeof raw.ownerUserId === 'string' ? raw.ownerUserId : '',
    planId,
    planName: nonEmptyString(raw.planName, defaultPlanName(planId)),
    status: nonEmptyString(raw.status, 'active'),
    billingCycle: nonEmptyString(raw.billingCycle, 'monthly'),
    source: nonEmptyString(raw.source, 'default'),
    includedComputeMinutes,
    usedComputeMinutes,
    remainingComputeMinutes: finiteNumber(raw.remainingComputeMinutes, defaultRemaining),
    currentPeriodStartMs: nullableNumber(raw.currentPeriodStartMs),
    currentPeriodEndMs: nullableNumber(raw.currentPeriodEndMs),
    activeSandboxes: finiteNumber(raw.activeSandboxes, 0),
    maxConcurrentSandboxes: finiteNumber(raw.maxConcurrentSandboxes, 0),
    allowedMachineSizes,
    defaultMachineSize,
    sandboxDiskGb: finiteNumber(raw.sandboxDiskGb, 0),
    bundleStorageGb: finiteNumber(raw.bundleStorageGb, 0),
    allowCloudSandbox: raw.allowCloudSandbox === true,
    allowHandoff: raw.allowHandoff === true,
    allowBundleSync: raw.allowBundleSync === true,
    maxSyncedCredentials: finiteNumber(raw.maxSyncedCredentials, 0),
    enforcementEnabled: raw.enforcementEnabled === true,
  };
}

/**
 * Normalize billing account payload from `/api/v1/billing/account`.
 * @param {any} raw
 * @returns {CloudBillingAccount}
 */
export function normalizeBillingAccount(raw) {
  return {
    accountId: typeof raw?.accountId === 'string' ? raw.accountId : '',
    ownerUserId: typeof raw?.ownerUserId === 'string' ? raw.ownerUserId : '',
    balanceCents: finiteNumber(raw?.balanceCents, 0),
    currency: nonEmptyString(raw?.currency, 'USD'),
    quotaLimitCents: nullableNumber(raw?.quotaLimitCents),
    usedThisPeriodCents: finiteNumber(raw?.usedThisPeriodCents, 0),
    status: nonEmptyString(raw?.status, 'active'),
    periodStartMs: typeof raw?.periodStartMs === 'number' ? raw.periodStartMs : null,
    updatedAtMs: typeof raw?.updatedAtMs === 'number' ? raw.updatedAtMs : null,
    subscription: normalizeSubscriptionSummary(raw?.subscription),
  };
}

/**
 * @param {any} raw
 * @param {string} fallbackCurrency
 * @returns {CloudBillingLedgerItem[]}
 */
export function normalizeBillingLedgerItems(raw, fallbackCurrency) {
  const list = Array.isArray(raw?.items) ? raw.items : (Array.isArray(raw) ? raw : []);
  /** @type {CloudBillingLedgerItem[]} */
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const amountCents = Number(item.amountCents);
    const balanceAfterCents = Number(item.balanceAfterCents);
    out.push({
      id: typeof item.id === 'string' ? item.id : '',
      kind: typeof item.kind === 'string' ? item.kind : 'usage',
      amountCents: Number.isFinite(amountCents) ? amountCents : 0,
      balanceAfterCents: Number.isFinite(balanceAfterCents) ? balanceAfterCents : 0,
      currency: typeof item.currency === 'string' && item.currency.trim() ? item.currency.trim() : fallbackCurrency,
      description: typeof item.description === 'string' ? item.description : '',
      spaceId: typeof item.spaceId === 'string' ? item.spaceId : null,
      createdAtMs: Number.isFinite(Number(item.createdAtMs)) ? Number(item.createdAtMs) : 0,
    });
  }
  return out;
}
