'use strict';

/**
 * Shared stream, abort-signal, backoff, and backend normalization helpers
 * for the Wisle dual-backend multiplexer.
 */

const { isPlainRecord } = require('./id-routing.js');

/**
 * @typedef {Object} RpcFailure
 * @property {string} code
 * @property {string} message
 * @property {Record<string, unknown>} details
 */

/**
 * @typedef { { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: RpcFailure } } RpcResult
 */

/**
 * @typedef {Object} ClientConnectionRpc
 * @property {(channel: string, endpoint: string, payload: unknown, signal?: AbortSignal) => Promise<RpcResult>} call
 * @property {(channel: string, endpoint: string, payload: unknown, signal: AbortSignal, uplink?: AsyncIterable<unknown>) => AsyncIterable<unknown>} [open]
 */

/**
 * @typedef {Object} BackendDescriptor
 * @property {string} [spaceId]
 * @property {ClientConnectionRpc} [rpc]
 * @property {(channel: string, endpoint: string, payload: unknown, signal?: AbortSignal) => Promise<RpcResult>} [call]
 * @property {(channel: string, endpoint: string, payload: unknown, signal: AbortSignal, uplink?: AsyncIterable<unknown>) => AsyncIterable<unknown>} [open]
 * @property {(input: string | URL, init?: RequestInit) => Promise<Response>} [fetch]
 * @property {(endpoint: string, payload: unknown, signal: AbortSignal, uplink?: AsyncIterable<unknown>) => AsyncIterable<unknown>} [openStream]
 * @property {() => boolean} [isAvailable]
 * @property {boolean} [connected]
 * @property {boolean} [authenticated]
 * @property {(url: string) => Promise<void>} [loadBundle]
 * @property {(reference: string) => string} [resolveAsset]
 * @property {boolean} [ownsHost]
 * @property {(path: string) => unknown} [createWebSocket]
 * @property {string} [streamBaseUrl]
 */

/**
 * @typedef {Object} NormalizedBackend
 * @property {'local' | 'cloud'} kind
 * @property {string} spaceId
 * @property {ClientConnectionRpc} rpc
 * @property {(input: string | URL, init?: RequestInit) => Promise<Response>} [fetch]
 * @property {() => boolean} isAvailable
 * @property {BackendDescriptor} raw
 */

/**
 * Create a structured RPC failure envelope compatible with Harness ConnectionRpcResult.
 * @param {string} code
 * @param {string} message
 * @param {Record<string, unknown>} [details]
 * @returns {{ readonly ok: false; readonly error: RpcFailure }}
 */
function rpcError(code, message, details = {}) {
  return { ok: false, error: { code, message, details } };
}

/**
 * Convert an unknown thrown error into a structured gateway failure result.
 * @param {unknown} error
 * @param {string} [fallbackCode]
 * @returns {{ readonly ok: false; readonly error: RpcFailure }}
 */
function errorToRpcFailure(error, fallbackCode = 'gateway/internal') {
  if (isPlainRecord(error) && typeof error.code === 'string' && typeof error.message === 'string') {
    const details = isPlainRecord(error.details) ? error.details : {};
    return rpcError(error.code, error.message, details);
  }
  const message = error instanceof Error ? error.message : String(error);
  const code = isPlainRecord(error) && typeof error.code === 'string' ? error.code : fallbackCode;
  return rpcError(code, message, {});
}

/**
 * Combine multiple AbortSignals into one child AbortController.
 * Returns both the joined signal and a dispose function removing listeners.
 * @param {readonly (AbortSignal | undefined)[]} signals
 * @returns {{ signal: AbortSignal, abort: (reason?: unknown) => void, dispose: () => void }}
 */
