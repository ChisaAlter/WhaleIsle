/**
 * External store bridging the frozen `window.shell.cloud` desktop contract
 * and real `src/main/cloud/cloud-runtime.js` + `credential-broker.js` shapes
 * cleanly into `dsh-cloud` components and tests.
 */

const EXECUTION_TARGETS = Object.freeze([
  'local',
  'cloud-sandbox',
  'cloud-local-target',
]);

export const TRUST_MODES = Object.freeze(['enforce', 'observe', 'off']);

const DEFAULT_ROUTING_POLICY = Object.freeze({
  tierOrder: Object.freeze(['personal', 'space', 'server_default']),
  blockServerFallback: false,
});

const BLOCKED_DEVICE_STATES = new Set(['tombstone', 'foreign', 'broken', 'orphaned']);
const VALID_PLAN_IDS = new Set(['free', 'pro', 'max']);
const VALID_MACHINE_SIZES = new Set(['s_1c2g', 'm_2c4g']);

/**
 * Normalize `deviceState` from either `cloud-runtime.js` object or string fallback.
 * @param {unknown} raw
 * @param {Record<string, any>} [prev]
 */
export function normalizeDeviceState(raw, prev) {
  if (typeof raw === 'string' && raw) {
    return {
      state: raw,
      reason: null,
      canConnect: raw === 'active',
      deviceId: prev?.deviceId || null,
      foreignUserId: null,
      minClientVersion: null,
    };
  }
  if (raw && typeof raw === 'object') {
    const rec = /** @type {Record<string, any>} */ (raw);
    const name = typeof rec.state === 'string' && rec.state ? rec.state : 'unpaired';
    return {
      state: name,
      reason: typeof rec.reason === 'string' ? rec.reason : null,
      canConnect: typeof rec.canConnect === 'boolean' ? rec.canConnect : name === 'active',
      deviceId: typeof rec.deviceId === 'string' ? rec.deviceId : null,
      foreignUserId: typeof rec.foreignUserId === 'string' ? rec.foreignUserId : null,
      minClientVersion: typeof rec.minClientVersion === 'string' ? rec.minClientVersion : null,
    };
  }
  return prev || {
    state: 'unpaired',
    reason: null,
    canConnect: false,
    deviceId: null,
    foreignUserId: null,
    minClientVersion: null,
  };
}

/**
 * Normalize `trustMode` from either `cloud-runtime.js` object or string fallback.
 * @param {unknown} raw
 * @param {Record<string, any>} [prev]
 */
function normalizeTrustMode(raw, prev) {
  if (typeof raw === 'string' && raw) {
    return {
      mode: raw,
      effectiveMode: raw,
      sealIntact: true,
      tamperDetected: false,
      keychainUnavailable: false,
      lockedToEnforce: false,
      canDowngrade: true,
      canIssueStandingGrant: true,
      reason: null,
    };
  }
  if (raw && typeof raw === 'object') {
    const rec = /** @type {Record<string, any>} */ (raw);
    const mode = typeof rec.mode === 'string' && rec.mode ? rec.mode : 'enforce';
    const effectiveMode = typeof rec.effectiveMode === 'string' && rec.effectiveMode ? rec.effectiveMode : mode;
    const lockedToEnforce = Boolean(rec.lockedToEnforce);
    return {
      mode,
      effectiveMode,
      sealIntact: typeof rec.sealIntact === 'boolean' ? rec.sealIntact : true,
      tamperDetected: Boolean(rec.tamperDetected),
      keychainUnavailable: Boolean(rec.keychainUnavailable),
      lockedToEnforce,
      canDowngrade: typeof rec.canDowngrade === 'boolean' ? rec.canDowngrade : !lockedToEnforce,
      canIssueStandingGrant: typeof rec.canIssueStandingGrant === 'boolean' ? rec.canIssueStandingGrant : !lockedToEnforce,
      reason: typeof rec.reason === 'string' ? rec.reason : null,
    };
  }
  return prev || {
    mode: 'enforce',
    effectiveMode: 'enforce',
    sealIntact: true,
    tamperDetected: false,
    keychainUnavailable: false,
    lockedToEnforce: false,
    canDowngrade: true,
    canIssueStandingGrant: true,
    reason: null,
  };
}

/**
 * Extract state string name from normalized or raw `deviceState`.
 * @param {Record<string, any>} state
 * @returns {string}
 */
export function deviceStateNameOf(state) {
  const ds = state?.deviceState;
  if (typeof ds === 'string' && ds) return ds;
  if (ds && typeof ds.state === 'string' && ds.state) return ds.state;
  return 'unpaired';
}

/**
 * Determine whether the device state must block cloud backend routing/connections.
 * @param {Record<string, any>} state
 * @returns {boolean}
 */
export function isDeviceBlocked(state) {
  const name = deviceStateNameOf(state);
  if (BLOCKED_DEVICE_STATES.has(name)) return true;
  if (state?.deviceState && typeof state.deviceState === 'object' && state.deviceState.canConnect === false) {
    return true;
  }
  return false;
}

function normalizeProviderEntry(item) {
  if (typeof item === 'string') {
    const id = item.trim();
    return id ? { id, name: id, kind: id } : null;
  }
  if (!item || typeof item !== 'object') return null;
  const id = String(item.id || item.provider || '').trim();
  if (!id) return null;
  const kind = item.kind ? String(item.kind) : id;
  const name = item.name ? String(item.name) : id;
  const startUrl = typeof item.startUrl === 'string' ? item.startUrl : undefined;
  return { id, name, kind, ...(startUrl ? { startUrl } : {}) };
}

