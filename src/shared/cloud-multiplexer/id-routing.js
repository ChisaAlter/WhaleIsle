'use strict';

/**
 * Cloud namespace ID encoding/decoding, authoritative routing table,
 * collision avoidance against local UUIDs, and RPC endpoint/payload target resolution.
 */

const CLOUD_ID_PREFIX = 'cloud:';
const CLOUD_EVENT_ID_PREFIX = 'cloud::';
const SPACE_ID_INVALID_RE = /[:/\s\u0000-\u001f\u007f]/;

/**
 * Host-global namespaces that ALWAYS route to the local Host explicitly,
 * never ambiguously falling back or leaking to cloud workspaces.
 */
const HOST_GLOBAL_NAMESPACES = new Set([
  'settings',
  'credentials',
  'llm',
  'mcpServers',
  'account',
  'authorization',
  'mcpManager',
  'pluginManager',
  'pluginMarket',
  'pluginInventory',
  'pluginEvents',
  'pluginRegistryProbe',
  'productAnalytics',
  'remoteConnection',
  'remoteAccess',
  'connectorAccounts',
  'speech',
  'cotTranslation',
  'cuaAccess',
  'web',
  'deepseekChatImport',
  'liveshareShares',
  'directoryPicker',
]);

/** Specific global methods inside mixed namespaces that also route local. */
const HOST_GLOBAL_METHODS = new Set([
  'session/modelCatalog',
  'session/initializeDefaultModel',
  'session/canOpenWorkspacePath',
  'session/openWorkspacePath',
  'session/workspacePathApplications',
  'workspace/initializeDefault',
  'permissionPresets/catalog',
  'agentPresets/list',
  'agentPresets/read',
  'officeKit/generation',
  'schedule/deliveryLimits',
  'schedule/catalog',
  'schedule/deleteInactive',
  'dynamicCordisRunner/inventory',
  'dynamicCordisRunner/syncInspectManifest',
]);

/**
 * Endpoints whose requests carry optional sessionId/target; when absent they
 * belong to the local Host by default.
 */
const OPTIONAL_SESSION_LOCAL_DEFAULT_NAMESPACES = new Set([
  'schedule',
  'skillInventory',
]);

const OPTIONAL_SESSION_LOCAL_DEFAULT_METHODS = new Set([
  'dynamicCordisRunner/resolveRequestRun',
  'dynamicCordisRunner/invoke',
  'forgePanel/changeRequestStates',
  'forgePanel/reviewLists',
  'forgePanel/reviewCount',
  'forgePanel/reviewRefresh',
  'forgePanel/reviewPoll',
  'forgePanel/reviewChangeRequest',
  'forgePanel/reviewDescription',
  'forgePanel/reviewChecks',
  'forgePanel/reviewThreads',
  'forgePanel/reviewThreadWrite',
  'forgePanel/reviewSubmit',
  'forgePanel/reviewDiff',
  'forgePanel/reviewCommits',
  'forgePanel/reviewText',
  'forgePanel/reviewViewed',
  'forgePanel/reviewSetViewed',
  'forgePanel/reviewMarkReady',
  'forgePanel/reviewMerge',
  'forgePanel/reviewRerunChecks',
  'forgePanel/reviewRequestReviews',
  'forgePanel/reviewReviewerCandidates',
  'forgePanel/reviewUpdateBranch',
  'forgePanel/extensions',
]);

/**
 * 20+ Session/Workspace-scoped namespaces routed by extracted target ID.
 * Listed explicitly so missing target IDs fail cleanly instead of blind-routing.
 */
const SCOPED_NAMESPACES = new Set([
  'session',
  'workspace',
  'job',
  'terminal',
  'workspaceFiles',
  'fileReferences',
  'skills',
  'fileUploads',
  'sessionStatus',
  'toolResults',
  'sessionReferenceResolver',
  'officeKit',
  'claudeCodeMods',
  'forgePanel',
  'dynamicCordisRunner',
  'pluginRecommendations',
  'sessionFeedback',
  'messageFeedback',
  'goals',
  'actionCards',
  'commands',
  'permissionPresets',
  'userQuestions',
  'agentPresets',
  'subagents',
  'agentTeams',
]);

