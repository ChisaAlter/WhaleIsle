'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFileSync } = require('../../shared/fs-safe');
const { createCloudError, isPlainObject, normalizeNonEmptyId, normalizeServerOrigin } = require('./crypto-envelope');

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const DEFAULT_MINT_MIN_TTL_SEC = 360;
/** @type {Readonly<{ tierOrder: ReadonlyArray<'personal' | 'space' | 'server_default'>, blockServerFallback: boolean, preferredProvider?: string, preferredModel?: string }>} */
const DEFAULT_ROUTING_POLICY = Object.freeze({
  tierOrder: Object.freeze(/** @type {const} */ (['personal', 'space', 'server_default'])),
  blockServerFallback: false,
});

/**
 * Strip `refreshToken` and client-secret properties so Mode A local inference
 * receives only short-lived `accessToken` material and `pi-ai`'s 5-minute
 * background refresh path is never triggered.
 * @param {Record<string, any>} raw
 * @returns {{
 *   credentialId: string,
 *   provider: string,
 *   accessToken: string,
 *   tokenType: string,
 *   expiresAtMs: number,
 *   expiresInSec: number,
 *   refreshed: boolean,
 *   source: 'cloud-broker',
 * }}
 */
function sanitizeInferenceCredential(raw) {
  const credentialId = normalizeNonEmptyId(raw.credentialId, 'credentialId', 256);
  const provider = normalizeNonEmptyId(raw.provider, 'provider', 128);
  const accessToken = normalizeNonEmptyId(raw.accessToken, 'accessToken', 16_384);
  const expiresAtMs = Number(raw.expiresAtMs);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= 0) {
    throw createCloudError('CREDENTIAL_INVALID', 'Brokered access token is missing valid expiresAtMs');
  }
  return {
    credentialId,
    provider,
    accessToken,
    tokenType: typeof raw.tokenType === 'string' && raw.tokenType.trim() ? raw.tokenType.trim() : 'Bearer',
    expiresAtMs: Math.trunc(expiresAtMs),
    expiresInSec: Number.isFinite(raw.expiresInSec) ? Math.max(0, Math.trunc(Number(raw.expiresInSec))) : 0,
    refreshed: Boolean(raw.refreshed),
    source: 'cloud-broker',
  };
}

/**
 * Parse API JSON wrapper `{ ok, data, error }`.
 * @param {Response} response
 * @param {string} fallbackCode
 * @returns {Promise<any>}
 */
async function readCloudApiJson(response, fallbackCode) {
  const payload = /** @type {any} */ (await response.json().catch(() => null));
  if (!response.ok || (payload && payload.ok === false)) {
    const err = payload && payload.error;
    const code = err && typeof err.code === 'string' ? err.code : fallbackCode;
    const message = err && typeof err.message === 'string'
      ? err.message
      : `Cloud API request failed with HTTP ${response.status}`;
    throw createCloudError(code, message);
  }
  if (payload && payload.ok === true && 'data' in payload) {
    return payload.data;
  }
  return payload;
}

/**
 * Validate and normalize 3-tier model routing policy (`personal > space > server_default`).
 * @param {unknown} rawPolicy
 * @returns {{ tierOrder: Array<'personal' | 'space' | 'server_default'>, blockServerFallback: boolean, preferredProvider?: string, preferredModel?: string }}
 */
