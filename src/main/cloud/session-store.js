'use strict';

/**
 * Cloud user session store (`cloud-session.json`).
 *
 * Security invariants:
 * - Encrypted solely with injected OS `safeStorage` (DPAPI); fails closed if
 *   keychain encryption is unavailable (no plaintext fallback on write or read).
 * - Physically isolated from `cloud-devices.json`: device credentials (`deviceId`,
 *   `deviceSecret`, `devices`) are never stored or echoed by this store.
 * - Logout (`clear`) immediately deletes `cloud-session.json` from disk.
 */

const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFileSync, safeRemoveSync } = require('../../shared/fs-safe');
const {
  DEFAULT_ENVELOPE_SCHEME,
  assertRegularWriteTarget,
  canUseSafeStorage,
  createCloudError,
  decryptEnvelope,
  encryptPayload,
  errorCodeOf,
  isPlainObject,
  normalizeNonEmptyId,
  normalizeServerOrigin,
  readFileNoFollowSync,
  resolveSafeStorage,
} = require('./crypto-envelope');

const SESSION_FILENAME = 'cloud-session.json';
const SESSION_ENVELOPE_SCHEME = DEFAULT_ENVELOPE_SCHEME;
const FORBIDDEN_DEVICE_KEYS = ['deviceSecret', 'deviceId', 'devices', 'ciphertext'];

/**
 * @typedef {import('./crypto-envelope').SafeStorageLike} SafeStorageLike
 */

/**
 * @typedef {object} CloudSessionRecord
 * @property {number} version
 * @property {string} serverOrigin
 * @property {string} serverId
 * @property {'official' | 'self-hosted' | ''} serverMode
 * @property {string} userId
 * @property {string} email
 * @property {string} username
 * @property {string} displayName
 * @property {string} avatarUrl
 * @property {string} activeSpaceId
 * @property {string} defaultSpaceId
 * @property {string} accessToken
 * @property {string} refreshToken
 * @property {number | null} expiresAtMs
 * @property {number} updatedAtMs
 */

/**
 * @typedef {object} CloudSessionLoadResult
 * @property {'ok' | 'empty' | 'invalid' | 'keychain-unavailable' | 'decrypt-failed' | 'unreadable'} status
 * @property {CloudSessionRecord | null} session
 * @property {unknown} error
 */

/**
 * @param {unknown} value
 * @returns {string}
 */
function optionalTrimmedString(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return /[\0\r\n]/.test(trimmed) ? '' : trimmed;
}

/**
 * @param {unknown} value
 * @returns {'official' | 'self-hosted' | ''}
 */
function normalizeServerMode(value) {
  if (value === 'official' || value === 'self-hosted') return value;
  return '';
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function optionalTimestampMs(value) {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : null;
}

/**
 * Project strictly whitelisted user-session fields so device secrets can never
 * leak into `cloud-session.json`.
 * @param {unknown} input
 * @param {number} updatedAtMs
 * @returns {CloudSessionRecord}
 */
function sanitizeSessionRecord(input, updatedAtMs) {
  if (!isPlainObject(input)) {
    throw createCloudError('VALIDATION_ERROR', 'Cloud session must be a plain object');
  }
  const serverOrigin = normalizeServerOrigin(input.serverOrigin);
  const userId = normalizeNonEmptyId(input.userId, 'userId', 256);
  const accessToken = normalizeNonEmptyId(input.accessToken, 'accessToken', 16384);
  const refreshToken = optionalTrimmedString(input.refreshToken);
  return {
    version: 1,
    serverOrigin,
    serverId: optionalTrimmedString(input.serverId),
    serverMode: normalizeServerMode(input.serverMode),
    userId,
    email: optionalTrimmedString(input.email),
    username: optionalTrimmedString(input.username),
    displayName: optionalTrimmedString(input.displayName),
    avatarUrl: optionalTrimmedString(input.avatarUrl),
    activeSpaceId: optionalTrimmedString(input.activeSpaceId),
    defaultSpaceId: optionalTrimmedString(input.defaultSpaceId),
    accessToken,
    refreshToken,
    expiresAtMs: optionalTimestampMs(input.expiresAtMs),
    updatedAtMs,
  };
}

/**
 * Ensure callers cannot mix device credentials into the session store API.
 * @param {Record<string, unknown>} input
 */
function assertNoMixedDeviceCredentials(input) {
  for (const forbidden of FORBIDDEN_DEVICE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(input, forbidden) && input[forbidden] !== undefined) {
      throw createCloudError(
        'MIXED_CREDENTIAL_FORBIDDEN',
        `cloud-session.json must not store device credential field "${forbidden}"`,
      );
    }
  }
}

