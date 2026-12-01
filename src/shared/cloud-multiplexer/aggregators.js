'use strict';

/**
 * Dual-stream / dual-RPC aggregators for the 5 merged Harness endpoints:
 * - `workspace/follow`
 * - `session/control`
 * - `session/list`
 * - `session/search`
 * - `session/projections`
 * Plus `sessionStatus/follow` and post-reconnect cloud incremental catch-up.
 */

const {
  extractTargetFromCall,
  isPlainRecord,
} = require('./id-routing.js');
const {
  rewriteCloudSessionSummary,
  rewriteProjectionValuesToVirtual,
  rewritePayloadToRaw,
  rewriteValueToVirtual,
} = require('./wire-rewriter.js');
const {
  AsyncQueue,
  combineSignals,
  computeBackoffMs,
  errorToRpcFailure,
  rpcError,
  withOptionalTimeout,
} = require('./stream-utils.js');
const {
  applyWorkspaceIncrementToState,
  createWorkspaceFollowOpener,
  mergeUniqueStrings,
} = require('./workspace-aggregator.js');

/**
 * Create the 5+ aggregation handlers sharing routing tables and cloud projection/list caches.
 * @param {object} deps
 * @param {import('./stream-utils.js').NormalizedBackend} deps.local
 * @param {Map<string, import('./stream-utils.js').NormalizedBackend>} deps.cloudBackends
 * @param {import('./id-routing.js').IdRouter} deps.router
 * @param {ReturnType<import('./events-mux.js').createEventsMultiplexer>} deps.eventsMux
 * @param {number} [deps.cloudListTimeoutMs]
 * @param {number} [deps.backoffBaseMs]
 * @param {number} [deps.backoffFactor]
 * @param {number} [deps.backoffMaxMs]
 * @param {boolean} [deps.jitter]
 */
