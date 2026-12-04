const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn, execFile } = require('child_process');
const EventEmitter = require('events');
const { loadConfig, configPath } = require('./config');
const { DESKTOP_PACKAGES } = require('../shared/harness-desktop-forks');
const { ensureMagpieRuntime } = require('../shared/launcher-bridges');
const { missingDeclaredEntries } = require('./plugin-runtime-files');
const { harnessRoot } = require('./paths');
const { ensurePackagedHarness, harnessArchivePath } = require('./harness-extract');
const { childSpawnEnv } = require('../shared/child-spawn-env');
const { desktopInstallEnv, desktopInstallToken } = require('./desktop-install-control');
const { officeRuntimeEnv } = require('./office-runtime');
const { taskControlToken } = require('./task-protection');
const { platformToken } = require('./platform-session');
const { desktopCliArgs } = require('./pnpm-runtime');
const { readPin } = require('../shared/harness-upstream');
const { spawnTreeOptions, killProcessTree, sameProcessStartTime } = require('../shared/process-tree');
const { passSecretToChild, INTERNAL_SECRETS_END, INTERNAL_SECRETS_ENV } = require('../shared/secret');
const { probeHarnessReady, isUnpublishedHarnessNpm } = require('./harness-browser-auth');
const { applyPreparedPluginOverlays, createPackageDirFinder } = require('./desktop-plugin-runtime');
const { attachLineStream } = require('./dsh-output-buffer');
const {
  resolveKillArgs, pidFileShellContext, trackManagedShell,
  managedShellStopContext, windowsProcessImageName, windowsProcessStartTime, isSafeWindowsShell,
} = require('./dsh-win-process');

const PORT_SCAN_RANGE = 50;

const READY_TIMEOUT_MS = 180_000;
const LOG_LIMIT = 400;
const YIELD_BUDGET_MS = 8;

/** @param {number} since */
function yieldIfSlow(since) {
  return Date.now() - since >= YIELD_BUDGET_MS
    ? new Promise((resolve) => setTimeout(resolve, 0))
    : Promise.resolve();
}

const whichCache = new Map();
/** @param {string} cmd */
const whichKey = (cmd) => `${process.platform}\0${process.env.PATH || ''}\0${process.env.PATHEXT || ''}\0${cmd}`;

/** @param {string} command */
function whichCandidates(command) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' && !path.extname(command)
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean) : [''];
  return dirs.flatMap((dir) => exts.map((ext) => path.join(dir, `${command}${ext}`)));
}

/** @param {string} command */
function whichAll(command) {
  const key = whichKey(command);
  if (whichCache.has(key)) return whichCache.get(key);
  const matches = whichCandidates(command).filter((c) => { try { return fs.statSync(c).isFile(); } catch { return false; } });
  whichCache.set(key, matches);
  return matches;
}

/** @param {string} command */
async function whichAllAsync(command) {
  const key = whichKey(command);
  if (whichCache.has(key)) return whichCache.get(key);
  const stats = await Promise.all(whichCandidates(command).map(async (c) => {
    try { return (await fs.promises.stat(c)).isFile() ? c : null; } catch { return null; }
  }));
  const matches = stats.filter(Boolean);
  whichCache.set(key, matches);
  return matches;
}

/** @param {Array<string | null | undefined>} candidates */
function firstExisting(candidates) {
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || null;
}

/** @param {unknown} bin */
function isUsableNode(bin) {
  if (typeof bin !== 'string' || !bin || !fs.existsSync(bin)) return false;
  const normalized = path.normalize(bin);
  if (/electron/i.test(normalized)) return false;
  return !(process.execPath && path.normalize(process.execPath) === normalized);
}