function normalizeRoutingPolicy(rawPolicy) {
  if (!isPlainObject(rawPolicy)) {
    throw createCloudError('VALIDATION_ERROR', 'routing policy must be a plain object');
  }
  const allowed = new Set(['personal', 'space', 'server_default']);
  /** @type {Array<'personal' | 'space' | 'server_default'>} */
  const tierOrder = [];
  if (Array.isArray(rawPolicy.tierOrder)) {
    for (const tier of rawPolicy.tierOrder) {
      if (typeof tier !== 'string' || !allowed.has(tier) || tierOrder.includes(/** @type {any} */ (tier))) {
        throw createCloudError('VALIDATION_ERROR', `Invalid routing tier: ${String(tier)}`);
      }
      tierOrder.push(/** @type {any} */ (tier));
    }
  }
  for (const fallbackTier of DEFAULT_ROUTING_POLICY.tierOrder) {
    if (!tierOrder.includes(fallbackTier)) tierOrder.push(fallbackTier);
  }
  /** @type {{ tierOrder: Array<'personal' | 'space' | 'server_default'>, blockServerFallback: boolean, preferredProvider?: string, preferredModel?: string }} */
  const normalized = {
    tierOrder,
    blockServerFallback: rawPolicy.blockServerFallback === true,
  };
  if (typeof rawPolicy.preferredProvider === 'string' && rawPolicy.preferredProvider.trim()) {
    normalized.preferredProvider = rawPolicy.preferredProvider.trim();
  }
  if (typeof rawPolicy.preferredModel === 'string' && rawPolicy.preferredModel.trim()) {
    normalized.preferredModel = rawPolicy.preferredModel.trim();
  }
  return normalized;
}

/**
 * Mode A Credential Broker & Decorator (`CloudBackedCredentialProvider`).
 *
 * - Requests short-lived OAuth `access_token`s with remaining TTL strictly `> 5min`
 *   from `/api/v1/credentials/:id/access-token`, caching them in memory and stripping
 *   all `refreshToken` fields so `pi-ai`'s 5-minute client refresh loop never runs.
 * - Disabling cloud sync deletes ONLY the encrypted cloud copy (`revokeUpstream=false`)
 *   and refuses upstream token revocation.
 * - Manages 3-tier routing policies (`personal > space > server_default`).
 */
class CloudBackedCredentialProvider {
  /**
   * @param {{
   *   getSession: () => { serverOrigin: string, accessToken: string, activeSpaceId?: string | null } | null,
   *   fallbackProvider?: { getCredential?: (provider: string, opts?: any) => Promise<any> | any, getApiKey?: (provider: string) => Promise<any> | any } | null,
   *   userDataDir?: string,
   *   fetchImpl?: typeof fetch,
   *   now?: () => number,
   *   minSafeTtlMs?: number,
   * }} options
   */
  constructor(options) {
    if (!options || typeof options.getSession !== 'function') {
      throw createCloudError('VALIDATION_ERROR', 'CloudBackedCredentialProvider requires getSession');
    }
    this.getSession = options.getSession;
    this.fallbackProvider = options.fallbackProvider || null;
    this.fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.minSafeTtlMs = Number.isFinite(options.minSafeTtlMs) && Number(options.minSafeTtlMs) >= FIVE_MINUTES_MS
      ? Number(options.minSafeTtlMs)
      : FIVE_MINUTES_MS;
    this.routingFilePath = typeof options.userDataDir === 'string' && options.userDataDir.trim()
      ? path.join(path.resolve(options.userDataDir.trim()), 'cloud-model-routing.json')
      : null;

    /** @type {Map<string, ReturnType<typeof sanitizeInferenceCredential>>} */
    this.accessTokenCache = new Map();
    /** @type {Map<string, ReturnType<typeof normalizeRoutingPolicy>>} */
    this.routingPolicies = new Map();
    this.loadPersistedRouting();
  }

  /**
   * Load non-secret 3-tier model routing preferences if `userDataDir` was configured.
   */
  loadPersistedRouting() {
    if (!this.routingFilePath) return;
    try {
      const raw = fs.readFileSync(this.routingFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!isPlainObject(parsed)) return;
      for (const [key, policy] of Object.entries(parsed)) {
        try {
          this.routingPolicies.set(key, normalizeRoutingPolicy(policy));
        } catch {
          // Ignore malformed per-space routing entry while keeping valid entries.
        }
      }
    } catch {
      // Missing routing preference file defaults cleanly to built-in 3-tier order.
    }
  }

  /**
   * Persist non-secret 3-tier routing rules atomically.
   */
  savePersistedRouting() {
    if (!this.routingFilePath) return;
    fs.mkdirSync(path.dirname(this.routingFilePath), { recursive: true });
    const serialized = JSON.stringify(Object.fromEntries(this.routingPolicies.entries()), null, 2);
    atomicWriteFileSync(this.routingFilePath, serialized, { encoding: 'utf8', mode: 0o600 });
  }

