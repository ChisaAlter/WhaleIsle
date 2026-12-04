const { app, dialog } = require('electron');
const { getLauncherWindow, getMainWindow, dismissMainWindow, sendToLauncher } = require('../main/window');
const update = require('../main/update');
const dataImport = require('../main/data-import');
const marketInstall = require('../main/marketplace-install');
const { listInstalledPlugins: listProfilePlugins, OFFICIAL_TEMPLATE_BUNDLES } = require('../main/plugins');
const { kernelIsRunning, disablePlugins, enablePlugin } = require('../main/profile-ops');
const { getTaskProtection } = require('../main/task-protection');
const { inspectPlugins, isPresetPlugin } = require('../main/plugin-forensics');
const { isPluginTreeFailure } = require('../main/plugin-tree-failure');
const { readLastDesktopStart, stickySkipActive, peekParkedUpdateCheck } = require('../main/launcher-gate');
const { loadConfig, saveConfig, normalizeLauncherConfigPatch } = require('../main/config');
const releaseSource = require('./release-source');
const runtimeInstall = require('./runtime-install');
const deltaInstall = require('./delta/install');
const forensicsLog = require('./forensics-log');
const { isLauncherPackage, runtimeTarget, desktopStateDir, desktopUserDataDir } = require('./product');
const importGuard = require('../main/import-guard');
const { startupRecoveryGuidance } = require('../shared/launcher-recovery');
const { createPluginConfigIO, createLauncherPluginService } = require('./launcher-plugin-service');

const STOP_INTERRUPTIBLE_MAINTENANCE_KINDS = new Set([
  'start',
  'retry',
  'restart',
  'boot-restart',
  'plugin-recovery',
  'auto-recovery',
  'reload-start',
]);

function configLocale(config = loadConfig()) {
  return config.locale === 'en' ? 'en' : 'zh';
}

/**
 * The launcher's application service: every launcher-surface operation the
 * renderer can reach (status, desktop start/stop, releases, updates, import,
 * plugin forensics) lives here so ipc.js stays a thin authorization+transport
 * layer. `deps` carries the runtime handles only the composition root has —
 * the harness controller, its start/stop entry points, and the shared
 * configPayload builder (also used by the harness get-config surface).
 */
