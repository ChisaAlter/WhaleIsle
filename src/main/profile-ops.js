'use strict';

/**
 * Shared profile/config mutation core for the two surfaces that flip plugins
 * or renderer-writable settings: the launcher/harness IPC handlers in
 * ipc.js and the loopback desktop-control channel (desktop-install-control)
 * that in-Harness plugins such as dsh-whale call. The module-level align
 * chain below serializes disable/enable writes with their Harness restart
 * across BOTH surfaces, so a second caller cannot join a restart that
 * started before its write landed.
 */

const { loadConfig, saveConfig, normalizeRendererConfigPatch } = require('./config');
const {
  applyDisabledBundles,
  setBundleEnabled,
  OFFICIAL_TEMPLATE_BUNDLES,
} = require('./plugins');
const { DSH_IM_ALIASES } = require('./dsh-im-desktop');
const { DSH_PROJECT_ALIASES } = require('./dsh-project-desktop');
const { DSH_MARKET_ALIASES } = require('./dsh-market-desktop');
const { DSH_WHALE_ALIASES } = require('./dsh-whale-desktop');
const { DSH_REMOTE_ALIASES } = require('./dsh-remote-desktop');
const { DSH_ACP_AGENTS_ALIASES } = require('./dsh-acp-agents-desktop');
const { USAGE_PANEL_ALIASES } = require('./usage-panel-preset');
const { isPresetPlugin } = require('./plugin-forensics');
const importGuard = require('./import-guard');

/**
 * Every profile/config mutation that writes the destination trees shares the
 * one maintenance slot with import/start/install. When another operation
 * holds it (an import mid-copy, a runtime install, a start), refuse rather
 * than race a write through a half-replaced directory. The caller surfaces
 * `maintenance-in-progress` as a normal operation error.
 */

/**
 * Persistent recovery admission: a blocked import journal must refuse the
 * write BEFORE any configuration is mutated — rejecting a later restart
 * after the config already landed is not equivalent to refusing the
 * mutation. The desktop (which owns the userData path) injects the probe via
 * {@link configureProfileOps}; without a probe this check is inert.
 */
let journalBlockedProbe = null;

function configureProfileOps({ journalBlocked } = {}) {
  if (typeof journalBlocked === 'function') {
    journalBlockedProbe = journalBlocked;
  }
}

/** Reason the last {@link acquireMaintenance} returned null. */
let lastAcquireRefusal = null;

/** 'import-recovery-blocked' | 'maintenance-in-progress' | null */
function acquireRefusalReason() {
  return lastAcquireRefusal;
}

/**
 * Acquire the maintenance slot for a profile mutation, returning the owner
 * token (or null when held). The caller releases via `release(token)` on the
 * synchronous path, or hands the token to `holdThrough` so ownership survives
 * until the deferred align work settles.
 */
function acquireMaintenance(kind) {
  lastAcquireRefusal = null;
  if (journalBlockedProbe && journalBlockedProbe()) {
    // Unknown or blocked recovery state fails closed: refuse the mutation
    // BEFORE it is written — rejecting a later restart after config already
    // landed is not equivalent to refusing the mutation. Surfaced as a
    // null-token refusal; `acquireRefusalReason()` distinguishes it from
    // ordinary slot occupancy for the caller's error payload.
    lastAcquireRefusal = 'import-recovery-blocked';
    return null;
  }
  const token = importGuard.acquireMaintenance(kind, { surface: 'profile-ops' });
  if (!token) lastAcquireRefusal = 'maintenance-in-progress';
  return token;
}
function releaseMaintenance(token) {
  importGuard.releaseMaintenance(token);
}
/** Release `token` once `promise` settles; returns the same promise. */
function holdThrough(token, promise) {
  return Promise.resolve(promise).finally(() => releaseMaintenance(token));
}

const HARNESS_DOWN_AFTER_DISABLE = '插件禁用名单已写入，但 Harness 没有重新起来。请从现有入口重启。';
const HARNESS_DOWN_AFTER_ENABLE = '插件启用已写入，但 Harness 没有重新起来。请从现有入口重启。';

function uniqueNames(names) {
  return [...new Set((Array.isArray(names) ? names : [])
    .map((name) => String(name || '').trim())
    .filter(Boolean))];
}

