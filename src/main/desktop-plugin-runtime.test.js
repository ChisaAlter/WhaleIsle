'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveHarnessPeerDirectories } = require('./desktop-plugin-runtime');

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

  // zod lives strictly under dsh-storage-domain/node_modules and is unreachable without that peer.
  assert.throws(
    () => resolveHarnessPeerDirectories(f.root, { peerDependencies: { zod: '*' } }, { label: 'Project' }),
    /Project peers unavailable: zod/,
  );

  // Removing a declared runtime entry must invalidate the cache and report the exact missing entry.
  const entry = path.join(f.storageDir, 'lib', 'index.js');
  fs.unlinkSync(entry);
  assert.throws(
    () => resolveHarnessPeerDirectories(f.root, fullManifest, { label: 'Project' }),
    /Project peer @deepseek-ai\/dsh-storage-domain has missing runtime entries: lib\/index\.js/,
  );

  // Restoring the entry allows resolution again; mutating package.json to a missing entry invalidates again.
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
