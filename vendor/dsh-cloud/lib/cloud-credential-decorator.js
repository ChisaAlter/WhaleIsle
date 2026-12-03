/**
 * Wisle Cloud — Mode A Host Credential Decorator (`cloud-credential-decorator.js`).
 *
 * When `DSH_DESKTOP_INSTALL_URL` and an internal control token (`DSH_DESKTOP_INSTALL_TOKEN`
 * via `internalSecret` or explicit test `options.token` / `options.env`, never `process.env`)
 * are present, hot-decorates the host `credentials` service without restart via
 * `ctx.inject(['credentials'], ...)`:
 * - `resolve(ref)` / `describe(ref)` / `readRecord(key)` / `listRecords()` query
 *   `POST ${DSH_DESKTOP_INSTALL_URL}/desktop/cloud-credentials` with `Bearer ${token}`.
 * - On `{ ok: true, hit: true }`, returns Mode A cloud credentials while strictly
 *   stripping `refresh` / `refreshToken` / `clientSecret` from OAuth records and
 *   enforcing `expires > now() + 300_000` (5-minute safety margin).
 * - On `{ hit: false }`, signed out, or channel unavailable (non-strict mode),
 *   transparently delegates to native `base.resolve/describe/readRecord/listRecords`.
 * - Write methods (`set`, `unset`, `modifyRecord`, `deleteRecord`) remain untouched on `base`.
 * - Restores original property descriptors / prototype methods completely on effect disposal.
 */

import { internalSecret } from '../../dsh-shared/lib/internal-secret.mjs';

