'use strict';

/**
 * Bidirectional wire-level ID rewriting for cloud RPC calls, responses,
 * and stream frames (`cloud:<spaceId>:<rawId>` <-> `<rawId>`).
 */

const {
  isPlainRecord,
  normalizeEndpoint,
} = require('./id-routing.js');

const SESSION_ID_FIELDS = new Set([
  'sessionId',
  'agentId',
  'workspaceFileScopeId',
  'childSessionId',
  'parentSessionId',
  'beforeSessionId',
]);
const WORKSPACE_ID_FIELDS = new Set(['workspaceId', 'beforeWorkspaceId']);

/**
 * @typedef {'local' | 'cloud'} BackendKind
 * @typedef {'session' | 'workspace'} EntityKind
 */

/**
 * @param {string} key
 * @param {unknown} fieldVal
 * @param {BackendKind} backend
 * @param {string | null} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @returns {unknown}
 */
function rewriteFieldToRaw(key, fieldVal, backend, spaceId, router) {
  if (typeof fieldVal === 'string' && SESSION_ID_FIELDS.has(key)) {
    return router.toRawId('session', fieldVal, backend, spaceId);
  }
  if (typeof fieldVal === 'string' && WORKSPACE_ID_FIELDS.has(key)) {
    return router.toRawId('workspace', fieldVal, backend, spaceId);
  }
  if (key === 'address' && isPlainRecord(fieldVal)) {
    return rewriteValueIdsToRaw(fieldVal, backend, spaceId, router);
  }
  if (key === 'target' && isPlainRecord(fieldVal) && fieldVal.kind === 'session') {
    return rewriteValueIdsToRaw(fieldVal, backend, spaceId, router);
  }
  if (key === 'request' || key === 'options') {
    return rewriteValueIdsToRaw(fieldVal, backend, spaceId, router);
  }
  return fieldVal;
}

/**
 * Clone JSON-like value and replace virtual cloud IDs with raw backend IDs on known routing fields.
 * @param {unknown} value
 * @param {BackendKind} backend
 * @param {string | null} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @returns {unknown}
 */
function rewriteValueIdsToRaw(value, backend, spaceId, router) {
  if (Array.isArray(value)) {
    return value.map((item) => rewriteValueIdsToRaw(item, backend, spaceId, router));
  }
  if (!isPlainRecord(value)) return value;
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [key, fieldVal] of Object.entries(value)) {
    out[key] = rewriteFieldToRaw(key, fieldVal, backend, spaceId, router);
  }
  return out;
}

/**
 * Rewrite an outgoing RPC payload so cloud virtual IDs (`cloud:<spaceId>:<rawId>`) become `<rawId>`.
 * @param {string} endpoint
 * @param {unknown} payload
 * @param {BackendKind} backend
 * @param {string | null} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @returns {unknown}
 */
function rewritePayloadToRaw(endpoint, payload, backend, spaceId, router) {
  if (backend === 'local') return payload;
  const normalized = normalizeEndpoint(endpoint);
  if (isPlainRecord(payload) && Object.hasOwn(payload, 'args')) {
    const args = payload.args;
    if (Array.isArray(args)) {
      const nextArgs = args.map((item, idx) => {
        if (idx === 0 && typeof item === 'string' && normalized === 'subagents/interruptByUser') {
          return router.toRawId('session', item, backend, spaceId);
        }
        return rewriteValueIdsToRaw(item, backend, spaceId, router);
      });
      return { ...payload, args: nextArgs };
    }
    return { ...payload, args: rewriteValueIdsToRaw(args, backend, spaceId, router) };
  }
  return rewriteValueIdsToRaw(payload, backend, spaceId, router);
}

/**
 * Rewrite `subagentCatalog` entries inside projection values without adding unexpected projection keys.
 * @param {Record<string, unknown>} values
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @returns {Record<string, unknown>}
 */
function rewriteProjectionValuesToVirtual(values, spaceId, router) {
  if (!Array.isArray(values.subagentCatalog)) return values;
  return {
    ...values,
    subagentCatalog: values.subagentCatalog.map((entry) => {
      if (!isPlainRecord(entry) || typeof entry.id !== 'string') return entry;
      return { ...entry, id: router.toVirtualId('session', 'cloud', spaceId, entry.id) };
    }),
  };
}

/**
 * Rewrite a `SessionSummary` object returned from cloud into a virtual-ID summary with `backend: 'cloud'`.
 * @param {Record<string, unknown>} summary
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @param {string} [cloudState]
 * @returns {Record<string, unknown>}
 */
