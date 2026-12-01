'use strict';

/**
 * Shared DPAPI envelope, strict safeStorage resolution, no-follow file reads,
 * and canonical input validators for main-process cloud security stores.
 * No plaintext fallback is ever permitted in this module.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_ENVELOPE_SCHEME = 'dpapi-safeStorage-v1';

/**
 * @typedef {object} SafeStorageLike
 * @property {() => boolean} isEncryptionAvailable
 * @property {(plainText: string) => Buffer} encryptString
 * @property {(cipherText: Buffer) => string} decryptString
 */

/**
 * @typedef {object} EncryptedEnvelope
 * @property {number} version
 * @property {string} scheme
 * @property {string} payload
 */

/**
 * @typedef {Error & { code?: string }} CloudStoreError
 */

/**
 * Create an Error carrying a stable machine-readable `code`.
 * @param {string} code
 * @param {string} message
 * @param {Record<string, unknown>} [extra]
 * @returns {CloudStoreError}
 */
function createCloudError(code, message, extra) {
  const err = /** @type {CloudStoreError} */ (new Error(message));
  err.code = code;
  if (extra && typeof extra === 'object') {
    Object.assign(err, extra);
  }
  return err;
}

/**
 * Narrow an unknown thrown value into a string error code.
 * @param {unknown} error
 * @returns {string}
 */
function errorCodeOf(error) {
  if (error && typeof error === 'object' && 'code' in error) {
    const raw = /** @type {{ code?: unknown }} */ (error).code;
    return typeof raw === 'string' ? raw : '';
  }
  return '';
}

/**
 * Narrow an unknown thrown value into a readable message.
 * @param {unknown} error
 * @returns {string}
 */
function errorMessageOf(error) {
  if (error instanceof Error) return error.message;
  return String(error ?? 'unknown error');
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Resolve the OS safeStorage provider. When a caller explicitly injects a value
 * (including `null` to simulate an unavailable keychain), never fall back to
 * Electron's global module. Outside Electron (plain Node / tests), returns null
 * unless injected.
 * @param {SafeStorageLike | null | undefined} injected
 * @returns {SafeStorageLike | null}
 */
function resolveSafeStorage(injected) {
  if (injected !== undefined) {
    return injected;
  }
  if (!process.versions || !process.versions.electron) {
    return null;
  }
  try {
    const electron = require('electron');
    if (electron && typeof electron === 'object' && 'safeStorage' in electron) {
      return /** @type {{ safeStorage?: SafeStorageLike }} */ (electron).safeStorage || null;
    }
    return null;
  } catch {
    // Plain Node contexts without Electron runtime must treat keychain as absent.
    return null;
  }
}

/**
 * True only when a complete safeStorage implementation reports encryption ready.
 * @param {SafeStorageLike | null | undefined} storage
 * @returns {boolean}
 */
function canUseSafeStorage(storage) {
  try {
    return Boolean(
      storage
      && typeof storage.isEncryptionAvailable === 'function'
      && storage.isEncryptionAvailable() === true
      && typeof storage.encryptString === 'function'
      && typeof storage.decryptString === 'function',
    );
  } catch {
    // A keychain probe that throws is treated as unavailable (fail-closed).
    return false;
  }
}

/**
 * Encrypt a JSON-serializable payload with OS safeStorage. Throws
 * `KEYCHAIN_UNAVAILABLE` rather than ever falling back to plaintext.
 * @param {SafeStorageLike | null | undefined} storage
 * @param {unknown} data
 * @param {string} [scheme]
 * @returns {EncryptedEnvelope}
 */
function encryptPayload(storage, data, scheme = DEFAULT_ENVELOPE_SCHEME) {
  if (!canUseSafeStorage(storage) || !storage) {
    throw createCloudError(
      'KEYCHAIN_UNAVAILABLE',
      'OS keychain encryption is unavailable; plaintext fallback is forbidden',
    );
  }
  const serialized = JSON.stringify(data);
  const encrypted = storage.encryptString(serialized);
  if (!Buffer.isBuffer(encrypted) || encrypted.length === 0) {
    throw createCloudError('KEYCHAIN_ENCRYPT_FAILED', 'safeStorage.encryptString returned empty ciphertext');
  }
  return {
    version: 1,
    scheme,
    payload: encrypted.toString('base64'),
  };
}

/**
 * Decrypt a DPAPI safeStorage envelope. Rejects plaintext objects, wrong scheme,
 * unavailable keychain, or tampered/unparseable payloads.
 * @param {SafeStorageLike | null | undefined} storage
 * @param {unknown} envelope
 * @param {string} [expectedScheme]
 * @returns {{ ok: true, reason: 'ok', data: unknown } | { ok: false, reason: 'invalid-envelope' | 'keychain-unavailable' | 'decrypt-failed', data: null }}
 */
function decryptEnvelope(storage, envelope, expectedScheme = DEFAULT_ENVELOPE_SCHEME) {
  if (
    !isPlainObject(envelope)
    || envelope.version !== 1
    || envelope.scheme !== expectedScheme
    || typeof envelope.payload !== 'string'
    || envelope.payload.length === 0
  ) {
    return { ok: false, reason: 'invalid-envelope', data: null };
  }
  if (!canUseSafeStorage(storage) || !storage) {
    return { ok: false, reason: 'keychain-unavailable', data: null };
  }
  try {
    const cipherBuf = Buffer.from(envelope.payload, 'base64');
    if (cipherBuf.length === 0) {
      return { ok: false, reason: 'decrypt-failed', data: null };
    }
    const plainJson = storage.decryptString(cipherBuf);
    if (typeof plainJson !== 'string' || plainJson.length === 0) {
      return { ok: false, reason: 'decrypt-failed', data: null };
    }
    return { ok: true, reason: 'ok', data: JSON.parse(plainJson) };
  } catch {
    // Decryption or JSON parsing failure must fail closed without throwing raw secrets.
    return { ok: false, reason: 'decrypt-failed', data: null };
  }
}

/**
 * Read a regular UTF-8 file without following symlinks, stripping an optional BOM.
 * @param {string} filePath
 * @returns {{ status: 'ok', text: string, error: null } | { status: 'missing' | 'unsafe-file' | 'unreadable', text: null, error: unknown }}
 */
function readFileNoFollowSync(filePath) {
  /** @type {import('node:fs').Stats} */
  let stat;
  try {
    stat = fs.lstatSync(filePath);
  } catch (error) {
    if (errorCodeOf(error) === 'ENOENT') {
      return { status: 'missing', text: null, error: null };
    }
    return { status: 'unreadable', text: null, error };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return {
      status: 'unsafe-file',
      text: null,
      error: createCloudError('UNSAFE_FILE_TYPE', `Refusing symlink or non-regular file: ${filePath}`),
    };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const text = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw;
    return { status: 'ok', text, error: null };
  } catch (error) {
    return { status: 'unreadable', text: null, error };
  }
}

/**
 * Ensure parent directory exists and refuse overwriting a symbolic link.
 * @param {string} filePath
 */
function assertRegularWriteTarget(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || stat.isDirectory()) {
      throw createCloudError('UNSAFE_FILE_TYPE', `Refusing to overwrite unsafe target: ${filePath}`);
    }
  } catch (error) {
    if (errorCodeOf(error) !== 'ENOENT') {
      throw error;
    }
  }
}

