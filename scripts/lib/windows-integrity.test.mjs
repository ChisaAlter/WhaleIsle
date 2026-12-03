import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const rootDir = fileURLToPath(new URL('../..', import.meta.url));
const {
  resolveBuilderOutputDir,
  inspectIntegrity,
  ensureMediumIntegrityDir,
  ensureSourceRuntimeIntegrity,
  ensureExecutableIntegrity,
  assertExecutableIntegrity,
  formatWindowsProcessFailure,
  listCapabilityGrantSids,
} = require('./windows-integrity.cjs');

/**
 * Create an in-memory fake Win32IntegrityPort for unit tests.
 * @param {object} [seed]
 * @param {number} [seed.processRid]
 * @param {Record<string, { rid: number | null, aceFlags?: number }>} [seed.labels]
 * @param {Record<string, string[]>} [seed.grants]
 */
function createFakePort(seed = {}) {
  const processRid = seed.processRid ?? 0x2000;
  /** @type {Map<string, { rid: number | null, aceFlags: number }>} */
  const labels = new Map();
  for (const [key, value] of Object.entries(seed.labels || {})) {
    labels.set(path.resolve(key), { rid: value.rid, aceFlags: value.aceFlags ?? 0 });
  }
  /** @type {Map<string, string[]>} */
  const grants = new Map();
  for (const [key, value] of Object.entries(seed.grants || {})) {
    grants.set(path.resolve(key), [...value]);
  }
  /** @type {Array<{ path: string, rid: number, inherit: boolean }>} */
  const writes = [];
  return {
    writes,
    getProcessIntegrityRid() {
      return processRid;
    },
    getMandatoryLabel(fsPath) {
      let cur = path.resolve(fsPath);
      const direct = labels.get(cur);
      if (direct) return direct;
      while (true) {
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
        const ancestor = labels.get(cur);
        if (ancestor && (ancestor.aceFlags & 0x03) !== 0 && ancestor.rid !== null) {
          return { rid: ancestor.rid, aceFlags: ancestor.aceFlags | 0x10 };
        }
      }
      return { rid: null, aceFlags: 0 };
    },
    setMandatoryLabel(fsPath, rid, options = {}) {
      const resolved = path.resolve(fsPath);
      const inherit = Boolean(options.inherit);
      writes.push({ path: resolved, rid, inherit });
      labels.set(resolved, { rid, aceFlags: inherit ? 0x03 : 0x00 });
    },
    listCapabilityGrantSids(fsPath) {
      return grants.get(path.resolve(fsPath)) ?? [];
    },
  };
}

test('resolveBuilderOutputDir resolves default, launcher/json configs, and CLI overrides', async (t) => {
  assert.equal(resolveBuilderOutputDir([], rootDir), path.resolve(rootDir, 'dist'));
  assert.equal(resolveBuilderOutputDir(['-c', 'electron-builder.launcher.yml'], rootDir), path.resolve(rootDir, 'dist-launcher'));
  assert.equal(resolveBuilderOutputDir(['--config=electron-builder.launcher.yml'], rootDir), path.resolve(rootDir, 'dist-launcher'));

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-integrity-cfg-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  fs.writeFileSync(path.join(tempRoot, 'package.json'), JSON.stringify({ build: { directories: { output: 'pkg-out' } } }));
  fs.writeFileSync(path.join(tempRoot, 'custom.json'), JSON.stringify({ directories: { output: 'json-out' } }));

  assert.equal(resolveBuilderOutputDir(['-c', 'custom.json'], tempRoot), path.resolve(tempRoot, 'json-out'));
  assert.equal(
    resolveBuilderOutputDir(['-c', 'custom.json', '-c.directories.output=first-cli', '--config.directories.output', 'second-cli'], tempRoot),
    path.resolve(tempRoot, 'second-cli'),
  );
  assert.equal(
    resolveBuilderOutputDir(['-c.directories.output', 'split-cli'], tempRoot),
    path.resolve(tempRoot, 'split-cli'),
  );
});

