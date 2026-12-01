/**
 * Control-plane HTTP client & activation fence helpers for remote device tools.
 */

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { internalSecret } from '../../dsh-shared/lib/internal-secret.mjs';

export const DEFAULT_TIMEOUT_MS = 30_000;
export const EXEC_TIMEOUT_MS = 120_000;

/**
 * Read trimmed string value from env map.
 * @param {Record<string, string | undefined>} env
 * @param {string} key
 * @returns {string}
 */
export function readEnvStr(env, key) {
  const raw = env?.[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * Resolve activation configuration from environment overrides.
 * Returns null unless the isolated runner fence is satisfied.
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ controlUrl: string, spaceId: string, token: string, actorUserId: string, executionOwnerId: string } | null}
 */
export function resolveRemoteDeviceToolsConfig(env = process.env) {
  if (readEnvStr(env, 'WISLE_RUNNER_ISOLATED') !== '1') return null;
  const controlUrl = readEnvStr(env, 'WISLE_CLOUD_CONTROL_URL').replace(/\/+$/, '');
  const spaceId = readEnvStr(env, 'WISLE_SPACE_ID');
  if (!controlUrl || !spaceId) return null;
  const token = internalSecret('WISLE_CLOUD_CONTROL_TOKEN').trim()
    || internalSecret('WISLE_ACCESS_TOKEN').trim()
    || readEnvStr(env, 'WISLE_CLOUD_CONTROL_TOKEN')
    || readEnvStr(env, 'WISLE_SPACE_RUNNER_TOKEN')
    || readEnvStr(env, 'WISLE_ACCESS_TOKEN');
  return {
    controlUrl,
    spaceId,
    token,
    actorUserId: readEnvStr(env, 'WISLE_ACTOR_USER_ID'),
    executionOwnerId: readEnvStr(env, 'WISLE_EXECUTION_OWNER_ID'),
  };
}

/**
 * Check whether the isolated cloud runner activation fence is active.
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
export function isRemoteDeviceToolsEnabled(env = process.env) {
  return resolveRemoteDeviceToolsConfig(env) !== null;
}

/**
 * Collect package resolution anchor files without duplicating node_modules.
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
function collectDshToolsAnchors(env) {
  const anchors = [];
  const harnessRoot = readEnvStr(env, 'DSH_HARNESS_ROOT');
  if (harnessRoot) {
    anchors.push(path.join(harnessRoot, 'apps', 'cli', 'package.json'));
    anchors.push(path.join(harnessRoot, 'package.json'));
  }
  const here = fileURLToPath(import.meta.url);
  anchors.push(here);
  const localRepoHarness = path.resolve(path.dirname(here), '..', '..', '..', 'vendor', 'deepseek-harness');
  anchors.push(path.join(localRepoHarness, 'apps', 'cli', 'package.json'));
  anchors.push(path.join(localRepoHarness, 'package.json'));
  for (const nodeDir of (readEnvStr(env, 'NODE_PATH') || readEnvStr(process.env, 'NODE_PATH')).split(path.delimiter).filter(Boolean)) {
    anchors.push(path.join(nodeDir, '@deepseek-ai', 'dsh-tools', 'package.json'));
    anchors.push(path.resolve(nodeDir, '..', 'vendor', 'deepseek-harness', 'apps', 'cli', 'package.json'));
    anchors.push(path.resolve(nodeDir, '..', 'vendor', 'deepseek-harness', 'package.json'));
  }
  return anchors;
}

/**
 * Synchronously resolve `defineTool` from `@deepseek-ai/dsh-tools` when available.
 * @param {Record<string, string | undefined>} env
 * @returns {Function | null}
 */
export function resolveDefineToolSync(env) {
  for (const anchor of collectDshToolsAnchors(env)) {
    if (!existsSync(anchor)) continue;
    try {
      const req = createRequire(anchor);
      const target = anchor.endsWith(path.join('dsh-tools', 'package.json'))
        ? path.dirname(anchor)
        : req.resolve('@deepseek-ai/dsh-tools');
      const mod = req(target);
      if (typeof mod?.defineTool === 'function') return mod.defineTool;
    } catch {
      /* Try next anchor. */
    }
  }
  return null;
}

/**
 * Asynchronously resolve `defineTool` from `@deepseek-ai/dsh-tools`.
 * @param {Record<string, string | undefined>} env
 * @returns {Promise<Function>}
 */
