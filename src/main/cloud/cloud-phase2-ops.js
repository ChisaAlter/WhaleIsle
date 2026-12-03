'use strict';

const {
  createCloudError,
  isPlainObject,
  normalizeNonEmptyId,
  normalizeServerOrigin,
} = require('./crypto-envelope');
const { packLocalSessionToBundle, restoreBundleToLocalSession } = require('./portable-bundle');

const EXTERNAL_PROVIDER_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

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
 *   getActiveSession: () => { serverOrigin: string, accessToken: string } | null,
 *   getActiveSpaceId: () => string | null,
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
    const { spaceId, limit, offset, kind } = parseBillingQuery(opts);
    const [account, ledger] = await Promise.all([
      deps.apiClient.getBillingAccount(session.serverOrigin, session.accessToken, { spaceId }),
      deps.apiClient.listBillingLedger(session.serverOrigin, session.accessToken, { spaceId, limit, offset, kind }),
    ]);
    return formatBillingSummary(account, ledger, limit, offset);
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
    exportSessionToCloud,
    importSessionFromCloud,
  };
}

module.exports = {
  createPhase2CloudOps,
};
