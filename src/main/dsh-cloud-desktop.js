'use strict';

/**
 * Desktop built-in Wisle Cloud (`dsh-cloud`) plugin assembler.
 *
 * Stages `vendor/dsh-cloud` via `stageDesktopPluginRuntime` /
 * `stageDesktopPluginRuntimeAsync` (never calling `fs.symlinkSync` directly)
 * and emits `desktop-plugins/dsh-cloud/desktop-dsh-cloud.patch.yml` mounted via
 * `--patch`, leaving user `cordis.patch.yml` untouched.
 */

const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFileSync } = require('../shared/fs-safe');
const { stageDesktopPluginRuntime, stageDesktopPluginRuntimeAsync } = require('./desktop-plugin-runtime');
const { missingDeclaredEntries, missingRuntimeFiles } = require('./plugin-runtime-files');

const DSH_CLOUD_PACKAGE = 'dsh-cloud';
const DSH_CLOUD_INSERT_ID = 'dsh-cloud';
const DSH_CLOUD_OVERLAY_FILENAME = 'desktop-dsh-cloud.patch.yml';
const DSH_CLOUD_BEGIN = '# BEGIN WHISLE DSH_CLOUD';
const DSH_CLOUD_END = '# END WHISLE DSH_CLOUD';
const DSH_CLOUD_ENTRIES = ['package.json', 'cordis.patch.yml', 'lib'];
const DSH_CLOUD_LINKED_ENTRIES = ['client'];

/**
 * @typedef {object} EnsureDshCloudOptions
 * @property {string} [sourceDir]
 * @property {string} [profileDir]
 * @property {string} [harnessRoot]
 * @property {boolean} [enabled]
 * @property {boolean} [skipUserPlugins]
 * @property {string[]} [disabledPlugins]
 */

/**
 * @typedef {object} EnsureDshCloudResult
 * @property {boolean} ok
 * @property {boolean} [added]
 * @property {boolean} [disabled]
 * @property {string} [sourceDir]
 * @property {string} [runtimeDir]
 * @property {string} [overlayFile]
 * @property {string} [patchFile]
 * @property {boolean} [patchChanged]
 * @property {string} [error]
 */

/** @returns {string} */
function defaultSourceDir() {
  try {
    return path.join(require('./paths').projectRoot(), 'vendor', DSH_CLOUD_PACKAGE);
  } catch {
    /* Non-Electron Node contexts (unit tests / compose contract checks) resolve relative to repo root. */
    return path.resolve(__dirname, '..', '..', 'vendor', DSH_CLOUD_PACKAGE);
  }
}

/** @returns {string} */
function defaultHarnessRoot() {
  try {
    return require('./paths').harnessRoot();
  } catch {
    /* Non-Electron Node contexts resolve vendored Harness relative to repo root. */
    return path.resolve(__dirname, '..', '..', 'vendor', 'deepseek-harness');
  }
}

/**
 * Strip any legacy managed `dsh-cloud` block from user `cordis.patch.yml`.
 * @param {string} raw
 * @returns {{ changed: boolean, next: string }}
 */
function stripLegacyCloudBlock(raw) {
  const start = raw.indexOf(DSH_CLOUD_BEGIN);
  if (start === -1) return { changed: false, next: raw };
  const end = raw.indexOf(DSH_CLOUD_END, start);
  if (end === -1) return { changed: false, next: raw };
  let after = end + DSH_CLOUD_END.length;
  if (raw.slice(after, after + 2) === '\r\n') after += 2;
  else if (raw[after] === '\n') after += 1;
  const before = raw.slice(0, start);
  const rest = raw.slice(after);
  return { changed: true, next: before + rest };
}

/**
 * Remove legacy managed block from user `cordis.patch.yml` only if present.
 * @param {string} profileDir
 */
function migrateLegacyPatchBlock(profileDir) {
  const userPatch = path.join(profileDir, 'cordis.patch.yml');
  if (!fs.existsSync(userPatch)) return;
  const raw = fs.readFileSync(userPatch, 'utf8');
  const { changed, next } = stripLegacyCloudBlock(raw);
  if (changed) {
    atomicWriteFileSync(userPatch, next, { encoding: 'utf8' });
  }
}

/**
 * Validate `vendor/dsh-cloud` manifest, declared entries, runtime files, and client bundle.
 * @param {string} sourceDir
 * @returns {{ ok: true, manifest: Record<string, any> } | { ok: false, error: string }}
 */
