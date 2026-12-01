'use strict';

/**
 * Portable Session Bundle v1 engine for Wisle desktop (`dsh-home` JSONL <-> Cloud Bundle v1).
 *
 * Strictly reads/writes Harness JSONL v4 session logs (`.jsonl` and `.jsonl.zstd`)
 * and content-addressed attachments under `attachments/v1/` with SHA-256 integrity
 * verification and path-traversal guards. Never copies SQLite database files.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { atomicWriteFileSync } = require('../../shared/fs-safe');
const { tryGetDesktopDshHome } = require('../../shared/dsh-home');
const { createCloudError } = require('./crypto-envelope');
const {
  assertContainedPath,
  decodeSessionLogBytes,
  encodeSegment,
  encodeSessionLogZstd,
  findLocalSessionLogFile,
  projectKey,
  scanZstdFrames,
} = require('./portable-bundle-jsonl');

const BUNDLE_VERSION = '1.0';
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const ATTACHMENT_ID_SHA_RE = /^sha256:([a-f0-9]{64})$/i;
const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const HEADER_ALLOWED_KEYS = new Set([
  'type', 'version', 'id', 'createdAt', 'cwd', 'parentSession',
  'isSeeded', 'origin', 'delegationDepth', 'agentPreset',
]);
const SENSITIVE_KEY_RE = /^(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|secret|authorization|private[_-]?key)$/i;
const MAX_COMPRESSED_BYTES = 32 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;

/** @param {Buffer | string} buf */
function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** @param {string} a @param {string} b */
function sha256EqualHex(a, b) {
  const normA = String(a || '').trim().toLowerCase();
  const normB = String(b || '').trim().toLowerCase();
  if (!SHA256_HEX_RE.test(normA) || !SHA256_HEX_RE.test(normB)) return false;
  return crypto.timingSafeEqual(Buffer.from(normA, 'utf8'), Buffer.from(normB, 'utf8'));
}

/**
 * Deterministic canonical JSON serialization matching `Wisle-Cloud`'s `computeBundleSha256`.
 * @param {unknown} value
 * @returns {string}
 */
function canonicalJsonStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(/** @type {Record<string, unknown>} */ (value))
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : (a > b ? 1 : 0)));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJsonStringify(v)}`).join(',')}}`;
}

/** @param {Record<string, unknown>} manifest */
function computeBundleSha256(manifest) {
  return sha256Hex(canonicalJsonStringify(manifest));
}

/** @param {string} raw @param {string} label */
function assertNoTraversalString(raw, label) {
  if (typeof raw !== 'string') throw createCloudError('VALIDATION_ERROR', `${label} must be a string`);
  if (raw.includes('\0')) throw createCloudError('BUNDLE_PATH_TRAVERSAL', `Null byte forbidden in ${label}`);
  let current = raw;
  for (let pass = 0; pass < 2; pass += 1) {
    if (current.includes('..') || current.includes('\\')) {
      throw createCloudError('BUNDLE_PATH_TRAVERSAL', `Path traversal forbidden in ${label}`);
    }
    if (!current.includes('%')) break;
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      current = decoded;
    } catch {
      throw createCloudError('VALIDATION_ERROR', `Malformed percent-encoding in ${label}`);
    }
  }
  if (current.includes('..') || current.includes('\\') || current.includes('\0')) {
    throw createCloudError('BUNDLE_PATH_TRAVERSAL', `Path traversal forbidden in ${label}`);
  }
  return current;
}

/** @param {string} subdir */
function assertSafeRelativeSubdir(subdir) {
  const clean = assertNoTraversalString(subdir, 'workspaceRef.relativeSubdir');
  if (clean !== '.' && (clean.startsWith('/') || /^[A-Za-z]:/.test(clean))) {
    throw createCloudError('BUNDLE_PATH_TRAVERSAL', 'relativeSubdir must be relative');
  }
}

