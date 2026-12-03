'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  DSH_CLOUD_BEGIN,
  DSH_CLOUD_END,
  DSH_CLOUD_INSERT_ID,
  DSH_CLOUD_OVERLAY_FILENAME,
  DSH_CLOUD_PACKAGE,
  ensureDesktopDshCloud,
  ensureDesktopDshCloudAsync,
  prepareDshCloudForStart,
  withoutDshCloudAliases,
} = require('./dsh-cloud-desktop');

const ROOT = path.resolve(__dirname, '..', '..');
const SOURCE_DIR = path.join(ROOT, 'vendor', 'dsh-cloud');

function makeTempProfile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-dsh-cloud-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFakePluginSource(t, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-dsh-cloud-src-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pkg = {
    name: opts.name ?? DSH_CLOUD_PACKAGE,
    version: '0.1.0',
    type: 'module',
    main: 'lib/index.js',
    exports: { '.': './lib/index.js', './client': './client/client.js' },
  };
  if (opts.includePackage !== false) {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');
  }
  if (opts.includePatch !== false) {
    fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), '- insert:\n    - id: dsh-cloud\n      name: "dsh-cloud"\n', 'utf8');
  }
  if (opts.includeLib !== false) {
    fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'lib', 'index.js'), 'export const name = "dsh-cloud"; export function apply() {}\n', 'utf8');
  }
  if (opts.includeClient !== false) {
    fs.mkdirSync(path.join(dir, 'client'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'client', 'client.js'), 'window.__ModuleLoader__.load({ id: "dsh-cloud", factory: () => ({}) });\n', 'utf8');
  }
  return dir;
}

test('ensureDesktopDshCloud stages runtime via stageDesktopPluginRuntime and emits --patch overlay without touching user cordis.patch.yml', (t) => {
  const profileDir = makeTempProfile(t);
  const userPatchPath = path.join(profileDir, 'cordis.patch.yml');
  const originalUserPatch = '# user config\n- id: custom\n';
  fs.writeFileSync(userPatchPath, originalUserPatch, 'utf8');

  const first = ensureDesktopDshCloud({ sourceDir: SOURCE_DIR, profileDir });
  assert.equal(first.ok, true);
  assert.equal(first.added, true);
  assert.equal(first.patchChanged, true);

  const expectedOverlay = path.join(profileDir, 'desktop-plugins', DSH_CLOUD_PACKAGE, DSH_CLOUD_OVERLAY_FILENAME);
  assert.equal(first.overlayFile, expectedOverlay);
  const overlayText = fs.readFileSync(expectedOverlay, 'utf8');
  assert.match(overlayText, new RegExp(`- id: ${DSH_CLOUD_INSERT_ID}`));
  assert.match(overlayText, /name: "dsh-cloud"/);

  // User cordis.patch.yml stays byte-identical
  assert.equal(fs.readFileSync(userPatchPath, 'utf8'), originalUserPatch);

  // Linked client dir and node_modules link exist cleanly
  const runtimeClient = path.join(first.runtimeDir, 'client');
  assert.equal(fs.lstatSync(runtimeClient).isSymbolicLink(), true);
  assert.equal(fs.lstatSync(path.join(profileDir, 'node_modules', DSH_CLOUD_PACKAGE)).isSymbolicLink(), true);

  // Second run is idempotent
  const second = ensureDesktopDshCloud({ sourceDir: SOURCE_DIR, profileDir });
  assert.equal(second.ok, true);
  assert.equal(second.added, false);
  assert.equal(second.patchChanged, false);
});

test('ensureDesktopDshCloudAsync stages asynchronously and preserves idempotency', async (t) => {
  const profileDir = makeTempProfile(t);
  const res = await ensureDesktopDshCloudAsync({ sourceDir: SOURCE_DIR, profileDir });
  assert.equal(res.ok, true);
  assert.equal(res.added, true);
  assert.equal(fs.existsSync(res.overlayFile), true);
  assert.equal(fs.existsSync(path.join(res.runtimeDir, 'lib', 'index.js')), true);
});

