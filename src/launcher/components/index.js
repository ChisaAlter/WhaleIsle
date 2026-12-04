'use strict';

// Launcher components platform — composition root. Owns the installed
// registry, payload staging/switching, and per-component process supervision
// (bounded backoff restart on unexpected exit). The component op lock is a
// per-id map here — deliberately separate from the DSHD runtime install lock
// so a stuck component can never block download/install/start paths.
const path = require('path');
const store = require('./store');
const registry = require('./registry');
const lifecycle = require('./lifecycle');

const START_GRACE_MS = 1500;
const START_POLL_MS = 150;
const STOP_GRACE_MS = 4000;
const STATE_WAIT_MS = 4000;
const MAX_RESTARTS = 3;
const STABLE_WINDOW_MS = 60_000;

/** @typedef {{ componentsRoot?: string, userDataDir?: string, samplesRoot?: string, fs?: typeof import('fs'), readFileSync?: typeof import('fs').readFileSync, renameSync?: typeof import('fs').renameSync, platform?: NodeJS.Platform, processKill?: (pid: number, signal?: any) => boolean, readProcessStartTime?: (pid: number) => string, execFileSync?: typeof import('child_process').execFileSync, execFile?: typeof import('child_process').execFile, spawn?: typeof import('child_process').spawn, execPath?: string, log?: (message: string) => void, maxRestarts?: number, restartBaseMs?: number, stableWindowMs?: number, startGraceMs?: number, stateWaitMs?: number }} ComponentsDeps */