/** @param {string} name */
function assertSafeLeafFilename(name) {
  const decoded = assertNoTraversalString(name, 'originalName');
  if (name.includes('/') || decoded.includes('/') || decoded.includes('\\') || decoded === '.' || decoded === '..') {
    throw createCloudError('BUNDLE_PATH_TRAVERSAL', 'Invalid filename with path separators');
  }
}

/** @param {string} raw @param {string} label */
function assertSafeSha256(raw, label) {
  const norm = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!SHA256_HEX_RE.test(norm)) {
    throw createCloudError('VALIDATION_ERROR', `Invalid ${label}: expected 64 lowercase hex chars`);
  }
  return norm;
}

/** @param {string} raw @param {string} label */
function decodeStrictBase64(raw, label) {
  if (typeof raw !== 'string') throw createCloudError('VALIDATION_ERROR', `${label} must be base64`);
  const cleaned = raw.replace(/\s+/g, '');
  if (!cleaned && raw.length === 0) return Buffer.alloc(0);
  if (cleaned.length % 4 !== 0 || !STRICT_BASE64_RE.test(cleaned)) {
    throw createCloudError('VALIDATION_ERROR', `${label} is invalid base64`);
  }
  const out = Buffer.from(cleaned, 'base64');
  if (out.byteLength > MAX_UNCOMPRESSED_BYTES) {
    throw createCloudError('VALIDATION_ERROR', `${label} exceeds size limit`);
  }
  return out;
}

/** @param {unknown} v @param {number | undefined} prev */
function positiveIntOr(v, prev) {
  return Number.isInteger(v) && Number(v) > 0 ? Number(v) : prev;
}

/** @param {Record<string, any>} obj */
function attachmentShaFromObj(obj) {
  const refStr = typeof obj.attachmentId === 'string'
    ? obj.attachmentId
    : (typeof obj.sha256 === 'string' ? obj.sha256 : '');
  const idMatch = ATTACHMENT_ID_SHA_RE.exec(refStr) || (SHA256_HEX_RE.test(refStr) ? [refStr, refStr] : null);
  return idMatch ? idMatch[1].toLowerCase() : '';
}

/**
 * Extract normalized attachment metadata from an object carrying `attachmentId` or `sha256`.
 * @param {Record<string, any>} obj
 * @param {Map<string, any>} found
 */
function recordAttachmentMetadata(obj, found) {
  const sha = attachmentShaFromObj(obj);
  if (!sha) return;
  const kind = obj.kind === 'file' || obj.type === 'file' ? 'file' : 'image';
  const prev = found.get(sha);
  const originalName = typeof obj.originalName === 'string'
    ? obj.originalName
    : (typeof obj.filename === 'string' ? obj.filename : prev?.originalName);
  found.set(sha, {
    sha256: sha,
    kind: prev?.kind === 'file' ? 'file' : kind,
    mediaType: typeof obj.mediaType === 'string' ? obj.mediaType : prev?.mediaType,
    originalName,
    width: positiveIntOr(obj.width, prev?.width),
    height: positiveIntOr(obj.height, prev?.height),
  });
}

/**
 * Collect content-addressed attachment metadata (`sha256:<64hex>`) referenced in session events.
 * @param {unknown} value
 * @param {Map<string, any>} found
 */
function collectAttachmentRefs(value, found) {
  if (typeof value === 'string') {
    const m = ATTACHMENT_ID_SHA_RE.exec(value);
    if (m && !found.has(m[1].toLowerCase())) {
      found.set(m[1].toLowerCase(), { sha256: m[1].toLowerCase(), kind: 'image' });
    }
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectAttachmentRefs(item, found);
    return;
  }
  const obj = /** @type {Record<string, any>} */ (value);
  recordAttachmentMetadata(obj, found);
  for (const child of Object.values(obj)) {
    collectAttachmentRefs(child, found);
  }
}

