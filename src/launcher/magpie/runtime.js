'use strict';

const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { atomicWriteFileSync, renameWithRetrySync, safeRemoveSync } = require('../../shared/fs-safe');
const { readProcessStartTimeSync, sameProcessStartTime, spawnTreeOptions } = require('../../shared/process-tree');
const {
  DEFAULT_WEB_PORT,
  MAGPIE_ID,
  MAX_BINARY_BYTES,
  assertNoPortableMarkers,
  setBinaryReadOnly,
  setDirWritable,
} = require('./platform');
const { compareVersions } = require('../components/registry');
const { probeGateway, probeHttpReachable, resolveGatewayCandidate } = require('./detect');
const { ensureDshWebProfileExists } = require('./dsh-sync');

const LOG_MAX_BYTES = 1024 * 1024;
const delay = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

const MAGPIE_OWNED_CONFIG_FILES = new Set([
  'gateway.json', 'web-page.json', 'gateway.key', 'state.json', 'component.log',
  'settings.json', 'providers.json', 'logins.json', 'plugin-auth.json', 'plugins.json',
  'plugins.yml', 'migrations.json', 'usage.jsonl', 'agents.json', 'sync.json',
  'redact.key', 'qoder.json', 'stepfun-auth.json', 'kiro-auth-token.json',
  'usage-computer.json', 'applied.json', 'stash.json', 'aside-account.json', 'cursor-local.env',
]);
const MAGPIE_OWNED_CONFIG_DIRS = new Set([
  'cache', 'plugins', 'claude-accounts', 'grok', 'devin', 'kiro', 'grok-homes', 'logs', 'data',
]);

/** @param {string} file */
function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT' || error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

/** @param {string} file @param {any} value */
function writeJsonSafe(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  atomicWriteFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

/** @param {number} port */
function isLoopbackPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

async function pickWebPort(preferred = DEFAULT_WEB_PORT) {
  if (await isLoopbackPortFree(preferred)) return preferred;
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const chosen = typeof addr === 'object' && addr ? addr.port : preferred + 1;
      srv.close(() => resolve(chosen));
    });
  });
}

/** @param {string} logFile @param {number} from */
function logTail(logFile, from) {
  try {
    const data = fs.readFileSync(logFile);
    const lines = data.subarray(Math.max(from, data.length - 4096)).toString('utf8')
      .split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return lines.slice(-3).join(' / ');
  } catch {
    return '';
  }
}

/**
 * @param {string} url
 * @param {(url: string, init?: RequestInit) => Promise<Response>} fetchImpl
 */
async function waitHttpReady(url, fetchImpl) {
  return probeHttpReachable(url, { fetchImpl });
}

/** @param {string} file */
async function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * @param {string} dshHome
 * @param {string} webKey
 * @returns {NodeJS.ProcessEnv}
 */
function buildMagpieSpawnEnv(dshHome, webKey) {
  /** @type {Record<string, string | undefined>} */
  const env = { ...process.env, MAGPIE_WEB_KEY: webKey };
  if (dshHome) env.DSH_HOME = dshHome;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.MAGPIE_ADDR;
  delete env.MAGPIE_WEB_RUNKEY;
  return /** @type {NodeJS.ProcessEnv} */ (env);
}

/**
 * Poll local Magpie Web + Gateway endpoints until both are ready or throw on exit/timeout.
 * @param {any} child
 * @param {any} ctx
 */