test('inspectIntegrity returns null off win32 and reports existing or inherited label state on win32', async (t) => {
  assert.equal(inspectIntegrity(rootDir, { platform: 'linux' }), null);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-integrity-inspect-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const childLow = path.join(tempRoot, 'low-dir');
  const childUnlabeled = path.join(tempRoot, 'plain-dir');
  fs.mkdirSync(childLow);
  fs.mkdirSync(childUnlabeled);

  const port = createFakePort({
    processRid: 0x2000,
    labels: {
      [tempRoot]: { rid: 0x1000, aceFlags: 0x03 },
      [childLow]: { rid: 0x1000, aceFlags: 0x13 },
      [childUnlabeled]: { rid: null, aceFlags: 0 },
    },
  });

  const direct = inspectIntegrity(childLow, { platform: 'win32', port });
  assert.equal(direct.exists, true);
  assert.equal(direct.rid, 0x1000);
  assert.equal(direct.effectiveRid, 0x1000);
  assert.equal(direct.label, 'Low');
  assert.equal(direct.inherited, true);
  assert.equal(direct.explicit, false);
  assert.equal(direct.processRid, 0x2000);
  assert.equal(direct.processLabel, 'Medium');

  const missingOut = path.join(tempRoot, 'dist', 'win-unpacked');
  const inheritedFromRoot = inspectIntegrity(missingOut, { platform: 'win32', port });
  assert.equal(inheritedFromRoot.exists, false);
  assert.equal(inheritedFromRoot.inspectedPath, path.resolve(tempRoot));
  assert.equal(inheritedFromRoot.rid, 0x1000);
  assert.equal(inheritedFromRoot.effectiveRid, 0x1000);
  assert.equal(inheritedFromRoot.inherited, true);

  const plain = inspectIntegrity(childUnlabeled, { platform: 'win32', port });
  assert.equal(plain.rid, null);
  assert.equal(plain.effectiveRid, 0x2000);
  assert.equal(plain.label, 'Medium');
});

test('ensureMediumIntegrityDir creates dir, promotes Low roots/moved descendants, skips symlinks, and enforces boundaries', async (t) => {
  assert.equal(ensureMediumIntegrityDir(path.join(rootDir, 'dist'), { platform: 'linux' }), null);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-integrity-dir-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const outDir = path.join(tempRoot, 'dist');
  const port = createFakePort({
    processRid: 0x2000,
    labels: {
      [tempRoot]: { rid: 0x1000, aceFlags: 0x03 },
    },
  });

  fs.mkdirSync(outDir);
  port.setMandatoryLabel(outDir, 0x1000, { inherit: true });
  port.writes.length = 0;

  const movedFile = path.join(outDir, 'moved.exe');
  fs.writeFileSync(movedFile, 'stub');
  port.setMandatoryLabel(movedFile, 0x1000, { inherit: false });
  port.writes.length = 0;

  const promoted = ensureMediumIntegrityDir(outDir, { platform: 'win32', boundaryRoot: tempRoot, port });
  assert.equal(promoted.rid, 0x2000);
  assert.deepEqual(
    port.writes.map((entry) => [entry.path, entry.rid, entry.inherit]),
    [
      [path.resolve(outDir), 0x2000, true],
      [path.resolve(movedFile), 0x2000, false],
    ],
  );

  // Idempotent second call performs no redundant Win32 label writes
  port.writes.length = 0;
  ensureMediumIntegrityDir(outDir, { platform: 'win32', boundaryRoot: tempRoot, port });
  assert.equal(port.writes.length, 0);

  // Boundary guards: never promote boundaryRoot itself, outside paths, or .git root
  assert.throws(
    () => ensureMediumIntegrityDir(tempRoot, { platform: 'win32', boundaryRoot: tempRoot, port }),
    /boundary/i,
  );
  assert.throws(
    () => ensureMediumIntegrityDir(path.dirname(tempRoot), { platform: 'win32', boundaryRoot: tempRoot, port }),
    /boundary/i,
  );
  const gitLikeRoot = path.join(tempRoot, 'fake-git-repo');
  fs.mkdirSync(path.join(gitLikeRoot, '.git'), { recursive: true });
  port.setMandatoryLabel(gitLikeRoot, 0x1000, { inherit: true });
  assert.throws(
    () => ensureMediumIntegrityDir(gitLikeRoot, { platform: 'win32', port }),
    /\.git|boundary/i,
  );

  // Low caller process cannot establish Medium boundary
  const lowCallerPort = createFakePort({
    processRid: 0x1000,
    labels: { [outDir]: { rid: 0x1000, aceFlags: 0x13 } },
  });
  assert.throws(
    () => ensureMediumIntegrityDir(outDir, { platform: 'win32', boundaryRoot: tempRoot, port: lowCallerPort }),
    /Low.*Medium|0x1000/i,
  );

  // Creates missing nested dir cleanly when ancestor inherits Low
  const createdSub = path.join(tempRoot, 'created-sub');
  const createdInfo = ensureMediumIntegrityDir(createdSub, { platform: 'win32', boundaryRoot: tempRoot, port });
  assert.equal(fs.existsSync(createdSub), true);
  assert.equal(createdInfo.rid, 0x2000);

  // Never downgrades High (0x3000) directory or child to Medium
  const highDir = path.join(tempRoot, 'high-dir');
  fs.mkdirSync(highDir);
  port.setMandatoryLabel(highDir, 0x3000, { inherit: true });
  port.writes.length = 0;
  const keptHigh = ensureMediumIntegrityDir(highDir, { platform: 'win32', boundaryRoot: tempRoot, port });
  assert.equal(keptHigh.rid, 0x3000);
  assert.equal(port.writes.length, 0);
});