const AGGREGATED_ENDPOINTS = new Set([
  'workspace/follow',
  'session/control',
  'session/list',
  'session/search',
  'session/projections',
  'sessionStatus/follow',
]);

const CREATE_ENDPOINTS = new Set([
  'session/create',
  'workspace/create',
]);

/** @typedef {'local' | 'cloud'} BackendKind */
/** @typedef {'session' | 'workspace'} EntityKind */

/**
 * @typedef {Object} CloudIdParts
 * @property {'cloud'} backend
 * @property {string} spaceId
 * @property {string} rawId
 */

/**
 * @typedef {Object} CloudEventIdParts
 * @property {'cloud'} backend
 * @property {string} spaceId
 * @property {string} rawEventId
 */

/**
 * @typedef {Object} RouteEntry
 * @property {EntityKind} kind
 * @property {BackendKind} backend
 * @property {string | null} spaceId
 * @property {string} rawId
 * @property {string} virtualId
 */

/**
 * @typedef {Object} TargetResolution
 * @property {'global' | 'aggregated' | 'create' | 'session' | 'workspace' | 'conflict' | 'missing-target'} kind
 * @property {BackendKind | 'both' | 'dynamic' | null} backend
 * @property {string | null} spaceId
 * @property {string | null} [rawId]
 * @property {string | null} [virtualId]
 * @property {string | null} [field]
 * @property {string} [error]
 * @property {string} [reason]
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainRecord(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * @param {string} spaceId
 */
function assertValidSpaceId(spaceId) {
  if (typeof spaceId !== 'string' || spaceId.length === 0 || SPACE_ID_INVALID_RE.test(spaceId)) {
    throw new TypeError(`id-routing: invalid cloud spaceId ${JSON.stringify(spaceId)}`);
  }
}

/**
 * @param {string} rawId
 * @param {string} label
 */
function assertValidRawId(rawId, label) {
  if (typeof rawId !== 'string' || rawId.length === 0) {
    throw new TypeError(`id-routing: invalid ${label} ${JSON.stringify(rawId)}`);
  }
}

/**
 * Encode a cloud space + raw backend id into a collision-free virtual id: `cloud:<spaceId>:<rawId>`.
 * @param {string} spaceId
 * @param {string} rawId
 * @returns {string}
 */
function encodeCloudId(spaceId, rawId) {
  assertValidSpaceId(spaceId);
  assertValidRawId(rawId, 'rawId');
  return `${CLOUD_ID_PREFIX}${spaceId}:${rawId}`;
}

/**
 * Decode a virtual cloud id `cloud:<spaceId>:<rawId>`. Returns null if not a valid cloud id.
 * @param {unknown} virtualId
 * @returns {CloudIdParts | null}
 */
function decodeCloudId(virtualId) {
  if (typeof virtualId !== 'string' || !virtualId.startsWith(CLOUD_ID_PREFIX)) return null;
  const sep = virtualId.indexOf(':', CLOUD_ID_PREFIX.length);
  if (sep <= CLOUD_ID_PREFIX.length || sep >= virtualId.length - 1) return null;
  const spaceId = virtualId.slice(CLOUD_ID_PREFIX.length, sep);
  const rawId = virtualId.slice(sep + 1);
  if (SPACE_ID_INVALID_RE.test(spaceId) || rawId.length === 0) return null;
  return { backend: 'cloud', spaceId, rawId };
}

/**
 * Encode a cloud `$events` correlation id: `cloud::<spaceId>::<rawEventId>`.
 * @param {string} spaceId
 * @param {string} rawEventId
 * @returns {string}
 */