async function waitForMagpieReady(child, ctx) {
  const { configDir, version, expectGateway, deps, managedStateFile, companionStateFile, logFile, logStart, webPort, webKey, webUrl } = ctx;
  const deadline = Date.now() + (deps.readyTimeoutMs || 30_000);
  const bootUrl = `http://127.0.0.1:${webPort}/boot.js`;
  const fetchImpl = deps.fetchImpl || fetch;
  let failure = /** @type {Error | null} */ (null);
  let exitInfo = /** @type {{ code: number | null, signal: string | null } | null} */ (null);
  const onError = (/** @type {Error} */ error) => { failure = error; };
  const onExit = (/** @type {number | null} */ code, /** @type {string | null} */ signal) => {
    exitInfo = { code: code ?? null, signal: signal ?? null };
  };
  child.once?.('error', onError);
  child.once?.('exit', onExit);

  const assertAlive = () => {
    if (failure) throw failure;
    if (child.exitCode !== null && child.exitCode !== undefined) {
      const tail = logTail(logFile, logStart);
      throw new Error(`Magpie 启动退出（${child.exitCode}）${tail ? `：${tail}` : ''}`);
    }
    if (child.signalCode !== null && child.signalCode !== undefined) {
      const tail = logTail(logFile, logStart);
      throw new Error(`Magpie 启动被信号终止（${child.signalCode}）${tail ? `：${tail}` : ''}`);
    }
    if (exitInfo) {
      const reason = exitInfo.signal ? `信号 ${exitInfo.signal}` : `${exitInfo.code ?? '?'}`;
      const tail = logTail(logFile, logStart);
      throw new Error(`Magpie 启动退出（${reason}）${tail ? `：${tail}` : ''}`);
    }
  };

  try {
    while (Date.now() < deadline) {
      assertAlive();
      const httpReady = await waitHttpReady(bootUrl, fetchImpl);
      assertAlive();
      if (httpReady) {
        const startTime = typeof child.pid === 'number' ? readProcessStartTimeSync(child.pid) : '';
        if (!expectGateway) {
          const record = { pid: child.pid, version, webPort, webKey, webUrl, ...(startTime ? { startTime } : {}) };
          writeJsonSafe(companionStateFile, record);
          return record;
        }
        const candidate = resolveGatewayCandidate(configDir).addr;
        const gw = await probeGateway(candidate, { fetchJson: deps.fetchJson, fetchImpl: deps.fetchImpl });
        assertAlive();
        if (gw) {
          if (gw.pid && child.pid && gw.pid !== child.pid) {
            throw new Error(`Magpie 网关端口已被其他进程（PID ${gw.pid}）占用`);
          }
          const record = {
            pid: child.pid,
            version,
            webPort,
            webKey,
            webUrl,
            gatewayAddr: gw.addr,
            ...(startTime ? { startTime } : {}),
          };
          writeJsonSafe(managedStateFile, record);
          return record;
        }
      }
      await delay(100);
      assertAlive();
    }
    const tail = logTail(logFile, logStart);
    throw new Error(`Magpie 启动超时${tail ? `：${tail}` : ''}`);
  } finally {
    child.removeListener?.('error', onError);
    child.removeListener?.('exit', onExit);
  }
}

/**
 * Spawn official `magpie web --addr 127.0.0.1:<port> --no-open`.
 * Note: deliberately omits `--gateway` so upstream Web UI keeps its Agents tab active,
 * and never creates `.portable`/`data/` markers inside `versionDir`.
 * @param {any} ctx
 * @returns {Promise<{ pid: number | undefined, version: string, webPort: number, webKey: string, webUrl: string, gatewayAddr?: string }>}
 */
