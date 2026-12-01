'use strict';

/**
 * Aggregated `workspace/follow` dual-stream handler.
 * Emits the single opening `baseline` immediately when local responds (never blocked by cloud),
 * merges delayed/reconnected cloud baselines via `replace`, and marks cloud items with
 * `backend: 'cloud'` and `cloudState` during reconnects.
 */

const { isPlainRecord } = require('./id-routing.js');
const { rewriteValueToVirtual } = require('./wire-rewriter.js');
const {
  AsyncQueue,
  combineSignals,
  computeBackoffMs,
} = require('./stream-utils.js');

/**
 * Deduplicate string arrays while preserving insertion order.
 * @param {readonly unknown[]} arrays
 * @returns {string[]}
 */
function mergeUniqueStrings(arrays) {
  /** @type {string[]} */
  const out = [];
  const seen = new Set();
  for (const list of arrays) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === 'string' && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
  }
  return out;
}

/**
 * @param {Record<string, unknown>} state
 * @param {Record<string, unknown>} workspace
 */
function upsertWorkspaceInState(state, workspace) {
  const items = Array.isArray(state.items) ? [...state.items] : [];
  const idx = items.findIndex((item) => isPlainRecord(item) && item.workspaceId === workspace.workspaceId);
  if (idx === -1) items.unshift(workspace);
  else items[idx] = workspace;
  state.items = items;
}

/**
 * @param {Record<string, unknown>} state
 * @param {readonly unknown[]} workspaceIds
 */
function reorderWorkspacesInState(state, workspaceIds) {
  if (!Array.isArray(state.items)) return;
  const rank = new Map(workspaceIds.map((id, index) => [id, index]));
  state.items = [...state.items].sort((left, right) => {
    const lId = isPlainRecord(left) ? left.workspaceId : '';
    const rId = isPlainRecord(right) ? right.workspaceId : '';
    return (rank.get(lId) ?? Number.MAX_SAFE_INTEGER) - (rank.get(rId) ?? Number.MAX_SAFE_INTEGER);
  });
}

/**
 * Apply a single workspace follow increment to a mutable space baseline snapshot.
 * @param {Record<string, unknown>} state
 * @param {Record<string, unknown>} frame
 * @returns {void}
 */
function applyWorkspaceIncrementToState(state, frame) {
  switch (frame.type) {
    case 'baseline':
    case 'replace': {
      if (!isPlainRecord(frame.value)) return;
      state.items = Array.isArray(frame.value.items) ? [...frame.value.items] : [];
      state.archivedSessionIds = Array.isArray(frame.value.archivedSessionIds) ? [...frame.value.archivedSessionIds] : [];
      state.pinnedSessionIds = Array.isArray(frame.value.pinnedSessionIds) ? [...frame.value.pinnedSessionIds] : [];
      if (typeof frame.value.scratchCwd === 'string') state.scratchCwd = frame.value.scratchCwd;
      return;
    }
    case 'upsert':
      if (isPlainRecord(frame.workspace)) upsertWorkspaceInState(state, frame.workspace);
      return;
    case 'remove':
      if (typeof frame.workspaceId === 'string' && Array.isArray(state.items)) {
        state.items = state.items.filter((item) => !isPlainRecord(item) || item.workspaceId !== frame.workspaceId);
      }
      return;
    case 'order':
      if (Array.isArray(frame.workspaceIds)) reorderWorkspacesInState(state, frame.workspaceIds);
      return;
    case 'archived':
      if (Array.isArray(frame.archivedSessionIds)) state.archivedSessionIds = [...frame.archivedSessionIds];
      return;
    case 'pinned':
      if (Array.isArray(frame.pinnedSessionIds)) state.pinnedSessionIds = [...frame.pinnedSessionIds];
      return;
    default:
      return;
  }
}

/**
 * Register all local workspace and session IDs from a local workspace baseline.
 * @param {Record<string, unknown>} value
 * @param {import('./id-routing.js').IdRouter} router
 */
function registerLocalWorkspaceBaseline(value, router) {
  if (Array.isArray(value.items)) {
    for (const item of value.items) {
      if (!isPlainRecord(item)) continue;
      if (typeof item.workspaceId === 'string') router.registerLocal('workspace', item.workspaceId);
      if (Array.isArray(item.sessionIds)) {
        for (const sid of item.sessionIds) {
          if (typeof sid === 'string') router.registerLocal('session', sid);
        }
      }
    }
  }
  for (const field of ['archivedSessionIds', 'pinnedSessionIds']) {
    const list = value[field];
    if (!Array.isArray(list)) continue;
    for (const sid of list) {
      if (typeof sid === 'string') router.registerLocal('session', sid);
    }
  }
}