/** @param {string} raw */
function sanitizeHostPathHint(raw) {
  const winMatch = /^[A-Za-z]:\\Users\\[^\\]+(?:\\(.*))?$/i.exec(raw);
  if (winMatch) return winMatch[1] ? `~/${winMatch[1].replace(/\\/g, '/')}` : '~';
  const unixMatch = /^\/(?:Users|home)\/[^/]+(?:\/(.*))?$/.exec(raw);
  if (unixMatch) return unixMatch[1] ? `~/${unixMatch[1]}` : '~';
  return path.basename(raw.replace(/\\/g, '/')) || '.';
}

/**
 * Redact credential-like keys and home prefixes from exported event records.
 * @param {unknown} value
 * @returns {unknown}
 */
function sanitizeExportValue(value) {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => sanitizeExportValue(v));
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [k, v] of Object.entries(/** @type {Record<string, unknown>} */ (value))) {
    if (SENSITIVE_KEY_RE.test(k)) out[k] = '[REDACTED]';
    else if (k !== 'contentBase64') out[k] = sanitizeExportValue(v);
  }
  return out;
}

/**
 * Parse raw JSONL lines into `{ header, normalizedEvents, derivedTitle, attRefs }`.
 * @param {string[]} lines
 * @param {string} titleOverride
 * @param {() => number} nowFn
 */
function parseSessionLinesForExport(lines, titleOverride, nowFn) {
  const header = JSON.parse(lines[0]);
  if (!header || header.type !== 'session' || typeof header.id !== 'string') {
    throw createCloudError('BUNDLE_CORRUPT_LOG', 'First JSONL line is not a valid session header');
  }
  const normalizedEvents = [];
  let derivedTitle = titleOverride;
  /** @type {Map<string, any>} */
  const attRefs = new Map();

  for (let i = 1; i < lines.length; i += 1) {
    const evt = JSON.parse(lines[i]);
    if (!evt || typeof evt !== 'object' || Array.isArray(evt)) continue;
    collectAttachmentRefs(evt, attRefs);
    if (!derivedTitle && evt.type === 'session/title' && typeof evt.data?.title === 'string') {
      derivedTitle = evt.data.title.trim();
    }
    normalizedEvents.push({
      ...evt,
      seq: normalizedEvents.length,
      time: Number.isFinite(evt.time) ? Math.trunc(Number(evt.time)) : (Number(header.createdAt) || nowFn()),
      data: sanitizeExportValue(evt.data === undefined ? {} : evt.data),
      ignorable: evt.ignorable === true,
    });
  }
  return { header, normalizedEvents, derivedTitle, attRefs };
}

/**
 * Read and SHA-256-verify referenced attachments under `<dshHome>/attachments/v1`.
 * @param {string} dshHome
 * @param {Map<string, any>} attRefs
 */
function loadVerifiedLocalAttachments(dshHome, attRefs) {
  /** @type {Record<string, string>} */
  const blobs = {};
  /** @type {Array<Record<string, any>>} */
  const attachmentManifest = [];
  const attRoot = path.join(dshHome, 'attachments', 'v1');
  for (const ref of attRefs.values()) {
    const primary = path.join(attRoot, ref.kind === 'file' ? 'file-objects' : 'objects', ref.sha256.slice(0, 2), ref.sha256);
    const secondary = path.join(attRoot, ref.kind === 'file' ? 'objects' : 'file-objects', ref.sha256.slice(0, 2), ref.sha256);
    const candidate = fs.existsSync(primary) ? primary : secondary;
    if (!fs.existsSync(candidate)) continue;
    const safePath = assertContainedPath(attRoot, candidate);
    if (fs.lstatSync(safePath).isSymbolicLink()) continue;
    const bytes = fs.readFileSync(safePath);
    if (!sha256EqualHex(sha256Hex(bytes), ref.sha256)) {
      throw createCloudError('BUNDLE_INTEGRITY_ERROR', `Local attachment ${ref.sha256} failed SHA-256 verification`);
    }
    blobs[ref.sha256] = bytes.toString('base64');
    attachmentManifest.push({
      attachmentId: `att_${ref.sha256.slice(0, 24)}`,
      sha256: ref.sha256,
      kind: ref.kind,
      mediaType: ref.mediaType || (ref.kind === 'image' ? 'image/png' : 'application/octet-stream'),
      bytes: bytes.byteLength,
      ...(ref.width ? { width: ref.width } : {}),
      ...(ref.height ? { height: ref.height } : {}),
      ...(ref.originalName ? { originalName: path.basename(ref.originalName.replace(/\\/g, '/')) || 'file' } : {}),
      storageMode: 'bundled',
    });
  }
  return { blobs, attachmentManifest };
}