  /**
   * Return active authenticated cloud session or throw `CLOUD_NOT_SIGNED_IN`.
   * @returns {{ serverOrigin: string, accessToken: string, activeSpaceId: string | null }}
   */
  requireSession() {
    const session = this.getSession();
    if (!session || typeof session.accessToken !== 'string' || !session.accessToken.trim()) {
      throw createCloudError('CLOUD_NOT_SIGNED_IN', 'Cloud session is required');
    }
    return {
      serverOrigin: normalizeServerOrigin(session.serverOrigin),
      accessToken: session.accessToken,
      activeSpaceId: typeof session.activeSpaceId === 'string' && session.activeSpaceId.trim()
        ? session.activeSpaceId.trim()
        : null,
    };
  }

  /**
   * Issue a bearer request against configured `Wisle-Cloud` API.
   * @param {string} apiPath
   * @param {{ method?: string, body?: unknown, fallbackCode?: string }} [reqOptions]
   * @returns {Promise<any>}
   */
  async apiJson(apiPath, reqOptions = {}) {
    const session = this.requireSession();
    const url = new URL(apiPath, session.serverOrigin).toString();
    /** @type {Record<string, string>} */
    const headers = {
      Accept: 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };
    /** @type {string | undefined} */
    let bodyText;
    if (reqOptions.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyText = JSON.stringify(reqOptions.body);
    }
    const response = await this.fetchImpl(url, {
      method: reqOptions.method || 'GET',
      headers,
      body: bodyText,
    });
    return await readCloudApiJson(response, reqOptions.fallbackCode || 'CLOUD_API_FAILED');
  }

  /**
   * Mint or return cached short-lived OAuth access token guaranteed to have
   * remaining lifetime strictly `> 5 minutes` (never contains `refreshToken`).
   * @param {string} credentialId
   * @param {{ minTtlSec?: number, forceRefresh?: boolean }} [opts]
   */
  async getAccessToken(credentialId, opts = {}) {
    const cleanId = normalizeNonEmptyId(credentialId, 'credentialId', 256);
    const currentMs = this.now();
    const cached = this.accessTokenCache.get(cleanId);
    if (!opts.forceRefresh && cached && (cached.expiresAtMs - currentMs) > this.minSafeTtlMs) {
      return { ...cached };
    }

    const requestedMinSec = Number.isFinite(opts.minTtlSec)
      ? Math.max(Math.ceil(this.minSafeTtlMs / 1000) + 1, Math.trunc(Number(opts.minTtlSec)))
      : DEFAULT_MINT_MIN_TTL_SEC;

    const minted = await this.apiJson(`/api/v1/credentials/${encodeURIComponent(cleanId)}/access-token`, {
      method: 'POST',
      body: { minTtlSec: requestedMinSec },
      fallbackCode: 'CREDENTIAL_MINT_FAILED',
    });
    const sanitized = sanitizeInferenceCredential(minted);
    if ((sanitized.expiresAtMs - this.now()) <= this.minSafeTtlMs) {
      throw createCloudError(
        'CREDENTIAL_TTL_TOO_SHORT',
        'Brokered OAuth access token TTL does not exceed 5-minute safety margin',
      );
    }
    this.accessTokenCache.set(cleanId, sanitized);
    return { ...sanitized };
  }

  /**
   * Mode A decorator entrypoint for local inference: resolves cloud short-lived
   * access token when a synced credential ID applies, otherwise delegates to wrapped local provider.
   * @param {{ credentialId?: string, provider: string, minTtlSec?: number }} request
   */
  async resolveForInference(request) {
    if (request && typeof request.credentialId === 'string' && request.credentialId.trim()) {
      return await this.getAccessToken(request.credentialId.trim(), { minTtlSec: request.minTtlSec });
    }
    if (this.fallbackProvider && typeof this.fallbackProvider.getCredential === 'function') {
      return await this.fallbackProvider.getCredential(request.provider, request);
    }
    if (this.fallbackProvider && typeof this.fallbackProvider.getApiKey === 'function') {
      const apiKey = await this.fallbackProvider.getApiKey(request.provider);
      return { provider: request.provider, apiKey, source: 'local-fallback' };
    }
    throw createCloudError('CREDENTIAL_NOT_FOUND', `No credential available for provider: ${String(request?.provider || '')}`);
  }

