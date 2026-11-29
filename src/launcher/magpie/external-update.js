'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { compareVersions } = require('../components/registry');
const { probeGateway, toLoopbackHostPort } = require('./detect');
const { readJsonSafe } = require('./runtime');

const VERSION_CHECK_TIMEOUT_MS = 5000;
const RESTART_WAIT_MS = 15_000;
const OFFICIAL_BINARY_NAME = /^magpie(?:-(?:cli-)?(?:windows|darwin|linux)-(?:amd64|arm64))?(?:\.exe)?$/i;

/** @param {number} pid @param {NodeJS.Platform} platform @param {Function} runTool */
async function executableForPid(pid, platform, runTool) {
  if (platform === 'linux') return fs.readlink(`/proc/${pid}/exe`);
  if (platform === 'win32') {
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return (await runTool(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      `[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Process -Id ${pid} -ErrorAction Stop).Path`,
    ], { encoding: 'utf8', windowsHide: true, timeout: VERSION_CHECK_TIMEOUT_MS })).trim();
  }
  return (await runTool('/bin/ps', ['-ww', '-p', String(pid), '-o', 'comm='],
    { encoding: 'utf8', timeout: VERSION_CHECK_TIMEOUT_MS })).trim();
}

/** @param {string} exe @param {string} addr @param {(percent: number) => void} onProgress */
function runExternalUpdater(exe, addr, onProgress) {
  return new Promise((resolve, reject) => {
    const child = execFile(exe, ['update', '--addr', addr], { windowsHide: true, encoding: 'utf8' }, (error) => {
      if (error) reject(new Error('Magpie 官方更新器未完成更新。'));
      else resolve(undefined);
    });
    let tail = '';
    child.stderr?.on('data', (chunk) => {
      const lines = (tail + chunk).split('\n');
      tail = lines.pop() || '';
      for (const line of lines) {
        const percent = /^\s*(\d{1,3})%\s+\d+\.\d+\/\d+\.\d+ MB/.exec(line);
        if (percent && Number(percent[1]) <= 100) onProgress(Number(percent[1]));
      }
    });
  });
}

/** @param {any} ctx */
async function resolveExternalExecutable({ gateway, root, configDir, platform, runTool, resolveExecutable }) {
  const listening = readJsonSafe(path.join(configDir, 'gateway.json'));
  if (!Number.isSafeInteger(gateway.pid) || gateway.pid <= 0
    || listening?.pid !== gateway.pid || typeof listening?.addr !== 'string'
    || toLoopbackHostPort(listening.addr) !== gateway.addr) {
    throw new Error('无法确认本机 Magpie 的安装位置，未启动更新。');
  }
  const candidate = await resolveExecutable(gateway.pid, platform, runTool);
  if (!path.isAbsolute(candidate) || !OFFICIAL_BINARY_NAME.test(path.basename(candidate))) {
    throw new Error('当前 Magpie 安装不支持从启动器在线更新。');
  }
  const exe = await fs.realpath(candidate);
  const relative = path.relative(root, exe);
  if (!relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
    throw new Error('当前 Magpie 由启动器托管，未启动外部更新器。');
  }
  return exe;
}

/** @param {any} ctx */
async function updateExternalMagpie(ctx) {
  const {
    gateway, configDir, runTool, report, fetchJson, fetchImpl,
    resolveExternalExecutable: resolveExecutable = executableForPid,
    runExternalUpdater: runUpdater = runExternalUpdater,
    externalRestartWaitMs: restartWaitMs = RESTART_WAIT_MS,
  } = ctx;
  const exe = await resolveExternalExecutable({ ...ctx, resolveExecutable });
  const probe = () => probeGateway(gateway.addr, { fetchJson, fetchImpl });
  if ((await probe())?.pid !== gateway.pid) {
    throw new Error('本机 Magpie 已切换进程，请刷新组件列表后再更新。');
  }

  report('check');
  await runUpdater(exe, gateway.addr, (/** @type {number} */ percent) => report('download', percent));
  const stdout = await runTool(exe, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: VERSION_CHECK_TIMEOUT_MS });
  const version = /^magpie v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)\s*$/m.exec(stdout)?.[1];
  if (!version) throw new Error('无法确认本机 Magpie 的安装版本。');
  if (compareVersions(version, gateway.version) <= 0) {
    return `Magpie 当前更新渠道没有比 v${gateway.version} 更新的版本。`;
  }

  report('wait');
  const deadline = Date.now() + restartWaitMs;
  do {
    const current = await probe();
    if (current && !current.draining && compareVersions(current.version, version) >= 0) return '';
    if (Date.now() >= deadline) break;
    await delay(500);
  } while (Date.now() < deadline);
  return `已安装 Magpie v${version}，尚未检测到网关切换到新版。`;
}

module.exports = { updateExternalMagpie };