/** @param {ComponentsDeps} [deps] */
function createComponentsService(deps = {}) {
  const root = store.componentsRoot(deps);
  const procs = new Map();
  const busy = new Set();
  let generation = 0;
  let shuttingDown = false;

  // Registry cache: loaded once, rewritten by ops; snapshot() must stay a
  // cheap sync read for the shared status contributor.
  const cache = { loaded: false, data: /** @type {{ components: Record<string, any> }} */ ({ components: {} }) };

  function readRegistry() {
    if (!cache.loaded) {
      cache.data = store.loadRegistry(root, deps);
      cache.loaded = true;
    }
    return cache.data;
  }

  function writeRegistry() {
    store.saveRegistry(root, cache.data, deps);
  }

  /** @param {string} id */
  function recordFor(id) {
    return readRegistry().components[id] || null;
  }

  /** @param {string} id */
  function catalogEntry(id) {
    return registry.scanCatalog({ samplesRoot: deps.samplesRoot }, deps)
      .find((/** @type {any} */ row) => row.id === id) || null;
  }

  /**
   * @param {any} onProgress
   * @param {any} payload
   */
  function emit(onProgress, payload) {
    if (typeof onProgress === 'function') {
      try {
        onProgress(payload);
      } catch {
        // progress listeners must never break an op
      }
    }
  }

  /**
   * @param {string} id
   * @param {() => Promise<any>} fn
   */
  function withLock(id, fn) {
    if (busy.has(id)) {
      return Promise.resolve({ ok: false, error: 'busy', id });
    }
    busy.add(id);
    return Promise.resolve()
      .then(fn)
      .finally(() => busy.delete(id));
  }

  // Reconcile persisted 'running' records with reality — a pid written by a
  // previous launcher process survives in the registry and is adopted here;
  // a dead pid marks the component stopped with evidence in lastError.
  function reconcile() {
    const reg = readRegistry();
    let dirty = false;
    for (const rec of Object.values(reg.components)) {
      if (rec.state !== 'running') {
        continue;
      }
      if (procs.has(rec.id)) {
        continue;
      }
      if (lifecycle.isComponentPidAlive(rec, deps)) continue;
      clearRecordRuntime(rec, 'stopped', '进程已退出（启动器重启或外部终止）。');
      dirty = true;
    }
    if (dirty) writeRegistry();
  }

  /** @param {any} cat @param {any} rec */
  function listRow(cat, rec) {
    return lifecycle.formatListRow(cat, rec, registry.compareVersions);
  }

  function list() {
    reconcile();
    const catalog = registry.scanCatalog({ samplesRoot: deps.samplesRoot }, deps);
    const reg = readRegistry();
    const seen = new Set();
    const components = [];
    for (const cat of catalog) {
      seen.add(cat.id);
      components.push(listRow(cat, reg.components[cat.id] || null));
    }
    for (const rec of Object.values(reg.components)) {
      if (!seen.has(rec.id)) {
        components.push(listRow(null, rec));
      }
    }
    return { components };
  }

  /** @param {string} id */
  function row(id) {
    return list().components.find((/** @type {any} */ row) => row.id === id) || null;
  }

  /** @param {any} rec @param {string} [nextState] @param {string} [lastError] */
  function clearRecordRuntime(rec, nextState, lastError) {
    if (nextState) rec.state = nextState;
    rec.pid = null;
    rec.startTime = '';
    rec.url = '';
    if (lastError !== undefined) rec.lastError = lastError;
  }

  // Stage payload → verify staged manifest → swap into versions/<v>. A broken
  // stage never touches the active dir.
  /**
   * @param {string} id
   * @param {any} manifest
   * @param {any} onProgress
   * @param {string} op
   */
  async function stagePayload(id, manifest, onProgress, op) {
    if (!store.validComponentId(id)) {
      throw Object.assign(new Error('invalid component id'), { code: 'invalid-id' });
    }
    const target = store.versionDir(root, id, manifest.version);
    const staged = await lifecycle.stageAndSwapDir({
      srcDir: manifest.dir,
      stagingDir: store.stagingDir(root, id),
      targetDir: target,
      onPhase: (phase, percent) => emit(onProgress, { id, op, phase, percent }),
      verifyManifest: (staging) => {
        const read = registry.readManifest(staging, deps);
        return read && read.id === manifest.id && read.version === manifest.version && read.entryFile ? read : null;
      },
    }, deps);
    return { dir: target, manifest: staged };
  }

  /**
   * @param {string} id
   * @param {any} rec
   */
  function activePayload(id, rec) {
    const dir = store.versionDir(root, id, rec.version);
    const manifest = registry.readManifest(dir, deps);
    return manifest ? { dir, manifest } : null;
  }

  /**
   * @param {string} id
   * @param {any} child
   * @param {number} gen
   * @param {any} onProgress
   * @param {number} [initialAttempts]
   */
  function attachSupervision(id, child, gen, onProgress, initialAttempts = 0) {
    /** @type {{ child: any, pid: any, gen: number, expectedExit: boolean, attempts: number, startedAt: number, timer: any, stableTimer: any, spawnError?: any, earlyExit?: number | null }} */
    const proc = {
      child,
      pid: child.pid,
      gen,
      expectedExit: false,
      attempts: initialAttempts,
      startedAt: Date.now(),
      timer: null,
      stableTimer: null,
    };
    const stableMs = deps.stableWindowMs ?? STABLE_WINDOW_MS;
    if (stableMs > 0) {
      proc.stableTimer = setTimeout(() => {
        if (!proc.expectedExit && procs.get(id) === proc) {
          proc.attempts = 0;
        }
      }, stableMs);
      if (typeof proc.stableTimer.unref === 'function') proc.stableTimer.unref();
    }
    procs.set(id, proc);
    if (typeof child.once === 'function') {
      child.once('error', (/** @type {any} */ error) => {
        proc.spawnError = error;
      });
      child.once('exit', (/** @type {any} */ code) => {
        onChildExit(id, gen, code, onProgress);
      });
    }
    return proc;
  }

  /** @param {any} proc */
  function clearProcTimers(proc) {
    if (proc?.timer) {
      clearTimeout(proc.timer);
      proc.timer = null;
    }
    if (proc?.stableTimer) {
      clearTimeout(proc.stableTimer);
      proc.stableTimer = null;
    }
  }

  /**
   * @param {string} id
   * @param {any} proc
   * @param {any} onProgress
   */
  function respawnSupervisedChild(id, proc, onProgress) {
    const current = recordFor(id);
    const payload = current && current.state === 'running' ? activePayload(id, current) : null;
    if (!payload) {
      procs.delete(id);
      if (current) {
        current.state = 'error';
        current.pid = null;
        current.startTime = '';
        current.lastError = '组件负载缺失，无法重启。';
        writeRegistry();
      }
      return;
    }
    const child = lifecycle.spawnComponent({
      entryFile: payload.manifest.entryFile,
      dir: payload.dir,
      dataDir: store.dataDir(root, id),
      logFile: store.logFile(root, id),
      id,
      version: current.version,
    }, deps);
    if (shuttingDown) {
      if (child?.pid) lifecycle.killPid(child.pid, { force: true }, deps);
      procs.delete(id);
      return;
    }
    attachSupervision(id, child, generation += 1, onProgress, proc.attempts);
    current.pid = child.pid || null;
    current.startTime = child.pid ? lifecycle.readStartTime(child.pid, deps) : '';
    writeRegistry();
  }

  // Unexpected exit while marked running → bounded backoff restart; give up
  // into 'error' after MAX_RESTARTS so a crash-looping component is visible
  // instead of silently respawning forever.
  /**
   * @param {string} id
   * @param {number} gen
   * @param {any} code
   * @param {any} onProgress
   */
  function onChildExit(id, gen, code, onProgress) {
    const proc = procs.get(id);
    if (!proc || proc.gen !== gen || proc.expectedExit) {
      return;
    }
    clearProcTimers(proc);
    if (shuttingDown) {
      procs.delete(id);
      return;
    }
    const rec = recordFor(id);
    if (!rec || rec.state !== 'running') {
      proc.earlyExit = code ?? null;
      procs.delete(id);
      return;
    }
    const stableMs = deps.stableWindowMs ?? STABLE_WINDOW_MS;
    if (stableMs > 0 && Date.now() - proc.startedAt >= stableMs) {
      proc.attempts = 0;
    }
    const maxRestarts = deps.maxRestarts ?? MAX_RESTARTS;
    if (proc.attempts >= maxRestarts) {
      procs.delete(id);
      rec.state = 'error';
      rec.pid = null;
      rec.startTime = '';
      rec.url = '';
      rec.lastError = `组件进程反复退出（code ${code ?? '?'}），已达重试上限。`;
      writeRegistry();
      emit(onProgress, { id, op: 'supervise', phase: 'error', percent: 100, message: rec.lastError });
      return;
    }
    proc.attempts += 1;
    const delay = (deps.restartBaseMs ?? 500) * 2 ** (proc.attempts - 1);
    emit(onProgress, { id, op: 'supervise', phase: 'retry', percent: 0, message: `进程退出（code ${code ?? '?'}），${delay}ms 后重启` });
    proc.timer = setTimeout(() => {
      if (shuttingDown || proc.expectedExit) {
        procs.delete(id);
        return;
      }
      try {
        respawnSupervisedChild(id, proc, onProgress);
      } catch (error) {
        procs.delete(id);
        const current = recordFor(id);
        const msg = `重启失败：${error instanceof Error ? error.message : String(error)}`;
        if (current) {
          current.state = 'error';
          current.pid = null;
          current.startTime = '';
          current.url = '';
          current.lastError = msg;
          writeRegistry();
        }
        emit(onProgress, { id, op: 'supervise', phase: 'error', percent: 100, message: msg });
      }
    }, delay);
    if (proc.timer && typeof proc.timer.unref === 'function') {
      proc.timer.unref();
    }
  }

  /**
   * @param {string} id
   * @param {any} onProgress
   * @param {string} op
   */
  async function stopComponent(id, onProgress, op) {
    const rec = recordFor(id);
    if (!rec) {
      return { ok: false, error: 'not-installed', id };
    }
    const proc = procs.get(id);
    const pid = proc?.pid || (lifecycle.isComponentPidAlive(rec, deps) ? rec.pid : null);
    if (rec.state !== 'running' && !proc) {
      return { ok: true, state: rec.state, id };
    }
    emit(onProgress, { id, op, phase: 'stop', percent: 40 });
    if (proc) {
      proc.expectedExit = true;
      clearProcTimers(proc);
    }
    if (pid) {
      try {
        await lifecycle.killPidTree(pid, { graceMs: 1500 }, deps);
      } catch {
        await lifecycle.waitStopped(pid, STOP_GRACE_MS, deps);
      }
      if (lifecycle.isPidAlive(pid, deps)) {
        if (proc) {
          proc.expectedExit = false;
        }
        rec.lastError = `无法结束组件进程（PID ${pid} 仍在运行），请关闭后重试。`;
        writeRegistry();
        return { ok: false, error: 'stop-failed', state: rec.state, id, pid, message: rec.lastError };
      }
    }
    procs.delete(id);
    clearRecordRuntime(rec, 'stopped', '');
    writeRegistry();
    return { ok: true, state: 'stopped', id };
  }

  /**
   * @param {string} id
   * @param {string} op
   * @param {number} percent
   * @param {any} onProgress
   * @param {Record<string, any>} extra
   */
  async function stopBeforeSwitch(id, op, percent, onProgress, extra) {
    emit(onProgress, { id, op, phase: 'stop', percent });
    const stopped = await stopComponent(id, onProgress, op);
    if (stopped.ok) return null;
    emit(onProgress, { id, op, phase: 'error', percent: 100, message: stopped.message });
    return { ok: false, error: stopped.error || 'stop-failed', id, ...extra, message: stopped.message };
  }

  /** @param {string} id @param {any} proc @param {any} rec @param {any} child @param {{ errorCode: string, state: string, message: string, killChild?: boolean, emitError?: boolean, op: string, onProgress: any }} info @returns {{ ok: false, error: string, id: string, state: string, message: string }} */
  function finalizeStartAbort(id, proc, rec, child, info) {
    proc.expectedExit = true;
    clearProcTimers(proc);
    procs.delete(id);
    if (info.killChild && child?.pid && lifecycle.isPidAlive(child.pid, deps)) {
      lifecycle.killPid(child.pid, { force: true }, deps);
    }
    clearRecordRuntime(rec, info.state, info.emitError ? info.message : rec.lastError);
    writeRegistry();
    if (info.emitError) emit(info.onProgress, { id, op: info.op, phase: 'error', percent: 100, message: info.message });
    return { ok: false, error: info.errorCode, id, state: info.state, message: info.message };
  }

  /** @param {string} id @param {any} rec @param {any} proc @param {any} child @param {string} op @param {any} onProgress @returns {Promise<{ ok: true, liveState: any } | { ok: false, error: string, id: string, state: string, message: string }>} */
  async function waitForStartReady(id, rec, proc, child, op, onProgress) {
    const graceDeadline = Date.now() + (deps.startGraceMs ?? START_GRACE_MS);
    while (Date.now() < graceDeadline) {
      if (shuttingDown) {
        return finalizeStartAbort(id, proc, rec, child, { errorCode: 'shutting-down', state: 'stopped', message: '服务正在关闭', killChild: true, op, onProgress });
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(START_POLL_MS, Math.max(0, graceDeadline - Date.now()))));
      if (shuttingDown) {
        return finalizeStartAbort(id, proc, rec, child, { errorCode: 'shutting-down', state: 'stopped', message: '服务正在关闭', killChild: true, op, onProgress });
      }
      const early = lifecycle.earlyChildExitReason(child, proc);
      if (early) {
        return finalizeStartAbort(id, proc, rec, child, { errorCode: early.code, state: 'error', message: early.message, emitError: true, op, onProgress });
      }
    }
    emit(onProgress, { id, op, phase: 'wait', percent: 70 });
    const liveState = await lifecycle.waitForStateFile(store.stateFile(root, id), {
      timeoutMs: deps.stateWaitMs ?? STATE_WAIT_MS,
      expectedPid: child.pid,
      isDead: () => shuttingDown || Boolean(lifecycle.earlyChildExitReason(child, proc)),
    }, deps);
    if (shuttingDown) {
      return finalizeStartAbort(id, proc, rec, child, { errorCode: 'shutting-down', state: 'stopped', message: '服务正在关闭', killChild: true, op, onProgress });
    }
    const afterWait = lifecycle.earlyChildExitReason(child, proc);
    if (afterWait) {
      return finalizeStartAbort(id, proc, rec, child, { errorCode: afterWait.code, state: 'error', message: afterWait.message, emitError: true, op, onProgress });
    }
    return { ok: true, liveState };
  }

  /** @param {string} id @param {any} onProgress @param {string} [op] @returns {Promise<{ ok: boolean, state?: string, id: string, pid?: any, url?: string, error?: string, message?: string }>} */
  async function startComponent(id, onProgress, op = 'start') {
    if (shuttingDown) return { ok: false, error: 'shutting-down', id, message: '服务正在关闭' };
    const rec = recordFor(id);
    if (!rec) return { ok: false, error: 'not-installed', id };
    if (rec.state === 'running' && lifecycle.isComponentPidAlive(rec, deps)) {
      return { ok: true, state: 'running', id, pid: rec.pid, url: rec.url };
    }
    const payload = activePayload(id, rec);
    if (!payload) {
      clearRecordRuntime(rec, 'error', '组件负载缺失（versions 目录被移除或损坏）。');
      writeRegistry();
      return { ok: false, error: 'payload-missing', id, state: 'error' };
    }
    clearRecordRuntime(rec, 'stopped');
    writeRegistry();
    emit(onProgress, { id, op, phase: 'spawn', percent: 40 });
    let child;
    try {
      child = lifecycle.spawnComponent({
        entryFile: payload.manifest.entryFile,
        dir: payload.dir,
        dataDir: store.dataDir(root, id),
        logFile: store.logFile(root, id),
        id,
        version: rec.version,
      }, deps);
    } catch (error) {
      clearRecordRuntime(rec, 'error', `启动失败：${error instanceof Error ? error.message : String(error)}`);
      writeRegistry();
      emit(onProgress, { id, op, phase: 'error', percent: 100, message: rec.lastError });
      return { ok: false, error: 'spawn-failed', id, state: 'error', message: rec.lastError };
    }
    if (shuttingDown) {
      if (child?.pid) lifecycle.killPid(child.pid, { force: true }, deps);
      return { ok: false, error: 'shutting-down', id, message: '服务正在关闭' };
    }
    const proc = attachSupervision(id, child, generation += 1, onProgress);
    const ready = await waitForStartReady(id, rec, proc, child, op, onProgress);
    if (!ready.ok) return ready;
    const { liveState } = ready;
    rec.state = 'running';
    rec.pid = child.pid || rec.pid;
    rec.startTime = lifecycle.readStartTime(rec.pid, deps);
    rec.url = typeof liveState?.url === 'string' && liveState.url
      ? liveState.url
      : (liveState?.port ? `http://127.0.0.1:${liveState.port}/` : '');
    rec.lastError = '';
    writeRegistry();
    emit(onProgress, { id, op, phase: 'done', percent: 100 });
    return { ok: true, state: 'running', id, pid: rec.pid, url: rec.url };
  }

  /** @param {any} arg @param {any} onProgress */
  function install(arg, onProgress) {
    const target = lifecycle.normalizeTarget(arg);
    if (!store.validComponentId(target.id)) {
      return Promise.resolve({ ok: false, error: 'invalid-id', id: target.id });
    }
    const id = target.id;
    return withLock(id, async () => {
      if (recordFor(id)) {
        return { ok: false, error: 'already-installed', id };
      }
      const cat = catalogEntry(id);
      if (!cat) {
        return { ok: false, error: 'unknown-component', id };
      }
      const picked = registry.resolveCatalogVersion(cat, target.version);
      if (!picked) {
        return { ok: false, error: 'unknown-version', id, version: target.version };
      }
      try {
        const staged = await stagePayload(id, picked, onProgress, 'install');
        const fsp = (deps.fs || require('fs')).promises;
        await fsp.mkdir(store.dataDir(root, id), { recursive: true });
        const now = new Date().toISOString();
        readRegistry().components[id] = {
          id,
          name: cat.name,
          version: picked.version,
          previous: null,
          state: 'installed',
          pid: null,
          url: '',
          source: picked.source,
          installedAt: now,
          updatedAt: now,
          lastError: '',
        };
        writeRegistry();
        emit(onProgress, { id, op: 'install', phase: 'done', percent: 100 });
        return { ok: true, component: row(id) };
      } catch (error) {
        const err = /** @type {any} */ (error);
        emit(onProgress, { id, op: 'install', phase: 'error', percent: 100, message: err.message });
        return { ok: false, error: err.code || 'install-failed', id, message: err.message };
      }
    });
  }

  /**
   * @param {any} id
   * @param {any} onProgress
   */
  function start(id, onProgress) {
    id = typeof id === 'string' ? id.trim() : '';
    return withLock(id, () => startComponent(id, onProgress));
  }

  /**
   * @param {any} id
   * @param {any} onProgress
   */
  function stop(id, onProgress) {
    id = typeof id === 'string' ? id.trim() : '';
    return withLock(id, () => stopComponent(id, onProgress, 'stop')
      .then((result) => {
        emit(onProgress, {
          id,
          op: 'stop',
          phase: result.ok ? 'done' : 'error',
          percent: 100,
          message: result.ok ? '' : (result.error || ''),
        });
        return result;
      }));
  }

  /**
   * @param {string} id
   * @param {any} rec
   * @param {string} fromVersion
   * @param {string | null} oldPrevious
   * @param {string} failedVersion
   * @param {any} restarted
   * @param {any} onProgress
   */
  async function recoverFailedUpdate(id, rec, fromVersion, oldPrevious, failedVersion, restarted, onProgress) {
    rec.version = fromVersion;
    rec.previous = oldPrevious;
    rec.state = 'installed';
    rec.pid = null;
    rec.startTime = '';
    rec.url = '';
    writeRegistry();
    const recovered = await startComponent(id, onProgress, 'update');
    if (failedVersion && failedVersion !== fromVersion && failedVersion !== oldPrevious) {
      await lifecycle.removeDir(store.versionDir(root, id, failedVersion), deps);
    }
    const reason = restarted.message || restarted.error || '启动失败';
    const message = recovered.ok
      ? `更新未生效，已恢复原版本：${reason}`
      : `更新失败且恢复原版本失败：${reason}`;
    rec.lastError = recovered.ok ? '' : message;
    writeRegistry();
    emit(onProgress, { id, op: 'update', phase: 'error', percent: 100, message });
    return {
      ok: false,
      error: restarted.error || 'start-failed',
      from: fromVersion,
      to: failedVersion,
      id,
      recovered: recovered.ok,
      state: rec.state,
      message,
    };
  }

  /**
   * @param {any} id
   * @param {any} onProgress
   */
  function update(id, onProgress) {
    id = typeof id === 'string' ? id.trim() : '';
    return withLock(id, async () => {
      const rec = recordFor(id);
      if (!rec) {
        return { ok: false, error: 'not-installed', id };
      }
      const cat = catalogEntry(id);
      const latest = cat ? registry.resolveCatalogVersion(cat) : null;
      if (!latest) {
        return { ok: false, error: 'unknown-component', id };
      }
      const from = rec.version;
      if (registry.compareVersions(latest.version, from) <= 0) {
        return { ok: false, error: 'no-newer-version', id, from, to: from };
      }
      // Stage the new version BEFORE stopping the running component so bad payloads leave service intact.
      try {
        await stagePayload(id, latest, onProgress, 'update');
      } catch (error) {
        const err = /** @type {any} */ (error);
        emit(onProgress, { id, op: 'update', phase: 'error', percent: 100, message: err.message });
        return { ok: false, error: err.code || 'update-failed', id, from, to: from, message: err.message };
      }
      const wasRunning = rec.state === 'running' && lifecycle.isComponentPidAlive(rec, deps);
      if (wasRunning) {
        const stopErr = await stopBeforeSwitch(id, 'update', 10, onProgress, { from, to: from });
        if (stopErr) return stopErr;
      }
      const oldPrevious = rec.previous;
      rec.previous = from;
      rec.version = latest.version;
      rec.name = cat.name;
      clearRecordRuntime(rec, 'installed', '');
      rec.updatedAt = new Date().toISOString();
      writeRegistry();
      if (wasRunning) {
        const restarted = await startComponent(id, onProgress, 'update');
        if (!restarted.ok) {
          return recoverFailedUpdate(id, rec, from, oldPrevious, latest.version, restarted, onProgress);
        }
      }
      if (oldPrevious && oldPrevious !== rec.previous && oldPrevious !== rec.version) {
        await lifecycle.removeDir(store.versionDir(root, id, oldPrevious), deps);
      }
      emit(onProgress, { id, op: 'update', phase: 'done', percent: 100 });
      return { ok: true, from, to: latest.version, id };
    });
  }

  /**
   * @param {any} id
   * @param {any} onProgress
   */
  function rollback(id, onProgress) {
    id = typeof id === 'string' ? id.trim() : '';
    return withLock(id, async () => {
      const rec = recordFor(id);
      if (!rec) {
        return { ok: false, error: 'not-installed', id };
      }
      if (!rec.previous) {
        return { ok: false, error: 'nothing-to-rollback', id, to: rec.version };
      }
      const target = rec.previous;
      const fsp = deps.fs || require('fs');
      try {
        if (!fsp.statSync(store.versionDir(root, id, target)).isDirectory()) {
          return { ok: false, error: 'rollback-payload-missing', id, to: rec.version };
        }
      } catch {
        return { ok: false, error: 'rollback-payload-missing', id, to: rec.version };
      }
      const wasRunning = rec.state === 'running' && lifecycle.isComponentPidAlive(rec, deps);
      if (wasRunning) {
        const stopErr = await stopBeforeSwitch(id, 'rollback', 15, onProgress, { to: rec.version });
        if (stopErr) return stopErr;
      }
      emit(onProgress, { id, op: 'rollback', phase: 'switch', percent: 60 });
      // After rollback the rolled-forward version becomes the previous one —
      // the user can redo the update without re-staging.
      rec.previous = rec.version;
      rec.version = target;
      clearRecordRuntime(rec, 'installed', '');
      rec.updatedAt = new Date().toISOString();
      writeRegistry();
      if (wasRunning) {
        const restarted = await startComponent(id, onProgress, 'rollback');
        if (!restarted.ok) {
          emit(onProgress, { id, op: 'rollback', phase: 'error', percent: 100, message: restarted.message });
          return { ok: false, error: restarted.error || 'start-failed', to: target, id, state: 'error', message: restarted.message };
        }
      }
      emit(onProgress, { id, op: 'rollback', phase: 'done', percent: 100 });
      return { ok: true, to: target, id };
    });
  }

  /**
   * @param {any} id
   * @param {any} onProgress
   */
  function uninstall(id, onProgress) {
    id = typeof id === 'string' ? id.trim() : '';
    return withLock(id, async () => {
      const rec = recordFor(id);
      if (!rec) {
        return { ok: false, error: 'not-installed', id };
      }
      if (rec.state === 'running' || procs.has(id)) {
        const stopErr = await stopBeforeSwitch(id, 'uninstall', 20, onProgress, {});
        if (stopErr) return stopErr;
      }
      emit(onProgress, { id, op: 'uninstall', phase: 'remove', percent: 60 });
      const removed = await lifecycle.removeDir(store.versionsDir(root, id), deps);
      if (!removed) {
        const msg = '无法删除组件文件，可能有文件被占用，请关闭相关程序后重试。';
        rec.lastError = msg;
        writeRegistry();
        emit(onProgress, { id, op: 'uninstall', phase: 'error', percent: 100, message: msg });
        return { ok: false, error: 'remove-failed', id, message: msg };
      }
      // Per feature card the data dir is the user's choice surface; v1 keeps
      // <id>/data/ (notes/state/logs) so uninstall never destroys user data.
      delete readRegistry().components[id];
      writeRegistry();
      emit(onProgress, { id, op: 'uninstall', phase: 'done', percent: 100 });
      return { ok: true, id };
    });
  }

  function snapshot() {
    const reg = readRegistry();
    const catalog = registry.scanCatalog({ samplesRoot: deps.samplesRoot }, deps);
    const byId = new Map(catalog.map((/** @type {any} */ item) => [item.id, item]));
    return Object.values(reg.components).map((rec) => {
      const cat = byId.get(rec.id);
      const updateAvailable = Boolean(cat && cat.latest && registry.compareVersions(cat.latest, rec.version) > 0);
      return { id: rec.id, state: rec.state, version: rec.version, updateAvailable };
    });
  }

  // Quit path (before-quit): synchronous tree kill of every component this
  // process still supervises or has recorded running. Never async here.
  function shutdown() {
    shuttingDown = true;
    const reg = readRegistry();
    for (const proc of procs.values()) {
      proc.expectedExit = true;
      clearProcTimers(proc);
      if (proc.pid && lifecycle.isPidAlive(proc.pid, deps)) {
        lifecycle.killPid(proc.pid, { force: true }, deps);
      }
    }
    for (const rec of Object.values(reg.components)) {
      if (rec.state === 'running' && rec.pid) {
        if (lifecycle.isComponentPidAlive(rec, deps)) {
          lifecycle.killPid(rec.pid, { force: true }, deps);
        }
        clearRecordRuntime(rec, 'stopped');
      }
    }
    procs.clear();
    try {
      writeRegistry();
    } catch {
      // quitting — never block app exit
    }
  }

  return {
    list,
    install,
    start,
    stop,
    update,
    rollback,
    uninstall,
    snapshot,
    shutdown,
    // Test/introspection seam — not part of the IPC contract.
    _internals: { procs, readRegistry, reconcile },
  };
}

module.exports = { createComponentsService };
