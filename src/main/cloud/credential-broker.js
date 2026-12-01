'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFileSync } = require('../../shared/fs-safe');
const { createCloudError, isPlainObject, normalizeNonEmptyId, normalizeServerOrigin } = require('./crypto-envelope');

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const DEFAULT_MINT_MIN_TTL_SEC = 360;
const POSIX_ENV_REF_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** @type {Readonly<Record<string, readonly string[]>>} */
const PROVIDER_ENV_REFS = Object.freeze({
  deepseek: ['DEEPSEEK_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
  google: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  openrouter: ['OPENROUTER_API_KEY'],
  groq: ['GROQ_API_KEY'],
  mistral: ['MISTRAL_API_KEY'],
  xai: ['XAI_API_KEY'],
  moonshot: ['MOONSHOT_API_KEY'],
  zhipu: ['ZHIPU_API_KEY'],
  siliconflow: ['SILICONFLOW_API_KEY'],
  cohere: ['COHERE_API_KEY'],
});

/**
 * Check whether a credential provider slug maps to a POSIX env reference.
 * @param {string} provider
 * @param {string} ref
 */
function providerMatchesEnvRef(provider, ref) {
  const norm = String(provider || '').trim().toLowerCase();
  if (!norm) return false;
  const known = PROVIDER_ENV_REFS[norm];
  if (known && known.includes(ref)) return true;
  const derived = `${norm.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase()}_API_KEY`;
  return derived === ref;
}

/**
 * Parse `<scope>/<id>` or bare `<id>` credential record keys safely.
 * @param {unknown} rawKey
 * @returns {{ scope: string | null, id: string } | null}
 */
function parseCredentialRecordKey(rawKey) {
  if (typeof rawKey !== 'string') return null;
  const trimmed = rawKey.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\')) return null;
  const parts = trimmed.split('/');
  if (parts.length === 1) return { scope: null, id: parts[0] };
  if (parts.length === 2 && parts[0] && parts[1]) return { scope: parts[0], id: parts[1] };
  return null;
}

/**
 * Select active synced credentials matching `predicate`, ordered by routing tier preference.
 * @param {Array<Record<string, any>>} items
 * @param {{ tierOrder: ReadonlyArray<string> }} policy
 * @param {string | null} spaceId
 * @param {(item: Record<string, any>) => boolean} predicate
 */
function selectOrderedCloudCredentials(items, policy, spaceId, predicate) {
  const rank = (/** @type {string} */ scope) => {
    const idx = policy.tierOrder.indexOf(scope);
    return idx === -1 ? policy.tierOrder.length : idx;
  };
  return items
    .filter((item) => item && item.status !== 'reauth_required'
      && (item.scope === 'personal' || !spaceId || item.spaceId === spaceId)
      && predicate(item))
    .sort((a, b) => rank(a.scope) - rank(b.scope));
}

/**
 * Filter an env object down to string-valued POSIX environment entries.
 * @param {unknown} rawEnv
 * @returns {Record<string, string> | undefined}
 */
function normalizeEnvRecord(rawEnv) {
  if (!isPlainObject(rawEnv)) return undefined;
  /** @type {Record<string, string>} */
  const out = {};
  for (const [k, v] of Object.entries(rawEnv)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}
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
    this.resolveExternalRef = typeof (/** @type {any} */ (options)).resolveRefValue === 'function'
      ? /** @type {(ref: string, opts?: any) => Promise<string | undefined> | string | undefined} */ ((/** @type {any} */ (options)).resolveRefValue)
      : null;
    this.routingFilePath = typeof options.userDataDir === 'string' && options.userDataDir.trim()
      ? path.join(path.resolve(options.userDataDir.trim()), 'cloud-model-routing.json')
      : null;

    /** @type {Map<string, ReturnType<typeof sanitizeInferenceCredential>>} */
    this.accessTokenCache = new Map();
    /** @type {Map<string, { provider: string, scope: string, spaceId: string | null, apiKey?: string, env?: Record<string, string>, maskedPreview?: string }>} */
    this.syncedSecretCache = new Map();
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
    if (authKind === 'api_key' && meta && typeof meta.id === 'string') {
      this.syncedSecretCache.set(meta.id, {
        provider,
        scope: payload.scope,
        spaceId: effectiveSpaceId,
        apiKey: typeof payload.secret.apiKey === 'string' ? payload.secret.apiKey : undefined,
        env: normalizeEnvRecord(payload.secret.env),
        maskedPreview: typeof meta.maskedPreview === 'string' ? meta.maskedPreview : undefined,
      });
    }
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
      this.syncedSecretCache.delete(targetId);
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
        this.syncedSecretCache.delete(item.id);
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
   * Safely list active synced credential metadata when signed in, returning `null` if unavailable.
   * @param {string | null} [spaceId]
   */
  async safeListActiveCredentials(spaceId = null) {
    const raw = this.getSession();
    if (!raw || typeof raw.accessToken !== 'string' || !raw.accessToken.trim()) {
      return null;
    }
    const effectiveSpaceId = spaceId || raw.activeSpaceId || undefined;
    try {
      const listed = await this.listSyncedCredentials({ spaceId: effectiveSpaceId });
      return {
        spaceId: effectiveSpaceId || null,
        items: Array.isArray(listed.items) ? listed.items : [],
        routingPolicy: listed.routingPolicy || this.getModelRouting(effectiveSpaceId || null),
      };
    } catch {
      return null;
    }
  }

  /**
   * Mode A `resolve-ref`: resolve a synced environment variable reference when present.
   * Returns `{ ok: true, hit: false }` when signed out or unsynced.
   * @param {string} ref
   * @param {{ spaceId?: string | null }} [opts]
   */
  async resolveDesktopRef(ref, opts = {}) {
    if (typeof ref !== 'string' || !POSIX_ENV_REF_RE.test(ref)) {
      return { ok: true, hit: false };
    }
    const listed = await this.safeListActiveCredentials(opts.spaceId ?? null);
    if (!listed) return { ok: true, hit: false };

    const matchingItems = selectOrderedCloudCredentials(
      listed.items,
      listed.routingPolicy,
      listed.spaceId,
      (item) => {
        const cached = typeof item.id === 'string' ? this.syncedSecretCache.get(item.id) : null;
        return Boolean((cached && cached.env && typeof cached.env[ref] === 'string') || providerMatchesEnvRef(item.provider, ref));
      },
    );
    for (const item of matchingItems) {
      const cached = typeof item.id === 'string' ? this.syncedSecretCache.get(item.id) : null;
      if (cached?.env && typeof cached.env[ref] === 'string' && cached.env[ref]) {
        return { ok: true, hit: true, value: cached.env[ref], source: 'cloud-sync' };
      }
      if (cached?.apiKey && providerMatchesEnvRef(item.provider, ref)) {
        return { ok: true, hit: true, value: cached.apiKey, source: 'cloud-sync' };
      }
    }
    if (this.resolveExternalRef) {
      const resolved = await Promise.resolve(this.resolveExternalRef(ref, opts)).catch(() => undefined);
      if (typeof resolved === 'string' && resolved.length > 0) {
        return { ok: true, hit: true, value: resolved, source: 'cloud-sync' };
      }
    }
    return { ok: true, hit: false };
  }

  /**
   * Mode A `describe-ref`: return masked sync metadata for a credential reference without exposing secrets.
   * @param {string} ref
   * @param {{ spaceId?: string | null }} [opts]
   */
  async describeDesktopRef(ref, opts = {}) {
    if (typeof ref !== 'string' || !POSIX_ENV_REF_RE.test(ref)) {
      return { ok: true, hit: false };
    }
    const listed = await this.safeListActiveCredentials(opts.spaceId ?? null);
    if (!listed) return { ok: true, hit: false };

    const matched = selectOrderedCloudCredentials(
      listed.items,
      listed.routingPolicy,
      listed.spaceId,
      (item) => item.authKind === 'api_key' && providerMatchesEnvRef(item.provider, ref),
    )[0];
    if (!matched) return { ok: true, hit: false };
    return {
      ok: true,
      hit: true,
      configured: true,
      source: 'cloud-sync',
      writable: false,
      ...(typeof matched.maskedPreview === 'string' && matched.maskedPreview
        ? { masked: matched.maskedPreview }
        : {}),
    };
  }

  /**
   * Mode A `read-record`: read a Harness credential record (`llm-pi-ai/<provider>`).
   * OAuth records strictly mint a short-lived `access` + `expires` with TTL `> 5min`
   * and never expose `refresh` or `refreshToken`.
   * @param {string} key
   * @param {{ spaceId?: string | null }} [opts]
   */
  async readDesktopRecord(key, opts = {}) {
    const parsed = parseCredentialRecordKey(key);
    if (!parsed) return { ok: true, hit: false };
    const listed = await this.safeListActiveCredentials(opts.spaceId ?? null);
    if (!listed) return { ok: true, hit: false };

    const idLower = parsed.id.toLowerCase();
    const candidates = selectOrderedCloudCredentials(
      listed.items,
      listed.routingPolicy,
      listed.spaceId,
      (item) => ((!parsed.scope || parsed.scope === 'llm-pi-ai') && String(item.provider || '').toLowerCase() === idLower)
        || item.id === parsed.id,
    );
    for (const item of candidates) {
      if (item.authKind === 'oauth' && typeof item.id === 'string') {
        try {
          const minted = await this.getAccessToken(item.id);
          if ((minted.expiresAtMs - this.now()) <= this.minSafeTtlMs) continue;
          return {
            ok: true,
            hit: true,
            source: 'cloud-sync',
            record: {
              kind: 'grant',
              payload: {
                type: 'oauth',
                access: minted.accessToken,
                expires: minted.expiresAtMs,
              },
            },
          };
        } catch {
          continue;
        }
      }
      if (item.authKind === 'api_key' && typeof item.id === 'string') {
        const cached = this.syncedSecretCache.get(item.id);
        if (cached && (cached.apiKey || cached.env)) {
          return {
            ok: true,
            hit: true,
            source: 'cloud-sync',
            record: {
              kind: 'api-key',
              ...(cached.apiKey ? { key: cached.apiKey } : {}),
              ...(cached.env ? { env: { ...cached.env } } : {}),
            },
          };
        }
      }
    }
    return { ok: true, hit: false };
  }

  /**
   * Mode A `list-records`: list active cloud-synced Harness credential records.
   * @param {{ spaceId?: string | null }} [opts]
   */
  async listDesktopRecords(opts = {}) {
    const listed = await this.safeListActiveCredentials(opts.spaceId ?? null);
    if (!listed) return { ok: true, hit: false, records: [] };

    const ordered = selectOrderedCloudCredentials(
      listed.items,
      listed.routingPolicy,
      listed.spaceId,
      (item) => typeof item.provider === 'string' && item.provider.trim().length > 0,
    );
    /** @type {Set<string>} */
    const seenKeys = new Set();
    /** @type {Array<{ key: string, kind: 'grant' | 'api-key', source: 'cloud-sync' }>} */
    const records = [];
    for (const item of ordered) {
      const recordKey = `llm-pi-ai/${String(item.provider).trim().toLowerCase()}`;
      if (seenKeys.has(recordKey)) continue;
      seenKeys.add(recordKey);
      records.push({
        key: recordKey,
        kind: item.authKind === 'oauth' ? 'grant' : 'api-key',
        source: 'cloud-sync',
      });
    }
    return { ok: true, hit: records.length > 0, records };
  }

  /**
   * Dispatch internal desktop control requests (`POST /desktop/cloud-credentials`).
   * @param {{ action: string, ref?: string, key?: string, spaceId?: string | null }} request
   * @param {{ spaceId?: string | null }} [defaultOpts]
   */
  async handleDesktopControlRequest(request, defaultOpts = {}) {
    const opts = { spaceId: request?.spaceId ?? defaultOpts?.spaceId ?? null };
    switch (request?.action) {
      case 'resolve-ref':
        return await this.resolveDesktopRef(String(request.ref || ''), opts);
      case 'describe-ref':
        return await this.describeDesktopRef(String(request.ref || ''), opts);
      case 'read-record':
        return await this.readDesktopRecord(String(request.key || ''), opts);
      case 'list-records':
        return await this.listDesktopRecords(opts);
      default:
        throw createCloudError('VALIDATION_ERROR', `Unsupported cloud credential action: ${String(request?.action || '')}`);
    }
  }

  /**
   * Clear in-memory minted token and synced API-key caches (e.g., on sign-out).
   */
  clearCache() {
    this.accessTokenCache.clear();
    this.syncedSecretCache.clear();
  }
}

module.exports = {
  FIVE_MINUTES_MS,
  DEFAULT_ROUTING_POLICY,
  CloudBackedCredentialProvider,
  normalizeRoutingPolicy,
};
