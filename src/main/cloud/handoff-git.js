'use strict';

/**
 * Low-level Git process and isolated-index helpers for `handoff-snapshot.js`.
 * Reuses `gitChildEnv`, `probeGitExecutable`, `killProcessTree`, and
 * `spawnTreeOptions` from the desktop shell so child processes never leak
 * prompts, Electron npm configs, or orphaned hook trees.
 */

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnTreeOptions } = require('../../shared/process-tree');
const {
  GIT_TIMEOUT_MS,
  gitChildEnv,
  killProcessTree,
  probeGitExecutable,
} = require('../git-exec');
const { isPathInside, hasGitDirSegment, hasGitMetadataTarget } = require('../workspace-authority');
const { createCloudError } = require('./crypto-envelope');

const DEFAULT_PACK_MAX_BYTES = 32 * 1024 * 1024;
const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const SAFE_SNAPSHOT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const HEX_SHA_RE = /^[0-9a-f]{40,64}$/i;

/**
 * @typedef {object} GitExecResult
 * @property {number} code
 * @property {string} stdout
 * @property {Buffer} stdoutBuffer
 * @property {string} stderr
 * @property {boolean} timedOut
 * @property {boolean} missing
 */

/**
 * Spawn git with optional stdin payload and binary stdout capture.
 * @param {string} cwd
 * @param {string[]} args
 * @param {{
 *   input?: Buffer | string,
 *   binary?: boolean,
 *   env?: NodeJS.ProcessEnv,
 *   timeoutMs?: number,
 *   maxBytes?: number,
 * }} [options]
 * @returns {Promise<GitExecResult>}
 */
function runGitRaw(cwd, args, options = {}) {
  const timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_PACK_MAX_BYTES;
  const cmd = probeGitExecutable() || 'git';
  return new Promise((resolve) => {
    let settled = false;
    const finish = (/** @type {GitExecResult} */ result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const child = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      stdio: [options.input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      env: { ...gitChildEnv(), ...(options.env || {}) },
      ...spawnTreeOptions(),
    });
    /** @type {Buffer[]} */
    const outChunks = [];
    /** @type {Buffer[]} */
    const errChunks = [];
    let outBytes = 0;
    let errBytes = 0;
    let overflowed = false;
    const timer = setTimeout(() => {
      killProcessTree(child);
      const outBuf = Buffer.concat(outChunks);
      finish({
        code: -1,
        stdout: options.binary ? '' : outBuf.toString('utf8'),
        stdoutBuffer: outBuf,
        stderr: 'git command timed out',
        timedOut: true,
        missing: false,
      });
    }, timeoutMs);
    if (child.stdout) {
      child.stdout.on('data', (/** @type {Buffer} */ chunk) => {
        outBytes += chunk.length;
        if (outBytes > maxBytes) {
          if (!overflowed) {
            overflowed = true;
            killProcessTree(child);
          }
          return;
        }
        outChunks.push(chunk);
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (/** @type {Buffer} */ chunk) => {
        errBytes += chunk.length;
        if (errBytes <= maxBytes) errChunks.push(chunk);
      });
    }
    child.on('error', (error) => {
      const code = 'code' in error && typeof error.code === 'string' ? error.code : '';
      const outBuf = Buffer.concat(outChunks);
      finish({
        code: -1,
        stdout: options.binary ? '' : outBuf.toString('utf8'),
        stdoutBuffer: outBuf,
        stderr: error.message,
        timedOut: false,
        missing: code === 'ENOENT',
      });
    });
    child.on('close', (code) => {
      const outBuf = Buffer.concat(outChunks);
      const errStr = Buffer.concat(errChunks).toString('utf8');
      finish({
        code: overflowed ? -1 : (code ?? 1),
        stdout: options.binary ? '' : outBuf.toString('utf8'),
        stdoutBuffer: outBuf,
        stderr: overflowed ? 'git output exceeded maxBytes' : errStr,
        timedOut: false,
        missing: false,
      });
    });
    if (options.input !== undefined && child.stdin) {
      child.stdin.on('error', () => {
        // Closed stdin pipe is surfaced through child exit code/stderr.
      });
      child.stdin.end(options.input);
    }
  });
}

/**
 * Run git and throw a structured error on non-zero exit.
 * @param {string} cwd
 * @param {string[]} args
 * @param {{
 *   input?: Buffer | string,
 *   binary?: boolean,
 *   env?: NodeJS.ProcessEnv,
 *   timeoutMs?: number,
 *   maxBytes?: number,
 * }} [options]
 * @returns {Promise<GitExecResult>}
 */
async function execGitOrThrow(cwd, args, options = {}) {
  const result = await runGitRaw(cwd, args, options);
  if (result.code !== 0) {
    throw createCloudError(
      'GIT_COMMAND_FAILED',
      `git ${args[0] || ''} failed (${result.code}): ${result.stderr.trim() || result.stdout.trim() || 'unknown error'}`,
    );
  }
  return result;
}

/**
 * Build deterministic author/committer environment for synthetic commit-tree calls
 * without relying on local or global git user config.
 * @param {string} indexFile
 * @returns {NodeJS.ProcessEnv}
 */
function syntheticCommitEnv(indexFile) {
  return {
    GIT_INDEX_FILE: indexFile,
    GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || 'Wisle Handoff',
    GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || 'handoff@wisle.local',
    GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || 'Wisle Handoff',
    GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || 'handoff@wisle.local',
  };
}

/**
 * Validate a snapshot or worktree identifier.
 * @param {unknown} raw
 * @param {string} fieldName
 * @returns {string}
 */
function normalizeHandoffId(raw, fieldName) {
  if (typeof raw !== 'string' || !SAFE_SNAPSHOT_ID_RE.test(raw.trim()) || raw.includes('..')) {
    throw createCloudError('VALIDATION_ERROR', `Invalid ${fieldName}: ${String(raw)}`);
  }
  return raw.trim();
}

/**
 * Canonical path key for comparing filesystem and `git worktree list` paths.
 * @param {string} target
 * @returns {string}
 */
function canonicalPathKey(target) {
  let resolved = path.resolve(target);
  try {
    resolved = fs.realpathSync.native(resolved);
  } catch {
    // Missing targets fall back to lexical resolved path comparison.
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Parse `git status --porcelain=v1 -z -uall` output into staged, unstaged,
 * untracked, and combined dirty path lists.
 * @param {Buffer} stdoutBuffer
 * @returns {{ stagedFiles: string[], unstagedFiles: string[], untrackedFiles: string[], dirtyFiles: string[], statusHash: string }}
 */
function parsePorcelainZ(stdoutBuffer) {
  const statusHash = crypto.createHash('sha256').update(stdoutBuffer).digest('hex');
  const rawText = stdoutBuffer.toString('utf8');
  const tokens = rawText.split('\0');
  /** @type {Set<string>} */
  const staged = new Set();
  /** @type {Set<string>} */
  const unstaged = new Set();
  /** @type {Set<string>} */
  const untracked = new Set();
  /** @type {Set<string>} */
  const dirty = new Set();
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (!entry || entry.length < 4) continue;
    const x = entry[0];
    const y = entry[1];
    const filePath = entry.slice(3);
    if (x === '?' && y === '?') {
      untracked.add(filePath);
      dirty.add(filePath);
      continue;
    }
    if (x === '!' && y === '!') continue;
    if (x !== ' ') staged.add(filePath);
    if (y !== ' ') unstaged.add(filePath);
    dirty.add(filePath);
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      i += 1;
    }
  }
  return {
    stagedFiles: [...staged].sort(),
    unstagedFiles: [...unstaged].sort(),
    untrackedFiles: [...untracked].sort(),
    dirtyFiles: [...dirty].sort(),
    statusHash,
  };
}

/**
 * Resolve `.git` directory path for a validated repo/worktree cwd.
 * @param {string} repoCwd
 * @returns {Promise<string>}
 */
async function resolveGitDir(repoCwd) {
  const inside = await execGitOrThrow(repoCwd, ['rev-parse', '--is-inside-work-tree']);
  if (inside.stdout.trim() !== 'true') {
    throw createCloudError('NOT_A_GIT_REPO', `Path is not inside a git work tree: ${repoCwd}`);
  }
  const gitDirRes = await execGitOrThrow(repoCwd, ['rev-parse', '--git-dir']);
  return path.resolve(repoCwd, gitDirRes.stdout.trim());
}

/**
 * Resolve `HEAD` commit SHA or `null` when unborn.
 * @param {string} repoCwd
 * @returns {Promise<string | null>}
 */
async function resolveOptionalHeadSha(repoCwd) {
  const res = await runGitRaw(repoCwd, ['rev-parse', '--verify', 'HEAD']);
  if (res.code !== 0) return null;
  const sha = res.stdout.trim();
  return HEX_SHA_RE.test(sha) ? sha : null;
}

/**
 * Parse `git worktree list --porcelain` into canonical worktree paths.
 * @param {string} repoCwd
 * @returns {Promise<Array<{ path: string, key: string }>>}
 */
async function listWorktreeEntries(repoCwd) {
  const res = await execGitOrThrow(repoCwd, ['worktree', 'list', '--porcelain']);
  /** @type {Array<{ path: string, key: string }>} */
  const entries = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line.startsWith('worktree ')) continue;
    const rawPath = line.slice('worktree '.length).trim();
    if (!rawPath) continue;
    entries.push({ path: path.resolve(rawPath), key: canonicalPathKey(rawPath) });
  }
  return entries;
}

