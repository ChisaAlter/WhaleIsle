'use strict';

/**
 * Virtual `$events` stream multiplexer:
 * - Merges local and cloud physical `$events` streams into one virtual stream.
 * - Virtual stream lifecycle is bound strictly to the local physical stream.
 * - Cloud downlink `waterfall`/`invoke`/`cancel` frames prefix `eventId` with `cloud::<spaceId>::`.
 * - Uplink `$events/result` (`api/$events/result`) strips the prefix and injects the
 *   active cloud `clientId` before routing to the target cloud backend.
 * - Cloud disconnects trigger isolated exponential-backoff reconnection and partial
 *   recovery callbacks without ever firing local `connection/reset` or interrupting local approvals.
 */

const {
  decodeCloudEventId,
  encodeCloudEventId,
  isPlainRecord,
  normalizeEndpoint,
} = require('./id-routing.js');
const { rewriteCloudSessionSummary } = require('./wire-rewriter.js');
const {
  AsyncQueue,
  collectCloudBackends,
  combineSignals,
  computeBackoffMs,
  errorToRpcFailure,
  normalizeBackend,
  rpcError,
} = require('./stream-utils.js');

const SESSION_SCOPED_EMITS = new Set([
  'api-session/added',
  'api-session/removed',
  'api-session/deleted',
  'api-session/status',
  'api-session/activity',
  'api-session/error',
  'agent-preset/selected',
  'goal/activation-changed',
]);

/** @typedef {'unconfigured' | 'disconnected' | 'connecting' | 'reconnecting' | 'connected'} CloudConnectionState */

/**
 * @typedef {Object} PendingCloudEvent
 * @property {string} spaceId
 * @property {string} rawEventId
 * @property {string} cloudClientId
 */

/**
 * @typedef {Object} EventsMuxOptions
 * @property {import('./stream-utils.js').BackendDescriptor} local
 * @property {import('./stream-utils.js').BackendDescriptor | null} [cloud]
 * @property {readonly import('./stream-utils.js').BackendDescriptor[] | Map<string, import('./stream-utils.js').BackendDescriptor>} [clouds]
 * @property {import('./id-routing.js').IdRouter} [router]
 * @property {number} [backoffBaseMs]
 * @property {number} [backoffFactor]
 * @property {number} [backoffMaxMs]
 * @property {boolean} [jitter]
 * @property {(info: { spaceId: string, state: CloudConnectionState, attempt: number, error?: unknown }) => void} [onCloudStateChange]
 * @property {(info: { spaceId: string, clientId: string, host: unknown, attempt: number, isReconnect: boolean }) => void} [onCloudRecovered]
 * @property {(info: { spaceId: string, error: unknown }) => void} [onCloudError]
 */

/**
 * Rewrite a session-scoped cloud `emit` frame into virtual IDs, or return null for
 * host-global cloud emits that must not pollute local Host state.
 * @param {Record<string, unknown>} frame
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @returns {Record<string, unknown> | null}
 */
function translateCloudEmitFrame(frame, spaceId, router) {
  const eventName = typeof frame.event === 'string' ? frame.event : '';
  if (!SESSION_SCOPED_EMITS.has(eventName)) return null;
  const rawArgs = Array.isArray(frame.args) ? frame.args : [];
  if (eventName === 'api-session/added') {
    const first = isPlainRecord(rawArgs[0])
      ? rewriteCloudSessionSummary(rawArgs[0], spaceId, router, 'connected')
      : rawArgs[0];
    return { type: 'emit', event: eventName, args: [first, ...rawArgs.slice(1)] };
  }
  if (eventName === 'goal/activation-changed') {
    const first = isPlainRecord(rawArgs[0]) && typeof rawArgs[0].sessionId === 'string'
      ? { ...rawArgs[0], sessionId: router.toVirtualId('session', 'cloud', spaceId, rawArgs[0].sessionId) }
      : rawArgs[0];
    return { type: 'emit', event: eventName, args: [first, ...rawArgs.slice(1)] };
  }
  const first = typeof rawArgs[0] === 'string'
    ? router.toVirtualId('session', 'cloud', spaceId, rawArgs[0])
    : rawArgs[0];
  return { type: 'emit', event: eventName, args: [first, ...rawArgs.slice(1)] };
}