/**
 * Normalize third-party OAuth providers returned by `window.shell.cloud.listAuthProviders`.
 * @param {unknown} raw
 * @returns {Array<{ id: string, name: string, kind: string, startUrl?: string }>}
 */
export function extractAuthProviders(raw) {
  if (!raw) return [];
  const root = typeof raw === 'object' && !Array.isArray(raw) && 'data' in /** @type {any} */ (raw)
    ? /** @type {any} */ (raw).data
    : raw;
  const list = Array.isArray(root) ? root : (root?.providers || root?.items || []);
  if (!Array.isArray(list)) return [];
  /** @type {Array<{ id: string, name: string, kind: string, startUrl?: string }>} */
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const entry = normalizeProviderEntry(item);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    out.push(entry);
  }
  return out;
}

function firstNonEmptyString(values, fallback) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return fallback;
}

function normalizeLedgerEntry(entry, idx) {
  const rec = entry && typeof entry === 'object' ? entry : {};
  const id = firstNonEmptyString([String(rec.id || ''), String(rec.entryId || '')], String(idx));
  const kind = firstNonEmptyString([rec.kind, rec.type], 'usage');
  const description = firstNonEmptyString([rec.description, rec.note, rec.reason, kind], '');
  const amountCents = Number.isFinite(Number(rec.amountCents)) ? Number(rec.amountCents) : 0;
  const createdAtMs = Number.isFinite(Number(rec.createdAtMs)) ? Number(rec.createdAtMs) : null;
  return { id, kind, amountCents, description, createdAtMs };
}

function pickLedgerList(root) {
  for (const cand of [root.ledger, root.items, root.ledgerItems, root.entries]) {
    if (Array.isArray(cand)) return cand;
  }
  return [];
}

function nullableFiniteNum(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function nonNegNum(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, num) : fallback;
}

/**
 * Normalize a SpaceSummary record while preserving `sandboxMachineSize`.
 * @param {unknown} space
 */
function normalizeSpaceEntry(space) {
  if (!space || typeof space !== 'object') return space;
  const rec = /** @type {Record<string, any>} */ (space);
  const rawSize = typeof rec.sandboxMachineSize === 'string' ? rec.sandboxMachineSize.trim() : '';
  const sandboxMachineSize = rawSize === 'm_2c4g' ? 'm_2c4g' : 's_1c2g';
  return {
    ...rec,
    sandboxMachineSize,
    sandboxConfigAllowed: typeof rec.sandboxConfigAllowed === 'boolean' ? rec.sandboxConfigAllowed : null,
  };
}

function authContextOf(s) {
  const userId = s?.user?.id || s?.user?.userId || s?.user?.email || '';
  return {
    signedIn: Boolean(s?.signedIn),
    serverOrigin: String(s?.serverOrigin || ''),
    userId: String(userId),
    activeSpaceId: String(s?.activeSpaceId || ''),
  };
}

function sameAuthContext(a, b, { checkSpace = true } = {}) {
  if (a.signedIn !== b.signedIn) return false;
  if (a.serverOrigin !== b.serverOrigin) return false;
  if (a.userId !== b.userId) return false;
  if (checkSpace && a.activeSpaceId !== b.activeSpaceId) return false;
  return true;
}

/**
 * Normalize optional subscription summary payload returned on billing account / redeem calls.
 * Returns `null` when absent so older servers remain fully backward compatible.
 * @param {unknown} raw
 * @returns {Record<string, any> | null}
 */
