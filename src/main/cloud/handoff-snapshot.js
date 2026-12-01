'use strict';

/**
 * Capy-style lossless Git workspace snapshot handoff engine and isolated
 * local worktree lifecycle manager.
 *
 * - Captures `HEAD + index + worktree + untracked` into a composite commit
 *   under hidden ref `refs/wisle/handoff/<snapshotId>` via isolated temp
 *   indexes (`GIT_INDEX_FILE`), leaving the source repo's `HEAD`, index,
 *   and working tree completely untouched.
 * - Produces incremental packfiles via `git pack-objects --revs --delta-base-offset`.
 * - Verifies workspace paths through `workspace-authority.js` to prevent
 *   directory traversal, symlink escape, and `.git` metadata tampering.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFile, safeRemove, withOwnedTempDir } = require('../../shared/fs-safe');
const { safeRefName } = require('../git-exec');
const { loadWorkspaceAuthority } = require('../workspace-authority');
const { createCloudError } = require('./crypto-envelope');
const {
  HEX_SHA_RE,
  assertSafePackFilePath,
  canonicalPathKey,
  execGitOrThrow,
  listWorktreeEntries,
  normalizeHandoffId,
  parsePorcelainZ,
  resolveGitDir,
  resolveOptionalHeadSha,
  runGitRaw,
  syntheticCommitEnv,
} = require('./handoff-git');

const HANDOFF_REF_PREFIX = 'refs/wisle/handoff/';

/**
 * @typedef {object} WorkspaceFingerprint
 * @property {string | null} headSha
 * @property {string} indexTreeSha
 * @property {string} worktreeTreeSha
 * @property {string} statusHash
 */

/**
 * @typedef {object} HandoffSnapshot
 * @property {string} snapshotId
 * @property {string} refName
 * @property {string | null} headSha
 * @property {string | null} baseSha
 * @property {string} indexTreeSha
 * @property {string} worktreeTreeSha
 * @property {string} indexCommitSha
 * @property {string} snapshotCommitSha
 * @property {Buffer} packBuffer
 * @property {number} packBytes
 * @property {string} bundleSha256
 * @property {string | null} packOutPath
 * @property {WorkspaceFingerprint} fingerprint
 * @property {string[]} stagedFiles
 * @property {string[]} unstagedFiles
 * @property {string[]} untrackedFiles
 */

/**
 * @param {ReturnType<typeof loadWorkspaceAuthority> | undefined} injected
 * @returns {ReturnType<typeof loadWorkspaceAuthority>}
 */
function resolveAuthority(injected) {
  return injected || loadWorkspaceAuthority();
}

/**
 * @param {ReturnType<typeof loadWorkspaceAuthority>} authority
 * @param {unknown} candidate
 * @param {string} label
 * @returns {string}
 */
function requireAuthorizedDir(authority, candidate, label) {
  const authorized = authority.resolveAuthorizedCwd(candidate);
  if (!authorized) {
    throw createCloudError('WORKSPACE_UNAUTHORIZED', `${label} is outside workspace-authority: ${String(candidate)}`);
  }
  return authorized;
}

/**
 * Compute `indexTreeSha` and `worktreeTreeSha` inside an isolated temp directory
 * without touching the repository's `.git/index` or `HEAD`.
 * @param {string} repoCwd
 * @param {string} gitDir
 * @param {boolean} includeUntracked
 * @returns {Promise<{ indexTreeSha: string, worktreeTreeSha: string }>}
 */
async function computeIsolatedTrees(repoCwd, gitDir, includeUntracked) {
  return withOwnedTempDir('wisle-handoff-tree-', async (tmpDir) => {
    const stageIdx = path.join(tmpDir, 'stage.index');
    const workIdx = path.join(tmpDir, 'work.index');
    const realIndex = path.join(gitDir, 'index');
    if (fs.existsSync(realIndex)) {
      fs.copyFileSync(realIndex, stageIdx);
      fs.copyFileSync(realIndex, workIdx);
    } else {
      await execGitOrThrow(repoCwd, ['read-tree', '--empty'], { env: { GIT_INDEX_FILE: stageIdx } });
      await execGitOrThrow(repoCwd, ['read-tree', '--empty'], { env: { GIT_INDEX_FILE: workIdx } });
    }
    const stageTreeRes = await execGitOrThrow(repoCwd, ['write-tree'], {
      env: { GIT_INDEX_FILE: stageIdx },
    });
    const addFlag = includeUntracked ? '-A' : '-u';
    await execGitOrThrow(repoCwd, ['add', addFlag], {
      env: { GIT_INDEX_FILE: workIdx },
    });
    const workTreeRes = await execGitOrThrow(repoCwd, ['write-tree'], {
      env: { GIT_INDEX_FILE: workIdx },
    });
    return {
      indexTreeSha: stageTreeRes.stdout.trim(),
      worktreeTreeSha: workTreeRes.stdout.trim(),
    };
  });
}

