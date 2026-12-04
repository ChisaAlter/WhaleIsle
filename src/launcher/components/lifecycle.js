'use strict';

// Process supervision for installed components: spawn through the host
// binary (Electron runs as plain node under ELECTRON_RUN_AS_NODE, which keeps
// components working without a separately installed Node), a native PID
// liveness probe, and tree kill through src/shared/process-tree.js.
const fs = require('fs');
const path = require('path');
const { spawn, execFile, execFileSync } = require('child_process');
const { renameWithRetry } = require('../../shared/fs-safe');
const {
  spawnTreeOptions,
  signalProcessTree,
  killProcessTree,
  readProcessStartTimeSync,
  sameProcessStartTime,
} = require('../../shared/process-tree');

const LOG_MAX_BYTES = 256 * 1024;

/** @typedef {{ platform?: NodeJS.Platform, processKill?: (pid: number, signal?: any) => boolean, execFileSync?: typeof execFileSync, execFile?: typeof execFile, spawn?: typeof spawn, execPath?: string, fs?: typeof fs, log?: (message: string) => void }} LifecycleDeps */

/** @param {LifecycleDeps} [deps] */
function resolvePlatform(deps = {}) {
  return typeof deps.platform === 'string' ? deps.platform : process.platform;
}

/**
 * @param {number} pid
 * @param {LifecycleDeps} [deps]
 */
function isPidAlive(pid, deps = {}) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    // Signal 0 only asks the OS whether the PID exists. Spawning tasklist for
    // every status row can block the main process for hundreds of milliseconds.
    (deps.processKill || process.kill)(pid, 0);
    return true;
  } catch (error) {
    const code = /** @type {any} */ (error).code;
    if (code === 'EPERM') return true;
    if (code === 'ESRCH') return false;
    throw error;
  }
}

/**
 * Verify a component registry record PID is still alive and has not been reused by another process.
 * @param {{ pid?: any, startTime?: string } | null | undefined} rec
 * @param {LifecycleDeps & { readProcessStartTime?: (pid: number) => string }} [deps]
 */
function isComponentPidAlive(rec, deps = {}) {
  if (!rec || !isPidAlive(rec.pid, deps)) {
    return false;
  }
  if (rec.startTime) {
    const readStart = typeof deps.readProcessStartTime === 'function'
      ? deps.readProcessStartTime
      : readProcessStartTimeSync;
    const currentStart = readStart(rec.pid);
    if (currentStart && !sameProcessStartTime(currentStart, rec.startTime)) {
      return false;
    }
  }
  return true;
}

/**
 * @param {number} pid
 * @param {LifecycleDeps & { readProcessStartTime?: (pid: number) => string }} [deps]
 */
function readStartTime(pid, deps = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return '';
  if (typeof deps.readProcessStartTime === 'function') return deps.readProcessStartTime(pid) || '';
  if (typeof deps.processKill === 'function') return '';
  return readProcessStartTimeSync(pid);
}

// Synchronous forced kill for paths that cannot await (the before-quit
// shutdown hook). Delivery only — exit confirmation lives in killPidTree or
// the caller's own wait loop.
/**
 * @param {number} pid
 * @param {{ force?: boolean }} [options]
 * @param {LifecycleDeps} [deps]
 */
function killPid(pid, { force = true } = {}, deps = {}) {
  return signalProcessTree(pid, {
    signal: force ? 'SIGKILL' : 'SIGTERM',
    platform: resolvePlatform(deps),
    run: deps.execFileSync || execFileSync,
  });
}

// Graceful tree stop: `signal` to the group, SIGKILL escalation after
// graceMs, confirmation before returning. Throws PROCESS_TREE_STOP_FAILED
// when the tree is still alive afterwards.
/**
 * @param {number} pid
 * @param {{ graceMs?: number }} [options]
 * @param {LifecycleDeps} [deps]
 */
async function killPidTree(pid, { graceMs = 2000 } = {}, deps = {}) {
  await killProcessTree(pid, {
    graceMs,
    platform: resolvePlatform(deps),
    run: deps.execFile || execFile,
  });
}

/**
 * @param {string} file
 * @param {{ fs?: typeof fs, log?: (message: string) => void }} [deps]
 */