/**
 * Resolve target path for `cloud-session.json`.
 * @param {{ userDataDir?: string, filePath?: string }} options
 * @returns {string}
 */
function resolveSessionFilePath(options) {
  if (typeof options.filePath === 'string' && options.filePath.trim()) {
    return path.resolve(options.filePath.trim());
  }
  if (typeof options.userDataDir === 'string' && options.userDataDir.trim()) {
    return path.join(path.resolve(options.userDataDir.trim()), SESSION_FILENAME);
  }
  throw createCloudError('VALIDATION_ERROR', 'session-store requires userDataDir or filePath');
}

/**
 * Create a DPAPI-encrypted cloud session store bound to `cloud-session.json`.
 * @param {{
 *   userDataDir?: string,
 *   filePath?: string,
 *   safeStorage?: SafeStorageLike | null,
 *   now?: () => number,
 * }} options
 */
function createCloudSessionStore(options = {}) {
  const filePath = resolveSessionFilePath(options);
  const storage = resolveSafeStorage(options.safeStorage);
  const now = typeof options.now === 'function' ? options.now : () => Date.now();

  /** @returns {boolean} */
  function isEncryptionAvailable() {
    return canUseSafeStorage(storage);
  }

  /**
   * Persist the cloud user session encrypted via DPAPI `safeStorage`.
   * Rejects device credential mixing and never falls back to plaintext.
   * @param {Record<string, unknown>} sessionInput
   * @returns {CloudSessionRecord}
   */
  function save(sessionInput) {
    if (!isPlainObject(sessionInput)) {
      throw createCloudError('VALIDATION_ERROR', 'Cloud session input must be an object');
    }
    assertNoMixedDeviceCredentials(sessionInput);
    const record = sanitizeSessionRecord(sessionInput, now());
    const envelope = encryptPayload(storage, record, SESSION_ENVELOPE_SCHEME);
    assertRegularWriteTarget(filePath);
    atomicWriteFileSync(filePath, `${JSON.stringify(envelope, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    return { ...record };
  }

  /**
   * Load and decrypt `cloud-session.json`. Rejects plaintext files and fails
   * closed whenever OS keychain decryption is unavailable or tampered.
   * @returns {CloudSessionLoadResult}
   */
  function load() {
    const read = readFileNoFollowSync(filePath);
    if (read.status === 'missing') {
      return { status: 'empty', session: null, error: null };
    }
    if (read.status !== 'ok') {
      return { status: 'unreadable', session: null, error: read.error };
    }
    /** @type {unknown} */
    let parsed;
    try {
      parsed = JSON.parse(read.text);
    } catch (error) {
      return { status: 'invalid', session: null, error };
    }
    const decrypted = decryptEnvelope(storage, parsed, SESSION_ENVELOPE_SCHEME);
    if (!decrypted.ok) {
      const status = decrypted.reason === 'invalid-envelope' ? 'invalid' : decrypted.reason;
      return { status, session: null, error: null };
    }
    try {
      const rawObj = isPlainObject(decrypted.data) ? decrypted.data : {};
      const stamp = optionalTimestampMs(rawObj.updatedAtMs) ?? now();
      const session = sanitizeSessionRecord(rawObj, stamp);
      return { status: 'ok', session, error: null };
    } catch (error) {
      return { status: 'invalid', session: null, error };
    }
  }

  /**
   * Convenience reader returning the active session or `null`.
   * @returns {CloudSessionRecord | null}
   */
  function read() {
    const result = load();
    return result.status === 'ok' ? result.session : null;
  }

  /**
   * Physically delete `cloud-session.json` immediately on sign-out.
   * Throws if the file cannot be removed so logout never silently retains tokens.
   * @returns {{ ok: true, removed: boolean }}
   */
  function clear() {
    let existed = false;
    try {
      fs.lstatSync(filePath);
      existed = true;
    } catch (error) {
      if (errorCodeOf(error) === 'ENOENT') {
        return { ok: true, removed: false };
      }
      throw error;
    }
    const removal = safeRemoveSync(filePath);
    if (!removal.ok) {
      throw removal.error || createCloudError('SESSION_CLEAR_FAILED', `Failed to remove ${filePath}`);
    }
    if (fs.existsSync(filePath)) {
      throw createCloudError('SESSION_CLEAR_FAILED', `Session file still exists after clear: ${filePath}`);
    }
    return { ok: true, removed: existed };
  }

  return {
    filePath,
    isEncryptionAvailable,
    save,
    load,
    read,
    clear,
  };
}

module.exports = {
  SESSION_FILENAME,
  SESSION_ENVELOPE_SCHEME,
  createCloudSessionStore,
};