function bundledNodeBin() {
  try {
    const { app } = require('electron');
    if (!app.isPackaged) return null;
    return firstExisting([
      path.join(process.resourcesPath, 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin', 'node.exe'),
      path.join(process.resourcesPath, 'node.exe'),
      path.join(process.resourcesPath, 'node'),
    ]);
  } catch { return null; }
}

function resolveNodeBin(config) {
  if (isUsableNode(config.nodeBin)) return config.nodeBin;
  const bundled = bundledNodeBin();
  if (isUsableNode(bundled)) return bundled;
  const preferred = firstExisting(['C:\\Program Files\\nodejs\\node.exe', 'C:\\Program Files (x86)\\nodejs\\node.exe']);
  if (preferred) return preferred;
  return whichAll(process.platform === 'win32' ? 'node.exe' : 'node').concat(whichAll('node')).find(isUsableNode) || null;
}

function resolveNpx(nodeBin) {
  if (!nodeBin) return null;
  const dir = path.dirname(nodeBin);
  return firstExisting([path.join(dir, 'npx.cmd'), path.join(dir, 'npx'), path.join(dir, 'npx.exe')]);
}

function resolveDshBin(config) {
  const source = sourceHarnessStatus();
  if (source.present) return source.bin;
  if (config.dshBin && fs.existsSync(config.dshBin)) return config.dshBin;
  const npmGlobal = process.env.APPDATA
    ? path.join(process.env.APPDATA, 'npm', process.platform === 'win32' ? 'dsh.cmd' : 'dsh') : null;
  return firstExisting([whichAll(process.platform === 'win32' ? 'dsh.cmd' : 'dsh')[0] || whichAll('dsh')[0], npmGlobal]);
}

function sourceHarnessStatus() {
  const root = harnessRoot();
  const binJs = path.join(root, 'apps', 'cli', 'lib', 'bin.js');
  const binTs = path.join(root, 'apps', 'cli', 'src', 'bin.ts');
  const webDist = path.join(root, 'apps', 'web', 'dist', 'index.html');
  const builtOnDisk = fs.existsSync(binJs) && fs.existsSync(webDist);
  let archived = false;
  try {
    const { app } = require('electron');
    archived = Boolean(app.isPackaged && fs.existsSync(harnessArchivePath()));
  } catch {
    // app not ready
  }
  return {
    root,
    present: fs.existsSync(binTs) || fs.existsSync(binJs) || archived,
    installed: fs.existsSync(path.join(root, 'node_modules')) || archived,
    built: builtOnDisk || archived,
    bin: fs.existsSync(binJs) ? binJs : binTs,
  };
}

/** @param {string} root */
function resolveForkProbeState(root) {
  const cliAnchor = path.join(root, 'apps', 'cli', 'package.json');
  if (!fs.existsSync(cliAnchor)) return null;
  const findPackageDir = createPackageDirFinder();
  const anchors = [cliAnchor];
  for (const bundle of ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']) {
    const dir = findPackageDir(cliAnchor, bundle);
    if (dir) anchors.push(path.join(dir, 'package.json'));
  }
  return { findPackageDir, anchors };
}

/** @param {{ findPackageDir: Function, anchors: string[] }} state @param {string} pkgName */
function locateForkDir(state, pkgName) {
  for (const anchor of state.anchors) {
    const dir = state.findPackageDir(anchor, pkgName);
    if (dir) return dir;
  }
  return '';
}

/** @param {{ name: string }} pkg @param {string} dir @param {string} raw */
function collectForkMissing(pkg, dir, raw) {
  if (!dir) return [pkg.name];
  let manifest = null;
  try { manifest = JSON.parse(raw); } catch { /* reported below */ }
  return manifest ? missingDeclaredEntries(dir, manifest).map((rel) => `${pkg.name}/${rel}`) : [`${pkg.name}/package.json`];
}

/**
 * Registered desktop fork packages the shipped web composition mounts but the
 * harness install cannot load. Probing before spawn turns ESM loader crashes
 * into one actionable startup error across CLI and bundle anchors.
 * @param {string} root - harness root (source tree or extracted runtime).
 * @returns {string[]} unloadable package names or `name/entry` paths; empty when the anchor itself is absent.
 */
function missingDesktopForkPackages(root) {
  const state = resolveForkProbeState(root);
  if (!state) return [];
  return DESKTOP_PACKAGES.flatMap((pkg) => {
    const dir = locateForkDir(state, pkg.name);
    let raw = '';
    try { if (dir) raw = fs.readFileSync(path.join(dir, 'package.json'), 'utf8'); } catch { /* reported below */ }
    return collectForkMissing(pkg, dir, raw);
  });
}

/**
 * Async non-blocking equivalent of {@link missingDesktopForkPackages}.
 * @param {string} root
 */
async function missingDesktopForkPackagesAsync(root) {
  try { await fs.promises.access(path.join(root, 'apps', 'cli', 'package.json')); } catch { return []; }
  const state = resolveForkProbeState(root);
  if (!state) return [];
  const missing = [];
  let sliceStart = Date.now();
  for (const pkg of DESKTOP_PACKAGES) {
    await yieldIfSlow(sliceStart);
    if (Date.now() - sliceStart >= YIELD_BUDGET_MS) sliceStart = Date.now();
    const dir = locateForkDir(state, pkg.name);
    let raw = '';
    try { if (dir) raw = await fs.promises.readFile(path.join(dir, 'package.json'), 'utf8'); } catch { /* reported below */ }
    missing.push(...collectForkMissing(pkg, dir, raw));
  }
  return missing;
}

function execTimed(command, args, timeoutMs = 2500, run = execFile) {
  return new Promise((resolve, reject) => {
    run(command, args, {
      timeout: timeoutMs,
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout ? String(stdout) : '');
    });
  });
}

function isSelfPid(pid) {
  return pid === process.pid || pid === process.ppid;
}

async function isSafeToKill(pid, runOrContext = execFile, maybeContext = {}) {
  if (!pid || isSelfPid(pid)) return false;
  const { run, context } = resolveKillArgs(runOrContext, maybeContext, execFile);
  if (/** @type {any} */ (context)?.directChild === true) return true;
  const name = (await processImageName(pid, run)).toLowerCase();
  if (!name || name.includes('electron')) return false;
  if (/^(node|dsh)(\.exe)?$/.test(name)) return true;
  if (process.platform === 'win32' && name === 'cmd.exe') {
    return isSafeWindowsShell(pid, run, execTimed, context);
  }
  return false;
}

async function killTree(pid, runOrContext = execFile, maybeContext = {}) {
  const { run, context } = resolveKillArgs(runOrContext, maybeContext, execFile);
  if (!pid || isSelfPid(pid) || (!/** @type {any} */ (context)?.preverifiedGroup && !await isSafeToKill(pid, run, context))) return false;
  try {
    return await killProcessTree(pid, { run });
  } catch (error) {
    const stopError = new Error(`dsh 进程树未停止（pid ${pid}）：${error.message}`);
    stopError.code = 'DSH_STOP_FAILED';
    stopError.cause = error;
    throw stopError;
  }
}

function pidFilePath() {
  try {
    return path.join(path.dirname(configPath()), 'dshd-web.pid');
  } catch {
    return null;
  }
}

/**
 * pid 文件内容统一为 { pid, port, startTime }：port 是该进程监听的端口，
 * startTime 是 OS 报告的进程启动时间，复用同一个 PID 的无关进程无法伪造。
 * 旧格式（只有一个 pid 数字）没有身份证明，解析为 { pid } 后按无法确认处理。
 */
function parsePidFile(raw) {
  const text = String(raw || '').trim();
  if (!text) {
    return null;
  }
  try {
    const entry = JSON.parse(text);
    const pid = Number(entry?.pid);
    if (Number.isInteger(pid) && pid > 0) {
      return {
        pid,
        port: Number.isInteger(entry?.port) && entry.port > 0 ? entry.port : null,
        startTime: typeof entry?.startTime === 'string' ? entry.startTime : '',
        ...(entry?.shell === true ? { shell: true } : {}),
      };
    }
  } catch {
    // fall through to the legacy bare-pid form
  }
  const pid = Number(text);
  return Number.isInteger(pid) && pid > 0 ? { pid, port: null, startTime: '' } : null;
}

