'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readProcessStartTimeSync, sameProcessStartTime } = require('../../shared/process-tree');
const { DEFAULT_GATEWAY_PORT } = require('./platform');

const GATEWAY_PROBE_TIMEOUT_MS = 4000;
const HTTP_PROBE_TIMEOUT_MS = 4000;
const CONCURRENCY_PROBE_TIMEOUT_MS = 2500;

/** @param {number} pid */
function defaultIsPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === 'EPERM';
  }
}

/**
 * @param {string} file
 * @returns {any}
 */
function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

const EPHEMERAL_RUNTIME_ENTRIES = new Set([
  'gateway.json',
  'web-page.json',
  'gateway.key',
  'state.json',
  'cache',
  'component.log',
]);

/**
 * Whether `~/.config/magpie` already carries user Magpie config/accounts.
 * Any entry outside known ephemeral runtime markers counts as user data so
 * uninstall never wipes shared or unrecognized files.
 * @param {string} configDir
 * @returns {boolean}
 */
function hasSharedUserConfig(configDir) {
  if (!configDir) return false;
  let entries;
  try {
    entries = fs.readdirSync(configDir);
  } catch {
    return false;
  }
  for (const name of entries) {
    if (!EPHEMERAL_RUNTIME_ENTRIES.has(name) && !name.endsWith('.lock')) {
      return true;
    }
  }
  return false;
}

/**
 * Read `<configDir>/web-page.json` written by Magpie Desktop when Browser access is on.
 * @param {string} configDir
 * @returns {{ port: number, key: string, mode: string, url: string } | null}
 */
function readWebPageAccess(configDir) {
  const raw = readJsonSafe(path.join(configDir, 'web-page.json'));
  const port = Number(raw?.port);
  const key = typeof raw?.key === 'string' ? raw.key.trim() : '';
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || !key) {
    return null;
  }
  return {
    port,
    key,
    mode: typeof raw?.mode === 'string' ? raw.mode : 'local',
    url: `http://127.0.0.1:${port}/?k=${encodeURIComponent(key)}`,
  };
}

/**
 * Resolve deduplicated candidate gateway addresses in priority order:
 * `[gateway.json (when pid absent or alive), settings.json.port, DEFAULT_GATEWAY_PORT]`.
 * @param {string} configDir
 * @param {{ isPidAlive?: (pid: number) => boolean }} [options]
 * @returns {Array<{ addr: string, gatewayFilePid: number | null }>}
 */