function combineSignals(signals) {
  const controller = new AbortController();
  /** @type {Array<{ source: AbortSignal, handler: () => void }>} */
  const cleanups = [];

  /** @param {unknown} [reason] */
  const abort = (reason) => {
    if (!controller.signal.aborted) {
      controller.abort(reason instanceof Error ? reason : new Error('stream aborted', { cause: reason }));
    }
  };

  for (const source of signals) {
    if (!source) continue;
    if (source.aborted) {
      abort(source.reason);
      return { signal: controller.signal, abort, dispose: () => {} };
    }
    const handler = () => { abort(source.reason); };
    source.addEventListener('abort', handler, { once: true });
    cleanups.push({ source, handler });
  }

  return {
    signal: controller.signal,
    abort,
    dispose: () => {
      for (const { source, handler } of cleanups) {
        source.removeEventListener('abort', handler);
      }
      cleanups.length = 0;
    },
  };
}

/**
 * Sleep for `ms` milliseconds or until `signal` aborts.
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
function sleep(ms, signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    /** @type {ReturnType<typeof setTimeout> & { unref?: () => void }} */
    const timer = setTimeout(done, Math.max(0, ms));
    if (typeof timer.unref === 'function') timer.unref();
    function done() {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', done);
      resolve();
    }
    if (signal) signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Compute exponential backoff delay capped at `maxMs`.
 * @param {number} attempt 1-based retry attempt.
 * @param {{ backoffBaseMs?: number, backoffFactor?: number, backoffMaxMs?: number, jitter?: boolean }} [opts]
 * @returns {number}
 */
function computeBackoffMs(attempt, opts = {}) {
  const base = opts.backoffBaseMs ?? 500;
  const factor = opts.backoffFactor ?? 2;
  const maxMs = opts.backoffMaxMs ?? 30_000;
  const cap = Math.min(maxMs, base * (factor ** Math.max(0, attempt - 1)));
  if (opts.jitter === false) return cap;
  return cap * (0.5 + Math.random() * 0.5);
}

/**
 * Single-consumer push-to-pull async iterable queue with clean termination and error propagation.
 * @template T
 */
class AsyncQueue {
  constructor() {
    /** @type {Array<{ kind: 'item', value: T } | { kind: 'end' } | { kind: 'error', error: unknown }>} */
    this.entries = [];
    /** @type {(() => void) | undefined} */
    this.wake = undefined;
    this.closed = false;
  }

  /** @param {T} value */
  push(value) {
    if (this.closed) return;
    this.entries.push({ kind: 'item', value });
    this.notify();
  }

  end() {
    if (this.closed) return;
    this.closed = true;
    this.entries.push({ kind: 'end' });
    this.notify();
  }

  /** @param {unknown} error */
  fail(error) {
    if (this.closed) return;
    this.closed = true;
    this.entries.push({ kind: 'error', error });
    this.notify();
  }

  notify() {
    const fn = this.wake;
    this.wake = undefined;
    if (fn) fn();
  }

  /**
   * @param {AbortSignal} [signal]
   * @param {() => void | Promise<void>} [onFinally]
   * @returns {AsyncGenerator<T>}
   */
  async *iterate(signal, onFinally) {
    const onAbort = () => { this.end(); };
    if (signal) {
      if (signal.aborted) {
        if (onFinally) await onFinally();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      while (true) {
        if (this.entries.length === 0) {
          await new Promise((resolve) => { this.wake = () => resolve(undefined); });
          continue;
        }
        const next = this.entries.shift();
        if (!next) continue;
        if (next.kind === 'item') {
          yield next.value;
          continue;
        }
        if (next.kind === 'error') throw next.error;
        return;
      }
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (onFinally) await onFinally();
    }
  }
}

/**
 * Create a ClientConnectionRpc from a fetch function and optional openStream function.
 * @param {(input: string | URL, init?: RequestInit) => Promise<Response>} doFetch
 * @param {(endpoint: string, payload: unknown, signal: AbortSignal, uplink?: AsyncIterable<unknown>) => AsyncIterable<unknown>} [openStream]
 * @returns {ClientConnectionRpc}
 */
function createFetchRpc(doFetch, openStream) {
  let seq = 0;
  return {
    async call(channel, endpoint, payload, signal) {
      seq += 1;
      const rpcId = `mux-rpc-${seq}`;
      const route = `${channel}/${endpoint}`.replace(/^\/+/, '');
      const response = await doFetch(route, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ type: 'client-request', rpcId, method: endpoint, payload }),
        ...(signal ? { signal } : {}),
      });
      if (!response.ok) {
        throw new Error(`transport failure for ${channel}/${endpoint}: HTTP ${response.status}`);
      }
      const parsed = /** @type {{ result?: RpcResult }} */ (await response.json());
      if (!parsed || !parsed.result) {
        throw new TypeError(`connection: invalid server-response envelope for ${endpoint}`);
      }
      return parsed.result;
    },
    ...(openStream ? {
      open(channel, endpoint, payload, signal, uplink) {
        if (channel !== '/api') {
          throw new Error(`connection: streams require the /api channel, got ${JSON.stringify(channel)}`);
        }
        return openStream(endpoint, payload, signal, uplink);
      },
    } : {}),
  };
}