function openLogStream(file, deps = {}) {
  const fsp = deps.fs || fs;
  try {
    fsp.mkdirSync(path.dirname(file), { recursive: true });
    const size = (() => {
      try {
        return fsp.statSync(file).size;
      } catch {
        return 0;
      }
    })();
    const stream = fsp.createWriteStream(file, { flags: size > LOG_MAX_BYTES ? 'w' : 'a' });
    // open() is asynchronous — a data dir removed, filled or re-permissioned
    // after spawn arrives as an 'error' event, which without a listener
    // becomes an uncaughtException in the main process. Report once and
    // drop the stream; the next spawnComponent call rebuilds it.
    let reported = false;
    stream.on('error', (/** @type {any} */ error) => {
      if (!reported) {
        reported = true;
        const log = typeof deps.log === 'function' ? deps.log : console.warn;
        log(`组件日志流不可用（${file}）：${error && error.message ? error.message : error}`);
      }
      try {
        stream.destroy();
      } catch {
        // already closed
      }
    });
    return stream;
  } catch {
    return null;
  }
}

// Spawn one component generation. Child output lands in <dataDir>/component.log
// so a crashed service leaves evidence for the panel/error state.
/**
 * @param {{ entryFile: string, dir: string, dataDir: string, logFile: string, id: string, version: any }} spec
 * @param {LifecycleDeps} [deps]
 */
function spawnComponent({ entryFile, dir, dataDir: dataPath, logFile: logPath, id, version }, deps = {}) {
  const doSpawn = deps.spawn || spawn;
  const fsp = deps.fs || fs;
  try {
    fsp.mkdirSync(dataPath, { recursive: true });
  } catch {
    // best effort; spawn still attempted so the error surfaces normally
  }
  const logStream = openLogStream(logPath, deps);
  const child = doSpawn(deps.execPath || process.execPath, [entryFile], {
    cwd: dir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      LAUNCHER_COMPONENT_ID: id,
      LAUNCHER_COMPONENT_VERSION: String(version || ''),
      LAUNCHER_COMPONENT_DATA_DIR: dataPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    ...spawnTreeOptions(resolvePlatform(deps)),
  });
  if (logStream) {
    if (child.stdout && typeof child.stdout.pipe === 'function') {
      child.stdout.pipe(logStream);
    }
    if (child.stderr && typeof child.stderr.pipe === 'function') {
      child.stderr.pipe(logStream);
    }
    if (typeof child.once === 'function') {
      child.once('exit', () => {
        try {
          logStream.end();
        } catch {
          // already closed
        }
      });
    }
  }
  return child;
}

// Cooperative components write <dataDir>/state.json {pid,port,url,...} once
// their endpoint is up. Poll briefly; an absent file is not an error (plain
// tools never write one) — liveness is the spawn/alive probe, this is only
// how `url` reaches the panel.
/**
 * @param {string} file
 * @param {{ timeoutMs?: number, pollMs?: number, isDead?: () => boolean, expectedPid?: number | null }} [options]
 * @param {LifecycleDeps} [deps]
 */
async function waitForStateFile(file, { timeoutMs = 4000, pollMs = 200, isDead, expectedPid } = {}, deps = {}) {
  const fsp = deps.fs || fs;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (typeof isDead === 'function' && isDead()) {
      return null;
    }
    try {
      const parsed = JSON.parse(fsp.readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.pid) {
        if (expectedPid == null || Number(parsed.pid) === Number(expectedPid)) {
          return parsed;
        }
      }
    } catch {
      // not written yet / mid-write
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, Math.max(0, deadline - Date.now()))));
  }
  return null;
}

/**
 * @param {string} file
 * @param {LifecycleDeps} [deps]
 */
function readStateFile(file, deps = {}) {
  const fsp = deps.fs || fs;
  try {
    const parsed = JSON.parse(fsp.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

// Keep manual traversal for ASAR payloads, with asynchronous filesystem calls
// so staging a component does not block Electron's main event loop.
/**
 * @param {string} src
 * @param {string} dest
 * @param {LifecycleDeps} [deps]
 */
async function copyDir(src, dest, deps = {}) {
  const fsp = (deps.fs || fs).promises;
  await fsp.mkdir(dest, { recursive: true });
  for (const item of await fsp.readdir(src, { withFileTypes: true })) {
    const from = path.join(src, item.name);
    const to = path.join(dest, item.name);
    if (item.isDirectory()) {
      await copyDir(from, to, deps);
    } else if (item.isFile()) {
      await fsp.copyFile(from, to);
    }
  }
}

const RETRYABLE_RM_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);

/** @param {string} dir
 * @param {LifecycleDeps & { removeRetryMs?: number }} [deps]
 */
async function removeDir(dir, deps = {}) {
  const fsp = (deps.fs || fs).promises;
  const deadline = Date.now() + (deps.removeRetryMs ?? 1200);
  let delayMs = 50;
  for (;;) {
    try {
      await fsp.rm(dir, { recursive: true, force: true });
      return true;
    } catch (error) {
      const code = /** @type {any} */ (error)?.code;
      if (!RETRYABLE_RM_CODES.has(code) || Date.now() >= deadline) {
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      delayMs = Math.min(delayMs * 2, 250);
    }
  }
}

/**
 * Wait up to `graceMs` for a PID to exit.
 * @param {number} pid
 * @param {number} [graceMs]
 * @param {LifecycleDeps} [deps]
 */
async function waitStopped(pid, graceMs = 4000, deps = {}) {
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid, deps)) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(200, Math.max(0, deadline - Date.now()))));
  }
  return !isPidAlive(pid, deps);
}

