'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  resolveHarnessPeerDirectories,
  stageDesktopPluginRuntimeAsync,
} = require('./desktop-plugin-runtime');

function makeHarnessFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dshd-peer-cache-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cliDir = path.join(root, 'apps', 'cli');
  fs.mkdirSync(cliDir, { recursive: true });
  fs.writeFileSync(path.join(cliDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh' }), 'utf8');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'harness-root' }), 'utf8');

  const writePkg = (dir, name, main = 'lib/index.js') => {
    fs.mkdirSync(path.join(dir, path.dirname(main)), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, main }), 'utf8');
    fs.writeFileSync(path.join(dir, main), 'export const ok = true;\n', 'utf8');
    return dir;
  };

  const baseDir = writePkg(path.join(cliDir, 'node_modules', '@deepseek-ai', 'dsh-base'), '@deepseek-ai/dsh-base');
  const storageDir = writePkg(path.join(baseDir, 'node_modules', '@deepseek-ai', 'dsh-storage-domain'), '@deepseek-ai/dsh-storage-domain');
  const zodDir = writePkg(path.join(storageDir, 'node_modules', 'zod'), 'zod', 'index.js');
  const yamlDir = writePkg(path.join(root, 'node_modules', 'yaml'), 'yaml', 'index.js');
  return { root, cliDir, baseDir, storageDir, zodDir, yamlDir };
}

test('resolveHarnessPeerDirectories caches per canonicalRoot without repeating readdirSync or readFileSync', (t) => {
  const f = makeHarnessFixture(t);
  const manifest = { peerDependencies: { '@deepseek-ai/dsh-storage-domain': '*', zod: '*', yaml: '*' } };
  const first = resolveHarnessPeerDirectories(f.root, manifest, { label: 'Cache' });
  assert.equal(first.get('@deepseek-ai/dsh-storage-domain'), fs.realpathSync.native(f.storageDir));
  assert.equal(first.get('zod'), fs.realpathSync.native(f.zodDir));
  assert.equal(first.get('yaml'), fs.realpathSync.native(f.yamlDir));

  let readdirs = 0;
  let reads = 0;
  t.mock.method(fs, 'readdirSync', (...args) => { readdirs += 1; return fs.readdirSync.mock.original(...args); });
  t.mock.method(fs, 'readFileSync', (...args) => { reads += 1; return fs.readFileSync.mock.original(...args); });

  const second = resolveHarnessPeerDirectories(f.root, manifest, { label: 'Cache' });
  assert.deepEqual([...second.entries()], [...first.entries()]);
  assert.equal(readdirs, 0, 'cache hit must not rescan node_modules');
  assert.equal(reads, 0, 'cache hit must not reread peer package.json files');

  const subset = resolveHarnessPeerDirectories(f.root, { peerDependencies: { yaml: '*' } }, { label: 'Cache' });
  assert.equal(subset.get('yaml'), fs.realpathSync.native(f.yamlDir));
  assert.equal(readdirs, 0);
  assert.equal(reads, 0);
});

test('resolveHarnessPeerDirectories invalidates cache on deleted entry, edited peer manifest, and enforces viaPeer isolation', (t) => {
  const f = makeHarnessFixture(t);
  const fullManifest = { peerDependencies: { '@deepseek-ai/dsh-storage-domain': '*', zod: '*' } };
  resolveHarnessPeerDirectories(f.root, fullManifest, { label: 'Project' });

  assert.throws(
    () => resolveHarnessPeerDirectories(f.root, { peerDependencies: { zod: '*' } }, { label: 'Project' }),
    /Project peers unavailable: zod/,
  );

  const entry = path.join(f.storageDir, 'lib', 'index.js');
  fs.unlinkSync(entry);
  assert.throws(
    () => resolveHarnessPeerDirectories(f.root, fullManifest, { label: 'Project' }),
    /Project peer @deepseek-ai\/dsh-storage-domain has missing runtime entries: lib\/index\.js/,
  );

  fs.writeFileSync(entry, 'export const ok = true;\n', 'utf8');
  const recovered = resolveHarnessPeerDirectories(f.root, fullManifest, { label: 'Project' });
  assert.equal(recovered.get('zod'), fs.realpathSync.native(f.zodDir));

  fs.writeFileSync(
    path.join(f.storageDir, 'package.json'),
    JSON.stringify({ name: '@deepseek-ai/dsh-storage-domain', main: 'lib/missing.js' }),
    'utf8',
  );
  assert.throws(
    () => resolveHarnessPeerDirectories(f.root, fullManifest, { label: 'Project' }),
    /Project peer @deepseek-ai\/dsh-storage-domain has missing runtime entries: lib\/missing\.js/,
  );

  assert.throws(
    () => resolveHarnessPeerDirectories(path.join(f.root, 'missing-root'), fullManifest, { label: 'Project' }),
    /Project peers unavailable: missing Harness root\./,
  );
});