function createLauncherService(deps) {
  const {
    dsh,
    harness,
    startHarness,
    startDesktop,
    stopDesktopCleanup,
    configPayload,
    statusContributors = [],
    taskProtection,
  } = deps;
  const protection = taskProtection || getTaskProtection();
  const pluginConfigIO = createPluginConfigIO({
    app,
    loadConfig,
    saveConfig,
    isLauncherPackage,
    desktopUserDataDir,
  });

  async function stopKernelIfRunning() {
    if (!dsh || typeof dsh.stop !== 'function') {
      return false;
    }
    if (!kernelIsRunning(dsh)) {
      return false;
    }
    await dsh.stop();
    return true;
  }

  // Releases without SHA512SUMS.txt must never install silently: the user
  // explicitly accepts the unverified download or nothing is fetched. The
  // prompt renders inside the launcher window (app-confirm card) whenever the
  // confirm bridge is wired; the native box is only the dead-window fallback.
  async function confirmUnverifiedInstall(info) {
    const en = configLocale() === 'en';
    const title = en ? 'Unverified installer' : '安装包无法校验';
    const message = en
      ? `Release ${info?.tag || info?.latest || ''} has no SHA512SUMS.txt manifest, so the installer cannot be verified. Install anyway?`
      : `版本 ${info?.tag || info?.latest || ''} 未提供 SHA512SUMS.txt 校验清单，无法验证安装包完整性。仍要下载并安装吗？`;
    if (typeof deps.askLauncherConfirm === 'function') {
      const bridged = await deps.askLauncherConfirm({
        title,
        body: message,
        confirmText: en ? 'Install anyway' : '仍要安装',
        cancelText: en ? 'Cancel' : '取消',
        danger: true,
      });
      if (bridged !== null && bridged !== undefined) {
        return bridged;
      }
    }
    const win = getLauncherWindow() || getMainWindow() || undefined;
    const result = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: en ? ['Install anyway', 'Cancel'] : ['仍要安装', '取消'],
      defaultId: 1,
      cancelId: 1,
      title,
      message,
      noLink: true,
    });
    return result.response === 0;
  }

  let importAbort = null;
  // What kind of operation holds the single-operation slot, so a cancel
  // request can never abort work it did not start (e.g. a slim retry must
  // not be cancellable through the import cancel path).
  let importAbortKind = '';
  // The opId the running import identified itself with; `cancelImport`
  // validates a caller-supplied opId against it so a stale handle can never
  // abort a newer operation.
  let currentImportOpId = '';
  // The maintenance-guard token held for the current operation, if this
  // service acquired one. start/install/retry/import all reserve the same
  // shared slot (importGuard) so no two mutating operations overlap in
  // either arrival order — not merely an import-vs-import check.
  let heldGuardOwner = null;

  /**
   * Reserve the shared maintenance slot for `kind`. Returns the token, or
   * null when another operation (of ANY kind, in either arrival order)
   * already owns it.
   */
  function acquireMaintenanceSlot(kind, meta = {}) {
    const token = importGuard.acquireMaintenance(kind, meta);
    if (token) {
      heldGuardOwner = token;
    }
    return token;
  }

  /** Release the slot only if this service still owns the token. */
  function releaseMaintenanceSlot(owner) {
    importGuard.releaseMaintenance(owner);
    if (heldGuardOwner === owner) {
      heldGuardOwner = null;
    }
  }

  /**
   * Run the cleanup helper and await it when it returns a promise.
   * @param {Record<string, any>} [options]
   */
  async function runDesktopCleanup(options) {
    if (typeof stopDesktopCleanup === 'function') {
      await stopDesktopCleanup(options);
    }
  }

  /**
   * Admission boundary for every operation that starts or mutates the
   * desktop runtime: a persistent `blocked` import journal must hold even a
   * user clicking Start — importing left destination trees unresolved and
   * booting over them risks writing through a half-replaced directory.
   */
  function blockedStartError() {
    if (typeof dataImport.readImportJournal !== 'function') {
      return null;
    }
    try {
      const journal = dataImport.readImportJournal(desktopStateDir(app));
      if (dataImport.journalIsBlocked(journal)) {
        return { ok: false, error: 'import-recovery-blocked', pendingTxns: journal.pendingTxns || [] };
      }
    } catch {
      // Unreadable journal state must not quietly allow a start either.
      return { ok: false, error: 'import-recovery-blocked' };
    }
    return null;
  }

  function importIsCancelledSignal(signal) {
    return Boolean(signal && signal.aborted === true);
  }

  // Autonomous plugin recovery must use the same persistent import verdict
  // as explicit Start. The controller itself owns the shared maintenance slot.
  harness?.setRecoveryAdmissionCheck?.(blockedStartError);

  async function runImportTask(options = {}, onProgress) {
    const guard = acquireMaintenanceSlot('import', { opId: options.opId });
    if (!guard) {
      return { ok: false, error: 'import-in-progress' };
    }
    const hasSelection = [
      'selectedRels', 'selectedSkillIds', 'selectedPluginNames',
      'selectedMcpIds', 'selectedSettingIds', 'selectedPresetIds',
    ].some((key) => Array.isArray(options[key]) && options[key].length > 0)
      || options.importAttachments === true;
    const controller = new AbortController();
    importAbort = controller;
    importAbortKind = 'import';
    currentImportOpId = typeof options.opId === 'string' && options.opId ? options.opId : '';
    try {
    if (!hasSelection) {
      // Empty selection is a no-write operation: claim the slot so concurrent
      // requests still serialize, but skip the protected stop boundary —
      // nothing is about to be copied.
      const sourceHome = typeof options.sourceHome === 'string' ? options.sourceHome : undefined;
      const extraSkillDirs = Array.isArray(options.extraSkillDirs)
        ? options.extraSkillDirs.filter((row) => typeof row === 'string')
        : [];
      const result = await dataImport.runImport({
        sourceHome, extraSkillDirs, userDataDir: desktopStateDir(app),
        opId: typeof options.opId === 'string' ? options.opId : undefined,
        signal: controller.signal, onProgress,
      });
      return {
        ...result,
        kernelStopped: false,
        hold: dataImport.probeImportHold({ sourceHome, extraSkillDirs }).hold,
      };
    }
    // Slim cannot establish cross-process quiescence: the desktop runtime is
    // a separate process this launcher cannot drain. Fail closed before any
    // destination or journal write; scanning stays available.
    if (isLauncherPackage()) {
      return { ok: false, error: 'slim-import-unsupported', capability: 'import' };
    }
    const pendingRecovery = typeof dataImport.readImportJournal === 'function'
      ? dataImport.readImportJournal(desktopStateDir(app))
      : null;
    if (pendingRecovery && dataImport.journalIsBlocked(pendingRecovery)) {
      return { ok: false, error: 'import-recovery-blocked', pendingTxns: pendingRecovery.pendingTxns || [] };
    }
    // A committed shutdown must not be re-entered for import — the process
    // is already on the way down; importing now would race the teardown.
    if (typeof protection.isCommitted === 'function' && protection.isCommitted()) {
      return { ok: false, error: 'shutdown-committed' };
    }
    if (importIsCancelledSignal(controller.signal)) {
      return { ok: false, cancelled: true, error: 'cancelled' };
    }
      // Run the whole stop-and-import sequence inside a nonterminal
      // coordinated commit so the task-protection coordinator holds the
      // exclusion boundary for the duration of the import.
      let kernelStopped = false;
      let result = null;
      const coordinated = await protection.coordinate('stop', {
        // Import is not the explicit-consent Stop button: it goes through the
        // normal protected decision (inspect active work, acquire, drain,
        // re-inspect, then prompt). The preConfirmed exemption stays with the
        // stop action only.
        commit: async () => {
          if (importIsCancelledSignal(controller.signal)) {
            throw new Error('import-cancelled-before-stop');
          }
          // Controller-level quiescence — not a bare kernel stop. This cancels
          // recovery timers, invalidates pending start/restart operations,
          // drains queued restarts, and runs desktop resource cleanup so no
          // managed work can fire while the import copies.
          await runDesktopCleanup();
          if (harness && typeof harness.stopDesktop === 'function') {
            kernelStopped = kernelIsRunning(dsh) || Boolean(harness.snapshot?.().state === 'ready');
            await harness.stopDesktop();
          } else {
            kernelStopped = await stopKernelIfRunning();
          }
          const sourceHome = typeof options.sourceHome === 'string' ? options.sourceHome : undefined;
          const extraSkillDirs = Array.isArray(options.extraSkillDirs)
            ? options.extraSkillDirs.filter((row) => typeof row === 'string')
            : [];
          const overwrite = options.overwrite === true;
          const userDataDir = desktopStateDir(app);
          result = await dataImport.runImport({
            sourceHome,
            extraSkillDirs,
            overwrite,
            userDataDir,
            selectedRels: Array.isArray(options.selectedRels) ? options.selectedRels : [],
            selectedSkillIds: Array.isArray(options.selectedSkillIds) ? options.selectedSkillIds : [],
            selectedPluginNames: Array.isArray(options.selectedPluginNames) ? options.selectedPluginNames : [],
            selectedMcpIds: Array.isArray(options.selectedMcpIds) ? options.selectedMcpIds : [],
            selectedSettingIds: Array.isArray(options.selectedSettingIds) ? options.selectedSettingIds : [],
            selectedPresetIds: Array.isArray(options.selectedPresetIds) ? options.selectedPresetIds : [],
            importAttachments: options.importAttachments === true,
            opId: typeof options.opId === 'string' ? options.opId : undefined,
            signal: controller.signal,
            onProgress,
            installPlugin: (spec) => (isLauncherPackage()
              ? { ok: false, error: 'desktop-only', name: spec }
              : marketInstall.installImportPlugin(spec, { token: loadConfig().githubToken })),
          });
        },
      });
      if (!coordinated.proceeded) {
        return { ok: false, error: coordinated.code || 'protection-busy' };
      }
      return {
        ...result,
        kernelStopped,
        hold: dataImport.probeImportHold({
          sourceHome: typeof options.sourceHome === 'string' ? options.sourceHome : undefined,
          extraSkillDirs: Array.isArray(options.extraSkillDirs) ? options.extraSkillDirs.filter((row) => typeof row === 'string') : [],
        }).hold,
      };
    } finally {
      releaseMaintenanceSlot(guard);
      if (importAbort === controller) {
        importAbort = null;
        importAbortKind = '';
        currentImportOpId = '';
      }
    }
  }

  // --- Managed-runtime (slim launcher) layer -------------------------------
  //
  // In the full package the launcher manages itself: installRelease/update
  // keep their self-update semantics (quit after launch). In the slim package
  // the same IPC ops retarget to the desktop product — the launcher survives
  // the installer and adopts the new registration instead of quitting. The
  // heavy lifting lives in runtime-install.js so the cold-start gate in
  // index.js can share it.

  function installedInfo(options) {
    return runtimeInstall.installedInfo(options);
  }

  function configuredRoute(config) {
    return runtimeInstall.configuredRoute(config ? { loadConfig: () => config } : {});
  }

  function desktopSnapshot() {
    if (isLauncherPackage()) {
      const running = runtimeInstall.probeDesktopRunning();
      return { state: running ? 'running-external' : 'idle', external: true };
    }
    return harness ? harness.snapshot() : dsh.snapshot();
  }

  function installRuntimeOp(options = {}, onProgress, expectedCheck) {
    // Installing a runtime writes the same destination trees an import
    // protects; the two operations must never overlap.
    const blocked = blockedStartError();
    if (blocked) {
      return Promise.resolve({ ok: false, status: 'error', error: blocked.error, message: '存在未恢复的导入事务，已阻止安装', pendingTxns: blocked.pendingTxns });
    }
    const guard = acquireMaintenanceSlot('install');
    if (!guard) {
      return Promise.resolve({ ok: false, error: 'operation-in-progress', status: 'error', message: '已有其他任务进行中' });
    }
    return Promise.resolve()
      .then(() => runtimeInstall.installRuntime(options, onProgress, {
        confirmUnverified: options.confirmUnverified || confirmUnverifiedInstall,
        expectedCheck,
      }))
      .finally(() => releaseMaintenanceSlot(guard));
  }

  async function installUpdateOp(onProgress, options = {}) {
    const downloadMode = options.downloadMode === undefined ? 'full' : options.downloadMode;
    if (downloadMode !== 'full' && downloadMode !== 'delta') {
      return { status: 'error', launched: false, message: '更新方式无效，请重新选择增量更新或完全下载。' };
    }
    if (isLauncherPackage()) {
      if (downloadMode === 'delta') {
        return { status: 'error', launched: false, message: '启动器管理的桌面安装暂不支持此增量方式，请选择完全下载。' };
      }
      return installRuntimeOp({
        tag: options.expectedCheck?.tag, route: options.expectedCheck?.route, downloadMode: 'full',
        confirmUnverified: options.confirmUnverified,
      }, onProgress, options.expectedCheck);
    }
    if (importGuard.isMaintenanceHeld()) {
      return { status: 'error', launched: false, ok: false, error: 'operation-in-progress', message: '已有其他任务进行中' };
    }
    const blocked = blockedStartError();
    if (blocked) {
      return { status: 'error', launched: false, ok: false, error: blocked.error, message: '存在未恢复的导入事务，已阻止更新', pendingTxns: blocked.pendingTxns };
    }
    const guard = acquireMaintenanceSlot('install');
    if (!guard) {
      return { status: 'error', launched: false, ok: false, error: 'operation-in-progress', message: '已有其他任务进行中' };
    }
    try {
      return await update.installUpdate(onProgress, {
        // These options come from a main-owned confirmation. The renderer IPC
        // invokes this method with progress only, never renderer-picked assets.
        expectedCheck: options.expectedCheck,
        downloadMode,
        confirmUnverified: options.confirmUnverified || confirmUnverifiedInstall,
        taskProtection: protection,
      });
    } catch (error) {
      return {
        status: 'error',
        current: update.currentVersion(),
        repoUrl: update.REPO_URL,
        releasesUrl: update.RELEASES_PAGE,
        htmlUrl: update.RELEASES_PAGE,
        latest: options.expectedCheck?.latest || options.expectedCheck?.version || '',
        assetName: options.expectedCheck?.assetName || '',
        assetUrl: options.expectedCheck?.assetUrl || '',
        launched: false,
        message: error.message || String(error),
      };
    } finally {
      releaseMaintenanceSlot(guard);
    }
  }

  async function installReleaseOp(tag, onProgress) {
    // Same admission rule as installRuntime: never run a release install
    // while the import slot is held or a blocked journal is unresolved.
    const blocked = blockedStartError();
    if (blocked) {
      return { status: 'error', launched: false, ok: false, error: blocked.error, message: '存在未恢复的导入事务，已阻止安装', pendingTxns: blocked.pendingTxns };
    }
    if (isLauncherPackage()) {
      // installRuntimeOp acquires + releases the shared slot itself.
      return installRuntimeOp({ tag }, onProgress);
    }
    const guard = acquireMaintenanceSlot('install');
    if (!guard) {
      return { status: 'error', launched: false, ok: false, error: 'operation-in-progress', message: '已有其他任务进行中' };
    }
    try {
      return await update.installRelease(tag, onProgress, {
        confirmUnverified: confirmUnverifiedInstall,
        taskProtection: protection,
      });
    } catch (error) {
      return { status: 'error', launched: false, message: error.message || String(error) };
    } finally {
      releaseMaintenanceSlot(guard);
    }
  }

  async function installDeltaOp(tag, onProgress) {
    const blocked = blockedStartError();
    if (blocked) {
      return { ...blocked, mode: 'delta' };
    }
    const guard = acquireMaintenanceSlot('install');
    if (!guard) {
      return { ok: false, mode: 'delta', error: 'operation-in-progress' };
    }
    try {
      return await deltaInstall.installDelta(tag, onProgress, {
        beforeApply: async () => {
          if (!runtimeInstall.probeDesktopRunning()) {
            return { ok: true };
          }
          // Download and checksum verification have completed. The desktop
          // peer now protects its tasks and grants shutdown before patching.
          const stopped = await runtimeInstall.stopExternalDesktop();
          if (stopped?.ok === false) {
            return stopped;
          }
          return runtimeInstall.probeDesktopRunning()
            ? { ok: false, error: 'runtime-busy' }
            : { ok: true };
        },
      });
    } finally {
      releaseMaintenanceSlot(guard);
    }
  }

  function startOp() {
    const blocked = blockedStartError();
    if (blocked) {
      return Promise.resolve(blocked);
    }
    const guard = acquireMaintenanceSlot('start');
    if (!guard) {
      return Promise.resolve({ ok: false, error: 'operation-in-progress' });
    }
    try {
    if (isLauncherPackage()) {
      return Promise.resolve()
        .then(() => runtimeInstall.startExternalDesktop())
        .finally(() => releaseMaintenanceSlot(guard));
    }
    const wasSticky = stickySkipActive(harness);
    if (!wasSticky && harness && typeof harness.clearPluginRecovery === 'function') {
      harness.clearPluginRecovery();
    }
    const start = typeof startDesktop === 'function' ? startDesktop : startHarness;
    // A full retry clears sticky only after the protected restart is admitted.
    if (wasSticky) {
      return Promise.resolve()
        .then(() => start({ forceRestart: true, fullPluginRetry: true, maintenanceToken: guard }))
        .finally(() => releaseMaintenanceSlot(guard));
    }
    return Promise.resolve()
      .then(() => start({ maintenanceToken: guard }))
      .finally(() => releaseMaintenanceSlot(guard));
    } catch (error) {
      // A synchronous throw before the guarded promise is built must release
      // the slot — otherwise a sticky-flag or clear failure holds it forever.
      releaseMaintenanceSlot(guard);
      throw error;
    }
  }

  function startSkippedOp() {
    const blocked = blockedStartError();
    if (blocked) {
      return Promise.resolve(blocked);
    }
    const guard = acquireMaintenanceSlot('start');
    if (!guard) {
      return Promise.resolve({ ok: false, error: 'operation-in-progress' });
    }
    try {
    if (isLauncherPackage()) {
      // Cross-process plugin skip is not plumbed yet; forward the flag for
      // future desktop-side honoring and start anyway.
      return Promise.resolve()
        .then(() => runtimeInstall.startExternalDesktop(['--skip-user-plugins']))
        .finally(() => releaseMaintenanceSlot(guard));
    }
    if (harness && typeof harness.writePluginSkip === 'function') {
      harness.writePluginSkip(new Error('launcher-skip-user-plugins'));
    }
    const start = typeof startDesktop === 'function' ? startDesktop : startHarness;
    // Must force restart: plain start() no-ops when already ready / joins an
    // in-flight boot that captured skipUserPlugins=false before this click.
    return Promise.resolve()
      .then(() => start({ forceRestart: true, maintenanceToken: guard }))
      .finally(() => releaseMaintenanceSlot(guard));
    } catch (error) {
      releaseMaintenanceSlot(guard);
      throw error;
    }
  }

  /** @returns {{ ok: true, release: () => void } | { ok: false, response: Record<string, any> }} */
  function acquireStopMaintenanceSlot() {
    const owner = importGuard.maintenanceOwner?.();
    if (owner) {
      return STOP_INTERRUPTIBLE_MAINTENANCE_KINDS.has(owner.kind)
        ? { ok: true, release: () => {} }
        : { ok: false, response: { ok: false, error: 'operation-in-progress', owner: owner.kind || '' } };
    }
    if (typeof importGuard.acquireMaintenance !== 'function') return { ok: true, release: () => {} };
    const guard = acquireMaintenanceSlot('stop');
    if (guard) return { ok: true, release: () => releaseMaintenanceSlot(guard) };
    const nextOwner = importGuard.maintenanceOwner?.();
    if (nextOwner && STOP_INTERRUPTIBLE_MAINTENANCE_KINDS.has(nextOwner.kind)) return { ok: true, release: () => {} };
    return { ok: false, response: { ok: false, error: 'operation-in-progress', owner: nextOwner?.kind || '' } };
  }

  function desktopSnapshotPayload() {
    if (typeof harness?.snapshot === 'function') return harness.snapshot();
    if (typeof dsh?.snapshot === 'function') return dsh.snapshot();
    return { state: 'idle' };
  }

  async function stopOp() {
    const slot = acquireStopMaintenanceSlot();
    if (!slot.ok) return slot.response;
    const releaseSlot = slot.release;
    try {
      if (isLauncherPackage()) {
        const res = await runtimeInstall.stopExternalDesktop();
        if (res && res.ok) sendToLauncher?.('shell:desktop-stopped', { state: 'idle' });
        return res;
      }
      const wasRunning = kernelIsRunning(dsh);
      const result = await protection.coordinate('stop', {
        preConfirmed: true,
        force: true,
        drainTimeoutMs: 3000,
        commit: async () => {
          await runDesktopCleanup({ desktopStop: true });
          if (harness && typeof harness.stopDesktop === 'function') await harness.stopDesktop();
          else await stopKernelIfRunning();
          dismissMainWindow();
        },
      });
      if (!result.proceeded) {
        return { ok: false, cancelled: result.code === 'cancelled', error: result.code || 'stopped' };
      }
      sendToLauncher?.('shell:desktop-stopped', desktopSnapshotPayload());
      return { ok: true, stopped: wasRunning ? kernelIsRunning(dsh) === false : false };
    } finally {
      releaseSlot();
    }
  }

  const pluginService = createLauncherPluginService({
    app,
    dsh,
    harness,
    startHarness,
    startDesktop,
    runtimeInstall,
    marketInstall,
    listProfilePlugins,
    OFFICIAL_TEMPLATE_BUNDLES,
    disablePlugins,
    enablePlugin,
    inspectPlugins,
    isPresetPlugin,
    isPluginTreeFailure,
    readLastDesktopStart,
    loadConfig,
    forensicsLog,
    isLauncherPackage,
    desktopStateDir,
    importGuard,
    startupRecoveryGuidance,
    pluginConfigIO,
    blockedStartError,
    acquireMaintenanceSlot,
    releaseMaintenanceSlot,
    stopKernelIfRunning,
    desktopSnapshot,
    setImportSlotKind: (/** @type {any} */ kind, /** @type {any} */ opId) => {
      importAbortKind = kind;
      currentImportOpId = opId;
    },
    clearImportSlotKind: (/** @type {any} */ expectedKind) => {
      if (importAbortKind === expectedKind) {
        importAbortKind = '';
        currentImportOpId = '';
      }
    },
  });

  return {
    async status() {
      const config = loadConfig();
      const lastStart = readLastDesktopStart(desktopStateDir(app));
      const forensics = pluginService.collectForensics({ config: isLauncherPackage() ? pluginConfigIO.load() : config, lastStart });
      // Peek only: status is also requested by the pre-created hidden launcher,
      // and the previous drain-on-status lost a late result before the user
      // ever saw the window. The main process drains it when the window is
      // really visible (`openLauncher` / window `show`), which is also where
      // the ask's generation and quit guards live.
      const status = {
        config: configPayload(config),
        desktop: desktopSnapshot(),
        lastStart,
        version: update.currentVersion(),
        pendingUpdateCheck: peekParkedUpdateCheck(),
        // Managed-runtime surface: which desktop install exists, which mirror
        // feeds it, and whether this process is the slim launcher package.
        installed: installedInfo(),
        downloadRoute: configuredRoute(config),
        routes: releaseSource.listRoutes(),
        launcherPackage: isLauncherPackage(),
        // Lane-owned status keys (frozen contract §5.1): each contributor
        // returns an object of extra keys merged under the shared payload.
        ...statusContributors.reduce((acc, contribute) => {
          try {
            return Object.assign(acc, contribute() || {});
          } catch {
            return acc;
          }
        }, {}),
      };
      const resolved = await forensics;
      return { ...status, recovery: resolved.recovery, forensicsSummary: resolved.summary, forensics: resolved };
    },

    saveLauncherConfig(patch) {
      // The launcher config write mutates the same destination the import
      // journal protects; a held maintenance slot means another operation
      // owns the trees, so refuse rather than race a write through it.
      if (importGuard.isMaintenanceHeld()) {
        return { ok: false, error: 'maintenance-in-progress', owner: importGuard.maintenanceOwner()?.kind };
      }
      const next = saveConfig(normalizeLauncherConfigPatch(patch || {}));
      return configPayload(next);
    },

    async checkUpdate() {
      if (isLauncherPackage()) {
        // The launcher's "check for updates" is about the managed runtime:
        // nothing installed → nothing to update (the install card is the
        // surface), so the snapshot clamps 'available' to 'none'.
        return runtimeInstall.checkDesktopUpdate();
      }
      return update.checkUpdate();
    },

    installUpdate: installUpdateOp,

    async listReleases() {
      if (isLauncherPackage()) {
        const route = configuredRoute() || 'github';
        const installed = installedInfo();
        const current = installed?.version || '';
        const result = await releaseSource.listFor(route, {
          installedVersion: current,
        });
        return { ...result, current, installed };
      }
      return update.listReleases();
    },

    installRelease: installReleaseOp,

    installDelta: installDeltaOp,

    installRuntime: installRuntimeOp,

    cancelRuntimeInstall: runtimeInstall.cancelRuntimeInstall,

    uninstallApp() {
      return update.launchUninstaller({ target: runtimeTarget() });
    },

    scanImport(payload) {
      if (typeof payload === 'string') {
        return dataImport.scanImportAsync({ sourceHome: payload });
      }
      const options = payload && typeof payload === 'object' ? payload : {};
      return dataImport.scanImportAsync({
        sourceHome: typeof options.sourceHome === 'string' ? options.sourceHome : undefined,
        extraSkillDirs: Array.isArray(options.extraSkillDirs) ? options.extraSkillDirs : [],
      });
    },

    async pickImportSource() {
      const win = getLauncherWindow();
      const result = await dialog.showOpenDialog(win || undefined, {
        title: configLocale() === 'en' ? 'Choose official home' : '选择官方数据目录',
        defaultPath: require('node:os').homedir(),
        properties: ['openDirectory'],
      });
      if (result.canceled || !result.filePaths[0]) {
        return null;
      }
      return result.filePaths[0];
    },

    async pickSkillDir() {
      const win = getLauncherWindow();
      const result = await dialog.showOpenDialog(win || undefined, {
        title: configLocale() === 'en' ? 'Choose a skill folder' : '选择技能目录',
        defaultPath: require('node:os').homedir(),
        properties: ['openDirectory'],
      });
      if (result.canceled || !result.filePaths[0]) {
        return null;
      }
      return result.filePaths[0];
    },

    runImport: runImportTask,

    cancelImport(options = {}) {
      if (!importAbort) {
        return { ok: false };
      }
      // Only the import that is actually running may be cancelled. A
      // retry-owned slot must not be abortable through this path, and a
      // caller that names a different opId is not this op's owner. A caller
      // that names NO opId at all is also refused when the running import
      // identified itself — an unscoped cancel may not kill a scoped op.
      if (importAbortKind !== 'import') {
        return { ok: false, error: 'not-an-import-operation' };
      }
      const requested = typeof options === 'string' ? options : options?.opId;
      if (currentImportOpId && requested !== currentImportOpId) {
        return { ok: false, error: 'not-current-operation' };
      }
      importAbort.abort();
      return { ok: true };
    },

    stopDesktop: stopOp,

    pluginForensics: pluginService.collectForensics,

    disablePlugins: pluginService.disablePlugins,

    disableSuspectsAndStart: pluginService.disableSuspectsAndStart,

    disablePlugin: pluginService.disablePlugin,

    enablePlugin: pluginService.enablePlugin,

    removePlugin: pluginService.removePlugin,

    startDesktop: startOp,

    startDesktopSkipped: startSkippedOp,

    retryFullPlugins: pluginService.retryFullPlugins,
  };
}

module.exports = { createLauncherService };