const FIVE_MINUTES_MS = 300_000;
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Resolve desktop control channel configuration from `DSH_DESKTOP_INSTALL_URL` and
 * in-process `internalSecret` store (or explicit test `options.token` / `options.env`).
 * Never falls back to `process.env.DSH_DESKTOP_INSTALL_TOKEN` (issue #427 fail-closed).
 * @param {{ env?: Record<string, string | undefined>, token?: string }} [options]
 * @returns {{ url: string, token: string, strict: boolean } | null}
 */
export function resolveCredentialControlConfig(options = {}) {
  const hasExplicitEnv = Boolean(options.env && typeof options.env === 'object' && options.env !== process.env);
  const env = hasExplicitEnv ? options.env : process.env;
  const rawUrl = typeof env?.DSH_DESKTOP_INSTALL_URL === 'string' ? env.DSH_DESKTOP_INSTALL_URL.trim() : '';
  const url = rawUrl.replace(/\/+$/, '');
  const explicitEnvToken = hasExplicitEnv && typeof options.env?.DSH_DESKTOP_INSTALL_TOKEN === 'string'
    ? options.env.DSH_DESKTOP_INSTALL_TOKEN.trim()
    : '';
  const token = (typeof options.token === 'string' ? options.token.trim() : '')
    || internalSecret('DSH_DESKTOP_INSTALL_TOKEN').trim()
    || explicitEnvToken;
  if (!url || !token) return null;
  const strict = env?.WISLE_CLOUD_CREDENTIALS_STRICT === '1';
  return { url, token, strict };
}

/**
 * Create an explicit cloud credential error with structured `code`.
 * @param {string} code
 * @param {string} message
 * @returns {Error & { code: string }}
 */
function cloudCredError(code, message) {
  const err = /** @type {Error & { code: string }} */ (new Error(`${code}: ${message}`));
  err.code = code;
  return err;
}

/**
 * Pick the first non-empty string field from candidate keys.
 * @param {Array<[unknown, string | undefined]>} pairs
 * @returns {string}
 */
function pickFirstString(pairs) {
  for (const [obj, prop] of pairs) {
    if (!obj || typeof obj !== 'object') continue;
    const val = prop ? /** @type {any} */ (obj)[prop] : obj;
    if (typeof val === 'string' && val) return val;
  }
  return '';
}

/**
 * Extract Mode A `api-key` credential shape if applicable.
 * @param {Record<string, any> | null} rawRecord
 * @param {Record<string, any>} data
 */
function extractApiKeyRecord(rawRecord, data) {
  const isApiKey = rawRecord?.kind === 'api-key' || data.authKind === 'api_key' || typeof data.apiKey === 'string';
  if (!isApiKey) return undefined;
  const key = pickFirstString([[rawRecord, 'key'], [data, 'apiKey'], [data, 'value']]);
  const env = rawRecord?.env && typeof rawRecord.env === 'object' ? { ...rawRecord.env } : undefined;
  if (!key && !env) return undefined;
  return {
    kind: 'api-key',
    ...(key ? { key } : {}),
    ...(env ? { env } : {}),
  };
}

/**
 * Pick first finite numeric expiration timestamp from Mode A grant payload/envelope.
 * @param {Record<string, any>} rawPayload
 * @param {Record<string, any>} data
 * @returns {number}
 */
function resolveOAuthExpiry(rawPayload, data) {
  for (const cand of [rawPayload.expires, rawPayload.expiresAtMs, data.expiresAtMs, data.expires]) {
    if (cand !== undefined && cand !== null) {
      const n = Number(cand);
      if (Number.isFinite(n)) return n;
    }
  }
  return Number.NaN;
}

/**
 * Strip sensitive refresh/secret keys and enforce TTL > 5 minutes on an OAuth grant record.
 * @param {Record<string, any>} rawPayload
 * @param {Record<string, any>} data
 * @param {string} access
 * @param {() => number} now
 */
function buildSanitizedOAuthGrant(rawPayload, data, access, now) {
  const expires = resolveOAuthExpiry(rawPayload, data);
  if (!Number.isFinite(expires) || expires <= now() + FIVE_MINUTES_MS) {
    throw cloudCredError(
      'CREDENTIAL_TTL_TOO_SHORT',
      'Cloud Mode A OAuth token expires within 5 minutes and cannot be injected safely',
    );
  }
  /** @type {Record<string, any>} */
  const cleanPayload = {};
  const FORBIDDEN_KEYS = new Set(['refresh', 'refreshToken', 'refresh_token', 'clientSecret', 'client_secret']);
  for (const [k, v] of Object.entries(rawPayload)) {
    if (!FORBIDDEN_KEYS.has(k) && v !== undefined) cleanPayload[k] = v;
  }
  delete cleanPayload.accessToken;
  delete cleanPayload.expiresAtMs;
  cleanPayload.type = cleanPayload.type || 'oauth';
  cleanPayload.access = access;
  cleanPayload.expires = Math.trunc(expires);
  return { kind: 'grant', payload: cleanPayload };
}

/**
 * Strip `refresh` / `refreshToken` / `clientSecret` and assert `expires > now() + 300_000`
 * on Mode A OAuth records so host `pi-ai` never enters a local refresh-token race.
 * @param {Record<string, any>} data
 * @param {() => number} now
 * @returns {{ kind: 'api-key', key?: string, env?: Record<string, string> } | { kind: 'grant', payload: Record<string, any> } | undefined}
 */
export function sanitizeCloudCredentialRecord(data, now = () => Date.now()) {
  if (!data || typeof data !== 'object') return undefined;
  const rawRecord = data.record && typeof data.record === 'object' ? data.record : null;
  const apiKeyRec = extractApiKeyRecord(rawRecord, data);
  if (apiKeyRec) return apiKeyRec;

  const rawPayload = rawRecord?.kind === 'grant' && rawRecord.payload && typeof rawRecord.payload === 'object'
    ? rawRecord.payload
    : (data.payload && typeof data.payload === 'object' ? data.payload : data);
  const access = pickFirstString([[rawPayload, 'access'], [rawPayload, 'accessToken'], [data, 'accessToken']]);
  const isOAuth = Boolean(access) || rawRecord?.kind === 'grant' || data.authKind === 'oauth' || rawPayload?.type === 'oauth';
  if (!isOAuth) return undefined;
  if (!access) {
    throw cloudCredError('CREDENTIAL_INVALID', 'Cloud Mode A OAuth record is missing access token');
  }
  return buildSanitizedOAuthGrant(rawPayload, data, access, now);
}

/**
 * Parse error metadata returned from `/desktop/cloud-credentials`.
 * @param {number} status
 * @param {any} data
 */
function buildCloudCredErrorOutcome(status, data) {
  const errObj = data && typeof data.error === 'object' ? data.error : null;
  const msg = typeof data?.error === 'string' ? data.error : (errObj?.message || `HTTP ${status}`);
  const code = pickFirstString([[data, 'code'], [errObj, 'code']]) || 'CREDENTIAL_CLOUD_ERROR';
  return { status: 'unavailable', error: cloudCredError(code, msg), strictHint: Boolean(data?.strict) };
}

/**
 * Call `POST ${url}/desktop/cloud-credentials` with bearer authentication.
 * Returns `{ status: 'hit', data }`, `{ status: 'miss' }`, or `{ status: 'unavailable', error }`.
 * @param {{ url: string, token: string }} control
 * @param {typeof fetch} fetchImpl
 * @param {Record<string, unknown>} body
 */
async function queryCloudCredentials(control, fetchImpl, body) {
  const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined;
  let response;
  try {
    response = await fetchImpl(`${control.url}/desktop/cloud-credentials`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${control.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error || 'network failure');
    return { status: 'unavailable', error: cloudCredError('CREDENTIAL_CHANNEL_UNAVAILABLE', message) };
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    return {
      status: 'unavailable',
      error: cloudCredError('CREDENTIAL_CHANNEL_UNAVAILABLE', `Invalid JSON from desktop control (HTTP ${response.status})`),
    };
  }

  if (!response.ok || !data || data.ok !== true) {
    return buildCloudCredErrorOutcome(response.status, data);
  }
  return data.hit === true ? { status: 'hit', data } : { status: 'miss', data };
}

/**
 * Bind base method safely if present on the target credentials provider.
 * @param {any} target
 * @param {string} methodName
 * @returns {Function | null}
 */
function bindBaseMethod(target, methodName) {
  return typeof target?.[methodName] === 'function' ? target[methodName].bind(target) : null;
}

/**
 * Capture original descriptors and attach wrapped read methods onto `credentials` in-place,
 * returning an idempotent restoration function.
 * @param {any} base
 * @param {{ url: string, token: string, strict: boolean }} control
 * @param {{ fetchImpl: typeof fetch, now: () => number, strict: boolean }} opts
 * @returns {() => void}
 */
function decorateCredentialsInstance(base, control, { fetchImpl, now, strict }) {
  const methods = ['resolve', 'describe', 'readRecord', 'listRecords'];
  /** @type {Map<string, { ownDesc: PropertyDescriptor | undefined, fn: Function | null }>} */
  const originals = new Map();
  for (const name of methods) {
    originals.set(name, {
      ownDesc: Object.getOwnPropertyDescriptor(base, name),
      fn: bindBaseMethod(base, name),
    });
  }
  let active = true;

  const fallbackCall = (name, args) => {
    const fn = originals.get(name)?.fn;
    if (!fn) return undefined;
    return fn(...args);
  };

  const shouldFailStrict = (outcome) => Boolean(strict || outcome?.strictHint);

  base.resolve = async (ref) => {
    if (!active) return fallbackCall('resolve', [ref]);
    const res = await queryCloudCredentials(control, fetchImpl, { action: 'resolve-ref', ref });
    if (res.status === 'hit') {
      const value = typeof res.data.value === 'string' ? res.data.value : '';
      if (value) {
        return {
          value,
          source: typeof res.data.source === 'string' && res.data.source ? res.data.source : 'cloud-sync',
        };
      }
    }
    if (res.status === 'unavailable' && shouldFailStrict(res)) {
      throw res.error;
    }
    return fallbackCall('resolve', [ref]);
  };

  base.describe = async (ref) => {
    if (!active) return fallbackCall('describe', [ref]);
    const res = await queryCloudCredentials(control, fetchImpl, { action: 'describe-ref', ref });
    if (res.status === 'hit') {
      const info = res.data.info && typeof res.data.info === 'object' ? res.data.info : res.data;
      return {
        configured: info.configured !== false,
        source: typeof info.source === 'string' && info.source ? info.source : 'cloud-sync',
        writable: typeof info.writable === 'boolean' ? info.writable : false,
        ...(typeof info.masked === 'string' ? { masked: info.masked } : {}),
      };
    }
    if (res.status === 'unavailable' && shouldFailStrict(res)) {
      throw res.error;
    }
    return fallbackCall('describe', [ref]);
  };

  base.readRecord = async (key) => {
    if (!active) return fallbackCall('readRecord', [key]);
    const res = await queryCloudCredentials(control, fetchImpl, { action: 'read-record', key });
    if (res.status === 'hit') {
      const sanitized = sanitizeCloudCredentialRecord(res.data, now);
      if (sanitized !== undefined) return sanitized;
    }
    if (res.status === 'unavailable' && shouldFailStrict(res)) {
      throw res.error;
    }
    return fallbackCall('readRecord', [key]);
  };

  base.listRecords = async () => {
    if (!active) return fallbackCall('listRecords', []);
    const baseEntries = (await fallbackCall('listRecords', [])) ?? [];
    const res = await queryCloudCredentials(control, fetchImpl, { action: 'list-records' });
    if (res.status === 'unavailable' && shouldFailStrict(res)) {
      throw res.error;
    }
    if (res.status !== 'hit') {
      return baseEntries;
    }
    const rawCloud = Array.isArray(res.data.records)
      ? res.data.records
      : (Array.isArray(res.data.items) ? res.data.items : []);
    /** @type {Map<string, { key: any, kind: any }>} */
    const merged = new Map();
    for (const entry of Array.isArray(baseEntries) ? baseEntries : []) {
      if (entry && entry.key) merged.set(String(entry.key), entry);
    }
    for (const entry of rawCloud) {
      if (entry && entry.key) {
        merged.set(String(entry.key), {
          key: entry.key,
          kind: entry.kind === 'api-key' ? 'api-key' : 'grant',
        });
      }
    }
    return [...merged.values()];
  };

  return () => {
    if (!active) return;
    active = false;
    for (const [name, saved] of originals.entries()) {
      if (saved.ownDesc) {
        Object.defineProperty(base, name, saved.ownDesc);
      } else {
        delete base[name];
      }
    }
  };
}

/**
 * Hot-decorate `ctx.credentials` when desktop install-control credentials channel is configured.
 * Automatically restores original methods when the Cordis effect disposes.
 * @param {any} ctx
 * @param {{ env?: Record<string, string | undefined>, token?: string, fetchImpl?: typeof fetch, now?: () => number, strict?: boolean }} [options]
 * @returns {{ active: boolean, dispose: () => void }}
 */
export function registerCloudCredentialDecorator(ctx, options = {}) {
  const control = resolveCredentialControlConfig(options);
  if (!control || !ctx || typeof ctx.inject !== 'function') {
    return { active: false, dispose: () => undefined };
  }
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { active: false, dispose: () => undefined };
  }
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const strict = typeof options.strict === 'boolean' ? options.strict : control.strict;

  /** @type {(() => void) | null} */
  let restoreFn = null;
  const dispose = () => {
    if (restoreFn) {
      restoreFn();
      restoreFn = null;
    }
  };

  ctx.inject(['credentials'], (credCtx) => {
    const base = credCtx?.credentials;
    if (!base || typeof base !== 'object') return undefined;
    dispose();
    restoreFn = decorateCredentialsInstance(base, control, { fetchImpl, now, strict });
    const effectHost = typeof credCtx.effect === 'function' ? credCtx : (typeof ctx?.effect === 'function' ? ctx : null);
    if (effectHost) {
      effectHost.effect(() => dispose, 'dsh-cloud: cloud-credential-decorator');
    }
    return dispose;
  });

  return { active: true, dispose };
}