/**
 * Validate an auxiliary pack file path so it resides inside an authorized
 * workspace or OS temp dir and never lands inside `.git`.
 * @param {string} candidatePath
 * @param {string[]} authorizedRoots
 * @returns {string}
 */
function assertSafePackFilePath(candidatePath, authorizedRoots) {
  if (typeof candidatePath !== 'string' || !candidatePath.trim() || /[\0\r\n]/.test(candidatePath)) {
    throw createCloudError('VALIDATION_ERROR', 'Invalid packPath');
  }
  const resolved = path.resolve(candidatePath.trim());
  if (hasGitDirSegment(resolved) || hasGitMetadataTarget(path.dirname(resolved))) {
    throw createCloudError('WORKSPACE_UNAUTHORIZED', 'packPath must never reside inside .git');
  }
  let realParent;
  try {
    realParent = fs.realpathSync.native(path.dirname(resolved));
  } catch {
    throw createCloudError('WORKSPACE_UNAUTHORIZED', 'packPath parent directory must exist');
  }
  const tmpReal = fs.realpathSync.native(os.tmpdir());
  const inTmp = isPathInside(tmpReal, realParent);
  const inAuth = authorizedRoots.some((root) => isPathInside(root, realParent));
  if (!inTmp && !inAuth) {
    throw createCloudError('WORKSPACE_UNAUTHORIZED', `packPath is outside authorized roots: ${candidatePath}`);
  }
  return path.join(realParent, path.basename(resolved));
}

module.exports = {
  DEFAULT_PACK_MAX_BYTES,
  EMPTY_TREE_SHA,
  HEX_SHA_RE,
  runGitRaw,
  execGitOrThrow,
  syntheticCommitEnv,
  normalizeHandoffId,
  canonicalPathKey,
  parsePorcelainZ,
  resolveGitDir,
  resolveOptionalHeadSha,
  listWorktreeEntries,
  assertSafePackFilePath,
};