  /**
   * List synced credential metadata visible to the signed-in user and optional space.
   * Never returns plaintext secrets or refresh tokens.
   * @param {{ spaceId?: string }} [opts]
   */
  async listSyncedCredentials(opts = {}) {
    const query = typeof opts?.spaceId === 'string' && opts.spaceId.trim()
      ? `?spaceId=${encodeURIComponent(opts.spaceId.trim())}`
      : '';
    const data = await this.apiJson(`/api/v1/credentials${query}`, {
      method: 'GET',
      fallbackCode: 'CREDENTIAL_LIST_FAILED',
    });
    const items = Array.isArray(data?.items) ? data.items : (Array.isArray(data) ? data : []);
    return {
      items,
      routingPolicy: this.getModelRouting(opts?.spaceId),
    };
  }

  /**
   * Upload encrypted credential material to Wisle-Cloud when sync is enabled.
   * @param {Record<string, any>} payload
   * @param {string} provider
   * @param {string | null} effectiveSpaceId
   */
  async uploadSyncedCredential(payload, provider, effectiveSpaceId) {
    if (!isPlainObject(payload.secret)) {
      throw createCloudError('VALIDATION_ERROR', 'Enabling credential sync requires secret object');
    }
    const authKind = typeof payload.secret.refreshToken === 'string' && payload.secret.refreshToken.trim()
      ? 'oauth'
      : 'api_key';
    const label = typeof payload.label === 'string' && payload.label.trim()
      ? payload.label.trim()
      : `${provider} (${payload.scope})`;
    const meta = await this.apiJson('/api/v1/credentials', {
      method: 'POST',
      body: {
        id: typeof payload.credentialId === 'string' && payload.credentialId.trim() ? payload.credentialId.trim() : undefined,
        scope: payload.scope,
        spaceId: effectiveSpaceId,
        provider,
        modelPattern: typeof payload.modelPattern === 'string' && payload.modelPattern.trim()
          ? payload.modelPattern.trim()
          : undefined,
        authKind,
        label,
        secret: payload.secret,
      },
      fallbackCode: 'CREDENTIAL_SYNC_FAILED',
    });
    return { enabled: true, revokedUpstream: false, credential: meta };
  }

  /**
   * Delete ONLY cloud-side encrypted credentials (`revokeUpstream=false`) matching `(provider, scope)`.
   * @param {Record<string, any>} payload
   * @param {string} provider
   * @param {string | null} effectiveSpaceId
   */
  async deleteSyncedCredentials(payload, provider, effectiveSpaceId) {
    /** @type {string[]} */
    const deletedIds = [];
    if (typeof payload.credentialId === 'string' && payload.credentialId.trim()) {
      const targetId = payload.credentialId.trim();
      await this.apiJson(`/api/v1/credentials/${encodeURIComponent(targetId)}?revokeUpstream=false`, {
        method: 'DELETE',
        fallbackCode: 'CREDENTIAL_UNSYNC_FAILED',
      });
      this.accessTokenCache.delete(targetId);
      deletedIds.push(targetId);
      return { enabled: false, revokedUpstream: false, deletedIds };
    }
    const list = await this.listSyncedCredentials({ spaceId: effectiveSpaceId || undefined });
    for (const item of list.items) {
      const matchesScope = item.scope === payload.scope
        && (payload.scope === 'personal' || item.spaceId === effectiveSpaceId);
      if (item.provider === provider && matchesScope && typeof item.id === 'string') {
        await this.apiJson(`/api/v1/credentials/${encodeURIComponent(item.id)}?revokeUpstream=false`, {
          method: 'DELETE',
          fallbackCode: 'CREDENTIAL_UNSYNC_FAILED',
        });
        this.accessTokenCache.delete(item.id);
        deletedIds.push(item.id);
      }
    }
    return { enabled: false, revokedUpstream: false, deletedIds };
  }