async function spawnMagpieWeb(ctx) {
  const { root, dshHome, assetName, platform, version, expectGateway, progress, alive, kill, run, emit, logFile } = ctx;
  const versionDir = path.join(root, 'versions', version);
  const bin = path.join(versionDir, assetName);
  assertNoPortableMarkers(versionDir);
  if (!fs.existsSync(bin)) throw new Error(`Magpie 程序不存在（${version}），请重新安装`);
  await ensureDshWebProfileExists(dshHome);

  const webPort = await ctx.selectPort(DEFAULT_WEB_PORT);
  const webKey = randomBytes(16).toString('hex');
  const webUrl = `http://127.0.0.1:${webPort}/?k=${webKey}`;
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  let size = 0;
  try { size = fs.statSync(logFile).size; } catch { /* first log */ }
  const logStart = size > LOG_MAX_BYTES ? 0 : size;
  const logFd = fs.openSync(logFile, size > LOG_MAX_BYTES ? 'w' : 'a');

  emit(progress, 'spawn', 75);
  let child;
  try {
    child = run(bin, ['web', '--addr', `127.0.0.1:${webPort}`, '--no-open'], {
      cwd: root,
      env: buildMagpieSpawnEnv(dshHome, webKey),
      stdio: ['ignore', logFd, logFd],
      windowsHide: true,
      ...(expectGateway ? { detached: true } : {}),
      ...spawnTreeOptions(platform),
    });
  } finally {
    fs.closeSync(logFd);
  }
  if (expectGateway) child.unref?.();
  ctx.trackChild?.(child);

  try {
    return await waitForMagpieReady(child, { ...ctx, logStart, webPort, webKey, webUrl });
  } catch (error) {
    if (child.pid && alive(child.pid)) kill(child.pid, { force: true });
    throw error;
  } finally {
    ctx.untrackChild?.(child);
  }
}

/**
 * Gracefully ask the Magpie web host to quit via `/api/window/quit?now=1` before
 * escalating to `killTree`.
 * @param {any} stateRecord
 * @param {string} stateFilePath
 * @param {{ fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>, alive: (pid: number) => boolean, killTree: (pid: number, opts?: any) => Promise<boolean>, exitTimeoutMs?: number }} ctx
 */
async function quitWebProcess(stateRecord, stateFilePath, ctx) {
  if (!stateRecord?.pid || !ctx.alive(stateRecord.pid)) {
    safeRemoveSync(stateFilePath);
    return;
  }
  const doFetch = ctx.fetchImpl || fetch;
  if (stateRecord.webPort && stateRecord.webKey) {
    try {
      await doFetch(`http://127.0.0.1:${stateRecord.webPort}/api/window/quit?now=1`, {
        method: 'POST',
        headers: { Cookie: `magpie_web_${stateRecord.webPort}=${stateRecord.webKey}` },
        signal: AbortSignal.timeout(2500),
      });
    } catch {
      // Fallback to process termination below if HTTP quit did not answer.
    }
  }
  const deadline = Date.now() + (ctx.exitTimeoutMs ?? 5000);
  while (ctx.alive(stateRecord.pid) && Date.now() < deadline) {
    await delay(100);
  }
  if (ctx.alive(stateRecord.pid)) {
    await ctx.killTree(stateRecord.pid, { graceMs: 1500 });
  }
  safeRemoveSync(stateFilePath);
}

/**
 * Clear read-only attributes and remove a managed directory with Windows handle retries.
 * @param {string} target
 */
function removeDirWithRetry(target) {
  if (!fs.existsSync(target)) return;
  setDirWritable(target);
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 });
}

/**
 * Download and verify a Magpie binary into `versions/<version>`.
 * @param {{
 *   root: string,
 *   release: any,
 *   platform: NodeJS.Platform,
 *   progress?: Function,
 *   emit: (fn: Function | undefined, phase: string, percent: number, message?: string) => void,
 *   downloadFile?: (url: string, dest: string, onProgress?: (p: any) => void) => Promise<void>,
 *   renameSync?: (from: string, to: string) => void,
 * }} ctx
 */