function encodeCloudEventId(spaceId, rawEventId) {
  assertValidSpaceId(spaceId);
  assertValidRawId(rawEventId, 'rawEventId');
  return `${CLOUD_EVENT_ID_PREFIX}${spaceId}::${rawEventId}`;
}

/**
 * Decode a cloud `$events` correlation id `cloud::<spaceId>::<rawEventId>`.
 * @param {unknown} eventId
 * @returns {CloudEventIdParts | null}
 */
function decodeCloudEventId(eventId) {
  if (typeof eventId !== 'string' || !eventId.startsWith(CLOUD_EVENT_ID_PREFIX)) return null;
  const sep = eventId.indexOf('::', CLOUD_EVENT_ID_PREFIX.length);
  if (sep <= CLOUD_EVENT_ID_PREFIX.length || sep >= eventId.length - 2) return null;
  const spaceId = eventId.slice(CLOUD_EVENT_ID_PREFIX.length, sep);
  const rawEventId = eventId.slice(sep + 2);
  if (SPACE_ID_INVALID_RE.test(spaceId) || rawEventId.length === 0) return null;
  return { backend: 'cloud', spaceId, rawEventId };
}

/**
 * Normalize an endpoint like `/api/session/prompt` or `session/prompt` to `session/prompt`.
 * @param {string} endpoint
 * @returns {string}
 */
function normalizeEndpoint(endpoint) {
  let clean = typeof endpoint === 'string' ? endpoint.trim() : '';
  if (clean.startsWith('/api/')) clean = clean.slice(5);
  else if (clean.startsWith('api/')) clean = clean.slice(4);
  else if (clean.startsWith('/')) clean = clean.slice(1);
  return clean;
}

/**
 * Return the namespace part before `/` in a canonical endpoint.
 * @param {string} endpoint
 * @returns {string}
 */
function namespaceOf(endpoint) {
  const normalized = normalizeEndpoint(endpoint);
  const slash = normalized.indexOf('/');
  return slash === -1 ? normalized : normalized.slice(0, slash);
}

/**
 * Check whether an endpoint belongs strictly to the local Host global settings/account surface.
 * @param {string} endpoint
 * @returns {boolean}
 */
function isHostGlobalEndpoint(endpoint) {
  const normalized = normalizeEndpoint(endpoint);
  const ns = namespaceOf(normalized);
  return HOST_GLOBAL_NAMESPACES.has(ns) || HOST_GLOBAL_METHODS.has(normalized);
}

/**
 * Authoritative routing table tracking local and cloud session/workspace identities
 * so local UUIDs never collide with cloud UUIDs or cross-space duplicates.
 */
class IdRouter {
  constructor() {
    /** @type {Map<string, RouteEntry>} */
    this.byVirtual = new Map();
    /** @type {Map<string, string>} */
    this.localByRaw = new Map();
    /** @type {Map<string, string>} */
    this.cloudByRaw = new Map();
  }

  /**
   * Register a local identity in the authoritative table.
   * Local IDs starting with `cloud:` are isolated from cloud decoding via table priority.
   * @param {EntityKind} kind
   * @param {string} rawId
   * @returns {RouteEntry}
   */
  registerLocal(kind, rawId) {
    assertValidRawId(rawId, 'rawId');
    const rawKey = `${kind}:${rawId}`;
    const existingVirtual = this.localByRaw.get(rawKey);
    if (existingVirtual !== undefined) {
      const existing = this.byVirtual.get(`${kind}:${existingVirtual}`);
      if (existing) return existing;
    }
    const virtualId = rawId;
    /** @type {RouteEntry} */
    const entry = { kind, backend: 'local', spaceId: null, rawId, virtualId };
    this.localByRaw.set(rawKey, virtualId);
    this.byVirtual.set(`${kind}:${virtualId}`, entry);
    return entry;
  }

