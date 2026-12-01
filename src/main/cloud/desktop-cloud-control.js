'use strict';

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const ALLOWED_CREDENTIAL_ACTIONS = new Set([
  'resolve-ref',
  'describe-ref',
  'read-record',
  'list-records',
]);

/**
 * Sanitize an `api-key` credential record.
 * @param {Record<string, any>} raw
 */
function sanitizeApiKeyRecord(raw) {
  /** @type {Record<string, any>} */
  const apiKeyRecord = { kind: 'api-key' };
  if (typeof raw.key === 'string' && raw.key.length > 0) apiKeyRecord.key = raw.key;
  if (raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)) {
    apiKeyRecord.env = { ...raw.env };
  }
  return apiKeyRecord;
}

/**
 * Strip `refresh` / `refreshToken` / client secrets from an OAuth grant record
 * and reject grants whose remaining TTL does not strictly exceed 5 minutes.
 * @param {Record<string, any>} raw
 * @param {() => number} now
 */
function sanitizeOAuthGrantRecord(raw, now) {
  const payload = raw.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const access = typeof payload.access === 'string' && payload.access
    ? payload.access
    : (typeof payload.accessToken === 'string' ? payload.accessToken : '');
  const expires = Number(payload.expires ?? payload.expiresAtMs);
  if (!access || !Number.isFinite(expires) || (expires - now()) <= FIVE_MINUTES_MS) {
    return null;
  }
  return {
    kind: 'grant',
    payload: {
      type: 'oauth',
      access,
      expires: Math.trunc(expires),
    },
  };
}

/**
 * Strip `refresh` / `refreshToken` / client secrets recursively from a credential record
 * and drop OAuth credentials whose remaining lifetime does not strictly exceed 5 minutes.
 * @param {unknown} record
 * @param {() => number} [now]
 */
function sanitizeCloudCredentialRecord(record, now = () => Date.now()) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  const raw = /** @type {Record<string, any>} */ (record);
  if (raw.kind === 'api-key') return sanitizeApiKeyRecord(raw);
  if (raw.kind === 'grant') return sanitizeOAuthGrantRecord(raw, now);
  return null;
}

/**
 * Enforce defense-in-depth redaction on `/desktop/cloud-credentials` responses so
 * `refresh` / `refreshToken` and short-TTL OAuth tokens never leak out of main process.
 * @param {unknown} rawResult
 * @param {string} action
 * @param {() => number} [now]
 */
function sanitizeCloudCredentialsResponse(rawResult, action, now = () => Date.now()) {
  if (!rawResult || typeof rawResult !== 'object' || Array.isArray(rawResult)) {
    return action === 'list-records' ? { ok: true, hit: false, records: [] } : { ok: true, hit: false };
  }
  const resObj = /** @type {Record<string, any>} */ (rawResult);
  if (action === 'read-record') {
    if (!resObj.hit) return { ok: true, hit: false };
    const cleanRecord = sanitizeCloudCredentialRecord(resObj.record, now);
    if (!cleanRecord) return { ok: true, hit: false };
    return {
      ok: true,
      hit: true,
      source: typeof resObj.source === 'string' && resObj.source ? resObj.source : 'cloud-sync',
      record: cleanRecord,
    };
  }
  const copy = /** @type {Record<string, any>} */ ({ ...resObj, ok: resObj.ok !== false });
  delete copy.refresh;
  delete copy.refreshToken;
  delete copy.refresh_token;
  delete copy.clientSecret;
  delete copy.client_secret;
  return copy;
}

/**
 * Validate `POST /desktop/cloud-credentials` payload and validate required arguments per action.
 * @param {unknown} payload
 * @returns {{ ok: true, request: { action: string, ref?: string, key?: string, spaceId?: string } } | { ok: false, error: string }}
 */
function parseCloudCredentialRequest(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'cloud-credentials body must be a JSON object' };
  }
  const body = /** @type {Record<string, any>} */ (payload);
  const action = typeof body.action === 'string' ? body.action.trim() : '';
  if (!ALLOWED_CREDENTIAL_ACTIONS.has(action)) {
    return { ok: false, error: `unsupported cloud-credentials action: ${action || 'missing'}` };
  }
  if ((action === 'resolve-ref' || action === 'describe-ref') && (typeof body.ref !== 'string' || !body.ref.trim())) {
    return { ok: false, error: `${action} requires non-empty ref` };
  }
  if (action === 'read-record' && (typeof body.key !== 'string' || !body.key.trim())) {
    return { ok: false, error: 'read-record requires non-empty key' };
  }
  return {
    ok: true,
    request: {
      action,
      ...(typeof body.ref === 'string' && body.ref.trim() ? { ref: body.ref.trim() } : {}),
      ...(typeof body.key === 'string' && body.key.trim() ? { key: body.key.trim() } : {}),
      ...(typeof body.spaceId === 'string' && body.spaceId.trim() ? { spaceId: body.spaceId.trim() } : {}),
    },
  };
}

/**
 * Handle `POST /desktop/cloud-credentials` via `desktop.cloudCredentials`.
 * @param {any} req
 * @param {any} res
 * @param {any} desktop
 * @param {{ readJsonPayload: Function, sendJson: Function, badRequest: Function }} io
 */
async function handleDesktopCloudCredentials(req, res, desktop, { readJsonPayload, sendJson, badRequest }) {
  const payload = await readJsonPayload(req, res);
  if (!payload) return;
  const parsed = parseCloudCredentialRequest(payload);
  if (!parsed.ok) {
    badRequest(res, parsed.error);
    return;
  }
  if (typeof desktop.cloudCredentials !== 'function') {
    const empty = parsed.request.action === 'list-records'
      ? { ok: true, hit: false, records: [] }
      : { ok: true, hit: false };
    sendJson(res, 200, empty);
    return;
  }
  const raw = await desktop.cloudCredentials(parsed.request);
  sendJson(res, 200, sanitizeCloudCredentialsResponse(raw, parsed.request.action));
}

/**
 * Handle `POST /desktop/cloud-status` via `desktop.cloudStatus`.
 * @param {any} req
 * @param {any} res
 * @param {any} desktop
 * @param {{ readJsonPayload: Function, sendJson: Function }} io
 */
async function handleDesktopCloudStatus(req, res, desktop, { readJsonPayload, sendJson }) {
  const payload = await readJsonPayload(req, res);
  if (!payload) return;
  if (typeof desktop.cloudStatus !== 'function') {
    sendJson(res, 200, {
      ok: true,
      signedIn: false,
      serverOrigin: null,
      activeSpaceId: null,
      deviceId: null,
    });
    return;
  }
  const status = await desktop.cloudStatus(payload);
  sendJson(res, 200, {
    ok: true,
    signedIn: Boolean(status?.signedIn),
    serverOrigin: typeof status?.serverOrigin === 'string' && status.serverOrigin ? status.serverOrigin : null,
    activeSpaceId: typeof status?.activeSpaceId === 'string' && status.activeSpaceId ? status.activeSpaceId : null,
    deviceId: typeof status?.deviceId === 'string' && status.deviceId ? status.deviceId : null,
  });
}

module.exports = {
  FIVE_MINUTES_MS,
  sanitizeCloudCredentialRecord,
  sanitizeCloudCredentialsResponse,
  parseCloudCredentialRequest,
  handleDesktopCloudCredentials,
  handleDesktopCloudStatus,
};
