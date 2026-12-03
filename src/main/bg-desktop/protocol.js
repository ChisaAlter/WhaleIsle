'use strict';

const { WINDOW_MODES, AUTH_MODES } = require('./state');

const VALID_WINDOW_MODES = /** @type {Set<string>} */ (new Set(Object.values(WINDOW_MODES)));
const VALID_AUTH_MODES = /** @type {Set<string>} */ (new Set(Object.values(AUTH_MODES)));

/**
 * Parse a single newline-delimited JSON line emitted by the native sidecar.
 * Non-JSON diagnostic lines or malformed strings return null without throwing.
 * @param {string} line
 * @returns {Record<string, any> | null}
 */
function parseSidecarLine(line) {
  if (typeof line !== 'string') return null;
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Create a streaming chunk-to-line decoder for child stdout.
 * @param {(line: string) => void} onLine
 * @returns {{ push: (chunk: Buffer | string) => void, flush: () => void }}
 */
function createLineDecoder(onLine) {
  let buffer = '';
  return {
    push(chunk) {
      buffer += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      let idx = buffer.indexOf('\n');
      while (idx !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (line) onLine(line);
        idx = buffer.indexOf('\n');
      }
    },
    flush() {
      const rest = buffer.replace(/\r$/, '').trim();
      buffer = '';
      if (rest) onLine(rest);
    },
  };
}

/**
 * @param {unknown} val
 * @returns {val is 'hidden' | 'pip' | 'normal' | 'minimized'}
 */
function isWindowMode(val) {
  return typeof val === 'string' && VALID_WINDOW_MODES.has(val);
}

/**
 * @param {unknown} val
 * @returns {val is 'credui' | 'sso' | 'rdp-ui'}
 */
function isAuthMode(val) {
  return typeof val === 'string' && VALID_AUTH_MODES.has(val);
}

/**
 * Serialize a command object sent over stdin to `whale-bg-desktop-host.exe serve`.
 * @param {{ cmd: string, mode?: string }} command
 * @returns {string}
 */
function formatSidecarCommand(command) {
  if (!command || typeof command !== 'object') {
    throw new TypeError('Sidecar command must be an object');
  }
  switch (command.cmd) {
    case 'set_visibility': {
      const mode = isWindowMode(command.mode) ? command.mode : WINDOW_MODES.PIP;
      return `${JSON.stringify({ cmd: 'set_visibility', mode })}\n`;
    }
    case 'focus':
    case 'disconnect':
    case 'quit':
      return `${JSON.stringify({ cmd: command.cmd })}\n`;
    default:
      throw new Error(`Unsupported sidecar command: ${String(command.cmd)}`);
  }
}

/**
 * Validate and normalize renderer/harness IPC command payloads at the system boundary.
 * @param {unknown} payload
 * @returns {{
 *   action: 'precheck' | 'enable' | 'restore' | 'start' | 'stop' | 'set_visibility' | 'focus',
 *   allowTsConnections?: boolean,
 *   suppressMinimized?: boolean,
 *   authMode?: string,
 *   windowMode?: string,
 * }}
 */
function validateBgDesktopCommand(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('Background desktop command must be a plain object');
  }
  const obj = /** @type {Record<string, unknown>} */ (payload);
  const action = obj.action;
  switch (action) {
    case 'precheck':
    case 'restore':
    case 'stop':
    case 'focus':
      return { action };
    case 'enable':
      return {
        action,
        allowTsConnections: obj.allowTsConnections === true,
        suppressMinimized: obj.suppressMinimized === true,
      };
    case 'start': {
      const authMode = isAuthMode(obj.authMode) ? obj.authMode : AUTH_MODES.CREDUI;
      const windowMode = isWindowMode(obj.windowMode) ? obj.windowMode : WINDOW_MODES.PIP;
      return { action, authMode, windowMode };
    }
    case 'set_visibility': {
      if (!isWindowMode(obj.windowMode)) {
        throw new TypeError(`Invalid background desktop window mode: ${String(obj.windowMode)}`);
      }
      return { action, windowMode: obj.windowMode };
    }
    default:
      throw new TypeError(`Unknown background desktop action: ${String(action)}`);
  }
}

module.exports = {
  parseSidecarLine,
  createLineDecoder,
  formatSidecarCommand,
  validateBgDesktopCommand,
};
