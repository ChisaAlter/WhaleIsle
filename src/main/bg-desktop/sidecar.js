'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { killProcessTree } = require('../../shared/process-tree');
const { createLineDecoder, formatSidecarCommand, parseSidecarLine } = require('./protocol');

const HOST_FILENAME = 'whale-bg-desktop-host.exe';

/**
 * Resolve the path to the first-party Windows background desktop host binary.
 * @param {{ isPackaged?: boolean, resourcesPath?: string, projectRoot?: string }} [options]
 * @returns {string}
 */
function resolveBgDesktopHostPath({
  isPackaged = false,
  resourcesPath = /** @type {NodeJS.Process & { resourcesPath?: string }} */ (process).resourcesPath || '',
  projectRoot = path.resolve(__dirname, '..', '..', '..'),
} = {}) {
  return isPackaged
    ? path.join(resourcesPath, HOST_FILENAME)
    : path.join(projectRoot, 'build', HOST_FILENAME);
}

/**
 * Run a one-shot sidecar command and parse the JSON payload from stdout.
 * @param {any} execFileImpl
 * @param {string} executable
 * @param {string[]} args
 * @param {number} timeoutMs
 * @returns {Promise<{ ok: boolean, exitCode: number, data: Record<string, any> | null, stderr: string, error?: string }>}
 */
