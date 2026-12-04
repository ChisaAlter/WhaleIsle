const EventEmitter = require('events');
const { isPluginTreeFailure } = require('./plugin-tree-failure');
const { canonicalHarnessRoot } = require('./desktop-plugin-runtime');
const { stickySkipActive, kernelLogTail } = require('./launcher-gate');
const { prepareDshImForStart } = require('./dsh-im-desktop');
const { prepareDshCloudForStart, resolveDshCloudEnsure } = require('./dsh-cloud-desktop');
const { startDshProjectForStart } = require('./dsh-project-desktop');
const { prepareAcpAgentsStep, recordAcpAgentsResult } = require('./dsh-acp-agents-desktop');
const importGuard = require('./import-guard');
const { invalidateWorkspaceAuthorities } = require('./workspace-authority');

const DEFAULT_STABLE_MS = 60_000;
const MAX_RESTART_DELAY_MS = 30_000;
const STOP_DRAIN_MS = 2000;

function errorMessage(error) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && typeof error.message === 'string') return error.message;
  return String(error || 'Harness 启动失败');
}

function operationCancelled(message = 'Harness 启动已取消') {
  const error = new Error(message);
  error.code = 'HARNESS_OPERATION_CANCELLED';
  return error;
}

function isCancellation(error) {
  return error?.code === 'DSH_CANCELLED' || error?.code === 'HARNESS_OPERATION_CANCELLED';
}

function emptyPluginRecovery() {
  return { skipUserPlugins: false, reason: '', at: '', appVersion: '' };
}

/** @param {any} recovery */
function isPluginRecoveryEmpty(recovery) {
  return !recovery?.skipUserPlugins && !recovery?.reason && !recovery?.at
    && !recovery?.appVersion && (!recovery?.logTail || recovery.logTail.length === 0);
}

class HarnessController extends EventEmitter {
  constructor(options) {
    super();
    this.dsh = options.dsh;
    this.skippedBuiltins = [];
    this.remote = options.remote;
    this.loadConfig = options.loadConfig;
    this.createMainWindow = options.createMainWindow;
    this.getMainWindow = options.getMainWindow;
    this.showBoot = options.showBoot;
    this.showHarness = options.showHarness;
    this.sendToBoot = options.sendToBoot;
    this.saveConfig = options.saveConfig || (() => {});
    this.appVersion = String(options.appVersion || '0.0.0');
    this.healDanglingBundles = options.healDanglingBundles || (() => ({ ok: true, changed: false }));
    this.isBootLoaded = options.isBootLoaded || (() => false);
    this.getHarnessWebContents = options.getHarnessWebContents || (() => null);
    this.resolveLaunchTarget = options.resolveLaunchTarget;
    this.readConfigSnapshot = options.readConfigSnapshot || (() => ({ config: this.loadConfig(), revision: undefined }));
    this.currentConfigRevision = options.currentConfigRevision || (() => undefined);
    this.stripDroppedPlugins = options.stripDroppedPlugins;
    this.ensureDesktopInstallPlugin = options.ensureDesktopInstallPlugin || (() => {});
    this.ensureTaskControlPlugin = options.ensureTaskControlPlugin
      || (async () => ({ ok: true, added: false }));
    this.ensureDesktopPlatformSession = options.ensureDesktopPlatformSession
      || (async () => ({ ok: true, added: false }));
    this.ensureDesktopAcpAgents = options.ensureDesktopAcpAgents
      || (async () => ({ ok: true, added: false }));
    this.removeDshMarketPreset = options.removeDshMarketPreset
      || (async () => ({ ok: true, changed: false }));
    this.ensureUsagePanelPlugin = options.ensureUsagePanelPlugin
      || (async () => ({ ok: true, added: false }));
    this.ensureSessionSearchOverlay = options.ensureSessionSearchOverlay
      || (async () => ({ ok: true }));
    this.ensureDshImPlugin = options.ensureDshImPlugin
      || (async () => ({ ok: true, added: false }));
    this.ensureDshProjectPlugin = options.ensureDshProjectPlugin
      || (async () => ({ ok: true, added: false }));
    this.projectAvailable = options.projectAvailable || (() => true);
    this.ensureDshWhalePlugin = options.ensureDshWhalePlugin
      || (async () => ({ ok: true, added: false }));
    this.ensureDshRemotePlugin = options.ensureDshRemotePlugin
      || (async () => ({ ok: true, added: false }));
    this.ensureDshCloudPlugin = resolveDshCloudEnsure(options);
    this.ensureDshPadPlugin = options.ensureDshPadPlugin
      || (async () => ({ ok: true, added: false }));
    this.ensureDeepSeekToolsPlugin = options.ensureDeepSeekToolsPlugin
      || (async () => ({ ok: true, added: false }));
    this.ensureDesktopMarket = options.ensureDesktopMarket
      || (async () => ({ ok: true, added: false }));
    this.ensureDesktopOfficeRuntime = options.ensureDesktopOfficeRuntime
      || (async () => ({ ok: true, present: false }));
    this.removeLegacyDshbotPreset = options.removeLegacyDshbotPreset
      || (async () => ({ ok: true, changed: false }));
    this.applyDisabledBundles = options.applyDisabledBundles
      || (() => ({ ok: true, changed: false }));
    this.ensureWorkspace = options.ensureWorkspace;
    this.setTimer = options.setTimer || setTimeout;
    this.clearTimer = options.clearTimer || clearTimeout;
    this.now = options.now || Date.now;
    this.stableMs = Number(options.stableMs) >= 0
      ? Number(options.stableMs)
      : DEFAULT_STABLE_MS;

    this.operation = null;
    this.operationGeneration = 0;
    this.restartOperation = null;
    this.bootOperation = null;
    this.recoveryTimer = null;
    this.stableTimer = null;
    this.recoveryTask = null;
    this.pluginRecoveryTask = null;
    this.recoveryAdmissionCheck = () => null;
    this.recoveryGeneration = 0;
    this.shuttingDown = false;
    this.shutdownPromise = null;
    this.shutdownGeneration = 0;
    this.recovery = {
      status: 'inactive',
      attempt: 0,
      nextRetryAt: null,
      reason: '',
    };
    this.pluginRecovery = {
      ...emptyPluginRecovery(),
      ...((this.loadConfig() || {}).pluginRecovery || {}),
    };

    this.logBatch = [];
    this.logFlushTimer = null;
    this.setLogTimer = options.setLogTimer
      || ((fn, ms) => {
        const timer = setTimeout(fn, ms);
        timer.unref?.();
        return timer;
      });
    this.clearLogTimer = options.clearLogTimer || ((timer) => clearTimeout(timer));

    this.onDshState = (snapshot) => {
      this.sendState(snapshot);
      if (!this.shuttingDown && snapshot?.state === 'error' && snapshot?.failure?.phase === 'runtime') {
        this.operationGeneration += 1;
        const task = this.looksLikePluginTreeFailure()
          ? this.beginPluginTreeRecovery()
          : this.beginRuntimeRecovery();
        task.catch((error) => {
          if (isCancellation(error)) return;
          this.dsh.log(`恢复流程失败：${errorMessage(error)}`, 'error');
        });
      }
    };
    // Plugin boot writes hundreds of dsh lines in bursts; forward them to the
    // boot page as one send per flush window instead of one IPC per line. The
    // flush timer is not part of the recovery FSM clock: it uses its own seam
    // so quiescence is not gated on a pending log flush.
    this.onDshLog = (line) => {
      this.logBatch.push(line);
      if (this.logFlushTimer === null) {
        this.logFlushTimer = this.setLogTimer(() => this.flushLogBatch(), 60);
      }
    };
    this.dsh.on('state', this.onDshState);
    this.dsh.on('log', this.onDshLog);
  }