export function normalizeSubscriptionSummary(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rec = /** @type {Record<string, any>} */ (raw);
  const rawPlan = typeof rec.planId === 'string' ? rec.planId.trim().toLowerCase() : 'free';
  const planId = VALID_PLAN_IDS.has(rawPlan) ? rawPlan : 'free';
  const defaultPlanName = planId === 'max' ? 'Max' : (planId === 'pro' ? 'Pro' : 'Free');
  const includedComputeMinutes = nonNegNum(rec.includedComputeMinutes, 0);
  const usedComputeMinutes = nonNegNum(rec.usedComputeMinutes, 0);
  const remainingComputeMinutes = rec.remainingComputeMinutes !== undefined && rec.remainingComputeMinutes !== null
    ? nonNegNum(rec.remainingComputeMinutes, 0)
    : Math.max(0, includedComputeMinutes - usedComputeMinutes);
  const allowedMachineSizes = Array.isArray(rec.allowedMachineSizes)
    ? rec.allowedMachineSizes.filter((s) => typeof s === 'string' && VALID_MACHINE_SIZES.has(s))
    : (planId === 'free' ? [] : ['s_1c2g', 'm_2c4g']);
  const rawDefaultSize = typeof rec.defaultMachineSize === 'string' ? rec.defaultMachineSize.trim() : '';
  const defaultMachineSize = VALID_MACHINE_SIZES.has(rawDefaultSize)
    ? rawDefaultSize
    : (allowedMachineSizes[0] || null);
  const defaultMaxCreds = planId === 'max' ? 500 : (planId === 'pro' ? 100 : 10);

  return {
    subscriptionId: typeof rec.subscriptionId === 'string' ? rec.subscriptionId : null,
    ownerUserId: typeof rec.ownerUserId === 'string' ? rec.ownerUserId : null,
    planId,
    planName: firstNonEmptyString([rec.planName], defaultPlanName),
    status: firstNonEmptyString([rec.status], 'active'),
    billingCycle: firstNonEmptyString([rec.billingCycle], 'monthly'),
    source: firstNonEmptyString([rec.source], 'default'),
    includedComputeMinutes,
    usedComputeMinutes,
    remainingComputeMinutes,
    currentPeriodStartMs: nullableFiniteNum(rec.currentPeriodStartMs),
    currentPeriodEndMs: nullableFiniteNum(rec.currentPeriodEndMs),
    activeSandboxes: nonNegNum(rec.activeSandboxes, 0),
    maxConcurrentSandboxes: nonNegNum(rec.maxConcurrentSandboxes, 0),
    allowedMachineSizes,
    defaultMachineSize,
    sandboxDiskGb: nonNegNum(rec.sandboxDiskGb, 0),
    bundleStorageGb: nonNegNum(rec.bundleStorageGb, 0),
    allowCloudSandbox: typeof rec.allowCloudSandbox === 'boolean' ? rec.allowCloudSandbox : planId !== 'free',
    allowHandoff: typeof rec.allowHandoff === 'boolean' ? rec.allowHandoff : planId !== 'free',
    allowBundleSync: typeof rec.allowBundleSync === 'boolean' ? rec.allowBundleSync : planId !== 'free',
    maxSyncedCredentials: nonNegNum(rec.maxSyncedCredentials, defaultMaxCreds),
    enforcementEnabled: Boolean(rec.enforcementEnabled),
  };
}

/**
 * Normalize billing summary returned by `window.shell.cloud.getBillingSummary`.
 * @param {unknown} raw
 * @returns {Record<string, any> | null}
 */
export function normalizeBillingSummary(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const root = /** @type {Record<string, any>} */ ('data' in raw && raw.data && typeof raw.data === 'object' ? raw.data : raw);
  if (root.ok === false) return null;
  const account = root.account && typeof root.account === 'object' ? root.account : root;
  const numOrNull = (v) => nullableFiniteNum(v);
  const currency = firstNonEmptyString([account.currency], 'USD').toUpperCase();
  const status = firstNonEmptyString([account.status], 'active');
  const subscription = normalizeSubscriptionSummary(root.subscription ?? account.subscription ?? null);
  return {
    loaded: true,
    balanceCents: numOrNull(account.balanceCents ?? account.balance),
    currency,
    quotaLimitCents: account.quotaLimitCents === null ? null : numOrNull(account.quotaLimitCents ?? account.quotaCents),
    usedThisPeriodCents: numOrNull(account.usedThisPeriodCents ?? account.usedCents),
    status,
    subscription,
    ledger: pickLedgerList(root).map(normalizeLedgerEntry),
  };
}

/**
 * Create a baseline empty cloud UI state (zero side effects for signed-out / web).
 * @returns {Record<string, any>}
 */
function createEmptyCloudState() {
  return {
    available: false,
    loaded: false,
    signedIn: false,
    signInPending: false,
    authorizeUrl: null,
    officialAvailable: false,
    serverOrigin: '',
    serverMode: 'self-hosted',
    serverInfo: null,
    authProviders: [],
    user: null,
    activeSpaceId: '',
    spaces: [],
    deviceState: normalizeDeviceState('unpaired'),
    trustMode: normalizeTrustMode('enforce'),
    standingGrants: [],
    tunnelConnected: false,
    activeTunnelTasks: [],
    proxyBaseUrl: null,
    localDevices: [],
    serverDevices: [],
    devices: [],
    syncedCredentials: [],
    routingPolicy: { tierOrder: [...DEFAULT_ROUTING_POLICY.tierOrder], blockServerFallback: false },
    billingSummary: null,
    lastBundleMigration: null,
    executionTarget: 'local',
    sessionTargets: {},
    busy: false,
    error: '',
    notice: '',
  };
}

/**
 * Translate raw backend/IPC error codes into concise user-facing text.
 * @param {unknown} raw
 * @returns {string}
 */
function formatCloudErrorMessage(raw) {
  const msg = raw instanceof Error ? raw.message : String(raw || '').trim();
  if (!msg) return '';
  if (/SERVER_ORIGIN_REQUIRED|Please.*serverOrigin|填写服务器地址/i.test(msg)) {
    return '请先填写合法的服务器地址（例如 http://IP:8790）';
  }
  if (/SERVER_UNREACHABLE|fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|timeout|aborted/i.test(msg)) {
    return '无法连接服务器，请检查服务器地址或网络连通性';
  }
  if (/OFFICIAL_CLOUD_UNAVAILABLE/i.test(msg)) {
    return '当前未配置官方云服务，请使用自建服务器';
  }
  if (/OAUTH_UNAVAILABLE/i.test(msg)) {
    return '当前服务器未开启浏览器授权，请使用邮箱与密码登录';
  }
  if (/OAUTH_CANCELLED/i.test(msg)) {
    return '';
  }
  if (/OAUTH_TIMEOUT/i.test(msg)) {
    return '浏览器授权超时，请重新发起登录';
  }
  if (/AUTH_INVALID_CREDENTIALS|Invalid credentials/i.test(msg)) {
    return '账号或密码错误';
  }
  if (/USER_ALREADY_EXISTS|already exists|already registered/i.test(msg)) {
    return '该邮箱或用户名已注册，请直接登录';
  }
  if (/VALIDATION_ERROR.*(http|origin|url)/i.test(msg)) {
    return '服务器地址格式无效，请以 http:// 或 https:// 开头';
  }
  if (/^SUBSCRIPTION_REQUIRED(?::\s*)?$/i.test(msg)) {
    return '当前订阅方案不支持云端沙箱，请先兑换或升级至 Pro / Max 方案';
  }
  if (/^PLAN_LIMIT_EXCEEDED(?::\s*)?$/i.test(msg)) {
    return '已超出当前订阅方案限额，请调整配置或升级方案';
  }
  return msg.replace(/^[A-Z][A-Z0-9_]+:\s*/, '');
}