function execSidecarJson(execFileImpl, executable, args, timeoutMs) {
  return new Promise((resolve) => {
    execFileImpl(
      executable,
      args,
      { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (/** @type {any} */ error, /** @type {string} */ stdout, /** @type {string} */ stderr) => {
        const text = typeof stdout === 'string' ? stdout.trim() : '';
        let parsed = null;
        if (text) {
          try {
            parsed = JSON.parse(text);
          } catch {
            // Fall back to line-by-line scan if extra text appeared before JSON.
            const lines = text.split(/\r?\n/).reverse();
            for (const line of lines) {
              const candidate = parseSidecarLine(line);
              if (candidate) {
                parsed = candidate;
                break;
              }
            }
          }
        }
        const exitCode = error && typeof /** @type {any} */ (error).code === 'number'
          ? Number(/** @type {any} */ (error).code)
          : (error ? 1 : 0);
        resolve({
          ok: !error && parsed !== null,
          exitCode,
          data: parsed,
          stderr: typeof stderr === 'string' ? stderr.trim() : '',
          ...(error ? { error: error.message || String(error) } : {}),
        });
      },
    );
  });
}

/**
 * Create the native sidecar process adapter.
 * @param {object} [options]
 * @param {string} [options.executablePath]
 * @param {string} [options.stateBackupPath]
 * @param {string} [options.platform]
 * @param {number} [options.parentPid]
 * @param {any} [options.execFileImpl]
 * @param {any} [options.spawnImpl]
 * @param {(pid: number, opts?: Record<string, any>) => Promise<boolean>} [options.killTreeImpl]
 * @param {(file: string) => boolean} [options.existsSyncImpl]
 * @param {(file: string) => void} [options.mkdirParentImpl]
 */
function createBgDesktopSidecar(options = {}) {
  const executablePath = options.executablePath || resolveBgDesktopHostPath();
  const stateBackupPath = options.stateBackupPath || '';
  const platform = options.platform || process.platform;
  const parentPid = Number.isInteger(options.parentPid) ? Number(options.parentPid) : process.pid;
  const execFileImpl = options.execFileImpl || execFile;
  const spawnImpl = options.spawnImpl || spawn;
  const killTreeImpl = options.killTreeImpl || killProcessTree;
  const existsSyncImpl = options.existsSyncImpl || fs.existsSync;
  const mkdirParentImpl = options.mkdirParentImpl || ((file) => {
    if (file) fs.mkdirSync(path.dirname(file), { recursive: true });
  });

  function isAvailable() {
    return platform === 'win32' && Boolean(executablePath) && existsSyncImpl(executablePath);
  }

  async function precheck() {
    if (!isAvailable()) {
      return { ok: false, exitCode: 1, data: null, stderr: '', error: 'Sidecar binary unavailable' };
    }
    return execSidecarJson(execFileImpl, executablePath, ['precheck'], 10_000);
  }

  /** @param {{ allowTsConnections?: boolean, suppressMinimized?: boolean }} [opts] */
  async function enable(opts = {}) {
    if (!isAvailable()) {
      return { ok: false, exitCode: 1, data: null, stderr: '', error: 'Sidecar binary unavailable' };
    }
    if (!stateBackupPath) {
      return { ok: false, exitCode: 2, data: null, stderr: '', error: 'stateBackupPath is required' };
    }
    mkdirParentImpl(stateBackupPath);
    const args = ['enable', '--state-file', stateBackupPath];
    if (opts.allowTsConnections) args.push('--allow-ts-connections');
    if (opts.suppressMinimized) args.push('--suppress-minimized');
    return execSidecarJson(execFileImpl, executablePath, args, 120_000);
  }

  async function restore() {
    if (!isAvailable()) {
      return { ok: false, exitCode: 1, data: null, stderr: '', error: 'Sidecar binary unavailable' };
    }
    if (!stateBackupPath) {
      return { ok: false, exitCode: 2, data: null, stderr: '', error: 'stateBackupPath is required' };
    }
    mkdirParentImpl(stateBackupPath);
    return execSidecarJson(execFileImpl, executablePath, ['restore', '--state-file', stateBackupPath], 120_000);
  }

  /**
   * Spawn the long-lived `serve` sidecar process and stream JSON events.
   * @param {{
   *   authMode: string,
   *   windowMode: string,
   *   width?: number,
   *   height?: number,
   *   onEvent: (event: Record<string, any>) => void,
   *   onStderr?: (line: string) => void,
   *   onExit: (code: number | null, signal: string | null) => void,
   * }} spec
   */
  function spawnServe(spec) {
    const args = [
      'serve',
      `--auth=${spec.authMode}`,
      `--initial-mode=${spec.windowMode}`,
      `--width=${spec.width || 1280}`,
      `--height=${spec.height || 800}`,
      `--parent-pid=${parentPid}`,
    ];
    const child = spawnImpl(executablePath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let exited = false;
    const stdoutDecoder = createLineDecoder((line) => {
      const parsed = parseSidecarLine(line);
      if (parsed) spec.onEvent(parsed);
    });
    const stderrDecoder = createLineDecoder((line) => {
      spec.onStderr?.(line);
    });

    child.stdout?.on('data', (/** @type {Buffer | string} */ chunk) => stdoutDecoder.push(chunk));
    child.stderr?.on('data', (/** @type {Buffer | string} */ chunk) => stderrDecoder.push(chunk));
    child.on('exit', (/** @type {number | null} */ code, /** @type {string | null} */ signal) => {
      exited = true;
      stdoutDecoder.flush();
      stderrDecoder.flush();
      spec.onExit(code, signal);
    });
    child.on('error', (/** @type {Error} */ err) => {
      if (exited) return;
      exited = true;
      spec.onEvent({ event: 'error', code: 'SPAWN_FAILED', message: err.message });
      spec.onExit(1, null);
    });

    return {
      pid: child.pid || 0,
      /** @param {{ cmd: string, mode?: string }} command */
      send(command) {
        if (exited || !child.stdin || child.stdin.destroyed) return false;
        child.stdin.write(formatSidecarCommand(command));
        return true;
      },
      async stop(timeoutMs = 3500) {
        if (exited) return true;
        try {
          if (child.stdin && !child.stdin.destroyed) {
            child.stdin.write(formatSidecarCommand({ cmd: 'quit' }));
          }
        } catch {
          // Ignore write failures while shutting down.
        }
        const closedCleanly = await new Promise((resolve) => {
          if (exited) {
            resolve(true);
            return;
          }
          const timer = setTimeout(() => resolve(false), timeoutMs);
          child.once('exit', () => {
            clearTimeout(timer);
            resolve(true);
          });
        });
        if (!closedCleanly && child.pid) {
          await killTreeImpl(child.pid, { graceMs: 2500 });
        }
        return true;
      },
    };
  }

  return {
    executablePath,
    stateBackupPath,
    isAvailable,
    precheck,
    enable,
    restore,
    spawnServe,
  };
}

module.exports = {
  HOST_FILENAME,
  resolveBgDesktopHostPath,
  createBgDesktopSidecar,
};