  policy() {
    const config = this.loadConfig() || {};
    return {
      enabled: config.harnessAutoRestart !== false,
      maxAttempts: Number(config.harnessRestartMaxAttempts) || 3,
      baseDelayMs: Number(config.harnessRestartBaseDelayMs) || 1000,
    };
  }

  snapshot(dshSnapshot = this.dsh.snapshot()) {
    const policy = this.policy();
    return {
      ...dshSnapshot,
      // The dsh snapshot only carries the 80-line tail for its own
      // consumers; the boot drawer owns the full capped ring buffer.
      logs: this.dsh.logs.slice(),
      pluginRecovery: { ...this.pluginRecovery },
      skippedBuiltins: this.skippedBuiltins.map((row) => ({ ...row })),
      recovery: {
        ...this.recovery,
        enabled: policy.enabled,
        maxAttempts: policy.maxAttempts,
      },
    };
  }

  sendState(dshSnapshot) {
    // Deliver pending log lines before the state push: the snapshot below
    // already contains them, so an unflushed batch would re-send the same
    // tail lines after the replay and duplicate them in the boot drawer.
    this.flushLogBatch();
    const snapshot = this.snapshot(dshSnapshot);
    this.sendToBoot('shell:state', snapshot);
    this.emit('state', snapshot);
    return snapshot;
  }

  setRecovery(patch) {
    this.recovery = { ...this.recovery, ...patch };
    return this.sendState();
  }

  clearRecoveryTimer() {
    if (this.recoveryTimer) {
      this.clearTimer(this.recoveryTimer);
      this.recoveryTimer = null;
    }
  }

  clearStableTimer() {
    if (this.stableTimer) {
      this.clearTimer(this.stableTimer);
      this.stableTimer = null;
    }
  }

  clearTimers() {
    this.clearRecoveryTimer();
    this.clearStableTimer();
    this.flushLogBatch();
  }

  flushLogBatch() {
    if (this.logFlushTimer !== null) {
      this.clearLogTimer(this.logFlushTimer);
      this.logFlushTimer = null;
    }
    if (this.logBatch.length) {
      const lines = this.logBatch;
      this.logBatch = [];
      this.sendToBoot('shell:log', lines);
    }
  }

  async ensureBootVisible(assertCurrent = () => {}) {
    if (!this.bootOperation) {
      // A stale recovery navigation must settle before a new restart reveals
      // Harness; otherwise it can cover the newly ready BrowserView afterward.
      const task = Promise.resolve().then(() => {
        assertCurrent();
        return this.showBoot();
      }).finally(() => {
        if (this.bootOperation === task) this.bootOperation = null;
      });
      this.bootOperation = task;
    }
    await this.bootOperation;
  }

  async beginRuntimeRecovery() {
    if (this.recoveryTask) {
      return this.recoveryTask;
    }
    const generation = ++this.recoveryGeneration;
    const task = (async () => {
      this.clearTimers();
      await Promise.allSettled([
        this.syncRemoteLogged(),
        this.ensureBootVisible(),
      ]);
      if (this.shuttingDown || generation !== this.recoveryGeneration) {
        return this.snapshot();
      }
      return this.scheduleRecovery();
    })().finally(() => {
      if (this.recoveryTask === task) {
        this.recoveryTask = null;
      }
    });
    this.recoveryTask = task;
    return task;
  }