/** @param {string | undefined} cwd @param {Record<string, any> | undefined} override */
function buildExportWorkspaceRef(cwd, override) {
  if (override && typeof override === 'object' && !Array.isArray(override)) {
    const mode = override.mode || (cwd ? 'logical-folder' : 'no-directory');
    return {
      mode,
      ...(typeof override.logicalRepoKey === 'string' ? { logicalRepoKey: override.logicalRepoKey } : {}),
      ...(typeof override.gitRemoteUrl === 'string' ? { gitRemoteUrl: override.gitRemoteUrl } : {}),
      ...(typeof override.branch === 'string' ? { branch: override.branch } : {}),
      ...(typeof override.baseCommitSha === 'string' ? { baseCommitSha: override.baseCommitSha } : {}),
      ...(typeof override.relativeSubdir === 'string' ? { relativeSubdir: override.relativeSubdir } : {}),
      ...(cwd ? { legacyCwdHint: sanitizeHostPathHint(cwd) } : {}),
    };
  }
  if (!cwd) return { mode: 'no-directory' };
  return {
    mode: 'logical-folder',
    logicalRepoKey: `folder:${path.basename(cwd) || 'workspace'}`,
    relativeSubdir: '.',
    legacyCwdHint: sanitizeHostPathHint(cwd),
  };
}

/**
 * Construct canonical `BundleManifestV1` object from parsed local session data.
 * @param {Record<string, any>} opts
 * @param {Record<string, any>} header
 * @param {any[]} normalizedEvents
 * @param {string} derivedTitle
 * @param {Array<Record<string, any>>} attachmentManifest
 * @param {Buffer} uncompressedBuf
 * @param {Buffer} compressedBuf
 * @param {() => number} nowFn
 */
function buildBundleManifest(opts, header, normalizedEvents, derivedTitle, attachmentManifest, uncompressedBuf, compressedBuf, nowFn) {
  const safeSessionId = SAFE_ID_RE.test(header.id) ? header.id : `ses_${sha256Hex(header.id).slice(0, 24)}`;
  const spaceId = typeof opts?.spaceId === 'string' && opts.spaceId.trim() ? opts.spaceId.trim() : 'local';
  const clientVersion = typeof opts?.clientVersion === 'string' && opts.clientVersion.trim() ? opts.clientVersion.trim() : '0.4.0';
  return {
    bundleVersion: BUNDLE_VERSION,
    sessionId: safeSessionId,
    spaceId,
    title: (derivedTitle || `Session ${safeSessionId}`).slice(0, 200),
    createdAtMs: Number.isFinite(header.createdAt) ? Math.trunc(Number(header.createdAt)) : nowFn(),
    exportedAtMs: nowFn(),
    sourceRuntime: {
      kind: 'desktop',
      os: process.platform,
      arch: process.arch,
      harnessFormatVersion: 4,
      clientVersion,
    },
    workspaceRef: buildExportWorkspaceRef(header.cwd, opts?.workspaceRef),
    lineage: {
      origin: header.origin || 'primary',
      parentSessionId: typeof header.parentSession === 'string' ? header.parentSession : null,
      isSeeded: Boolean(header.isSeeded),
      inheritedEventCount: 0,
      delegationDepth: Number.isFinite(header.delegationDepth) ? Math.trunc(Number(header.delegationDepth)) : 0,
      agentPreset: typeof header.agentPreset === 'string' ? header.agentPreset : null,
    },
    ...(opts?.modelContext ? { modelContext: opts.modelContext } : {}),
    eventsDigest: {
      codec: 'gzip',
      sha256Uncompressed: sha256Hex(uncompressedBuf),
      sha256Compressed: sha256Hex(compressedBuf),
      uncompressedBytes: uncompressedBuf.byteLength,
      compressedBytes: compressedBuf.byteLength,
      eventCount: normalizedEvents.length,
      firstSeq: normalizedEvents.length > 0 ? 0 : null,
      lastSeq: normalizedEvents.length > 0 ? normalizedEvents.length - 1 : null,
    },
    attachments: attachmentManifest,
  };
}