/**
 * Translate a non-ready cloud downlink frame (`waterfall`, `invoke`, `cancel`, `emit`).
 * @param {Record<string, unknown>} frame
 * @param {string} spaceId
 * @param {string} cloudClientId
 * @param {import('./id-routing.js').IdRouter} router
 * @param {Map<string, PendingCloudEvent>} pendingCloudEvents
 * @param {Set<string>} generationEventIds
 * @returns {Record<string, unknown> | null}
 */
function translateCloudDownlinkFrame(
  frame,
  spaceId,
  cloudClientId,
  router,
  pendingCloudEvents,
  generationEventIds,
) {
  if (frame.type === 'emit') {
    return translateCloudEmitFrame(frame, spaceId, router);
  }
  if (frame.type === 'cancel' && typeof frame.eventId === 'string') {
    const virtualEventId = encodeCloudEventId(spaceId, frame.eventId);
    pendingCloudEvents.delete(virtualEventId);
    generationEventIds.delete(virtualEventId);
    return { type: 'cancel', eventId: virtualEventId };
  }
  if ((frame.type === 'waterfall' || frame.type === 'invoke') && typeof frame.eventId === 'string') {
    const virtualEventId = encodeCloudEventId(spaceId, frame.eventId);
    const virtualAgentId = typeof frame.agentId === 'string'
      ? router.toVirtualId('session', 'cloud', spaceId, frame.agentId)
      : frame.agentId;
    pendingCloudEvents.set(virtualEventId, {
      spaceId,
      rawEventId: frame.eventId,
      cloudClientId,
    });
    generationEventIds.add(virtualEventId);
    return {
      ...frame,
      eventId: virtualEventId,
      ...(virtualAgentId === undefined ? {} : { agentId: virtualAgentId }),
    };
  }
  return null;
}

/**
 * Wait `ms` milliseconds, resolving early if either `signal` aborts or `waiters` is woken.
 * @param {number} ms
 * @param {AbortSignal} signal
 * @param {Set<() => void>} waiters
 * @returns {Promise<void>}
 */