  looksLikePluginTreeFailure(error = null) {
    const snapshot = this.dsh.snapshot();
    return [
      errorMessage(error),
      snapshot?.error,
      snapshot?.failure?.message,
      ...kernelLogTail(this.dsh),
    ].some((value) => isPluginTreeFailure(value));
  }

  writePluginSkip(error) {
    this.pluginRecovery = {
      skipUserPlugins: true,
      reason: errorMessage(error),
      at: new Date(this.now()).toISOString(),
      appVersion: this.appVersion,
      logTail: kernelLogTail(this.dsh).concat(errorMessage(error).split(/\r?\n/)).slice(-80),
    };
    this.saveConfig({ pluginRecovery: this.pluginRecovery });
    return this.sendState();
  }

  clearPluginRecovery() {
    const alreadyEmpty = isPluginRecoveryEmpty(this.pluginRecovery);
    this.pluginRecovery = emptyPluginRecovery();
    if (!alreadyEmpty) this.saveConfig({ pluginRecovery: this.pluginRecovery });
    return this.sendState();
  }

  shouldSkipUserPlugins() {
    if (!this.pluginRecovery.skipUserPlugins) return false;
    // Shared predicate with ipc.js — one truth for "sticky for this build".
    if (stickySkipActive(this)) return true;
    this.clearPluginRecovery();
    return false;
  }

  setRecoveryAdmissionCheck(check) {
    this.recoveryAdmissionCheck = check;
  }

  async beginPluginTreeRecovery() {
    if (this.pluginRecoveryTask) return this.pluginRecoveryTask;
    const generation = ++this.recoveryGeneration;
    let token = null;
    const assertCurrent = () => {
      if (this.shuttingDown || generation !== this.recoveryGeneration) throw operationCancelled();
      const refusal = this.recoveryAdmissionCheck();
      if (refusal) throw operationCancelled(refusal.error);
      if (token ? !importGuard.holdsMaintenance(token) : importGuard.isMaintenanceHeld()) {
        throw operationCancelled('maintenance-in-progress');
      }
    };
    const task = (async () => {
      const snapshot = this.dsh.snapshot();
      assertCurrent();
      this.clearTimers();
      await this.ensureBootVisible(assertCurrent);
      assertCurrent();
      // Navigation may be pending while import stops the desktop. Only take
      // ownership once it settles, before the first profile write, and retain
      // it through all asynchronous repair/start work (including failures).
      token = importGuard.acquireMaintenance('plugin-recovery');
      if (!token) throw operationCancelled('maintenance-in-progress');
      assertCurrent();
      this.writePluginSkip(snapshot.failure || snapshot.error);
      return await this.replaceOperation({ showBoot: false, assertCurrent });
    })().catch((error) => {
      if (isCancellation(error) && !this.shuttingDown) return this.snapshot();
      throw error;
    }).finally(() => {
      importGuard.releaseMaintenance(token);
      if (this.pluginRecoveryTask === task) this.pluginRecoveryTask = null;
    });
    this.pluginRecoveryTask = task;
    return task;
  }

  scheduleRecovery() {
    if (this.shuttingDown) {
      return this.snapshot();
    }
    this.clearRecoveryTimer();
    const policy = this.policy();
    const consumedAttempts = this.recovery.attempt || 0;
    if (!policy.enabled) {
      return this.setRecovery({
        status: 'cancelled',
        attempt: consumedAttempts,
        nextRetryAt: null,
        reason: 'disabled',
      });
    }
    if (consumedAttempts >= policy.maxAttempts) {
      return this.setRecovery({
        status: 'exhausted',
        attempt: consumedAttempts,
        nextRetryAt: null,
        reason: 'attempts-exhausted',
      });
    }

    const attempt = consumedAttempts + 1;
    const delay = Math.min(
      policy.baseDelayMs * (2 ** (attempt - 1)),
      MAX_RESTART_DELAY_MS,
    );
    const nextRetryAt = this.now() + delay;
    const snapshot = this.setRecovery({
      status: 'scheduled',
      attempt,
      nextRetryAt,
      reason: '',
    });
    this.recoveryTimer = this.setTimer(() => {
      this.recoveryTimer = null;
      this.runAutomaticRestart(attempt).catch((error) => {
        this.dsh.log(`自动恢复失败：${errorMessage(error)}`, 'error');
      });
    }, delay);
    return snapshot;
  }

  async runAutomaticRestart(attempt) {
    if (this.shuttingDown || this.recovery.status !== 'scheduled' || this.recovery.attempt !== attempt) return this.snapshot();
    const refusal = /** @type {{ error?: string } | null} */ (this.recoveryAdmissionCheck?.());
    const token = (refusal || importGuard.isMaintenanceHeld()) ? null : importGuard.acquireMaintenance('auto-recovery');
    if (!token) {
      this.setRecovery({ status: 'failed', attempt, nextRetryAt: null, reason: refusal?.error || 'maintenance-in-progress' });
      return this.snapshot();
    }
    const recoveryGeneration = this.recoveryGeneration;
    this.setRecovery({ status: 'restarting', nextRetryAt: null, reason: '' });
    try {
      await this.replaceOperation({ showBoot: false });
      if (this.shuttingDown || recoveryGeneration !== this.recoveryGeneration) return this.snapshot();
      this.startStableWindow(attempt);
      return this.snapshot();
    } catch (error) {
      if (this.shuttingDown || recoveryGeneration !== this.recoveryGeneration) throw error;
      await this.ensureBootVisible().catch(() => { /* The recovery state below reports the original failure even if the boot renderer is unavailable. */ });
      this.recovery = { ...this.recovery, status: 'failed', attempt, nextRetryAt: null };
      this.scheduleRecovery();
      throw error;
    } finally {
      importGuard.releaseMaintenance(token);
    }
  }

