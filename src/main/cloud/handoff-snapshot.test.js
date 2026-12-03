'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { withOwnedTempDir } = require('../../shared/fs-safe');
const { createWorkspaceAuthority } = require('../workspace-authority');
const {
  HANDOFF_REF_PREFIX,
  captureSnapshot,
  probeUntouched,
  ensureHandoffWorktree,
  restoreToWorktree,
  releaseSnapshot,
  removeHandoffWorktree,
} = require('./handoff-snapshot');

function gitSync(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

function initFixtureRepo(repoDir) {
  fs.mkdirSync(repoDir, { recursive: true });
  gitSync(repoDir, ['init', '-b', 'main']);
  gitSync(repoDir, ['config', 'user.email', 'test@wisle.local']);
  gitSync(repoDir, ['config', 'user.name', 'Wisle Test']);
  gitSync(repoDir, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repoDir, 'app.js'), 'module.exports = () => "v1";\n', 'utf8');
  fs.writeFileSync(path.join(repoDir, 'keep.txt'), 'unchanged\n', 'utf8');
  fs.writeFileSync(path.join(repoDir, 'to-delete-staged.txt'), 'bye staged\n', 'utf8');
  gitSync(repoDir, ['add', '.']);
  gitSync(repoDir, ['commit', '-m', 'initial commit']);
}