/**
 * Mark cached cloud workspace items in a baseline with updated connection state.
 * @param {Record<string, unknown>} state
 * @param {string} spaceId
 * @param {string} cloudState
 * @returns {Record<string, unknown>}
 */
function markWorkspaceStateCloudStatus(state, spaceId, cloudState) {
  const items = Array.isArray(state.items)
    ? state.items.map((item) => (isPlainRecord(item)
      ? { ...item, backend: 'cloud', spaceId, cloudState }
      : item))
    : [];
  return { ...state, items };
}

/**
 * Build merged workspace baseline across local and all cloud spaces.
 * @param {Record<string, unknown>} localState
 * @param {Map<string, Record<string, unknown>>} cloudStates
 * @returns {Record<string, unknown>}
 */
function buildMergedWorkspaceBaseline(localState, cloudStates) {
  const cloudItems = [];
  const archivedLists = [localState.archivedSessionIds];
  const pinnedLists = [localState.pinnedSessionIds];
  for (const cs of cloudStates.values()) {
    if (Array.isArray(cs.items)) cloudItems.push(...cs.items);
    archivedLists.push(cs.archivedSessionIds);
    pinnedLists.push(cs.pinnedSessionIds);
  }
  const localItems = Array.isArray(localState.items) ? localState.items : [];
  return {
    items: [...localItems, ...cloudItems],
    archivedSessionIds: mergeUniqueStrings(archivedLists),
    pinnedSessionIds: mergeUniqueStrings(pinnedLists),
    scratchCwd: typeof localState.scratchCwd === 'string' ? localState.scratchCwd : '',
  };
}

/**
 * Create the `openWorkspaceFollow` handler.
 * @param {object} deps
 * @param {import('./stream-utils.js').NormalizedBackend} deps.local
 * @param {Map<string, import('./stream-utils.js').NormalizedBackend>} deps.cloudBackends
 * @param {import('./id-routing.js').IdRouter} deps.router
 * @param {ReturnType<import('./events-mux.js').createEventsMultiplexer>} deps.eventsMux
 * @param {(ms: number, signal: AbortSignal) => Promise<void>} deps.waitBackoffOrRecovery
 * @param {Set<() => void>} deps.streamWakeListeners
 * @param {number} [deps.backoffBaseMs]
 * @param {number} [deps.backoffFactor]
 * @param {number} [deps.backoffMaxMs]
 * @param {boolean} [deps.jitter]
 */