  startStableWindow(attempt) {
    this.clearStableTimer();
    this.setRecovery({ status: 'monitoring', attempt, nextRetryAt: null, reason: '' });
    this.stableTimer = this.setTimer(() => {
      this.stableTimer = null;
      if (this.shuttingDown || this.dsh.state !== 'ready') {
        return;
      }
      this.setRecovery({ status: 'inactive', attempt: 0, nextRetryAt: null, reason: '' });
    }, this.stableMs);
  }

  runOperation(work) {
    if (this.operation) {
      return this.operation;
    }
    const generation = ++this.operationGeneration;
    const task = Promise.resolve()
      .then(() => work(generation))
      .finally(() => {
        if (this.operation === task) {
          this.operation = null;
        }
      });
    this.operation = task;
    return task;
  }

  assertOperationCurrent(generation) {
    if (this.shuttingDown || generation !== this.operationGeneration) {
      throw operationCancelled();
    }
  }

  start() {
    return this.runOperation((generation) => this.performStart({ showBoot: true, generation }));
  }

  async replaceOperation({ showBoot, fullPluginRetry = false, assertCurrent = () => {} }) {
    assertCurrent();
    const previousOperation = this.operation;
    const generation = ++this.operationGeneration;
    const checkCurrent = () => {
      this.assertOperationCurrent(generation);
      assertCurrent();
    };
    checkCurrent();
    await this.ensureBootVisible(checkCurrent).catch(() => { /* A missing boot renderer must not prevent the old Harness from stopping. */ });
    checkCurrent();
    await this.dsh.stop();
    checkCurrent();
    await previousOperation?.catch(() => { /* The replaced operation already owns its failure; wait for its resource acquisition. */ });
    checkCurrent();
    if (fullPluginRetry) this.clearPluginRecovery();
    return this.runOperation((generation) => this.performStart({ showBoot, generation, assertCurrent }));
  }

  restart({ fullPluginRetry = false } = {}) {
    // Never join an in-flight restart: callers that mutate skip/disabled lists
    // before restart() must get a performStart that re-reads those flags.
    const previous = this.restartOperation;
    const shutdownGeneration = this.shutdownGeneration;
    const task = (async () => {
      if (previous) {
        await previous.catch(() => { /* The previous restart reports to its caller; a later restart must still run. */ });
      }
      if (this.shuttingDown || shutdownGeneration !== this.shutdownGeneration) {
        throw operationCancelled();
      }
      this.recoveryGeneration += 1;
      this.recoveryTask = null;
      this.pluginRecoveryTask = null;
      this.clearTimers();
      this.recovery = { status: 'inactive', attempt: 0, nextRetryAt: null, reason: '' };
      return this.replaceOperation({ showBoot: true, fullPluginRetry });
    })().finally(() => {
      if (this.restartOperation === task) {
        this.restartOperation = null;
      }
    });
    this.restartOperation = task;
    return task;
  }

  setStartupFailure(error) {
    const message = errorMessage(error);
    const current = this.dsh.snapshot();
    if (current.failure?.phase === 'runtime') {
      return;
    }
    if (current.state !== 'error' || current.failure?.phase !== 'startup') {
      this.dsh.setState('error', {
        error: message,
        failure: {
          phase: 'startup',
          message,
          code: null,
          signal: null,
          occurredAt: new Date(this.now()).toISOString(),
        },
      });
      this.dsh.log(message, 'error');
    }
  }

  /** @param {() => void} checkCurrent */
  async yieldPrep(checkCurrent) {
    if (this._prepYieldAt && Date.now() - this._prepYieldAt >= 8) {
      await new Promise((resolve) => (typeof setImmediate === 'function' ? setImmediate(resolve) : setTimeout(resolve, 0)));
      this._prepYieldAt = Date.now();
      checkCurrent();
    }
  }

  /**
   * Run synchronous/mixed prep steps sequentially with event-loop yields
   * between them so startup does not stack sync FS probes into one turn.
   * @param {Array<() => Promise<any>>} tasks
   * @param {() => void} checkCurrent
   */
  async runYieldedPrepBatch(tasks, checkCurrent) {
    const results = [];
    for (const task of tasks) {
      await this.yieldPrep(checkCurrent);
      results.push(await task());
    }
    return results;
  }

  /** Prepare one optional built-in; failures leave it off and record skippedBuiltins. */
  async prepareOptionalBuiltin(label, ensure, checkCurrent) {
    if (this._prepYieldAt && Date.now() - this._prepYieldAt >= 8) await this.yieldPrep(checkCurrent);
    checkCurrent();
    let result;
    try { result = await ensure(); } catch (error) {
      checkCurrent();
      if (isCancellation(error)) throw error;
      this.skipBuiltin(label, errorMessage(error));
      return null;
    }
    checkCurrent();
    if (result && result.ok === false) { this.skipBuiltin(label, result.error || 'unknown'); return null; }
    return result;
  }

