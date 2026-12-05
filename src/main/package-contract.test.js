'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

/**
 * Structural gate for the desktop manifest. The 2026-09-19 audit found the
 * working tree carrying a manifest stripped down to name/version/engines: every
 * documented npm entry point, the runtime dependency, and the whole electron-builder
 * config were gone, and `installer-branding.test.js` died during module load. Unit
 * tests cannot give signal in that state, so this file fails first and loudly.
 */
test('manifest keeps the documented npm entry points', () => {
  const required = [
    'start',
    'test',
    'setup:harness',
    'sync:harness',
    'prepare:dshd-remote',
    'prepare:dsh-whale-client',
    'pack',
    'installer:assets',
    'smoke:source',
    'smoke:packaged',
    'qa:source',
    'qa:packaged',
    'test:tools',
    'dist',
  ];
  assert.equal(typeof pkg.scripts, 'object', 'scripts block is missing');
  for (const name of required) {
    assert.equal(
      typeof pkg.scripts[name],
      'string',
      `scripts.${name} is missing — documented entry point lost`,
    );
  }
});

test('manifest keeps the runtime and build-tool dependencies', () => {
  assert.equal(pkg.dependencies?.['electron-updater'], '6.8.11');
  for (const name of ['electron', 'electron-builder', 'semver', 'pnpm']) {
    assert.equal(typeof pkg.devDependencies?.[name], 'string', `devDependencies.${name} is missing`);
  }
  assert.equal(pkg.optionalDependencies?.['node-pty'], '1.2.0-beta.18');
  assert.equal(pkg.engines?.node, '^24.22.3 || >=26.13.1');
});

test('account startup WebSocket dependency is locked for production packaging', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  assert.equal(typeof pkg.dependencies?.ws, 'string', 'account-backend needs ws in the packaged runtime');
  assert.equal(lock.packages[''].dependencies.ws, pkg.dependencies.ws);
  const websocket = lock.packages['node_modules/ws'];
  assert.ok(websocket, 'a developer-only node_modules/ws must not mask a missing lock entry');
  assert.notEqual(websocket.dev, true);
  assert.equal(typeof websocket.integrity, 'string');
});

test('DSH YAML sync dependency is locked for production packaging', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  assert.equal(typeof pkg.dependencies?.yaml, 'string', 'dsh-sync needs yaml in the packaged runtime');
  assert.equal(lock.packages[''].dependencies.yaml, pkg.dependencies.yaml);
  const yamlPkg = lock.packages['node_modules/yaml'];
  assert.ok(yamlPkg, 'a developer-only node_modules/yaml must not mask a missing lock entry');
  assert.notEqual(yamlPkg.dev, true);
  assert.equal(typeof yamlPkg.integrity, 'string');
});

test('manifest keeps the packaging contract after-pack depends on', () => {
  const build = pkg.build;
  assert.equal(typeof build, 'object', 'build block is missing');
  assert.equal(build.appId, 'ai.deepseek.harness.gui');
  assert.equal(build.afterPack, './scripts/after-pack.js');
  assert.equal(build.electronDist, 'node_modules/electron/dist');
  assert.equal(build.extraMetadata?.main, 'src/main/index.js');
  assert.equal(Array.isArray(build.files), true);
  for (const unpack of [
    'src/main/dshd-daemon-runner.mjs',
    'src/main/dshd-daemon-hooks.mjs',
    'src/shared/dshd-host-rpc-spec.js',
    'src/shared/dshd-host-tunnel.js',
    'src/shared/dshd-account-callback.js',
    'src/shared/dshd-workspace-image.js',
    'src/shared/dshd-mux-sse.js',
    'src/main/pet-growth.js',
    'src/main/pet-growth-scan-worker.js',
    'src/renderer/whale-ui/host.cjs',
    'src/renderer/whale-ui/host-validator.cjs',
  ]) {
    assert.equal(
      build.asarUnpack?.includes(unpack),
      true,
      `build.asarUnpack lost ${unpack}`,
    );
  }
  assert.equal(build.publish?.[0]?.owner, 'ChisaAlter');
  assert.equal(build.publish?.[0]?.repo, 'Wisle');
});

test('rounded-window motion bridge is a production dependency unpacked in both packages', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  assert.equal(pkg.dependencies.koffi, '3.3.3');
  assert.equal(lock.packages[''].dependencies.koffi, pkg.dependencies.koffi);
  assert.notEqual(lock.packages['node_modules/koffi'].dev, true);
  assert.ok(lock.packages['node_modules/@koromix/koffi-win32-x64']);
  for (const pattern of ['node_modules/koffi/**/*', 'node_modules/@koromix/koffi-*/**/*']) {
    assert.ok(pkg.build.asarUnpack.includes(pattern));
    assert.ok(fs.readFileSync(path.join(ROOT, 'electron-builder.launcher.yml'), 'utf8').includes(pattern));
  }
});