  /**
   * Register a cloud identity and return its collision-free virtual id (`cloud:<spaceId>:<rawId>`).
   * @param {EntityKind} kind
   * @param {string} spaceId
   * @param {string} rawId
   * @returns {RouteEntry}
   */
  registerCloud(kind, spaceId, rawId) {
    assertValidSpaceId(spaceId);
    assertValidRawId(rawId, 'rawId');
    const rawKey = `${kind}:${spaceId}:${rawId}`;
    const existingVirtual = this.cloudByRaw.get(rawKey);
    if (existingVirtual !== undefined) {
      const existing = this.byVirtual.get(`${kind}:${existingVirtual}`);
      if (existing) return existing;
    }
    const virtualId = encodeCloudId(spaceId, rawId);
    /** @type {RouteEntry} */
    const entry = { kind, backend: 'cloud', spaceId, rawId, virtualId };
    this.cloudByRaw.set(rawKey, virtualId);
    this.byVirtual.set(`${kind}:${virtualId}`, entry);
    return entry;
  }

  /**
   * Resolve a virtual id (or raw local id) using authoritative table first, then reverse decoding.
   * @param {EntityKind} kind
   * @param {string} id
   * @returns {RouteEntry}
   */
  resolve(kind, id) {
    assertValidRawId(id, 'id');
    const registered = this.byVirtual.get(`${kind}:${id}`);
    if (registered !== undefined) return registered;
    const decoded = decodeCloudId(id);
    if (decoded !== null) {
      return {
        kind,
        backend: 'cloud',
        spaceId: decoded.spaceId,
        rawId: decoded.rawId,
        virtualId: id,
      };
    }
    return {
      kind,
      backend: 'local',
      spaceId: null,
      rawId: id,
      virtualId: id,
    };
  }

  /**
   * Resolve a session id.
   * @param {string} id
   * @returns {RouteEntry}
   */
  resolveSessionId(id) {
    return this.resolve('session', id);
  }

  /**
   * Resolve a workspace id.
   * @param {string} id
   * @returns {RouteEntry}
   */
  resolveWorkspaceId(id) {
    return this.resolve('workspace', id);
  }

  /**
   * Map a backend raw id to its client virtual id and record it in the table.
   * @param {EntityKind} kind
   * @param {BackendKind} backend
   * @param {string | null} spaceId
   * @param {string} rawId
   * @returns {string}
   */
  toVirtualId(kind, backend, spaceId, rawId) {
    if (backend === 'cloud') {
      if (!spaceId) throw new TypeError('id-routing: cloud backend requires spaceId');
      return this.registerCloud(kind, spaceId, rawId).virtualId;
    }
    return this.registerLocal(kind, rawId).virtualId;
  }

  /**
   * Unwrap a virtual id to its raw backend id if it belongs to the expected backend/space.
   * @param {EntityKind} kind
   * @param {string} id
   * @param {BackendKind} [expectedBackend]
   * @param {string | null} [expectedSpaceId]
   * @returns {string}
   */
  toRawId(kind, id, expectedBackend, expectedSpaceId) {
    const entry = this.resolve(kind, id);
    if (expectedBackend && entry.backend !== expectedBackend) {
      throw new Error(`id-routing: ${kind} id ${JSON.stringify(id)} targets ${entry.backend}, expected ${expectedBackend}`);
    }
    if (expectedBackend === 'cloud' && expectedSpaceId && entry.spaceId !== expectedSpaceId) {
      throw new Error(`id-routing: ${kind} id ${JSON.stringify(id)} targets space ${entry.spaceId}, expected ${expectedSpaceId}`);
    }
    return entry.rawId;
  }

  /**
   * Remove an entry from the authoritative table.
   * @param {EntityKind} kind
   * @param {string} virtualId
   */
  remove(kind, virtualId) {
    const key = `${kind}:${virtualId}`;
    const entry = this.byVirtual.get(key);
    if (!entry) return;
    this.byVirtual.delete(key);
    if (entry.backend === 'cloud' && entry.spaceId) {
      this.cloudByRaw.delete(`${kind}:${entry.spaceId}:${entry.rawId}`);
    } else {
      this.localByRaw.delete(`${kind}:${entry.rawId}`);
    }
  }