/**
 * Read local JSONL session + verified attachments and pack into Portable Session Bundle v1.
 * @param {{
 *   dshHome?: string,
 *   sessionId: string,
 *   spaceId?: string,
 *   cwd?: string,
 *   title?: string,
 *   workspaceRef?: Record<string, any>,
 *   modelContext?: Record<string, any>,
 *   clientVersion?: string,
 *   now?: () => number,
 * }} opts
 */
function packLocalSessionToBundle(opts) {
  const nowFn = typeof opts?.now === 'function' ? opts.now : () => Date.now();
  const dshHome = opts?.dshHome ? path.resolve(opts.dshHome) : tryGetDesktopDshHome();
  if (!dshHome) throw createCloudError('DSH_HOME_UNAVAILABLE', 'Desktop DSH_HOME is not available');
  const rawSessionId = String(opts?.sessionId || '').trim();
  if (!rawSessionId) throw createCloudError('VALIDATION_ERROR', 'sessionId is required');

  const found = findLocalSessionLogFile(dshHome, rawSessionId, opts?.cwd);
  const decoded = decodeSessionLogBytes(fs.readFileSync(found.path), found.isZstd);
  const lines = decoded.toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) throw createCloudError('BUNDLE_CORRUPT_LOG', 'Empty JSONL session log');

  const titleOverride = typeof opts?.title === 'string' && opts.title.trim() ? opts.title.trim() : '';
  const { header, normalizedEvents, derivedTitle, attRefs } = parseSessionLinesForExport(lines, titleOverride, nowFn);
  const { blobs, attachmentManifest } = loadVerifiedLocalAttachments(dshHome, attRefs);

  const uncompressedBuf = Buffer.from(normalizedEvents.map((e) => JSON.stringify(e)).join('\n'), 'utf8');
  const compressedBuf = zlib.gzipSync(uncompressedBuf);
  const manifest = buildBundleManifest(opts || {}, header, normalizedEvents, derivedTitle, attachmentManifest, uncompressedBuf, compressedBuf, nowFn);

  return {
    bundleVersion: BUNDLE_VERSION,
    bundleSha256: computeBundleSha256(manifest),
    manifest,
    eventsCodec: 'gzip',
    eventsGzipBase64: compressedBuf.toString('base64'),
    blobs,
    localSessionId: header.id,
  };
}

