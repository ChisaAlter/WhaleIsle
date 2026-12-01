'use strict';

/**
 * Low-level Harness `dsh-home` JSONL / Zstandard session file primitives.
 * Strictly accesses `<dshHome>/sessions/**` JSONL artifacts; never touches SQLite.
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { createCloudError } = require('./crypto-envelope');

const ZSTD_MAGIC = 0xFD2FB528;

/** @param {string} root @param {string} target */
function assertContainedPath(root, target) {
  const absRoot = path.resolve(root);
  const absTarget = path.resolve(target);
  const rel = path.relative(absRoot, absTarget);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw createCloudError('BUNDLE_PATH_TRAVERSAL', `Path escapes container root: ${target}`);
  }
  return absTarget;
}

/**
 * Injective path-segment encoder matching `dsh-session-persistence-jsonl`.
 * @param {string} raw
 */
function encodeSegment(raw) {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw createCloudError('VALIDATION_ERROR', 'Session path segment must be non-empty');
  }
  if (raw === '.') return '~002E';
  if (raw === '..') return '~002E~002E';
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    const ch = String.fromCharCode(code);
    out += (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch))
      ? ch
      : `~${code.toString(16).toUpperCase().padStart(4, '0')}`;
  }
  return out;
}

/**
 * Readable project directory key matching `dsh-session-persistence-jsonl`.
 * @param {string} cwd
 */
function projectKey(cwd) {
  if (typeof cwd !== 'string' || cwd.length === 0) {
    throw createCloudError('VALIDATION_ERROR', 'Project cwd must be non-empty');
  }
  let readable = '';
  let sepRun = false;
  for (let i = 0; i < cwd.length; i += 1) {
    const code = cwd.charCodeAt(i);
    const ch = String.fromCharCode(code);
    if (ch === '/' || ch === '\\' || ch === ':') {
      if (!sepRun) readable += '-';
      sepRun = true;
    } else if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) {
      readable += ch;
      sepRun = false;
    } else {
      readable += `~${code.toString(16).toUpperCase().padStart(4, '0')}`;
      sepRun = false;
    }
  }
  const slug = readable.replace(/^-+/, '') || 'root';
  return `--${slug.slice(0, 251)}--`;
}

/**
 * Advance over Zstandard frame blocks starting at `offset`; returns next offset or `-1` if incomplete.
 * @param {Buffer} buffer
 * @param {number} offset
 */
function skipZstdBlocks(buffer, offset) {
  let cursor = offset;
  while (true) {
    if (buffer.length - cursor < 3) return -1;
    const blk = buffer.readUIntLE(cursor, 3);
    cursor += 3;
    const lastBlock = (blk & 1) !== 0;
    const blkType = (blk >>> 1) & 0x03;
    if (blkType === 0x03) throw createCloudError('BUNDLE_CORRUPT_LOG', 'Invalid Zstd block type');
    const payloadBytes = blkType === 0x01 ? 1 : (blk >>> 3);
    if (buffer.length - cursor < payloadBytes) return -1;
    cursor += payloadBytes;
    if (lastBlock) return cursor;
  }
}

/**
 * Scan complete concatenated Zstandard frames in `buffer`.
 * @param {Buffer} buffer
 */
function scanZstdFrames(buffer) {
  /** @type {Array<{ start: number, end: number }>} */
  const frames = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 5 || buffer.readUInt32LE(offset) !== ZSTD_MAGIC) break;
    offset += 4;
    const descriptor = buffer.readUInt8(offset++);
    if ((descriptor & 0x18) !== 0) {
      throw createCloudError('BUNDLE_CORRUPT_LOG', `Invalid Zstd frame descriptor at byte ${offset - 1}`);
    }
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 0x20) !== 0;
    const checksum = (descriptor & 0x04) !== 0;
    const dictFlag = descriptor & 0x03;
    const dictBytes = dictFlag === 3 ? 4 : dictFlag;
    const sizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : (1 << contentSizeFlag);
    const hdrTail = (singleSegment ? 0 : 1) + dictBytes + sizeBytes;
    if (buffer.length - offset < hdrTail) break;
    offset = skipZstdBlocks(buffer, offset + hdrTail);
    if (offset < 0) break;
    if (checksum) {
      if (buffer.length - offset < 4) break;
      offset += 4;
    }
    frames.push({ start, end: offset });
  }
  return frames;
}