/**
 * Capture a lossless snapshot of `HEAD + index + worktree + untracked` under
 * `refs/wisle/handoff/<snapshotId>` and emit an incremental delta packfile via
 * `git pack-objects --revs --delta-base-offset`. Zero mutation to source `HEAD`,
 * index, or working tree files.
 * @param {{
 *   repoPath: string,
 *   snapshotId: string,
 *   baseSha?: string,
 *   includeUntracked?: boolean,
 *   packOutPath?: string,
 *   workspaceAuthority?: ReturnType<typeof loadWorkspaceAuthority>,
 * }} options
 * @returns {Promise<HandoffSnapshot>}
 */
async function captureSnapshot(options) {
  const authority = resolveAuthority(options?.workspaceAuthority);
  const repoCwd = requireAuthorizedDir(authority, options?.repoPath, 'repoPath');
  const snapshotId = normalizeHandoffId(options?.snapshotId, 'snapshotId');
  const includeUntracked = options?.includeUntracked !== false;
  const gitDir = await resolveGitDir(repoCwd);
  const headSha = await resolveOptionalHeadSha(repoCwd);

  let baseSha = headSha;
  if (typeof options?.baseSha === 'string' && options.baseSha.trim()) {
    const requestedBase = options.baseSha.trim();
    if (!HEX_SHA_RE.test(requestedBase)) {
      throw createCloudError('VALIDATION_ERROR', `Invalid baseSha: ${requestedBase}`);
    }
    const verified = await execGitOrThrow(repoCwd, ['rev-parse', '--verify', `${requestedBase}^{commit}`]);
    baseSha = verified.stdout.trim();
  }

  let validatedPackOutPath = null;
  if (typeof options?.packOutPath === 'string' && options.packOutPath.trim()) {
    validatedPackOutPath = assertSafePackFilePath(options.packOutPath, authority.authorizedRoots());
  }

  const statusRes = await execGitOrThrow(repoCwd, ['status', '--porcelain=v1', '-z', '-uall'], { binary: true });
  const parsedStatus = parsePorcelainZ(statusRes.stdoutBuffer);
  const { indexTreeSha, worktreeTreeSha } = await computeIsolatedTrees(repoCwd, gitDir, includeUntracked);

  const synthEnv = syntheticCommitEnv(path.join(gitDir, 'index'));
  const indexCommitArgs = headSha
    ? ['commit-tree', indexTreeSha, '-p', headSha, '-m', `wisle-handoff:index ${snapshotId}`]
    : ['commit-tree', indexTreeSha, '-m', `wisle-handoff:index ${snapshotId}`];
  const indexCommitSha = (await execGitOrThrow(repoCwd, indexCommitArgs, { env: synthEnv })).stdout.trim();

  const snapCommitArgs = headSha
    ? ['commit-tree', worktreeTreeSha, '-p', headSha, '-p', indexCommitSha, '-m', `wisle-handoff:snapshot ${snapshotId}`]
    : ['commit-tree', worktreeTreeSha, '-p', indexCommitSha, '-m', `wisle-handoff:snapshot ${snapshotId}`];
  const snapshotCommitSha = (await execGitOrThrow(repoCwd, snapCommitArgs, { env: synthEnv })).stdout.trim();

  const refName = `${HANDOFF_REF_PREFIX}${snapshotId}`;
  await execGitOrThrow(repoCwd, ['update-ref', refName, snapshotCommitSha]);

  const packInput = baseSha ? `${snapshotCommitSha}\n^${baseSha}\n` : `${snapshotCommitSha}\n`;
  const packRes = await execGitOrThrow(
    repoCwd,
    ['pack-objects', '--revs', '--delta-base-offset', '--stdout', '-q'],
    { input: packInput, binary: true },
  );
  const packBuffer = packRes.stdoutBuffer;
  if (packBuffer.length < 12 || packBuffer.subarray(0, 4).toString('ascii') !== 'PACK') {
    throw createCloudError('HANDOFF_PACK_FAILED', 'git pack-objects did not produce a valid PACK stream');
  }
  const bundleSha256 = crypto.createHash('sha256').update(packBuffer).digest('hex');
  if (validatedPackOutPath) {
    await atomicWriteFile(validatedPackOutPath, packBuffer, { encoding: null, mode: 0o600 });
  }

  return {
    snapshotId,
    refName,
    headSha,
    baseSha,
    indexTreeSha,
    worktreeTreeSha,
    indexCommitSha,
    snapshotCommitSha,
    packBuffer,
    packBytes: packBuffer.length,
    bundleSha256,
    packOutPath: validatedPackOutPath,
    fingerprint: {
      headSha,
      indexTreeSha,
      worktreeTreeSha,
      statusHash: parsedStatus.statusHash,
    },
    stagedFiles: parsedStatus.stagedFiles,
    unstagedFiles: parsedStatus.unstagedFiles,
    untrackedFiles: parsedStatus.untrackedFiles,
  };
}