test('captures staged + unstaged + untracked without polluting source HEAD/index/worktree and restores cleanly into isolated worktree', async () => {
  await withOwnedTempDir('wisle-handoff-e2e-', async (dir) => {
    const repoDir = path.join(dir, 'repo');
    const worktreeRoot = path.join(dir, 'worktrees');
    const packPath = path.join(dir, 'handoff.pack');
    fs.mkdirSync(worktreeRoot, { recursive: true });
    initFixtureRepo(repoDir);

    const authority = createWorkspaceAuthority({
      workspace: repoDir,
      extraWorkspaces: [worktreeRoot],
    });

    const initialHead = gitSync(repoDir, ['rev-parse', 'HEAD']);

    // Create staged, unstaged, staged+unstaged, and untracked changes in source repo.
    fs.writeFileSync(path.join(repoDir, 'app.js'), 'module.exports = () => "staged";\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, 'new-staged.js'), 'exports.added = true;\n', 'utf8');
    fs.rmSync(path.join(repoDir, 'to-delete-staged.txt'));
    gitSync(repoDir, ['add', '-A']);

    // Add unstaged edit on top of staged app.js + new untracked file.
    fs.writeFileSync(path.join(repoDir, 'app.js'), 'module.exports = () => "staged-and-unstaged";\n', 'utf8');
    fs.mkdirSync(path.join(repoDir, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'nested', 'untracked.js'), 'exports.untracked = 42;\n', 'utf8');

    const beforeStatus = gitSync(repoDir, ['status', '--porcelain=v1', '-uall']);
    const beforeStagedDiff = gitSync(repoDir, ['diff', '--cached']);
    const beforeUnstagedDiff = gitSync(repoDir, ['diff']);

    const snapshot = await captureSnapshot({
      repoPath: repoDir,
      snapshotId: 'snap-build-1',
      packOutPath: packPath,
      workspaceAuthority: authority,
    });

    assert.equal(snapshot.refName, `${HANDOFF_REF_PREFIX}snap-build-1`);
    assert.equal(snapshot.headSha, initialHead);
    assert.equal(snapshot.packBuffer.subarray(0, 4).toString('ascii'), 'PACK');
    assert.ok(snapshot.packBytes > 0);
    assert.equal(fs.existsSync(packPath), true);
    assert.ok(snapshot.stagedFiles.includes('app.js'));
    assert.ok(snapshot.stagedFiles.includes('new-staged.js'));
    assert.ok(snapshot.unstagedFiles.includes('app.js'));
    assert.ok(snapshot.untrackedFiles.includes('nested/untracked.js'));

    // Source repository HEAD, index, and working tree must be 100% untouched!
    assert.equal(gitSync(repoDir, ['rev-parse', 'HEAD']), initialHead);
    assert.equal(gitSync(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']), 'main');
    assert.equal(gitSync(repoDir, ['status', '--porcelain=v1', '-uall']), beforeStatus);
    assert.equal(gitSync(repoDir, ['diff', '--cached']), beforeStagedDiff);
    assert.equal(gitSync(repoDir, ['diff']), beforeUnstagedDiff);
    assert.equal(gitSync(repoDir, ['show-ref', '--verify', snapshot.refName]).split(' ')[0], snapshot.snapshotCommitSha);

    // probeUntouched confirms source repo matches captured fingerprint until edited further.
    const untouchedCheck = await probeUntouched({
      repoPath: repoDir,
      expectedFingerprint: snapshot.fingerprint,
      workspaceAuthority: authority,
    });
    assert.equal(untouchedCheck.untouched, true);
    assert.equal(untouchedCheck.canCleanApply, true);

    // Create isolated worktree and verify clean restore + executable check inside worktree.
    const wt = await ensureHandoffWorktree({
      repoPath: repoDir,
      worktreeRoot,
      worktreeId: 'build-wt-1',
      baseRef: initialHead,
      workspaceAuthority: authority,
    });
    assert.equal(wt.created, true);
    assert.equal(wt.headSha, initialHead);

    const restored = await restoreToWorktree({
      targetWorktreePath: wt.worktreePath,
      snapshotCommitSha: snapshot.snapshotCommitSha,
      packPath,
      expectedBundleSha256: snapshot.bundleSha256,
      expectedBaseSha: initialHead,
      workspaceAuthority: authority,
    });
    assert.equal(restored.applied, true);
    assert.equal(gitSync(wt.worktreePath, ['rev-parse', 'HEAD']), initialHead);
    assert.equal(gitSync(wt.worktreePath, ['status', '--porcelain=v1', '-uall']), beforeStatus);
    assert.equal(gitSync(wt.worktreePath, ['diff', '--cached']), beforeStagedDiff);
    assert.equal(gitSync(wt.worktreePath, ['diff']), beforeUnstagedDiff);
    assert.equal(fs.existsSync(path.join(wt.worktreePath, 'to-delete-staged.txt')), false);

    // Run real JS execution check inside the isolated worktree (compile/build verification).
    const wtAppResult = require(path.join(wt.worktreePath, 'app.js'))();
    const wtUntracked = require(path.join(wt.worktreePath, 'nested', 'untracked.js'));
    assert.equal(wtAppResult, 'staged-and-unstaged');
    assert.equal(wtUntracked.untracked, 42);

    // Source repo still completely clean relative to capture!
    assert.equal(
      (await probeUntouched({ repoPath: repoDir, expectedFingerprint: snapshot.fingerprint, workspaceAuthority: authority })).untouched,
      true,
    );

    // Clean up worktree and snapshot ref + packfile.
    const removedWt = await removeHandoffWorktree({
      repoPath: repoDir,
      worktreePath: wt.worktreePath,
      force: true,
      workspaceAuthority: authority,
    });
    assert.equal(removedWt.removed, true);
    assert.equal(fs.existsSync(wt.worktreePath), false);

    const released = await releaseSnapshot({
      repoPath: repoDir,
      snapshotId: 'snap-build-1',
      packPath,
      workspaceAuthority: authority,
    });
    assert.equal(released.released, true);
    assert.equal(fs.existsSync(packPath), false);
    assert.throws(() => gitSync(repoDir, ['show-ref', '--verify', snapshot.refName]));
  });
});

test('transfers incremental delta packfile into an independent clone sharing baseSha and blocks overwrite when target is dirty', async () => {
  await withOwnedTempDir('wisle-handoff-clone-', async (dir) => {
    const cloudRepo = path.join(dir, 'cloud-sandbox');
    const localClone = path.join(dir, 'local-target');
    initFixtureRepo(cloudRepo);
    const baseSha = gitSync(cloudRepo, ['rev-parse', 'HEAD']);
    gitSync(dir, ['clone', '-c', 'core.autocrlf=false', cloudRepo, localClone]);
    gitSync(localClone, ['config', 'user.email', 'test@wisle.local']);
    gitSync(localClone, ['config', 'user.name', 'Wisle Test']);
    gitSync(localClone, ['config', 'core.autocrlf', 'false']);

    const authority = createWorkspaceAuthority({
      workspace: cloudRepo,
      extraWorkspaces: [localClone],
    });

    fs.writeFileSync(path.join(cloudRepo, 'app.js'), 'module.exports = () => "from-cloud";\n', 'utf8');
    fs.writeFileSync(path.join(cloudRepo, 'cloud-only.txt'), 'hello local build\n', 'utf8');

    const snapshot = await captureSnapshot({
      repoPath: cloudRepo,
      snapshotId: 'snap-clone-1',
      baseSha,
      workspaceAuthority: authority,
    });

    // Simulate local user editing localClone before restore -> probeUntouched & restoreToWorktree must block!
    fs.writeFileSync(path.join(localClone, 'local-dirty.txt'), 'unsaved local work\n', 'utf8');
    const dirtyProbe = await probeUntouched({
      repoPath: localClone,
      expectedBaseSha: baseSha,
      workspaceAuthority: authority,
    });
    assert.equal(dirtyProbe.clean, false);
    assert.equal(dirtyProbe.canCleanApply, false);
    assert.ok(dirtyProbe.dirtyFiles.includes('local-dirty.txt'));

    await assert.rejects(
      () => restoreToWorktree({
        targetWorktreePath: localClone,
        snapshotCommitSha: snapshot.snapshotCommitSha,
        packBuffer: snapshot.packBuffer,
        expectedBundleSha256: snapshot.bundleSha256,
        expectedBaseSha: baseSha,
        workspaceAuthority: authority,
      }),
      (err) => err.code === 'HANDOFF_TARGET_MODIFIED',
    );

    // Clean localClone, then unpack incremental packfile and restore!
    fs.rmSync(path.join(localClone, 'local-dirty.txt'));
    const restored = await restoreToWorktree({
      targetWorktreePath: localClone,
      snapshotCommitSha: snapshot.snapshotCommitSha,
      packBuffer: snapshot.packBuffer,
      expectedBundleSha256: snapshot.bundleSha256,
      expectedBaseSha: baseSha,
      workspaceAuthority: authority,
    });
    assert.equal(restored.applied, true);
    assert.equal(fs.readFileSync(path.join(localClone, 'cloud-only.txt'), 'utf8'), 'hello local build\n');
    assert.equal(fs.readFileSync(path.join(localClone, 'app.js'), 'utf8'), 'module.exports = () => "from-cloud";\n');
  });
});

test('probeUntouched detects content change to an already-modified file', async () => {
  await withOwnedTempDir('wisle-handoff-fingerprint-', async (dir) => {
    const repoDir = path.join(dir, 'repo');
    initFixtureRepo(repoDir);
    const authority = createWorkspaceAuthority({ workspace: repoDir });

    fs.writeFileSync(path.join(repoDir, 'app.js'), 'module.exports = () => "dirty-1";\n', 'utf8');
    const snap = await captureSnapshot({
      repoPath: repoDir,
      snapshotId: 'snap-fp-1',
      workspaceAuthority: authority,
    });

    // Modify the already-dirty file again (git status short path stays ' M app.js').
    fs.writeFileSync(path.join(repoDir, 'app.js'), 'module.exports = () => "dirty-2";\n', 'utf8');
    const afterProbe = await probeUntouched({
      repoPath: repoDir,
      expectedFingerprint: snap.fingerprint,
      workspaceAuthority: authority,
    });
    assert.equal(afterProbe.untouched, false);
    assert.equal(afterProbe.reason, 'fingerprint-changed');
  });
});

test('enforces workspace-authority boundaries against traversal, outside paths, and .git escapes', async () => {
  await withOwnedTempDir('wisle-handoff-auth-', async (dir) => {
    const repoDir = path.join(dir, 'repo');
    const outsideDir = path.join(dir, 'outside');
    const worktreeRoot = path.join(dir, 'worktrees');
    initFixtureRepo(repoDir);
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.mkdirSync(worktreeRoot, { recursive: true });
    initFixtureRepo(outsideDir);

    const authority = createWorkspaceAuthority({
      workspace: repoDir,
      extraWorkspaces: [worktreeRoot],
    });

    await assert.rejects(
      () => captureSnapshot({
        repoPath: outsideDir,
        snapshotId: 'snap-unauth',
        workspaceAuthority: authority,
      }),
      (err) => err.code === 'WORKSPACE_UNAUTHORIZED',
    );

    await assert.rejects(
      () => ensureHandoffWorktree({
        repoPath: repoDir,
        worktreeRoot,
        worktreeId: '../escape',
        workspaceAuthority: authority,
      }),
      (err) => err.code === 'VALIDATION_ERROR' || err.code === 'WORKSPACE_UNAUTHORIZED',
    );

    await assert.rejects(
      () => ensureHandoffWorktree({
        repoPath: repoDir,
        worktreeRoot: path.join(repoDir, '.git'),
        worktreeId: 'evil',
        workspaceAuthority: authority,
      }),
      (err) => err.code === 'WORKSPACE_UNAUTHORIZED',
    );

    await assert.rejects(
      () => captureSnapshot({
        repoPath: repoDir,
        snapshotId: 'snap-git-pack',
        packOutPath: path.join(repoDir, '.git', 'hooks', 'evil.pack'),
        workspaceAuthority: authority,
      }),
      (err) => err.code === 'WORKSPACE_UNAUTHORIZED',
    );
  });
});

test('captures and restores an unborn-HEAD repository while preserving staged index and untracked files', async () => {
  await withOwnedTempDir('wisle-handoff-unborn-', async (dir) => {
    const srcRepo = path.join(dir, 'src-unborn');
    const dstRepo = path.join(dir, 'dst-unborn');
    fs.mkdirSync(srcRepo, { recursive: true });
    fs.mkdirSync(dstRepo, { recursive: true });
    gitSync(srcRepo, ['init', '-b', 'main']);
    gitSync(srcRepo, ['config', 'core.autocrlf', 'false']);
    gitSync(dstRepo, ['init', '-b', 'main']);
    gitSync(dstRepo, ['config', 'core.autocrlf', 'false']);

    fs.writeFileSync(path.join(srcRepo, 'staged.js'), 'exports.v = 1;\n', 'utf8');
    gitSync(srcRepo, ['add', 'staged.js']);
    fs.writeFileSync(path.join(srcRepo, 'staged.js'), 'exports.v = 2;\n', 'utf8');
    fs.writeFileSync(path.join(srcRepo, 'untracked.txt'), 'unborn-untracked\n', 'utf8');

    const beforeStatus = gitSync(srcRepo, ['status', '--porcelain=v1', '-uall']);
    const beforeCached = gitSync(srcRepo, ['diff', '--cached']);

    const authority = createWorkspaceAuthority({
      workspace: srcRepo,
      extraWorkspaces: [dstRepo],
    });

    const snap = await captureSnapshot({
      repoPath: srcRepo,
      snapshotId: 'snap-unborn-1',
      workspaceAuthority: authority,
    });
    assert.equal(snap.headSha, null);

    const restored = await restoreToWorktree({
      targetWorktreePath: dstRepo,
      snapshotCommitSha: snap.snapshotCommitSha,
      packBuffer: snap.packBuffer,
      expectedBundleSha256: snap.bundleSha256,
      workspaceAuthority: authority,
    });
    assert.equal(restored.applied, true);
    assert.equal(restored.headSha, null);
    assert.equal(gitSync(dstRepo, ['status', '--porcelain=v1', '-uall']), beforeStatus);
    assert.equal(gitSync(dstRepo, ['diff', '--cached']), beforeCached);
    assert.equal(fs.readFileSync(path.join(dstRepo, 'untracked.txt'), 'utf8'), 'unborn-untracked\n');
  });
});