/** Accepts the v2 { pid, port, startTime } record, a legacy bare pid, or null. */
function pidFilePid(entry) {
  if (!entry) {
    return null;
  }
  if (typeof entry === 'number') {
    return Number.isInteger(entry) && entry > 0 ? entry : null;
  }
  const pid = Number(entry.pid);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function readPidFile() {
  const file = pidFilePath();
  if (!file || !fs.existsSync(file)) {
    return null;
  }
  try {
    return parsePidFile(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writePidFile(pid, port, startTime, shell = false) {
  const file = pidFilePath();
  if (!file || !pid) {
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ pid, port, startTime, ...(shell ? { shell: true } : {}) }), 'utf8');
}

function clearPidFile() {
  const file = pidFilePath();
  if (file && fs.existsSync(file)) {
    try {
      fs.unlinkSync(file);
    } catch {
      // ignore
    }
  }
}

function processAlive(pid) {
  if (!pid) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Access denied is evidence of a live process, not a successful stop.
    return error.code !== 'ESRCH';
  }
}

async function processImageName(pid, run = execFile) {
  if (process.platform === 'win32') {
    return windowsProcessImageName(pid, run, execFile, execTimed);
  }
  try {
    return (await execTimed('ps', ['-p', String(pid), '-o', 'comm='], 2000, run)).trim();
  } catch {
    return '';
  }
}

/**
 * OS-reported start time of `pid`, rendered the same way at write and
 * compare time so a recycled PID can never masquerade as our leftover.
 * Unreadable or unsupported lookups return '' — callers must treat that as
 * "cannot confirm", never as "different process".
 */
async function processStartTime(pid, run = execFile) {
  try {
    if (process.platform === 'linux') {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const close = stat.lastIndexOf(')');
      if (close === -1) return '';
      return stat.slice(close + 2).trim().split(/\s+/)[19] || '';
    }
    if (process.platform === 'win32') {
      return await windowsProcessStartTime(pid, run, execFile, execTimed);
    }
    return (await execTimed('ps', ['-p', String(pid), '-o', 'lstart='], 2000, run)).trim();
  } catch {
    return '';
  }
}

function quoteWindowsCommand(command) {
  const value = String(command).trim();
  if (!value) {
    return command;
  }
  if (value.startsWith('"') && value.endsWith('"')) {
    return value;
  }
  if (/[\s&()^<>|]/.test(value)) {
    return `"${value.replace(/"/g, '')}"`;
  }
  return value;
}

/**
 * Spawn plan for the harness child. Windows `.cmd`/`.bat` shims need
 * `shell: true`, and under a shell Node joins the args verbatim — an
 * unquoted path with spaces (overlay files live under `AppData\Roaming\…`)
 * would split into separate tokens, so every whitespace-bearing arg gets the
 * same quoting as the command.
 * @param {string} command
 * @param {string[]} args
 * @param {boolean} [isWin]
 * @returns {{ command: string, args: string[], shell: boolean }}
 */
function harnessSpawnPlan(command, args, isWin = process.platform === 'win32') {
  const needsShell = isWin && /\.(cmd|bat)$/i.test(command);
  if (!needsShell) {
    return { command, args, shell: false };
  }
  return {
    command: quoteWindowsCommand(command),
    args: args.map(quoteWindowsCommand),
    shell: true,
  };
}

function spawnHarness(command, args, options) {
  const plan = harnessSpawnPlan(command, args);
  const child = spawn(plan.command, plan.args, {
    ...options,
    windowsHide: true,
    shell: plan.shell,
    // POSIX group leader so killProcessTree can reach harness descendants.
    ...spawnTreeOptions(),
  });
  // The piped stdin is the harness host's parent lifeline
  // (src/main/parent-lifeline.mjs) plus the internal secret channel (#427):
  // source-launch hosts get the control tokens as `<name> <value>` lines and
  // an end marker, then the pipe stays held open, never ended, so a dead
  // desktop still closes it. A broken pipe must not surface as an unhandled
  // 'error' event here.
  child.stdin?.on('error', () => {});
  return child;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Host usable for TCP connects / fetch / BrowserView loads. Wildcard binds
 * (`0.0.0.0`, `::`) accept connections on loopback but are not themselves
 * connectable targets on every platform (Windows rejects them outright).
 */
function connectHost(host) {
  const value = String(host || '').trim().replace(/^\[|\]$/g, '');
  if (!value || value === '0.0.0.0' || value === '::' || value === '*') {
    return '127.0.0.1';
  }
  return value;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Readiness-line matcher for `dsh web: <url>`. The harness prints the
 * loopback URL today, but an externally installed dsh may echo the configured
 * host, so the pattern accepts loopback, localhost, the configured host, and
 * its connectable form instead of hardcoding `127.0.0.1|localhost` (L-2).
 */
function readyUrlPattern(host) {
  const hosts = new Set(['127.0.0.1', 'localhost']);
  const configured = String(host || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (configured) {
    // IPv6 literals appear bracketed inside URLs.
    hosts.add(configured.includes(':') ? `[${configured}]` : configured);
  }
  hosts.add(connectHost(host).toLowerCase());
  const alternatives = [...hosts].map(escapeRegExp).join('|');
  return new RegExp(`dsh web:\\s*(https?:\\/\\/(?:${alternatives}):\\d+(?:\\/[^\\s]*)?)`, 'i');
}

function isPortInUse(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (used) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(used);
    };
    socket.setTimeout(400, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * Whether this process can actually LISTEN on host:port. Windows reserves
 * dynamic TCP port blocks (Hyper-V / WinNAT, e.g. 2989-3088) that hold no
 * listener: the connect probe above calls such a port "free" while any real
 * bind dies with EACCES. Ports already held by someone also fail here
 * (EADDRINUSE), so a `true` result means "free AND bindable by us".
 */
function bindPortStatus(host, port, timeoutMs = 600) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    let settled = false;
    const done = (status) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      server.removeAllListeners();
      server.close(() => {});
      resolve(status);
    };
    const timer = setTimeout(() => done({ ok: false, errorCode: 'TIMEOUT' }), timeoutMs);
    server.once('error', (error) => done({
      ok: false,
      errorCode: error?.code || 'UNKNOWN',
    }));
    server.once('listening', () => done({ ok: true, errorCode: null }));
    const bindOn = String(host || '').trim().replace(/^\[|\]$/g, '') || undefined;
    try {
      server.listen({ host: bindOn, port });
    } catch {
      done({ ok: false, errorCode: 'UNKNOWN' });
    }
  });
}

function canBindPort(host, port, timeoutMs = 600) {
  return bindPortStatus(host, port, timeoutMs).then((status) => status.ok);
}

function bindFailure(status) {
  const code = status?.errorCode;
  return code && code !== 'EACCES' && code !== 'EADDRINUSE' && code !== 'TIMEOUT';
}

function throwBindFailure(host, port, status) {
  if (!bindFailure(status)) {
    return;
  }
  const error = new Error(`无法监听 ${host || '*'}:${port}（${status.errorCode}）`);
  error.code = status.errorCode;
  throw error;
}

async function findFreePort(host, startPort, deps = {}) {
  const bindable = deps.bindable || ((bindOn, port) => canBindPort(bindOn, port));
  const bindStatus = deps.bindableStatus || ((bindOn, port) => bindPortStatus(bindOn, port));
  const probeHost = connectHost(host);
  const begin = Number(startPort) || 3080;
  for (let port = begin; port < begin + PORT_SCAN_RANGE; port += 1) {
    if (await isPortInUse(probeHost, port)) {
      continue;
    }
    const status = deps.bindable
      ? { ok: await bindable(host, port), errorCode: null }
      : await bindStatus(host, port);
    throwBindFailure(host, port, status);
    if (status.ok) {
      return port;
    }
  }
  throw new Error(`从 ${begin} 起连续 ${PORT_SCAN_RANGE} 个端口都不可用（被占用或被系统保留）`);
}

async function probePort(host, port) {
  const probeHost = connectHost(host);
  const inUse = await isPortInUse(probeHost, port);
  if (!inUse) {
    return { host: probeHost, port, inUse: false, httpReady: false };
  }
  const baseUrl = `http://${probeHost}:${port}`;
  let httpReady = false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);
    const response = await fetch(baseUrl, { signal: controller.signal });
    clearTimeout(timer);
    httpReady = response.ok;
  } catch {
    httpReady = false;
  }
  return { host: probeHost, port, inUse: true, httpReady, baseUrl };
}