/** @param {Record<string, any>} bundle @param {Record<string, any>} manifest */
function extractVerifiedEventsBuffer(bundle, manifest) {
  const digest = manifest.eventsDigest;
  if (!digest || typeof digest !== 'object') throw createCloudError('VALIDATION_ERROR', 'manifest.eventsDigest is required');
  const rawB64 = bundle.eventsGzipBase64 ?? bundle.eventsBase64;
  if (typeof rawB64 !== 'string') throw createCloudError('VALIDATION_ERROR', 'eventsGzipBase64 is required');
  const compressedBuf = decodeStrictBase64(rawB64, 'eventsGzipBase64');
  if (compressedBuf.byteLength > MAX_COMPRESSED_BYTES) {
    throw createCloudError('VALIDATION_ERROR', 'Compressed event payload exceeds maximum allowed size');
  }
  if (compressedBuf.byteLength !== digest.compressedBytes
    || !sha256EqualHex(sha256Hex(compressedBuf), digest.sha256Compressed)) {
    throw createCloudError('BUNDLE_INTEGRITY_ERROR', 'Compressed events SHA-256 or size mismatch');
  }
  const uncompressed = digest.codec === 'zstd'
    ? zlib.zstdDecompressSync(compressedBuf)
    : zlib.gunzipSync(compressedBuf, { maxOutputLength: MAX_UNCOMPRESSED_BYTES });
  if (uncompressed.byteLength > MAX_UNCOMPRESSED_BYTES) {
    throw createCloudError('BUNDLE_INTEGRITY_ERROR', 'Decompressed event stream exceeds maximum size');
  }
  if (uncompressed.byteLength !== digest.uncompressedBytes
    || !sha256EqualHex(sha256Hex(uncompressed), digest.sha256Uncompressed)) {
    throw createCloudError('BUNDLE_INTEGRITY_ERROR', 'Uncompressed events SHA-256 or size mismatch');
  }
  return uncompressed;
}

/** @param {string} dshHome @param {Array<Record<string, any>>} attachments @param {Record<string, string>} blobsMap */
function restoreVerifiedAttachments(dshHome, attachments, blobsMap) {
  const decodedBlobs = new Map();
  for (const [rawKey, b64] of Object.entries(blobsMap)) {
    const sha = assertSafeSha256(rawKey, 'blobs key');
    const bytes = decodeStrictBase64(b64, `blobs[${sha}]`);
    if (!sha256EqualHex(sha256Hex(bytes), sha)) {
      throw createCloudError('BUNDLE_INTEGRITY_ERROR', `Attachment blob ${sha} failed SHA-256 verification`);
    }
    decodedBlobs.set(sha, bytes);
  }
  const attRoot = path.join(dshHome, 'attachments', 'v1');
  let restored = 0;
  for (const att of attachments) {
    if (!att || typeof att !== 'object') continue;
    const sha = assertSafeSha256(att.sha256, 'manifest.attachments[].sha256');
    if (att.originalName !== undefined) assertSafeLeafFilename(att.originalName);
    const bytes = decodedBlobs.get(sha);
    if (!bytes) throw createCloudError('BUNDLE_INTEGRITY_ERROR', `Missing attachment blob ${sha}`);
    if (Number.isInteger(att.bytes) && bytes.byteLength !== att.bytes) {
      throw createCloudError('BUNDLE_INTEGRITY_ERROR', `Attachment ${sha} byte length mismatch`);
    }
    const bucket = att.kind === 'file' ? 'file-objects' : 'objects';
    const target = assertContainedPath(attRoot, path.join(attRoot, bucket, sha.slice(0, 2), sha));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) {
      throw createCloudError('BUNDLE_PATH_TRAVERSAL', `Symlink forbidden at attachment path ${target}`);
    }
    atomicWriteFileSync(target, bytes, { mode: 0o600 });
    restored += 1;
  }
  return restored;
}

/** @param {string | undefined} requested @param {() => number} nowFn */
function pickLocalImportSessionId(requested, nowFn) {
  if (typeof requested === 'string' && requested.trim()) {
    const clean = requested.trim();
    if (!SAFE_ID_RE.test(clean) || clean.includes('..') || clean.includes('/') || clean.includes('\\')) {
      throw createCloudError('VALIDATION_ERROR', 'localSessionId contains forbidden characters');
    }
    return clean;
  }
  return `wisle_imp_${Math.trunc(nowFn())}_${crypto.randomUUID().slice(0, 8)}`;
}