function pluginDisableGuardError(name) {
  if (OFFICIAL_TEMPLATE_BUNDLES.has(name)) {
    return 'official-template';
  }
  if (DSH_IM_ALIASES.includes(name)
    || DSH_MARKET_ALIASES.includes(name)
    || DSH_WHALE_ALIASES.includes(name)
    || DSH_REMOTE_ALIASES.includes(name)
    || DSH_ACP_AGENTS_ALIASES.includes(name)
    || USAGE_PANEL_ALIASES.includes(name)) {
    return 'desktop-builtin';
  }
  return null;
}

/** Removal guards mirror the launcher's remove-plugin channel. */
function pluginRemoveGuardError(name) {
  if (isPresetPlugin(name) || OFFICIAL_TEMPLATE_BUNDLES.has(name)) {
    return 'preset';
  }
  return null;
}

function dshKernelState(dsh) {
  if (!dsh) {
    return '';
  }
  if (typeof dsh.state === 'string' && dsh.state) {
    return dsh.state;
  }
  if (typeof dsh.snapshot === 'function') {
    return dsh.snapshot().state || '';
  }
  return '';
}

function kernelNeedsAlign(dsh) {
  const state = dshKernelState(dsh);
  return state === 'ready' || state === 'starting' || state === 'error';
}

function kernelIsRunning(dsh) {
  const state = dshKernelState(dsh);
  return state !== 'idle' && state !== '';
}

let profileAlignChain = Promise.resolve();

function enqueueProfileAlign(work) {
  const run = profileAlignChain.then(work, work);
  profileAlignChain = run.catch(() => { /* The original alignment is returned; a failed operation must not poison the serial queue. */ });
  return run;
}

/**
 * Realign Harness after a profile mutation. `ownerToken` is the maintenance
 * token this operation acquired — it is forwarded to the restart boundary so
 * the nested restart is recognized as THIS operation delegating to itself
 * (owner-aware delegation), not refused as a foreign caller. A resolved
 * refusal ({proceeded:false}) is reported truthfully, not read as success.
 */
async function alignHarnessAfterProfileChange(startHarness, downError, ownerToken) {
  if (typeof startHarness !== 'function') {
    return { harnessRestarted: false, error: downError };
  }
  try {
    // The switch or plugin action the user clicked is the consent; the
    // restart still locks and drains Host work but does not ask again.
    const outcome = await startHarness(ownerToken, { preConfirmed: true });
    // The restart may resolve a refusal rather than reject — e.g. the task
    // protection funnel cancelled, or a foreign maintenance owner blocked it.
    // A resolved non-proceed is not a successful restart.
    if (outcome && (outcome.proceeded === false || outcome.ok === false)) {
      // `refused`: the restart stopped before tearing anything down (cancelled
      // confirmation, busy maintenance), so the running Harness is unchanged.
      return { harnessRestarted: false, refused: outcome.proceeded === false, error: outcome.error || outcome.code || downError };
    }
    return { harnessRestarted: true };
  } catch {
    return { harnessRestarted: false, error: downError };
  }
}

/**
 * Disable user plugins: union into disabledPlugins, rewrite the profile
 * bundle list, then realign Harness when a kernel is live or a start is
 * explicitly requested. Mirrors the
 * launcher's shell:disable-plugins / shell:disable-plugin handlers.
 */