export async function resolveDefineToolAsync(env) {
  const syncFn = resolveDefineToolSync(env);
  if (syncFn) return syncFn;
  try {
    const direct = await import('@deepseek-ai/dsh-tools');
    if (typeof direct?.defineTool === 'function') return direct.defineTool;
  } catch {
    /* Fall through to anchor import. */
  }
  let lastError;
  for (const anchor of collectDshToolsAnchors(env)) {
    if (!existsSync(anchor)) continue;
    try {
      const resolved = createRequire(anchor).resolve('@deepseek-ai/dsh-tools');
      const mod = await import(pathToFileURL(resolved).href);
      if (typeof mod?.defineTool === 'function') return mod.defineTool;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Cannot resolve @deepseek-ai/dsh-tools');
}

/**
 * Map HTTP status codes to clear machine-readable error codes and user guidance.
 * @param {number} status
 * @returns {{ code: string, hint: string, retryable: boolean }}
 */
function classifyHttpStatus(status) {
  if (status === 402) {
    return {
      code: 'QUOTA_EXCEEDED',
      hint: 'Account balance or Space quota exceeded (HTTP 402). Top up balance or raise quota before retrying.',
      retryable: false,
    };
  }
  if (status === 403) {
    return {
      code: 'DEVICE_TRUST_DENIED',
      hint: 'Access denied or local device trust gate rejected this operation (HTTP 403).',
      retryable: false,
    };
  }
  if (status === 413) {
    return {
      code: 'PAYLOAD_TOO_LARGE',
      hint: 'Payload exceeds Wisle Cloud transfer limit (HTTP 413).',
      retryable: false,
    };
  }
  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      hint: 'Rate limit or concurrency limit exceeded (HTTP 429). Retry after backoff.',
      retryable: true,
    };
  }
  if (status === 503) {
    return {
      code: 'DEVICE_OFFLINE',
      hint: 'Target device tunnel or runtime is offline/unavailable (HTTP 503).',
      retryable: true,
    };
  }
  if (status === 404) {
    return {
      code: 'NOT_FOUND',
      hint: 'Requested Space, device, or handoff snapshot was not found (HTTP 404).',
      retryable: false,
    };
  }
  return {
    code: 'CONTROL_API_ERROR',
    hint: `Control plane returned HTTP ${status}.`,
    retryable: status >= 500,
  };
}

/**
 * Format structured error outcome for an unsuccessful control-plane response.
 * @param {Response} response
 * @param {any} payload
 * @param {boolean} parsedJson
 */
function formatControlFailure(response, payload, parsedJson) {
  const info = classifyHttpStatus(response.status);
  const apiErr = payload && typeof payload === 'object' && payload.error ? payload.error : null;
  const code = apiErr && typeof apiErr.code === 'string' && apiErr.code ? apiErr.code : info.code;
  const message = apiErr && typeof apiErr.message === 'string' && apiErr.message ? apiErr.message : info.hint;
  const retryAfter = response.headers && typeof response.headers.get === 'function' ? (response.headers.get('retry-after') || '') : '';
  const retryable = typeof apiErr?.retryable === 'boolean' ? apiErr.retryable : info.retryable;
  return {
    ok: false,
    status: response.status,
    unrouted404: response.status === 404 && !parsedJson && !apiErr,
    code,
    error: message,
    retryable,
    ...(retryAfter ? { retryAfter } : {}),
    ...(apiErr?.details !== undefined ? { details: apiErr.details } : {}),
  };
}

/**
 * Parse a control-plane JSON response safely into a structured result or structured error.
 * @param {Response} response
 * @returns {Promise<{ ok: boolean, status: number, unrouted404?: boolean, data?: any, code?: string, error?: string, retryable?: boolean, retryAfter?: string, details?: any }>}
 */
async function parseControlResponse(response) {
  let payload = null;
  let parsedJson = false;
  try {
    if (typeof response.json === 'function') {
      payload = await response.json();
      parsedJson = true;
    }
  } catch {
    parsedJson = false;
  }
  if (!response.ok || (payload && payload.ok === false)) {
    return formatControlFailure(response, payload, parsedJson);
  }
  const data = payload && payload.ok === true && 'data' in payload ? payload.data : payload;
  return { ok: true, status: response.status, data };
}

/**
 * Create a control-plane HTTP JSON request helper bound to `fetchImpl` and resolved config.
 * @param {{ config: NonNullable<ReturnType<typeof resolveRemoteDeviceToolsConfig>>, fetchImpl: typeof fetch, token?: string }} deps
 */
