'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  resolveHarnessPeerDirectories,
  stageDesktopPluginRuntimeAsync,
} = require('./desktop-plugin-runtime');
const { missingDeclaredEntries, missingRuntimeFiles } = require('./plugin-runtime-files');
const { webProfileDir } = require('./plugins');
const { atomicWriteFileIfChanged } = require('../shared/fs-safe');

const DSH_PROJECT_PACKAGE = 'dsh-project';
const DSH_PROJECT_ALIASES = [DSH_PROJECT_PACKAGE];
const DSH_PROJECT_OVERLAY_FILENAME = 'desktop-project.patch.yml';
const DSH_PROJECT_ENTRIES = ['package.json', 'lib', 'icon.svg', 'cordis.patch.yml', 'README.md'];
const DSH_PROJECT_LINKED_ENTRIES = ['client', 'locale'];

/** Resolve peers from the same CLI/bundle instances that compose Harness. */
function projectPeerDirectories(harnessRoot, manifest) {
  return resolveHarnessPeerDirectories(harnessRoot, manifest, { label: 'Project' });
}

// Project is on by default and can be disabled from Settings › Interface. Hidden
// means not mounted: its data on disk is kept. WHALE_PROJECT=1 mounts it for
// development regardless of the setting.
function projectAvailable(env = process.env, config = {}) {
  return env.WHALE_PROJECT === '1' || config?.projectEnabled !== false;
}

function defaultHarnessRoot() {
  try { return require('./paths').harnessRoot(); }
  catch { return path.join(__dirname, '..', '..', 'vendor', 'deepseek-harness'); }
}

/** @param {string | undefined | null} root */
function canonicalHarnessRoot(root) {
  if (!root) return null;
  try { return fs.realpathSync.native(path.resolve(root)); }
  catch { return path.resolve(root); }
}

/** @param {unknown} error */
function projectErrorMessage(error) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && typeof (/** @type {any} */ (error)).message === 'string') {
    return /** @type {any} */ (error).message;
  }
  return String(error || 'Harness 启动失败');
}

/**
 * Mount Project without changing the user patch or the configured Team service.
 * Project enables the native Team on its own root; ordinary conversations retain their selection.
 * @param {{ sourceDir?: string, profileDir?: string, harnessRoot?: string, enabled?: boolean, skipUserPlugins?: boolean }} [options]
 */
async function ensureDesktopDshProject(options = {}) {
  const sourceDir = options.sourceDir || path.join(require('./paths').projectRoot(), 'vendor', DSH_PROJECT_PACKAGE);
  const profileDir = options.profileDir || webProfileDir();
  const overlayFile = path.join(profileDir, 'desktop-plugins', DSH_PROJECT_PACKAGE, DSH_PROJECT_OVERLAY_FILENAME);
  if (options.enabled === false || options.skipUserPlugins === true) {
    // Remove only our own overlay. The package link and Project data are retained.
    for (const folder of [path.join(profileDir, 'desktop-plugins'), path.dirname(overlayFile)]) {
      try { if (fs.lstatSync(folder).isSymbolicLink()) throw new Error(`Project overlay directory was replaced: ${folder}`); }
      catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error; }
    }
    try { fs.unlinkSync(overlayFile); } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error; }
    return { ok: true, disabled: true, sourceDir };
  }
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(sourceDir, 'package.json'), 'utf8')); }
  catch { return { ok: false, sourceDir, error: 'missing-source:package.json' }; }
  const missing = [...missingDeclaredEntries(sourceDir, manifest), ...missingRuntimeFiles(sourceDir)];
  if (missing.length) return { ok: false, sourceDir, error: `missing-source:${missing.join(',')}` };
  const explicitHarness = options.harnessRoot;
  const resolvedHarness = explicitHarness || defaultHarnessRoot();
  const harnessReady = Boolean(
    explicitHarness
    || (resolvedHarness
      && (fs.existsSync(path.join(resolvedHarness, 'apps', 'cli', 'package.json'))
        || fs.existsSync(path.join(resolvedHarness, 'package.json')))),
  );
  const { runtimeDir } = await stageDesktopPluginRuntimeAsync({
    packageName: DSH_PROJECT_PACKAGE,
    sourceDir,
    profileDir,
    harnessRoot: resolvedHarness,
    manifest,
    entries: DSH_PROJECT_ENTRIES,
    linkedEntries: DSH_PROJECT_LINKED_ENTRIES,
    label: 'Project',
    linkPeers: harnessReady,
  });
  const added = !fs.existsSync(overlayFile);
  await fs.promises.mkdir(path.dirname(overlayFile), { recursive: true });
  const contents = [
    '# Desktop-owned optional Project overlay.',
    '# The user cordis.patch.yml is never changed by this overlay.',
    '- insert:',
    '    - id: dsh-project',
    `      name: ${JSON.stringify(pathToFileURL(path.join(runtimeDir, 'lib', 'index.js')).href)}`,
    '',
  ].join('\n');
  await atomicWriteFileIfChanged(overlayFile, contents, { encoding: 'utf8' });
  return {
    ok: true,
    sourceDir,
    runtimeDir,
    overlayFile,
    added,
    peersHarnessRoot: harnessReady ? canonicalHarnessRoot(resolvedHarness) : null,
  };
}

/**
 * Begin async Project staging concurrently with sibling built-ins, then reuse
 * the staged result inside `prepareProjectPlugin` whenever `harnessRoot` matches.
 * @param {any} controller
 * @param {Record<string, any>} startConfig
 * @param {boolean} skipUserPlugins
 * @param {() => void} checkCurrent
 */
function startDshProjectForStart(controller, startConfig, skipUserPlugins, checkCurrent) {
  const enabled = controller.projectAvailable(process.env, startConfig)
    && !(startConfig.disabledPlugins || []).includes('dsh-project');
  let loggedReady = false;
  /** @param {{ harnessRoot?: string }} [opts] */
  const runEnsure = async ({ harnessRoot } = {}) => {
    try {
      const project = await controller.ensureDshProjectPlugin({
        skipUserPlugins,
        enabled,
        ...(harnessRoot ? { harnessRoot } : {}),
      });
      checkCurrent();
      if (project?.ok === false) controller.dsh.log(`Project 不可用：${project.error || 'missing runtime'}`, 'app');
      if (project?.ok && !project.disabled && !loggedReady) {
        loggedReady = true;
        controller.dsh.log('桌面 Project 已就绪', 'app');
      }
      return project?.ok !== false ? project : null;
    } catch (error) {
      checkCurrent();
      const code = /** @type {any} */ (error)?.code;
      if (code === 'DSH_CANCELLED' || code === 'HARNESS_OPERATION_CANCELLED') throw error;
      controller.dsh.log(`Project 不可用：${projectErrorMessage(error)}`, 'app');
      return null;
    }
  };
  const promise = runEnsure();
  return {
    promise,
    /** @param {any} preStaged */
    makePrepare: (preStaged) => async (/** @type {{ harnessRoot?: string }} */ { harnessRoot } = {}) => {
      if (!preStaged?.ok || preStaged.disabled) return null;
      if (!harnessRoot) return preStaged;
      if (preStaged.peersHarnessRoot && preStaged.peersHarnessRoot === canonicalHarnessRoot(harnessRoot)) {
        return preStaged;
      }
      return runEnsure({ harnessRoot });
    },
  };
}

module.exports = {
  DSH_PROJECT_ALIASES,
  ensureDesktopDshProject,
  projectAvailable,
  projectPeerDirectories,
  startDshProjectForStart,
};