async function disablePlugins(names, { dsh, startHarness, configIO, startWhenIdle = false } = {}) {
  const token = acquireMaintenance('plugin-disable');
  if (!token) {
    return { ok: false, error: acquireRefusalReason() || 'maintenance-in-progress', owner: importGuard.maintenanceOwner()?.kind };
  }
  // Exception-safe ownership: any synchronous throw between acquisition and
  // the deferred-align handoff must release the slot, or a config/bundle
  // failure would leave the global owner held until the process restarts.
  // `transferred` flips once ownership moves into the align promise so the
  // catch does not release a token the align legitimately still holds.
  let transferred = false;
  try {
  const list = uniqueNames(names);
  if (!list.length) {
    releaseMaintenance(token);
    return { ok: false, error: 'missing-names' };
  }
  for (const raw of list) {
    const guardError = pluginDisableGuardError(raw);
    if (guardError) {
      releaseMaintenance(token);
      return { ok: false, error: guardError, name: raw };
    }
  }
  // configIO lets the slim launcher retarget disabledPlugins at the managed
  // runtime's config.json — the desktop is the process that honors the list.
  const io = configIO || { load: loadConfig, save: saveConfig };
  const config = io.load();
  const disabled = [...new Set([...(config.disabledPlugins || []), ...list])];
  applyDisabledBundles(disabled);
  io.save({ disabledPlugins: disabled });
  if (!startWhenIdle && !kernelNeedsAlign(dsh)) {
    releaseMaintenance(token);
    return { ok: true, harnessRestarted: false };
  }
  // The deferred align restart is part of this mutation — ownership must
  // outlive the synchronous return and release only once it settles.
  transferred = true;
  return holdThrough(token, enqueueProfileAlign(async () => {
    const align = await alignHarnessAfterProfileChange(startHarness, HARNESS_DOWN_AFTER_DISABLE, token);
    return { ok: true, ...align };
  }));
  } catch (error) {
    if (!transferred) {
      releaseMaintenance(token);
    }
    throw error;
  }
}

/**
 * Re-enable one plugin: drop it from disabledPlugins, put its bundle back
 * (when still a dependency), then realign. Mirrors shell:enable-plugin —
 * including the quirk that the disabled-list write commits even when the
 * bundle re-add reports a failure.
 */
async function enablePlugin(name, { dsh, startHarness, configIO } = {}) {
  const token = acquireMaintenance('plugin-enable');
  if (!token) {
    return { ok: false, error: acquireRefusalReason() || 'maintenance-in-progress', owner: importGuard.maintenanceOwner()?.kind };
  }
  let transferred = false;
  try {
  const raw = String(name || '').trim();
  if (!raw) {
    releaseMaintenance(token);
    return { ok: false, error: 'missing-name' };
  }
  const io = configIO || { load: loadConfig, save: saveConfig };
  const disabled = (io.load().disabledPlugins || []).filter((item) => item !== raw);
  const enabled = DSH_PROJECT_ALIASES.includes(raw)
    ? { ok: true, changed: false }
    : setBundleEnabled(raw, true);
  applyDisabledBundles(disabled);
  io.save({ disabledPlugins: disabled });
  if (enabled.ok === false) {
    releaseMaintenance(token);
    return { ...enabled, ok: false, harnessRestarted: false };
  }
  if (!kernelNeedsAlign(dsh)) {
    releaseMaintenance(token);
    return { ...enabled, ok: true, harnessRestarted: false };
  }
  transferred = true;
  return holdThrough(token, enqueueProfileAlign(async () => {
    const align = await alignHarnessAfterProfileChange(startHarness, HARNESS_DOWN_AFTER_ENABLE, token);
    return { ...enabled, ok: true, ...align };
  }));
  } catch (error) {
    if (!transferred) {
      releaseMaintenance(token);
    }
    throw error;
  }
}

/** Config fields that choose which built-in plugin overlays the next Harness start composes. */
const BUILT_IN_PLUGIN_TOGGLES = ['projectEnabled', 'whaleAssistantEnabled', 'remoteWorkspaceEnabled', 'dshImEnabled', 'acpAgentsEnabled'];
const LIVE_CONFIG_FIELDS = ['approvalPopupEnabled', 'backgroundDesktopEnabled', 'locale'];

/**
 * @param {((next: Record<string, any>, patch: Record<string, any>) => void) | undefined} onConfigChanged
 * @param {Record<string, any>} next
 * @param {Record<string, any>} safePatch
 */
function notifyLiveConfigChanged(onConfigChanged, next, safePatch) {
  if (typeof onConfigChanged !== 'function') return;
  if (LIVE_CONFIG_FIELDS.some((key) => Object.prototype.hasOwnProperty.call(safePatch, key))) {
    onConfigChanged(next, safePatch);
  }
}