/** @param {string | undefined} rawCwd */
function validateOptionalTargetCwd(rawCwd) {
  if (typeof rawCwd !== 'string' || !rawCwd.trim()) return undefined;
  if (rawCwd.includes('\0')) throw createCloudError('BUNDLE_PATH_TRAVERSAL', 'Null byte in targetCwd');
  const trimmed = rawCwd.trim();
  if (trimmed.split(/[\\/]+/).includes('..')) {
    throw createCloudError('BUNDLE_PATH_TRAVERSAL', 'Path traversal forbidden in targetCwd');
  }
  const resolved = path.resolve(trimmed);
  if (!path.isAbsolute(resolved)) throw createCloudError('VALIDATION_ERROR', 'targetCwd must be an absolute path');
  return resolved;
}

/** @param {Record<string, any>} bundle */
function validateBundleImportEnvelope(bundle) {
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    throw createCloudError('VALIDATION_ERROR', 'Bundle payload must be an object');
  }
  const manifest = bundle.manifest;
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || manifest.bundleVersion !== BUNDLE_VERSION) {
    throw createCloudError('VALIDATION_ERROR', 'Bundle manifest must declare bundleVersion 1.0');
  }
  const expectedBundleSha = assertSafeSha256(bundle.bundleSha256, 'bundleSha256');
  if (!sha256EqualHex(computeBundleSha256(manifest), expectedBundleSha)) {
    throw createCloudError('BUNDLE_INTEGRITY_ERROR', 'Bundle SHA-256 verification failed');
  }
  if (manifest.workspaceRef?.relativeSubdir !== undefined) {
    assertSafeRelativeSubdir(manifest.workspaceRef.relativeSubdir);
  }
  if (typeof manifest.workspaceRef?.legacyCwdHint === 'string' && manifest.workspaceRef.legacyCwdHint.includes('\0')) {
    throw createCloudError('BUNDLE_PATH_TRAVERSAL', 'Null byte forbidden in legacyCwdHint');
  }
  return { manifest, expectedBundleSha };
}

/** @param {Record<string, any>} bundle @param {Record<string, any>} manifest */
function parseVerifiedBundleEventLines(bundle, manifest) {
  const eventsBuf = extractVerifiedEventsBuffer(bundle, manifest);
  const ndjsonLines = eventsBuf.toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean);
  const expectedCount = manifest.eventsDigest?.eventCount;
  if (Number.isInteger(expectedCount) && ndjsonLines.length !== expectedCount) {
    throw createCloudError('BUNDLE_INTEGRITY_ERROR', `Bundle event count mismatch: expected ${expectedCount}, got ${ndjsonLines.length}`);
  }
  for (let i = 0; i < ndjsonLines.length; i += 1) {
    const parsed = JSON.parse(ndjsonLines[i]);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.type !== 'string') {
      throw createCloudError('BUNDLE_CORRUPT_LOG', `Invalid event record at index ${i}`);
    }
  }
  return ndjsonLines;
}

/** @param {Record<string, any>} manifest @param {string} localSessionId @param {string | undefined} resolvedCwd @param {() => number} nowFn */
function buildRestoredSessionHeader(manifest, localSessionId, resolvedCwd, nowFn) {
  const lineage = manifest.lineage || {};
  /** @type {Record<string, unknown>} */
  const header = {
    type: 'session',
    version: 4,
    id: localSessionId,
    createdAt: Number.isFinite(manifest.createdAtMs) ? Math.trunc(Number(manifest.createdAtMs)) : nowFn(),
    ...(resolvedCwd ? { cwd: resolvedCwd } : {}),
    isSeeded: false,
    ...(lineage.origin === 'subagent' ? { origin: 'subagent' } : {}),
    delegationDepth: Number.isFinite(lineage.delegationDepth) ? Math.trunc(Number(lineage.delegationDepth)) : 0,
    ...(typeof lineage.agentPreset === 'string' && lineage.agentPreset ? { agentPreset: lineage.agentPreset } : {}),
  };
  for (const key of Object.keys(header)) {
    if (!HEADER_ALLOWED_KEYS.has(key)) throw createCloudError('VALIDATION_ERROR', `Unsupported header key ${key}`);
  }
  return header;
}