/**
 * Validate optional target file list against `authority` and return normalized relative paths.
 * @param {ReturnType<typeof loadWorkspaceAuthority>} authority
 * @param {string} repoCwd
 * @param {unknown} files
 * @returns {string[]}
 */
function normalizeProbeFiles(authority, repoCwd, files) {
  if (!Array.isArray(files)) return [];
  /** @type {string[]} */
  const out = [];
  for (const relFile of files) {
    const resolvedInside = authority.resolveInside(repoCwd, relFile);
    if (!resolvedInside) {
      throw createCloudError('WORKSPACE_UNAUTHORIZED', `Probe file escapes workspace: ${String(relFile)}`);
    }
    out.push(path.relative(repoCwd, resolvedInside).replaceAll('\\', '/'));
  }
  return out;
}

/**
 * Evaluate fingerprint/baseSha match against current repository state.
 * @param {WorkspaceFingerprint} fingerprint
 * @param {boolean} clean
 * @param {string[]} conflictingFiles
 * @param {{ expectedFingerprint?: WorkspaceFingerprint, expectedBaseSha?: string | null }} options
 * @returns {{ untouched: boolean, canCleanApply: boolean, reason: string }}
 */
function evaluateProbeMatch(fingerprint, clean, conflictingFiles, options) {
  const expFp = options.expectedFingerprint;
  const expBase = options.expectedBaseSha;
  const baseMatch = !expBase || fingerprint.headSha === expBase;
  if (expFp) {
    const fpMatch = expFp.headSha === fingerprint.headSha
      && expFp.indexTreeSha === fingerprint.indexTreeSha
      && expFp.worktreeTreeSha === fingerprint.worktreeTreeSha
      && expFp.statusHash === fingerprint.statusHash;
    return {
      untouched: fpMatch,
      canCleanApply: fpMatch && baseMatch,
      reason: fpMatch ? 'fingerprint-matched' : 'fingerprint-changed',
    };
  }
  if (!baseMatch) {
    return { untouched: false, canCleanApply: false, reason: 'head-sha-mismatch' };
  }
  return {
    untouched: clean,
    canCleanApply: clean && conflictingFiles.length === 0,
    reason: clean ? 'clean' : 'dirty-worktree',
  };
}

/**
 * Inspect whether a repository or worktree remains untouched relative to an
 * expected fingerprint or clean base SHA. Never mutates `.git/index`.
 * @param {{
 *   repoPath: string,
 *   expectedFingerprint?: WorkspaceFingerprint,
 *   expectedBaseSha?: string | null,
 *   files?: string[],
 *   workspaceAuthority?: ReturnType<typeof loadWorkspaceAuthority>,
 * }} options
 * @returns {Promise<{
 *   untouched: boolean,
 *   clean: boolean,
 *   canCleanApply: boolean,
 *   currentHeadSha: string | null,
 *   dirtyFiles: string[],
 *   conflictingFiles: string[],
 *   fingerprint: WorkspaceFingerprint,
 *   reason: string,
 * }>}
 */