  /**
   * Remove all cloud entries for a specific space (e.g. on logout/removal).
   * @param {string} spaceId
   */
  clearCloudSpace(spaceId) {
    for (const [key, entry] of this.byVirtual.entries()) {
      if (entry.backend === 'cloud' && entry.spaceId === spaceId) {
        this.byVirtual.delete(key);
        this.cloudByRaw.delete(`${entry.kind}:${spaceId}:${entry.rawId}`);
      }
    }
  }

  /**
   * Snapshot current table entries for debugging/testing.
   * @returns {RouteEntry[]}
   */
  snapshot() {
    return [...this.byVirtual.values()];
  }
}

/**
 * Create an authoritative IdRouter instance.
 * @returns {IdRouter}
 */
function createIdRouter() {
  return new IdRouter();
}

/**
 * Extract raw args containers from wire `{ args }` or unwrapped payloads.
 * @param {unknown} payload
 * @returns {{ containers: Record<string, unknown>[], positionalStrings: string[] }}
 */
function collectContainers(payload) {
  /** @type {Record<string, unknown>[]} */
  const containers = [];
  /** @type {string[]} */
  const positionalStrings = [];

  /** @param {unknown} item */
  const inspect = (item) => {
    if (typeof item === 'string' && item.length > 0) {
      positionalStrings.push(item);
      return;
    }
    if (!isPlainRecord(item)) return;
    containers.push(item);
    if (isPlainRecord(item.request)) containers.push(item.request);
    if (isPlainRecord(item.options)) containers.push(item.options);
  };

  if (isPlainRecord(payload) && Object.hasOwn(payload, 'args')) {
    const args = payload.args;
    if (Array.isArray(args)) {
      for (const item of args) inspect(item);
    } else {
      inspect(args);
    }
  } else {
    inspect(payload);
  }
  return { containers, positionalStrings };
}

/**
 * Extract referenced session and workspace ids from candidate containers.
 * @param {string} endpoint
 * @param {unknown} payload
 * @returns {Array<{ kind: EntityKind, field: string, id: string }>}
 */