async function stageMagpieBinary(ctx) {
  const { root, release: rel, platform, progress, emit, downloadFile } = ctx;
  const targetDir = path.join(root, 'versions', rel.version);
  const stagingDir = path.join(root, 'versions', `.staging-${process.pid}`);
  removeDirWithRetry(stagingDir);
  fs.mkdirSync(stagingDir, { recursive: true });
  const stagedBin = path.join(stagingDir, rel.asset);
  try {
    emit(progress, 'download', 10);
    if (rel.localDir) {
      fs.copyFileSync(path.join(rel.localDir, rel.asset), stagedBin);
    } else {
      const download = downloadFile || ((/** @type {string} */ u, /** @type {string} */ d, /** @type {any} */ cb) => require('../../main/update').downloadFile(u, d, cb));
      await download(rel.url, stagedBin, (/** @type {any} */ p) => emit(progress, 'download', Math.round((p?.percent || 0) * 0.55)));
    }
    emit(progress, 'verify', 60);
    const stat = fs.statSync(stagedBin);
    if (stat.size <= 0 || stat.size > MAX_BINARY_BYTES) {
      throw new Error(`Magpie 文件大小异常：${stat.size}`);
    }
    if (await sha256File(stagedBin) !== rel.sha256) {
      throw new Error('Magpie 文件 SHA256 校验失败');
    }
    if (platform !== 'win32') fs.chmodSync(stagedBin, 0o755);
    writeJsonSafe(path.join(stagingDir, 'manifest.json'), rel);
    setBinaryReadOnly(stagingDir, stagedBin, platform);
    const backupDir = path.join(root, 'versions', `.backup-${process.pid}`);
    const renameSync = ctx.renameSync || renameWithRetrySync;
    removeDirWithRetry(backupDir);
    let hadBackup = false;
    if (fs.existsSync(targetDir)) {
      renameSync(targetDir, backupDir);
      hadBackup = true;
    }
    try {
      renameSync(stagingDir, targetDir);
    } catch (swapError) {
      if (hadBackup && !fs.existsSync(targetDir) && fs.existsSync(backupDir)) {
        try {
          renameSync(backupDir, targetDir);
        } catch {
          // Preserve the original swap error if rollback rename also fails.
        }
      }
      throw swapError;
    }
    try {
      removeDirWithRetry(backupDir);
    } catch {
      // Old backup cleanup is best-effort once targetDir is committed.
    }
    return rel.version;
  } finally {
    try {
      removeDirWithRetry(stagingDir);
    } catch {
      // Staging cleanup is best-effort if the original error already occurred.
    }
  }
}

/** @param {string} root @param {string[]} keep */
function pruneVersions(root, keep) {
  let entries = [];
  try {
    entries = fs.readdirSync(path.join(root, 'versions'));
  } catch {
    return;
  }
  for (const name of entries) {
    if (name.startsWith('.') || keep.includes(name)) continue;
    try {
      removeDirWithRetry(path.join(root, 'versions', name));
    } catch {
      // Old unreferenced version dirs are retried on the next update or uninstall.
    }
  }
}

/** @param {string} prefsFile */
function readPrefsSafe(prefsFile) {
  const data = readJsonSafe(prefsFile);
  return { enabled: data?.enabled !== false };
}

/** @param {string} prefsFile @param {boolean} enabled */
function writePrefsSafe(prefsFile, enabled) {
  writeJsonSafe(prefsFile, { enabled: Boolean(enabled), updatedAt: new Date().toISOString() });
}

/** @param {any} owner @param {(pid: number) => boolean} alive */
function isLockOwnerAlive(owner, alive) {
  if (!owner?.pid || !alive(owner.pid)) return false;
  if (owner.startTime) {
    const currentStartTime = readProcessStartTimeSync(owner.pid);
    if (currentStartTime && !sameProcessStartTime(currentStartTime, owner.startTime)) {
      return false;
    }
  }
  return true;
}

/**
 * Acquire `<root>/operation.lock`, throwing an error with `code = 'EEXIST'` only for lock contention.
 * @param {string} root
 * @param {(pid: number) => boolean} alive
 */