function inspectDshCloudSource(sourceDir) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(sourceDir, 'package.json'), 'utf8'));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `missing-source:package.json (${detail})` };
  }
  const missing = [...missingDeclaredEntries(sourceDir, manifest), ...missingRuntimeFiles(sourceDir)];
  if (!fs.existsSync(path.join(sourceDir, 'cordis.patch.yml'))) missing.push('cordis.patch.yml');
  if (!fs.existsSync(path.join(sourceDir, 'client', 'client.js'))) missing.push('client/client.js');
  if (manifest.name !== DSH_CLOUD_PACKAGE) missing.push('package.json:name');
  if (missing.length) {
    return { ok: false, error: `missing-source:${missing.join(',')}` };
  }
  return { ok: true, manifest };
}

/**
 * @param {string} profileDir
 * @returns {string}
 */
function overlayPathOf(profileDir) {
  return path.join(profileDir, 'desktop-plugins', DSH_CLOUD_PACKAGE, DSH_CLOUD_OVERLAY_FILENAME);
}

/**
 * Drop the desktop overlay when `dsh-cloud` is disabled.
 * @param {string} profileDir
 * @returns {boolean}
 */
function dropOverlayIfPresent(profileDir) {
  const patchFile = overlayPathOf(profileDir);
  if (!fs.existsSync(patchFile)) return false;
  fs.rmSync(patchFile, { force: true });
  return true;
}

/**
 * Write the desktop `--patch` overlay atomically only when absent or changed.
 * @param {string} profileDir
 * @returns {{ overlayFile: string, added: boolean, patchChanged: boolean }}
 */
function writeCloudOverlay(profileDir) {
  const overlayFile = overlayPathOf(profileDir);
  const contents = [
    '# Desktop-owned Wisle Cloud plugin, mounted via --patch.',
    '# User cordis.patch.yml never stores this entry.',
    '- insert:',
    `    - id: ${DSH_CLOUD_INSERT_ID}`,
    `      name: ${JSON.stringify(DSH_CLOUD_PACKAGE)}`,
    '',
  ].join('\n');
  const existed = fs.existsSync(overlayFile);
  const patchChanged = !existed || fs.readFileSync(overlayFile, 'utf8') !== contents;
  if (patchChanged) {
    fs.mkdirSync(path.dirname(overlayFile), { recursive: true });
    atomicWriteFileSync(overlayFile, contents, { encoding: 'utf8' });
  }
  return { overlayFile, added: !existed, patchChanged };
}

/**
 * Strip `dsh-cloud` from a disabled-bundle list so built-in desktop cloud stays recoverable.
 * @param {unknown} list
 * @returns {string[]}
 */
function withoutDshCloudAliases(list) {
  return Array.isArray(list) ? list.filter((id) => id !== DSH_CLOUD_PACKAGE) : [];
}

/**
 * Resolve staging prerequisites and handle disabled state / validation before staging.
 * @param {EnsureDshCloudOptions} options
 * @returns {{ done: true, result: EnsureDshCloudResult } | { done: false, sourceDir: string, profileDir: string, resolvedHarness: string, harnessReady: boolean, manifest: Record<string, any> }}
 */
function prepareDshCloudInputs(options = {}) {
  const sourceDir = options.sourceDir || defaultSourceDir();
  const profileDir = options.profileDir || require('./plugins').webProfileDir();
  const harnessRoot = options.harnessRoot || defaultHarnessRoot();
  migrateLegacyPatchBlock(profileDir);

  const disabledByList = Array.isArray(options.disabledPlugins)
    && options.disabledPlugins.includes(DSH_CLOUD_PACKAGE);
  if (options.enabled === false || disabledByList) {
    const patchFile = overlayPathOf(profileDir);
    const patchChanged = dropOverlayIfPresent(profileDir);
    return {
      done: true,
      result: /** @type {EnsureDshCloudResult} */ ({
        ok: true,
        added: false,
        disabled: true,
        sourceDir,
        patchFile,
        patchChanged,
      }),
    };
  }

  const check = inspectDshCloudSource(sourceDir);
  if (!check.ok) {
    return {
      done: true,
      result: /** @type {EnsureDshCloudResult} */ ({ ok: false, sourceDir, error: check.error }),
    };
  }

  const resolvedHarness = fs.existsSync(harnessRoot) ? harnessRoot : defaultHarnessRoot();
  const harnessReady = fs.existsSync(path.join(resolvedHarness, 'node_modules'));
  return {
    done: false,
    sourceDir,
    profileDir,
    resolvedHarness,
    harnessReady,
    manifest: check.manifest,
  };
}