function createAggregators(deps) {
  const { local, cloudBackends, router, eventsMux } = deps;
  const cloudListTimeoutMs = deps.cloudListTimeoutMs ?? 5_000;

  /** @type {Map<string, Map<string, Record<string, unknown>>>} */
  const cloudSessionCache = new Map();
  /** @type {Map<string, { values: Record<string, unknown>, asOfSeq?: number, spaceId: string }>} */
  const cloudProjectionsCache = new Map();
  /** @type {Set<() => void>} */
  const streamWakeListeners = new Set();

  /**
   * @param {string} virtualSessionId
   * @param {string} spaceId
   * @param {Record<string, unknown>} values
   * @param {number} [asOfSeq]
   */
  const recordCloudProjections = (virtualSessionId, spaceId, values, asOfSeq) => {
    const existing = cloudProjectionsCache.get(virtualSessionId);
    const merged = existing ? { ...existing.values, ...values } : { ...values };
    cloudProjectionsCache.set(virtualSessionId, {
      values: merged,
      ...(asOfSeq === undefined ? (existing?.asOfSeq === undefined ? {} : { asOfSeq: existing.asOfSeq }) : { asOfSeq }),
      spaceId,
    });
  };

  /**
   * @param {string} spaceId
   * @param {readonly Record<string, unknown>[]} summaries
   */
  const updateCloudSessionCache = (spaceId, summaries) => {
    /** @type {Map<string, Record<string, unknown>>} */
    const next = new Map();
    for (const summary of summaries) {
      if (typeof summary.sessionId !== 'string') continue;
      next.set(summary.sessionId, summary);
      if (isPlainRecord(summary.projections) && isPlainRecord(summary.projections.values)) {
        const seq = typeof summary.projections.asOfSeq === 'number' ? summary.projections.asOfSeq : undefined;
        recordCloudProjections(summary.sessionId, spaceId, summary.projections.values, seq);
      }
    }
    cloudSessionCache.set(spaceId, next);
  };

  /**
   * Synchronize cloud sessions after `$events` reconnects and push incremental
   * `api-session/added` / `api-session/removed` events without local reset.
   * @param {string} spaceId
   */
  async function syncCloudSessionsOnReconnect(spaceId) {
    const backend = cloudBackends.get(spaceId);
    if (!backend || !backend.isAvailable()) return;
    try {
      const res = await withOptionalTimeout(
        backend.rpc.call('/api', 'session/list', { args: {} }),
        cloudListTimeoutMs,
        `cloud session/list reconnect sync (${spaceId})`,
      );
      if (!res.ok || !isPlainRecord(res.value) || !Array.isArray(res.value.items)) return;
      const rewritten = res.value.items
        .filter(isPlainRecord)
        .map((item) => rewriteCloudSessionSummary(item, spaceId, router, 'connected'));
      const prevMap = cloudSessionCache.get(spaceId) ?? new Map();
      const nextIds = new Set(rewritten.map((s) => /** @type {string} */ (s.sessionId)));

      for (const summary of rewritten) {
        eventsMux.pushSyntheticFrame({
          type: 'emit',
          event: 'api-session/added',
          args: [summary],
        });
      }
      for (const oldId of prevMap.keys()) {
        if (!nextIds.has(oldId)) {
          router.remove('session', oldId);
          cloudProjectionsCache.delete(oldId);
          eventsMux.pushSyntheticFrame({
            type: 'emit',
            event: 'api-session/removed',
            args: [oldId],
          });
        }
      }
      updateCloudSessionCache(spaceId, rewritten);
    } catch {
      /* Cloud reconnect incremental sync failure is isolated; next list pull or reconnect will retry */
    }
  }

  /**
   * Wait until `signal` aborts, `ms` elapses, or `eventsMux` recovers for `spaceId`.
   * @param {number} ms
   * @param {AbortSignal} signal
   * @returns {Promise<void>}
   */
  function waitBackoffOrRecovery(ms, signal) {
    if (signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      /** @type {ReturnType<typeof setTimeout> & { unref?: () => void }} */
      const timer = setTimeout(done, Math.max(0, ms));
      if (typeof timer.unref === 'function') timer.unref();
      function done() {
        clearTimeout(timer);
        streamWakeListeners.delete(done);
        signal.removeEventListener('abort', done);
        resolve(undefined);
      }
      streamWakeListeners.add(done);
      signal.addEventListener('abort', done, { once: true });
    });
  }

  eventsMux.onRecovered((info) => {
    for (const wake of [...streamWakeListeners]) wake();
    if (info.isReconnect) {
      void syncCloudSessionsOnReconnect(info.spaceId);
    }
  });
  eventsMux.onStateChange(() => {
    for (const wake of [...streamWakeListeners]) wake();
  });

  const openWorkspaceFollow = createWorkspaceFollowOpener({
    local,
    cloudBackends,
    router,
    eventsMux,
    waitBackoffOrRecovery,
    streamWakeListeners,
    backoffBaseMs: deps.backoffBaseMs,
    backoffFactor: deps.backoffFactor,
    backoffMaxMs: deps.backoffMaxMs,
    jitter: deps.jitter,
  });

  /**
   * 2) Aggregated `session/control` stream.
   * Emits one opening `baseline` from local; delayed/reconnected cloud baselines emit `projection` updates.
   * @param {unknown} payload
   * @param {AbortSignal} signal
   * @returns {AsyncIterable<unknown>}
   */
  function openSessionControl(payload, signal) {
    if (typeof local.rpc.open !== 'function') {
      throw new Error('aggregators: local backend has no open() for session/control');
    }
    const localOpen = local.rpc.open;
    const queue = new AsyncQueue();
    const cleanup = combineSignals([signal]);
    const streamSignal = cleanup.signal;

    /** @type {Record<string, unknown>} */
    const bufferedCloudProjections = {};
    const startedSpaces = new Set();
    let baselineEmitted = false;

    /**
     * @param {string} spaceId
     * @param {Record<string, unknown>} projectionsMap
     */
    const applyCloudControlBaseline = (spaceId, projectionsMap) => {
      for (const [rawSid, rawBlock] of Object.entries(projectionsMap)) {
        if (!isPlainRecord(rawBlock)) continue;
        const virtualSid = router.toVirtualId('session', 'cloud', spaceId, rawSid);
        const asOfSeq = typeof rawBlock.asOfSeq === 'number' ? rawBlock.asOfSeq : -1;
        const rawValues = isPlainRecord(rawBlock.values) ? rawBlock.values : {};
        const values = rewriteProjectionValuesToVirtual(rawValues, spaceId, router);
        recordCloudProjections(virtualSid, spaceId, values, asOfSeq);
        if (!baselineEmitted) {
          bufferedCloudProjections[virtualSid] = { ...rawBlock, asOfSeq, values };
          continue;
        }
        const changes = Object.entries(values).map(([key, val]) => ({ key, val }));
        if (changes.length > 0) {
          queue.push({
            type: 'projection',
            sessionId: virtualSid,
            seq: asOfSeq,
            changes,
            backend: 'cloud',
            spaceId,
            cloudState: 'connected',
          });
        }
      }
    };

    /**
     * @param {string} spaceId
     * @param {Record<string, unknown>} frame
     */
    const applyCloudControlProjection = (spaceId, frame) => {
      if (typeof frame.sessionId !== 'string') return;
      const virtualSid = router.toVirtualId('session', 'cloud', spaceId, frame.sessionId);
      const seq = typeof frame.seq === 'number' ? frame.seq : 0;
      const changes = Array.isArray(frame.changes)
        ? frame.changes.map((c) => {
          if (isPlainRecord(c) && c.key === 'subagentCatalog' && Array.isArray(c.val)) {
            const wrapped = rewriteProjectionValuesToVirtual({ subagentCatalog: c.val }, spaceId, router);
            return { ...c, val: wrapped.subagentCatalog };
          }
          return c;
        })
        : [];
      /** @type {Record<string, unknown>} */
      const deltaValues = {};
      for (const c of changes) {
        if (isPlainRecord(c) && typeof c.key === 'string') deltaValues[c.key] = c.val;
      }
      recordCloudProjections(virtualSid, spaceId, deltaValues, seq);
      if (baselineEmitted) {
        queue.push({
          ...frame,
          sessionId: virtualSid,
          changes,
          backend: 'cloud',
          spaceId,
          cloudState: 'connected',
        });
      }
    };

    /**
     * @param {string} spaceId
     * @param {Record<string, unknown>} frame
     */
    const handleCloudControlFrame = (spaceId, frame) => {
      if (frame.type === 'baseline' && isPlainRecord(frame.value) && isPlainRecord(frame.value.projections)) {
        applyCloudControlBaseline(spaceId, frame.value.projections);
        return;
      }
      if (frame.type === 'projection') {
        applyCloudControlProjection(spaceId, frame);
      }
    };

    /** @param {string} spaceId */
    const runCloudSessionControl = async (spaceId) => {
      let attempt = 0;
      while (!streamSignal.aborted) {
        const backend = cloudBackends.get(spaceId);
        if (!backend || typeof backend.rpc.open !== 'function') break;
        if (!backend.isAvailable()) {
          await waitBackoffOrRecovery(computeBackoffMs(1, deps), streamSignal);
          continue;
        }
        const genCleanup = combineSignals([streamSignal]);
        const stopOnRecover = eventsMux.onRecovered((info) => {
          if (info.spaceId === spaceId && info.isReconnect) {
            genCleanup.abort(new Error('cloud session/control reconnect refresh'));
          }
        });
        try {
          for await (const rawFrame of backend.rpc.open('/api', 'session/control', payload, genCleanup.signal)) {
            if (streamSignal.aborted || genCleanup.signal.aborted) break;
            if (!isPlainRecord(rawFrame)) continue;
            attempt = 0;
            handleCloudControlFrame(spaceId, rawFrame);
          }
        } catch {
          /* Cloud session/control disconnect is isolated; local continues uninterrupted */
        } finally {
          stopOnRecover();
          genCleanup.dispose();
        }
        if (streamSignal.aborted || !cloudBackends.has(spaceId)) break;
        attempt += 1;
        await waitBackoffOrRecovery(computeBackoffMs(attempt, deps), streamSignal);
      }
    };

    const ensureControlClouds = () => {
      if (streamSignal.aborted) return;
      for (const spaceId of cloudBackends.keys()) {
        if (startedSpaces.has(spaceId)) continue;
        startedSpaces.add(spaceId);
        void runCloudSessionControl(spaceId).finally(() => { startedSpaces.delete(spaceId); });
      }
    };
    streamWakeListeners.add(ensureControlClouds);
    ensureControlClouds();

    void (async () => {
      try {
        for await (const rawFrame of localOpen('/api', 'session/control', payload, streamSignal)) {
          if (!isPlainRecord(rawFrame)) continue;
          if (rawFrame.type === 'baseline' && isPlainRecord(rawFrame.value)) {
            const localProjections = isPlainRecord(rawFrame.value.projections) ? rawFrame.value.projections : {};
            for (const sid of Object.keys(localProjections)) {
              router.registerLocal('session', sid);
            }
            baselineEmitted = true;
            queue.push({
              type: 'baseline',
              value: {
                ...rawFrame.value,
                projections: { ...localProjections, ...bufferedCloudProjections },
              },
            });
            continue;
          }
          if (rawFrame.type === 'projection' && typeof rawFrame.sessionId === 'string') {
            router.registerLocal('session', rawFrame.sessionId);
          }
          if (baselineEmitted) queue.push(rawFrame);
        }
        queue.end();
      } catch (error) {
        if (streamSignal.aborted) queue.end();
        else queue.fail(error);
      } finally {
        streamWakeListeners.delete(ensureControlClouds);
        cleanup.abort();
        cleanup.dispose();
      }
    })();

    return queue.iterate(streamSignal, () => {
      streamWakeListeners.delete(ensureControlClouds);
      cleanup.abort();
      cleanup.dispose();
    });
  }

  /**
   * 3) Aggregated `session/list` unary RPC.
   * Local never waits on offline/failing cloud; cloud rows include `backend: 'cloud'` and `cloudState`.
   * @param {unknown} payload
   * @param {AbortSignal} [signal]
   * @returns {Promise<import('./stream-utils.js').RpcResult>}
   */
  async function callSessionList(payload, signal) {
    const localPromise = local.rpc.call('/api', 'session/list', payload, signal);
    const cloudEntries = [...cloudBackends.entries()].map(([spaceId, backend]) => (async () => {
      if (!backend.isAvailable()) {
        return cachedSummariesWithState(spaceId, eventsMux.getCloudState(spaceId) || 'disconnected');
      }
      try {
        const res = await withOptionalTimeout(
          backend.rpc.call('/api', 'session/list', payload, signal),
          cloudListTimeoutMs,
          `cloud session/list (${spaceId})`,
        );
        if (!res.ok || !isPlainRecord(res.value) || !Array.isArray(res.value.items)) {
          return cachedSummariesWithState(spaceId, 'reconnecting');
        }
        const rewritten = res.value.items
          .filter(isPlainRecord)
          .map((item) => rewriteCloudSessionSummary(item, spaceId, router, 'connected'));
        updateCloudSessionCache(spaceId, rewritten);
        return rewritten;
      } catch {
        return cachedSummariesWithState(spaceId, 'reconnecting');
      }
    })());

    const localResult = await localPromise;
    if (!localResult.ok) return localResult;
    const localValue = isPlainRecord(localResult.value) ? localResult.value : {};
    const localItems = Array.isArray(localValue.items) ? localValue.items.filter(isPlainRecord) : [];
    for (const item of localItems) {
      if (typeof item.sessionId === 'string') router.registerLocal('session', item.sessionId);
    }

    const cloudGroups = await Promise.all(cloudEntries);
    const merged = [...localItems, ...cloudGroups.flat()].sort((a, b) => {
      const aTime = typeof a.updatedAt === 'number' ? a.updatedAt : 0;
      const bTime = typeof b.updatedAt === 'number' ? b.updatedAt : 0;
      return bTime - aTime;
    });
    return { ok: true, value: { ...localValue, items: merged } };
  }

  /**
   * @param {string} spaceId
   * @param {string} state
   * @returns {Record<string, unknown>[]}
   */
  function cachedSummariesWithState(spaceId, state) {
    const cached = cloudSessionCache.get(spaceId);
    if (!cached) return [];
    return [...cached.values()].map((item) => ({ ...item, backend: 'cloud', spaceId, cloudState: state }));
  }

  /**
   * 4) Aggregated `session/search` unary RPC.
   * @param {unknown} payload
   * @param {AbortSignal} [signal]
   * @returns {Promise<import('./stream-utils.js').RpcResult>}
   */
  async function callSessionSearch(payload, signal) {
    const localPromise = local.rpc.call('/api', 'session/search', payload, signal);
    const cloudSearches = [...cloudBackends.entries()].map(async ([spaceId, backend]) => {
      if (!backend.isAvailable()) return { items: [], hasMore: false };
      try {
        const res = await withOptionalTimeout(
          backend.rpc.call('/api', 'session/search', payload, signal),
          cloudListTimeoutMs,
          `cloud session/search (${spaceId})`,
        );
        if (!res.ok || !isPlainRecord(res.value)) return { items: [], hasMore: false };
        const rewritten = /** @type {Record<string, unknown>} */ (
          rewriteValueToVirtual('session/search', res.value, spaceId, router, 'connected')
        );
        return {
          items: Array.isArray(rewritten.items) ? rewritten.items : [],
          hasMore: Boolean(rewritten.hasMore),
        };
      } catch {
        return { items: [], hasMore: false };
      }
    });

    const localResult = await localPromise;
    if (!localResult.ok) return localResult;
    const localValue = isPlainRecord(localResult.value) ? localResult.value : {};
    const localItems = Array.isArray(localValue.items) ? localValue.items : [];
    for (const item of localItems) {
      if (isPlainRecord(item) && typeof item.sessionId === 'string') router.registerLocal('session', item.sessionId);
    }

    const cloudResults = await Promise.all(cloudSearches);
    const mergedItems = [...localItems, ...cloudResults.flatMap((r) => r.items)];
    const hasMore = Boolean(localValue.hasMore) || cloudResults.some((r) => r.hasMore);
    return { ok: true, value: { items: mergedItems, hasMore } };
  }

  /**
   * 5) `session/projections` RPC with cloud routing, subagent catalog virtual ID rewriting,
   * and cached degraded fallback when cloud is temporarily offline.
   * @param {unknown} payload
   * @param {AbortSignal} [signal]
   * @returns {Promise<import('./stream-utils.js').RpcResult>}
   */
  async function callSessionProjections(payload, signal) {
    const target = extractTargetFromCall('session/projections', payload, router);
    if (target.kind === 'conflict' || target.kind === 'missing-target') {
      return rpcError('gateway/bad-request', target.error || 'session/projections requires a sessionId');
    }
    if (target.backend !== 'cloud' || !target.spaceId || !target.virtualId) {
      return local.rpc.call('/api', 'session/projections', payload, signal);
    }
    const spaceId = target.spaceId;
    const virtualId = target.virtualId;
    const backend = cloudBackends.get(spaceId);
    /** @returns {import('./stream-utils.js').RpcResult | null} */
    const cachedFallback = () => {
      const cached = cloudProjectionsCache.get(virtualId);
      if (!cached) return null;
      return {
        ok: true,
        value: {
          kind: 'migration-required',
          values: cached.values,
          backend: 'cloud',
          spaceId,
          cloudState: eventsMux.getCloudState(spaceId),
          cached: true,
        },
      };
    };

    if (!backend || !backend.isAvailable()) {
      return cachedFallback() ?? rpcError('gateway/carrier-lost', `cloud space "${spaceId}" is unavailable`, { spaceId });
    }
    const rawPayload = rewritePayloadToRaw('session/projections', payload, 'cloud', spaceId, router);
    try {
      const res = await backend.rpc.call('/api', 'session/projections', rawPayload, signal);
      if (!res.ok) {
        return cachedFallback() ?? res;
      }
      if (res.value === null) return res;
      const rewritten = rewriteValueToVirtual('session/projections', res.value, spaceId, router, 'connected');
      if (isPlainRecord(rewritten) && isPlainRecord(rewritten.values)) {
        const seq = typeof rewritten.asOfSeq === 'number' ? rewritten.asOfSeq : undefined;
        recordCloudProjections(virtualId, spaceId, rewritten.values, seq);
      }
      return { ok: true, value: rewritten };
    } catch (error) {
      return cachedFallback() ?? errorToRpcFailure(error, 'gateway/carrier-lost');
    }
  }

  /**
   * 6) Aggregated `sessionStatus/follow` stream (keeps unread badges working across local & cloud).
   * @param {unknown} payload
   * @param {AbortSignal} signal
   * @returns {AsyncIterable<unknown>}
   */
  function openSessionStatusFollow(payload, signal) {
    if (typeof local.rpc.open !== 'function') {
      throw new Error('aggregators: local backend has no open() for sessionStatus/follow');
    }
    const localOpen = local.rpc.open;
    const queue = new AsyncQueue();
    const cleanup = combineSignals([signal]);
    const streamSignal = cleanup.signal;
    let baselineEmitted = false;
    /** @type {Record<string, unknown>[]} */
    const preBaselineCloudItems = [];

    /** @param {string} spaceId @param {Record<string, unknown>} rawFrame */
    const handleCloudStatus = (spaceId, rawFrame) => {
      if (rawFrame.type === 'baseline' && Array.isArray(rawFrame.items)) {
        const items = rawFrame.items.map((item) => (isPlainRecord(item) && typeof item.sessionId === 'string'
          ? { ...item, sessionId: router.toVirtualId('session', 'cloud', spaceId, item.sessionId), backend: 'cloud', spaceId }
          : item));
        if (!baselineEmitted) {
          preBaselineCloudItems.push(...items);
        } else {
          for (const state of items) queue.push({ type: 'changed', state });
        }
        return;
      }
      if (rawFrame.type === 'changed' && isPlainRecord(rawFrame.state) && typeof rawFrame.state.sessionId === 'string') {
        const state = {
          ...rawFrame.state,
          sessionId: router.toVirtualId('session', 'cloud', spaceId, rawFrame.state.sessionId),
          backend: 'cloud',
          spaceId,
        };
        if (baselineEmitted) queue.push({ type: 'changed', state });
      }
    };

    for (const [spaceId, backend] of cloudBackends.entries()) {
      if (typeof backend.rpc.open !== 'function') continue;
      const cloudOpen = backend.rpc.open;
      void (async () => {
        let attempt = 0;
        while (!streamSignal.aborted) {
          if (!backend.isAvailable()) {
            await waitBackoffOrRecovery(computeBackoffMs(1, deps), streamSignal);
            continue;
          }
          try {
            for await (const frame of cloudOpen('/api', 'sessionStatus/follow', payload, streamSignal)) {
              if (streamSignal.aborted) break;
              if (isPlainRecord(frame)) {
                attempt = 0;
                handleCloudStatus(spaceId, frame);
              }
            }
          } catch {
            /* Cloud sessionStatus/follow error isolated from local stream */
          }
          if (streamSignal.aborted) break;
          attempt += 1;
          await waitBackoffOrRecovery(computeBackoffMs(attempt, deps), streamSignal);
        }
      })();
    }

    void (async () => {
      try {
        for await (const frame of localOpen('/api', 'sessionStatus/follow', payload, streamSignal)) {
          if (!isPlainRecord(frame)) continue;
          if (frame.type === 'baseline' && Array.isArray(frame.items)) {
            baselineEmitted = true;
            queue.push({ type: 'baseline', items: [...frame.items, ...preBaselineCloudItems] });
          } else {
            queue.push(frame);
          }
        }
        queue.end();
      } catch (error) {
        if (streamSignal.aborted) queue.end();
        else queue.fail(error);
      } finally {
        cleanup.abort();
        cleanup.dispose();
      }
    })();

    return queue.iterate(streamSignal, () => {
      cleanup.abort();
      cleanup.dispose();
    });
  }

  return {
    callSessionList,
    callSessionProjections,
    callSessionSearch,
    cloudProjectionsCache,
    cloudSessionCache,
    openSessionControl,
    openSessionStatusFollow,
    openWorkspaceFollow,
    syncCloudSessionsOnReconnect,
  };
}

module.exports = {
  applyWorkspaceIncrementToState,
  createAggregators,
  mergeUniqueStrings,
};