function rewriteCloudSessionSummary(summary, spaceId, router, cloudState = 'connected') {
  /** @type {Record<string, unknown>} */
  const out = { ...summary, backend: 'cloud', spaceId, cloudState };
  if (typeof summary.sessionId === 'string') {
    out.sessionId = router.toVirtualId('session', 'cloud', spaceId, summary.sessionId);
  }
  if (typeof summary.parentSessionId === 'string') {
    out.parentSessionId = router.toVirtualId('session', 'cloud', spaceId, summary.parentSessionId);
  }
  if (isPlainRecord(summary.projections) && isPlainRecord(summary.projections.values)) {
    out.projections = {
      ...summary.projections,
      values: rewriteProjectionValuesToVirtual(summary.projections.values, spaceId, router),
    };
  }
  return out;
}

/**
 * Rewrite a `WorkspaceView` object returned from cloud into a virtual-ID view with `backend: 'cloud'`.
 * @param {Record<string, unknown>} view
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @param {string} [cloudState]
 * @returns {Record<string, unknown>}
 */
function rewriteCloudWorkspaceView(view, spaceId, router, cloudState = 'connected') {
  /** @type {Record<string, unknown>} */
  const out = { ...view, backend: 'cloud', spaceId, cloudState };
  if (typeof view.workspaceId === 'string') {
    out.workspaceId = router.toVirtualId('workspace', 'cloud', spaceId, view.workspaceId);
  }
  if (Array.isArray(view.sessionIds)) {
    out.sessionIds = view.sessionIds.map((sid) =>
      typeof sid === 'string' ? router.toVirtualId('session', 'cloud', spaceId, sid) : sid);
  }
  return out;
}

/**
 * Rewrite a `WorkspaceBaseline` returned from cloud into virtual IDs.
 * @param {Record<string, unknown>} baseline
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @param {string} [cloudState]
 * @returns {Record<string, unknown>}
 */
function rewriteCloudWorkspaceBaseline(baseline, spaceId, router, cloudState = 'connected') {
  const mapSessionList = (/** @type {unknown} */ list) => (Array.isArray(list)
    ? list.map((sid) => (typeof sid === 'string' ? router.toVirtualId('session', 'cloud', spaceId, sid) : sid))
    : []);
  return {
    ...baseline,
    items: Array.isArray(baseline.items)
      ? baseline.items.map((item) => (isPlainRecord(item)
        ? rewriteCloudWorkspaceView(item, spaceId, router, cloudState)
        : item))
      : [],
    archivedSessionIds: mapSessionList(baseline.archivedSessionIds),
    pinnedSessionIds: mapSessionList(baseline.pinnedSessionIds),
  };
}

/**
 * @param {unknown} list
 * @param {EntityKind} kind
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @returns {unknown}
 */
function rewriteIdArray(list, kind, spaceId, router) {
  if (!Array.isArray(list)) return list;
  return list.map((id) =>
    typeof id === 'string' ? router.toVirtualId(kind, 'cloud', spaceId, id) : id);
}

/**
 * @param {Record<string, unknown>} value
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @param {string} cloudState
 * @returns {Record<string, unknown>}
 */
function rewriteSessionListToVirtual(value, spaceId, router, cloudState) {
  if (!Array.isArray(value.items)) return value;
  return {
    ...value,
    items: value.items.map((item) =>
      isPlainRecord(item) ? rewriteCloudSessionSummary(item, spaceId, router, cloudState) : item),
  };
}

/**
 * @param {Record<string, unknown>} value
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @param {string} cloudState
 * @returns {Record<string, unknown>}
 */
function rewriteSessionSearchToVirtual(value, spaceId, router, cloudState) {
  if (!Array.isArray(value.items)) return value;
  return {
    ...value,
    items: value.items.map((item) => {
      if (!isPlainRecord(item) || typeof item.sessionId !== 'string') return item;
      return {
        ...item,
        sessionId: router.toVirtualId('session', 'cloud', spaceId, item.sessionId),
        backend: 'cloud',
        spaceId,
        cloudState,
      };
    }),
  };
}

/**
 * @param {Record<string, unknown>} value
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @param {string} cloudState
 * @returns {Record<string, unknown>}
 */
function rewriteSessionProjectionsToVirtual(value, spaceId, router, cloudState) {
  const values = isPlainRecord(value.values)
    ? rewriteProjectionValuesToVirtual(value.values, spaceId, router)
    : value.values;
  return { ...value, values, backend: 'cloud', spaceId, cloudState };
}

/**
 * @param {Record<string, unknown>} frame
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @returns {Record<string, unknown>}
 */
function rewriteSessionFollowFrameToVirtual(frame, spaceId, router) {
  if (frame.type !== 'snapshot' || !isPlainRecord(frame.header)) return frame;
  const header = { ...frame.header };
  if (typeof header.id === 'string') {
    header.id = router.toVirtualId('session', 'cloud', spaceId, header.id);
  }
  if (typeof header.parentSession === 'string') {
    header.parentSession = router.toVirtualId('session', 'cloud', spaceId, header.parentSession);
  }
  /** @type {Record<string, unknown>} */
  const next = { ...frame, header };
  if (isPlainRecord(frame.projections) && isPlainRecord(frame.projections.values)) {
    next.projections = {
      ...frame.projections,
      values: rewriteProjectionValuesToVirtual(frame.projections.values, spaceId, router),
    };
  }
  return next;
}