/**
 * Restore a verified Portable Session Bundle v1 into `dshHome` as an independent local
 * Harness v4 session log + content-addressed attachments. Strictly rejects tampered SHA-256,
 * malformed records, zip-bombs, or path traversal. Never touches SQLite files.
 * @param {Record<string, any>} bundle
 * @param {{ dshHome?: string, localSessionId?: string, targetCwd?: string, compression?: 'zstd' | 'none', now?: () => number }} [opts]
 */
function restoreBundleToLocalSession(bundle, opts = {}) {
  const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const dshHome = opts.dshHome ? path.resolve(opts.dshHome) : tryGetDesktopDshHome();
  if (!dshHome) throw createCloudError('DSH_HOME_UNAVAILABLE', 'Desktop DSH_HOME is not available');

  const { manifest, expectedBundleSha } = validateBundleImportEnvelope(bundle);
  const ndjsonLines = parseVerifiedBundleEventLines(bundle, manifest);
  const restoredAttachmentCount = restoreVerifiedAttachments(dshHome, manifest.attachments || [], bundle.blobs || {});

  const localSessionId = pickLocalImportSessionId(opts.localSessionId, nowFn);
  const resolvedCwd = validateOptionalTargetCwd(opts.targetCwd);
  const header = buildRestoredSessionHeader(manifest, localSessionId, resolvedCwd, nowFn);

  const sessionsRoot = path.join(dshHome, 'sessions');
  const projectDirPath = path.join(sessionsRoot, resolvedCwd ? projectKey(resolvedCwd) : '_no-cwd');
  const sessionDirPath = assertContainedPath(sessionsRoot, path.join(projectDirPath, encodeSegment(localSessionId)));
  if (fs.existsSync(sessionDirPath)) {
    throw createCloudError('SESSION_ALREADY_EXISTS', `Local session directory already exists for ${localSessionId}`);
  }
  fs.mkdirSync(sessionDirPath, { recursive: true });

  const headerLine = JSON.stringify(header);
  const eventsBody = ndjsonLines.length > 0 ? `${ndjsonLines.join('\n')}\n` : '';
  const useZstd = opts.compression !== 'none' && typeof zlib.zstdCompressSync === 'function';
  const targetFile = assertContainedPath(
    sessionDirPath,
    path.join(sessionDirPath, useZstd ? 'session.v4.jsonl.zstd' : 'session.v4.jsonl'),
  );
  const fileBytes = useZstd
    ? encodeSessionLogZstd(headerLine, eventsBody)
    : Buffer.from(`${headerLine}\n${eventsBody}`, 'utf8');
  atomicWriteFileSync(targetFile, fileBytes, { mode: 0o600 });

  return {
    ok: true,
    localSessionId,
    cloudSessionId: manifest.sessionId,
    bundleId: typeof bundle.bundleId === 'string' ? bundle.bundleId : null,
    bundleSha256: expectedBundleSha,
    spaceId: typeof bundle.spaceId === 'string' ? bundle.spaceId : (manifest.spaceId || null),
    sessionPath: targetFile,
    cwd: resolvedCwd || null,
    eventCount: ndjsonLines.length,
    attachmentCount: restoredAttachmentCount,
  };
}

module.exports = {
  BUNDLE_VERSION,
  sha256Hex,
  canonicalJsonStringify,
  computeBundleSha256,
  encodeSegment,
  projectKey,
  scanZstdFrames,
  decodeSessionLogBytes,
  encodeSessionLogZstd,
  findLocalSessionLogFile,
  packLocalSessionToBundle,
  restoreBundleToLocalSession,
};