/**
 * Apply a renderer-writable config patch with the same normalization and
 * side effects as shell:save-config: login item, theme apply, Harness
 * restart-policy refresh, and a profile-align restart when a built-in plugin
 * toggle changed. A refused restart (cancelled confirmation, busy
 * maintenance) writes the toggles back, so the config keeps matching what
 * the running Harness mounts.
 * Returns the saved config; with `waitForRestart`, a promise of the config
 * after that restart settles, marked `restartCancelled` when it was refused.
 * @param {Record<string, any>} patch
 * @param {{
 *   app?: any,
 *   applyAppTheme?: () => unknown,
 *   harness?: any,
 *   startHarness?: (...args: any[]) => Promise<any>,
 *   log?: (line: string) => void,
 *   waitForRestart?: boolean,
 *   configIO?: { load: () => Record<string, any>, save: (next: Record<string, any>) => Record<string, any> },
 *   onConfigChanged?: (next: Record<string, any>, patch: Record<string, any>) => void,
 * }} [options]
 */
function applyRendererConfigPatch(
  patch,
  {
    app,
    applyAppTheme,
    harness,
    startHarness,
    log,
    waitForRestart = false,
    configIO,
    onConfigChanged,
  } = {},
) {
  // A config write mutates the destination the import journal protects.
  // Acquire the slot for the synchronous write; when the patch also triggers
  // a deferred align restart, hold ownership until that work settles.
  const token = acquireMaintenance('config-patch');
  if (!token) {
    const reason = acquireRefusalReason() || 'maintenance-in-progress';
    throw Object.assign(new Error(reason), { code: reason, owner: importGuard.maintenanceOwner()?.kind });
  }
  let transferred = false;
  try {
  const io = configIO || { load: loadConfig, save: saveConfig };
  const safePatch = normalizeRendererConfigPatch(patch || {});
  const toggles = BUILT_IN_PLUGIN_TOGGLES.filter((key) => Object.prototype.hasOwnProperty.call(safePatch, key));
  const before = toggles.length ? io.load() : {};
  const previous = Object.fromEntries(toggles.map((key) => [key, before[key]]));
  const next = io.save(safePatch);
  if (app && typeof app.setLoginItemSettings === 'function') {
    app.setLoginItemSettings({ openAtLogin: Boolean(next.openAtLogin) });
  }
  if (Object.prototype.hasOwnProperty.call(safePatch, 'theme') && typeof applyAppTheme === 'function') {
    applyAppTheme();
  }
  notifyLiveConfigChanged(onConfigChanged, next, safePatch);
  if (harness && [
    'harnessAutoRestart',
    'harnessRestartMaxAttempts',
    'harnessRestartBaseDelayMs',
  ].some((key) => Object.prototype.hasOwnProperty.call(safePatch, key))) {
    harness.refreshPolicy();
  }
  if (harness && typeof startHarness === 'function' && toggles.length) {
    // Built-in feature toggles change
    // which overlays the next start composes, so Harness restarts. The revert
    // stays inside the maintenance slot the write acquired.
    const restart = () => holdThrough(token, enqueueProfileAlign(async () => {
      const result = await alignHarnessAfterProfileChange(startHarness, 'built-in plugin toggle restart failed', token);
      if (result.refused) return { ...result, config: io.save(previous) };
      return result;
    })).then((result) => {
      if (result.harnessRestarted !== true && typeof log === 'function') {
        log(`切换内置插件后重启 Harness 失败：${result.error || 'unknown'}`);
      }
      return result.config ? { ...result.config, restartCancelled: true } : next;
    });
    // Ownership transfers to the align; do not release it here.
    transferred = true;
    // The Settings window waits, keeping its switch busy through a
    // confirmation. Other callers (the desktop-control channel, whose own
    // request is in flight) get the saved config first and restart off-thread.
    if (waitForRestart) return restart();
    setImmediate(() => { void restart().catch((error) => { if (typeof log === 'function') log(`切换内置插件后重启失败；请从启动器重试启动：${error instanceof Error ? error.message : String(error)}`); }); });
    return next;
  }
  releaseMaintenance(token);
  return next;
  } catch (error) {
    if (!transferred) {
      releaseMaintenance(token);
    }
    throw error;
  }
}

module.exports = {
  HARNESS_DOWN_AFTER_DISABLE,
  HARNESS_DOWN_AFTER_ENABLE,
  pluginDisableGuardError,
  pluginRemoveGuardError,
  dshKernelState,
  kernelNeedsAlign,
  kernelIsRunning,
  enqueueProfileAlign,
  alignHarnessAfterProfileChange,
  disablePlugins,
  enablePlugin,
  applyRendererConfigPatch,
  configureProfileOps,
};
