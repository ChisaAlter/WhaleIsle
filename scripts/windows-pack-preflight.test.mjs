import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const rootDir = fileURLToPath(new URL('..', import.meta.url));
const {
  parseYamlOutputDir,
  resolveBuilderOutputDir,
  findNearestExistingDir,
  detectLowIntegrityLine,
  assertWindowsOutputIntegrity,
} = require('./windows-pack-preflight.cjs');

test('parseYamlOutputDir extracts directories.output from YAML configs and ignores sibling blocks', () => {
  assert.equal(parseYamlOutputDir('appId: test\ndirectories:\n  output: dist-launcher\nfiles:\n  - src/**/*\n'), 'dist-launcher');
  assert.equal(parseYamlOutputDir('directories:\n  output: "custom/out dir" # keep quotes stripped\n'), 'custom/out dir');
  assert.equal(parseYamlOutputDir("directories:\n  output: 'single-quoted'\n"), 'single-quoted');
  assert.equal(parseYamlOutputDir('directories:\nfiles:\n  output: wrong-section\n'), null);
  assert.equal(parseYamlOutputDir('appId: test\n'), null);
});

test('resolveBuilderOutputDir resolves default package.json output, launcher config, and CLI overrides', async (t) => {
  assert.equal(resolveBuilderOutputDir([], rootDir), path.resolve(rootDir, 'dist'));
  assert.equal(resolveBuilderOutputDir(['-c', 'electron-builder.launcher.yml'], rootDir), path.resolve(rootDir, 'dist-launcher'));
  assert.equal(resolveBuilderOutputDir(['--config=electron-builder.launcher.yml'], rootDir), path.resolve(rootDir, 'dist-launcher'));

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-preflight-cfg-'));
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

test('findNearestExistingDir climbs to the closest existing ancestor and distinguishes direct targets', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-preflight-anc-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const existingChild = path.join(tempRoot, 'existing');
  fs.mkdirSync(existingChild);

  assert.deepEqual(findNearestExistingDir(existingChild), { dir: existingChild, inherited: false });
  assert.deepEqual(findNearestExistingDir(path.join(existingChild, 'dist', 'win-unpacked')), { dir: existingChild, inherited: true });
});

test('detectLowIntegrityLine detects English, Chinese, and SID low/untrusted labels with inheritance rules', () => {
  const inheritedLow = [
    'C:\\repo BUILTIN\\Administrators:(I)(OI)(CI)(F)',
    '        Mandatory Label\\Low Mandatory Level:(OI)(CI)(NW)',
  ].join('\n');
  const directLow = 'C:\\repo\\dist Mandatory Label\\Low Mandatory Level:(NW)';
  const inheritedUntrusted = 'C:\\repo Mandatory Label\\Untrusted Mandatory Level:(CI)(NW)';
  const inheritedZh = 'C:\\repo 强制标签\\低强制级别:(OI)(CI)(NW)';
  const inheritedSid = 'C:\\repo S-1-16-4096:(OI)(CI)(NW)';
  const mediumAcl = 'C:\\repo Mandatory Label\\Medium Mandatory Level:(OI)(CI)(NW)';

  assert.equal(detectLowIntegrityLine(inheritedLow, { inheritedOnly: true }), 'Mandatory Label\\Low Mandatory Level:(OI)(CI)(NW)');
  assert.equal(detectLowIntegrityLine(inheritedUntrusted, { inheritedOnly: true }), 'C:\\repo Mandatory Label\\Untrusted Mandatory Level:(CI)(NW)');
  assert.equal(detectLowIntegrityLine(inheritedZh, { inheritedOnly: true }), 'C:\\repo 强制标签\\低强制级别:(OI)(CI)(NW)');
  assert.equal(detectLowIntegrityLine(inheritedSid, { inheritedOnly: true }), 'C:\\repo S-1-16-4096:(OI)(CI)(NW)');
  assert.equal(detectLowIntegrityLine(directLow, { inheritedOnly: true }), null);
  assert.equal(detectLowIntegrityLine(directLow, { inheritedOnly: false }), 'C:\\repo\\dist Mandatory Label\\Low Mandatory Level:(NW)');
  assert.equal(detectLowIntegrityLine(mediumAcl, { inheritedOnly: true }), null);
  assert.equal(detectLowIntegrityLine(mediumAcl, { inheritedOnly: false }), null);
});

test('assertWindowsOutputIntegrity skips non-win32, blocks low-integrity targets, and allows medium-integrity targets', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-preflight-assert-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  fs.writeFileSync(path.join(tempRoot, 'package.json'), JSON.stringify({ build: { directories: { output: 'dist' } } }));
  const expectedOut = path.resolve(tempRoot, 'dist');

  assert.equal(
    assertWindowsOutputIntegrity([], {
      projectDir: tempRoot,
      platform: 'linux',
      readAcl: () => assert.fail('must not inspect ACL off Windows'),
    }),
    null,
  );

  assert.throws(
    () => assertWindowsOutputIntegrity([], {
      projectDir: tempRoot,
      platform: 'win32',
      readAcl: () => `${tempRoot} Mandatory Label\\Low Mandatory Level:(OI)(CI)(NW)\n`,
    }),
    (error) => {
      assert.match(error.message, new RegExp(expectedOut.replaceAll('\\', '\\\\')));
      assert.match(error.message, new RegExp(tempRoot.replaceAll('\\', '\\\\')));
      assert.match(error.message, /Mandatory Label\\Low Mandatory Level:\(OI\)\(CI\)\(NW\)/);
      assert.match(error.message, /0xC0000142/);
      return true;
    },
  );

  const existingDist = path.join(tempRoot, 'existing-dist');
  fs.mkdirSync(existingDist);
  assert.throws(
    () => assertWindowsOutputIntegrity(['-c.directories.output=existing-dist'], {
      projectDir: tempRoot,
      platform: 'win32',
      readAcl: () => `${existingDist} Mandatory Label\\Low Mandatory Level:(NW)\n`,
    }),
    /Mandatory Label\\Low Mandatory Level:\(NW\)/,
  );

  const ok = assertWindowsOutputIntegrity([], {
    projectDir: tempRoot,
    platform: 'win32',
    readAcl: () => `${tempRoot} Mandatory Label\\Medium Mandatory Level:(OI)(CI)(NW)\n`,
  });
  assert.deepEqual(ok, {
    outputDir: expectedOut,
    inspectedDir: tempRoot,
    inherited: true,
    label: null,
  });
});

test('run-electron-builder invokes assertWindowsOutputIntegrity before prepareWhaleUi and electron-builder', () => {
  const runnerSource = fs.readFileSync(path.join(rootDir, 'scripts', 'run-electron-builder.cjs'), 'utf8');
  const preflightIdx = runnerSource.indexOf('assertWindowsOutputIntegrity');
  const whaleUiIdx = runnerSource.indexOf('prepareWhaleUi');
  const builderCliIdx = runnerSource.indexOf("require('electron-builder/cli.js')");
  assert.ok(preflightIdx >= 0, 'expected assertWindowsOutputIntegrity call in run-electron-builder.cjs');
  assert.ok(whaleUiIdx > preflightIdx, 'expected preflight before prepareWhaleUi');
  assert.ok(builderCliIdx > preflightIdx, 'expected preflight before electron-builder/cli.js');
});