function extractIdRefs(endpoint, payload) {
  const { containers, positionalStrings } = collectContainers(payload);
  /** @type {Array<{ kind: EntityKind, field: string, id: string }>} */
  const refs = [];
  const seen = new Set();

  /**
   * @param {EntityKind} kind
   * @param {string} field
   * @param {unknown} value
   */
  const push = (kind, field, value) => {
    if (typeof value !== 'string' || value.length === 0) return;
    const dedupKey = `${kind}:${field}:${value}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    refs.push({ kind, field, id: value });
  };

  for (const obj of containers) {
    push('workspace', 'workspaceId', obj.workspaceId);
    push('workspace', 'beforeWorkspaceId', obj.beforeWorkspaceId);
    push('session', 'sessionId', obj.sessionId);
    push('session', 'agentId', obj.agentId);
    push('session', 'workspaceFileScopeId', obj.workspaceFileScopeId);
    push('session', 'childSessionId', obj.childSessionId);
    push('session', 'parentSessionId', obj.parentSessionId);
    push('session', 'beforeSessionId', obj.beforeSessionId);
    if (isPlainRecord(obj.address)) {
      if (obj.address.kind === 'session') push('session', 'address.sessionId', obj.address.sessionId);
      if (obj.address.kind === 'subagent') {
        push('session', 'address.childSessionId', obj.address.childSessionId);
        push('session', 'address.parentSessionId', obj.address.parentSessionId);
      }
    }
    if (isPlainRecord(obj.target) && obj.target.kind === 'session') {
      push('session', 'target.sessionId', obj.target.sessionId);
    }
  }

  if (refs.length === 0 && positionalStrings.length > 0 && endpoint === 'subagents/interruptByUser') {
    push('session', 'childSessionId', positionalStrings[0]);
  }
  return refs;
}

/**
 * Ensure all extracted refs point to the same backend and spaceId.
 * @param {Array<{ kind: EntityKind, field: string, id: string }>} refs
 * @param {IdRouter} activeRouter
 * @returns {TargetResolution}
 */
function resolveConsistentRefs(refs, activeRouter) {
  /** @type {Array<{ ref: { kind: EntityKind, field: string, id: string }, entry: RouteEntry }>} */
  const resolved = refs.map((ref) => ({
    ref,
    entry: activeRouter.resolve(ref.kind, ref.id),
  }));
  const primary = resolved[0];
  for (let i = 1; i < resolved.length; i += 1) {
    const current = resolved[i];
    if (current.entry.backend !== primary.entry.backend || current.entry.spaceId !== primary.entry.spaceId) {
      return {
        kind: 'conflict',
        backend: null,
        spaceId: null,
        error: `Cross-backend target conflict between ${primary.ref.field} (${primary.entry.backend}:${primary.entry.spaceId ?? 'local'}) and ${current.ref.field} (${current.entry.backend}:${current.entry.spaceId ?? 'local'})`,
      };
    }
  }
  return {
    kind: primary.entry.kind,
    backend: primary.entry.backend,
    spaceId: primary.entry.spaceId,
    rawId: primary.entry.rawId,
    virtualId: primary.entry.virtualId,
    field: primary.ref.field,
  };
}

/**
 * Automatically identify target backend (`local` / `cloud`) from RPC endpoint and payload.
 * @param {string} endpoint
 * @param {unknown} payload
 * @param {IdRouter} [router]
 * @returns {TargetResolution}
 */
function extractTargetFromCall(endpoint, payload, router) {
  const activeRouter = router || createIdRouter();
  const normalized = normalizeEndpoint(endpoint);
  if (isHostGlobalEndpoint(normalized)) {
    return { kind: 'global', backend: 'local', spaceId: null, reason: 'host-global' };
  }
  if (AGGREGATED_ENDPOINTS.has(normalized) && normalized !== 'session/projections') {
    return { kind: 'aggregated', backend: 'both', spaceId: null };
  }
  const refs = extractIdRefs(normalized, payload);
  if (CREATE_ENDPOINTS.has(normalized)) {
    if (refs.length > 0) {
      const checked = resolveConsistentRefs(refs, activeRouter);
      if (checked.kind === 'conflict') return checked;
      return { ...checked, kind: 'create' };
    }
    return { kind: 'create', backend: 'dynamic', spaceId: null };
  }
  if (refs.length > 0) return resolveConsistentRefs(refs, activeRouter);
  const ns = namespaceOf(normalized);
  if (OPTIONAL_SESSION_LOCAL_DEFAULT_NAMESPACES.has(ns) || OPTIONAL_SESSION_LOCAL_DEFAULT_METHODS.has(normalized)) {
    return { kind: 'global', backend: 'local', spaceId: null, reason: 'optional-scope-local-default' };
  }
  if (SCOPED_NAMESPACES.has(ns)) {
    return {
      kind: 'missing-target',
      backend: null,
      spaceId: null,
      error: `Scoped RPC "${normalized}" requires an explicit sessionId, workspaceId, agentId, or workspaceFileScopeId`,
    };
  }
  return { kind: 'global', backend: 'local', spaceId: null, reason: 'unscoped-default-local' };
}

module.exports = {
  AGGREGATED_ENDPOINTS,
  CLOUD_EVENT_ID_PREFIX,
  CLOUD_ID_PREFIX,
  CREATE_ENDPOINTS,
  HOST_GLOBAL_METHODS,
  HOST_GLOBAL_NAMESPACES,
  SCOPED_NAMESPACES,
  IdRouter,
  createIdRouter,
  decodeCloudEventId,
  decodeCloudId,
  encodeCloudEventId,
  encodeCloudId,
  extractTargetFromCall,
  isHostGlobalEndpoint,
  isPlainRecord,
  namespaceOf,
  normalizeEndpoint,
};