test('ensureExecutableIntegrity scope=file promotes only target file without mutating parent dir', async (t) => {
  assert.equal(ensureExecutableIntegrity(path.join(rootDir, 'build', 'app.exe'), { platform: 'linux' }), null);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-integrity-exe-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const buildDir = path.join(tempRoot, 'build');
  fs.mkdirSync(buildDir);
  const hostExe = path.join(buildDir, 'whale-bg-desktop-host.exe');
  fs.writeFileSync(hostExe, 'exe');

  const port = createFakePort({
    processRid: 0x2000,
    labels: {
      [buildDir]: { rid: 0x1000, aceFlags: 0x03 },
      [hostExe]: { rid: 0x1000, aceFlags: 0x10 },
    },
  });

  const info = ensureExecutableIntegrity(hostExe, {
    platform: 'win32',
    boundaryRoot: tempRoot,
    scope: 'file',
    port,
  });
  assert.equal(info.rid, 0x2000);
  assert.deepEqual(
    port.writes.map((entry) => [entry.path, entry.rid, entry.inherit]),
    [[path.resolve(hostExe), 0x2000, false]],
  );
  assert.equal(port.getMandatoryLabel(buildDir).rid, 0x1000);
});

test('assertExecutableIntegrity is strictly read-only and throws clear NTSTATUS hint on Low-IL binary', async (t) => {
  assert.equal(assertExecutableIntegrity(path.join(rootDir, 'Wisle.exe'), { platform: 'linux' }), null);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-integrity-assert-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const exePath = path.join(tempRoot, 'Wisle.exe');
  fs.writeFileSync(exePath, 'exe');

  const lowPort = createFakePort({
    processRid: 0x2000,
    labels: { [exePath]: { rid: 0x1000, aceFlags: 0x10 } },
  });
  assert.throws(
    () => assertExecutableIntegrity(exePath, { platform: 'win32', port: lowPort }),
    (error) => {
      assert.match(error.message, /0xC0000142/);
      assert.match(error.message, /0x80000003/);
      assert.match(error.message, /Low|0x1000/);
      return true;
    },
  );
  assert.equal(lowPort.writes.length, 0, 'verifier must never mutate ACLs');

  const mediumPort = createFakePort({
    processRid: 0x2000,
    labels: { [exePath]: { rid: 0x2000, aceFlags: 0x00 } },
  });
  const ok = assertExecutableIntegrity(exePath, { platform: 'win32', port: mediumPort });
  assert.equal(ok.effectiveRid, 0x2000);
  assert.equal(mediumPort.writes.length, 0);
});

test('formatWindowsProcessFailure decodes 0xC0000142 and 0x80000003 unsigned/signed exit codes and spawn errors', () => {
  const unsignedDllInit = formatWindowsProcessFailure(
    { status: 0xC0000142, stderr: 'boom', stdout: '' },
    { label: 'dsh-im sharp 运行时自检失败', binary: 'node.exe', cwd: 'C:\\out', platform: 'win32' },
  );
  assert.match(unsignedDllInit, /0xC0000142/);
  assert.match(unsignedDllInit, /STATUS_DLL_INIT_FAILED/);
  assert.match(unsignedDllInit, /node\.exe/);
  assert.match(unsignedDllInit, /boom/);

  const signedDllInit = formatWindowsProcessFailure(
    { status: -1073741502, stderr: '' },
    { label: 'sqlite probe failed', binary: 'electron.exe', platform: 'win32' },
  );
  assert.match(signedDllInit, /0xC0000142/);
  assert.match(signedDllInit, /STATUS_DLL_INIT_FAILED/);

  const signedBreakpoint = formatWindowsProcessFailure(
    { status: -2147483645, stderr: '' },
    { label: 'electron smoke failed', binary: 'Wisle.exe', platform: 'win32' },
  );
  assert.match(signedBreakpoint, /0x80000003/);
  assert.match(signedBreakpoint, /STATUS_BREAKPOINT/);

  const spawnErr = formatWindowsProcessFailure(
    { status: null, signal: 'SIGKILL', error: new Error('ETIMEDOUT') },
    { label: 'electron run failed', binary: 'electron.exe', platform: 'win32' },
  );
  assert.match(spawnErr, /status=null/);
  assert.match(spawnErr, /signal=SIGKILL/);
  assert.match(spawnErr, /ETIMEDOUT/);
});