  /**
   * Run a non-fatal preparation step that logs failures without blocking startup.
   * @param {string} failPrefix
   * @param {() => any} ensure
   * @param {() => void} checkCurrent
   */
  async prepareLoggedStep(failPrefix, ensure, checkCurrent) {
    if (this._prepYieldAt && Date.now() - this._prepYieldAt >= 8) await this.yieldPrep(checkCurrent);
    checkCurrent();
    let result;
    try { result = await ensure(); } catch (error) {
      checkCurrent();
      if (isCancellation(error)) throw error;
      this.dsh.log(`${failPrefix}：${errorMessage(error)}`, 'app');
      return null;
    }
    checkCurrent();
    if (result && result.ok === false) this.dsh.log(`${failPrefix}：${result.error || 'unknown'}`, 'app');
    return result;
  }

  skipBuiltin(label, reason) {
    this.skippedBuiltins.push({ label, error: String(reason) });
    this.dsh.log(`${label}不可用，本次启动已跳过：${reason}`, 'app');
  }

  async performStartOnce({ showBoot, generation, skipUserPlugins, assertCurrent = () => {} }) {
    const checkCurrent = () => {
      this.assertOperationCurrent(generation);
      assertCurrent();
    };
    checkCurrent();
    this.dsh.beginStartLog?.();
    this.skippedBuiltins = [];
    this.dsh.setState('starting', { error: '', failure: null });
    const win = this.createMainWindow();
    if (showBoot) {
      await this.ensureBootVisible(checkCurrent);
    }
    checkCurrent();
    // One config read for the whole start. Port, disabled list, and every
    // built-in toggle read the *same* snapshot, so a Settings save landing
    // mid-start cannot produce a start that mixes two config versions. If a
    // save does land while the port is being resolved, take a fresh snapshot
    // instead of spawning a child against half-applied settings.
    let snapshot = this.readConfigSnapshot();
    let startConfig = snapshot?.config || this.loadConfig();
    let target = await this.resolveLaunchTarget(snapshot);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      checkCurrent();
      const revision = snapshot?.revision;
      if (typeof revision !== 'number' || this.currentConfigRevision?.() === revision) break;
      snapshot = this.readConfigSnapshot();
      startConfig = snapshot?.config || this.loadConfig();
      target = await this.resolveLaunchTarget(snapshot);
    }
    checkCurrent();
    this._prepYieldAt = Date.now();
    try {
      this.stripDroppedPlugins();
    } catch (error) {
      checkCurrent();
      this.dsh.log(`插件清理失败：${errorMessage(error)}`, 'app');
    }
    let healed;
    try {
      healed = this.healDanglingBundles();
      if (healed?.removed?.length) {
        this.dsh.log(`已修复悬挂插件 bundle：${healed.removed.join(', ')}`, 'app');
      }
    } catch (error) {
      checkCurrent();
      this.dsh.log(`插件 bundle 修复失败：${errorMessage(error)}`, 'app');
    }
    if (healed?.requiresInstall?.length) {
      const commands = healed.requiresInstall.map(name => `dsh plugin --profile web add ${name}`).join('；');
      const message = `已保留所选 Codex/Claude 插件配置，但对应插件尚未安装。请补装后重试完整插件：${commands}`;
      this.dsh.log(message, 'app');
      if (!skipUserPlugins) {
        throw Object.assign(new Error(message), { code: 'DSH_OPTIONAL_PROVIDER_NOT_INSTALLED' });
      }
    }
    await this.yieldPrep(checkCurrent);
    const desktopInstall = this.ensureDesktopInstallPlugin();
    if (desktopInstall && desktopInstall.ok === false) throw new Error(`桌面安装插件写入失败：${desktopInstall.reason || 'unknown'}`);
    // Desktop-owned rows ride --patch overlays on every start; cordis.patch.yml stays user-owned.
    const patchFiles = [];
    try {
      await this.yieldPrep(checkCurrent);
      const taskControl = await this.ensureTaskControlPlugin(); checkCurrent();
      if (taskControl && taskControl.ok === false) throw new Error(`桌面内置任务保护失败：${taskControl.error || 'unknown'}`);
      if (taskControl?.overlayFile) patchFiles.push(taskControl.overlayFile);
      if (taskControl && taskControl.ok) this.dsh.log(taskControl.added ? '已接入桌面任务保护' : '桌面任务保护已就绪', 'app');
    } catch (error) {
      checkCurrent();
      if (isCancellation(error)) throw error;
      if (error instanceof Error && error.message.startsWith('桌面内置任务保护失败：')) {
        throw error;
      }
      throw new Error(`桌面内置任务保护失败：${errorMessage(error)}`);
    }
    // Independent overlays (no shared cordis.patch.yml mutation) yield between sync FS probes.
    const [platformSession, acpAgents, office] = await this.runYieldedPrepBatch([
      () => this.prepareLoggedStep('平台文档会话路由未接入', () => (typeof this.ensureDesktopPlatformSession === 'function' ? this.ensureDesktopPlatformSession() : null), checkCurrent),
      () => this.prepareLoggedStep('外部 ACP 智能体插件未接入', () => prepareAcpAgentsStep(this, startConfig), checkCurrent),
      () => this.prepareOptionalBuiltin('Office 运行时', () => this.ensureDesktopOfficeRuntime(), checkCurrent),
    ], checkCurrent);
    checkCurrent();
    if (platformSession?.overlayFile) patchFiles.push(platformSession.overlayFile);
    recordAcpAgentsResult(this, acpAgents, patchFiles);
    if (desktopInstall?.overlayFile) patchFiles.push(desktopInstall.overlayFile);
    if (office?.overlayFile) patchFiles.push(office.overlayFile);
    if (office && office.ok && office.disabled) {
      this.dsh.log('桌面内置 Office 已按环境变量关闭', 'app');
    } else if (office && office.ok && office.present) {
      this.dsh.log(office.added ? '已接入桌面内置 Office 运行时' : '桌面内置 Office 运行时已就绪', 'app');
    } else if (office && office.warning) {
      this.dsh.log(office.warning, 'app');
    }
    // Clear retired dshmarket preset residue without changing user installs.
    const dshmarket = await this.prepareLoggedStep('清理 dshmarket 预置残留失败', () => this.removeDshMarketPreset(), checkCurrent);
    if (dshmarket?.ok !== false && dshmarket?.changed) this.dsh.log('已清理 dshmarket 桌面预置残留', 'app');
    // Usage stats is desktop built-in Settings → 用量统计 — not a user
    // plugin. Its overlay rides --patch on every start (including
    // skipUserPlugins recovery); the disable list never applies; missing
    // vendor deps leave it off for this start (listed in 启动诊断).
    const usage = await this.prepareOptionalBuiltin('用量统计', () => this.ensureUsagePanelPlugin(), checkCurrent);
    if (usage?.overlayFile) patchFiles.push(usage.overlayFile);
    if (usage && usage.ok) this.dsh.log(usage.added ? '已接入桌面内置用量统计' : '桌面内置用量统计已就绪', 'app');
    if (!skipUserPlugins) {
      const search = await this.prepareLoggedStep('预置会话搜索失败', () => this.ensureSessionSearchOverlay(), checkCurrent);
      if (search?.ok !== false && search?.overlayFile) patchFiles.push(search.overlayFile);
    } else {
      this.dsh.log('跳过用户插件：不预置会话搜索', 'app');
    }
    await prepareDshImForStart(this, startConfig, skipUserPlugins, checkCurrent, patchFiles);
    await prepareDshCloudForStart(this, startConfig, skipUserPlugins, checkCurrent, patchFiles);
    await this.yieldPrep(checkCurrent);
    const projectStart = startDshProjectForStart(this, startConfig, skipUserPlugins, checkCurrent);
    projectStart.promise.catch(() => { /* Drained below; prevent unhandled rejection if an earlier step throws. */ });
    /** @type {Promise<any> | null} */
    let whalePromise = null;
    let batchResults;
    let whale;
    let preStagedProject;
    try {
      await this.yieldPrep(checkCurrent);
      whalePromise = this.prepareOptionalBuiltin('鲸鱼娘助理（dsh-whale）', () => this.ensureDshWhalePlugin({
        enabled: startConfig.whaleAssistantEnabled !== false,
      }), checkCurrent);
      whalePromise.catch(() => { /* Drained below; prevent unhandled rejection if the batch throws first. */ });
      batchResults = await this.runYieldedPrepBatch([
        () => this.prepareOptionalBuiltin('插件市场', () => this.ensureDesktopMarket(), checkCurrent),
        () => this.prepareLoggedStep('清理 dshbot 预置残留失败', () => this.removeLegacyDshbotPreset(), checkCurrent),
        async () => { checkCurrent(); const res = await this.ensureDeepSeekToolsPlugin(); checkCurrent(); return res; },
        () => this.prepareOptionalBuiltin('远程工作区（dsh-remote）', () => this.ensureDshRemotePlugin({
          enabled: startConfig.remoteWorkspaceEnabled !== false,
        }), checkCurrent),
        () => this.prepareOptionalBuiltin('悬浮面板（dsh-pad）',
          () => this.ensureDshPadPlugin({ skipUserPlugins, disabledPlugins: startConfig.disabledPlugins }), checkCurrent),
      ], checkCurrent);
      [whale, preStagedProject] = await Promise.all([whalePromise, projectStart.promise]);
      checkCurrent();
    } catch (error) {
      await Promise.allSettled(whalePromise ? [whalePromise, projectStart.promise] : [projectStart.promise]);
      throw error;
    }
    const [market, removedDshbot, deepseekTools, remotePlugin, pad] = batchResults;
    const prepareProjectPlugin = projectStart.makePrepare(preStagedProject);
    if (market?.overlayFile) patchFiles.push(market.overlayFile);
    if (market?.ok) this.dsh.log('桌面内置插件市场已就绪：设置 → 市场', 'app');
    if (removedDshbot?.ok !== false && removedDshbot?.changed) this.dsh.log('已清理 dshbot 旧版预置残留', 'app');
    if (whale?.overlayFile) patchFiles.push(whale.overlayFile);
    if (whale?.ok && whale.disabled) this.dsh.log('桌面内置 dsh-whale 已按设置关闭', 'app');
    else if (whale?.ok) this.dsh.log(whale.added ? '已接入桌面内置 dsh-whale（鲸鱼娘助理）' : '桌面内置 dsh-whale 已就绪', 'app');
    /** @param {{ harnessRoot?: string }} [opts] */
    const prepareWhalePlugin = async ({ harnessRoot } = {}) => {
      if (startConfig.whaleAssistantEnabled === false || !whale?.ok || !harnessRoot) return null;
      if (whale.peersHarnessRoot && whale.peersHarnessRoot === canonicalHarnessRoot(harnessRoot)) return whale;
      return this.prepareOptionalBuiltin('鲸鱼娘助理（dsh-whale）', () => this.ensureDshWhalePlugin({
        enabled: true,
        harnessRoot,
      }), checkCurrent);
    };
    if (deepseekTools?.ok === false) throw new Error(`DeepSeek 应用接口不可用：${deepseekTools.error}`);
    if (remotePlugin?.overlayFile) patchFiles.push(remotePlugin.overlayFile);
    if (remotePlugin?.ok && remotePlugin.disabled) this.dsh.log('桌面内置 dsh-remote 已按设置关闭', 'app');
    else if (remotePlugin?.ok) this.dsh.log(remotePlugin.added ? '已接入桌面内置 dsh-remote（远程工作区）' : '桌面内置 dsh-remote 已就绪', 'app');
    const defaultPatchFile = pad?.overlayFile;
    if (pad?.userProvided) this.dsh.log('已保留用户安装的 dsh-pad 及其配置', 'app');
    else if (pad?.disabled) this.dsh.log('dsh-pad 已按用户设置关闭', 'app');
    else if (pad?.ok) this.dsh.log(pad.added ? '已接入桌面内置 dsh-pad（悬浮面板）' : '桌面内置 dsh-pad 已就绪', 'app');
    try {
      const disabled = this.applyDisabledBundles(startConfig.disabledPlugins);
      if (disabled && disabled.changed) {
        this.dsh.log('已按启动器禁用名单更新插件 bundles', 'app');
      } else if (disabled && disabled.ok === false && disabled.reason) {
        this.dsh.log(`应用插件禁用名单跳过：${disabled.reason}`, 'app');
      }
    } catch (error) {
      checkCurrent();
      this.dsh.log(`应用插件禁用名单失败：${errorMessage(error)}`, 'app');
    }
    const startOptions = {
      ...target,
      configSnapshot: startConfig,
      skipUserPlugins,
      patchFiles,
      defaultPatchFile,
      prepareProjectPlugin,
      prepareWhalePlugin,
    };
    checkCurrent();
    const url = await this.dsh.start(startOptions);
    checkCurrent();
    if (this.dsh.state !== 'ready') {
      throw operationCancelled('Harness 在打开界面前已停止');
    }
    const { workspace } = startConfig;
    const workspaceTask = (async () => {
      try {
        await this.ensureWorkspace(url, workspace);
        invalidateWorkspaceAuthorities?.();
        checkCurrent();
        this.dsh.log(`已注册工作区 ${workspace}`);
      } catch (error) {
        invalidateWorkspaceAuthorities?.();
        if (isCancellation(error)) throw error;
        checkCurrent();
        this.dsh.log(`工作区自动注册跳过：${errorMessage(error)}`, 'app');
      }
    })();
    try {
      await this.showHarness(url);
      checkCurrent();
      if (this.dsh.state !== 'ready') {
        throw operationCancelled('Harness 在界面加载期间已停止');
      }
    } catch (error) {
      workspaceTask.catch(() => { /* The harness load failure or cancellation owns this start's rejection. */ });
      checkCurrent();
      if (isCancellation(error) || this.dsh.failure?.phase === 'runtime') {
        await this.ensureBootVisible(checkCurrent).catch(() => { /* Preserve the original cancellation or runtime failure if boot navigation also fails. */ });
        throw isCancellation(error)
          ? error
          : operationCancelled('Harness 在界面加载期间已停止');
      }
      await this.dsh.stop();
      checkCurrent();
      throw new Error(`Web UI 加载失败：${errorMessage(error)}`);
    }
    await workspaceTask;
    checkCurrent();
    checkCurrent();
    await this.syncRemoteLogged();
    checkCurrent();
    if (this.loadConfig().openDevTools) {
      const harnessWc = this.getHarnessWebContents(win);
      (harnessWc || win.webContents).openDevTools({ mode: 'detach' });
    }
    return url;
  }

  async performStart({ showBoot, generation, assertCurrent = () => {} }) {
    const checkCurrent = () => {
      this.assertOperationCurrent(generation);
      assertCurrent();
    };
    checkCurrent();
    const skipUserPlugins = this.shouldSkipUserPlugins();
    try {
      return await this.performStartOnce({ showBoot, generation, skipUserPlugins, assertCurrent });
    } catch (error) {
      if (isCancellation(error)) throw error;
      checkCurrent();
      if (!skipUserPlugins && !this.shuttingDown && !isCancellation(error)
          && (error?.code === 'DSH_OPTIONAL_PROVIDER_NOT_INSTALLED' || this.looksLikePluginTreeFailure(error))) {
        await this.dsh.stop().catch(() => { /* The stop path records failures; continue into the explicitly selected plugin recovery. */ });
        checkCurrent();
        this.writePluginSkip(error);
        try {
          return await this.performStartOnce({ showBoot: false, generation, skipUserPlugins: true, assertCurrent });
        } catch (recoveryError) {
          checkCurrent();
          if (!this.shuttingDown && !isCancellation(recoveryError)) {
            this.setStartupFailure(recoveryError);
            await this.ensureBootVisible(checkCurrent).catch(() => { /* Startup failure is already recorded; do not replace it with a boot renderer failure. */ });
            checkCurrent();
            this.sendState();
          }
          throw recoveryError;
        }
      }
      if (!this.shuttingDown && !isCancellation(error)) {
        this.setStartupFailure(error);
        await this.ensureBootVisible(checkCurrent).catch(() => { /* Startup failure is already recorded; do not replace it with a boot renderer failure. */ });
        checkCurrent();
        this.sendState();
      }
      throw error;
    }
  }

  retryFullPlugins() {
    return this.restart({ fullPluginRetry: true });
  }

  reload() {
    const win = this.getMainWindow();
    if (!win) {
      return Promise.resolve(null);
    }
    if (this.dsh.state === 'ready' && this.dsh.baseUrl) {
      return this.showHarness(this.dsh.baseUrl);
    }
    return this.start();
  }

  cancelRecovery() {
    this.recoveryGeneration += 1;
    this.recoveryTask = null;
    this.pluginRecoveryTask = null;
    this.clearTimers();
    return this.setRecovery({
      status: 'cancelled',
      nextRetryAt: null,
      reason: 'user',
    });
  }

  /**
   * User-initiated stop from the launcher: cancel recovery/restart work,
   * stop the dsh kernel, and leave the shell idle without quitting Electron.
   */
  async stopDesktop() {
    this.shutdownGeneration += 1; this.recoveryGeneration += 1; this.operationGeneration += 1;
    this.recoveryTask = null; this.pluginRecoveryTask = null;
    this.clearTimers();
    this.setRecovery({ status: 'cancelled', attempt: 0, nextRetryAt: null, reason: 'user-stop' });
    const pendingRestart = this.restartOperation;
    const pendingOperation = this.operation;
    this.operation = null;
    this.restartOperation = null;
    /** @type {Promise<unknown>[]} */
    const pending = [];
    if (pendingRestart) pending.push(pendingRestart);
    if (pendingOperation) pending.push(pendingOperation);
    for (const op of pending) op.catch(() => { /* Cancelled op owns its failure; stop runs immediately. */ });
    const results = await Promise.allSettled([Promise.resolve().then(() => this.dsh.stop()), Promise.resolve().then(() => this.remote?.stopDaemon?.())]);
    if (pending.length) {
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let drainTimer;
      await Promise.race([Promise.allSettled(pending), new Promise((r) => { drainTimer = setTimeout(r, STOP_DRAIN_MS); drainTimer.unref?.(); })])
        .finally(() => { clearTimeout(drainTimer); });
    }
    const rejected = results.find((r) => r.status === 'rejected');
    if (rejected) throw /** @type {PromiseRejectedResult} */ (rejected).reason;
    return this.snapshot();
  }

  refreshPolicy() {
    const policy = this.policy();
    if (!policy.enabled && this.recovery.status === 'scheduled') {
      this.recoveryGeneration += 1;
      this.clearTimers();
      return this.setRecovery({
        status: 'cancelled',
        nextRetryAt: null,
        reason: 'disabled',
      });
    }
    if (this.recovery.status === 'scheduled' && this.recovery.attempt > policy.maxAttempts) {
      this.clearRecoveryTimer();
      return this.setRecovery({
        status: 'exhausted',
        nextRetryAt: null,
        reason: 'attempts-exhausted',
      });
    }
    return this.sendState();
  }

  /**
   * Remote startup failures must never be silent: the popup only shows
   * `snapshot().error`, so the dsh log is the sole boot-time trace.
   */
  async syncRemoteLogged() {
    try {
      await this.remote?.sync?.();
    } catch (error) {
      this.dsh.log(`手机 Remote 同步失败：${errorMessage(error)}`, 'app');
    }
  }

  shutdown() {
    if (this.shutdownPromise) return this.shutdownPromise;
    const shutdown = this.performShutdown().catch((error) => {
      // A refused quit leaves the shell usable. The generation checks still
      // reject any work cancelled by this shutdown, even after admission opens.
      if (this.shutdownPromise === shutdown) {
        this.shuttingDown = false;
        this.shutdownPromise = null;
      }
      throw error;
    });
    this.shutdownPromise = shutdown;
    return shutdown;
  }

  cancelShutdown() {
    // The owned stop can finish later. Keep cancelled starts invalidated, but
    // reopen explicit starts without letting an old completion seal the shell.
    this.shutdownPromise = null;
    this.shuttingDown = false;
    this.sendState();
  }

  async performShutdown() {
    this.shuttingDown = true;
    this.shutdownGeneration += 1;
    this.recoveryGeneration += 1;
    this.operationGeneration += 1;
    this.recoveryTask = null;
    this.pluginRecoveryTask = null;
    this.clearTimers();
    const currentOperation = this.operation;
    const currentRestart = this.restartOperation;
    this.operation = null;
    this.restartOperation = null;
    // Cancelled preparation or renderer loading can remain pending without
    // owning a process. Observe its rejection, but start process cleanup now.
    currentOperation?.catch(() => { /* The original operation owns its failure; process cleanup must start immediately. */ });
    currentRestart?.catch(() => { /* The original restart owns its failure; process cleanup must start immediately. */ });
    const results = await Promise.allSettled([
      Promise.resolve().then(() => this.dsh.stop()),
      // DshdRemote's teardown face is stopDaemon() — a bare stop() call
      // would optional-chain into a silent no-op and leak the daemon + :3180.
      Promise.resolve().then(() => this.remote?.stopDaemon?.()),
    ]);
    const failures = results.filter((result) => result.status === 'rejected').map((result) => result.reason);
    if (failures.length) {
      throw new AggregateError(failures, failures.map(errorMessage).join('\n'));
    }
    // A preview cleanup can still fail and the user can cancel quitting after
    // the backends stop. State/log listeners belong to the live shell.
  }
}

module.exports = {
  HarnessController,
};