function acquireOperationLockSync(root, alive) {
  const lock = path.join(root, 'operation.lock');
  fs.mkdirSync(root, { recursive: true });
  if (fs.existsSync(lock)) {
    const owner = readJsonSafe(lock);
    let stat = null;
    try { stat = fs.statSync(lock); } catch { /* removed concurrently */ }
    if (stat) {
      if (isLockOwnerAlive(owner, alive)) {
        throw Object.assign(new Error('lock held by live process'), { code: 'EEXIST', isLockAcquireError: true });
      }
      if (!owner?.pid && Date.now() - stat.mtimeMs < 10_000) {
        throw Object.assign(new Error('lock being initialized'), { code: 'EEXIST', isLockAcquireError: true });
      }
      const staleLock = path.join(root, `lock.stale.${process.pid}.${randomBytes(4).toString('hex')}`);
      try {
        fs.renameSync(lock, staleLock);
        safeRemoveSync(staleLock);
      } catch (renameErr) {
        if (/** @type {NodeJS.ErrnoException} */ (renameErr)?.code !== 'ENOENT') {
          throw Object.assign(new Error('stale lock contested'), { code: 'EEXIST', isLockAcquireError: true });
        }
      }
    }
  }
  try {
    fs.writeFileSync(lock, JSON.stringify({
      pid: process.pid,
      startTime: readProcessStartTimeSync(process.pid),
      createdAt: new Date().toISOString(),
    }), { flag: 'wx' });
  } catch (error) {
    const err = /** @type {NodeJS.ErrnoException & { isLockAcquireError?: boolean }} */ (error);
    if (err.code === 'EEXIST') err.isLockAcquireError = true;
    throw err;
  }
  return lock;
}

/**
 * Remove known Magpie config/auth/usage/runtime files from a managed `configDir` while preserving
 * any unrecognized user-owned files (rmdir only succeeds once empty).
 * @param {string} configDir
 */
function cleanupManagedConfigDir(configDir) {
  if (!configDir || !fs.existsSync(configDir)) return;
  let entries = [];
  try {
    entries = fs.readdirSync(configDir);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = path.join(configDir, name);
    if (MAGPIE_OWNED_CONFIG_DIRS.has(name)) {
      removeDirWithRetry(full);
    } else if (MAGPIE_OWNED_CONFIG_FILES.has(name) || name.endsWith('.lock') || name.endsWith('.tmp')) {
      safeRemoveSync(full);
    }
  }
  try {
    fs.rmdirSync(configDir);
  } catch {
    // Non-empty (unrecognized user files remain) or already absent.
  }
}

/** @returns {string} */
function resolveDownloadRoute() {
  try {
    const source = require('../release-source');
    const saved = require('../../main/config').loadConfig().downloadRoute;
    return source.normalizeRoute(saved) || source.defaultRoute();
  } catch {
    return 'github';
  }
}

/** @param {any} opts */
function buildCapabilities({ rec, detected, supported, isExternal, enabled = true, updateAvailable = false }) {
  const hasRec = Boolean(rec);
  const running = Boolean(detected.running);
  if (isExternal) {
    const integrationEnabled = enabled !== false;
    return {
      canInstall: false,
      canStart: !integrationEnabled,
      canStop: integrationEnabled,
      canOpen: integrationEnabled,
      canUpdate: supported && Boolean(detected.gateway?.version),
      canRollback: false,
      canUninstall: false,
      canDeleteData: false,
    };
  }
  return {
    canInstall: !hasRec && supported,
    canStart: hasRec && !running,
    canStop: hasRec && running,
    canOpen: hasRec,
    canUpdate: hasRec && updateAvailable,
    canRollback: Boolean(rec?.previous),
    canUninstall: hasRec,
    canDeleteData: hasRec && (!detected.sharedConfig || Boolean(rec?.managedOnly)),
  };
}

/**
 * @param {NodeJS.Platform} platform
 * @param {string} arch
 */
function buildUnsupportedRow(platform, arch) {
  return {
    id: MAGPIE_ID,
    name: 'Magpie',
    description: '复用或托管官方 Magpie 网关，统一管理多供应商、订阅账号、路由与 DSH 接入。',
    version: '', installedVersion: '', latest: '', previousVersion: '',
    state: 'unsupported', ownership: 'managed', source: 'official', kind: 'service',
    enabled: false,
    pid: null, url: '', updateAvailable: false, configurable: false,
    message: `Magpie 暂不支持当前平台（${platform}-${arch}）。`,
    actionLabels: { start: '开启', stop: '关闭' },
    capabilities: buildCapabilities({ detected: {}, supported: false }),
  };
}