/**
 * Decode a local `.jsonl` or concatenated-frame `.jsonl.zstd` session log buffer.
 * @param {Buffer} raw
 * @param {boolean} isZstd
 */
function decodeSessionLogBytes(raw, isZstd) {
  if (!isZstd) return raw;
  if (typeof zlib.zstdDecompressSync !== 'function') {
    throw createCloudError('ZSTD_UNAVAILABLE', 'Node runtime does not support zstdDecompressSync');
  }
  const frames = scanZstdFrames(raw);
  if (frames.length === 0) return Buffer.alloc(0);
  return Buffer.concat(frames.map((f) => zlib.zstdDecompressSync(raw.subarray(f.start, f.end))));
}

/**
 * Compress header and events into a valid multi-frame Zstandard JSONL artifact (checksum enabled).
 * @param {string} headerJsonLine
 * @param {string} eventsText
 */
function encodeSessionLogZstd(headerJsonLine, eventsText) {
  if (typeof zlib.zstdCompressSync !== 'function') {
    throw createCloudError('ZSTD_UNAVAILABLE', 'Node runtime does not support zstdCompressSync');
  }
  const zstdOpts = { params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } };
  const frame1 = zlib.zstdCompressSync(Buffer.from(`${headerJsonLine}\n`, 'utf8'), zstdOpts);
  if (!eventsText) return frame1;
  const frame2 = zlib.zstdCompressSync(Buffer.from(eventsText, 'utf8'), zstdOpts);
  return Buffer.concat([frame1, frame2]);
}

/**
 * Resolve candidate session directories beneath `sessionsRoot`.
 * @param {string} sessionsRoot
 * @param {string} encodedId
 * @param {string | undefined} cwd
 */
function listCandidateSessionDirs(sessionsRoot, encodedId, cwd) {
  if (cwd !== undefined) {
    return [path.join(sessionsRoot, cwd ? projectKey(cwd) : '_no-cwd', encodedId)];
  }
  return fs.readdirSync(sessionsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => path.join(sessionsRoot, entry.name, encodedId));
}

/**
 * Pick the highest-generation JSONL file inside one candidate directory.
 * @param {string} sessionsRoot
 * @param {string} dir
 * @param {{ path: string, version: number, isZstd: boolean } | null} currentBest
 */
function pickBestSessionLogInDir(sessionsRoot, dir, currentBest) {
  if (!fs.existsSync(dir)) return currentBest;
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) return currentBest;
  let best = currentBest;
  for (const fileEntry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!fileEntry.isFile() || fileEntry.isSymbolicLink()) continue;
    const m = /^session(?:\.v(\d+))?\.jsonl(\.zstd)?$/.exec(fileEntry.name);
    if (!m) continue;
    const version = m[1] ? Number(m[1]) : 0;
    const isZstd = Boolean(m[2]);
    const fullPath = assertContainedPath(sessionsRoot, path.join(dir, fileEntry.name));
    if (!best || version > best.version || (version === best.version && isZstd && !best.isZstd)) {
      best = { path: fullPath, version, isZstd };
    }
  }
  return best;
}

/**
 * Locate the highest-generation JSONL session artifact for `sessionId` under `dshHome/sessions`.
 * Never reads SQLite databases.
 * @param {string} dshHome
 * @param {string} sessionId
 * @param {string | undefined} [cwd]
 */
function findLocalSessionLogFile(dshHome, sessionId, cwd) {
  const sessionsRoot = path.join(path.resolve(dshHome), 'sessions');
  if (!fs.existsSync(sessionsRoot)) {
    throw createCloudError('SESSION_NOT_FOUND', `Local sessions directory not found under ${dshHome}`);
  }
  const encodedId = encodeSegment(sessionId);
  let best = null;
  for (const dir of listCandidateSessionDirs(sessionsRoot, encodedId, cwd)) {
    best = pickBestSessionLogInDir(sessionsRoot, dir, best);
  }
  if (!best) {
    throw createCloudError('SESSION_NOT_FOUND', `Local JSONL session log not found for ${sessionId}`);
  }
  return best;
}

module.exports = {
  assertContainedPath,
  encodeSegment,
  projectKey,
  scanZstdFrames,
  decodeSessionLogBytes,
  encodeSessionLogZstd,
  findLocalSessionLogFile,
};