/**
 * Resolve `window.shell.cloud` without throwing in headless or browser-only runs.
 * @param {any} [explicitBridge]
 * @returns {any | null}
 */
export function resolveCloudBridge(explicitBridge) {
  if (explicitBridge && typeof explicitBridge.getState === 'function') {
    return explicitBridge;
  }
  const win = typeof globalThis !== 'undefined' ? /** @type {any} */ (globalThis).window || globalThis : null;
  const candidate = win && win.shell && win.shell.cloud ? win.shell.cloud : null;
  if (candidate && typeof candidate.getState === 'function') {
    return candidate;
  }
  return null;
}

/**
 * Normalize a routing policy object (`tierOrder`, `blockServerFallback`) into a UI preset key.
 * @param {unknown} policy
 * @returns {string}
 */
export function routingPresetOf(policy) {
  if (policy && typeof policy === 'object') {
    const rec = /** @type {{ tierOrder?: unknown, order?: unknown, blockServerFallback?: unknown }} */ (policy);
    const list = Array.isArray(rec.tierOrder) ? rec.tierOrder : (Array.isArray(rec.order) ? rec.order : null);
    if (list) {
      if (list[0] === 'personal' && rec.blockServerFallback === true) return 'personal-no-fallback';
      if (list[0] === 'space') return 'space-first';
      if (list[0] === 'server_default' || list[0] === 'server-default') return 'server-first';
    }
  }
  return 'personal-first';
}

/**
 * Build structured 3-tier routing policy aligned with `credential-broker.js` (`normalizeRoutingPolicy`).
 * @param {string} preset
 * @returns {{ tierOrder: Array<'personal' | 'space' | 'server_default'>, blockServerFallback: boolean }}
 */
export function buildRoutingPolicy(preset) {
  if (preset === 'space-first') {
    return { tierOrder: ['space', 'personal', 'server_default'], blockServerFallback: false };
  }
  if (preset === 'server-first') {
    return { tierOrder: ['server_default', 'personal', 'space'], blockServerFallback: false };
  }
  if (preset === 'personal-no-fallback') {
    return { tierOrder: ['personal', 'space', 'server_default'], blockServerFallback: true };
  }
  return { tierOrder: ['personal', 'space', 'server_default'], blockServerFallback: false };
}

function deviceKeyOf(dev) {
  if (!dev || typeof dev !== 'object') return '';
  return dev.deviceId || dev.id || '';
}

function mergeDeviceEntry(prev, loc, id) {
  return {
    ...(prev || {}),
    ...loc,
    name: prev?.name || loc.name || id,
    platform: prev?.platform || loc.platform,
  };
}

/**
 * Merge `{ localDevices, serverDevices }` into one normalized deduplicated device list.
 * @param {any} devRes
 * @returns {{ localDevices: any[], serverDevices: any[], merged: any[] }}
 */
function mergeDevicesResponse(devRes) {
  if (Array.isArray(devRes)) {
    return { localDevices: [], serverDevices: devRes, merged: devRes };
  }
  if (!devRes || typeof devRes !== 'object') {
    return { localDevices: [], serverDevices: [], merged: [] };
  }
  const localDevices = Array.isArray(devRes.localDevices) ? devRes.localDevices : [];
  const serverDevices = Array.isArray(devRes.serverDevices)
    ? devRes.serverDevices
    : (Array.isArray(devRes.devices) ? devRes.devices : []);
  const byId = new Map();
  for (const srv of serverDevices) {
    const id = deviceKeyOf(srv);
    if (id) byId.set(id, { ...srv });
  }
  for (const loc of localDevices) {
    const id = deviceKeyOf(loc);
    if (id) byId.set(id, mergeDeviceEntry(byId.get(id), loc, id));
  }
  const merged = byId.size > 0 ? Array.from(byId.values()) : [...serverDevices, ...localDevices];
  return { localDevices, serverDevices, merged };
}

function pickServerMode(src, prevMode) {
  if (src.serverMode === 'self-hosted' || src.serverMode === 'official') return src.serverMode;
  return prevMode;
}

function resetSignedOutFields(next) {
  next.localDevices = [];
  next.serverDevices = [];
  next.devices = [];
  next.syncedCredentials = [];
  next.billingSummary = null;
  next.executionTarget = 'local';
}