test('pet package excludes dormant assets without removing active fallbacks', () => {
  const files = pkg.build.files;
  for (const excluded of [
    '!src/renderer/pet-live2d/avatar/model_hd.onnx',
    '!src/renderer/pet-live2d/avatar/character_hd.png',
    '!src/renderer/pet-live2d/rig/backup-v1/**',
    '!src/renderer/pet-live2d/rig/master-v1.png',
    '!src/renderer/pet-live2d/rig/shell-*.png',
  ]) {
    assert.ok(files.includes(excluded), `dormant pet asset reached the package: ${excluded}`);
  }
  const rig = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/renderer/pet-live2d/rig/manifest.json'), 'utf8'));
  assert.equal(rig.master, undefined, 'the packaged rig manifest must not point to the excluded source master');
  const activeRigFiles = [rig.body.file, rig.tail.file,
    ...Object.values(rig.shells).map((entry) => entry.file)];
  assert.deepEqual([...new Set(activeRigFiles)].sort(), ['shell.png', 'tail.png']);
  for (const file of activeRigFiles) {
    assert.ok(fs.existsSync(path.join(ROOT, 'src/renderer/pet-live2d/rig', file)));
  }
});

test('manifest packages the built-in dsh-remote vendor tree', () => {
  // scripts/after-pack.js asserts resources/vendor/dsh-remote at package time;
  // without this filter the built-in SSH remote workspace is missing from the
  // installer even though the assertion still runs.
  const vendorFilter = pkg.build?.extraResources
    ?.find((entry) => entry.from === 'vendor' && entry.to === 'vendor')
    ?.filter;
  assert.equal(Array.isArray(vendorFilter), true, 'vendor extraResources entry is missing');
  for (const pattern of ['dsh-usage-panel/**', 'dsh-im/**', 'dsh-whale/**', 'dsh-whale/assets/**', '!dsh-whale/src/client/**', '!dsh-whale/**/*.test.*', 'dsh-remote/**', 'dsh-task-control/**', 'dsh-platform-session/**', 'dsh-project/**']) {
    assert.equal(vendorFilter.includes(pattern), true, `vendor filter lost ${pattern}`);
  }
  assert.equal(vendorFilter.includes('dshbot/**'), false, 'retired bots runtime must not be packaged');
  const remoteRuntime = pkg.build.extraResources.find((entry) => entry.to === 'vendor/dshd-remote/node_modules');
  assert.equal(remoteRuntime?.from, 'vendor/chisacode-remote/.tmp/desktop-runtime/node_modules');
});

test('manifest keeps the NSIS installer branding contract', () => {
  const nsis = pkg.build?.nsis;
  assert.equal(nsis?.oneClick, false);
  assert.equal(nsis?.allowToChangeInstallationDirectory, true);
  assert.equal(nsis?.artifactName, 'Wisle-Setup-${version}.${ext}');
  assert.equal(nsis?.include, 'build/installer.nsh');
  assert.deepEqual(nsis?.installerLanguages, ['zh_CN', 'en_US']);
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
});

test('ACP resource filter includes the runtime but excludes independent-repository state', () => {
  const { FileMatcher } = require('app-builder-lib/out/fileMatcher');
  const resource = pkg.build.extraResources.find(entry => entry.to === 'dsh-acp');
  assert.equal(resource.from, 'dsh-acp');
  const source = path.join(ROOT, resource.from);
  const filter = new FileMatcher(source, path.join(ROOT, 'dist', 'resources', 'dsh-acp'), value => value, resource.filter).createFilter();
  const file = { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false };
  for (const name of ['package.json', 'cordis.patch.yml', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'lib/index.js', 'lib/vendor/agent-runtime.cjs', 'lib/vendor/mcp-bridge.cjs', 'client/client.js']) {
    assert.equal(filter(path.join(source, name), file), true, `missing ACP resource: ${name}`);
  }
  for (const name of ['.git/config', '.env', 'node_modules/private/config.json', 'tests/plugin.test.mjs', 'tools/runtime-build/upstream/package.json']) {
    assert.equal(filter(path.join(source, name), file), false, `private/build-only resource: ${name}`);
  }
});

test('launcher package and main app exclude non-shipped renderer/native surfaces', () => {
  const { parse: parseYaml } = require('yaml');
  const launcherConfig = parseYaml(fs.readFileSync(path.join(ROOT, 'electron-builder.launcher.yml'), 'utf8'));
  const launcherFiles = launcherConfig?.files;
  assert.equal(Array.isArray(launcherFiles), true, 'launcher files filter is missing');
  for (const pattern of [
    '!src/native/**',
    '!src/whale-ui/**',
    '!src/renderer/whale-ui/**',
    '!src/renderer/openui/**',
    '!src/renderer/pet-live2d/**',
    '!src/renderer/pet/**',
    '!node_modules/node-pty/**',
  ]) {
    assert.equal(launcherFiles.includes(pattern), true, `launcher config missing exclusion: ${pattern}`);
  }
  assert.equal(pkg.build?.files?.includes('!src/renderer/openui/**'), true, 'main manifest missing !src/renderer/openui/**');
});
