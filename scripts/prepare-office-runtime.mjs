#!/usr/bin/env node
/**
 * Build the locked Windows x64 Office payload used by the packaged desktop:
 * vendor/deepseek-harness/scripts/primary-runtime/prepare.ts downloads the
 * pinned Node/Python archives and wheels (SHA-256 verified against
 * scripts/primary-runtime/lock.json), then materializes
 *
 *   build/office-runtime/primary-runtime/   manifest + interpreters
 * The desktop carrier separately stages skill-office/assets into
 *   build/office-runtime/office-skills/     skill-office assets
 *
 * after-pack ships both as resources/runtime/{primary-runtime,office-skills}
 * and asserts them. The download cache (build/office-runtime-cache) is
 * sha-addressed, so reruns only fetch missing archives. `--smoke` executes
 * the payload's own interpreters (the upstream smoke suite).
 *
 *   node scripts/prepare-office-runtime.mjs [--smoke]
 */

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OFFICE_SKILL_FOLDERS } from '../src/main/office-runtime.js';

const require = createRequire(import.meta.url);
const {
  ensureMediumIntegrityDir,
  formatWindowsProcessFailure,
} = require('./lib/windows-integrity.cjs');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vendorRoot = join(root, 'vendor', 'deepseek-harness');
const output = join(root, 'build', 'office-runtime');
const cache = join(root, 'build', 'office-runtime-cache');
const tsx = join(vendorRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.CMD' : 'tsx');

/** Stage the rc.2 skill package's complete resources beside the interpreter payload. */
export function stageOfficeSkills(destinationRoot, source = join(vendorRoot, 'packages', 'skill', 'skill-office', 'assets')) {
  for (const name of OFFICE_SKILL_FOLDERS) {
    const skill = join(source, name, 'SKILL.md');
    if (!existsSync(skill)) throw new Error(`Office 技能源文件缺失：${skill}`);
  }
  const parent = resolve(destinationRoot);
  const destination = resolve(parent, 'office-skills');
  // This directory is a generated build artifact, never a source or user runtime.
  if (dirname(destination) !== parent || destination === resolve(source)) throw new Error('Invalid Office skill output directory');
  rmSync(destination, { recursive: true, force: true });
  cpSync(source, destination, { recursive: true, dereference: true });
  return destination;
}

/**
 * @param {string} command
 * @param {string[]} args
 * @param {import('node:child_process').SpawnSyncOptions} spawnOptions
 * @param {string} label
 */
function runChecked(command, args, spawnOptions, label) {
  const result = spawnSync(command, args, spawnOptions);
  if (result.error || result.status !== 0) {
    throw new Error(formatWindowsProcessFailure(result, { label, binary: command }));
  }
}

function main() {
  if (!existsSync(join(vendorRoot, 'node_modules'))) {
    console.error('vendor/deepseek-harness 依赖未安装，请先运行 npm run setup:harness');
    process.exit(1);
  }
  if (!existsSync(tsx)) {
    console.error(`缺少 tsx：${tsx}`);
    process.exit(1);
  }
  mkdirSync(output, { recursive: true });
  mkdirSync(cache, { recursive: true });
  ensureMediumIntegrityDir(output, { boundaryRoot: root });

  runChecked(tsx, [
    join(vendorRoot, 'scripts', 'primary-runtime', 'prepare.ts'),
    '--target', 'win-x64',
    '--output', output,
    '--cache', cache,
  ], { cwd: vendorRoot, stdio: 'inherit', shell: process.platform === 'win32' }, 'Office 运行时准备失败');

  stageOfficeSkills(output);
  ensureMediumIntegrityDir(output, { boundaryRoot: root });
  const payload = join(output, 'primary-runtime');
  const manifest = JSON.parse(readFileSync(join(payload, 'runtime.json'), 'utf8'));
  for (const required of [
    join(payload, 'dependencies', 'node', 'bin', 'node.exe'),
    ...OFFICE_SKILL_FOLDERS.map((name) => join(output, 'office-skills', name, 'SKILL.md')),
  ]) {
    if (!existsSync(required)) {
      console.error(`Office 运行时产物缺失：${required}`);
      process.exit(1);
    }
  }
  console.log(`Office 运行时就绪：platform=${manifest.platform}/${manifest.arch}`
    + ` node=${manifest.node} python=${manifest.python} pnpm=${manifest.pnpm ?? 'none'}`
    + ` digest=${manifest.payloadDigest}`);

  if (process.argv.includes('--smoke')) {
    // Mirror the upstream smoke suite against the built payload (host is
    // win-x64 in CI/package flows; cross-target smoke is meaningless).
    if (manifest.platform !== process.platform || manifest.arch !== process.arch) {
      console.error(`--smoke 仅能在 ${manifest.platform}/${manifest.arch} 主机上执行`);
      process.exit(1);
    }
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !/(?:KEY|SECRET|TOKEN|PASSWORD)/iu.test(name)),
    );
    const python = join(payload, 'dependencies', 'python', 'python.exe');
    const node = join(payload, 'dependencies', 'node', 'bin', 'node.exe');
    /** @type {import('node:child_process').SpawnSyncOptions} */
    const options = { stdio: 'inherit', timeout: 120_000, env };
    runChecked(python, ['-I', '-B', '-c',
      'import decimal, xml.parsers.expat, lzma, uuid, numpy, pandas;'
      + ' assert numpy.arange(4).sum() == 6; assert pandas.DataFrame({"n": [1, 2]}).n.sum() == 3'], options, 'Office Python smoke 失败');
    runChecked(python, ['-I', '-B', '-m', 'pip', 'check'], options, 'Office pip check smoke 失败');
    runChecked(node, ['-e', `if (process.versions.node !== ${JSON.stringify(manifest.node)}) process.exit(1)`], options, 'Office Node 版本 smoke 失败');
    // Evidence for the adoption ledger: sha256 of the payload manifest.
    const digest = createHash('sha256').update(readFileSync(join(payload, 'runtime.json'))).digest('hex');
    const evidence = {
      generatedAt: new Date().toISOString(),
      manifestSha256: digest,
      manifest,
    };
    writeFileSync(join(output, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(`smoke 通过；证据写入 ${join(output, 'evidence.json')}`);
  }
}

if (import.meta.main) main();
