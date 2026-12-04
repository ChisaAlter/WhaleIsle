/**
 * Pure normalization, validation, and error-formatting helpers for `cloud-store.js`.
 */

const EXECUTION_TARGETS = Object.freeze([
  'local',
  'cloud-sandbox',
  'cloud-local-target',
]);

const VALID_PLAN_IDS = new Set(['free', 'pro', 'max']);
const VALID_MACHINE_SIZES = new Set(['s_1c2g', 'm_2c4g']);
const OIDC_PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export const TRUST_MODES = Object.freeze(['enforce', 'observe', 'off']);

const DEFAULT_ROUTING_POLICY = Object.freeze({
  tierOrder: Object.freeze(['personal', 'space', 'server_default']),
  blockServerFallback: false,
});

const BLOCKED_DEVICE_STATES = new Set(['tombstone', 'foreign', 'broken', 'orphaned']);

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
export function normalizeTrustMode(raw, prev) {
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
 * Normalize a SpaceSummary record while preserving `sandboxMachineSize` and `sandboxConfigAllowed`.
 * @param {unknown} space
 */
export function normalizeSpaceEntry(space) {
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

/**
 * Extract auth/space context fingerprint used to detect cross-session or cross-space transitions.
 * @param {Record<string, any>} s
 */
export function authContextOf(s) {
  const userId = s?.user?.id || s?.user?.userId || s?.user?.email || '';
  return {
    signedIn: Boolean(s?.signedIn),
    serverOrigin: String(s?.serverOrigin || ''),
    userId: String(userId),
    activeSpaceId: String(s?.activeSpaceId || ''),
  };
}

/**
 * Compare two auth/space context fingerprints.
 * @param {ReturnType<typeof authContextOf>} a
 * @param {ReturnType<typeof authContextOf>} b
 * @param {{ checkSpace?: boolean }} [opts]
 */
export function sameAuthContext(a, b, { checkSpace = true } = {}) {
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
 * Normalize a federated linked-server entry while stripping any secret fields.
 * @param {unknown} raw
 * @returns {Record<string, any> | null}
 */
export function normalizeLinkedServerEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rec = /** @type {Record<string, any>} */ (raw);
  const id = typeof rec.id === 'string' ? rec.id.trim() : '';
  const name = typeof rec.name === 'string' ? rec.name.trim() : '';
  const serverOrigin = typeof rec.serverOrigin === 'string' ? rec.serverOrigin.trim().replace(/\/+$/, '') : '';
  const oidcClientId = typeof rec.oidcClientId === 'string' ? rec.oidcClientId.trim() : '';
  const redirectUri = typeof rec.redirectUri === 'string' ? rec.redirectUri.trim() : '';
  if (!id || !name || !serverOrigin || !oidcClientId || !redirectUri) return null;
  const rawProvider = typeof rec.oidcProviderId === 'string' && rec.oidcProviderId.trim() ? rec.oidcProviderId.trim() : 'wisle';
  const oidcProviderId = OIDC_PROVIDER_ID_RE.test(rawProvider) ? rawProvider : 'wisle';
  return {
    id,
    name,
    serverOrigin,
    serverId: typeof rec.serverId === 'string' && rec.serverId.trim() ? rec.serverId.trim() : null,
    oidcProviderId,
    oidcClientId,
    redirectUri,
    allowAnyWisleUser: Boolean(rec.allowAnyWisleUser),
    createdAtMs: nonNegNum(rec.createdAtMs, 0),
    updatedAtMs: nonNegNum(rec.updatedAtMs, 0),
    lastUsedAtMs: nullableFiniteNum(rec.lastUsedAtMs),
  };
}

/**
 * Normalize `{ enabled, oidcIssuer, cached, servers }` payload from `listLinkedServers`.
 * @param {unknown} raw
 * @returns {{ enabled: boolean, oidcIssuer: string, cached: boolean, servers: Array<Record<string, any>> } | null}
 */
export function normalizeLinkedServersPayload(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const root = /** @type {Record<string, any>} */ ('data' in raw && raw.data && typeof raw.data === 'object' ? raw.data : raw);
  if (root.ok === false) return null;
  if (!Array.isArray(root.servers)) return null;
  return {
    enabled: Boolean(root.enabled),
    oidcIssuer: typeof root.oidcIssuer === 'string' ? root.oidcIssuer.trim().replace(/\/+$/, '') : '',
    cached: Boolean(root.cached),
    servers: root.servers.map(normalizeLinkedServerEntry).filter(Boolean),
  };
}

/**
 * Create a baseline empty cloud UI state (zero side effects for signed-out / web).
 * @returns {Record<string, any>}
 */
export function createEmptyCloudState() {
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
    linkedServers: [],
    linkedServersEnabled: false,
    linkedServersCached: false,
    linkedServersIssuer: '',
    lastLinkedServerSecret: null,
    lastBundleMigration: null,
    executionTarget: 'local',
    targetDeviceId: '',
    sessionTargets: {},
    sessionTargetMeta: {},
    busy: false,
    error: '',
    notice: '',
  };
}

const CLOUD_ERROR_PATTERNS = [
  [/SERVER_ORIGIN_REQUIRED|Please.*serverOrigin|填写服务器地址/i, '请先填写合法的服务器地址（例如 http://IP:8790）'],
  [/OAUTH_CANCELLED|OAuth PKCE (manager disposed|flow cancelled)|OAuth sign-in cancelled|Sign-in superseded/i, ''],
  [/OAUTH_TIMEOUT|OAuth PKCE login timed out/i, '浏览器授权超时，请重新发起登录'],
  [/OAUTH_UNAVAILABLE/i, '当前服务器未开启浏览器授权，请使用邮箱与密码登录'],
  [/OFFICIAL_CLOUD_UNAVAILABLE/i, '当前未配置官方云服务，请使用自建服务器'],
  [/SERVER_UNREACHABLE|fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|timeout|aborted/i, '无法连接服务器，请检查服务器地址或网络连通性'],
  [/AUTH_INVALID_CREDENTIALS|Invalid credentials/i, '账号或密码错误'],
  [/USER_ALREADY_EXISTS|already exists|already registered/i, '该邮箱或用户名已注册，请直接登录'],
  [/VALIDATION_ERROR.*(http|origin|url)/i, '服务器地址格式无效，请以 http:// 或 https:// 开头'],
  [/^SUBSCRIPTION_REQUIRED(?::\s*)?$/i, '当前订阅方案不支持云端沙箱，请先兑换或升级至 Pro / Max 方案'],
  [/^PLAN_LIMIT_EXCEEDED(?::\s*)?$/i, '已超出当前订阅方案限额，请调整配置或升级方案'],
];

/**
 * Translate raw backend/IPC error codes into concise user-facing text.
 * @param {unknown} raw
 * @returns {string}
 */
export function formatCloudErrorMessage(raw) {
  if (raw && typeof raw === 'object' && 'code' in raw && /** @type {any} */ (raw).code === 'OAUTH_CANCELLED') {
    return '';
  }
  const msg = raw instanceof Error ? raw.message : String(raw || '').trim();
  if (!msg) return '';
  for (const [pattern, text] of CLOUD_ERROR_PATTERNS) {
    if (/** @type {RegExp} */ (pattern).test(msg)) return /** @type {string} */ (text);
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

/** @param {string} target */
export function normalizeExecutionTarget(target) {
  return EXECUTION_TARGETS.includes(target) ? target : 'local';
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
export function mergeDevicesResponse(devRes) {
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

/**
 * List remote devices routable for the active signed-in Space (`serverDevices` only,
 * excluding current device and historical `localDevices` pairings).
 * @param {Record<string, any> | null | undefined} state
 * @returns {any[]}
 */
export function getRoutableRemoteDevices(state) {
  if (!state || !state.signedIn) return [];
  const currentDeviceId = String(state.deviceState?.deviceId || '').trim();
  const serverDevices = Array.isArray(state.serverDevices) ? state.serverDevices : [];
  return serverDevices.filter((dev) => {
    if (!dev || dev.isCurrent || dev.current) return false;
    const devId = deviceKeyOf(dev);
    if (!devId) return false;
    if (currentDeviceId && devId === currentDeviceId) return false;
    return true;
  });
}

/**
 * Check whether an explicit `targetDeviceId` belongs to the active Space's routable devices.
 * @param {Record<string, any> | null | undefined} state
 * @param {unknown} targetDeviceId
 * @returns {boolean}
 */
export function isRoutableRemoteDevice(state, targetDeviceId) {
  const targetId = typeof targetDeviceId === 'string' ? targetDeviceId.trim() : '';
  if (!targetId) return false;
  return getRoutableRemoteDevices(state).some((dev) => deviceKeyOf(dev) === targetId);
}

function resolvePendingAuthPatch(prev, src, signedIn) {
  const signInPending = typeof src.signInPending === 'boolean'
    ? src.signInPending
    : (signedIn ? false : prev.signInPending);
  let authorizeUrl = null;
  if (signInPending) {
    if (typeof src.authorizeUrl === 'string' && src.authorizeUrl.trim()) {
      authorizeUrl = src.authorizeUrl.trim();
    } else if (src.authorizeUrl !== null) {
      authorizeUrl = prev.authorizeUrl;
    }
  }
  return { signInPending, authorizeUrl };
}

function resolveIdentityPatch(prev, src, signedIn) {
  const spaces = Array.isArray(src.spaces)
    ? src.spaces.map(normalizeSpaceEntry)
    : (signedIn ? (prev.spaces || []).map(normalizeSpaceEntry) : []);
  const activeSpaceId = typeof src.activeSpaceId === 'string' ? src.activeSpaceId : (signedIn ? prev.activeSpaceId : '');
  const deviceState = src.deviceState !== undefined
    ? normalizeDeviceState(src.deviceState, prev.deviceState)
    : (signedIn ? prev.deviceState : normalizeDeviceState('signed-out'));
  return {
    user: src.user !== undefined ? src.user : (signedIn ? prev.user : null),
    activeSpaceId,
    spaces,
    deviceState,
    tunnelConnected: typeof src.tunnelConnected === 'boolean' ? src.tunnelConnected : (signedIn ? prev.tunnelConnected : false),
    activeTunnelTasks: Array.isArray(src.activeTunnelTasks) ? src.activeTunnelTasks : (signedIn ? prev.activeTunnelTasks : []),
  };
}

function resetContextSwitchCaches(next) {
  next.billingSummary = null;
  next.localDevices = [];
  next.serverDevices = [];
  next.devices = [];
  next.syncedCredentials = [];
  next.executionTarget = 'local';
  next.targetDeviceId = '';
}

function resetAccountSwitchCaches(next) {
  next.linkedServers = [];
  next.linkedServersEnabled = false;
  next.linkedServersCached = false;
  next.linkedServersIssuer = '';
  next.lastLinkedServerSecret = null;
}

function resetSignedOutFields(next) {
  resetContextSwitchCaches(next);
  resetAccountSwitchCaches(next);
  next.executionTarget = 'local';
  next.targetDeviceId = '';
}

/**
 * Normalize partial state patches returned by `window.shell.cloud`.
 * @param {Record<string, any>} prev
 * @param {unknown} raw
 * @returns {Record<string, any>}
 */
export function mergeCloudState(prev, raw) {
  if (!raw || typeof raw !== 'object') return prev;
  const src = /** @type {Record<string, any>} */ (raw);
  const signedIn = Boolean(src.signedIn);
  const proxyRaw = typeof src.proxyBaseUrl === 'string' ? src.proxyBaseUrl.trim() : '';
  const serverMode = src.serverMode === 'self-hosted' || src.serverMode === 'official' ? src.serverMode : prev.serverMode;
  const next = {
    ...prev,
    available: true,
    loaded: true,
    signedIn,
    ...resolvePendingAuthPatch(prev, src, signedIn),
    officialAvailable: typeof src.officialAvailable === 'boolean' ? src.officialAvailable : prev.officialAvailable,
    serverOrigin: typeof src.serverOrigin === 'string' ? src.serverOrigin : prev.serverOrigin,
    serverMode,
    serverInfo: src.serverInfo !== undefined ? src.serverInfo : prev.serverInfo,
    ...resolveIdentityPatch(prev, src, signedIn),
    trustMode: src.trustMode !== undefined ? normalizeTrustMode(src.trustMode, prev.trustMode) : prev.trustMode,
    standingGrants: Array.isArray(src.standingGrants) ? src.standingGrants : prev.standingGrants,
    proxyBaseUrl: proxyRaw || null,
  };
  if (!next.signedIn) {
    resetSignedOutFields(next);
    return next;
  }
  const prevCtx = authContextOf(prev);
  const nextCtx = authContextOf(next);
  if (prevCtx.signedIn && !sameAuthContext(prevCtx, nextCtx)) {
    resetContextSwitchCaches(next);
    if (!sameAuthContext(prevCtx, nextCtx, { checkSpace: false })) {
      resetAccountSwitchCaches(next);
    }
  }
  return next;
}