function createWorkspaceFollowOpener(deps) {
  const { local, cloudBackends, router, eventsMux, waitBackoffOrRecovery, streamWakeListeners } = deps;

  /**
   * @param {unknown} payload
   * @param {AbortSignal} signal
   * @returns {AsyncIterable<unknown>}
   */
  return function openWorkspaceFollow(payload, signal) {
    if (typeof local.rpc.open !== 'function') {
      throw new Error('aggregators: local backend has no open() for workspace/follow');
    }
    const localOpen = local.rpc.open;
    const queue = new AsyncQueue();
    const cleanup = combineSignals([signal]);
    const streamSignal = cleanup.signal;

    /** @type {Record<string, unknown>} */
    const localState = { items: [], archivedSessionIds: [], pinnedSessionIds: [], scratchCwd: '' };
    /** @type {Map<string, Record<string, unknown>>} */
    const cloudStates = new Map();
    const startedSpaces = new Set();
    let baselineEmitted = false;

    const emitMergedOrder = () => {
      const baseline = buildMergedWorkspaceBaseline(localState, cloudStates);
      const ids = /** @type {unknown[]} */ (baseline.items)
        .filter(isPlainRecord)
        .map((w) => w.workspaceId)
        .filter((id) => typeof id === 'string');
      queue.push({ type: 'order', workspaceIds: ids });
    };

    /** @param {Record<string, unknown>} frame */
    const handleLocalFrame = (frame) => {
      applyWorkspaceIncrementToState(localState, frame);
      if (frame.type === 'baseline') {
        if (isPlainRecord(frame.value)) registerLocalWorkspaceBaseline(frame.value, router);
        baselineEmitted = true;
        queue.push({ type: 'baseline', value: buildMergedWorkspaceBaseline(localState, cloudStates) });
        return;
      }
      if (!baselineEmitted) return;
      if (frame.type === 'replace') {
        if (isPlainRecord(frame.value)) registerLocalWorkspaceBaseline(frame.value, router);
        queue.push({ type: 'replace', value: buildMergedWorkspaceBaseline(localState, cloudStates) });
        return;
      }
      if (frame.type === 'order') { emitMergedOrder(); return; }
      if (frame.type === 'archived') {
        queue.push({ type: 'archived', archivedSessionIds: buildMergedWorkspaceBaseline(localState, cloudStates).archivedSessionIds });
        return;
      }
      if (frame.type === 'pinned') {
        queue.push({ type: 'pinned', pinnedSessionIds: buildMergedWorkspaceBaseline(localState, cloudStates).pinnedSessionIds });
        return;
      }
      if (frame.type === 'upsert' && isPlainRecord(frame.workspace) && typeof frame.workspace.workspaceId === 'string') {
        router.registerLocal('workspace', frame.workspace.workspaceId);
      } else if (frame.type === 'remove' && typeof frame.workspaceId === 'string') {
        router.remove('workspace', frame.workspaceId);
      }
      queue.push(frame);
    };

    /** @param {string} spaceId @param {Record<string, unknown>} rewritten */
    const handleCloudFrame = (spaceId, rewritten) => {
      let cs = cloudStates.get(spaceId);
      if (!cs) {
        cs = { items: [], archivedSessionIds: [], pinnedSessionIds: [] };
        cloudStates.set(spaceId, cs);
      }
      applyWorkspaceIncrementToState(cs, rewritten);
      if (!baselineEmitted) return;
      if (rewritten.type === 'baseline' || rewritten.type === 'replace') {
        queue.push({ type: 'replace', value: buildMergedWorkspaceBaseline(localState, cloudStates) });
        return;
      }
      if (rewritten.type === 'order') { emitMergedOrder(); return; }
      if (rewritten.type === 'archived') {
        queue.push({ type: 'archived', archivedSessionIds: buildMergedWorkspaceBaseline(localState, cloudStates).archivedSessionIds });
        return;
      }
      if (rewritten.type === 'pinned') {
        queue.push({ type: 'pinned', pinnedSessionIds: buildMergedWorkspaceBaseline(localState, cloudStates).pinnedSessionIds });
        return;
      }
      if (rewritten.type === 'remove' && typeof rewritten.workspaceId === 'string') {
        router.remove('workspace', rewritten.workspaceId);
      }
      queue.push(rewritten);
    };

    /** @param {string} spaceId */
    const runCloudWorkspaceFollow = async (spaceId) => {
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
            genCleanup.abort(new Error('cloud workspace/follow reconnect refresh'));
          }
        });
        try {
          for await (const rawFrame of backend.rpc.open('/api', 'workspace/follow', payload, genCleanup.signal)) {
            if (streamSignal.aborted || genCleanup.signal.aborted) break;
            if (!isPlainRecord(rawFrame)) continue;
            attempt = 0;
            const rewritten = /** @type {Record<string, unknown>} */ (
              rewriteValueToVirtual('workspace/follow', rawFrame, spaceId, router, 'connected')
            );
            handleCloudFrame(spaceId, rewritten);
          }
        } catch {
          /* Cloud workspace/follow error is isolated; local continues uninterrupted */
        } finally {
          stopOnRecover();
          genCleanup.dispose();
        }
        if (streamSignal.aborted || !cloudBackends.has(spaceId)) break;
        const cs = cloudStates.get(spaceId);
        if (cs && baselineEmitted) {
          const nextState = backend.isAvailable() ? 'reconnecting' : 'disconnected';
          cloudStates.set(spaceId, markWorkspaceStateCloudStatus(cs, spaceId, nextState));
          queue.push({ type: 'replace', value: buildMergedWorkspaceBaseline(localState, cloudStates) });
        }
        attempt += 1;
        await waitBackoffOrRecovery(computeBackoffMs(attempt, deps), streamSignal);
      }
    };

    const ensureWorkspaceClouds = () => {
      if (streamSignal.aborted) return;
      for (const spaceId of cloudBackends.keys()) {
        if (startedSpaces.has(spaceId)) continue;
        startedSpaces.add(spaceId);
        void runCloudWorkspaceFollow(spaceId).finally(() => { startedSpaces.delete(spaceId); });
      }
    };
    streamWakeListeners.add(ensureWorkspaceClouds);
    ensureWorkspaceClouds();

    void (async () => {
      try {
        for await (const rawFrame of localOpen('/api', 'workspace/follow', payload, streamSignal)) {
          if (isPlainRecord(rawFrame)) handleLocalFrame(rawFrame);
        }
        queue.end();
      } catch (error) {
        if (streamSignal.aborted) queue.end();
        else queue.fail(error);
      } finally {
        streamWakeListeners.delete(ensureWorkspaceClouds);
        cleanup.abort();
        cleanup.dispose();
      }
    })();

    return queue.iterate(streamSignal, () => {
      streamWakeListeners.delete(ensureWorkspaceClouds);
      cleanup.abort();
      cleanup.dispose();
    });
  };
}

module.exports = {
  applyWorkspaceIncrementToState,
  createWorkspaceFollowOpener,
  mergeUniqueStrings,
};