async function probeUntouched(options) {
  const authority = resolveAuthority(options?.workspaceAuthority);
  const repoCwd = requireAuthorizedDir(authority, options?.repoPath, 'repoPath');
  const normalizedTargetFiles = normalizeProbeFiles(authority, repoCwd, options?.files);
  const gitDir = await resolveGitDir(repoCwd);
  const currentHeadSha = await resolveOptionalHeadSha(repoCwd);
  const statusRes = await execGitOrThrow(repoCwd, ['status', '--porcelain=v1', '-z', '-uall'], { binary: true });
  const parsedStatus = parsePorcelainZ(statusRes.stdoutBuffer);
  const { indexTreeSha, worktreeTreeSha } = await computeIsolatedTrees(repoCwd, gitDir, true);
  /** @type {WorkspaceFingerprint} */
  const fingerprint = {
    headSha: currentHeadSha,
    indexTreeSha,
    worktreeTreeSha,
    statusHash: parsedStatus.statusHash,
  };
  const clean = parsedStatus.dirtyFiles.length === 0;
  const conflictingFiles = normalizedTargetFiles.length > 0
    ? parsedStatus.dirtyFiles.filter((dirty) => normalizedTargetFiles.includes(dirty))
    : [...parsedStatus.dirtyFiles];
  const verdict = evaluateProbeMatch(fingerprint, clean, conflictingFiles, options || {});
  return {
    untouched: verdict.untouched,
    clean,
    canCleanApply: verdict.canCleanApply,
    currentHeadSha,
    dirtyFiles: parsedStatus.dirtyFiles,
    conflictingFiles,
    fingerprint,
    reason: verdict.reason,
  };
}

/**
 * Create or reuse an isolated handoff worktree under an authorized `worktreeRoot`.
 * @param {{
 *   repoPath: string,
 *   worktreeRoot: string,
 *   worktreeId: string,
 *   baseRef?: string,
 *   workspaceAuthority?: ReturnType<typeof loadWorkspaceAuthority>,
 * }} options
 * @returns {Promise<{ worktreeId: string, worktreePath: string, created: boolean, headSha: string | null }>}
 */
async function ensureHandoffWorktree(options) {
  const authority = resolveAuthority(options?.workspaceAuthority);
  const repoCwd = requireAuthorizedDir(authority, options?.repoPath, 'repoPath');
  const rootDir = requireAuthorizedDir(authority, options?.worktreeRoot, 'worktreeRoot');
  const worktreeId = normalizeHandoffId(options?.worktreeId, 'worktreeId');
  const targetPath = authority.resolveInside(rootDir, worktreeId);
  if (!targetPath) {
    throw createCloudError('WORKSPACE_UNAUTHORIZED', `worktreeId escapes worktreeRoot: ${worktreeId}`);
  }
  if (canonicalPathKey(targetPath) === canonicalPathKey(repoCwd)) {
    throw createCloudError('WORKTREE_CONFLICT', 'Handoff worktree path must differ from source repository');
  }
  await resolveGitDir(repoCwd);

  const existingWorktrees = await listWorktreeEntries(repoCwd);
  const targetKey = canonicalPathKey(targetPath);
  const alreadyRegistered = existingWorktrees.some((entry) => entry.key === targetKey);
  if (alreadyRegistered && fs.existsSync(targetPath)) {
    const headSha = await resolveOptionalHeadSha(targetPath);
    return { worktreeId, worktreePath: targetPath, created: false, headSha };
  }
  if (fs.existsSync(targetPath)) {
    throw createCloudError('WORKTREE_CONFLICT', `Path exists and is not a registered worktree: ${targetPath}`);
  }

  const rawRef = typeof options?.baseRef === 'string' && options.baseRef.trim() ? options.baseRef.trim() : 'HEAD';
  const validRef = HEX_SHA_RE.test(rawRef) ? rawRef : safeRefName(rawRef);
  if (!validRef) {
    throw createCloudError('VALIDATION_ERROR', `Invalid baseRef: ${rawRef}`);
  }
  await execGitOrThrow(repoCwd, ['worktree', 'add', '--detach', targetPath, validRef]);
  const headSha = await resolveOptionalHeadSha(targetPath);
  return { worktreeId, worktreePath: targetPath, created: true, headSha };
}

/**
 * Unpack optional packBuffer or packPath into `targetCwd` after verifying SHA-256.
 * @param {string} targetCwd
 * @param {ReturnType<typeof loadWorkspaceAuthority>} authority
 * @param {{ packBuffer?: Buffer, packPath?: string, expectedBundleSha256?: string }} options
 */
async function importPackIfProvided(targetCwd, authority, options) {
  let packBuf = options.packBuffer;
  if (!packBuf && typeof options.packPath === 'string' && options.packPath.trim()) {
    const safePack = assertSafePackFilePath(options.packPath, authority.authorizedRoots());
    packBuf = await fs.promises.readFile(safePack);
  }
  if (!packBuf) return;
  if (!Buffer.isBuffer(packBuf) || packBuf.length < 12) {
    throw createCloudError('VALIDATION_ERROR', 'Invalid handoff packBuffer');
  }
  if (options.expectedBundleSha256) {
    const actualHash = crypto.createHash('sha256').update(packBuf).digest('hex');
    if (actualHash !== options.expectedBundleSha256) {
      throw createCloudError('HANDOFF_DIGEST_MISMATCH', 'Handoff packfile SHA-256 mismatch');
    }
  }
  await execGitOrThrow(targetCwd, ['unpack-objects', '-q'], { input: packBuf });
}