/**
 * Make `port` ours for this GUI process. Only a leftover confirmed by our own
 * pid file — matching recorded process start time AND passing the node/dsh
 * image-name guard — may be stopped; any other listener (including a pid
 * file whose recorded identity cannot be confirmed, e.g. a legacy bare-pid
 * file or a recycled PID) belongs to someone else, so we hop to the next
 * free port instead of killing it.
 */
async function ensureOwnedPort(host, wantedPort, log = () => {}, deps = {}) {
  const bindable = deps.bindable || ((bindOn, port) => canBindPort(bindOn, port));
  const bindStatus = deps.bindableStatus || ((bindOn, port) => bindPortStatus(bindOn, port));
  const readPid = deps.readPidFile || readPidFile;
  const alive = deps.processAlive || processAlive;
  const startTimeOf = deps.processStartTime || processStartTime;
  const safeToKill = deps.isSafeToKill || isSafeToKill;
  const stopTree = deps.killTree || killTree;
  const clearPid = deps.clearPidFile || clearPidFile;
  const wait = deps.sleep || sleep;
  const wanted = Number(wantedPort) || 3080;
  // No listener ≠ usable: a Windows-excluded port passes the connect probe
  // but kills the harness on bind (EACCES), so confirm bindability too.
  const takeIfBindable = async () => {
    const status = deps.bindable
      ? { ok: await bindable(host, wanted), errorCode: null }
      : await bindStatus(host, wanted);
    throwBindFailure(host, wanted, status);
    if (status.ok) {
      log(`端口 ${wanted} 空闲`);
      return wanted;
    }
    const next = await findFreePort(host, wanted + 1, deps);
    log(`端口 ${wanted} 被系统保留或无权监听，改用 ${next}`);
    return next;
  };
  let probe = await probePort(host, wanted);
  if (!probe.inUse) {
    clearPid();
    return takeIfBindable();
  }

  const previous = readPid();
  const previousPid = pidFilePid(previous);
  // PIDs get reused: a bare "pid alive + named node/dsh" check can point at the
  // user's own node process. The v2 record's startTime must match what the OS
  // reports today; a legacy pid-only file is unconfirmable by definition.
  let confirmed = false;
  if (previousPid && previous && previous.startTime && alive(previousPid)) {
    const current = await startTimeOf(previousPid);
    confirmed = sameProcessStartTime(current, previous.startTime);
  }
  const killContext = pidFileShellContext(previous);
  if (previousPid && confirmed && await safeToKill(previousPid, killContext)) {
    log(`停止上次残留的 dsh（pid ${previousPid}，端口 ${previous.port || wanted}）`);
    await stopTree(previousPid, killContext);
    await wait(400);
    probe = await probePort(host, wanted);
    if (!probe.inUse) {
      clearPid();
      return takeIfBindable();
    }
  } else if (previousPid && alive(previousPid)) {
    log(`端口 ${wanted} 被占用：pid 文件指向 pid ${previousPid}，但无法确认它是上次残留的 dsh（进程启动时间不一致或文件为旧格式），改用其他端口`);
  }
  clearPid();

  const next = await findFreePort(host, wanted + 1, deps);
  log(`端口 ${wanted} 被其他程序占用，改用 ${next}`);
  return next;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function cancelledError(message = '启动已取消') {
  const error = new Error(message);
  error.code = 'DSH_CANCELLED';
  return error;
}

/** @param {Promise<unknown>} promise @param {AbortSignal} signal @param {() => boolean} isCurrent @param {() => Error} makeCancelled */
async function awaitWithAbort(promise, signal, isCurrent, makeCancelled) {
  if (!isCurrent() || signal.aborted) throw makeCancelled();
  /** @type {(() => void) | null} */
  let onAbort = null;
  try {
    await Promise.race([
      promise,
      new Promise((_, reject) => {
        onAbort = () => reject(makeCancelled());
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
  if (!isCurrent()) throw makeCancelled();
}

function defaultReadPin() {
  const roots = [path.join(__dirname, '..', '..')];
  try {
    const { projectRoot } = require('./paths');
    roots.unshift(projectRoot());
  } catch {
    // electron is unavailable outside the desktop process
  }
  let lastError;
  for (const root of roots) {
    try {
      return readPin(root);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('vendor/harness-upstream.json is missing');
}

function failureRecord(phase, message, code, signal) {
  return {
    phase,
    message,
    code: code === undefined || code === null ? null : code,
    signal: signal || null,
    occurredAt: new Date().toISOString(),
  };
}

/** @param {DshManager} manager @param {Record<string, any>} options */
function resolveDshDeps(manager, options) {
  const defaults = {
    loadConfig, ensurePackagedHarness, spawnHarness, probeHarnessReady, sleep,
    readPidFile, writePidFile, clearPidFile, killTree, processAlive, processStartTime,
    sourceHarnessStatus, resolveDshBin, resolveNpx, resolveNodeBin,
    missingDesktopForkPackages, readPin: defaultReadPin,
    isReachable: (/** @type {string} */ url, /** @type {any} */ guard) => manager.isReachable(url, guard),
    buildLaunch: manager._defaultBuildLaunch,
    ensureGhosttyAssetsInHarness: (/** @type {string} */ root) => require('../shared/ghostty-assets').ensureGhosttyAssetsInHarness(root),
  };
  /** @type {Record<string, any>} */
  const resolved = {};
  for (const [key, fallback] of Object.entries(defaults)) resolved[key] = options[key] || fallback;
  return resolved;
}

class DshManager extends EventEmitter {
  /**
   * @param {Record<string, any>} [options] 窄依赖注入；不传任何选项时全部使用生产默认实现。
   */
  constructor(options = {}) {
    super();
    this.child = null; this.state = 'idle'; this.logs = []; this.startLogIndex = null;
    this.error = ''; this.failure = null; this.baseUrl = ''; this.sessionCookie = '';
    this.webReady = false; this.attached = false; this.host = '127.0.0.1'; this.port = 3080;
    this.generation = 0; this.inFlight = null; this._stopPromise = null; this._shellPids = new Map();
    this._ensureMagpieRuntime = options.ensureMagpieRuntime;
    this._defaultBuildLaunch = (/** @type {any} */ config) => this.buildLaunch(config);
    this._deps = resolveDshDeps(this, options);
  }

  snapshot() {
    return {
      state: this.state,
      error: this.error,
      baseUrl: this.baseUrl,
      attached: this.attached,
      logs: this.logs.slice(-80),
      failure: this.failure,
    };
  }

  setState(state, extra = {}) {
    this.state = state;
    if (extra.error !== undefined) {
      this.error = extra.error;
    }
    if (extra.baseUrl !== undefined) {
      this.baseUrl = extra.baseUrl;
    }
    if (extra.attached !== undefined) {
      this.attached = extra.attached;
    }
    if (extra.failure !== undefined) {
      this.failure = extra.failure;
    }
    this.emit('state', this.snapshot());
  }

  log(line, source = 'app') {
    const text = String(line).replace(/\s+$/, '');
    if (!text) {
      return;
    }
    const entry = `[${source}] ${text}`;
    this.logs.push(entry);
    if (this.logs.length > LOG_LIMIT) {
      const removed = this.logs.length - LOG_LIMIT;
      this.logs.splice(0, removed);
      if (this.startLogIndex !== null) this.startLogIndex = Math.max(0, this.startLogIndex - removed);
    }
    this.emit('log', entry);
  }

  beginStartLog() {
    this.startLogIndex = this.logs.length;
  }

  currentStartLogs() {
    return this.startLogIndex === null ? [] : this.logs.slice(this.startLogIndex);
  }

  async isReachable(baseUrl, guard) {
    const probed = await this._deps.probeHarnessReady(baseUrl, { fetchImpl: fetch, timeoutMs: 1500 });
    if (typeof guard === 'function' && guard() !== true) {
      return false;
    }
    if (probed.cookie) {
      this.sessionCookie = probed.cookie;
    }
    return probed.ok;
  }

  buildLaunch(config) {
    const host = config.host || '127.0.0.1';
    const port = Number(config.port) || 3080;
    const workspace = config.workspace;
    const nodeBin = this._deps.resolveNodeBin(config);
    const npxBin = this._deps.resolveNpx(nodeBin);
    const source = this._deps.sourceHarnessStatus();
    const args = ['web'];
    if (config.skipUserPlugins === true) {
      args.push('--skip-user-plugins');
    }
    for (const patchFile of Array.isArray(config.patchFiles) ? config.patchFiles : []) {
      if (typeof patchFile === 'string' && patchFile) {
        args.push('--patch', patchFile);
      }
    }
    // Electron owns the page in BrowserView. Official dsh web opens the OS
    // browser unless this invocation opts out.
    args.push('--host', host, '--port', String(port), '--no-open');

    if (source.present) {
      if (!source.installed || !source.built) {
        throw new Error(
          `已集成官方源码（vendor/deepseek-harness），但还没安装依赖或构建。请运行 npm run setup:harness`,
        );
      }
      if (!nodeBin) {
        throw new Error('未找到 Node.js。请安装 Node.js 24.22.3+。');
      }
      if (typeof source.root !== 'string' || !source.root) {
        throw new Error('终端 Ghostty 资源不完整，请运行 npm run setup:harness：缺少 harness 根路径');
      }
      const ghostty = this._deps.ensureGhosttyAssetsInHarness(source.root);
      if (!ghostty || ghostty.ok !== true) {
        const detail = ghostty && ghostty.detail ? String(ghostty.detail) : 'ensure 未返回 ok';
        throw new Error(`终端 Ghostty 资源不完整，请运行 npm run setup:harness：${detail}`);
      }
      const missingForks = this._deps.missingDesktopForkPackages(source.root);
      if (missingForks.length > 0) {
        throw new Error(
          `Harness 运行时缺少桌面组件包：${missingForks.join(', ')}。`
          + '「跳过用户插件」无法修复内置组件缺失——源码运行请执行 npm run setup:harness；'
          + '安装包请重新下载并重装当前版本。',
        );
      }
      return {
        command: nodeBin,
        args: desktopCliArgs(source.bin, args),
        nodeBin,
        kind: 'source',
        host,
        port,
        workspace,
      };
    }

    const dshBin = this._deps.resolveDshBin(config);
    if (dshBin) {
      return {
        command: dshBin,
        args,
        nodeBin,
        kind: 'dsh',
        host,
        port,
        workspace,
      };
    }

    if (!npxBin) {
      throw new Error('未找到 Node.js / npx。请安装 Node.js 24.22.3+ 并确保 npx 在 PATH 中。');
    }

    const pin = this._deps.readPin();
    const npm = pin && pin.npm;
    if (isUnpublishedHarnessNpm(npm)) {
      throw new Error(
        `官方 npm 尚未发布 @deepseek-ai/dsh@${npm}，不能用 npx 回落。请运行 npm run setup:harness 使用 vendor 源码。`,
      );
    }
    return {
      command: npxBin,
      args: ['--yes', `@deepseek-ai/dsh@${npm}`, ...args],
      nodeBin,
      kind: 'npx',
      host,
      port,
      workspace,
    };
  }

  spawnEnv(config, nodeBin) {
    const extras = [];
    if (process.env.APPDATA) {
      extras.push(path.join(process.env.APPDATA, 'npm'));
    }
    if (nodeBin) {
      extras.push(path.dirname(nodeBin));
    }
    let root = null;
    try {
      root = harnessRoot();
      extras.push(path.join(root, 'node_modules', '.bin'));
    } catch {
      // app not ready
    }
    const env = childSpawnEnv(config, { extras });
    env.npm_config_yes = 'true';
    if (root) {
      env.DSH_HARNESS_ROOT = root;
    }
    Object.assign(env, desktopInstallEnv());
    // Default rows precede user patches so plugin management can configure and disable them.
    delete env.DSHD_PROFILE_DEFAULT_PATCH;
    // A base-layer row keeps its settings writable beneath profile and home overrides.
    env.DSHD_DEEPSEEK_TOOLS_ENABLED = '1';
    if (config.defaultPatchFile) env.DSHD_PROFILE_DEFAULT_PATCH = config.defaultPatchFile;
    // Carrier declaration for Office rows in any profile layer that reads it;
    // the desktop overlay already carries absolute paths, so a missing
    // payload simply leaves this unset.
    Object.assign(env, officeRuntimeEnv());
    env.DSHD_WHALE_UI_ENABLED = '1';
    env.DSHD_WHALE_UI_HOST = require('./whale-ui-host').whaleUiHostFile();
    env.DSHD_PARENT_PID = String(process.pid);
    delete env.DSHD_SCHEDULE_ENABLED;
    if (config.scheduleEnabled !== false && !(config.disabledPlugins || []).includes('@deepseek-ai/dsh-schedule')) env.DSHD_SCHEDULE_ENABLED = '1';
    return env;
  }

  attachOutput(child) {
    const pattern = readyUrlPattern(this.host);
    const onLine = (line) => {
      this.log(line, 'dsh');
      const match = line.match(pattern);
      if (!match) return;
      // Wildcard hosts in the announced URL are bind targets, not connect
      // targets: rewrite them so reachability checks and the BrowserView
      // load use a connectable address.
      const url = new URL(match[1]);
      url.hostname = connectHost(url.hostname);
      this.baseUrl = url.toString().replace(/\/$/, '');
      this.webReady = true;
      this._readyWaker?.();
    };
    attachLineStream(child.stdout, onLine);
    attachLineStream(child.stderr, onLine);
  }

  /**
   * 单飞入口：已有 in-flight start 时直接复用；ready 且子进程存活时直接返回。
   */
  async start(options = {}) {
    if (this.inFlight) {
      return this.inFlight;
    }
    if (this.state === 'ready' && this.child && this.child.exitCode === null) {
      return this.baseUrl;
    }
    const run = this._start(options);
    this.inFlight = run;
    try {
      return await run;
    } finally {
      if (this.inFlight === run) {
        this.inFlight = null;
      }
    }
  }

  async _start(options = {}) {
    const gen = ++this.generation;
    const isCurrent = () => gen === this.generation;
    if (this._stopPromise) {
      // 与 stop 重叠：等 stop 收尾后再启动，避免互相踩踏
      await this._stopPromise;
      if (!isCurrent()) throw cancelledError();
    }
    // The controller opens the boundary before preparation; direct starts
    // open it here. Keep the full history for diagnostics, not attribution.
    if (this.state !== 'starting') this.beginStartLog();

    if (this.child) {
      const leftoverChild = this.child;
      const leftover = leftoverChild.pid;
      this.log(`清理残留 dsh 进程（pid ${leftover}）`);
      await this._stopOwnedProcess(leftover, { directChild: true });
      if (this.child === leftoverChild) this.child = null;
      this._clearPidFile();
      await this._sleep(300);
      if (!isCurrent()) {
        throw cancelledError();
      }
    }

    // A start may carry the one config snapshot its caller read, so the port,
    // workspace, plugin switches, and CLI flags all come from the same read
    // even if a Settings save lands while the child is being prepared.
    const config = options.configSnapshot || this._loadConfig();
    if (!config.workspace || !fs.existsSync(config.workspace)) {
      throw new Error(`工作区不存在：${config.workspace || '(空)'}`);
    }

    const preparedHarnessRoot = await this._prepareStartRuntime(isCurrent);

    options = await applyPreparedPluginOverlays(options, { harnessRoot: preparedHarnessRoot, isCurrent, cancelledError });
    const launchPrepStart = Date.now();
    const port = Number(options.port) || Number(config.port) || 3080;
    const launch = await this._buildLaunchAsync({ ...config, ...options, port });
    await yieldIfSlow(launchPrepStart);
    if (!isCurrent()) throw cancelledError();
    const expectedUrl = `http://${connectHost(launch.host)}:${launch.port}`;
    this.host = launch.host;
    this.port = launch.port;
    this.error = '';
    this.attached = false;
    this.webReady = false;
    this.sessionCookie = '';
    this.setState('starting', { baseUrl: expectedUrl, attached: false, failure: null });
    this.log(`工作区 ${config.workspace}`);
    this.log(`启动本机服务 ${expectedUrl}`);

    if (launch.kind === 'source') {
      this.log(`从官方源码启动 ${launch.args[0]}`);
    } else if (launch.kind === 'dsh') {
      this.log(`启动 ${launch.command}`);
    } else {
      this.log('通过 npx 启动 @deepseek-ai/dsh（首次会下载运行时）');
    }

    const readiness = deferred();
    let child = null;
    try {
      const env = this.spawnEnv({ ...config, defaultPatchFile: options.defaultPatchFile }, launch.nodeBin);
      this.log(`子进程 DSH_HOME ${env.DSH_HOME}`);
      // Internal control tokens never ride env (#427): the runner reads them
      // from the stdin secret channel into process-local memory. The flag
      // declares the contract only to the source-launch runner — external
      // `dsh`/`npx` binaries cannot consume the channel, so their plugin-side
      // internal routes stay closed (fail closed, never an env fallback).
      const stdinSecrets = launch.kind === 'source';
      if (stdinSecrets) {
        env[INTERNAL_SECRETS_ENV] = '1';
      }
      if (!isCurrent()) throw cancelledError();
      child = this._spawnHarness(launch.command, launch.args, {
        cwd: config.workspace,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.child = child;
      if (stdinSecrets) {
        try {
          passSecretToChild(child, 'DSH_DESKTOP_INSTALL_TOKEN', desktopInstallToken());
          passSecretToChild(child, 'DSHD_TASK_CONTROL_TOKEN', taskControlToken());
          passSecretToChild(child, 'DSHD_PLATFORM_TOKEN', platformToken());
          child.stdin.write(`${INTERNAL_SECRETS_END}\n`);
        } catch (error) {
          // A child that died before reading reports the real failure through
          // the readiness path; the token lines are then simply unconsumed.
          this.log(`内部令牌下发失败：${error && error.message ? error.message : error}`, 'error');
        }
      }
      this.attachOutput(child);
      // Listeners first: a spawn error or early exit can fire while the start
      // time is being read (PowerShell on Windows is slow) and must not be lost.
      let childEnded = false;
      child.on('error', (error) => { childEnded = true; this._onChildError(gen, child, error, readiness); });
      child.on('exit', (code, signal) => { childEnded = true; this._onChildExit(gen, child, code, signal, readiness); });
      const spawned = child;
      const isShell = trackManagedShell(this._shellPids, spawned, launch.command);
      let pidRecordError = null;
      const pidRecorded = spawned.pid
        ? Promise.resolve().then(() => this._processStartTime(spawned.pid)).then((startTime) => {
          if (!childEnded && isCurrent() && this.child === spawned) {
            this._writePidFile(spawned.pid, launch.port, startTime, isShell);
          }
        }).catch((error) => { pidRecordError = error; })
        : Promise.resolve();
      this.waitUntilReady(expectedUrl, child, gen).then(
        (url) => readiness.resolve(url),
        (error) => readiness.reject(error),
      );
      const url = await readiness.promise;
      await pidRecorded;
      if (pidRecordError) throw pidRecordError;
      if (!isCurrent()) throw cancelledError();
      this.setState('ready', { baseUrl: url, attached: false, failure: null });
      this.log(`Web UI 就绪 ${url}`);
      return url;
    } catch (error) {
      if (!isCurrent()) {
        // 本代已被 stop/restart 取消：状态由 stop 收尾为 idle，这里绝不改写
        throw error;
      }
      const pid = (child || this.child)?.pid;
      if (!this.failure) {
        const message = error && error.message ? error.message : String(error);
        this.error = message;
        this.log(message, 'error');
        this.setState('error', {
          error: message,
          failure: failureRecord('startup', message, null, null),
        });
      }
      if (pid) {
        await this._stopOwnedProcess(pid, child && pid === child.pid ? { directChild: true } : undefined);
      }
      if (this.child === child) this.child = null;
      this._clearPidFile();
      throw error;
    }
  }

  /** 当前代 child 的 error 事件：立即失败，保留真实错误，不等超时。 */
  _onChildError(gen, child, error, readiness) {
    if (gen !== this.generation || this.child !== child) {
      return; // 旧 child 或已失效 generation 的事件，一律无效
    }
    const message = error && error.message ? error.message : String(error);
    if (!child.pid || child.exitCode !== null || child.signalCode) {
      this.child = null;
      this._clearPidFile();
    }
    this.error = message;
    this.log(message, 'error');
    const phase = this.state === 'ready' ? 'runtime' : 'startup';
    const failure = failureRecord(phase, message, null, null);
    this.setState('error', { error: message, failure });
    this._readyWaker?.();
    readiness.reject(error instanceof Error ? error : new Error(message));
  }

  /** 当前代 child 的 exit 事件：就绪前立即失败；就绪后记录 runtime failure；同时清 PID。 */
  _onChildExit(gen, child, code, signal, readiness) {
    if (gen !== this.generation || this.child !== child) {
      return; // 旧 child 或已失效 generation 的事件，一律无效
    }
    this.child = null;
    this._clearPidFile();
    if (this.state === 'stopping' || this.state === 'idle') {
      return; // stop 主动结束，状态由 stop() 收尾
    }
    if (this.state === 'error' && this.failure) {
      return; // The first child error remains the cause; exit only releases ownership.
    }
    const message = `dsh 进程结束（code ${code ?? 'null'}, signal ${signal || 'none'}）`;
    const phase = this.state === 'ready' ? 'runtime' : 'startup';
    const failure = failureRecord(phase, message, code, signal);
    this.error = message;
    this.log(message, 'error');
    this.setState('error', { error: message, failure });
    if (phase === 'startup') {
      this._readyWaker?.();
      readiness.reject(new Error(message));
    }
  }

  /**
   * 就绪轮询：每一轮都校验 generation 与 child 身份；被 stop 取消时抛 DSH_CANCELLED。
   * 启动期失败由 error/exit 处理器即时 reject readiness，这里负责正常就绪与超时。
   */
  async waitUntilReady(baseUrl, child, gen) {
    const started = Date.now();
    while (true) {
      if (gen !== this.generation || this.child !== child) throw cancelledError();
      if (child.exitCode !== null) throw new Error(this.error || `dsh 已退出（code ${child.exitCode}）`);
      const target = this.baseUrl || baseUrl;
      const stillCurrent = () => gen === this.generation && this.child === child;
      if (this.webReady && await this._isReachable(target, stillCurrent)) {
        // 注入的探活实现可能忽略 guard：发布 URL 前必须再次校验代际与 child。
        if (!stillCurrent()) throw cancelledError();
        this.baseUrl = target;
        return target;
      }
      if (Date.now() - started >= READY_TIMEOUT_MS) {
        throw new Error('启动超时。若本机已安装 dsh，检查端口占用；否则确认 npx 能运行 @deepseek-ai/dsh。');
      }
      await this._sleepUntilReady(400);
    }
  }

  /** @param {number} ms */
  _sleepUntilReady(ms) {
    if (this.webReady) return this._sleep(ms);
    return new Promise((resolve) => {
      const done = () => { if (this._readyWaker === done) this._readyWaker = null; resolve(undefined); };
      this._readyWaker = done;
      Promise.resolve(this._sleep(ms)).then(done, done);
    });
  }

  async stop() {
    // Every stop request also cancels a start queued behind an earlier stop.
    this.generation += 1;
    this._readyWaker?.();
    this.preparationAbort?.abort();
    this.inFlight = null;
    if (this._stopPromise) {
      return this._stopPromise;
    }
    const run = this._doStop();
    this._stopPromise = run;
    try {
      await run;
    } finally {
      if (this._stopPromise === run) {
        this._stopPromise = null;
      }
    }
  }

  async _resolvePidFileTarget() {
    const entry = this._readPidFile();
    const pid = pidFilePid(entry);
    if (!pid) return null;
    if (entry?.startTime && processAlive(pid) && sameProcessStartTime(await this._processStartTime(pid), entry.startTime)) return { pid, context: pidFileShellContext(entry) };
    if (processAlive(pid)) this.log(`跳过停止残留 pid ${pid}：进程启动时间无法确认一致`);
    return null;
  }
  /** @param {() => boolean} isCurrent */
  async _prepareStartRuntime(isCurrent) {
    const magpieReady = (async () => {
      try { await (this._ensureMagpieRuntime || ensureMagpieRuntime)(); }
      catch (error) { if (isCurrent()) this.log(`Magpie 不可用：${error.message}`, 'app'); }
    })();
    if (!isCurrent()) throw cancelledError();
    const preparationAbort = new AbortController();
    this.preparationAbort = preparationAbort;
    try {
      const root = await this._ensurePackagedHarness((/** @type {string} */ line) => { if (isCurrent()) this.log(line); }, { signal: preparationAbort.signal });
      await awaitWithAbort(magpieReady, preparationAbort.signal, isCurrent, cancelledError);
      return root;
    } catch (error) {
      if (!isCurrent() || error?.code === 'DSH_CANCELLED') throw isCurrent() ? error : cancelledError();
      throw new Error(`准备运行时失败：${error.message}`);
    } finally {
      if (this.preparationAbort === preparationAbort) this.preparationAbort = null;
    }
  }

  async _doStop() {
    this.attached = false;
    const child = this.child;
    const target = child?.pid ? { pid: child.pid, context: { directChild: true } } : await this._resolvePidFileTarget();
    try {
      if (target) {
        this.setState('stopping', { error: '' });
        this.log(`停止 dsh（pid ${target.pid}）`);
        let stopContext = /** @type {any} */ (target.context);
        if (child && process.platform !== 'win32') {
          const safeBeforeTerm = await isSafeToKill(target.pid, undefined, stopContext);
          const exited = new Promise((r) => { child.once?.('exit', r); });
          try { child.kill('SIGTERM'); } catch { /* Tree cleanup below owns the stop result. */ }
          await Promise.race([exited, this._sleep(800)]);
          if (safeBeforeTerm) stopContext = { ...(stopContext || {}), preverifiedGroup: true };
        }
        await this._stopOwnedProcess(target.pid, stopContext);
      }
    } catch (error) {
      const message = error?.message || String(error);
      this.log(message, 'error');
      if (target && !this._processAlive(target.pid)) return this._finishIdleStop(child);
      this.setState('error', { error: message, failure: failureRecord('stop', message, null, null) });
      throw error;
    }
    this._finishIdleStop(child);
  }
  _finishIdleStop(/** @type {any} */ child) {
    if (this.child === child) this.child = null;
    this._clearPidFile();
    this.baseUrl = '';
    this.webReady = false;
    this.sessionCookie = '';
    if (this.state !== 'idle') this.setState('idle', { error: '', failure: null });
  }
  async restart() { await this.stop(); await this._sleep(50); return this.start(); }

  _loadConfig() { return this._deps.loadConfig(); }
  _ensurePackagedHarness(log, options) { return this._deps.ensurePackagedHarness(log, options); }
  _spawnHarness(command, args, options) { return this._deps.spawnHarness(command, args, options); }
  _isReachable(url, guard) { return this._deps.isReachable(url, guard); }
  _sleep(ms) { return this._deps.sleep(ms); }
  _readPidFile() { return this._deps.readPidFile(); }
  _writePidFile(pid, port, startTime, shell) { return this._deps.writePidFile(pid, port, startTime, shell); }
  /** @param {number} pid */
  _processAlive(pid) { return this._deps.processAlive(pid); }
  _processStartTime(pid) { return this._deps.processStartTime(pid); }
  _clearPidFile() { return this._deps.clearPidFile(); }
  _killTree(pid, context) { return this._deps.killTree(pid, context); }
  async _stopOwnedProcess(pid, contextOverride) {
    const baseContext = managedShellStopContext(this._shellPids, pid);
    const context = contextOverride ? { ...(baseContext || {}), ...contextOverride } : baseContext;
    const stopped = await this._killTree(pid, context);
    if (stopped === false && this._processAlive(pid)) {
      const error = new Error(`无法安全停止 dsh 进程（pid ${pid}），进程身份未通过检查`);
      error.code = 'DSH_STOP_FAILED';
      throw error;
    }
  }
  _buildLaunch(config) { return this._deps.buildLaunch(config); }
  async _buildLaunchAsync(config) {
    if (this._deps.buildLaunch !== this._defaultBuildLaunch) return this._deps.buildLaunch(config);
    const source = this._deps.sourceHarnessStatus();
    if (!source.present) {
      if (this._deps.resolveDshBin === resolveDshBin) await whichAllAsync(process.platform === 'win32' ? 'dsh.cmd' : 'dsh');
      return this.buildLaunch(config);
    }
    if (this._deps.resolveNodeBin === resolveNodeBin) await whichAllAsync(process.platform === 'win32' ? 'node.exe' : 'node');
    if (this._deps.missingDesktopForkPackages !== missingDesktopForkPackages) return this.buildLaunch(config);
    const prechecked = await missingDesktopForkPackagesAsync(source.root);
    const originalForks = this._deps.missingDesktopForkPackages;
    this._deps.missingDesktopForkPackages = () => prechecked;
    try { return this.buildLaunch(config); } finally { this._deps.missingDesktopForkPackages = originalForks; }
  }
}

module.exports = {
  isSafeToKill,
  processImageName,
  killTree,
  DshManager,
  parsePidFile,
  processStartTime,
  resolveNodeBin,
  resolveDshBin,
  sourceHarnessStatus,
  missingDesktopForkPackages,
  probePort,
  findFreePort,
  ensureOwnedPort,
  canBindPort,
  connectHost,
  readyUrlPattern,
  harnessSpawnPlan,
};