test('ensureDesktopDshCloud strips legacy managed block out of user cordis.patch.yml', (t) => {
  const profileDir = makeTempProfile(t);
  const userPatch = path.join(profileDir, 'cordis.patch.yml');
  fs.writeFileSync(userPatch, [
    '# top comment',
    DSH_CLOUD_BEGIN,
    '- insert:',
    '    - id: dsh-cloud',
    '      name: "dsh-cloud"',
    DSH_CLOUD_END,
    '- id: keep-me',
    '',
  ].join('\n'), 'utf8');

  const res = ensureDesktopDshCloud({ sourceDir: SOURCE_DIR, profileDir });
  assert.equal(res.ok, true);
  const after = fs.readFileSync(userPatch, 'utf8');
  assert.equal(after.includes(DSH_CLOUD_BEGIN), false);
  assert.equal(after.includes(DSH_CLOUD_END), false);
  assert.equal(after, '# top comment\n- id: keep-me\n');
});

test('ensureDesktopDshCloud with enabled:false or disabledPlugins drops overlay and skips staging', (t) => {
  const profileDir = makeTempProfile(t);
  const enabledRes = ensureDesktopDshCloud({ sourceDir: SOURCE_DIR, profileDir });
  assert.equal(enabledRes.ok, true);
  assert.equal(fs.existsSync(enabledRes.overlayFile), true);

  const disabledRes = ensureDesktopDshCloud({ sourceDir: '/nonexistent', profileDir, enabled: false });
  assert.equal(disabledRes.ok, true);
  assert.equal(disabledRes.disabled, true);
  assert.equal(disabledRes.patchChanged, true);
  assert.equal(fs.existsSync(enabledRes.overlayFile), false);

  ensureDesktopDshCloud({ sourceDir: SOURCE_DIR, profileDir });
  const listDisabled = ensureDesktopDshCloud({ sourceDir: SOURCE_DIR, profileDir, disabledPlugins: [DSH_CLOUD_PACKAGE] });
  assert.equal(listDisabled.ok, true);
  assert.equal(listDisabled.disabled, true);
  assert.equal(fs.existsSync(enabledRes.overlayFile), false);
});

test('ensureDesktopDshCloud fails closed on missing package, entry, patch, or client bundle', (t) => {
  const profileDir = makeTempProfile(t);
  const noPkg = ensureDesktopDshCloud({ sourceDir: writeFakePluginSource(t, { includePackage: false }), profileDir });
  assert.equal(noPkg.ok, false);
  assert.match(noPkg.error, /missing-source:package\.json/);

  const noClient = ensureDesktopDshCloud({ sourceDir: writeFakePluginSource(t, { includeClient: false }), profileDir });
  assert.equal(noClient.ok, false);
  assert.match(noClient.error, /client\/client\.js/);

  const noLib = ensureDesktopDshCloud({ sourceDir: writeFakePluginSource(t, { includeLib: false }), profileDir });
  assert.equal(noLib.ok, false);
  assert.match(noLib.error, /missing-source/);

  const noPatch = ensureDesktopDshCloud({ sourceDir: writeFakePluginSource(t, { includePatch: false }), profileDir });
  assert.equal(noPatch.ok, false);
  assert.match(noPatch.error, /cordis\.patch\.yml/);
});

test('prepareDshCloudForStart appends overlayFile to patchFiles on full and skip starts', async () => {
  const calls = [];
  const patchFiles = [];
  const controller = {
    async prepareOptionalBuiltin(label, ensure, checkCurrent) {
      calls.push(label);
      checkCurrent();
      return ensure();
    },
    async ensureDshCloudPlugin(opts) {
      calls.push(opts);
      return { ok: true, added: true, overlayFile: 'C:\\tmp\\desktop-dsh-cloud.patch.yml' };
    },
  };
  await prepareDshCloudForStart(controller, { disabledPlugins: ['other'] }, true, () => {}, patchFiles);
  assert.equal(calls[0], '云端工作台（dsh-cloud）');
  assert.deepEqual(calls[1], { skipUserPlugins: true, disabledPlugins: ['other'] });
  assert.deepEqual(patchFiles, ['C:\\tmp\\desktop-dsh-cloud.patch.yml']);
  assert.deepEqual(withoutDshCloudAliases(['a', 'dsh-cloud', 'b']), ['a', 'b']);
});

test('dsh-cloud-desktop.js never calls symlinkSync directly', () => {
  const src = fs.readFileSync(path.join(__dirname, 'dsh-cloud-desktop.js'), 'utf8');
  assert.equal(/\bfs\.symlinkSync\s*\(/.test(src), false);
});