  /**
   * Enable or disable cloud credential sync for `(provider, scope, spaceId?)`.
   * Disabling sync deletes ONLY the cloud ciphertext (`revokeUpstream=false`) and
   * rejects any attempt to trigger upstream OAuth token revocation.
   * @param {{
   *   provider: string,
   *   scope: 'personal' | 'space',
   *   enabled: boolean,
   *   spaceId?: string | null,
   *   credentialId?: string,
   *   label?: string,
   *   modelPattern?: string,
   *   secret?: Record<string, any>,
   *   revokeUpstream?: false,
   * }} payload
   */
  async setCredentialSync(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'setCredentialSync payload must be an object');
    }
    const provider = normalizeNonEmptyId(payload.provider, 'provider', 128);
    if (payload.scope !== 'personal' && payload.scope !== 'space') {
      throw createCloudError('VALIDATION_ERROR', 'scope must be personal or space');
    }
    if (typeof payload.enabled !== 'boolean') {
      throw createCloudError('VALIDATION_ERROR', 'enabled must be a boolean');
    }
    if (payload.revokeUpstream !== undefined && payload.revokeUpstream !== false) {
      throw createCloudError(
        'FORBIDDEN_UPSTREAM_REVOKE',
        'Disabling cloud sync must only clear cloud ciphertext and never revoke upstream OAuth credentials',
      );
    }
    const session = this.requireSession();
    const effectiveSpaceId = payload.scope === 'space'
      ? normalizeNonEmptyId(payload.spaceId || session.activeSpaceId, 'spaceId', 256)
      : null;

    return payload.enabled
      ? await this.uploadSyncedCredential(payload, provider, effectiveSpaceId)
      : await this.deleteSyncedCredentials(payload, provider, effectiveSpaceId);
  }

  /**
   * Read 3-tier model routing preference for `spaceId` (or default profile).
   * @param {string | null} [spaceId]
   */
  getModelRouting(spaceId = null) {
    const key = typeof spaceId === 'string' && spaceId.trim() ? spaceId.trim() : '__default__';
    const existing = this.routingPolicies.get(key) || this.routingPolicies.get('__default__') || DEFAULT_ROUTING_POLICY;
    return {
      spaceId: key === '__default__' ? null : key,
      tierOrder: [...existing.tierOrder],
      blockServerFallback: existing.blockServerFallback,
      preferredProvider: existing.preferredProvider,
      preferredModel: existing.preferredModel,
    };
  }

  /**
   * Persist 3-tier model routing preference (`personal > space > server_default`).
   * @param {{ spaceId?: string | null, policy: Record<string, any> }} payload
   */
  setModelRouting(payload) {
    if (!isPlainObject(payload)) {
      throw createCloudError('VALIDATION_ERROR', 'setModelRouting payload must be an object');
    }
    const normalized = normalizeRoutingPolicy(payload.policy);
    const key = typeof payload.spaceId === 'string' && payload.spaceId.trim() ? payload.spaceId.trim() : '__default__';
    this.routingPolicies.set(key, normalized);
    this.savePersistedRouting();
    return this.getModelRouting(key === '__default__' ? null : key);
  }

  /**
   * Resolve effective model route via `/api/v1/model-routes/resolve` applying
   * stored `blockServerFallback` policy.
   * @param {{ spaceId?: string, provider: string, model: string }} query
   */
  async resolveModelRoute(query) {
    const policy = this.getModelRouting(query?.spaceId);
    const resolved = await this.apiJson('/api/v1/model-routes/resolve', {
      method: 'POST',
      body: {
        spaceId: query?.spaceId,
        provider: normalizeNonEmptyId(query?.provider, 'provider', 128),
        model: normalizeNonEmptyId(query?.model, 'model', 128),
        blockServerFallback: policy.blockServerFallback,
      },
      fallbackCode: 'MODEL_ROUTE_FAILED',
    });
    return { ...resolved, policy };
  }

  /**
   * Clear in-memory minted token cache (e.g., on sign-out).
   */
  clearCache() {
    this.accessTokenCache.clear();
  }
}

module.exports = {
  FIVE_MINUTES_MS,
  DEFAULT_ROUTING_POLICY,
  CloudBackedCredentialProvider,
  normalizeRoutingPolicy,
};
