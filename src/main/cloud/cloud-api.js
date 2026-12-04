'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');
const { killProcessTree, spawnTreeOptions } = require('../../shared/process-tree');
const { constantTimeEqual } = require('../../shared/secret');
const { createCloudError, errorMessageOf, isPlainObject, normalizeNonEmptyId, normalizeServerOrigin } = require('./crypto-envelope');

const MAX_BUILD_OUTPUT_BYTES = 512 * 1024;
const BUILD_COMMAND_TIMEOUT_MS = 120_000;
const SHELL_META_RE = /[;|&`$\r\n<>]/;
const SUBSCRIPTION_BOOLEAN_KEYS = ['allowCloudSandbox', 'allowHandoff', 'allowBundleSync', 'enforcementEnabled'];
const SUBSCRIPTION_MINUTE_KEYS = ['includedComputeMinutes', 'usedComputeMinutes', 'remainingComputeMinutes'];
const SPACE_BOOLEAN_KEYS = ['sandboxMachineSizeExplicit', 'sandboxConfigAllowed'];

/**
 * Require all named keys to exist as strict boolean primitives.
 * @param {Record<string, any>} obj
 * @param {string[]} keys
 * @param {string} errorMessage
 */
function assertRequiredStrictBooleans(obj, keys, errorMessage) {
  for (const key of keys) {
    if (!(key in obj) || typeof obj[key] !== 'boolean') {
      throw createCloudError('INVALID_RESPONSE', errorMessage);
    }
  }
}

/**
 * Require all named keys to exist as finite numbers meeting `allowZero ? >= 0 : > 0`.
 * @param {Record<string, any>} obj
 * @param {string[]} keys
 * @param {boolean} allowZero
 * @param {string} errorMessage
 */
function assertRequiredFiniteNumbers(obj, keys, allowZero, errorMessage) {
  for (const key of keys) {
    const val = obj[key];
    const valid = (key in obj)
      && typeof val === 'number'
      && Number.isFinite(val)
      && (allowZero ? val >= 0 : val > 0);
    if (!valid) {
      throw createCloudError('INVALID_RESPONSE', errorMessage);
    }
  }
}

/**
 * Check that a value is a non-empty string with no leading or trailing whitespace.
 * @param {unknown} val
 * @returns {boolean}
 */
function isStrictUntrimmedId(val) {
  return typeof val === 'string' && val.length > 0 && val.trim() === val;
}

/**
 * Validate strict HTTP 2xx subscription redeem payload receipt.
 * @param {unknown} data
 * @returns {{ subscription: Record<string, any>, redemption: Record<string, any> }}
 */
function validateRedeemSubscriptionReceipt(data) {
  if (!isPlainObject(data) || !isPlainObject(data.subscription) || !isPlainObject(data.redemption)) {
    throw createCloudError('INVALID_RESPONSE', 'Subscription redeem response is missing subscription or redemption receipt');
  }
  const sub = data.subscription;
  const red = data.redemption;
  const subIdOk = isStrictUntrimmedId(sub.subscriptionId);
  const subPlanOk = sub.planId === 'pro' || sub.planId === 'max';
  const redIdOk = isStrictUntrimmedId(red.id);
  const redPlanOk = red.planId === sub.planId;
  const redActionOk = red.action === 'activate' || red.action === 'extend' || red.action === 'upgrade';
  if (!subIdOk || !subPlanOk || !redIdOk || !redPlanOk || !redActionOk) {
    throw createCloudError('INVALID_RESPONSE', 'Subscription redeem response has invalid subscription or redemption fields');
  }
  assertRequiredStrictBooleans(
    sub,
    SUBSCRIPTION_BOOLEAN_KEYS,
    'Subscription redeem response is missing or has invalid subscription boolean field',
  );
  assertRequiredFiniteNumbers(
    sub,
    SUBSCRIPTION_MINUTE_KEYS,
    true,
    'Subscription redeem response is missing or has invalid compute minutes field',
  );
  assertRequiredFiniteNumbers(
    red,
    ['grantedMinutes'],
    true,
    'Subscription redeem response is missing or has invalid grantedMinutes',
  );
  assertRequiredFiniteNumbers(
    red,
    ['durationDays'],
    false,
    'Subscription redeem response is missing or has invalid durationDays',
  );
  return { subscription: sub, redemption: red };
}

/**
 * Validate strict HTTP 2xx space sandbox config payload receipt.
 * @param {unknown} data
 * @param {string} spaceId
 * @returns {{ space: Record<string, any>, sandboxMachineSize: 's_1c2g' | 'm_2c4g' }}
 */
function validateSpaceSandboxReceipt(data, spaceId) {
  if (!isPlainObject(data)) {
    throw createCloudError('INVALID_RESPONSE', 'Space sandbox config response must be an object');
  }
  if (data.space !== undefined && data.space !== null && !isPlainObject(data.space)) {
    throw createCloudError('INVALID_RESPONSE', 'Space sandbox config response has invalid space wrapper');
  }
  const space = isPlainObject(data.space) ? data.space : data;
  if (!isPlainObject(space) || typeof space.id !== 'string' || space.id !== spaceId) {
    throw createCloudError('INVALID_RESPONSE', 'Space sandbox config response is missing matching space id');
  }
  const rawSize = space.sandboxMachineSize;
  if (rawSize !== 's_1c2g' && rawSize !== 'm_2c4g') {
    throw createCloudError('INVALID_RESPONSE', 'Space sandbox config response is missing valid sandboxMachineSize');
  }
  assertRequiredStrictBooleans(
    space,
    SPACE_BOOLEAN_KEYS,
    'Space sandbox config response is missing or has invalid boolean flag',
  );
  const validOwner = ('ownerUserId' in space) && (
    space.ownerUserId === null || isStrictUntrimmedId(space.ownerUserId)
  );
  if (!validOwner) {
    throw createCloudError('INVALID_RESPONSE', 'Space sandbox config response is missing or has invalid ownerUserId');
  }
  return { space, sandboxMachineSize: rawSize };
}

/**
 * Unwrap standard `{ ok, data, error }` Wisle-Cloud JSON envelopes.
 * @param {Response} response
 * @param {string} fallbackCode
 * @returns {Promise<any>}
 */
async function unwrapApiResponse(response, fallbackCode) {
  const payload = /** @type {any} */ (await response.json().catch(() => null));
  if (!response.ok || (payload && payload.ok === false)) {
    const apiErr = payload && payload.error;
    const code = apiErr && typeof apiErr.code === 'string' ? apiErr.code : fallbackCode;
    const message = apiErr && typeof apiErr.message === 'string'
      ? apiErr.message
      : `Wisle-Cloud API failed with HTTP ${response.status}`;
    const err = createCloudError(code, message);
    if (apiErr && apiErr.details !== undefined) {
      /** @type {any} */ (err).details = apiErr.details;
    }
    throw err;
  }
  if (payload && payload.ok === true && 'data' in payload) {
    return payload.data;
  }
  return payload;
}

/**
 * Create REST client bound to `fetchImpl` for Wisle-Cloud `/api/v1/*` endpoints.
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
function createCloudApiClient(options = {}) {
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch;

  /**
   * @param {string} serverOrigin
   * @param {string} apiPath
   * @param {{ method?: string, accessToken?: string, body?: unknown, fallbackCode?: string, timeoutMs?: number }} [reqOpts]
   */
  async function requestJson(serverOrigin, apiPath, reqOpts = {}) {
    const origin = normalizeServerOrigin(serverOrigin);
    const url = new URL(apiPath, origin).toString();
    /** @type {Record<string, string>} */
    const headers = { Accept: 'application/json' };
    if (typeof reqOpts.accessToken === 'string' && reqOpts.accessToken.trim()) {
      headers.Authorization = `Bearer ${reqOpts.accessToken.trim()}`;
    }
    /** @type {string | undefined} */
    let bodyText;
    if (reqOpts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyText = JSON.stringify(reqOpts.body);
    }
    const timeoutMs = Number.isFinite(reqOpts.timeoutMs) && Number(reqOpts.timeoutMs) > 0
      ? Number(reqOpts.timeoutMs)
      : 15_000;
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
    /** @type {Response} */
    let response;
    try {
      response = await fetchImpl(url, {
        method: reqOpts.method || 'GET',
        headers,
        body: bodyText,
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      const msg = errorMessageOf(error) || `无法连接到服务器 ${origin}`;
      throw createCloudError('SERVER_UNREACHABLE', `无法连接服务器 ${origin}：${msg}`);
    }
    return await unwrapApiResponse(response, reqOpts.fallbackCode || 'CLOUD_API_FAILED');
  }

  /** @param {string} serverOrigin */
  async function getServerInfo(serverOrigin) {
    return await requestJson(serverOrigin, '/api/v1/server-info', {
      method: 'GET',
      fallbackCode: 'SERVER_INFO_FAILED',
      timeoutMs: 5_000,
    });
  }

  /**
   * @param {string} serverOrigin
   * @param {{ email: string, password: string, displayName?: string, register?: boolean }} payload
   */
  async function signInWithPassword(serverOrigin, payload) {
    const email = normalizeNonEmptyId(payload.email, 'email', 320);
    const password = normalizeNonEmptyId(payload.password, 'password', 512);
    if (payload.register) {
      const localPart = email.includes('@') ? email.split('@')[0] : email;
      const sanitized = localPart.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^[_.-]+|[_.-]+$/g, '');
      const username = sanitized.length >= 3
        ? sanitized.slice(0, 64)
        : `wisle_${crypto.createHash('sha1').update(email).digest('hex').slice(0, 8)}`;
      return await requestJson(serverOrigin, '/api/v1/auth/register', {
        method: 'POST',
        body: {
          username,
          email,
          password,
          displayName: typeof payload.displayName === 'string' && payload.displayName.trim()
            ? payload.displayName.trim()
            : undefined,
        },
        fallbackCode: 'AUTH_REGISTER_FAILED',
      });
    }
    return await requestJson(serverOrigin, '/api/v1/auth/login', {
      method: 'POST',
      body: {
        usernameOrEmail: email,
        password,
      },
      fallbackCode: 'AUTH_LOGIN_FAILED',
    });
  }

  /**
   * @param {string} serverOrigin
   * @param {string} accessToken
   */
  async function fetchCurrentUser(serverOrigin, accessToken) {
    return await requestJson(serverOrigin, '/api/v1/auth/me', {
      method: 'GET',
      accessToken,
      fallbackCode: 'AUTH_ME_FAILED',
    });
  }

  /**
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {string | null} [refreshToken]
   */
  async function logout(serverOrigin, accessToken, refreshToken = null) {
    return await requestJson(serverOrigin, '/api/v1/auth/logout', {
      method: 'POST',
      accessToken,
      body: refreshToken ? { refreshToken } : {},
      fallbackCode: 'AUTH_LOGOUT_FAILED',
    });
  }

  /**
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {{ deviceId?: string, spaceId?: string, name: string, platform: string, arch: string, clientVersion: string, capabilities?: string[] }} body
   */
  async function registerDevice(serverOrigin, accessToken, body) {
    return await requestJson(serverOrigin, '/api/v1/devices/register', {
      method: 'POST',
      accessToken,
      body,
      fallbackCode: 'DEVICE_REGISTER_FAILED',
    });
  }

  /**
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {string} [spaceId]
   */
  async function listDevices(serverOrigin, accessToken, spaceId) {
    const query = spaceId ? `?spaceId=${encodeURIComponent(spaceId)}` : '';
    return await requestJson(serverOrigin, `/api/v1/devices${query}`, {
      method: 'GET',
      accessToken,
      fallbackCode: 'DEVICE_LIST_FAILED',
    });
  }

  /**
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {string} deviceId
   * @param {string} [reason]
   */
  async function revokeDevice(serverOrigin, accessToken, deviceId, reason) {
    return await requestJson(serverOrigin, `/api/v1/devices/${encodeURIComponent(deviceId)}/revoke`, {
      method: 'POST',
      accessToken,
      body: reason ? { reason } : {},
      fallbackCode: 'DEVICE_REVOKE_FAILED',
    });
  }

  /**
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {string} spaceId
   * @param {Record<string, any>} body
   */
  async function createStandingGrantRemote(serverOrigin, accessToken, spaceId, body) {
    return await requestJson(serverOrigin, `/api/v1/spaces/${encodeURIComponent(spaceId)}/standing-grants`, {
      method: 'POST',
      accessToken,
      body,
      fallbackCode: 'STANDING_GRANT_SYNC_FAILED',
    });
  }

  /**
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {string} spaceId
   * @param {string} grantId
   */
  async function revokeStandingGrantRemote(serverOrigin, accessToken, spaceId, grantId) {
    return await requestJson(
      serverOrigin,
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/standing-grants/${encodeURIComponent(grantId)}`,
      {
        method: 'DELETE',
        accessToken,
        fallbackCode: 'STANDING_GRANT_REVOKE_FAILED',
      },
    );
  }

  /**
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {string} spaceId
   * @param {Record<string, any>} body
   */
  async function uploadHandoff(serverOrigin, accessToken, spaceId, body) {
    return await requestJson(serverOrigin, `/api/v1/spaces/${encodeURIComponent(spaceId)}/handoffs`, {
      method: 'POST',
      accessToken,
      body,
      fallbackCode: 'HANDOFF_UPLOAD_FAILED',
    });
  }

  /**
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {string} spaceId
   * @param {string} snapshotId
   */
  async function fetchHandoff(serverOrigin, accessToken, spaceId, snapshotId) {
    return await requestJson(
      serverOrigin,
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/handoffs/${encodeURIComponent(snapshotId)}`,
      {
        method: 'GET',
        accessToken,
        fallbackCode: 'HANDOFF_FETCH_FAILED',
      },
    );
  }

  /**
   * List configured external OAuth/OIDC providers (`GET /api/v1/auth/providers`).
   * @param {string} serverOrigin
   */
  async function listAuthProviders(serverOrigin) {
    const origin = normalizeServerOrigin(serverOrigin);
    const url = new URL('/api/v1/auth/providers', origin).toString();
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (response.status === 404) return { providers: [] };
    return await unwrapApiResponse(response, 'AUTH_PROVIDERS_FAILED');
  }

  /**
   * Fetch Wisle Cloud billing account summary (`GET /api/v1/billing/account`).
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {{ spaceId?: string }} [opts]
   */
  async function getBillingAccount(serverOrigin, accessToken, opts = {}) {
    const query = typeof opts?.spaceId === 'string' && opts.spaceId.trim()
      ? `?spaceId=${encodeURIComponent(opts.spaceId.trim())}`
      : '';
    return await requestJson(serverOrigin, `/api/v1/billing/account${query}`, {
      method: 'GET',
      accessToken,
      fallbackCode: 'BILLING_ACCOUNT_FAILED',
    });
  }

  /**
   * Fetch Wisle Cloud billing ledger items (`GET /api/v1/billing/ledger`).
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {{ spaceId?: string, limit?: number, offset?: number, kind?: string }} [opts]
   */
  async function listBillingLedger(serverOrigin, accessToken, opts = {}) {
    const params = new URLSearchParams();
    if (typeof opts?.spaceId === 'string' && opts.spaceId.trim()) params.set('spaceId', opts.spaceId.trim());
    if (Number.isInteger(opts?.limit) && Number(opts.limit) > 0) params.set('limit', String(opts.limit));
    if (Number.isInteger(opts?.offset) && Number(opts.offset) >= 0) params.set('offset', String(opts.offset));
    if (typeof opts?.kind === 'string' && opts.kind.trim()) params.set('kind', opts.kind.trim());
    const qs = params.toString();
    return await requestJson(serverOrigin, `/api/v1/billing/ledger${qs ? `?${qs}` : ''}`, {
      method: 'GET',
      accessToken,
      fallbackCode: 'BILLING_LEDGER_FAILED',
    });
  }

  /**
   * Fetch Wisle Cloud subscription summary (`GET /api/v1/billing/subscription`).
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {{ spaceId?: string }} [opts]
   */
  async function getBillingSubscription(serverOrigin, accessToken, opts = {}) {
    const query = typeof opts?.spaceId === 'string' && opts.spaceId.trim()
      ? `?spaceId=${encodeURIComponent(opts.spaceId.trim())}`
      : '';
    return await requestJson(serverOrigin, `/api/v1/billing/subscription${query}`, {
      method: 'GET',
      accessToken,
      fallbackCode: 'BILLING_SUBSCRIPTION_FAILED',
    });
  }

  /**
   * Redeem a Wisle Cloud subscription activation code (`POST /api/v1/billing/redeem`).
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {{ code: string, spaceId?: string }} body
   */
  async function redeemSubscriptionCode(serverOrigin, accessToken, body) {
    const data = await requestJson(serverOrigin, '/api/v1/billing/redeem', {
      method: 'POST',
      accessToken,
      body,
      fallbackCode: 'SUBSCRIPTION_REDEEM_FAILED',
    });
    validateRedeemSubscriptionReceipt(data);
    return data;
  }

  /**
   * Update active space cloud sandbox machine size (`PATCH /api/v1/spaces/:spaceId/sandbox-config`).
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {string} spaceId
   * @param {{ machineSize: 's_1c2g' | 'm_2c4g' }} body
   */
  async function setSpaceSandboxConfig(serverOrigin, accessToken, spaceId, body) {
    const data = await requestJson(
      serverOrigin,
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/sandbox-config`,
      {
        method: 'PATCH',
        accessToken,
        body,
        fallbackCode: 'SPACE_SANDBOX_CONFIG_FAILED',
      },
    );
    validateSpaceSandboxReceipt(data, spaceId);
    return data;
  }

  /**
   * Upload a Portable Session Bundle v1 to create a Space cloud session (`POST /api/v1/spaces/:spaceId/sessions/import`).
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {string} spaceId
   * @param {Record<string, any>} bundlePayload
   */
  async function importSessionBundle(serverOrigin, accessToken, spaceId, bundlePayload) {
    return await requestJson(
      serverOrigin,
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/sessions/import`,
      {
        method: 'POST',
        accessToken,
        body: bundlePayload,
        fallbackCode: 'SESSION_BUNDLE_IMPORT_FAILED',
      },
    );
  }

  /**
   * Export a Space session as Portable Session Bundle v1 (`POST /api/v1/spaces/:spaceId/sessions/:sessionId/export`).
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {string} spaceId
   * @param {string} sessionId
   * @param {Record<string, any>} [body]
   */
  async function exportSessionBundle(serverOrigin, accessToken, spaceId, sessionId, body = {}) {
    return await requestJson(
      serverOrigin,
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/sessions/${encodeURIComponent(sessionId)}/export`,
      {
        method: 'POST',
        accessToken,
        body,
        fallbackCode: 'SESSION_BUNDLE_EXPORT_FAILED',
      },
    );
  }

  /**
   * Fetch a persisted Portable Session Bundle v1 by id (`GET /api/v1/spaces/:spaceId/bundles/:bundleId`).
   * @param {string} serverOrigin
   * @param {string} accessToken
   * @param {string} spaceId
   * @param {string} bundleId
   */
  async function fetchSessionBundle(serverOrigin, accessToken, spaceId, bundleId) {
    return await requestJson(
      serverOrigin,
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/bundles/${encodeURIComponent(bundleId)}`,
      {
        method: 'GET',
        accessToken,
        fallbackCode: 'SESSION_BUNDLE_FETCH_FAILED',
      },
    );
  }

  return {
    getServerInfo,
    signInWithPassword,
    fetchCurrentUser,
    logout,
    registerDevice,
    listDevices,
    revokeDevice,
    createStandingGrantRemote,
    revokeStandingGrantRemote,
    uploadHandoff,
    fetchHandoff,
    listAuthProviders,
    getBillingAccount,
    getBillingSubscription,
    redeemSubscriptionCode,
    setSpaceSandboxConfig,
    listBillingLedger,
    importSessionBundle,
    exportSessionBundle,
    fetchSessionBundle,
  };
}

/**
 * Extract optional string property cleanly from a plain object.
 * @param {Record<string, any>} obj
 * @param {string} key
 * @returns {string | undefined}
 */
function optionalStr(obj, key) {
  return typeof obj[key] === 'string' ? obj[key] : undefined;
}

/**
 * Decode JSON `wisle-git-pack-v1` envelope stored in `patchPayload`.
 * Verifies outer `stageHandoff` canonical SHA-256 when present and returns inner
 * Git packfile SHA-256 (`envelope.bundleSha256`) for `restoreToWorktree`.
 * @param {Record<string, any>} remoteSnapshot
 * @param {string} trimmed
 */
function decodeJsonPatchPayload(remoteSnapshot, trimmed) {
  if (typeof remoteSnapshot.bundleSha256 === 'string' && typeof remoteSnapshot.baseCommitSha === 'string') {
    const canonicalOuter = JSON.stringify({
      baseCommitSha: remoteSnapshot.baseCommitSha,
      patchPayload: remoteSnapshot.patchPayload ?? trimmed,
      untrackedFiles: Array.isArray(remoteSnapshot.untrackedFiles) ? remoteSnapshot.untrackedFiles : [],
    });
    const computedOuter = crypto.createHash('sha256').update(canonicalOuter, 'utf8').digest('hex');
    if (!constantTimeEqual(computedOuter, remoteSnapshot.bundleSha256)) {
      throw createCloudError('HANDOFF_DIGEST_MISMATCH', 'Staged handoff canonical bundleSha256 mismatch');
    }
  }
  let envelope;
  try {
    envelope = JSON.parse(trimmed);
  } catch {
    throw createCloudError('HANDOFF_PAYLOAD_INVALID', 'Malformed JSON handoff pack envelope');
  }
  if (!isPlainObject(envelope) || typeof envelope.packBase64 !== 'string') {
    throw createCloudError('HANDOFF_PAYLOAD_INVALID', 'Handoff envelope missing packBase64');
  }
  return {
    packBuffer: Buffer.from(envelope.packBase64, 'base64'),
    bundleSha256: optionalStr(envelope, 'bundleSha256') ?? optionalStr(remoteSnapshot, 'bundleSha256'),
    snapshotCommitSha: optionalStr(envelope, 'snapshotCommitSha'),
    refName: optionalStr(envelope, 'refName'),
    expectedBaseSha: optionalStr(envelope, 'baseSha') ?? null,
    expectedFingerprint: envelope.fingerprint,
  };
}

/**
 * Decode packed handoff payload downloaded from Wisle-Cloud into `restoreToWorktree` inputs.
 * Supports both JSON envelope (`format: 'wisle-git-pack-v1'`) stored in `patchPayload`
 * and direct `packBase64` fields.
 * @param {Record<string, any>} remoteSnapshot
 * @returns {{
 *   packBuffer: Buffer,
 *   bundleSha256?: string,
 *   snapshotCommitSha?: string,
 *   refName?: string,
 *   expectedBaseSha?: string | null,
 *   expectedFingerprint?: any,
 * }}
 */
function decodeRemoteHandoffPayload(remoteSnapshot) {
  if (!isPlainObject(remoteSnapshot)) {
    throw createCloudError('HANDOFF_PAYLOAD_INVALID', 'Remote handoff snapshot must be an object');
  }
  if (typeof remoteSnapshot.packBase64 === 'string' && remoteSnapshot.packBase64.trim()) {
    return {
      packBuffer: Buffer.from(remoteSnapshot.packBase64.trim(), 'base64'),
      bundleSha256: optionalStr(remoteSnapshot, 'bundleSha256'),
      snapshotCommitSha: optionalStr(remoteSnapshot, 'snapshotCommitSha'),
      refName: optionalStr(remoteSnapshot, 'refName'),
      expectedBaseSha: optionalStr(remoteSnapshot, 'baseCommitSha') ?? null,
      expectedFingerprint: remoteSnapshot.fingerprint,
    };
  }
  const patch = optionalStr(remoteSnapshot, 'patchPayload')?.trim() || '';
  if (!patch) {
    throw createCloudError('HANDOFF_PAYLOAD_INVALID', 'Remote handoff does not contain packfile payload');
  }
  if (patch.startsWith('{')) {
    return decodeJsonPatchPayload(remoteSnapshot, patch);
  }
  return {
    packBuffer: Buffer.from(patch, 'base64'),
    bundleSha256: optionalStr(remoteSnapshot, 'bundleSha256'),
    snapshotCommitSha: optionalStr(remoteSnapshot, 'snapshotCommitSha'),
    refName: optionalStr(remoteSnapshot, 'refName'),
    expectedBaseSha: optionalStr(remoteSnapshot, 'baseCommitSha') ?? null,
  };
}

/**
 * Parse a simple whitespace-tokenized local build command (no shell operators)
 * into executable + argv array so `runBuildCommand` runs safely with `shell: false`.
 * @param {string} rawCommand
 * @returns {{ command: string, args: string[] }}
 */
function parseSafeBuildCommand(rawCommand) {
  const trimmed = normalizeNonEmptyId(rawCommand, 'runBuildCommand', 1024);
  if (SHELL_META_RE.test(trimmed)) {
    throw createCloudError('VALIDATION_ERROR', 'runBuildCommand forbids shell chaining characters');
  }
  /** @type {string[]} */
  const tokens = [];
  const tokenRe = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = tokenRe.exec(trimmed)) !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3]);
  }
  if (tokens.length === 0) {
    throw createCloudError('VALIDATION_ERROR', 'runBuildCommand is empty');
  }
  const [command, ...args] = tokens;
  const exe = path.basename(command).toLowerCase();
  if (exe === 'cmd' || exe === 'cmd.exe' || exe === 'powershell' || exe === 'powershell.exe' || exe === 'sh' || exe === 'bash') {
    throw createCloudError('VALIDATION_ERROR', `Direct shell binary is forbidden in runBuildCommand: ${exe}`);
  }
  return { command, args };
}