/**
 * Normalize an HTTP/HTTPS server origin (scheme + host + optional non-default port).
 * @param {unknown} rawOrigin
 * @returns {string}
 */
function normalizeServerOrigin(rawOrigin) {
  if (typeof rawOrigin !== 'string' || !rawOrigin.trim() || /[\0\r\n]/.test(rawOrigin)) {
    throw createCloudError('VALIDATION_ERROR', 'serverOrigin must be a valid http(s) URL');
  }
  let parsed;
  try {
    parsed = new URL(rawOrigin.trim());
  } catch {
    throw createCloudError('VALIDATION_ERROR', `Invalid serverOrigin URL: ${rawOrigin}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw createCloudError('VALIDATION_ERROR', `Unsupported serverOrigin protocol: ${parsed.protocol}`);
  }
  if (!parsed.origin || parsed.origin === 'null') {
    throw createCloudError('VALIDATION_ERROR', `Invalid serverOrigin origin: ${rawOrigin}`);
  }
  return parsed.origin;
}

/**
 * Validate a non-empty identifier or token string without control characters.
 * @param {unknown} value
 * @param {string} fieldName
 * @param {number} [maxLength]
 * @returns {string}
 */
function normalizeNonEmptyId(value, fieldName, maxLength = 4096) {
  if (typeof value !== 'string') {
    throw createCloudError('VALIDATION_ERROR', `${fieldName} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength || /[\0\r\n]/.test(trimmed)) {
    throw createCloudError('VALIDATION_ERROR', `${fieldName} is empty or contains invalid characters`);
  }
  return trimmed;
}

/**
 * Compute SHA-256 base64url digest of UTF-8 text.
 * @param {string} text
 * @returns {string}
 */
function sha256Base64Url(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('base64url');
}

module.exports = {
  DEFAULT_ENVELOPE_SCHEME,
  createCloudError,
  errorCodeOf,
  errorMessageOf,
  isPlainObject,
  resolveSafeStorage,
  canUseSafeStorage,
  encryptPayload,
  decryptEnvelope,
  readFileNoFollowSync,
  assertRegularWriteTarget,
  normalizeServerOrigin,
  normalizeNonEmptyId,
  sha256Base64Url,
};