/**
 * Validate and resolve the target snapshot commit specification inside `targetCwd`.
 * @param {string} targetCwd
 * @param {{ snapshotCommitSha?: string, refName?: string }} options
 * @returns {Promise<{ commitSha: string, parent1: string | null, parent2: string | null }>}
 */
async function resolveSnapshotCommitAndParents(targetCwd, options) {
  let commitSpec = '';
  if (typeof options.snapshotCommitSha === 'string' && HEX_SHA_RE.test(options.snapshotCommitSha.trim())) {
    commitSpec = options.snapshotCommitSha.trim();
  } else if (typeof options.refName === 'string') {
    const validRef = safeRefName(options.refName);
    if (validRef) commitSpec = validRef;
  }
  if (!commitSpec) {
    throw createCloudError('VALIDATION_ERROR', 'restoreToWorktree requires snapshotCommitSha or refName');
  }
  const resolved = await execGitOrThrow(targetCwd, ['rev-parse', '--verify', `${commitSpec}^{commit}`]);
  const commitSha = resolved.stdout.trim();
  const parentsLine = (await execGitOrThrow(targetCwd, ['rev-list', '--parents', '-n', '1', commitSha])).stdout.trim();
  const parts = parentsLine.split(/\s+/).filter(Boolean);
  const parent1 = parts.length >= 3 ? parts[1] : null;
  const parent2 = parts.length >= 3 ? parts[2] : (parts.length === 2 ? parts[1] : null);
  return { commitSha, parent1, parent2 };
}

/**
 * Restore staged index tree on an unborn-HEAD target repo without overwriting
 * the working tree or leaving an artificial commit on HEAD.
 * @param {string} targetCwd
 * @param {string} indexCommitSha
 */
async function restoreUnbornIndexPreserveHead(targetCwd, indexCommitSha) {
  const symRes = await runGitRaw(targetCwd, ['symbolic-ref', '--quiet', 'HEAD']);
  const headRef = symRes.code === 0 && symRes.stdout.trim() ? symRes.stdout.trim() : 'refs/heads/main';
  const tmpBranch = `refs/heads/wisle-handoff-unborn-${crypto.randomUUID().replaceAll('-', '')}`;
  await execGitOrThrow(targetCwd, ['symbolic-ref', 'HEAD', tmpBranch]);
  try {
    await execGitOrThrow(targetCwd, ['reset', '--mixed', indexCommitSha]);
  } finally {
    await execGitOrThrow(targetCwd, ['symbolic-ref', 'HEAD', headRef]);
    await runGitRaw(targetCwd, ['update-ref', '-d', tmpBranch]);
  }
}

/**
 * Restore a captured snapshot (by packfile + commit SHA or hidden ref) into an
 * isolated target worktree while preserving staged vs unstaged vs untracked split.
 * Fails closed if `requireUntouched` detects local modifications or mismatch.
 * @param {{
 *   targetWorktreePath: string,
 *   snapshotCommitSha?: string,
 *   refName?: string,
 *   packBuffer?: Buffer,
 *   packPath?: string,
 *   expectedBundleSha256?: string,
 *   expectedFingerprint?: WorkspaceFingerprint,
 *   expectedBaseSha?: string | null,
 *   requireUntouched?: boolean,
 *   preserveStaged?: boolean,
 *   workspaceAuthority?: ReturnType<typeof loadWorkspaceAuthority>,
 * }} options
 * @returns {Promise<{ ok: true, applied: true, targetWorktreePath: string, snapshotCommitSha: string, headSha: string | null }>}
 */