/**
 * @param {Record<string, unknown>} frame
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @param {string} cloudState
 * @returns {Record<string, unknown>}
 */
function rewriteWorkspaceFollowFrameToVirtual(frame, spaceId, router, cloudState) {
  switch (frame.type) {
    case 'baseline':
    case 'replace':
      return isPlainRecord(frame.value)
        ? { ...frame, value: rewriteCloudWorkspaceBaseline(frame.value, spaceId, router, cloudState) }
        : frame;
    case 'upsert':
      return isPlainRecord(frame.workspace)
        ? { ...frame, workspace: rewriteCloudWorkspaceView(frame.workspace, spaceId, router, cloudState) }
        : frame;
    case 'remove':
      return typeof frame.workspaceId === 'string'
        ? { ...frame, workspaceId: router.toVirtualId('workspace', 'cloud', spaceId, frame.workspaceId) }
        : frame;
    case 'order':
      return { ...frame, workspaceIds: rewriteIdArray(frame.workspaceIds, 'workspace', spaceId, router) };
    case 'archived':
      return { ...frame, archivedSessionIds: rewriteIdArray(frame.archivedSessionIds, 'session', spaceId, router) };
    case 'pinned':
      return { ...frame, pinnedSessionIds: rewriteIdArray(frame.pinnedSessionIds, 'session', spaceId, router) };
    default:
      return frame;
  }
}

/**
 * @param {string} normalized
 * @param {Record<string, unknown>} value
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @param {string} cloudState
 * @returns {Record<string, unknown>}
 */
function rewriteWorkspaceValueToVirtual(normalized, value, spaceId, router, cloudState) {
  if (normalized === 'workspace/follow') {
    return rewriteWorkspaceFollowFrameToVirtual(value, spaceId, router, cloudState);
  }
  const out = { ...value };
  if (isPlainRecord(value.workspace)) {
    out.workspace = rewriteCloudWorkspaceView(value.workspace, spaceId, router, cloudState);
  }
  if (Array.isArray(value.workspaceIds)) {
    out.workspaceIds = rewriteIdArray(value.workspaceIds, 'workspace', spaceId, router);
  }
  if (Array.isArray(value.archivedSessionIds)) {
    out.archivedSessionIds = rewriteIdArray(value.archivedSessionIds, 'session', spaceId, router);
  }
  if (Array.isArray(value.pinnedSessionIds)) {
    out.pinnedSessionIds = rewriteIdArray(value.pinnedSessionIds, 'session', spaceId, router);
  }
  return out;
}

/**
 * Rewrite incoming cloud RPC/stream values so IDs become virtual `cloud:<spaceId>:<rawId>` IDs.
 * @param {string} endpoint
 * @param {unknown} value
 * @param {string} spaceId
 * @param {import('./id-routing.js').IdRouter} router
 * @param {string} [cloudState]
 * @returns {unknown}
 */
function rewriteValueToVirtual(endpoint, value, spaceId, router, cloudState = 'connected') {
  if (!isPlainRecord(value)) return value;
  const normalized = normalizeEndpoint(endpoint);
  if (normalized === 'session/create' || normalized === 'session/fork') {
    if (typeof value.sessionId !== 'string') return value;
    return {
      ...value,
      sessionId: router.toVirtualId('session', 'cloud', spaceId, value.sessionId),
      backend: 'cloud',
      spaceId,
    };
  }
  if (normalized === 'session/delete') {
    return {
      ...value,
      deletedSessionIds: rewriteIdArray(value.deletedSessionIds, 'session', spaceId, router),
      archivedSessionIds: rewriteIdArray(value.archivedSessionIds, 'session', spaceId, router),
    };
  }
  if (normalized === 'session/list') return rewriteSessionListToVirtual(value, spaceId, router, cloudState);
  if (normalized === 'session/search') return rewriteSessionSearchToVirtual(value, spaceId, router, cloudState);
  if (normalized === 'session/projections') return rewriteSessionProjectionsToVirtual(value, spaceId, router, cloudState);
  if (normalized === 'session/follow') return rewriteSessionFollowFrameToVirtual(value, spaceId, router);
  if (normalized.startsWith('workspace/')) return rewriteWorkspaceValueToVirtual(normalized, value, spaceId, router, cloudState);
  return value;
}

module.exports = {
  rewriteCloudSessionSummary,
  rewriteCloudWorkspaceBaseline,
  rewriteCloudWorkspaceView,
  rewritePayloadToRaw,
  rewriteProjectionValuesToVirtual,
  rewriteValueToVirtual,
};