test('listCapabilityGrantSids returns deduplicated S-1-4-* SIDs on win32 and [] off win32', () => {
  assert.deepEqual(listCapabilityGrantSids(rootDir, { platform: 'linux' }), []);
  const port = createFakePort({
    grants: {
      [rootDir]: ['S-1-4-100-200', 'S-1-4-100-200', 'S-1-4-300-400'],
    },
  });
  assert.deepEqual(listCapabilityGrantSids(rootDir, { platform: 'win32', port }), ['S-1-4-100-200', 'S-1-4-300-400']);
});

test('real Windows NTFS integrity fence repairs Low-IL tree, skips junctions, handles long paths, and executes node.exe', { skip: process.platform !== 'win32' }, async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-win-il-real-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const lowParent = path.join(tempRoot, 'low-workspace');
  const distOut = path.join(lowParent, 'dist', 'win-unpacked');
  const isolatedBuild = path.join(lowParent, 'build');
  const outsideTarget = path.join(tempRoot, 'outside-link-target');
  fs.mkdirSync(distOut, { recursive: true });
  fs.mkdirSync(isolatedBuild, { recursive: true });
  fs.mkdirSync(outsideTarget, { recursive: true });

  // Apply real Low (OI)(CI)(NW) to lowParent only via Windows icacls
  execFileSync('icacls', [lowParent, '/setintegritylevel', '(OI)(CI)L'], { windowsHide: true, stdio: 'pipe' });

  const lowNode = path.join(distOut, 'node.exe');
  fs.copyFileSync(process.execPath, lowNode);
  const movedNode = path.join(lowParent, 'moved-explicit.exe');
  fs.copyFileSync(process.execPath, movedNode);
  execFileSync('icacls', [movedNode, '/setintegritylevel', 'L'], { windowsHide: true, stdio: 'pipe' });

  const hostSingle = path.join(isolatedBuild, 'whale-bg-desktop-host.exe');
  fs.copyFileSync(process.execPath, hostSingle);

  const junctionInDist = path.join(distOut, 'ext-junction');
  fs.symlinkSync(outsideTarget, junctionInDist, 'junction');

  // Verify read-only verifier catches Low-IL binary
  assert.throws(() => assertExecutableIntegrity(lowNode), /0xC0000142/);

  // Fence outDir to Medium, including explicit-Low moved binary placed under it before repair
  const movedInsideDist = path.join(distOut, 'moved-node.exe');
  fs.renameSync(movedNode, movedInsideDist);

  // Promote single file in isolatedBuild with scope='file' and confirm isolatedBuild stays Low
  ensureExecutableIntegrity(hostSingle, { boundaryRoot: lowParent, scope: 'file' });
  assert.equal(inspectIntegrity(isolatedBuild).rid, 0x1000);
  assert.equal(inspectIntegrity(hostSingle).rid, 0x2000);

  // Promote distOut tree and verify lowParent keeps Low while distOut & executables work
  const promoted = ensureMediumIntegrityDir(distOut, { boundaryRoot: lowParent });
  assert.equal(promoted.rid, 0x2000);
  assert.equal(inspectIntegrity(lowParent).rid, 0x1000, 'parent workspace must retain Low IL');
  assert.equal(inspectIntegrity(lowNode).effectiveRid, 0x2000);
  assert.equal(inspectIntegrity(movedInsideDist).effectiveRid, 0x2000);
  assertExecutableIntegrity(lowNode);
  assertExecutableIntegrity(movedInsideDist);

  // Junction target outside lowParent was never altered
  assert.equal(inspectIntegrity(outsideTarget).rid, null);

  // Top-level symlink rejected cleanly
  assert.throws(() => ensureMediumIntegrityDir(junctionInDist, { boundaryRoot: lowParent }), /symlink|junction/i);

  // Real execution succeeds from promoted Medium boundary inside Low workspace
  const version = execFileSync(lowNode, ['-v'], { cwd: distOut, encoding: 'utf8', windowsHide: true }).trim();
  assert.match(version, /^v\d+\./);

  // Long path (>= 245 chars) promotion & inspection via \\?\ prefix
  const longDir = path.join(
    lowParent,
    'long-segment-a'.repeat(4),
    'long-segment-b'.repeat(4),
    'long-segment-c'.repeat(4),
    'long-segment-d'.repeat(4),
  );
  fs.mkdirSync(longDir, { recursive: true });
  assert.ok(longDir.length >= 245, `expected path length >= 245, got ${longDir.length}`);
  assert.equal(inspectIntegrity(longDir).effectiveRid, 0x1000);
  const promotedLong = ensureMediumIntegrityDir(longDir, { boundaryRoot: lowParent });
  assert.equal(promotedLong.rid, 0x2000);
  assert.equal(inspectIntegrity(longDir).effectiveRid, 0x2000);
});