async function restoreToWorktree(options) {
  const authority = resolveAuthority(options?.workspaceAuthority);
  const targetCwd = requireAuthorizedDir(authority, options?.targetWorktreePath, 'targetWorktreePath');
  await resolveGitDir(targetCwd);

  if (options?.requireUntouched !== false) {
    const probe = await probeUntouched({
      repoPath: targetCwd,
      expectedFingerprint: options?.expectedFingerprint,
      expectedBaseSha: options?.expectedBaseSha,
      workspaceAuthority: authority,
    });
    if (!probe.canCleanApply) {
      throw createCloudError(
        'HANDOFF_TARGET_MODIFIED',
        `Refusing handoff restore onto modified/mismatched worktree (${probe.reason})`,
        { probe },
      );
    }
  }

  await importPackIfProvided(targetCwd, authority, options || {});
  const { commitSha, parent1, parent2 } = await resolveSnapshotCommitAndParents(targetCwd, options || {});

  if (parent1) await execGitOrThrow(targetCwd, ['checkout', '--detach', parent1]);
  await execGitOrThrow(targetCwd, ['read-tree', '--reset', '-u', commitSha]);
  if (options?.preserveStaged !== false && parent2) {
    if (parent1) {
      await execGitOrThrow(targetCwd, ['reset', '--mixed', parent2]);
      await execGitOrThrow(targetCwd, ['reset', '--soft', parent1]);
    } else {
      await restoreUnbornIndexPreserveHead(targetCwd, parent2);
    }
  } else if (parent1) {
    await execGitOrThrow(targetCwd, ['reset', '--soft', parent1]);
  }

  return {
    ok: true,
    applied: true,
    targetWorktreePath: targetCwd,
    snapshotCommitSha: commitSha,
    headSha: parent1,
  };
}

/**
 * Release a captured handoff snapshot by removing `refs/wisle/handoff/<snapshotId>`
 * and any optional serialized packfile.
 * @param {{
 *   repoPath: string,
 *   snapshotId: string,
 *   packPath?: string,
 *   workspaceAuthority?: ReturnType<typeof loadWorkspaceAuthority>,
 * }} options
 * @returns {Promise<{ ok: true, released: boolean, refName: string }>}
 */
async function releaseSnapshot(options) {
  const authority = resolveAuthority(options?.workspaceAuthority);
  const repoCwd = requireAuthorizedDir(authority, options?.repoPath, 'repoPath');
  const snapshotId = normalizeHandoffId(options?.snapshotId, 'snapshotId');
  const refName = `${HANDOFF_REF_PREFIX}${snapshotId}`;
  await resolveGitDir(repoCwd);

  const check = await runGitRaw(repoCwd, ['show-ref', '--verify', '--quiet', refName]);
  let released = false;
  if (check.code === 0) {
    await execGitOrThrow(repoCwd, ['update-ref', '-d', refName]);
    released = true;
  }
  if (typeof options?.packPath === 'string' && options.packPath.trim()) {
    const safePack = assertSafePackFilePath(options.packPath, authority.authorizedRoots());
    await safeRemove(safePack);
  }
  return { ok: true, released, refName };
}

/**
 * Safely remove an isolated handoff worktree registered under `repoPath`.
 * Never removes the main repository directory itself.
 * @param {{
 *   repoPath: string,
 *   worktreePath: string,
 *   force?: boolean,
 *   workspaceAuthority?: ReturnType<typeof loadWorkspaceAuthority>,
 * }} options
 * @returns {Promise<{ ok: true, removed: boolean, worktreePath: string }>}
 */
async function removeHandoffWorktree(options) {
  const authority = resolveAuthority(options?.workspaceAuthority);
  const repoCwd = requireAuthorizedDir(authority, options?.repoPath, 'repoPath');
  const worktreeCwd = requireAuthorizedDir(authority, options?.worktreePath, 'worktreePath');
  if (canonicalPathKey(repoCwd) === canonicalPathKey(worktreeCwd)) {
    throw createCloudError('WORKTREE_CONFLICT', 'Refusing to remove the main repository worktree');
  }
  const entries = await listWorktreeEntries(repoCwd);
  const targetKey = canonicalPathKey(worktreeCwd);
  if (!entries.some((entry) => entry.key === targetKey)) {
    throw createCloudError('WORKTREE_NOT_FOUND', `Path is not a registered worktree of repo: ${worktreeCwd}`);
  }
  const args = options?.force ? ['worktree', 'remove', '--force', worktreeCwd] : ['worktree', 'remove', worktreeCwd];
  await execGitOrThrow(repoCwd, args);
  await execGitOrThrow(repoCwd, ['worktree', 'prune']);
  return { ok: true, removed: true, worktreePath: worktreeCwd };
}

module.exports = {
  HANDOFF_REF_PREFIX,
  captureSnapshot,
  probeUntouched,
  ensureHandoffWorktree,
  restoreToWorktree,
  releaseSnapshot,
  removeHandoffWorktree,
};