function sleepOrWake(ms, signal, waiters) {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    /** @type {ReturnType<typeof setTimeout> & { unref?: () => void }} */
    const timer = setTimeout(done, Math.max(0, ms));
    if (typeof timer.unref === 'function') timer.unref();
    function done() {
      clearTimeout(timer);
      waiters.delete(done);
      signal.removeEventListener('abort', done);
      resolve();
    }
    waiters.add(done);
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Wait indefinitely until `signal` aborts or `waiters` is woken.
 * @param {AbortSignal} signal
 * @param {Set<() => void>} waiters
 * @returns {Promise<void>}
 */
function waitForWake(signal, waiters) {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    function done() {
      waiters.delete(done);
      signal.removeEventListener('abort', done);
      resolve();
    }
    waiters.add(done);
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Extract `{ clientId, eventId, outcome }` from wire `$events/result` payload.
 * @param {unknown} payload
 * @returns {{ hasArgsWrapper: boolean, args: Record<string, unknown> } | null}
 */
function extractEventResultArgs(payload) {
  if (!isPlainRecord(payload)) return null;
  if (isPlainRecord(payload.args)) {
    return { hasArgsWrapper: true, args: payload.args };
  }
  if (typeof payload.eventId === 'string') {
    return { hasArgsWrapper: false, args: payload };
  }
  return null;
}

/**
 * Create the `$events` virtual stream multiplexer.
 * @param {EventsMuxOptions} options
 */
function createEventsMultiplexer(options) {
  const { createIdRouter } = require('./id-routing.js');
  const router = options.router || createIdRouter();
  const localBackend = normalizeBackend('local', options.local);
  /** @type {Map<string, import('./stream-utils.js').NormalizedBackend>} */
  const cloudBackends = collectCloudBackends(options.cloud, options.clouds);

  /** @type {Map<string, string>} */
  const activeCloudClientIds = new Map();
  /** @type {Map<string, PendingCloudEvent>} */
  const pendingCloudEvents = new Map();
  /** @type {Map<string, CloudConnectionState>} */
  const cloudStates = new Map();
  /** @type {Set<() => void>} */
  const wakeWaiters = new Set();
  /** @type {Set<string>} */
  const reconnectRequestedSpaces = new Set();
  /** @type {Set<(info: { spaceId: string, clientId: string, host: unknown, attempt: number, isReconnect: boolean }) => void>} */
  const recoveryListeners = new Set();
  /** @type {Set<(info: { spaceId: string, state: CloudConnectionState, attempt: number, error?: unknown }) => void>} */
  const stateListeners = new Set();
  /** @type {Set<AsyncQueue<unknown>>} */
  const activeVirtualQueues = new Set();
  /** @type {Set<{ spaceId: string, abort: () => void }>} */
  const activeCloudPumps = new Set();
  let disposed = false;

  for (const spaceId of cloudBackends.keys()) {
    cloudStates.set(spaceId, 'disconnected');
  }

  /** @param {string} spaceId @param {CloudConnectionState} state @param {number} attempt @param {unknown} [error] */
  const setCloudState = (spaceId, state, attempt, error) => {
    const prev = cloudStates.get(spaceId);
    cloudStates.set(spaceId, state);
    if (prev === state && error === undefined) return;
    const payload = { spaceId, state, attempt, ...(error === undefined ? {} : { error }) };
    try {
      options.onCloudStateChange?.(payload);
    } catch (err) {
      options.onCloudError?.({ spaceId, error: err });
    }
    for (const listener of [...stateListeners]) {
      try {
        listener(payload);
      } catch (err) {
        options.onCloudError?.({ spaceId, error: err });
      }
    }
  };

  /** @param {{ spaceId: string, clientId: string, host: unknown, attempt: number, isReconnect: boolean }} info */
  const emitRecovered = (info) => {
    try {
      options.onCloudRecovered?.(info);
    } catch (err) {
      options.onCloudError?.({ spaceId: info.spaceId, error: err });
    }
    for (const listener of [...recoveryListeners]) {
      try {
        listener(info);
      } catch (err) {
        options.onCloudError?.({ spaceId: info.spaceId, error: err });
      }
    }
  };

  const wakeAll = () => {
    for (const fn of [...wakeWaiters]) fn();
  };

  /**
   * Cancel any pending cloud waterfall invocations owned by a dropped cloud generation.
   * @param {Set<string>} generationEventIds
   * @param {(frame: Record<string, unknown>) => void} emit
   */
  const cancelOrphanedCloudEvents = (generationEventIds, emit) => {
    for (const virtualEventId of generationEventIds) {
      pendingCloudEvents.delete(virtualEventId);
      emit({ type: 'cancel', eventId: virtualEventId });
    }
    generationEventIds.clear();
  };

  /**
   * Consume one physical generation of a cloud `$events` stream.
   * @param {import('./stream-utils.js').NormalizedBackend} backend
   * @param {unknown} payload
   * @param {AbortSignal} signal
   * @param {(frame: Record<string, unknown>) => void} emit
   * @param {{ attempt: number, hasConnected: boolean }} progress
   */
  const pumpCloudGeneration = async (backend, payload, signal, emit, progress) => {
    const { spaceId } = backend;
    if (typeof backend.rpc.open !== 'function') {
      throw new Error(`events-mux: cloud backend "${spaceId}" has no open() stream carrier`);
    }
    /** @type {Set<string>} */
    const generationEventIds = new Set();
    /** @type {string | undefined} */
    let generationClientId;
    try {
      const iterable = backend.rpc.open('/api', '$events', payload, signal);
      for await (const rawFrame of iterable) {
        if (signal.aborted) break;
        if (!isPlainRecord(rawFrame)) continue;
        if (generationClientId === undefined) {
          if (rawFrame.type !== 'ready' || typeof rawFrame.clientId !== 'string' || rawFrame.clientId.length === 0) {
            throw new TypeError(`events-mux: cloud "$events" for "${spaceId}" did not begin with ready`);
          }
          generationClientId = rawFrame.clientId;
          activeCloudClientIds.set(spaceId, generationClientId);
          const prevAttempt = progress.attempt;
          const isReconnect = progress.hasConnected;
          progress.attempt = 0;
          progress.hasConnected = true;
          setCloudState(spaceId, 'connected', 0);
          emitRecovered({
            spaceId,
            clientId: generationClientId,
            host: rawFrame.host,
            attempt: prevAttempt,
            isReconnect,
          });
          continue;
        }
        const translated = translateCloudDownlinkFrame(
          rawFrame,
          spaceId,
          generationClientId,
          router,
          pendingCloudEvents,
          generationEventIds,
        );
        if (translated !== null) emit(translated);
      }
    } finally {
      if (generationClientId !== undefined && activeCloudClientIds.get(spaceId) === generationClientId) {
        activeCloudClientIds.delete(spaceId);
      }
      cancelOrphanedCloudEvents(generationEventIds, emit);
    }
  };

  /**
   * Independently maintain one cloud `$events` connection with exponential backoff.
   * Failures NEVER fail the virtual stream or interrupt local `$events`.
   * @param {string} spaceId
   * @param {unknown} payload
   * @param {AbortSignal} streamSignal
   * @param {(frame: Record<string, unknown>) => void} emit
   */
  const runCloudPump = async (spaceId, payload, streamSignal, emit) => {
    const progress = { attempt: 0, hasConnected: false };
    /** @type {AbortController | null} */
    let genController = null;
    const pumpEntry = {
      spaceId,
      abort: () => { genController?.abort(new Error('cloud backend removed or reconnecting')); },
    };
    activeCloudPumps.add(pumpEntry);
    try {
      while (!streamSignal.aborted && !disposed) {
        const backend = cloudBackends.get(spaceId);
        if (!backend) break;
        if (!backend.isAvailable()) {
          setCloudState(spaceId, 'disconnected', progress.attempt);
          await waitForWake(streamSignal, wakeWaiters);
          continue;
        }
        const state = progress.attempt === 0 ? 'connecting' : 'reconnecting';
        setCloudState(spaceId, state, progress.attempt);
        const joined = combineSignals([streamSignal]);
        genController = new AbortController();
        const genSignal = combineSignals([joined.signal, genController.signal]);
        try {
          await pumpCloudGeneration(backend, payload, genSignal.signal, emit, progress);
          if (!streamSignal.aborted && !disposed && cloudBackends.has(spaceId)) {
            throw new Error(`cloud "$events" stream for "${spaceId}" ended unexpectedly`);
          }
        } catch (error) {
          if (streamSignal.aborted || disposed || !cloudBackends.has(spaceId)) break;
          options.onCloudError?.({ spaceId, error });
          if (reconnectRequestedSpaces.delete(spaceId)) {
            progress.attempt = 0;
            continue;
          }
          progress.attempt += 1;
          setCloudState(spaceId, 'reconnecting', progress.attempt, error);
          const delay = computeBackoffMs(progress.attempt, options);
          await sleepOrWake(delay, streamSignal, wakeWaiters);
        } finally {
          genController = null;
          genSignal.dispose();
          joined.dispose();
        }
      }
    } finally {
      activeCloudPumps.delete(pumpEntry);
      if (cloudBackends.has(spaceId) && !disposed) {
        setCloudState(spaceId, 'disconnected', 0);
      }
    }
  };

  /**
   * Open the multiplexed virtual `$events` stream.
   * Lifetime is strictly bound to `local` and `signal`.
   * @param {unknown} payload
   * @param {AbortSignal} signal
   * @returns {AsyncIterable<unknown>}
   */
  function openVirtualEventsStream(payload, signal) {
    if (typeof localBackend.rpc.open !== 'function') {
      throw new Error('events-mux: local backend has no open() stream carrier');
    }
    const localOpen = localBackend.rpc.open;
    const queue = new AsyncQueue();
    activeVirtualQueues.add(queue);
    const localCleanup = combineSignals([signal]);
    const localSignal = localCleanup.signal;
    /** @type {Set<string>} */
    const startedSpaces = new Set();
    /** @type {Record<string, unknown>[]} */
    const preReadyCloudFrames = [];
    let localReady = false;

    /** @param {Record<string, unknown>} frame */
    const emitFromCloud = (frame) => {
      if (localSignal.aborted || disposed) return;
      if (!localReady) {
        preReadyCloudFrames.push(frame);
        return;
      }
      queue.push(frame);
    };

    const ensureCloudPumps = () => {
      if (localSignal.aborted || disposed) return;
      for (const spaceId of cloudBackends.keys()) {
        if (startedSpaces.has(spaceId)) continue;
        startedSpaces.add(spaceId);
        void runCloudPump(spaceId, payload, localSignal, emitFromCloud).finally(() => {
          startedSpaces.delete(spaceId);
        });
      }
    };

    const wakeListener = () => { ensureCloudPumps(); };
    wakeWaiters.add(wakeListener);

    void (async () => {
      try {
        ensureCloudPumps();
        for await (const frame of localOpen('/api', '$events', payload, localSignal)) {
          if (!localReady) {
            localReady = true;
            queue.push(frame);
            while (preReadyCloudFrames.length > 0) {
              const buffered = preReadyCloudFrames.shift();
              if (buffered) queue.push(buffered);
            }
          } else {
            queue.push(frame);
          }
        }
        queue.end();
      } catch (error) {
        if (localSignal.aborted) queue.end();
        else queue.fail(error);
      } finally {
        wakeWaiters.delete(wakeListener);
        localCleanup.abort();
        localCleanup.dispose();
        activeVirtualQueues.delete(queue);
      }
    })();

    return queue.iterate(localSignal, () => {
      wakeWaiters.delete(wakeListener);
      localCleanup.abort();
      localCleanup.dispose();
      activeVirtualQueues.delete(queue);
    });
  }

  /**
   * Route `$events/result` (`api/$events/result`) back to local or the exact cloud backend
   * with stripped `eventId` and injected real `clientId`.
   * @param {string} endpoint
   * @param {unknown} payload
   * @param {AbortSignal} [signal]
   * @returns {Promise<import('./stream-utils.js').RpcResult>}
   */
  async function routeEventResult(endpoint, payload, signal) {
    const extracted = extractEventResultArgs(payload);
    if (!extracted) {
      return localBackend.rpc.call('/api', endpoint, payload, signal);
    }
    const decoded = decodeCloudEventId(extracted.args.eventId);
    if (!decoded) {
      return localBackend.rpc.call('/api', endpoint, payload, signal);
    }
    const fullEventId = /** @type {string} */ (extracted.args.eventId);
    const pending = pendingCloudEvents.get(fullEventId);
    pendingCloudEvents.delete(fullEventId);
    const targetClientId = pending?.cloudClientId ?? activeCloudClientIds.get(decoded.spaceId);
    const cloudBackend = cloudBackends.get(decoded.spaceId);
    if (!cloudBackend || !targetClientId) {
      return rpcError(
        'gateway/carrier-lost',
        `cloud event stream for space "${decoded.spaceId}" is not connected`,
        { spaceId: decoded.spaceId, eventId: fullEventId },
      );
    }
    const rewrittenArgs = {
      ...extracted.args,
      clientId: targetClientId,
      eventId: decoded.rawEventId,
    };
    const forwardedPayload = extracted.hasArgsWrapper ? { args: rewrittenArgs } : rewrittenArgs;
    const targetEndpoint = normalizeEndpoint(endpoint);
    try {
      return await cloudBackend.rpc.call('/api', targetEndpoint, forwardedPayload, signal);
    } catch (error) {
      return errorToRpcFailure(error, 'gateway/carrier-lost');
    }
  }

  /**
   * Inject a synthetic `$events` frame (e.g. post-reconnect incremental cloud session updates)
   * into all open virtual `$events` streams.
   * @param {Record<string, unknown>} frame
   */
  function pushSyntheticFrame(frame) {
    for (const queue of activeVirtualQueues) {
      queue.push(frame);
    }
  }

  /**
   * Replace the configured cloud backend(s) dynamically without touching local.
   * @param {import('./stream-utils.js').BackendDescriptor | null | undefined} cloud
   * @param {readonly import('./stream-utils.js').BackendDescriptor[] | Map<string, import('./stream-utils.js').BackendDescriptor>} [clouds]
   */
  function setCloud(cloud, clouds) {
    const next = collectCloudBackends(cloud, clouds);
    for (const spaceId of [...cloudBackends.keys()]) {
      if (!next.has(spaceId)) {
        cloudBackends.delete(spaceId);
        activeCloudClientIds.delete(spaceId);
        router.clearCloudSpace(spaceId);
        for (const pump of activeCloudPumps) {
          if (pump.spaceId === spaceId) pump.abort();
        }
        setCloudState(spaceId, 'unconfigured', 0);
      }
    }
    for (const [spaceId, backend] of next.entries()) {
      cloudBackends.set(spaceId, backend);
      if (!cloudStates.has(spaceId) || cloudStates.get(spaceId) === 'unconfigured') {
        cloudStates.set(spaceId, 'disconnected');
      }
    }
    wakeAll();
  }

  /**
   * Wake cloud connection loop(s) when authentication or availability transitions to ready.
   * @param {string} [spaceId]
   */
  function notifyCloudAvailable(spaceId) {
    if (spaceId) reconnectRequestedSpaces.add(spaceId);
    wakeAll();
  }

  /**
   * Force an immediate reconnect of the cloud `$events` stream(s) without touching local.
   * @param {string} [spaceId]
   */
  function reconnectCloud(spaceId) {
    for (const pump of activeCloudPumps) {
      if (!spaceId || pump.spaceId === spaceId) {
        reconnectRequestedSpaces.add(pump.spaceId);
        pump.abort();
      }
    }
    wakeAll();
  }

  /**
   * Read current cloud `$events` connection state for a space (or primary cloud space).
   * @param {string} [spaceId]
   * @returns {CloudConnectionState}
   */
  function getCloudState(spaceId) {
    if (spaceId) return cloudStates.get(spaceId) ?? 'unconfigured';
    const first = cloudBackends.keys().next().value;
    if (!first) return 'unconfigured';
    return cloudStates.get(first) ?? 'unconfigured';
  }

  /**
   * Read active cloud `clientId` for a space.
   * @param {string} [spaceId]
   * @returns {string | undefined}
   */
  function getCloudClientId(spaceId) {
    const target = spaceId ?? cloudBackends.keys().next().value;
    return target ? activeCloudClientIds.get(target) : undefined;
  }

  /**
   * Subscribe to cloud recovery events (used by aggregators to trigger partial refresh).
   * @param {(info: { spaceId: string, clientId: string, host: unknown, attempt: number, isReconnect: boolean }) => void} listener
   * @returns {() => void}
   */
  function onRecovered(listener) {
    recoveryListeners.add(listener);
    return () => { recoveryListeners.delete(listener); };
  }

  /**
   * Subscribe to cloud state transitions.
   * @param {(info: { spaceId: string, state: CloudConnectionState, attempt: number, error?: unknown }) => void} listener
   * @returns {() => void}
   */
  function onStateChange(listener) {
    stateListeners.add(listener);
    return () => { stateListeners.delete(listener); };
  }

  function dispose() {
    disposed = true;
    for (const pump of activeCloudPumps) pump.abort();
    wakeAll();
    for (const queue of activeVirtualQueues) queue.end();
    activeCloudClientIds.clear();
    pendingCloudEvents.clear();
  }

  return {
    cloudBackends,
    dispose,
    getCloudClientId,
    getCloudState,
    notifyCloudAvailable,
    onRecovered,
    onStateChange,
    openVirtualEventsStream,
    pushSyntheticFrame,
    reconnectCloud,
    routeEventResult,
    router,
    setCloud,
  };
}

module.exports = {
  SESSION_SCOPED_EMITS,
  createEventsMultiplexer,
  translateCloudDownlinkFrame,
  translateCloudEmitFrame,
};