export function createControlRequester({ config, fetchImpl, token }) {
  const effectiveToken = typeof token === 'string' && token.trim() ? token.trim() : config.token;

  /**
   * @param {string} method
   * @param {string} apiPath
   * @param {{ body?: unknown, signal?: AbortSignal, spaceId?: string, timeoutMs?: number }} [opts]
   */
  async function request(method, apiPath, opts = {}) {
    const url = new URL(apiPath, `${config.controlUrl}/`).toString();
    /** @type {Record<string, string>} */
    const headers = {
      Accept: 'application/json',
      'X-Wisle-Space-Id': opts.spaceId || config.spaceId,
    };
    if (effectiveToken) headers.Authorization = `Bearer ${effectiveToken}`;
    if (config.actorUserId) headers['X-Wisle-Actor-User-Id'] = config.actorUserId;
    if (config.executionOwnerId) headers['X-Wisle-Execution-Owner-Id'] = config.executionOwnerId;

    /** @type {string | undefined} */
    let bodyText;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyText = JSON.stringify(opts.body);
    }

    const timeoutBudget = Number.isFinite(opts.timeoutMs) && Number(opts.timeoutMs) > 0
      ? Number(opts.timeoutMs)
      : DEFAULT_TIMEOUT_MS;
    const timeoutSignal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutBudget) : undefined;
    const signal = opts.signal && timeoutSignal && typeof AbortSignal?.any === 'function'
      ? AbortSignal.any([opts.signal, timeoutSignal])
      : (opts.signal || timeoutSignal);

    try {
      const response = await fetchImpl(url, {
        method,
        headers,
        body: bodyText,
        ...(signal ? { signal } : {}),
      });
      return await parseControlResponse(response);
    } catch (error) {
      return {
        ok: false,
        status: 0,
        code: 'CONTROL_CHANNEL_ERROR',
        error: error instanceof Error ? error.message : String(error || 'control request failed'),
        retryable: true,
      };
    }
  }

  /**
   * Dispatch a device-tunnel RPC call through `POST /api/v1/devices/:deviceId/rpc`.
   * @param {string} deviceId
   * @param {string} method
   * @param {Record<string, any>} params
   * @param {{ signal?: AbortSignal, timeoutMs?: number, standingGrantId?: string, sessionId?: string }} [meta]
   */
  async function deviceRpc(deviceId, method, params, meta = {}) {
    const res = await request('POST', `/api/v1/devices/${encodeURIComponent(deviceId)}/rpc`, {
      signal: meta.signal,
      timeoutMs: meta.timeoutMs ? Math.max(DEFAULT_TIMEOUT_MS, meta.timeoutMs + 5000) : EXEC_TIMEOUT_MS,
      body: {
        method,
        params,
        ...(meta.timeoutMs !== undefined ? { timeoutMs: meta.timeoutMs } : {}),
        ...(meta.standingGrantId ? { standingGrantId: meta.standingGrantId } : {}),
        ...(meta.sessionId ? { sessionId: meta.sessionId } : {}),
      },
    });
    if (!res.ok) return res;
    const unwrapped = res.data && typeof res.data === 'object' && 'result' in res.data
      ? res.data.result
      : res.data;
    return { ok: true, status: res.status, result: unwrapped };
  }

  return { request, deviceRpc };
}

/**
 * Decode JSON `wisle-git-pack-v1` envelope staged in cloud handoff record.
 * @param {Record<string, any>} staged
 * @returns {Record<string, any>}
 */
export function extractStagedRestoreParams(staged) {
  if (!staged || typeof staged !== 'object') return {};
  if (typeof staged.patchPayload === 'string' && staged.patchPayload.trim().startsWith('{')) {
    try {
      const env = JSON.parse(staged.patchPayload);
      return {
        ...(typeof env.packBase64 === 'string' ? { packBase64: env.packBase64 } : {}),
        ...(typeof env.bundleSha256 === 'string' ? { expectedBundleSha256: env.bundleSha256 } : {}),
        ...(typeof env.snapshotCommitSha === 'string' ? { snapshotCommitSha: env.snapshotCommitSha } : {}),
        ...(typeof env.refName === 'string' ? { refName: env.refName } : {}),
        ...(env.baseSha !== undefined ? { expectedBaseSha: env.baseSha } : {}),
        ...(env.fingerprint !== undefined ? { expectedFingerprint: env.fingerprint } : {}),
      };
    } catch {
      /* Fall back to direct fields below. */
    }
  }
  return {
    ...(typeof staged.packBase64 === 'string' ? { packBase64: staged.packBase64 } : {}),
    ...(typeof staged.bundleSha256 === 'string' ? { expectedBundleSha256: staged.bundleSha256 } : {}),
    ...(typeof staged.snapshotCommitSha === 'string' ? { snapshotCommitSha: staged.snapshotCommitSha } : {}),
    ...(typeof staged.refName === 'string' ? { refName: staged.refName } : {}),
  };
}

/**
 * Filter optional properties onto an object when defined and non-empty.
 * @param {Record<string, unknown>} entries
 * @returns {Record<string, any>}
 */
export function definedProps(entries) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const [k, v] of Object.entries(entries)) {
    if (v !== undefined && v !== null && v !== '') {
      out[k] = v;
    }
  }
  return out;
}