test('stageDesktopPluginRuntimeAsync serializes concurrent calls targeting the same runtimeDir and releases lock on error', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dshd-stage-lock-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const makePluginSource = (name, libFile) => {
    const dir = path.join(root, name);
    fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
    const manifest = { name: 'demo-plugin', version: '1.0.0', main: `lib/${libFile}` };
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest), 'utf8');
    fs.writeFileSync(path.join(dir, 'lib', libFile), `export const id = ${JSON.stringify(name)};\n`, 'utf8');
    return { dir, manifest };
  };

  const srcA = makePluginSource('src-a', 'a.js');
  const srcB = makePluginSource('src-b', 'b.js');
  const profileDir = path.join(root, 'profile');

  let markFirstCopyStarted;
  let releaseFirstCopy;
  const firstCopyStarted = new Promise((resolve) => { markFirstCopyStarted = resolve; });
  const firstCopyGate = new Promise((resolve) => { releaseFirstCopy = resolve; });
  const copyLog = [];
  let failNextA = false;

  const originalCopyFile = fs.promises.copyFile;
  t.mock.method(fs.promises, 'copyFile', async (src, dst, ...rest) => {
    const tag = src.startsWith(srcA.dir) ? `A:${path.basename(src)}` : `B:${path.basename(src)}`;
    copyLog.push(tag);
    if (tag === 'A:package.json') {
      markFirstCopyStarted();
      await firstCopyGate;
      if (failNextA) throw new Error('simulated copy failure');
    }
    return originalCopyFile.call(fs.promises, src, dst, ...rest);
  });

  const stageA = stageDesktopPluginRuntimeAsync({
    packageName: 'demo-plugin',
    sourceDir: srcA.dir,
    profileDir,
    manifest: srcA.manifest,
    entries: ['package.json', 'lib'],
    linkPeers: false,
  });
  await firstCopyStarted;

  const stageB = stageDesktopPluginRuntimeAsync({
    packageName: 'demo-plugin',
    sourceDir: srcB.dir,
    profileDir,
    manifest: srcB.manifest,
    entries: ['package.json', 'lib'],
    linkPeers: false,
  });

  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(copyLog.some((tag) => tag.startsWith('B:')), false, 'second concurrent stage must wait for the first to finish');

  releaseFirstCopy();
  const [resA, resB] = await Promise.all([stageA, stageB]);
  assert.equal(resA.runtimeDir, resB.runtimeDir);
  const lastA = copyLog.findLastIndex((tag) => tag.startsWith('A:'));
  const firstB = copyLog.findIndex((tag) => tag.startsWith('B:'));
  assert.ok(lastA >= 0 && firstB > lastA, `expected serialized copy order, got ${JSON.stringify(copyLog)}`);
  assert.equal(fs.existsSync(path.join(resB.runtimeDir, 'lib', 'b.js')), true);
  assert.equal(fs.existsSync(path.join(resB.runtimeDir, 'lib', 'a.js')), false);

  failNextA = true;
  await assert.rejects(
    stageDesktopPluginRuntimeAsync({
      packageName: 'demo-plugin',
      sourceDir: srcA.dir,
      profileDir,
      manifest: srcA.manifest,
      entries: ['package.json', 'lib'],
      linkPeers: false,
    }),
    /simulated copy failure/,
  );
  failNextA = false;
  const recovered = await stageDesktopPluginRuntimeAsync({
    packageName: 'demo-plugin',
    sourceDir: srcB.dir,
    profileDir,
    manifest: srcB.manifest,
    entries: ['package.json', 'lib'],
    linkPeers: false,
  });
  assert.equal(fs.existsSync(path.join(recovered.runtimeDir, 'lib', 'b.js')), true);
});