test('real Windows Modify-only DACL (no explicit WRITE_OWNER) succeeds via owner WRITE_OWNER self-grant', { skip: process.platform !== 'win32' }, (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-modify-wo-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const outDir = path.join(tempRoot, 'dist');
  fs.mkdirSync(outDir);
  execFileSync('icacls', [outDir, '/inheritance:r', '/grant', '*S-1-5-11:(OI)(CI)(M)', '/setintegritylevel', '(OI)(CI)L'], {
    windowsHide: true,
    stdio: 'pipe',
  });
  const nestedDir = path.join(outDir, 'win-unpacked');
  fs.mkdirSync(nestedDir, { recursive: true });
  const nodeCopy = path.join(nestedDir, 'node.exe');
  fs.copyFileSync(process.execPath, nodeCopy);
  assert.equal(inspectIntegrity(outDir).effectiveRid, 0x1000);

  const promoted = ensureMediumIntegrityDir(outDir, { boundaryRoot: tempRoot });
  assert.equal(promoted.rid, 0x2000);
  assert.equal(inspectIntegrity(nodeCopy).effectiveRid, 0x2000);
  assertExecutableIntegrity(nodeCopy);

  const version = execFileSync(nodeCopy, ['-v'], { cwd: nestedDir, encoding: 'utf8', windowsHide: true }).trim();
  assert.match(version, /^v\d+\./);
});

test('real Windows integrity fence blocks ancestor junctions/dangling symlinks and skips external worktree node_modules junctions', {
  skip: process.platform !== 'win32',
}, (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-junction-guard-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const repoSim = path.join(tempRoot, 'repo');
  const outsideDir = path.join(tempRoot, 'outside-target');
  fs.mkdirSync(repoSim, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  // Junction in ancestor path before target subdir exists: mkdirSync must never traverse out of boundary
  const linkedParent = path.join(repoSim, 'linked-parent');
  fs.symlinkSync(outsideDir, linkedParent, 'junction');
  assert.throws(
    () => ensureMediumIntegrityDir(path.join(linkedParent, 'missing-child'), { boundaryRoot: repoSim }),
    /symlink|junction/i,
  );
  assert.equal(fs.existsSync(path.join(outsideDir, 'missing-child')), false);

  // Dangling symlink at exact target rejected explicitly
  const missingTarget = path.join(tempRoot, 'does-not-exist');
  const danglingLink = path.join(repoSim, 'dangling-link');
  fs.symlinkSync(missingTarget, danglingLink, 'junction');
  assert.throws(
    () => ensureMediumIntegrityDir(danglingLink, { boundaryRoot: repoSim }),
    /symlink|junction/i,
  );

  // Worktree with node_modules junction skips external shared cache instead of throwing or mutating outside
  const worktreeRepo = path.join(tempRoot, 'worktree-repo');
  const sharedNodeModules = path.join(tempRoot, 'shared-node-modules');
  const sharedElectronDist = path.join(sharedNodeModules, 'electron', 'dist');
  fs.mkdirSync(worktreeRepo, { recursive: true });
  fs.mkdirSync(sharedElectronDist, { recursive: true });
  execFileSync('icacls', [sharedNodeModules, '/setintegritylevel', '(OI)(CI)L'], { windowsHide: true, stdio: 'pipe' });
  fs.symlinkSync(sharedNodeModules, path.join(worktreeRepo, 'node_modules'), 'junction');

  const promotedWorktree = ensureSourceRuntimeIntegrity(worktreeRepo);
  assert.deepEqual(promotedWorktree, []);
  assert.equal(inspectIntegrity(sharedElectronDist).effectiveRid, 0x1000, 'external shared node_modules must stay untouched');
});
