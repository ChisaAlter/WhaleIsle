'use strict';

/**
 * Wire the desktop-owned `dsh-acp-agents` Host + Client plugin via a `--patch`
 * overlay and a profile `node_modules/dsh-acp-agents` directory link on every
 * start (full and skip), mirroring `platform-session-overlay.js`.
 */

const fs = require('fs');
const path = require('path');
const { ensureDirectoryLink } = require('./desktop-plugin-link');
const { missingDeclaredEntries, missingRuntimeFiles } = require('./plugin-runtime-files');
const { webProfileDir } = require('./plugins');
const { atomicWriteFileIfChangedSync } = require('../shared/fs-safe');

const DSH_ACP_AGENTS_PACKAGE = 'dsh-acp-agents';
const DSH_ACP_AGENTS_DIR = 'dsh-acp';
const DSH_ACP_AGENTS_INSERT_ID = 'dsh-acp-agents';
const DSH_ACP_AGENTS_ALIASES = [DSH_ACP_AGENTS_PACKAGE, DSH_ACP_AGENTS_INSERT_ID];
const DSH_ACP_AGENTS_OVERLAY_FILENAME = 'desktop-dsh-acp-agents.patch.yml';

function defaultSourceDir() {
  try {
    const { projectRoot } = require('./paths');
    return path.join(projectRoot(), DSH_ACP_AGENTS_DIR);
  } catch {
    return path.join(__dirname, '..', '..', DSH_ACP_AGENTS_DIR);
  }
}

/**
 * @param {string} sourceDir
 * @param {string} profileDir
 */
function linkIntoProfileModules(sourceDir, profileDir) {
  const linked = path.join(profileDir, 'node_modules', DSH_ACP_AGENTS_PACKAGE);
  ensureDirectoryLink(sourceDir, linked);
}

/** @param {{ sourceDir?: string, profileDir?: string, enabled?: boolean }} [options] */
function ensureDesktopAcpAgents(options = {}) {
  const sourceDir = options.sourceDir || defaultSourceDir();
  const profileDir = options.profileDir || webProfileDir();
  const destDir = path.join(profileDir, 'desktop-plugins', DSH_ACP_AGENTS_PACKAGE);
  const overlayFile = path.join(destDir, DSH_ACP_AGENTS_OVERLAY_FILENAME);

  if (options.enabled === false) {
    // Toggled off in 内置功能: drop the overlay so the next start keeps
    // WhaleIsle's native model selector; existing profile links and user ACP
    // agent configurations remain untouched.
    for (const folder of [path.join(profileDir, 'desktop-plugins'), destDir]) {
      try {
        if (fs.lstatSync(folder).isSymbolicLink()) {
          throw new Error(`ACP agents overlay directory was replaced: ${folder}`);
        }
      } catch (error) {
        if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
      }
    }
    try {
      fs.unlinkSync(overlayFile);
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
    }
    return { ok: true, added: false, disabled: true, sourceDir };
  }

  const pkgFile = path.join(sourceDir, 'package.json');
  if (!fs.existsSync(pkgFile)) {
    return { ok: false, added: false, sourceDir: null, error: 'missing-source:package.json' };
  }
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  } catch {
    // An unreadable manifest cannot declare entries; reported below.
  }
  const missingEntries = manifest ? missingDeclaredEntries(sourceDir, manifest) : ['package.json'];
  const missingDeps = missingRuntimeFiles(sourceDir);
  if (missingEntries.length || missingDeps.length) {
    return {
      ok: false,
      added: false,
      sourceDir,
      error: `missing-source:${[...missingEntries, ...missingDeps].join(',')}`,
    };
  }

  const existed = fs.existsSync(overlayFile);

  linkIntoProfileModules(sourceDir, profileDir);

  fs.mkdirSync(destDir, { recursive: true });
  const overlayContents = [
    '# Desktop-managed overlay passed to EVERY start (full and skip) via',
    '# --patch: mounts Settings -> Agent (agent-presets) and the T3 Code-style',
    '# Agent-first model selector (conversation.input.model).',
    '# Regenerated on every start; do not edit.',
    '- insert:',
    `    - id: ${DSH_ACP_AGENTS_INSERT_ID}`,
    `      name: ${JSON.stringify(DSH_ACP_AGENTS_PACKAGE)}`,
    '',
  ].join('\n');
  atomicWriteFileIfChangedSync(overlayFile, overlayContents, { encoding: 'utf8' });
  return {
    ok: true,
    added: !existed,
    sourceDir,
    overlayFile,
  };
}

/** @param {unknown} list */
function withoutAcpAgentsAliases(list) {
  const blocked = new Set(DSH_ACP_AGENTS_ALIASES);
  return (Array.isArray(list) ? list : []).filter((name) => !blocked.has(String(name || '').trim()));
}

/**
 * Prepare external ACP agents step using the start config snapshot.
 * @param {import('./harness-controller').HarnessController} controller
 * @param {{ acpAgentsEnabled?: boolean }} startConfig
 */
function prepareAcpAgentsStep(controller, startConfig) {
  if (typeof controller.ensureDesktopAcpAgents !== 'function') return null;
  return controller.ensureDesktopAcpAgents({ enabled: startConfig.acpAgentsEnabled === true });
}

/**
 * Record the external ACP agents outcome into patchFiles and Harness logs.
 * @param {import('./harness-controller').HarnessController} controller
 * @param {{ ok?: boolean, added?: boolean, disabled?: boolean, overlayFile?: string } | null | undefined} acpAgents
 * @param {string[]} patchFiles
 */
function recordAcpAgentsResult(controller, acpAgents, patchFiles) {
  if (acpAgents?.overlayFile) patchFiles.push(acpAgents.overlayFile);
  if (acpAgents?.ok && acpAgents.disabled) {
    controller.dsh.log('外部 ACP 智能体插件已按设置关闭', 'app');
  } else if (acpAgents?.ok) {
    controller.dsh.log(acpAgents.added ? '已接入外部 ACP 智能体插件' : '外部 ACP 智能体插件已就绪', 'app');
  }
}

module.exports = {
  DSH_ACP_AGENTS_PACKAGE,
  DSH_ACP_AGENTS_ALIASES,
  DSH_ACP_AGENTS_OVERLAY_FILENAME,
  withoutAcpAgentsAliases,
  ensureDesktopAcpAgents,
  prepareAcpAgentsStep,
  recordAcpAgentsResult,
};