function resolveGatewayCandidates(configDir, options = {}) {
  /** @type {Array<{ addr: string, gatewayFilePid: number | null }>} */
  const raw = [];
  const checkAlive = typeof options.isPidAlive === 'function' ? options.isPidAlive : defaultIsPidAlive;
  const gw = readJsonSafe(path.join(configDir, 'gateway.json'));
  if (gw && typeof gw.addr === 'string' && gw.addr.trim()) {
    const pid = Number.isInteger(gw.pid) ? gw.pid : null;
    const pidAlive = pid === null || checkAlive(pid);
    if (pidAlive) {
      raw.push({ addr: gw.addr.trim(), gatewayFilePid: pid });
    }
  }
  const settings = readJsonSafe(path.join(configDir, 'settings.json'));
  const port = Number(settings?.port);
  if (Number.isInteger(port) && port > 0 && port <= 65535) {
    raw.push({ addr: `127.0.0.1:${port}`, gatewayFilePid: null });
  }
  raw.push({ addr: `127.0.0.1:${DEFAULT_GATEWAY_PORT}`, gatewayFilePid: null });

  const seen = new Set();
  /** @type {Array<{ addr: string, gatewayFilePid: number | null }>} */
  const out = [];
  for (const item of raw) {
    let key;
    try {
      key = toLoopbackHostPort(item.addr);
    } catch {
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.length > 0 ? out : [{ addr: `127.0.0.1:${DEFAULT_GATEWAY_PORT}`, gatewayFilePid: null }];
}

/**
 * Resolve primary candidate gateway address from `gateway.json`, `settings.json`, or default 3425.
 * @param {string} configDir
 * @param {{ isPidAlive?: (pid: number) => boolean }} [options]
 * @returns {{ addr: string, gatewayFilePid: number | null }}
 */
function resolveGatewayCandidate(configDir, options = {}) {
  return resolveGatewayCandidates(configDir, options)[0];
}

/**
 * Normalize a listen address such as `0.0.0.0:3425`, `::1`, or `:3425` to loopback connect host.
 * Rejects non-loopback hosts, userinfo, paths, queries, and fragments.
 * @param {string} addr
 * @returns {string}
 */
function toLoopbackHostPort(addr) {
  const raw = String(addr || '').trim();
  if (!raw) return `127.0.0.1:${DEFAULT_GATEWAY_PORT}`;
  const stripped = raw.replace(/^https?:\/\//i, '');
  let normalized = stripped;
  if (stripped === '::1') {
    normalized = '[::1]';
  } else if (stripped === '::') {
    normalized = '127.0.0.1';
  } else if (stripped.startsWith(':')) {
    normalized = `127.0.0.1${stripped}`;
  } else {
    normalized = stripped.replace(/^0\.0\.0\.0(?=:|$)/, '127.0.0.1').replace(/^\[::\](?=:|$)/, '127.0.0.1');
  }
  let parsed;
  try {
    parsed = new URL(`http://${normalized}`);
  } catch {
    throw new Error(`非法 Magpie 网关地址：${raw}`);
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  if (!isLoopback || parsed.username || parsed.password || (parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) {
    throw new Error(`拒绝非回环 Magpie 网关地址：${raw}`);
  }
  const port = parsed.port || String(DEFAULT_GATEWAY_PORT);
  const formattedHost = (host === '::1' || host === '[::1]') ? '[::1]' : host;
  return `${formattedHost}:${port}`;
}

/**
 * @param {string} url
 * @param {(url: string, init?: RequestInit) => Promise<Response>} fetchImpl
 * @param {number} [timeoutMs]
 */
async function defaultFetchJson(url, fetchImpl, timeoutMs = GATEWAY_PROBE_TIMEOUT_MS) {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

/**
 * Race a promise against a hard ceiling so hung custom `fetchJson` doubles cannot stall forever.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} timeoutMs
 * @returns {Promise<T>}
 */
function withTimeoutLimit(promise, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Probe timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();
    Promise.resolve(promise).then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

/**
 * Probe `GET http://<addr>/` to confirm an active Magpie gateway and read its identity.
 * @param {string} addr
 * @param {{ fetchJson?: (url: string, init?: RequestInit) => Promise<any>, fetchImpl?: (url: string, init?: RequestInit) => Promise<Response> }} [options]
 */
async function probeGateway(addr, options = {}) {
  try {
    const target = toLoopbackHostPort(addr);
    const data = await withTimeoutLimit(
      options.fetchJson
        ? options.fetchJson(`http://${target}/`, { signal: AbortSignal.timeout(GATEWAY_PROBE_TIMEOUT_MS) })
        : defaultFetchJson(`http://${target}/`, options.fetchImpl || fetch, GATEWAY_PROBE_TIMEOUT_MS),
      GATEWAY_PROBE_TIMEOUT_MS,
    );
    if (data?.name !== 'magpie') return null;
    return {
      addr: target,
      pid: Number.isInteger(data.pid) ? data.pid : null,
      version: typeof data.version === 'string' ? data.version.replace(/^v/i, '') : '',
      serves: typeof data.serves === 'string' ? data.serves : '',
      draining: Boolean(data.draining),
    };
  } catch {
    return null;
  }
}

/** @param {unknown} value */
function isFiniteNonNegativeNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Probe `GET http://<addr>/v1/magpie/concurrency` for active streams / waiting tool calls.
 * Bounded to 2.5s max; returns `null` when unreachable or invalid.
 * @param {string} addr
 * @param {{ fetchJson?: (url: string, init?: RequestInit) => Promise<any>, fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>, timeoutMs?: number }} [options]
 * @returns {Promise<{ requests: number, waiting: number, tools: number } | null>}
 */
async function probeConcurrency(addr, options = {}) {
  const timeoutMs = Math.min(options.timeoutMs ?? CONCURRENCY_PROBE_TIMEOUT_MS, CONCURRENCY_PROBE_TIMEOUT_MS);
  try {
    const target = toLoopbackHostPort(addr);
    const data = await withTimeoutLimit(
      options.fetchJson
        ? options.fetchJson(`http://${target}/v1/magpie/concurrency`, { signal: AbortSignal.timeout(timeoutMs) })
        : defaultFetchJson(`http://${target}/v1/magpie/concurrency`, options.fetchImpl || fetch, timeoutMs),
      timeoutMs,
    );
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const { requests, waiting, tools } = data;
    if (!isFiniteNonNegativeNumber(requests) || !isFiniteNonNegativeNumber(waiting) || !isFiniteNonNegativeNumber(tools)) {
      return null;
    }
    return { requests, waiting, tools };
  } catch {
    return null;
  }
}

/**
 * Check whether a loopback HTTP endpoint responds.
 * For `/boot.js`, requires `status === 200` and a `javascript` Content-Type to prevent
 * unrelated local SPAs or auth-gated services from triggering false positives.
 * @param {string} url
 * @param {{ fetchImpl?: (url: string, init?: RequestInit) => Promise<Response> }} [options]
 */
async function probeHttpReachable(url, options = {}) {
  const doFetch = options.fetchImpl || fetch;
  try {
    const response = await doFetch(url, { signal: AbortSignal.timeout(HTTP_PROBE_TIMEOUT_MS) });
    let pathname = '';
    try {
      pathname = new URL(url).pathname;
    } catch {
      pathname = '';
    }
    if (pathname.endsWith('/boot.js')) {
      if (response.status !== 200) return false;
      const contentType = response.headers?.get?.('content-type') || '';
      return /javascript/i.test(contentType);
    }
    return (response.status >= 200 && response.status < 400)
      || response.status === 401
      || response.status === 403;
  } catch {
    return false;
  }
}

/**
 * Verify a recorded local process (`managedState` or `companionState`) PID and optional startTime.
 * @param {any} record
 * @param {{ isPidAlive?: (pid: number) => boolean, readProcessStartTime?: (pid: number) => string }} [options]
 */
function isLiveProcessRecord(record, options = {}) {
  if (!record || !Number.isInteger(record.pid) || record.pid <= 0 || !record.webUrl) return false;
  const checkAlive = typeof options.isPidAlive === 'function' ? options.isPidAlive : defaultIsPidAlive;
  if (!checkAlive(record.pid)) return false;
  if (record.startTime) {
    const readStart = typeof options.readProcessStartTime === 'function'
      ? options.readProcessStartTime
      : readProcessStartTimeSync;
    const currentStart = readStart(record.pid);
    if (currentStart && !sameProcessStartTime(currentStart, record.startTime)) {
      return false;
    }
  }
  return true;
}

/**
 * Validate a recorded local process (`managedState` or `companionState`) against OS liveness and `/boot.js`.
 * @param {any} record
 * @param {{ isPidAlive?: (pid: number) => boolean, readProcessStartTime?: (pid: number) => string, probeReachable?: (url: string) => Promise<boolean> }} options
 */
async function verifyWebProcessRecord(record, options) {
  if (!isLiveProcessRecord(record, options)) return null;
  let parsed;
  try {
    parsed = new URL(record.webUrl);
  } catch {
    return null;
  }
  const bootUrl = `${parsed.origin}/boot.js`;
  const probe = options.probeReachable;
  const ok = typeof probe === 'function' ? await probe(bootUrl) : false;
  return ok ? record : null;
}

/**
 * Classify an active external gateway (`external` when its web UI is live, else `external-ui-companion`).
 * @param {string} configDir
 * @param {any} gateway
 * @param {any} liveCompanion
 * @param {(url: string) => Promise<boolean>} probeReachable
 */
async function classifyExternalGateway(configDir, gateway, liveCompanion, probeReachable) {
  const webAccess = readWebPageAccess(configDir);
  if (webAccess && await probeReachable(`http://127.0.0.1:${webAccess.port}/boot.js`)) {
    return {
      ownership: 'external',
      running: true,
      sharedConfig: true,
      gateway,
      webUrl: webAccess.url,
      managedPid: null,
      companionPid: null,
    };
  }
  return {
    ownership: 'external-ui-companion',
    running: true,
    sharedConfig: true,
    gateway,
    webUrl: liveCompanion?.webUrl || '',
    managedPid: null,
    companionPid: liveCompanion?.pid || null,
  };
}

/**
 * Probe candidates sequentially and return the first non-draining live Magpie gateway.
 * @param {Array<{ addr: string }>} candidates
 * @param {any} options
 */
async function probeFirstActiveGateway(candidates, options) {
  for (const candidate of candidates) {
    const probed = await probeGateway(candidate.addr, {
      fetchJson: options.fetchJson,
      fetchImpl: options.fetchImpl,
    });
    if (!probed || probed.draining) continue;
    if (probed.pid && typeof options.isPidAlive === 'function' && !options.isPidAlive(probed.pid)) {
      continue;
    }
    return probed;
  }
  return null;
}

/**
 * Detect which of the four ownership modes currently applies:
 * 1. `external`: another Magpie gateway is running AND its web UI is already reachable.
 * 2. `external-ui-companion`: another Magpie gateway is running without web UI; launcher may run a UI-only companion.
 * 3. `managed-shared-config`: no gateway running, `~/.config/magpie` already exists.
 * 4. `managed`: no gateway running and no pre-existing `~/.config/magpie` (or created by launcher).
 * @param {{
 *   configDir: string,
 *   managedState?: any,
 *   companionState?: any,
 *   installed?: any,
 *   fetchJson?: (url: string, init?: RequestInit) => Promise<any>,
 *   fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>,
 *   isPidAlive?: (pid: number) => boolean,
 *   readProcessStartTime?: (pid: number) => string,
 *   probeReachable?: (url: string) => Promise<boolean>,
 * }} options
 */
async function detectMagpieState(options) {
  const { configDir, managedState, companionState, installed } = options;
  const sharedConfig = hasSharedUserConfig(configDir);
  const ownership = sharedConfig && !installed?.managedOnly ? 'managed-shared-config' : 'managed';
  const probeReachable = options.probeReachable
    || ((url) => probeHttpReachable(url, { fetchImpl: options.fetchImpl }));

  const managedAlive = isLiveProcessRecord(managedState, options);
  const liveManaged = await verifyWebProcessRecord(managedState, {
    isPidAlive: options.isPidAlive,
    readProcessStartTime: options.readProcessStartTime,
    probeReachable,
  });
  const liveCompanion = await verifyWebProcessRecord(companionState, {
    isPidAlive: options.isPidAlive,
    readProcessStartTime: options.readProcessStartTime,
    probeReachable,
  });

  const candidates = resolveGatewayCandidates(configDir, { isPidAlive: options.isPidAlive });
  const gateway = await probeFirstActiveGateway(candidates, options);
  if (gateway) {
    // Never flip a live managed process to `external` just because `/boot.js` was slow or mismatched.
    const ownedByManaged = Boolean(managedAlive && managedState && gateway.pid && gateway.pid === managedState.pid);
    if (!ownedByManaged) {
      return classifyExternalGateway(configDir, gateway, liveCompanion, probeReachable);
    }
    return {
      ownership,
      running: true,
      sharedConfig,
      gateway,
      webUrl: (liveManaged || managedState).webUrl,
      managedPid: managedState.pid,
      companionPid: null,
    };
  }

  return {
    ownership,
    running: false,
    sharedConfig,
    gateway: null,
    webUrl: liveManaged?.webUrl || '',
    managedPid: liveManaged?.pid || null,
    companionPid: null,
  };
}

module.exports = {
  hasSharedUserConfig,
  toLoopbackHostPort,
  resolveGatewayCandidate,
  resolveGatewayCandidates,
  probeGateway,
  probeConcurrency,
  probeHttpReachable,
  detectMagpieState,
};