/**
 * Run a bounded local build command inside an authorized repository directory (`shell: false`).
 * @param {string} cwd
 * @param {string} rawCommand
 * @returns {Promise<{ exitCode: number | null, signal: NodeJS.Signals | null, stdout: string, stderr: string }>}
 */
async function runLocalBuildCommand(cwd, rawCommand) {
  const spec = parseSafeBuildCommand(rawCommand);
  return await new Promise((resolve, reject) => {
    const child = spawn(spec.command, spec.args, {
      cwd,
      shell: false,
      windowsHide: true,
      ...spawnTreeOptions(),
    });
    const pid = typeof child.pid === 'number' ? child.pid : null;
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];
    let total = 0;

    const timer = setTimeout(() => {
      if (pid !== null) void killProcessTree(pid, { graceMs: 500 });
    }, BUILD_COMMAND_TIMEOUT_MS);
    if (typeof timer.unref === 'function') timer.unref();

    /** @param {Buffer[]} list @param {Buffer} chunk */
    const collect = (list, chunk) => {
      if (total >= MAX_BUILD_OUTPUT_BYTES) return;
      const slice = chunk.length > MAX_BUILD_OUTPUT_BYTES - total
        ? chunk.subarray(0, MAX_BUILD_OUTPUT_BYTES - total)
        : chunk;
      total += slice.length;
      list.push(slice);
    };
    if (child.stdout) child.stdout.on('data', (c) => collect(out, Buffer.from(c)));
    if (child.stderr) child.stderr.on('data', (c) => collect(err, Buffer.from(c)));

    child.once('error', (error) => {
      clearTimeout(timer);
      reject(createCloudError('BUILD_COMMAND_FAILED', errorMessageOf(error)));
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({
        exitCode: code,
        signal,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      });
    });
  });
}

module.exports = {
  createCloudApiClient,
  decodeRemoteHandoffPayload,
  runLocalBuildCommand,
  unwrapApiResponse,
  validateRedeemSubscriptionReceipt,
  validateSpaceSandboxReceipt,
};