/**
 * Normalize partial state patches returned by `window.shell.cloud`.
 * @param {Record<string, any>} prev
 * @param {unknown} raw
 * @returns {Record<string, any>}
 */
function mergeCloudState(prev, raw) {
  if (!raw || typeof raw !== 'object') return prev;
  const src = /** @type {Record<string, any>} */ (raw);
  const signedIn = Boolean(src.signedIn);
  const fallbackArr = (val, keep) => (Array.isArray(val) ? val : keep);
  const proxyRaw = typeof src.proxyBaseUrl === 'string' ? src.proxyBaseUrl.trim() : '';
  const nextSignInPending = typeof src.signInPending === 'boolean' ? src.signInPending : (signedIn ? false : prev.signInPending);
  const next = {
    ...prev,
    available: true,
    loaded: true,
    signedIn,
    signInPending: nextSignInPending,
    authorizeUrl: nextSignInPending
      ? (typeof src.authorizeUrl === 'string' && src.authorizeUrl.trim()
        ? src.authorizeUrl.trim()
        : (src.authorizeUrl === null ? null : prev.authorizeUrl))
      : null,
    officialAvailable: typeof src.officialAvailable === 'boolean' ? src.officialAvailable : prev.officialAvailable,
    serverOrigin: typeof src.serverOrigin === 'string' ? src.serverOrigin : prev.serverOrigin,
    serverMode: pickServerMode(src, prev.serverMode),
    serverInfo: src.serverInfo !== undefined ? src.serverInfo : prev.serverInfo,
    user: src.user !== undefined ? src.user : (signedIn ? prev.user : null),
    activeSpaceId: typeof src.activeSpaceId === 'string' ? src.activeSpaceId : (signedIn ? prev.activeSpaceId : ''),
    spaces: Array.isArray(src.spaces)
      ? src.spaces.map(normalizeSpaceEntry)
      : (signedIn ? (prev.spaces || []).map(normalizeSpaceEntry) : []),
    deviceState: src.deviceState !== undefined
      ? normalizeDeviceState(src.deviceState, prev.deviceState)
      : (signedIn ? prev.deviceState : normalizeDeviceState('signed-out')),
    trustMode: src.trustMode !== undefined ? normalizeTrustMode(src.trustMode, prev.trustMode) : prev.trustMode,
    standingGrants: fallbackArr(src.standingGrants, prev.standingGrants),
    tunnelConnected: typeof src.tunnelConnected === 'boolean' ? src.tunnelConnected : (signedIn ? prev.tunnelConnected : false),
    activeTunnelTasks: fallbackArr(src.activeTunnelTasks, signedIn ? prev.activeTunnelTasks : []),
    proxyBaseUrl: proxyRaw || null,
  };
  if (!next.signedIn) {
    resetSignedOutFields(next);
    return next;
  }
  const prevCtx = authContextOf(prev);
  const nextCtx = authContextOf(next);
  if (prevCtx.signedIn && !sameAuthContext(prevCtx, nextCtx)) {
    next.billingSummary = null;
    next.localDevices = [];
    next.serverDevices = [];
    next.devices = [];
    next.syncedCredentials = [];
  }
  return next;
}

/**
 * Create a subscribable client store around `window.shell.cloud`.
 * Safe in signed-out desktop and pure local `dsh web` environments.
 * @param {{ cloudApi?: any }} [options]
 */