/**
 * Normalize a backend descriptor into a uniform `{ kind, spaceId, rpc, fetch, isAvailable }` handle.
 * @param {'local' | 'cloud'} kind
 * @param {BackendDescriptor} input
 * @returns {NormalizedBackend}
 */
function normalizeBackend(kind, input) {
  if (!input || typeof input !== 'object') {
    throw new TypeError(`cloud-multiplexer: ${kind} backend descriptor must be an object`);
  }
  const spaceId = kind === 'local' ? 'local' : (input.spaceId || 'default');
  /** @type {ClientConnectionRpc} */
  let rpc;
  if (input.rpc && typeof input.rpc.call === 'function') {
    rpc = input.rpc;
  } else if (typeof input.call === 'function') {
    rpc = {
      call: input.call.bind(input),
      ...(typeof input.open === 'function' ? { open: input.open.bind(input) } : {}),
    };
  } else if (typeof input.fetch === 'function') {
    rpc = createFetchRpc(input.fetch, input.openStream);
  } else if (typeof input.openStream === 'function') {
    const openStream = input.openStream;
    rpc = {
      call: async () => rpcError('gateway/unavailable', `${kind} backend has no unary rpc caller`),
      open: (_channel, endpoint, payload, signal, uplink) => openStream(endpoint, payload, signal, uplink),
    };
  } else {
    throw new TypeError(`cloud-multiplexer: ${kind} backend must provide rpc, call, or fetch`);
  }

  const isAvailable = () => {
    if (typeof input.isAvailable === 'function') return Boolean(input.isAvailable());
    if (input.connected === false || input.authenticated === false) return false;
    return true;
  };

  return {
    kind,
    spaceId,
    rpc,
    ...(typeof input.fetch === 'function' ? { fetch: input.fetch } : {}),
    isAvailable,
    raw: input,
  };
}

/**
 * Normalize `cloud` / `clouds` input options into a `Map<spaceId, NormalizedBackend>`.
 * @param {BackendDescriptor | null | undefined} cloud
 * @param {readonly BackendDescriptor[] | Map<string, BackendDescriptor> | undefined} clouds
 * @returns {Map<string, NormalizedBackend>}
 */
function collectCloudBackends(cloud, clouds) {
  /** @type {Map<string, NormalizedBackend>} */
  const map = new Map();
  const add = (/** @type {BackendDescriptor | null | undefined} */ item) => {
    if (!item) return;
    const normalized = normalizeBackend('cloud', item);
    map.set(normalized.spaceId, normalized);
  };
  add(cloud);
  if (clouds instanceof Map) {
    for (const item of clouds.values()) add(item);
  } else if (Array.isArray(clouds)) {
    for (const item of clouds) add(item);
  }
  return map;
}

/**
 * Race a promise against an optional timeout without leaking timers.
 * @template T
 * @param {Promise<T>} promise
 * @param {number | undefined} timeoutMs
 * @param {string} label
 * @returns {Promise<T>}
 */
function withOptionalTimeout(promise, timeoutMs, label) {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    /** @type {ReturnType<typeof setTimeout> & { unref?: () => void }} */
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

module.exports = {
  AsyncQueue,
  collectCloudBackends,
  combineSignals,
  computeBackoffMs,
  createFetchRpc,
  errorToRpcFailure,
  normalizeBackend,
  rpcError,
  sleep,
  withOptionalTimeout,
};