/**
 * Copy source dir to staging, verify via `verifyManifest(staging)`, and atomically swap into target.
 * @param {{ srcDir: string, stagingDir: string, targetDir: string, verifyManifest: (dir: string) => any, onPhase?: (phase: string, percent: number) => void }} spec
 * @param {LifecycleDeps} [deps]
 */
async function stageAndSwapDir({ srcDir, stagingDir, targetDir, verifyManifest, onPhase }, deps = {}) {
  onPhase?.('copy', 30);
  await removeDir(stagingDir, deps);
  await copyDir(srcDir, stagingDir, deps);
  onPhase?.('verify', 55);
  const staged = verifyManifest(stagingDir);
  if (!staged) {
    await removeDir(stagingDir, deps);
    throw Object.assign(new Error('staged payload failed manifest verification'), { code: 'bad-payload' });
  }
  onPhase?.('switch', 75);
  if (!await removeDir(targetDir, deps)) {
    await removeDir(stagingDir, deps);
    throw Object.assign(new Error(`cannot replace ${targetDir}`), { code: 'switch-failed' });
  }
  const fsp = (deps.fs || fs).promises;
  await fsp.mkdir(path.dirname(targetDir), { recursive: true });
  try {
    await renameWithRetry(stagingDir, targetDir, { rename: fsp.rename.bind(fsp) });
  } catch (error) {
    await removeDir(stagingDir, deps);
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), { code: 'switch-failed' });
  }
  return staged;
}

/** @param {any} arg */
function normalizeTarget(arg) {
  if (typeof arg === 'string') return { id: arg.trim(), version: '' };
  if (arg && typeof arg === 'object') {
    return {
      id: typeof arg.id === 'string' ? arg.id.trim() : '',
      version: typeof arg.version === 'string' ? arg.version.trim() : '',
    };
  }
  return { id: '', version: '' };
}

/** @param {any} cat @param {any} rec @param {(a: string, b: string) => number} compareVersions */
function formatListRow(cat, rec, compareVersions) {
  const c = cat || {};
  const r = rec || {};
  const recVersion = r.version || '';
  const latest = c.latest || recVersion;
  const running = Boolean(rec && r.state === 'running');
  const updateAvailable = Boolean(rec && c.latest && compareVersions(c.latest, recVersion) > 0);
  const name = c.name || r.name || r.id;
  return {
    id: c.id || r.id,
    name,
    version: latest,
    latest,
    installedVersion: recVersion,
    state: r.state || 'available',
    description: c.description || '',
    source: c.source || r.source || 'installed',
    kind: c.kind || 'service',
    pid: running ? r.pid : null,
    url: running ? r.url : '',
    previousVersion: r.previous || '',
    updateAvailable,
    orphan: !cat,
    message: r.lastError || '',
  };
}

/** @param {any} child @param {any} proc */
function earlyChildExitReason(child, proc) {
  if (proc.spawnError) return { code: 'spawn-failed', message: `启动失败：${proc.spawnError.message || proc.spawnError}` };
  if (child.exitCode !== null && child.exitCode !== undefined) {
    return { code: 'early-exit', message: `组件进程启动即退出（code ${child.exitCode}）。` };
  }
  if (child.signalCode !== null && child.signalCode !== undefined) {
    return { code: 'early-exit', message: `组件进程启动即退出（signal ${child.signalCode}）。` };
  }
  if (proc.earlyExit !== undefined) {
    return { code: 'early-exit', message: `组件进程启动即退出（code ${proc.earlyExit ?? '?'}）。` };
  }
  return null;
}

module.exports = {
  isPidAlive,
  isComponentPidAlive,
  readStartTime,
  killPid,
  killPidTree,
  waitStopped,
  spawnComponent,
  waitForStateFile,
  readStateFile,
  copyDir,
  removeDir,
  stageAndSwapDir,
  normalizeTarget,
  formatListRow,
  earlyChildExitReason,
};