/** @param {any} rec @param {any} detected @param {any} rel @param {boolean} isExternal */
function resolveRowVersions(rec, detected, rel, isExternal) {
  const gwVer = detected.gateway ? detected.gateway.version : '';
  const recVer = rec ? rec.version : '';
  const currentVersion = (isExternal ? gwVer : '') || recVer || '';
  const latestVersion = rel ? (rel.version || '') : '';
  const updateAvailable = Boolean(currentVersion && latestVersion && compareVersions(latestVersion, currentVersion) > 0);
  return { currentVersion, latestVersion, updateAvailable };
}

/** @param {boolean} isExternal @param {boolean} integrationEnabled @param {any} detected @param {boolean} hasRec */
function resolveRowState(isExternal, integrationEnabled, detected, hasRec) {
  if (isExternal) return integrationEnabled ? 'running' : 'stopped';
  if (detected.running) return 'running';
  return hasRec ? 'stopped' : 'available';
}

/** @param {any} ctx @param {boolean} isExternal @param {boolean} integrationEnabled */
function resolveRowPresentation(ctx, isExternal, integrationEnabled) {
  const { rec, detected, catalogError, lastNotice, legacyHint } = ctx;
  const hasRec = Boolean(rec);
  const state = resolveRowState(isExternal, integrationEnabled, detected, hasRec);
  const url = isExternal && !integrationEnabled ? '' : (detected.webUrl || '');
  const message = (isExternal ? '' : catalogError) || lastNotice || legacyHint || '';
  return {
    state,
    enabled: (hasRec || isExternal) ? integrationEnabled : false,
    previousVersion: isExternal || !hasRec ? '' : (rec.previous || ''),
    pid: detected.gateway?.pid ?? detected.managedPid ?? null,
    companionPid: detected.companionPid ?? null,
    url,
    message,
    actionLabels: isExternal ? { start: '开启接入', stop: '停用接入' } : { start: '开启', stop: '关闭' },
  };
}

/** @param {any} ctx */
function buildComponentRow(ctx) {
  const { rec, detected, rel, platform, arch, supported, enabled = true } = ctx;
  const isExternal = detected.ownership === 'external' || detected.ownership === 'external-ui-companion';
  if (!rec && !isExternal && !supported) return buildUnsupportedRow(platform, arch);

  const integrationEnabled = enabled !== false;
  const { currentVersion, latestVersion, updateAvailable } = resolveRowVersions(rec, detected, rel, isExternal);
  const capabilities = buildCapabilities({ rec, detected, supported, isExternal, enabled: integrationEnabled, updateAvailable });
  const presentation = resolveRowPresentation(ctx, isExternal, integrationEnabled);
  return {
    id: MAGPIE_ID,
    name: 'Magpie',
    description: '复用或托管官方 Magpie 网关，统一管理多供应商、订阅账号、路由与 DSH 接入。',
    version: currentVersion || latestVersion || '0.0.0',
    installedVersion: currentVersion,
    latest: latestVersion,
    ownership: detected.ownership,
    source: 'official',
    kind: 'service',
    updateAvailable,
    configurable: capabilities.canOpen,
    capabilities,
    ...presentation,
  };
}

module.exports = {
  readJsonSafe,
  writeJsonSafe,
  readPrefsSafe,
  writePrefsSafe,
  acquireOperationLockSync,
  cleanupManagedConfigDir,
  resolveDownloadRoute,
  buildComponentRow,
  pickWebPort,
  removeDirWithRetry,
  spawnMagpieWeb,
  quitWebProcess,
  stageMagpieBinary,
  pruneVersions,
};
