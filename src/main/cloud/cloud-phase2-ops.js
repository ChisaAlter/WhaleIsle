'use strict';

const { constantTimeEqual } = require('../../shared/secret');
const { validateRedeemSubscriptionReceipt, validateSpaceSandboxReceipt } = require('./cloud-api');
const {
  createCloudError,
  isPlainObject,
  normalizeNonEmptyId,
  normalizeServerOrigin,
} = require('./crypto-envelope');
const { packLocalSessionToBundle, restoreBundleToLocalSession } = require('./portable-bundle');

const EXTERNAL_PROVIDER_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const VALID_PLAN_IDS = new Set(['free', 'pro', 'max']);
const VALID_MACHINE_SIZES = new Set(['s_1c2g', 'm_2c4g']);

/** @param {unknown} value @param {number} [fallback] */
function toFiniteNonNeg(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, num) : fallback;
}

/** @param {unknown} value */
function toNullableTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/** @param {unknown} value @param {string} fallback */
function pickNonEmptyStr(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

/** @param {unknown} raw @param {string} planId */
function normalizeAllowedMachineSizes(raw, planId) {
  if (!Array.isArray(raw)) {
    return planId === 'free' ? [] : ['s_1c2g', 'm_2c4g'];
  }
  return raw.filter((s) => typeof s === 'string' && VALID_MACHINE_SIZES.has(s));
}

/**
 * Normalize Wisle Cloud subscription summary payload for desktop IPC consumers.
 * Returns `null` when the server does not provide a subscription block.
 * @param {unknown} raw
 * @returns {Record<string, any> | null}
 */
function normalizeSubscriptionSummary(raw) {
  if (!isPlainObject(raw)) return null;
  const rawPlan = typeof raw.planId === 'string' ? raw.planId.trim().toLowerCase() : 'free';
  const planId = VALID_PLAN_IDS.has(rawPlan) ? rawPlan : 'free';
  const defaultPlanName = planId === 'max' ? 'Max' : (planId === 'pro' ? 'Pro' : 'Free');
  const includedComputeMinutes = toFiniteNonNeg(raw.includedComputeMinutes, 0);
  const usedComputeMinutes = toFiniteNonNeg(raw.usedComputeMinutes, 0);
  const remainingComputeMinutes = raw.remainingComputeMinutes !== undefined && raw.remainingComputeMinutes !== null
    ? toFiniteNonNeg(raw.remainingComputeMinutes, 0)
    : Math.max(0, includedComputeMinutes - usedComputeMinutes);
  const allowedMachineSizes = normalizeAllowedMachineSizes(raw.allowedMachineSizes, planId);
  const rawDefaultSize = typeof raw.defaultMachineSize === 'string' ? raw.defaultMachineSize.trim() : '';
  const defaultMachineSize = VALID_MACHINE_SIZES.has(rawDefaultSize)
    ? rawDefaultSize
    : (allowedMachineSizes[0] || null);
  const defaultMaxCreds = planId === 'max' ? 500 : (planId === 'pro' ? 100 : 10);

  return {
    subscriptionId: typeof raw.subscriptionId === 'string' ? raw.subscriptionId : null,
    ownerUserId: typeof raw.ownerUserId === 'string' ? raw.ownerUserId : null,
    planId,
    planName: pickNonEmptyStr(raw.planName, defaultPlanName),
    status: pickNonEmptyStr(raw.status, 'active'),
    billingCycle: pickNonEmptyStr(raw.billingCycle, 'monthly'),
    source: pickNonEmptyStr(raw.source, 'default'),
    includedComputeMinutes,
    usedComputeMinutes,
    remainingComputeMinutes,
    currentPeriodStartMs: toNullableTimestamp(raw.currentPeriodStartMs),
    currentPeriodEndMs: toNullableTimestamp(raw.currentPeriodEndMs),
    activeSandboxes: toFiniteNonNeg(raw.activeSandboxes, 0),
    maxConcurrentSandboxes: toFiniteNonNeg(raw.maxConcurrentSandboxes, 0),
    allowedMachineSizes,
    defaultMachineSize,
    sandboxDiskGb: toFiniteNonNeg(raw.sandboxDiskGb, 0),
    bundleStorageGb: toFiniteNonNeg(raw.bundleStorageGb, 0),
    allowCloudSandbox: typeof raw.allowCloudSandbox === 'boolean' ? raw.allowCloudSandbox : planId !== 'free',
    allowHandoff: typeof raw.allowHandoff === 'boolean' ? raw.allowHandoff : planId !== 'free',
    allowBundleSync: typeof raw.allowBundleSync === 'boolean' ? raw.allowBundleSync : planId !== 'free',
    maxSyncedCredentials: toFiniteNonNeg(raw.maxSyncedCredentials, defaultMaxCreds),
    enforcementEnabled: Boolean(raw.enforcementEnabled),
  };
}

/**
 * Normalize billing summary query parameters (`spaceId`, `limit`, `offset`, `kind`).
 * @param {Record<string, any>} opts
 */
function parseBillingQuery(opts) {
  const spaceId = typeof opts?.spaceId === 'string' && opts.spaceId.trim() ? opts.spaceId.trim() : undefined;
  const limit = Number.isInteger(opts?.limit) && Number(opts.limit) > 0 ? Math.min(Number(opts.limit), 100) : 20;
  const offset = Number.isInteger(opts?.offset) && Number(opts.offset) >= 0 ? Number(opts.offset) : 0;
  const kind = typeof opts?.kind === 'string' && opts.kind.trim() ? opts.kind.trim() : undefined;
  return { spaceId, limit, offset, kind };
}

/**
 * Normalize billing account fields for desktop UI consumers.
 * @param {any} account
 */
function pickBillingAccountFields(account) {
  return {
    account: account || null,
    balanceCents: Number(account?.balanceCents ?? 0),
    currency: typeof account?.currency === 'string' && account.currency ? account.currency : 'USD',
    quotaLimitCents: account?.quotaLimitCents ?? null,
    usedThisPeriodCents: Number(account?.usedThisPeriodCents ?? 0),
    status: typeof account?.status === 'string' && account.status ? account.status : 'active',
    subscription: normalizeSubscriptionSummary(account?.subscription),
  };
}

/**
 * Format billing account and ledger payloads into a consistent desktop IPC summary.
 * @param {any} account
 * @param {any} ledger
 * @param {number} limit
 * @param {number} offset
 */
function formatBillingSummary(account, ledger, limit, offset) {
  const items = Array.isArray(ledger?.items) ? ledger.items : (Array.isArray(ledger) ? ledger : []);
  return {
    ok: true,
    items,
    ledger: items,
    total: Number.isFinite(ledger?.total) ? Number(ledger.total) : items.length,
    limit: Number.isFinite(ledger?.limit) ? Number(ledger.limit) : limit,
    offset: Number.isFinite(ledger?.offset) ? Number(ledger.offset) : offset,
    ...pickBillingAccountFields(account),
  };
}

/**
 * Phase 2 Wisle Cloud runtime operations: external OAuth providers, billing/quota
 * summary, and Portable Session Bundle v1 export/import. Kept separate from
 * `cloud-runtime.js` to preserve modular line and complexity budgets.
 * @param {{
 *   apiClient: any,
 *   oauthPkce: any,
 *   getServerOrigin: () => string,
 *   getServerInfo?: () => Record<string, any> | null,
 *   setServerInfo?: (info: Record<string, any> | null) => void,
 *   resolveAuthTargetOrigin: (requestedOrigin?: string) => string,
 *   completeSignIn: (serverOrigin: string, tokens: Record<string, any>, preferredSpaceId?: string | null) => Promise<any>,
 *   getActiveSession: () => { serverOrigin: string, accessToken: string, userId?: string } | null,
 *   getActiveSpaceId: () => string | null,
 *   updateSpaceSummary?: (space: Record<string, any>, expectedSession?: { serverOrigin: string, accessToken: string, userId?: string | null }) => boolean | void,
 *   refreshActiveUserProfile?: (expectedSession: { serverOrigin: string, accessToken: string, userId?: string | null }) => Promise<boolean | void>,
 *   getDefaultDshHome: () => string | null,
 *   clientVersion: string,
 *   now: () => number,
 * }} deps
 */
function createPhase2CloudOps(deps) {
  function requireSignedInSession() {
    const session = deps.getActiveSession();
    if (!session || typeof session.accessToken !== 'string' || !session.accessToken.trim()) {
      throw createCloudError('CLOUD_NOT_SIGNED_IN', 'Cloud sign-in is required');
    }
    return session;
  }

  /** @param {{ serverOrigin: string, accessToken: string, userId?: string | null }} session */
  function captureSessionIdentity(session) {
    return {
      serverOrigin: session.serverOrigin,
      accessToken: session.accessToken,
      userId: typeof session.userId === 'string' && session.userId ? session.userId : null,
    };
  }

  /** @param {{ serverOrigin: string, accessToken: string, userId?: string | null }} captured */
  function assertSameActiveSession(captured) {
    const current = deps.getActiveSession();
    if (
      !current
      || typeof current.accessToken !== 'string'
      || !constantTimeEqual(current.accessToken, captured.accessToken)
      || current.serverOrigin !== captured.serverOrigin
      || (captured.userId && current.userId && current.userId !== captured.userId)
    ) {
      throw createCloudError('CLOUD_SESSION_CHANGED', 'Cloud session changed before request completed');
    }
  }

  /** @param {{ serverOrigin?: string }} [opts] */
  async function listAuthProviders(opts = {}) {
    if (opts !== undefined && opts !== null && !isPlainObject(opts)) {
      throw createCloudError('VALIDATION_ERROR', 'listAuthProviders options must be an object');
    }
    const rawOrigin = typeof opts?.serverOrigin === 'string' && opts.serverOrigin.trim()
      ? opts.serverOrigin.trim()
      : (deps.getActiveSession()?.serverOrigin || deps.getServerOrigin());
    if (!rawOrigin) {
      return { ok: true, serverOrigin: '', providers: [] };
    }
    const targetOrigin = normalizeServerOrigin(rawOrigin);
    const data = await deps.apiClient.listAuthProviders(targetOrigin);
    const providers = Array.isArray(data?.providers)
      ? data.providers
      : (Array.isArray(data) ? data : []);
    return {
      ok: true,
      serverOrigin: targetOrigin,
      providers,
    };
  }

  /** @param {{ provider: string, serverOrigin?: string, spaceId?: string, scope?: string }} payload */
  async function signInExternalOAuth(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'signInExternalOAuth payload must be an object');
    }
    const provider = normalizeNonEmptyId(payload.provider, 'provider', 64);
    if (!EXTERNAL_PROVIDER_RE.test(provider)) {
      throw createCloudError('VALIDATION_ERROR', `Invalid external OAuth provider: ${provider}`);
    }
    const targetOrigin = deps.resolveAuthTargetOrigin(payload.serverOrigin);
    let serverInfo = typeof deps.getServerInfo === 'function' ? deps.getServerInfo() : null;
    try {
      serverInfo = await deps.apiClient.getServerInfo(targetOrigin);
      if (typeof deps.setServerInfo === 'function') deps.setServerInfo(serverInfo);
    } catch (error) {
      if (error && /** @type {any} */ (error).code === 'SERVER_UNREACHABLE') {
        throw error;
      }
      /* Proceed with default /oauth/token path when reachable server lacks /server-info. */
    }
    const authOutcome = await deps.oauthPkce.authenticateWithBrowser({
      serverOrigin: targetOrigin,
      authorizationEndpoint: `/api/v1/auth/external/${encodeURIComponent(provider)}/start?redirect=true`,
      tokenEndpoint: serverInfo?.oauth?.tokenEndpoint || '/oauth/token',
      spaceId: typeof payload.spaceId === 'string' && payload.spaceId.trim() ? payload.spaceId.trim() : undefined,
      scope: typeof payload.scope === 'string' && payload.scope.trim() ? payload.scope.trim() : undefined,
    });
    return await deps.completeSignIn(
      targetOrigin,
      authOutcome.tokens,
      typeof payload.spaceId === 'string' && payload.spaceId.trim() ? payload.spaceId.trim() : null,
    );
  }

  /** @param {{ spaceId?: string, limit?: number, offset?: number, kind?: string }} [opts] */
  async function getBillingSummary(opts = {}) {
    if (opts !== undefined && opts !== null && !isPlainObject(opts)) {
      throw createCloudError('VALIDATION_ERROR', 'getBillingSummary options must be an object');
    }
    const session = requireSignedInSession();
    const captured = captureSessionIdentity(session);
    const { spaceId, limit, offset, kind } = parseBillingQuery(opts);
    const [account, ledger] = await Promise.all([
      deps.apiClient.getBillingAccount(session.serverOrigin, session.accessToken, { spaceId }),
      deps.apiClient.listBillingLedger(session.serverOrigin, session.accessToken, { spaceId, limit, offset, kind }),
    ]);
    assertSameActiveSession(captured);
    return formatBillingSummary(account, ledger, limit, offset);
  }

  /** @param {{ code: string, spaceId?: string }} payload */
  async function redeemSubscriptionCode(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'redeemSubscriptionCode payload must be an object');
    }
    const session = requireSignedInSession();
    const captured = captureSessionIdentity(session);
    const code = normalizeNonEmptyId(payload.code, 'code', 128).toUpperCase();
    const rawSpaceId = typeof payload.spaceId === 'string' && payload.spaceId.trim()
      ? payload.spaceId.trim()
      : '';
    const spaceId = rawSpaceId ? normalizeNonEmptyId(rawSpaceId, 'spaceId', 128) : undefined;
    const res = await deps.apiClient.redeemSubscriptionCode(session.serverOrigin, session.accessToken, {
      code,
      ...(spaceId ? { spaceId } : {}),
    });
    assertSameActiveSession(captured);
    const { subscription, redemption } = validateRedeemSubscriptionReceipt(res);
    if (typeof deps.refreshActiveUserProfile === 'function') {
      try {
        await deps.refreshActiveUserProfile(captured);
      } catch {
        // Best-effort profile/spaces sync after subscription activation.
      }
    }
    return {
      ok: true,
      subscription: normalizeSubscriptionSummary(subscription),
      redemption,
    };
  }

  /** @param {{ spaceId?: string, machineSize: 's_1c2g' | 'm_2c4g' }} payload */
  async function setSpaceSandboxConfig(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'setSpaceSandboxConfig payload must be an object');
    }
    const session = requireSignedInSession();
    const captured = captureSessionIdentity(session);
    const spaceId = normalizeNonEmptyId(payload.spaceId || deps.getActiveSpaceId(), 'spaceId', 128);
    const machineSize = typeof payload.machineSize === 'string' ? payload.machineSize.trim() : '';
    if (machineSize !== 's_1c2g' && machineSize !== 'm_2c4g') {
      throw createCloudError('VALIDATION_ERROR', "machineSize must be 's_1c2g' or 'm_2c4g'");
    }
    const res = await deps.apiClient.setSpaceSandboxConfig(session.serverOrigin, session.accessToken, spaceId, {
      machineSize,
    });
    assertSameActiveSession(captured);
    const { space, sandboxMachineSize } = validateSpaceSandboxReceipt(res, spaceId);
    const updatedSpace = {
      ...space,
      sandboxMachineSize,
    };
    if (typeof deps.updateSpaceSummary === 'function') {
      deps.updateSpaceSummary(updatedSpace, captured);
    }
    return {
      ok: true,
      spaceId,
      sandboxMachineSize,
      space: updatedSpace,
    };
  }

  /** @param {Record<string, any>} payload */
  async function exportSessionToCloud(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'exportSessionToCloud payload must be an object');
    }
    const session = requireSignedInSession();
    const sessionId = normalizeNonEmptyId(payload.sessionId, 'sessionId', 256);
    const spaceId = normalizeNonEmptyId(payload.spaceId || deps.getActiveSpaceId(), 'spaceId', 128);
    const dshHome = typeof payload.dshHome === 'string' && payload.dshHome.trim()
      ? payload.dshHome.trim()
      : deps.getDefaultDshHome();

    const packed = packLocalSessionToBundle({
      dshHome: dshHome || undefined,
      sessionId,
      spaceId,
      cwd: typeof payload.cwd === 'string' && payload.cwd.trim() ? payload.cwd.trim() : undefined,
      title: typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : undefined,
      workspaceRef: isPlainObject(payload.workspaceRef) ? payload.workspaceRef : undefined,
      modelContext: isPlainObject(payload.modelContext) ? payload.modelContext : undefined,
      clientVersion: deps.clientVersion,
      now: deps.now,
    });

    const uploaded = await deps.apiClient.importSessionBundle(session.serverOrigin, session.accessToken, spaceId, {
      bundleSha256: packed.bundleSha256,
      manifest: packed.manifest,
      eventsGzipBase64: packed.eventsGzipBase64,
      blobs: packed.blobs,
    });
    return {
      ok: true,
      spaceId,
      localSessionId: packed.localSessionId,
      bundleSha256: packed.bundleSha256,
      manifest: packed.manifest,
      ...(isPlainObject(uploaded) ? uploaded : {}),
    };
  }

  /** @param {Record<string, any>} payload */
  async function importSessionFromCloud(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'importSessionFromCloud payload must be an object');
    }
    let bundle = isPlainObject(payload.bundle) ? payload.bundle : null;
    if (!bundle) {
      const session = requireSignedInSession();
      const spaceId = normalizeNonEmptyId(payload.spaceId || deps.getActiveSpaceId(), 'spaceId', 128);
      if (typeof payload.bundleId === 'string' && payload.bundleId.trim()) {
        bundle = await deps.apiClient.fetchSessionBundle(
          session.serverOrigin,
          session.accessToken,
          spaceId,
          normalizeNonEmptyId(payload.bundleId, 'bundleId', 128),
        );
      } else {
        const cloudSessionId = normalizeNonEmptyId(payload.sessionId, 'sessionId', 128);
        bundle = await deps.apiClient.exportSessionBundle(
          session.serverOrigin,
          session.accessToken,
          spaceId,
          cloudSessionId,
          isPlainObject(payload.workspaceRef) ? { workspaceRef: payload.workspaceRef } : {},
        );
      }
    }

    const dshHome = typeof payload.dshHome === 'string' && payload.dshHome.trim()
      ? payload.dshHome.trim()
      : deps.getDefaultDshHome();
    return restoreBundleToLocalSession(/** @type {Record<string, any>} */ (bundle), {
      dshHome: dshHome || undefined,
      localSessionId: typeof payload.localSessionId === 'string' ? payload.localSessionId : undefined,
      targetCwd: typeof payload.targetCwd === 'string' ? payload.targetCwd : undefined,
      compression: payload.compression === 'none' ? 'none' : 'zstd',
      now: deps.now,
    });
  }

  return {
    listAuthProviders,
    signInExternalOAuth,
    getBillingSummary,
    redeemSubscriptionCode,
    setSpaceSandboxConfig,
    exportSessionToCloud,
    importSessionFromCloud,
  };
}

module.exports = {
  createPhase2CloudOps,
  normalizeSubscriptionSummary,
  pickBillingAccountFields,
  formatBillingSummary,
};