/**
 * Synchronously stage `vendor/dsh-cloud` and write its desktop `--patch` overlay.
 * @param {EnsureDshCloudOptions} [options]
 * @returns {EnsureDshCloudResult}
 */
function ensureDesktopDshCloud(options = {}) {
  const prep = prepareDshCloudInputs(options);
  if (prep.done) return prep.result;
  const { runtimeDir } = stageDesktopPluginRuntime({
    packageName: DSH_CLOUD_PACKAGE,
    sourceDir: /** @type {string} */ (prep.sourceDir),
    profileDir: /** @type {string} */ (prep.profileDir),
    harnessRoot: /** @type {string} */ (prep.resolvedHarness),
    manifest: /** @type {Record<string, any>} */ (prep.manifest),
    entries: DSH_CLOUD_ENTRIES,
    linkedEntries: DSH_CLOUD_LINKED_ENTRIES,
    label: 'Cloud',
    linkPeers: Boolean(prep.harnessReady),
  });
  const { overlayFile, added, patchChanged } = writeCloudOverlay(/** @type {string} */ (prep.profileDir));
  return {
    ok: true,
    added,
    sourceDir: prep.sourceDir,
    runtimeDir,
    overlayFile,
    patchFile: overlayFile,
    patchChanged,
  };
}

/**
 * Asynchronously stage `vendor/dsh-cloud` and write its desktop `--patch` overlay.
 * @param {EnsureDshCloudOptions} [options]
 * @returns {Promise<EnsureDshCloudResult>}
 */
async function ensureDesktopDshCloudAsync(options = {}) {
  const prep = prepareDshCloudInputs(options);
  if (prep.done) return prep.result;
  const { runtimeDir } = await stageDesktopPluginRuntimeAsync({
    packageName: DSH_CLOUD_PACKAGE,
    sourceDir: /** @type {string} */ (prep.sourceDir),
    profileDir: /** @type {string} */ (prep.profileDir),
    harnessRoot: /** @type {string} */ (prep.resolvedHarness),
    manifest: /** @type {Record<string, any>} */ (prep.manifest),
    entries: DSH_CLOUD_ENTRIES,
    linkedEntries: DSH_CLOUD_LINKED_ENTRIES,
    label: 'Cloud',
    linkPeers: Boolean(prep.harnessReady),
  });
  const { overlayFile, added, patchChanged } = writeCloudOverlay(/** @type {string} */ (prep.profileDir));
  return {
    ok: true,
    added,
    sourceDir: prep.sourceDir,
    runtimeDir,
    overlayFile,
    patchFile: overlayFile,
    patchChanged,
  };
}

/**
 * Resolve optional `ensureDshCloudPlugin` hook outside `HarnessController` constructor
 * so constructor cyclomatic complexity stays unchanged.
 * @param {{ ensureDshCloudPlugin?: (opts?: EnsureDshCloudOptions) => Promise<EnsureDshCloudResult> }} [options]
 * @returns {(opts?: EnsureDshCloudOptions) => Promise<EnsureDshCloudResult>}
 */
function resolveDshCloudEnsure(options) {
  return options?.ensureDshCloudPlugin || (async () => ({ ok: true, added: false }));
}

/**
 * Prepare desktop built-in `dsh-cloud` during `HarnessController.performStartOnce`
 * on both full and `--skip-user-plugins` starts, appending its `--patch` overlay.
 * @param {any} controller
 * @param {{ disabledPlugins?: string[] }} startConfig
 * @param {boolean} skipUserPlugins
 * @param {() => void} checkCurrent
 * @param {string[]} patchFiles
 */
async function prepareDshCloudForStart(controller, startConfig, skipUserPlugins, checkCurrent, patchFiles) {
  const cloud = await controller.prepareOptionalBuiltin(
    '云端工作台（dsh-cloud）',
    () => controller.ensureDshCloudPlugin({
      skipUserPlugins,
      disabledPlugins: startConfig.disabledPlugins,
    }),
    checkCurrent,
  );
  if (cloud?.overlayFile) {
    patchFiles.push(cloud.overlayFile);
  }
  return cloud;
}

module.exports = {
  DSH_CLOUD_PACKAGE,
  DSH_CLOUD_INSERT_ID,
  DSH_CLOUD_OVERLAY_FILENAME,
  DSH_CLOUD_BEGIN,
  DSH_CLOUD_END,
  ensureDesktopDshCloud,
  ensureDesktopDshCloudAsync,
  prepareDshCloudForStart,
  resolveDshCloudEnsure,
  withoutDshCloudAliases,
};