export function createCloudStore(options = {}) {
  const bridge = resolveCloudBridge(options.cloudApi);
  let state = {
    ...createEmptyCloudState(),
    available: Boolean(bridge),
  };
  /** @type {Set<() => void>} */
  const listeners = new Set();
  /** @type {(() => void) | null} */
  let offStateChanged = null;
  let started = false;
  let refreshGen = 0;
  let billingGen = 0;
  let redeemGen = 0;
  let sandboxConfigGen = 0;
  let bridgeOpGen = 0;

  const emit = () => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  /** @param {(prev: Record<string, any>) => Record<string, any>} updater */
  const setState = (updater) => {
    const next = updater(state);
    if (next === state) return;
    state = next;
    emit();
  };

  const getSnapshot = () => state;

  /** @param {() => void} listener */
  const subscribe = (listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };

  const bumpScopedEpochs = () => {
    billingGen += 1;
    redeemGen += 1;
    sandboxConfigGen += 1;
  };

  const applySignedInResponses = (base, devRes, credRes, billRes) => {
    let updated = base;
    if (devRes) {
      const { localDevices, serverDevices, merged } = mergeDevicesResponse(devRes);
      updated = { ...updated, localDevices, serverDevices, devices: merged };
    }
    if (credRes) {
      const items = credRes.items || credRes.credentials || (Array.isArray(credRes) ? credRes : null);
      if (Array.isArray(items)) updated = { ...updated, syncedCredentials: items };
      if (credRes.routingPolicy) updated = { ...updated, routingPolicy: credRes.routingPolicy };
    }
    const normalizedBill = normalizeBillingSummary(billRes);
    return normalizedBill ? { ...updated, billingSummary: normalizedBill } : updated;
  };

  const refreshDetails = async () => {
    if (!bridge) return state;
    const gen = ++refreshGen;
    try {
      const nextRaw = await bridge.getState();
      if (gen !== refreshGen) return state;
      const prevCtx = authContextOf(state);
      const immediateState = mergeCloudState(state, nextRaw);
      const detailCtx = authContextOf(immediateState);
      if (!sameAuthContext(prevCtx, detailCtx)) bumpScopedEpochs();
      setState(() => immediateState);
      if (immediateState.signedIn) {
        const arg = immediateState.activeSpaceId ? { spaceId: immediateState.activeSpaceId } : undefined;
        const call = (fn) => (typeof fn === 'function' ? fn(arg).catch(() => null) : null);
        const bGen = ++billingGen;
        const [devRes, credRes, billRes] = await Promise.all([
          call(bridge.listDevices),
          call(bridge.listSyncedCredentials),
          call(bridge.getBillingSummary),
        ]);
        if (gen !== refreshGen || !sameAuthContext(detailCtx, authContextOf(state))) return state;
        const effectiveBillRes = bGen === billingGen ? billRes : null;
        setState((prev) => applySignedInResponses(prev, devRes, credRes, effectiveBillRes));
      } else if (typeof bridge.listAuthProviders === 'function') {
        const opts = immediateState.serverOrigin ? { serverOrigin: immediateState.serverOrigin } : undefined;
        const provRes = await bridge.listAuthProviders(opts).catch(() => null);
        if (gen !== refreshGen || !sameAuthContext(detailCtx, authContextOf(state), { checkSpace: false })) return state;
        if (provRes) {
          setState((prev) => ({ ...prev, authProviders: extractAuthProviders(provRes) }));
        }
      }
      return state;
    } catch (err) {
      if (gen !== refreshGen) return state;
      const message = formatCloudErrorMessage(err);
      setState((prev) => ({ ...prev, error: message }));
      return state;
    }
  };

  /**
   * Invoke a bridge method safely, always returning structured `{ ok, ... }` on failure.
   * Guards against stale async completions across session/space switches and overlapping calls.
   * @param {string} method
   * @param {any[]} args
   * @param {(res: any) => void} [onSuccess]
   * @param {(message: string) => void} [onFailure]
   * @param {{ requireSameSession?: boolean, requireSameSpace?: boolean, isCurrentEpoch?: () => boolean }} [callOpts]
   */
  const runBridgeCall = async (method, args = [], onSuccess, onFailure, callOpts = {}) => {
    if (!bridge || typeof bridge[method] !== 'function') {
      return { ok: false, error: `${method} unavailable` };
    }
    const opId = ++bridgeOpGen;
    const startCtx = authContextOf(state);
    const requireSameSession = Boolean(callOpts.requireSameSession);
    const requireSameSpace = Boolean(callOpts.requireSameSpace);
    const isStaleCall = () => {
      if (typeof callOpts.isCurrentEpoch === 'function' && !callOpts.isCurrentEpoch()) return true;
      if (requireSameSession && !sameAuthContext(startCtx, authContextOf(state), { checkSpace: requireSameSpace })) {
        return true;
      }
      return false;
    };
    const clearBusyIfCurrent = (patch = {}) => {
      if (opId !== bridgeOpGen) return;
      setState((prev) => ({ ...prev, ...patch, busy: false }));
    };

    setState((prev) => ({ ...prev, busy: true, error: '', notice: '' }));
    try {
      const result = await bridge[method](...args);
      if (isStaleCall()) {
        clearBusyIfCurrent();
        return { ok: false, stale: true, error: '' };
      }
      if (result && typeof result === 'object' && result.ok === false) {
        const rawMsg = typeof result.error === 'string'
          ? result.error
          : (result.error?.message || `${method} failed`);
        const message = formatCloudErrorMessage(rawMsg);
        if (onFailure && message) onFailure(message);
        if (opId === bridgeOpGen) {
          setState((prev) => ({ ...prev, busy: false, error: message }));
        }
        return { ok: false, error: message, raw: result };
      }
      if (onSuccess) onSuccess(result);
      await refreshDetails();
      if (isStaleCall()) {
        clearBusyIfCurrent();
        return { ok: false, stale: true, error: '' };
      }
      clearBusyIfCurrent();
      return result !== undefined && result !== null ? { ok: true, result } : { ok: true };
    } catch (err) {
      if (isStaleCall()) {
        clearBusyIfCurrent();
        return { ok: false, stale: true, error: '' };
      }
      const message = formatCloudErrorMessage(err);
      if (onFailure && message) onFailure(message);
      if (opId === bridgeOpGen) {
        setState((prev) => ({ ...prev, busy: false, error: message }));
      }
      return { ok: false, error: message };
    }
  };

  const listAuthProviders = async (opts) => {
    if (!bridge || typeof bridge.listAuthProviders !== 'function') {
      return { ok: false, providers: [] };
    }
    try {
      const res = await bridge.listAuthProviders(opts);
      const providers = extractAuthProviders(res);
      setState((prev) => ({ ...prev, authProviders: providers }));
      return { ok: true, providers };
    } catch {
      return { ok: false, providers: state.authProviders || [] };
    }
  };

  const getBillingSummary = async (opts) => {
    if (!bridge || typeof bridge.getBillingSummary !== 'function') {
      return { ok: false, error: 'getBillingSummary unavailable' };
    }
    const reqId = ++billingGen;
    const startCtx = authContextOf(state);
    const effectiveOpts = opts?.spaceId
      ? opts
      : (startCtx.activeSpaceId ? { ...(opts || {}), spaceId: startCtx.activeSpaceId } : opts);
    const requestedSpaceId = typeof effectiveOpts?.spaceId === 'string' ? effectiveOpts.spaceId.trim() : '';
    const isStaleBilling = () => {
      if (reqId !== billingGen) return true;
      const curCtx = authContextOf(state);
      if (!sameAuthContext(startCtx, curCtx, { checkSpace: false })) return true;
      if (requestedSpaceId && curCtx.activeSpaceId && requestedSpaceId !== curCtx.activeSpaceId) return true;
      return false;
    };
    try {
      const res = await bridge.getBillingSummary(effectiveOpts);
      if (isStaleBilling()) return { ok: false, stale: true, error: '' };
      const summary = normalizeBillingSummary(res);
      if (!summary) {
        const message = typeof res?.error === 'string' ? res.error : (res?.error?.message || 'getBillingSummary failed');
        return { ok: false, error: message };
      }
      setState((prev) => ({ ...prev, billingSummary: summary }));
      return { ok: true, summary };
    } catch (err) {
      if (isStaleBilling()) return { ok: false, stale: true, error: '' };
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };

  const start = async () => {
    if (started || !bridge) return state;
    started = true;
    if (typeof bridge.onStateChanged === 'function') {
      const unsub = bridge.onStateChanged((nextRaw) => {
        const prevCtx = authContextOf(state);
        const nextState = mergeCloudState(state, nextRaw);
        const nextCtx = authContextOf(nextState);
        if (!sameAuthContext(prevCtx, nextCtx)) bumpScopedEpochs();
        setState(() => nextState);
        void refreshDetails();
      });
      offStateChanged = typeof unsub === 'function' ? unsub : null;
    }
    return refreshDetails();
  };

  const dispose = () => {
    refreshGen += 1;
    billingGen += 1;
    redeemGen += 1;
    sandboxConfigGen += 1;
    bridgeOpGen += 1;
    started = false;
    if (offStateChanged) {
      offStateChanged();
      offStateChanged = null;
    }
    listeners.clear();
  };

  /** @param {'local' | 'cloud-sandbox' | 'cloud-local-target'} target */
  const setExecutionTarget = (target) => {
    const valid = EXECUTION_TARGETS.includes(target) ? target : 'local';
    setState((prev) => ({ ...prev, executionTarget: valid }));
  };

  /**
   * Record execution mode metadata for a virtual or local session id.
   * @param {string} sessionId
   * @param {'cloud-local-target' | 'cloud-sandbox' | 'local'} mode
   */
  const recordSessionTarget = (sessionId, mode) => {
    if (!sessionId) return;
    setState((prev) => ({
      ...prev,
      sessionTargets: { ...prev.sessionTargets, [sessionId]: mode },
    }));
  };

  const clearFeedback = () => setState((prev) => ({ ...prev, error: '', notice: '' }));

  return {
    isAvailable: () => Boolean(bridge),
    getSnapshot,
    subscribe,
    start,
    dispose,
    refreshDetails,
    clearFeedback,
    setExecutionTarget,
    recordSessionTarget,
    setServer: (payload) => runBridgeCall('setServer', [payload], (res) => {
      if (res && typeof res === 'object') {
        const prevCtx = authContextOf(state);
        const nextState = mergeCloudState(state, res);
        if (!sameAuthContext(prevCtx, authContextOf(nextState))) bumpScopedEpochs();
        setState(() => nextState);
      }
    }),
    listAuthProviders,
    signInOAuth: (opts) => runBridgeCall('signInOAuth', opts ? [opts] : []),
    cancelSignIn: async () => {
      setState((prev) => ({ ...prev, busy: false, signInPending: false, authorizeUrl: null, error: '' }));
      if (bridge && typeof bridge.cancelSignIn === 'function') {
        await bridge.cancelSignIn().catch(() => null);
      }
      await refreshDetails();
      return { ok: true };
    },
    openExternalUrl: (rawUrl) => {
      if (typeof rawUrl !== 'string') return;
      const target = rawUrl.trim();
      if (!/^https?:\/\//i.test(target)) return;
      const win = typeof globalThis !== 'undefined' ? /** @type {any} */ (globalThis).window || globalThis : null;
      if (typeof win?.shell?.openExternal === 'function') {
        void win.shell.openExternal(target).catch(() => {});
        return;
      }
      win?.open?.(target, '_blank', 'noopener,noreferrer');
    },
    signInExternalOAuth: (payload) => runBridgeCall('signInExternalOAuth', [payload]),
    signInPassword: (payload) => runBridgeCall('signInPassword', [payload]),
    signOut: () => runBridgeCall('signOut', [], () => {
      setState((prev) => mergeCloudState(prev, {
        signedIn: false,
        user: null,
        activeSpaceId: '',
        spaces: [],
        deviceState: normalizeDeviceState('signed-out'),
        proxyBaseUrl: null,
      }));
    }),
    confirmForeignDevice: (payload) => runBridgeCall('confirmForeignDevice', [payload]),
    listDevices: (opts) => runBridgeCall('listDevices', opts ? [opts] : []),
    revokeDevice: (payload) => runBridgeCall('revokeDevice', [{
      deviceId: payload.deviceId,
      reason: payload.reason === 'second-factor' ? 'second-factor' : 'revoked',
    }]),
    setTrustMode: (payload) => runBridgeCall('setTrustMode', [payload], (res) => {
      if (res?.trustMode) setState((prev) => ({ ...prev, trustMode: normalizeTrustMode(res.trustMode, prev.trustMode) }));
    }),
    grantStanding: (payload) => runBridgeCall('grantStanding', [payload]),
    revokeStanding: (payload) => runBridgeCall('revokeStanding', [payload]),
    listSyncedCredentials: (opts) => runBridgeCall('listSyncedCredentials', opts ? [opts] : []),
    setCredentialSync: (payload) => runBridgeCall('setCredentialSync', [{ ...payload, revokeUpstream: false }]),
    setModelRouting: (payload) => runBridgeCall('setModelRouting', [payload], (res) => {
      const nextPolicy = res?.tierOrder ? res : payload?.policy;
      if (nextPolicy) setState((prev) => ({ ...prev, routingPolicy: nextPolicy }));
    }),
    getBillingSummary,
    redeemSubscriptionCode: (payload) => {
      const reqId = ++redeemGen;
      const normalized = typeof payload === 'string'
        ? { code: payload.trim().toUpperCase() }
        : {
          code: String(payload?.code || '').trim().toUpperCase(),
          ...(typeof payload?.spaceId === 'string' && payload.spaceId.trim() ? { spaceId: payload.spaceId.trim() } : {}),
        };
      return runBridgeCall('redeemSubscriptionCode', [normalized], (res) => {
        const sub = normalizeSubscriptionSummary(res?.subscription);
        if (!sub) return;
        billingGen += 1;
        setState((prev) => {
          const activeSpaceId = typeof prev.activeSpaceId === 'string' ? prev.activeSpaceId.trim() : '';
          const currentUserId = String(prev?.user?.id || prev?.user?.userId || '').trim();
          const activeSpace = (prev.spaces || []).find((sp) => (sp?.spaceId || sp?.id) === activeSpaceId) || null;
          const ownerUserId = typeof activeSpace?.ownerUserId === 'string' ? activeSpace.ownerUserId.trim() : '';
          const appliesToActiveSpace = !activeSpaceId
            || (normalized.spaceId && normalized.spaceId === activeSpaceId)
            || Boolean(ownerUserId && currentUserId && ownerUserId === currentUserId);
          if (!appliesToActiveSpace) return prev;
          return {
            ...prev,
            billingSummary: prev.billingSummary
              ? { ...prev.billingSummary, subscription: sub }
              : {
                loaded: true,
                balanceCents: 0,
                currency: 'USD',
                quotaLimitCents: null,
                usedThisPeriodCents: 0,
                status: 'active',
                subscription: sub,
                ledger: [],
              },
          };
        });
      }, undefined, {
        requireSameSession: true,
        requireSameSpace: Boolean(normalized.spaceId),
        isCurrentEpoch: () => reqId === redeemGen,
      });
    },
    setSpaceSandboxConfig: (payload) => {
      const reqId = ++sandboxConfigGen;
      return runBridgeCall('setSpaceSandboxConfig', [payload], (res) => {
        const nextSpace = res?.space && typeof res.space === 'object' ? normalizeSpaceEntry(res.space) : null;
        const targetId = res?.spaceId || nextSpace?.id || nextSpace?.spaceId || payload?.spaceId;
        const nextSize = res?.sandboxMachineSize || nextSpace?.sandboxMachineSize || payload?.machineSize;
        if (targetId && (nextSize === 's_1c2g' || nextSize === 'm_2c4g')) {
          setState((prev) => ({
            ...prev,
            spaces: (prev.spaces || []).map((sp) => {
              const id = sp?.spaceId || sp?.id;
              return id === targetId ? normalizeSpaceEntry({ ...sp, ...(nextSpace || {}), sandboxMachineSize: nextSize }) : sp;
            }),
          }));
        }
      }, undefined, {
        requireSameSession: true,
        requireSameSpace: true,
        isCurrentEpoch: () => reqId === sandboxConfigGen,
      });
    },
    handoffToLocal: (payload) => runBridgeCall('handoffToLocal', [payload], () => {
      setState((prev) => ({ ...prev, notice: 'handoff-local-ok' }));
    }),
    handoffToCloud: (payload) => runBridgeCall('handoffToCloud', [payload], () => {
      setState((prev) => ({ ...prev, notice: 'handoff-cloud-ok' }));
    }),
    exportSessionToCloud: (payload) => runBridgeCall('exportSessionToCloud', [payload], (res) => {
      setState((prev) => ({
        ...prev,
        notice: 'bundle-export-ok',
        lastBundleMigration: { direction: 'export', ok: true, ...(res && typeof res === 'object' ? res : {}) },
      }));
    }, (error) => {
      setState((prev) => ({
        ...prev,
        lastBundleMigration: { direction: 'export', ok: false, error },
      }));
    }),
    importSessionFromCloud: (payload) => runBridgeCall('importSessionFromCloud', [payload], (res) => {
      setState((prev) => ({
        ...prev,
        notice: 'bundle-import-ok',
        lastBundleMigration: { direction: 'import', ok: true, ...(res && typeof res === 'object' ? res : {}) },
      }));
    }, (error) => {
      setState((prev) => ({
        ...prev,
        lastBundleMigration: { direction: 'import', ok: false, error },
      }));
    }),
  };
}
