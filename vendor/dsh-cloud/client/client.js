window.__ModuleLoader__.load({
  id: "dsh-cloud",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/id-routing.js
var require_id_routing = __commonJS({
  "../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/id-routing.js"(exports, module2) {
    "use strict";
    var CLOUD_ID_PREFIX = "cloud:";
    var CLOUD_EVENT_ID_PREFIX = "cloud::";
    var SPACE_ID_INVALID_RE = /[:/\s\u0000-\u001f\u007f]/;
    var HOST_GLOBAL_NAMESPACES = /* @__PURE__ */ new Set([
      "settings",
      "credentials",
      "llm",
      "mcpServers",
      "account",
      "authorization",
      "mcpManager",
      "pluginManager",
      "pluginMarket",
      "pluginInventory",
      "pluginEvents",
      "pluginRegistryProbe",
      "productAnalytics",
      "remoteConnection",
      "remoteAccess",
      "connectorAccounts",
      "speech",
      "cotTranslation",
      "cuaAccess",
      "web",
      "deepseekChatImport",
      "liveshareShares",
      "directoryPicker"
    ]);
    var HOST_GLOBAL_METHODS = /* @__PURE__ */ new Set([
      "session/modelCatalog",
      "session/initializeDefaultModel",
      "session/canOpenWorkspacePath",
      "session/openWorkspacePath",
      "session/workspacePathApplications",
      "workspace/initializeDefault",
      "permissionPresets/catalog",
      "agentPresets/list",
      "agentPresets/read",
      "officeKit/generation",
      "schedule/deliveryLimits",
      "schedule/catalog",
      "schedule/deleteInactive",
      "dynamicCordisRunner/inventory",
      "dynamicCordisRunner/syncInspectManifest"
    ]);
    var OPTIONAL_SESSION_LOCAL_DEFAULT_NAMESPACES = /* @__PURE__ */ new Set([
      "schedule",
      "skillInventory"
    ]);
    var OPTIONAL_SESSION_LOCAL_DEFAULT_METHODS = /* @__PURE__ */ new Set([
      "dynamicCordisRunner/resolveRequestRun",
      "dynamicCordisRunner/invoke",
      "forgePanel/changeRequestStates",
      "forgePanel/reviewLists",
      "forgePanel/reviewCount",
      "forgePanel/reviewRefresh",
      "forgePanel/reviewPoll",
      "forgePanel/reviewChangeRequest",
      "forgePanel/reviewDescription",
      "forgePanel/reviewChecks",
      "forgePanel/reviewThreads",
      "forgePanel/reviewThreadWrite",
      "forgePanel/reviewSubmit",
      "forgePanel/reviewDiff",
      "forgePanel/reviewCommits",
      "forgePanel/reviewText",
      "forgePanel/reviewViewed",
      "forgePanel/reviewSetViewed",
      "forgePanel/reviewMarkReady",
      "forgePanel/reviewMerge",
      "forgePanel/reviewRerunChecks",
      "forgePanel/reviewRequestReviews",
      "forgePanel/reviewReviewerCandidates",
      "forgePanel/reviewUpdateBranch",
      "forgePanel/extensions"
    ]);
    var SCOPED_NAMESPACES = /* @__PURE__ */ new Set([
      "session",
      "workspace",
      "job",
      "terminal",
      "workspaceFiles",
      "fileReferences",
      "skills",
      "fileUploads",
      "sessionStatus",
      "toolResults",
      "sessionReferenceResolver",
      "officeKit",
      "claudeCodeMods",
      "forgePanel",
      "dynamicCordisRunner",
      "pluginRecommendations",
      "sessionFeedback",
      "messageFeedback",
      "goals",
      "actionCards",
      "commands",
      "permissionPresets",
      "userQuestions",
      "agentPresets",
      "subagents",
      "agentTeams"
    ]);
    var AGGREGATED_ENDPOINTS = /* @__PURE__ */ new Set([
      "workspace/follow",
      "session/control",
      "session/list",
      "session/search",
      "session/projections",
      "sessionStatus/follow"
    ]);
    var CREATE_ENDPOINTS = /* @__PURE__ */ new Set([
      "session/create",
      "workspace/create"
    ]);
    function isPlainRecord(value) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
      const proto = Object.getPrototypeOf(value);
      return proto === Object.prototype || proto === null;
    }
    function assertValidSpaceId(spaceId) {
      if (typeof spaceId !== "string" || spaceId.length === 0 || SPACE_ID_INVALID_RE.test(spaceId)) {
        throw new TypeError(`id-routing: invalid cloud spaceId ${JSON.stringify(spaceId)}`);
      }
    }
    function assertValidRawId(rawId, label) {
      if (typeof rawId !== "string" || rawId.length === 0) {
        throw new TypeError(`id-routing: invalid ${label} ${JSON.stringify(rawId)}`);
      }
    }
    function encodeCloudId(spaceId, rawId) {
      assertValidSpaceId(spaceId);
      assertValidRawId(rawId, "rawId");
      return `${CLOUD_ID_PREFIX}${spaceId}:${rawId}`;
    }
    function decodeCloudId3(virtualId) {
      if (typeof virtualId !== "string" || !virtualId.startsWith(CLOUD_ID_PREFIX)) return null;
      const sep = virtualId.indexOf(":", CLOUD_ID_PREFIX.length);
      if (sep <= CLOUD_ID_PREFIX.length || sep >= virtualId.length - 1) return null;
      const spaceId = virtualId.slice(CLOUD_ID_PREFIX.length, sep);
      const rawId = virtualId.slice(sep + 1);
      if (SPACE_ID_INVALID_RE.test(spaceId) || rawId.length === 0) return null;
      return { backend: "cloud", spaceId, rawId };
    }
    function encodeCloudEventId(spaceId, rawEventId) {
      assertValidSpaceId(spaceId);
      assertValidRawId(rawEventId, "rawEventId");
      return `${CLOUD_EVENT_ID_PREFIX}${spaceId}::${rawEventId}`;
    }
    function decodeCloudEventId(eventId) {
      if (typeof eventId !== "string" || !eventId.startsWith(CLOUD_EVENT_ID_PREFIX)) return null;
      const sep = eventId.indexOf("::", CLOUD_EVENT_ID_PREFIX.length);
      if (sep <= CLOUD_EVENT_ID_PREFIX.length || sep >= eventId.length - 2) return null;
      const spaceId = eventId.slice(CLOUD_EVENT_ID_PREFIX.length, sep);
      const rawEventId = eventId.slice(sep + 2);
      if (SPACE_ID_INVALID_RE.test(spaceId) || rawEventId.length === 0) return null;
      return { backend: "cloud", spaceId, rawEventId };
    }
    function normalizeEndpoint(endpoint) {
      let clean = typeof endpoint === "string" ? endpoint.trim() : "";
      if (clean.startsWith("/api/")) clean = clean.slice(5);
      else if (clean.startsWith("api/")) clean = clean.slice(4);
      else if (clean.startsWith("/")) clean = clean.slice(1);
      return clean;
    }
    function namespaceOf(endpoint) {
      const normalized = normalizeEndpoint(endpoint);
      const slash = normalized.indexOf("/");
      return slash === -1 ? normalized : normalized.slice(0, slash);
    }
    function isHostGlobalEndpoint(endpoint) {
      const normalized = normalizeEndpoint(endpoint);
      const ns = namespaceOf(normalized);
      return HOST_GLOBAL_NAMESPACES.has(ns) || HOST_GLOBAL_METHODS.has(normalized);
    }
    var IdRouter = class {
      constructor() {
        this.byVirtual = /* @__PURE__ */ new Map();
        this.localByRaw = /* @__PURE__ */ new Map();
        this.cloudByRaw = /* @__PURE__ */ new Map();
      }
      /**
       * Register a local identity in the authoritative table.
       * Local IDs starting with `cloud:` are isolated from cloud decoding via table priority.
       * @param {EntityKind} kind
       * @param {string} rawId
       * @returns {RouteEntry}
       */
      registerLocal(kind, rawId) {
        assertValidRawId(rawId, "rawId");
        const rawKey = `${kind}:${rawId}`;
        const existingVirtual = this.localByRaw.get(rawKey);
        if (existingVirtual !== void 0) {
          const existing = this.byVirtual.get(`${kind}:${existingVirtual}`);
          if (existing) return existing;
        }
        const virtualId = rawId;
        const entry = { kind, backend: "local", spaceId: null, rawId, virtualId };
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
        assertValidRawId(rawId, "rawId");
        const rawKey = `${kind}:${spaceId}:${rawId}`;
        const existingVirtual = this.cloudByRaw.get(rawKey);
        if (existingVirtual !== void 0) {
          const existing = this.byVirtual.get(`${kind}:${existingVirtual}`);
          if (existing) return existing;
        }
        const virtualId = encodeCloudId(spaceId, rawId);
        const entry = { kind, backend: "cloud", spaceId, rawId, virtualId };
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
        assertValidRawId(id, "id");
        const registered = this.byVirtual.get(`${kind}:${id}`);
        if (registered !== void 0) return registered;
        const decoded = decodeCloudId3(id);
        if (decoded !== null) {
          return {
            kind,
            backend: "cloud",
            spaceId: decoded.spaceId,
            rawId: decoded.rawId,
            virtualId: id
          };
        }
        return {
          kind,
          backend: "local",
          spaceId: null,
          rawId: id,
          virtualId: id
        };
      }
      /**
       * Resolve a session id.
       * @param {string} id
       * @returns {RouteEntry}
       */
      resolveSessionId(id) {
        return this.resolve("session", id);
      }
      /**
       * Resolve a workspace id.
       * @param {string} id
       * @returns {RouteEntry}
       */
      resolveWorkspaceId(id) {
        return this.resolve("workspace", id);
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
        if (backend === "cloud") {
          if (!spaceId) throw new TypeError("id-routing: cloud backend requires spaceId");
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
        if (expectedBackend === "cloud" && expectedSpaceId && entry.spaceId !== expectedSpaceId) {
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
        if (entry.backend === "cloud" && entry.spaceId) {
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
          if (entry.backend === "cloud" && entry.spaceId === spaceId) {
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
    };
    function createIdRouter() {
      return new IdRouter();
    }
    function collectContainers(payload) {
      const containers = [];
      const positionalStrings = [];
      const inspect = (item) => {
        if (typeof item === "string" && item.length > 0) {
          positionalStrings.push(item);
          return;
        }
        if (!isPlainRecord(item)) return;
        containers.push(item);
        if (isPlainRecord(item.request)) containers.push(item.request);
        if (isPlainRecord(item.options)) containers.push(item.options);
      };
      if (isPlainRecord(payload) && Object.hasOwn(payload, "args")) {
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
    function extractIdRefs(endpoint, payload) {
      const { containers, positionalStrings } = collectContainers(payload);
      const refs = [];
      const seen = /* @__PURE__ */ new Set();
      const push = (kind, field, value) => {
        if (typeof value !== "string" || value.length === 0) return;
        const dedupKey = `${kind}:${field}:${value}`;
        if (seen.has(dedupKey)) return;
        seen.add(dedupKey);
        refs.push({ kind, field, id: value });
      };
      for (const obj of containers) {
        push("workspace", "workspaceId", obj.workspaceId);
        push("workspace", "beforeWorkspaceId", obj.beforeWorkspaceId);
        push("session", "sessionId", obj.sessionId);
        push("session", "agentId", obj.agentId);
        push("session", "workspaceFileScopeId", obj.workspaceFileScopeId);
        push("session", "childSessionId", obj.childSessionId);
        push("session", "parentSessionId", obj.parentSessionId);
        push("session", "beforeSessionId", obj.beforeSessionId);
        if (isPlainRecord(obj.address)) {
          if (obj.address.kind === "session") push("session", "address.sessionId", obj.address.sessionId);
          if (obj.address.kind === "subagent") {
            push("session", "address.childSessionId", obj.address.childSessionId);
            push("session", "address.parentSessionId", obj.address.parentSessionId);
          }
        }
        if (isPlainRecord(obj.target) && obj.target.kind === "session") {
          push("session", "target.sessionId", obj.target.sessionId);
        }
      }
      if (refs.length === 0 && positionalStrings.length > 0 && endpoint === "subagents/interruptByUser") {
        push("session", "childSessionId", positionalStrings[0]);
      }
      return refs;
    }
    function resolveConsistentRefs(refs, activeRouter) {
      const resolved = refs.map((ref) => ({
        ref,
        entry: activeRouter.resolve(ref.kind, ref.id)
      }));
      const primary = resolved[0];
      for (let i = 1; i < resolved.length; i += 1) {
        const current = resolved[i];
        if (current.entry.backend !== primary.entry.backend || current.entry.spaceId !== primary.entry.spaceId) {
          return {
            kind: "conflict",
            backend: null,
            spaceId: null,
            error: `Cross-backend target conflict between ${primary.ref.field} (${primary.entry.backend}:${primary.entry.spaceId ?? "local"}) and ${current.ref.field} (${current.entry.backend}:${current.entry.spaceId ?? "local"})`
          };
        }
      }
      return {
        kind: primary.entry.kind,
        backend: primary.entry.backend,
        spaceId: primary.entry.spaceId,
        rawId: primary.entry.rawId,
        virtualId: primary.entry.virtualId,
        field: primary.ref.field
      };
    }
    function extractTargetFromCall(endpoint, payload, router) {
      const activeRouter = router || createIdRouter();
      const normalized = normalizeEndpoint(endpoint);
      if (isHostGlobalEndpoint(normalized)) {
        return { kind: "global", backend: "local", spaceId: null, reason: "host-global" };
      }
      if (AGGREGATED_ENDPOINTS.has(normalized) && normalized !== "session/projections") {
        return { kind: "aggregated", backend: "both", spaceId: null };
      }
      const refs = extractIdRefs(normalized, payload);
      if (CREATE_ENDPOINTS.has(normalized)) {
        if (refs.length > 0) {
          const checked = resolveConsistentRefs(refs, activeRouter);
          if (checked.kind === "conflict") return checked;
          return { ...checked, kind: "create" };
        }
        return { kind: "create", backend: "dynamic", spaceId: null };
      }
      if (refs.length > 0) return resolveConsistentRefs(refs, activeRouter);
      const ns = namespaceOf(normalized);
      if (OPTIONAL_SESSION_LOCAL_DEFAULT_NAMESPACES.has(ns) || OPTIONAL_SESSION_LOCAL_DEFAULT_METHODS.has(normalized)) {
        return { kind: "global", backend: "local", spaceId: null, reason: "optional-scope-local-default" };
      }
      if (SCOPED_NAMESPACES.has(ns)) {
        return {
          kind: "missing-target",
          backend: null,
          spaceId: null,
          error: `Scoped RPC "${normalized}" requires an explicit sessionId, workspaceId, agentId, or workspaceFileScopeId`
        };
      }
      return { kind: "global", backend: "local", spaceId: null, reason: "unscoped-default-local" };
    }
    module2.exports = {
      IdRouter,
      createIdRouter,
      decodeCloudEventId,
      decodeCloudId: decodeCloudId3,
      encodeCloudEventId,
      encodeCloudId,
      extractTargetFromCall,
      isHostGlobalEndpoint,
      isPlainRecord,
      normalizeEndpoint,
      HOST_GLOBAL_NAMESPACES
    };
  }
});

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/wire-rewriter.js
var require_wire_rewriter = __commonJS({
  "../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/wire-rewriter.js"(exports, module2) {
    "use strict";
    var {
      isPlainRecord,
      normalizeEndpoint
    } = require_id_routing();
    var SESSION_ID_FIELDS = /* @__PURE__ */ new Set([
      "sessionId",
      "agentId",
      "workspaceFileScopeId",
      "childSessionId",
      "parentSessionId",
      "beforeSessionId"
    ]);
    var WORKSPACE_ID_FIELDS = /* @__PURE__ */ new Set(["workspaceId", "beforeWorkspaceId"]);
    function rewriteFieldToRaw(key, fieldVal, backend, spaceId, router) {
      if (typeof fieldVal === "string" && SESSION_ID_FIELDS.has(key)) {
        return router.toRawId("session", fieldVal, backend, spaceId);
      }
      if (typeof fieldVal === "string" && WORKSPACE_ID_FIELDS.has(key)) {
        return router.toRawId("workspace", fieldVal, backend, spaceId);
      }
      if (key === "address" && isPlainRecord(fieldVal)) {
        return rewriteValueIdsToRaw(fieldVal, backend, spaceId, router);
      }
      if (key === "target" && isPlainRecord(fieldVal) && fieldVal.kind === "session") {
        return rewriteValueIdsToRaw(fieldVal, backend, spaceId, router);
      }
      if (key === "request" || key === "options") {
        return rewriteValueIdsToRaw(fieldVal, backend, spaceId, router);
      }
      return fieldVal;
    }
    function rewriteValueIdsToRaw(value, backend, spaceId, router) {
      if (Array.isArray(value)) {
        return value.map((item) => rewriteValueIdsToRaw(item, backend, spaceId, router));
      }
      if (!isPlainRecord(value)) return value;
      const out = {};
      for (const [key, fieldVal] of Object.entries(value)) {
        out[key] = rewriteFieldToRaw(key, fieldVal, backend, spaceId, router);
      }
      return out;
    }
    function rewritePayloadToRaw(endpoint, payload, backend, spaceId, router) {
      if (backend === "local") return payload;
      const normalized = normalizeEndpoint(endpoint);
      if (isPlainRecord(payload) && Object.hasOwn(payload, "args")) {
        const args = payload.args;
        if (Array.isArray(args)) {
          const nextArgs = args.map((item, idx) => {
            if (idx === 0 && typeof item === "string" && normalized === "subagents/interruptByUser") {
              return router.toRawId("session", item, backend, spaceId);
            }
            return rewriteValueIdsToRaw(item, backend, spaceId, router);
          });
          return { ...payload, args: nextArgs };
        }
        return { ...payload, args: rewriteValueIdsToRaw(args, backend, spaceId, router) };
      }
      return rewriteValueIdsToRaw(payload, backend, spaceId, router);
    }
    function rewriteProjectionValuesToVirtual(values, spaceId, router) {
      if (!Array.isArray(values.subagentCatalog)) return values;
      return {
        ...values,
        subagentCatalog: values.subagentCatalog.map((entry) => {
          if (!isPlainRecord(entry) || typeof entry.id !== "string") return entry;
          return { ...entry, id: router.toVirtualId("session", "cloud", spaceId, entry.id) };
        })
      };
    }
    function rewriteCloudSessionSummary(summary, spaceId, router, cloudState = "connected") {
      const out = { ...summary, backend: "cloud", spaceId, cloudState };
      if (typeof summary.sessionId === "string") {
        out.sessionId = router.toVirtualId("session", "cloud", spaceId, summary.sessionId);
      }
      if (typeof summary.parentSessionId === "string") {
        out.parentSessionId = router.toVirtualId("session", "cloud", spaceId, summary.parentSessionId);
      }
      if (isPlainRecord(summary.projections) && isPlainRecord(summary.projections.values)) {
        out.projections = {
          ...summary.projections,
          values: rewriteProjectionValuesToVirtual(summary.projections.values, spaceId, router)
        };
      }
      return out;
    }
    function rewriteCloudWorkspaceView(view, spaceId, router, cloudState = "connected") {
      const out = { ...view, backend: "cloud", spaceId, cloudState };
      if (typeof view.workspaceId === "string") {
        out.workspaceId = router.toVirtualId("workspace", "cloud", spaceId, view.workspaceId);
      }
      if (Array.isArray(view.sessionIds)) {
        out.sessionIds = view.sessionIds.map((sid) => typeof sid === "string" ? router.toVirtualId("session", "cloud", spaceId, sid) : sid);
      }
      return out;
    }
    function rewriteCloudWorkspaceBaseline(baseline, spaceId, router, cloudState = "connected") {
      const mapSessionList = (list) => Array.isArray(list) ? list.map((sid) => typeof sid === "string" ? router.toVirtualId("session", "cloud", spaceId, sid) : sid) : [];
      return {
        ...baseline,
        items: Array.isArray(baseline.items) ? baseline.items.map((item) => isPlainRecord(item) ? rewriteCloudWorkspaceView(item, spaceId, router, cloudState) : item) : [],
        archivedSessionIds: mapSessionList(baseline.archivedSessionIds),
        pinnedSessionIds: mapSessionList(baseline.pinnedSessionIds)
      };
    }
    function rewriteIdArray(list, kind, spaceId, router) {
      if (!Array.isArray(list)) return list;
      return list.map((id) => typeof id === "string" ? router.toVirtualId(kind, "cloud", spaceId, id) : id);
    }
    function rewriteSessionListToVirtual(value, spaceId, router, cloudState) {
      if (!Array.isArray(value.items)) return value;
      return {
        ...value,
        items: value.items.map((item) => isPlainRecord(item) ? rewriteCloudSessionSummary(item, spaceId, router, cloudState) : item)
      };
    }
    function rewriteSessionSearchToVirtual(value, spaceId, router, cloudState) {
      if (!Array.isArray(value.items)) return value;
      return {
        ...value,
        items: value.items.map((item) => {
          if (!isPlainRecord(item) || typeof item.sessionId !== "string") return item;
          return {
            ...item,
            sessionId: router.toVirtualId("session", "cloud", spaceId, item.sessionId),
            backend: "cloud",
            spaceId,
            cloudState
          };
        })
      };
    }
    function rewriteSessionProjectionsToVirtual(value, spaceId, router, cloudState) {
      const values = isPlainRecord(value.values) ? rewriteProjectionValuesToVirtual(value.values, spaceId, router) : value.values;
      return { ...value, values, backend: "cloud", spaceId, cloudState };
    }
    function rewriteSessionFollowFrameToVirtual(frame, spaceId, router) {
      if (frame.type !== "snapshot" || !isPlainRecord(frame.header)) return frame;
      const header = { ...frame.header };
      if (typeof header.id === "string") {
        header.id = router.toVirtualId("session", "cloud", spaceId, header.id);
      }
      if (typeof header.parentSession === "string") {
        header.parentSession = router.toVirtualId("session", "cloud", spaceId, header.parentSession);
      }
      const next = { ...frame, header };
      if (isPlainRecord(frame.projections) && isPlainRecord(frame.projections.values)) {
        next.projections = {
          ...frame.projections,
          values: rewriteProjectionValuesToVirtual(frame.projections.values, spaceId, router)
        };
      }
      return next;
    }
    function rewriteWorkspaceFollowFrameToVirtual(frame, spaceId, router, cloudState) {
      switch (frame.type) {
        case "baseline":
        case "replace":
          return isPlainRecord(frame.value) ? { ...frame, value: rewriteCloudWorkspaceBaseline(frame.value, spaceId, router, cloudState) } : frame;
        case "upsert":
          return isPlainRecord(frame.workspace) ? { ...frame, workspace: rewriteCloudWorkspaceView(frame.workspace, spaceId, router, cloudState) } : frame;
        case "remove":
          return typeof frame.workspaceId === "string" ? { ...frame, workspaceId: router.toVirtualId("workspace", "cloud", spaceId, frame.workspaceId) } : frame;
        case "order":
          return { ...frame, workspaceIds: rewriteIdArray(frame.workspaceIds, "workspace", spaceId, router) };
        case "archived":
          return { ...frame, archivedSessionIds: rewriteIdArray(frame.archivedSessionIds, "session", spaceId, router) };
        case "pinned":
          return { ...frame, pinnedSessionIds: rewriteIdArray(frame.pinnedSessionIds, "session", spaceId, router) };
        default:
          return frame;
      }
    }
    function rewriteWorkspaceValueToVirtual(normalized, value, spaceId, router, cloudState) {
      if (normalized === "workspace/follow") {
        return rewriteWorkspaceFollowFrameToVirtual(value, spaceId, router, cloudState);
      }
      const out = { ...value };
      if (isPlainRecord(value.workspace)) {
        out.workspace = rewriteCloudWorkspaceView(value.workspace, spaceId, router, cloudState);
      }
      if (Array.isArray(value.workspaceIds)) {
        out.workspaceIds = rewriteIdArray(value.workspaceIds, "workspace", spaceId, router);
      }
      if (Array.isArray(value.archivedSessionIds)) {
        out.archivedSessionIds = rewriteIdArray(value.archivedSessionIds, "session", spaceId, router);
      }
      if (Array.isArray(value.pinnedSessionIds)) {
        out.pinnedSessionIds = rewriteIdArray(value.pinnedSessionIds, "session", spaceId, router);
      }
      return out;
    }
    function rewriteValueToVirtual(endpoint, value, spaceId, router, cloudState = "connected") {
      if (!isPlainRecord(value)) return value;
      const normalized = normalizeEndpoint(endpoint);
      if (normalized === "session/create" || normalized === "session/fork") {
        if (typeof value.sessionId !== "string") return value;
        return {
          ...value,
          sessionId: router.toVirtualId("session", "cloud", spaceId, value.sessionId),
          backend: "cloud",
          spaceId
        };
      }
      if (normalized === "session/delete") {
        return {
          ...value,
          deletedSessionIds: rewriteIdArray(value.deletedSessionIds, "session", spaceId, router),
          archivedSessionIds: rewriteIdArray(value.archivedSessionIds, "session", spaceId, router)
        };
      }
      if (normalized === "session/list") return rewriteSessionListToVirtual(value, spaceId, router, cloudState);
      if (normalized === "session/search") return rewriteSessionSearchToVirtual(value, spaceId, router, cloudState);
      if (normalized === "session/projections") return rewriteSessionProjectionsToVirtual(value, spaceId, router, cloudState);
      if (normalized === "session/follow") return rewriteSessionFollowFrameToVirtual(value, spaceId, router);
      if (normalized.startsWith("workspace/")) return rewriteWorkspaceValueToVirtual(normalized, value, spaceId, router, cloudState);
      return value;
    }
    module2.exports = {
      rewriteCloudSessionSummary,
      rewritePayloadToRaw,
      rewriteProjectionValuesToVirtual,
      rewriteValueToVirtual
    };
  }
});

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/stream-utils.js
var require_stream_utils = __commonJS({
  "../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/stream-utils.js"(exports, module2) {
    "use strict";
    var { isPlainRecord } = require_id_routing();
    function rpcError(code, message, details = {}) {
      return { ok: false, error: { code, message, details } };
    }
    function errorToRpcFailure(error, fallbackCode = "gateway/internal") {
      if (isPlainRecord(error) && typeof error.code === "string" && typeof error.message === "string") {
        const details = isPlainRecord(error.details) ? error.details : {};
        return rpcError(error.code, error.message, details);
      }
      const message = error instanceof Error ? error.message : String(error);
      const code = isPlainRecord(error) && typeof error.code === "string" ? error.code : fallbackCode;
      return rpcError(code, message, {});
    }
    function combineSignals(signals) {
      const controller = new AbortController();
      const cleanups = [];
      const abort = (reason) => {
        if (!controller.signal.aborted) {
          controller.abort(reason instanceof Error ? reason : new Error("stream aborted", { cause: reason }));
        }
      };
      for (const source of signals) {
        if (!source) continue;
        if (source.aborted) {
          abort(source.reason);
          return { signal: controller.signal, abort, dispose: () => {
          } };
        }
        const handler = () => {
          abort(source.reason);
        };
        source.addEventListener("abort", handler, { once: true });
        cleanups.push({ source, handler });
      }
      return {
        signal: controller.signal,
        abort,
        dispose: () => {
          for (const { source, handler } of cleanups) {
            source.removeEventListener("abort", handler);
          }
          cleanups.length = 0;
        }
      };
    }
    function computeBackoffMs(attempt, opts = {}) {
      const base = opts.backoffBaseMs ?? 500;
      const factor = opts.backoffFactor ?? 2;
      const maxMs = opts.backoffMaxMs ?? 3e4;
      const cap = Math.min(maxMs, base * factor ** Math.max(0, attempt - 1));
      if (opts.jitter === false) return cap;
      return cap * (0.5 + Math.random() * 0.5);
    }
    var AsyncQueue = class {
      constructor() {
        this.entries = [];
        this.wake = void 0;
        this.closed = false;
      }
      /** @param {T} value */
      push(value) {
        if (this.closed) return;
        this.entries.push({ kind: "item", value });
        this.notify();
      }
      end() {
        if (this.closed) return;
        this.closed = true;
        this.entries.push({ kind: "end" });
        this.notify();
      }
      /** @param {unknown} error */
      fail(error) {
        if (this.closed) return;
        this.closed = true;
        this.entries.push({ kind: "error", error });
        this.notify();
      }
      notify() {
        const fn = this.wake;
        this.wake = void 0;
        if (fn) fn();
      }
      /**
       * @param {AbortSignal} [signal]
       * @param {() => void | Promise<void>} [onFinally]
       * @returns {AsyncGenerator<T>}
       */
      async *iterate(signal, onFinally) {
        const onAbort = () => {
          this.end();
        };
        if (signal) {
          if (signal.aborted) {
            if (onFinally) await onFinally();
            return;
          }
          signal.addEventListener("abort", onAbort, { once: true });
        }
        try {
          while (true) {
            if (this.entries.length === 0) {
              await new Promise((resolve) => {
                this.wake = () => resolve(void 0);
              });
              continue;
            }
            const next = this.entries.shift();
            if (!next) continue;
            if (next.kind === "item") {
              yield next.value;
              continue;
            }
            if (next.kind === "error") throw next.error;
            return;
          }
        } finally {
          if (signal) signal.removeEventListener("abort", onAbort);
          if (onFinally) await onFinally();
        }
      }
    };
    function createFetchRpc(doFetch, openStream) {
      let seq = 0;
      return {
        async call(channel, endpoint, payload, signal) {
          seq += 1;
          const rpcId = `mux-rpc-${seq}`;
          const route = `${channel}/${endpoint}`.replace(/^\/+/, "");
          const response = await doFetch(route, {
            method: "POST",
            headers: { "content-type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ type: "client-request", rpcId, method: endpoint, payload }),
            ...signal ? { signal } : {}
          });
          if (!response.ok) {
            throw new Error(`transport failure for ${channel}/${endpoint}: HTTP ${response.status}`);
          }
          const parsed = (
            /** @type {{ result?: RpcResult }} */
            await response.json()
          );
          if (!parsed || !parsed.result) {
            throw new TypeError(`connection: invalid server-response envelope for ${endpoint}`);
          }
          return parsed.result;
        },
        ...openStream ? {
          open(channel, endpoint, payload, signal, uplink) {
            if (channel !== "/api") {
              throw new Error(`connection: streams require the /api channel, got ${JSON.stringify(channel)}`);
            }
            return openStream(endpoint, payload, signal, uplink);
          }
        } : {}
      };
    }
    function normalizeBackend(kind, input) {
      if (!input || typeof input !== "object") {
        throw new TypeError(`cloud-multiplexer: ${kind} backend descriptor must be an object`);
      }
      const spaceId = kind === "local" ? "local" : input.spaceId || "default";
      let rpc;
      if (input.rpc && typeof input.rpc.call === "function") {
        rpc = input.rpc;
      } else if (typeof input.call === "function") {
        rpc = {
          call: input.call.bind(input),
          ...typeof input.open === "function" ? { open: input.open.bind(input) } : {}
        };
      } else if (typeof input.fetch === "function") {
        rpc = createFetchRpc(input.fetch, input.openStream);
      } else if (typeof input.openStream === "function") {
        const openStream = input.openStream;
        rpc = {
          call: async () => rpcError("gateway/unavailable", `${kind} backend has no unary rpc caller`),
          open: (_channel, endpoint, payload, signal, uplink) => openStream(endpoint, payload, signal, uplink)
        };
      } else {
        throw new TypeError(`cloud-multiplexer: ${kind} backend must provide rpc, call, or fetch`);
      }
      const isAvailable = () => {
        if (typeof input.isAvailable === "function") return Boolean(input.isAvailable());
        if (input.connected === false || input.authenticated === false) return false;
        return true;
      };
      return {
        kind,
        spaceId,
        rpc,
        ...typeof input.fetch === "function" ? { fetch: input.fetch } : {},
        isAvailable,
        raw: input
      };
    }
    function collectCloudBackends(cloud, clouds) {
      const map = /* @__PURE__ */ new Map();
      const add = (item) => {
        if (!item) return;
        const normalized = normalizeBackend("cloud", item);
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
    function withOptionalTimeout(promise, timeoutMs, label) {
      if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        return promise;
      }
      return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        if (typeof timer.unref === "function") timer.unref();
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
          }
        );
      });
    }
    module2.exports = {
      AsyncQueue,
      collectCloudBackends,
      combineSignals,
      computeBackoffMs,
      errorToRpcFailure,
      normalizeBackend,
      rpcError,
      withOptionalTimeout
    };
  }
});

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/events-mux.js
var require_events_mux = __commonJS({
  "../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/events-mux.js"(exports, module2) {
    "use strict";
    var {
      decodeCloudEventId,
      encodeCloudEventId,
      isPlainRecord,
      normalizeEndpoint
    } = require_id_routing();
    var { rewriteCloudSessionSummary } = require_wire_rewriter();
    var {
      AsyncQueue,
      collectCloudBackends,
      combineSignals,
      computeBackoffMs,
      errorToRpcFailure,
      normalizeBackend,
      rpcError
    } = require_stream_utils();
    var SESSION_SCOPED_EMITS = /* @__PURE__ */ new Set([
      "api-session/added",
      "api-session/removed",
      "api-session/deleted",
      "api-session/status",
      "api-session/activity",
      "api-session/error",
      "agent-preset/selected",
      "goal/activation-changed"
    ]);
    function translateCloudEmitFrame(frame, spaceId, router) {
      const eventName = typeof frame.event === "string" ? frame.event : "";
      if (!SESSION_SCOPED_EMITS.has(eventName)) return null;
      const rawArgs = Array.isArray(frame.args) ? frame.args : [];
      if (eventName === "api-session/added") {
        const first2 = isPlainRecord(rawArgs[0]) ? rewriteCloudSessionSummary(rawArgs[0], spaceId, router, "connected") : rawArgs[0];
        return { type: "emit", event: eventName, args: [first2, ...rawArgs.slice(1)] };
      }
      if (eventName === "goal/activation-changed") {
        const first2 = isPlainRecord(rawArgs[0]) && typeof rawArgs[0].sessionId === "string" ? { ...rawArgs[0], sessionId: router.toVirtualId("session", "cloud", spaceId, rawArgs[0].sessionId) } : rawArgs[0];
        return { type: "emit", event: eventName, args: [first2, ...rawArgs.slice(1)] };
      }
      const first = typeof rawArgs[0] === "string" ? router.toVirtualId("session", "cloud", spaceId, rawArgs[0]) : rawArgs[0];
      return { type: "emit", event: eventName, args: [first, ...rawArgs.slice(1)] };
    }
    function translateCloudDownlinkFrame(frame, spaceId, cloudClientId, router, pendingCloudEvents, generationEventIds) {
      if (frame.type === "emit") {
        return translateCloudEmitFrame(frame, spaceId, router);
      }
      if (frame.type === "cancel" && typeof frame.eventId === "string") {
        const virtualEventId = encodeCloudEventId(spaceId, frame.eventId);
        pendingCloudEvents.delete(virtualEventId);
        generationEventIds.delete(virtualEventId);
        return { type: "cancel", eventId: virtualEventId };
      }
      if ((frame.type === "waterfall" || frame.type === "invoke") && typeof frame.eventId === "string") {
        const virtualEventId = encodeCloudEventId(spaceId, frame.eventId);
        const virtualAgentId = typeof frame.agentId === "string" ? router.toVirtualId("session", "cloud", spaceId, frame.agentId) : frame.agentId;
        pendingCloudEvents.set(virtualEventId, {
          spaceId,
          rawEventId: frame.eventId,
          cloudClientId
        });
        generationEventIds.add(virtualEventId);
        return {
          ...frame,
          eventId: virtualEventId,
          ...virtualAgentId === void 0 ? {} : { agentId: virtualAgentId }
        };
      }
      return null;
    }
    function sleepOrWake(ms, signal, waiters) {
      if (signal.aborted) return Promise.resolve();
      return new Promise((resolve) => {
        const timer = setTimeout(done, Math.max(0, ms));
        if (typeof timer.unref === "function") timer.unref();
        function done() {
          clearTimeout(timer);
          waiters.delete(done);
          signal.removeEventListener("abort", done);
          resolve();
        }
        waiters.add(done);
        signal.addEventListener("abort", done, { once: true });
      });
    }
    function waitForWake(signal, waiters) {
      if (signal.aborted) return Promise.resolve();
      return new Promise((resolve) => {
        function done() {
          waiters.delete(done);
          signal.removeEventListener("abort", done);
          resolve();
        }
        waiters.add(done);
        signal.addEventListener("abort", done, { once: true });
      });
    }
    function extractEventResultArgs(payload) {
      if (!isPlainRecord(payload)) return null;
      if (isPlainRecord(payload.args)) {
        return { hasArgsWrapper: true, args: payload.args };
      }
      if (typeof payload.eventId === "string") {
        return { hasArgsWrapper: false, args: payload };
      }
      return null;
    }
    function createEventsMultiplexer(options) {
      const { createIdRouter } = require_id_routing();
      const router = options.router || createIdRouter();
      const localBackend = normalizeBackend("local", options.local);
      const cloudBackends = collectCloudBackends(options.cloud, options.clouds);
      const activeCloudClientIds = /* @__PURE__ */ new Map();
      const pendingCloudEvents = /* @__PURE__ */ new Map();
      const cloudStates = /* @__PURE__ */ new Map();
      const wakeWaiters = /* @__PURE__ */ new Set();
      const reconnectRequestedSpaces = /* @__PURE__ */ new Set();
      const recoveryListeners = /* @__PURE__ */ new Set();
      const stateListeners = /* @__PURE__ */ new Set();
      const activeVirtualQueues = /* @__PURE__ */ new Set();
      const activeCloudPumps = /* @__PURE__ */ new Set();
      let disposed = false;
      for (const spaceId of cloudBackends.keys()) {
        cloudStates.set(spaceId, "disconnected");
      }
      const setCloudState = (spaceId, state, attempt, error) => {
        const prev = cloudStates.get(spaceId);
        cloudStates.set(spaceId, state);
        if (prev === state && error === void 0) return;
        const payload = { spaceId, state, attempt, ...error === void 0 ? {} : { error } };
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
      const cancelOrphanedCloudEvents = (generationEventIds, emit) => {
        for (const virtualEventId of generationEventIds) {
          pendingCloudEvents.delete(virtualEventId);
          emit({ type: "cancel", eventId: virtualEventId });
        }
        generationEventIds.clear();
      };
      const pumpCloudGeneration = async (backend, payload, signal, emit, progress) => {
        const { spaceId } = backend;
        if (typeof backend.rpc.open !== "function") {
          throw new Error(`events-mux: cloud backend "${spaceId}" has no open() stream carrier`);
        }
        const generationEventIds = /* @__PURE__ */ new Set();
        let generationClientId;
        try {
          const iterable = backend.rpc.open("/api", "$events", payload, signal);
          for await (const rawFrame of iterable) {
            if (signal.aborted) break;
            if (!isPlainRecord(rawFrame)) continue;
            if (generationClientId === void 0) {
              if (rawFrame.type !== "ready" || typeof rawFrame.clientId !== "string" || rawFrame.clientId.length === 0) {
                throw new TypeError(`events-mux: cloud "$events" for "${spaceId}" did not begin with ready`);
              }
              generationClientId = rawFrame.clientId;
              activeCloudClientIds.set(spaceId, generationClientId);
              const prevAttempt = progress.attempt;
              const isReconnect = progress.hasConnected;
              progress.attempt = 0;
              progress.hasConnected = true;
              setCloudState(spaceId, "connected", 0);
              emitRecovered({
                spaceId,
                clientId: generationClientId,
                host: rawFrame.host,
                attempt: prevAttempt,
                isReconnect
              });
              continue;
            }
            const translated = translateCloudDownlinkFrame(
              rawFrame,
              spaceId,
              generationClientId,
              router,
              pendingCloudEvents,
              generationEventIds
            );
            if (translated !== null) emit(translated);
          }
        } finally {
          if (generationClientId !== void 0 && activeCloudClientIds.get(spaceId) === generationClientId) {
            activeCloudClientIds.delete(spaceId);
          }
          cancelOrphanedCloudEvents(generationEventIds, emit);
        }
      };
      const runCloudPump = async (spaceId, payload, streamSignal, emit) => {
        const progress = { attempt: 0, hasConnected: false };
        let genController = null;
        const pumpEntry = {
          spaceId,
          abort: () => {
            genController?.abort(new Error("cloud backend removed or reconnecting"));
          }
        };
        activeCloudPumps.add(pumpEntry);
        try {
          while (!streamSignal.aborted && !disposed) {
            const backend = cloudBackends.get(spaceId);
            if (!backend) break;
            if (!backend.isAvailable()) {
              setCloudState(spaceId, "disconnected", progress.attempt);
              await waitForWake(streamSignal, wakeWaiters);
              continue;
            }
            const state = progress.attempt === 0 ? "connecting" : "reconnecting";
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
              setCloudState(spaceId, "reconnecting", progress.attempt, error);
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
            setCloudState(spaceId, "disconnected", 0);
          }
        }
      };
      function openVirtualEventsStream(payload, signal) {
        if (typeof localBackend.rpc.open !== "function") {
          throw new Error("events-mux: local backend has no open() stream carrier");
        }
        const localOpen = localBackend.rpc.open;
        const queue = new AsyncQueue();
        activeVirtualQueues.add(queue);
        const localCleanup = combineSignals([signal]);
        const localSignal = localCleanup.signal;
        const startedSpaces = /* @__PURE__ */ new Set();
        const preReadyCloudFrames = [];
        let localReady = false;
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
        const wakeListener = () => {
          ensureCloudPumps();
        };
        wakeWaiters.add(wakeListener);
        void (async () => {
          try {
            ensureCloudPumps();
            for await (const frame of localOpen("/api", "$events", payload, localSignal)) {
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
      async function routeEventResult(endpoint, payload, signal) {
        const extracted = extractEventResultArgs(payload);
        if (!extracted) {
          return localBackend.rpc.call("/api", endpoint, payload, signal);
        }
        const decoded = decodeCloudEventId(extracted.args.eventId);
        if (!decoded) {
          return localBackend.rpc.call("/api", endpoint, payload, signal);
        }
        const fullEventId = (
          /** @type {string} */
          extracted.args.eventId
        );
        const pending = pendingCloudEvents.get(fullEventId);
        pendingCloudEvents.delete(fullEventId);
        const targetClientId = pending?.cloudClientId ?? activeCloudClientIds.get(decoded.spaceId);
        const cloudBackend = cloudBackends.get(decoded.spaceId);
        if (!cloudBackend || !targetClientId) {
          return rpcError(
            "gateway/carrier-lost",
            `cloud event stream for space "${decoded.spaceId}" is not connected`,
            { spaceId: decoded.spaceId, eventId: fullEventId }
          );
        }
        const rewrittenArgs = {
          ...extracted.args,
          clientId: targetClientId,
          eventId: decoded.rawEventId
        };
        const forwardedPayload = extracted.hasArgsWrapper ? { args: rewrittenArgs } : rewrittenArgs;
        const targetEndpoint = normalizeEndpoint(endpoint);
        try {
          return await cloudBackend.rpc.call("/api", targetEndpoint, forwardedPayload, signal);
        } catch (error) {
          return errorToRpcFailure(error, "gateway/carrier-lost");
        }
      }
      function pushSyntheticFrame(frame) {
        for (const queue of activeVirtualQueues) {
          queue.push(frame);
        }
      }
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
            setCloudState(spaceId, "unconfigured", 0);
          }
        }
        for (const [spaceId, backend] of next.entries()) {
          cloudBackends.set(spaceId, backend);
          if (!cloudStates.has(spaceId) || cloudStates.get(spaceId) === "unconfigured") {
            cloudStates.set(spaceId, "disconnected");
          }
        }
        wakeAll();
      }
      function notifyCloudAvailable(spaceId) {
        if (spaceId) reconnectRequestedSpaces.add(spaceId);
        wakeAll();
      }
      function reconnectCloud(spaceId) {
        for (const pump of activeCloudPumps) {
          if (!spaceId || pump.spaceId === spaceId) {
            reconnectRequestedSpaces.add(pump.spaceId);
            pump.abort();
          }
        }
        wakeAll();
      }
      function getCloudState(spaceId) {
        if (spaceId) return cloudStates.get(spaceId) ?? "unconfigured";
        const first = cloudBackends.keys().next().value;
        if (!first) return "unconfigured";
        return cloudStates.get(first) ?? "unconfigured";
      }
      function getCloudClientId(spaceId) {
        const target = spaceId ?? cloudBackends.keys().next().value;
        return target ? activeCloudClientIds.get(target) : void 0;
      }
      function onRecovered(listener) {
        recoveryListeners.add(listener);
        return () => {
          recoveryListeners.delete(listener);
        };
      }
      function onStateChange(listener) {
        stateListeners.add(listener);
        return () => {
          stateListeners.delete(listener);
        };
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
        setCloud
      };
    }
    module2.exports = {
      createEventsMultiplexer
    };
  }
});

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/workspace-aggregator.js
var require_workspace_aggregator = __commonJS({
  "../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/workspace-aggregator.js"(exports, module2) {
    "use strict";
    var { isPlainRecord } = require_id_routing();
    var { rewriteValueToVirtual } = require_wire_rewriter();
    var {
      AsyncQueue,
      combineSignals,
      computeBackoffMs
    } = require_stream_utils();
    function mergeUniqueStrings(arrays) {
      const out = [];
      const seen = /* @__PURE__ */ new Set();
      for (const list of arrays) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (typeof item === "string" && !seen.has(item)) {
            seen.add(item);
            out.push(item);
          }
        }
      }
      return out;
    }
    function upsertWorkspaceInState(state, workspace) {
      const items = Array.isArray(state.items) ? [...state.items] : [];
      const idx = items.findIndex((item) => isPlainRecord(item) && item.workspaceId === workspace.workspaceId);
      if (idx === -1) items.unshift(workspace);
      else items[idx] = workspace;
      state.items = items;
    }
    function reorderWorkspacesInState(state, workspaceIds) {
      if (!Array.isArray(state.items)) return;
      const rank = new Map(workspaceIds.map((id, index) => [id, index]));
      state.items = [...state.items].sort((left, right) => {
        const lId = isPlainRecord(left) ? left.workspaceId : "";
        const rId = isPlainRecord(right) ? right.workspaceId : "";
        return (rank.get(lId) ?? Number.MAX_SAFE_INTEGER) - (rank.get(rId) ?? Number.MAX_SAFE_INTEGER);
      });
    }
    function applyWorkspaceIncrementToState(state, frame) {
      switch (frame.type) {
        case "baseline":
        case "replace": {
          if (!isPlainRecord(frame.value)) return;
          state.items = Array.isArray(frame.value.items) ? [...frame.value.items] : [];
          state.archivedSessionIds = Array.isArray(frame.value.archivedSessionIds) ? [...frame.value.archivedSessionIds] : [];
          state.pinnedSessionIds = Array.isArray(frame.value.pinnedSessionIds) ? [...frame.value.pinnedSessionIds] : [];
          if (typeof frame.value.scratchCwd === "string") state.scratchCwd = frame.value.scratchCwd;
          return;
        }
        case "upsert":
          if (isPlainRecord(frame.workspace)) upsertWorkspaceInState(state, frame.workspace);
          return;
        case "remove":
          if (typeof frame.workspaceId === "string" && Array.isArray(state.items)) {
            state.items = state.items.filter((item) => !isPlainRecord(item) || item.workspaceId !== frame.workspaceId);
          }
          return;
        case "order":
          if (Array.isArray(frame.workspaceIds)) reorderWorkspacesInState(state, frame.workspaceIds);
          return;
        case "archived":
          if (Array.isArray(frame.archivedSessionIds)) state.archivedSessionIds = [...frame.archivedSessionIds];
          return;
        case "pinned":
          if (Array.isArray(frame.pinnedSessionIds)) state.pinnedSessionIds = [...frame.pinnedSessionIds];
          return;
        default:
          return;
      }
    }
    function registerLocalWorkspaceBaseline(value, router) {
      if (Array.isArray(value.items)) {
        for (const item of value.items) {
          if (!isPlainRecord(item)) continue;
          if (typeof item.workspaceId === "string") router.registerLocal("workspace", item.workspaceId);
          if (Array.isArray(item.sessionIds)) {
            for (const sid of item.sessionIds) {
              if (typeof sid === "string") router.registerLocal("session", sid);
            }
          }
        }
      }
      for (const field of ["archivedSessionIds", "pinnedSessionIds"]) {
        const list = value[field];
        if (!Array.isArray(list)) continue;
        for (const sid of list) {
          if (typeof sid === "string") router.registerLocal("session", sid);
        }
      }
    }
    function markWorkspaceStateCloudStatus(state, spaceId, cloudState) {
      const items = Array.isArray(state.items) ? state.items.map((item) => isPlainRecord(item) ? { ...item, backend: "cloud", spaceId, cloudState } : item) : [];
      return { ...state, items };
    }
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
        scratchCwd: typeof localState.scratchCwd === "string" ? localState.scratchCwd : ""
      };
    }
    function createWorkspaceFollowOpener(deps) {
      const { local, cloudBackends, router, eventsMux, waitBackoffOrRecovery, streamWakeListeners } = deps;
      return function openWorkspaceFollow(payload, signal) {
        if (typeof local.rpc.open !== "function") {
          throw new Error("aggregators: local backend has no open() for workspace/follow");
        }
        const localOpen = local.rpc.open;
        const queue = new AsyncQueue();
        const cleanup = combineSignals([signal]);
        const streamSignal = cleanup.signal;
        const localState = { items: [], archivedSessionIds: [], pinnedSessionIds: [], scratchCwd: "" };
        const cloudStates = /* @__PURE__ */ new Map();
        const startedSpaces = /* @__PURE__ */ new Set();
        let baselineEmitted = false;
        const emitMergedOrder = () => {
          const baseline = buildMergedWorkspaceBaseline(localState, cloudStates);
          const ids = (
            /** @type {unknown[]} */
            baseline.items.filter(isPlainRecord).map((w) => w.workspaceId).filter((id) => typeof id === "string")
          );
          queue.push({ type: "order", workspaceIds: ids });
        };
        const handleLocalFrame = (frame) => {
          applyWorkspaceIncrementToState(localState, frame);
          if (frame.type === "baseline") {
            if (isPlainRecord(frame.value)) registerLocalWorkspaceBaseline(frame.value, router);
            baselineEmitted = true;
            queue.push({ type: "baseline", value: buildMergedWorkspaceBaseline(localState, cloudStates) });
            return;
          }
          if (!baselineEmitted) return;
          if (frame.type === "replace") {
            if (isPlainRecord(frame.value)) registerLocalWorkspaceBaseline(frame.value, router);
            queue.push({ type: "replace", value: buildMergedWorkspaceBaseline(localState, cloudStates) });
            return;
          }
          if (frame.type === "order") {
            emitMergedOrder();
            return;
          }
          if (frame.type === "archived") {
            queue.push({ type: "archived", archivedSessionIds: buildMergedWorkspaceBaseline(localState, cloudStates).archivedSessionIds });
            return;
          }
          if (frame.type === "pinned") {
            queue.push({ type: "pinned", pinnedSessionIds: buildMergedWorkspaceBaseline(localState, cloudStates).pinnedSessionIds });
            return;
          }
          if (frame.type === "upsert" && isPlainRecord(frame.workspace) && typeof frame.workspace.workspaceId === "string") {
            router.registerLocal("workspace", frame.workspace.workspaceId);
          } else if (frame.type === "remove" && typeof frame.workspaceId === "string") {
            router.remove("workspace", frame.workspaceId);
          }
          queue.push(frame);
        };
        const handleCloudFrame = (spaceId, rewritten) => {
          let cs = cloudStates.get(spaceId);
          if (!cs) {
            cs = { items: [], archivedSessionIds: [], pinnedSessionIds: [] };
            cloudStates.set(spaceId, cs);
          }
          applyWorkspaceIncrementToState(cs, rewritten);
          if (!baselineEmitted) return;
          if (rewritten.type === "baseline" || rewritten.type === "replace") {
            queue.push({ type: "replace", value: buildMergedWorkspaceBaseline(localState, cloudStates) });
            return;
          }
          if (rewritten.type === "order") {
            emitMergedOrder();
            return;
          }
          if (rewritten.type === "archived") {
            queue.push({ type: "archived", archivedSessionIds: buildMergedWorkspaceBaseline(localState, cloudStates).archivedSessionIds });
            return;
          }
          if (rewritten.type === "pinned") {
            queue.push({ type: "pinned", pinnedSessionIds: buildMergedWorkspaceBaseline(localState, cloudStates).pinnedSessionIds });
            return;
          }
          if (rewritten.type === "remove" && typeof rewritten.workspaceId === "string") {
            router.remove("workspace", rewritten.workspaceId);
          }
          queue.push(rewritten);
        };
        const runCloudWorkspaceFollow = async (spaceId) => {
          let attempt = 0;
          while (!streamSignal.aborted) {
            const backend = cloudBackends.get(spaceId);
            if (!backend || typeof backend.rpc.open !== "function") break;
            if (!backend.isAvailable()) {
              await waitBackoffOrRecovery(computeBackoffMs(1, deps), streamSignal);
              continue;
            }
            const genCleanup = combineSignals([streamSignal]);
            const stopOnRecover = eventsMux.onRecovered((info) => {
              if (info.spaceId === spaceId && info.isReconnect) {
                genCleanup.abort(new Error("cloud workspace/follow reconnect refresh"));
              }
            });
            try {
              for await (const rawFrame of backend.rpc.open("/api", "workspace/follow", payload, genCleanup.signal)) {
                if (streamSignal.aborted || genCleanup.signal.aborted) break;
                if (!isPlainRecord(rawFrame)) continue;
                attempt = 0;
                const rewritten = (
                  /** @type {Record<string, unknown>} */
                  rewriteValueToVirtual("workspace/follow", rawFrame, spaceId, router, "connected")
                );
                handleCloudFrame(spaceId, rewritten);
              }
            } catch {
            } finally {
              stopOnRecover();
              genCleanup.dispose();
            }
            if (streamSignal.aborted || !cloudBackends.has(spaceId)) break;
            const cs = cloudStates.get(spaceId);
            if (cs && baselineEmitted) {
              const nextState = backend.isAvailable() ? "reconnecting" : "disconnected";
              cloudStates.set(spaceId, markWorkspaceStateCloudStatus(cs, spaceId, nextState));
              queue.push({ type: "replace", value: buildMergedWorkspaceBaseline(localState, cloudStates) });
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
            void runCloudWorkspaceFollow(spaceId).finally(() => {
              startedSpaces.delete(spaceId);
            });
          }
        };
        streamWakeListeners.add(ensureWorkspaceClouds);
        ensureWorkspaceClouds();
        void (async () => {
          try {
            for await (const rawFrame of localOpen("/api", "workspace/follow", payload, streamSignal)) {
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
    module2.exports = {
      createWorkspaceFollowOpener
    };
  }
});

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/aggregators.js
var require_aggregators = __commonJS({
  "../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/aggregators.js"(exports, module2) {
    "use strict";
    var {
      extractTargetFromCall,
      isPlainRecord
    } = require_id_routing();
    var {
      rewriteCloudSessionSummary,
      rewriteProjectionValuesToVirtual,
      rewritePayloadToRaw,
      rewriteValueToVirtual
    } = require_wire_rewriter();
    var {
      AsyncQueue,
      combineSignals,
      computeBackoffMs,
      errorToRpcFailure,
      rpcError,
      withOptionalTimeout
    } = require_stream_utils();
    var {
      createWorkspaceFollowOpener
    } = require_workspace_aggregator();
    function createAggregators(deps) {
      const { local, cloudBackends, router, eventsMux } = deps;
      const cloudListTimeoutMs = deps.cloudListTimeoutMs ?? 5e3;
      const cloudSessionCache = /* @__PURE__ */ new Map();
      const cloudProjectionsCache = /* @__PURE__ */ new Map();
      const streamWakeListeners = /* @__PURE__ */ new Set();
      const recordCloudProjections = (virtualSessionId, spaceId, values, asOfSeq) => {
        const existing = cloudProjectionsCache.get(virtualSessionId);
        const merged = existing ? { ...existing.values, ...values } : { ...values };
        cloudProjectionsCache.set(virtualSessionId, {
          values: merged,
          ...asOfSeq === void 0 ? existing?.asOfSeq === void 0 ? {} : { asOfSeq: existing.asOfSeq } : { asOfSeq },
          spaceId
        });
      };
      const updateCloudSessionCache = (spaceId, summaries) => {
        const next = /* @__PURE__ */ new Map();
        for (const summary of summaries) {
          if (typeof summary.sessionId !== "string") continue;
          next.set(summary.sessionId, summary);
          if (isPlainRecord(summary.projections) && isPlainRecord(summary.projections.values)) {
            const seq = typeof summary.projections.asOfSeq === "number" ? summary.projections.asOfSeq : void 0;
            recordCloudProjections(summary.sessionId, spaceId, summary.projections.values, seq);
          }
        }
        cloudSessionCache.set(spaceId, next);
      };
      async function syncCloudSessionsOnReconnect(spaceId) {
        const backend = cloudBackends.get(spaceId);
        if (!backend || !backend.isAvailable()) return;
        try {
          const res = await withOptionalTimeout(
            backend.rpc.call("/api", "session/list", { args: {} }),
            cloudListTimeoutMs,
            `cloud session/list reconnect sync (${spaceId})`
          );
          if (!res.ok || !isPlainRecord(res.value) || !Array.isArray(res.value.items)) return;
          const rewritten = res.value.items.filter(isPlainRecord).map((item) => rewriteCloudSessionSummary(item, spaceId, router, "connected"));
          const prevMap = cloudSessionCache.get(spaceId) ?? /* @__PURE__ */ new Map();
          const nextIds = new Set(rewritten.map((s) => (
            /** @type {string} */
            s.sessionId
          )));
          for (const summary of rewritten) {
            eventsMux.pushSyntheticFrame({
              type: "emit",
              event: "api-session/added",
              args: [summary]
            });
          }
          for (const oldId of prevMap.keys()) {
            if (!nextIds.has(oldId)) {
              router.remove("session", oldId);
              cloudProjectionsCache.delete(oldId);
              eventsMux.pushSyntheticFrame({
                type: "emit",
                event: "api-session/removed",
                args: [oldId]
              });
            }
          }
          updateCloudSessionCache(spaceId, rewritten);
        } catch {
        }
      }
      function waitBackoffOrRecovery(ms, signal) {
        if (signal.aborted) return Promise.resolve();
        return new Promise((resolve) => {
          const timer = setTimeout(done, Math.max(0, ms));
          if (typeof timer.unref === "function") timer.unref();
          function done() {
            clearTimeout(timer);
            streamWakeListeners.delete(done);
            signal.removeEventListener("abort", done);
            resolve(void 0);
          }
          streamWakeListeners.add(done);
          signal.addEventListener("abort", done, { once: true });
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
        jitter: deps.jitter
      });
      function openSessionControl(payload, signal) {
        if (typeof local.rpc.open !== "function") {
          throw new Error("aggregators: local backend has no open() for session/control");
        }
        const localOpen = local.rpc.open;
        const queue = new AsyncQueue();
        const cleanup = combineSignals([signal]);
        const streamSignal = cleanup.signal;
        const bufferedCloudProjections = {};
        const startedSpaces = /* @__PURE__ */ new Set();
        let baselineEmitted = false;
        const applyCloudControlBaseline = (spaceId, projectionsMap) => {
          for (const [rawSid, rawBlock] of Object.entries(projectionsMap)) {
            if (!isPlainRecord(rawBlock)) continue;
            const virtualSid = router.toVirtualId("session", "cloud", spaceId, rawSid);
            const asOfSeq = typeof rawBlock.asOfSeq === "number" ? rawBlock.asOfSeq : -1;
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
                type: "projection",
                sessionId: virtualSid,
                seq: asOfSeq,
                changes,
                backend: "cloud",
                spaceId,
                cloudState: "connected"
              });
            }
          }
        };
        const applyCloudControlProjection = (spaceId, frame) => {
          if (typeof frame.sessionId !== "string") return;
          const virtualSid = router.toVirtualId("session", "cloud", spaceId, frame.sessionId);
          const seq = typeof frame.seq === "number" ? frame.seq : 0;
          const changes = Array.isArray(frame.changes) ? frame.changes.map((c) => {
            if (isPlainRecord(c) && c.key === "subagentCatalog" && Array.isArray(c.val)) {
              const wrapped = rewriteProjectionValuesToVirtual({ subagentCatalog: c.val }, spaceId, router);
              return { ...c, val: wrapped.subagentCatalog };
            }
            return c;
          }) : [];
          const deltaValues = {};
          for (const c of changes) {
            if (isPlainRecord(c) && typeof c.key === "string") deltaValues[c.key] = c.val;
          }
          recordCloudProjections(virtualSid, spaceId, deltaValues, seq);
          if (baselineEmitted) {
            queue.push({
              ...frame,
              sessionId: virtualSid,
              changes,
              backend: "cloud",
              spaceId,
              cloudState: "connected"
            });
          }
        };
        const handleCloudControlFrame = (spaceId, frame) => {
          if (frame.type === "baseline" && isPlainRecord(frame.value) && isPlainRecord(frame.value.projections)) {
            applyCloudControlBaseline(spaceId, frame.value.projections);
            return;
          }
          if (frame.type === "projection") {
            applyCloudControlProjection(spaceId, frame);
          }
        };
        const runCloudSessionControl = async (spaceId) => {
          let attempt = 0;
          while (!streamSignal.aborted) {
            const backend = cloudBackends.get(spaceId);
            if (!backend || typeof backend.rpc.open !== "function") break;
            if (!backend.isAvailable()) {
              await waitBackoffOrRecovery(computeBackoffMs(1, deps), streamSignal);
              continue;
            }
            const genCleanup = combineSignals([streamSignal]);
            const stopOnRecover = eventsMux.onRecovered((info) => {
              if (info.spaceId === spaceId && info.isReconnect) {
                genCleanup.abort(new Error("cloud session/control reconnect refresh"));
              }
            });
            try {
              for await (const rawFrame of backend.rpc.open("/api", "session/control", payload, genCleanup.signal)) {
                if (streamSignal.aborted || genCleanup.signal.aborted) break;
                if (!isPlainRecord(rawFrame)) continue;
                attempt = 0;
                handleCloudControlFrame(spaceId, rawFrame);
              }
            } catch {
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
            void runCloudSessionControl(spaceId).finally(() => {
              startedSpaces.delete(spaceId);
            });
          }
        };
        streamWakeListeners.add(ensureControlClouds);
        ensureControlClouds();
        void (async () => {
          try {
            for await (const rawFrame of localOpen("/api", "session/control", payload, streamSignal)) {
              if (!isPlainRecord(rawFrame)) continue;
              if (rawFrame.type === "baseline" && isPlainRecord(rawFrame.value)) {
                const localProjections = isPlainRecord(rawFrame.value.projections) ? rawFrame.value.projections : {};
                for (const sid of Object.keys(localProjections)) {
                  router.registerLocal("session", sid);
                }
                baselineEmitted = true;
                queue.push({
                  type: "baseline",
                  value: {
                    ...rawFrame.value,
                    projections: { ...localProjections, ...bufferedCloudProjections }
                  }
                });
                continue;
              }
              if (rawFrame.type === "projection" && typeof rawFrame.sessionId === "string") {
                router.registerLocal("session", rawFrame.sessionId);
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
      async function callSessionList(payload, signal) {
        const localPromise = local.rpc.call("/api", "session/list", payload, signal);
        const cloudEntries = [...cloudBackends.entries()].map(([spaceId, backend]) => (async () => {
          if (!backend.isAvailable()) {
            return cachedSummariesWithState(spaceId, eventsMux.getCloudState(spaceId) || "disconnected");
          }
          try {
            const res = await withOptionalTimeout(
              backend.rpc.call("/api", "session/list", payload, signal),
              cloudListTimeoutMs,
              `cloud session/list (${spaceId})`
            );
            if (!res.ok || !isPlainRecord(res.value) || !Array.isArray(res.value.items)) {
              return cachedSummariesWithState(spaceId, "reconnecting");
            }
            const rewritten = res.value.items.filter(isPlainRecord).map((item) => rewriteCloudSessionSummary(item, spaceId, router, "connected"));
            updateCloudSessionCache(spaceId, rewritten);
            return rewritten;
          } catch {
            return cachedSummariesWithState(spaceId, "reconnecting");
          }
        })());
        const localResult = await localPromise;
        if (!localResult.ok) return localResult;
        const localValue = isPlainRecord(localResult.value) ? localResult.value : {};
        const localItems = Array.isArray(localValue.items) ? localValue.items.filter(isPlainRecord) : [];
        for (const item of localItems) {
          if (typeof item.sessionId === "string") router.registerLocal("session", item.sessionId);
        }
        const cloudGroups = await Promise.all(cloudEntries);
        const merged = [...localItems, ...cloudGroups.flat()].sort((a, b) => {
          const aTime = typeof a.updatedAt === "number" ? a.updatedAt : 0;
          const bTime = typeof b.updatedAt === "number" ? b.updatedAt : 0;
          return bTime - aTime;
        });
        return { ok: true, value: { ...localValue, items: merged } };
      }
      function cachedSummariesWithState(spaceId, state) {
        const cached = cloudSessionCache.get(spaceId);
        if (!cached) return [];
        return [...cached.values()].map((item) => ({ ...item, backend: "cloud", spaceId, cloudState: state }));
      }
      async function callSessionSearch(payload, signal) {
        const localPromise = local.rpc.call("/api", "session/search", payload, signal);
        const cloudSearches = [...cloudBackends.entries()].map(async ([spaceId, backend]) => {
          if (!backend.isAvailable()) return { items: [], hasMore: false };
          try {
            const res = await withOptionalTimeout(
              backend.rpc.call("/api", "session/search", payload, signal),
              cloudListTimeoutMs,
              `cloud session/search (${spaceId})`
            );
            if (!res.ok || !isPlainRecord(res.value)) return { items: [], hasMore: false };
            const rewritten = (
              /** @type {Record<string, unknown>} */
              rewriteValueToVirtual("session/search", res.value, spaceId, router, "connected")
            );
            return {
              items: Array.isArray(rewritten.items) ? rewritten.items : [],
              hasMore: Boolean(rewritten.hasMore)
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
          if (isPlainRecord(item) && typeof item.sessionId === "string") router.registerLocal("session", item.sessionId);
        }
        const cloudResults = await Promise.all(cloudSearches);
        const mergedItems = [...localItems, ...cloudResults.flatMap((r) => r.items)];
        const hasMore = Boolean(localValue.hasMore) || cloudResults.some((r) => r.hasMore);
        return { ok: true, value: { items: mergedItems, hasMore } };
      }
      async function callSessionProjections(payload, signal) {
        const target = extractTargetFromCall("session/projections", payload, router);
        if (target.kind === "conflict" || target.kind === "missing-target") {
          return rpcError("gateway/bad-request", target.error || "session/projections requires a sessionId");
        }
        if (target.backend !== "cloud" || !target.spaceId || !target.virtualId) {
          return local.rpc.call("/api", "session/projections", payload, signal);
        }
        const spaceId = target.spaceId;
        const virtualId = target.virtualId;
        const backend = cloudBackends.get(spaceId);
        const cachedFallback = () => {
          const cached = cloudProjectionsCache.get(virtualId);
          if (!cached) return null;
          return {
            ok: true,
            value: {
              kind: "migration-required",
              values: cached.values,
              backend: "cloud",
              spaceId,
              cloudState: eventsMux.getCloudState(spaceId),
              cached: true
            }
          };
        };
        if (!backend || !backend.isAvailable()) {
          return cachedFallback() ?? rpcError("gateway/carrier-lost", `cloud space "${spaceId}" is unavailable`, { spaceId });
        }
        const rawPayload = rewritePayloadToRaw("session/projections", payload, "cloud", spaceId, router);
        try {
          const res = await backend.rpc.call("/api", "session/projections", rawPayload, signal);
          if (!res.ok) {
            return cachedFallback() ?? res;
          }
          if (res.value === null) return res;
          const rewritten = rewriteValueToVirtual("session/projections", res.value, spaceId, router, "connected");
          if (isPlainRecord(rewritten) && isPlainRecord(rewritten.values)) {
            const seq = typeof rewritten.asOfSeq === "number" ? rewritten.asOfSeq : void 0;
            recordCloudProjections(virtualId, spaceId, rewritten.values, seq);
          }
          return { ok: true, value: rewritten };
        } catch (error) {
          return cachedFallback() ?? errorToRpcFailure(error, "gateway/carrier-lost");
        }
      }
      function openSessionStatusFollow(payload, signal) {
        if (typeof local.rpc.open !== "function") {
          throw new Error("aggregators: local backend has no open() for sessionStatus/follow");
        }
        const localOpen = local.rpc.open;
        const queue = new AsyncQueue();
        const cleanup = combineSignals([signal]);
        const streamSignal = cleanup.signal;
        let baselineEmitted = false;
        const preBaselineCloudItems = [];
        const handleCloudStatus = (spaceId, rawFrame) => {
          if (rawFrame.type === "baseline" && Array.isArray(rawFrame.items)) {
            const items = rawFrame.items.map((item) => isPlainRecord(item) && typeof item.sessionId === "string" ? { ...item, sessionId: router.toVirtualId("session", "cloud", spaceId, item.sessionId), backend: "cloud", spaceId } : item);
            if (!baselineEmitted) {
              preBaselineCloudItems.push(...items);
            } else {
              for (const state of items) queue.push({ type: "changed", state });
            }
            return;
          }
          if (rawFrame.type === "changed" && isPlainRecord(rawFrame.state) && typeof rawFrame.state.sessionId === "string") {
            const state = {
              ...rawFrame.state,
              sessionId: router.toVirtualId("session", "cloud", spaceId, rawFrame.state.sessionId),
              backend: "cloud",
              spaceId
            };
            if (baselineEmitted) queue.push({ type: "changed", state });
          }
        };
        for (const [spaceId, backend] of cloudBackends.entries()) {
          if (typeof backend.rpc.open !== "function") continue;
          const cloudOpen = backend.rpc.open;
          void (async () => {
            let attempt = 0;
            while (!streamSignal.aborted) {
              if (!backend.isAvailable()) {
                await waitBackoffOrRecovery(computeBackoffMs(1, deps), streamSignal);
                continue;
              }
              try {
                for await (const frame of cloudOpen("/api", "sessionStatus/follow", payload, streamSignal)) {
                  if (streamSignal.aborted) break;
                  if (isPlainRecord(frame)) {
                    attempt = 0;
                    handleCloudStatus(spaceId, frame);
                  }
                }
              } catch {
              }
              if (streamSignal.aborted) break;
              attempt += 1;
              await waitBackoffOrRecovery(computeBackoffMs(attempt, deps), streamSignal);
            }
          })();
        }
        void (async () => {
          try {
            for await (const frame of localOpen("/api", "sessionStatus/follow", payload, streamSignal)) {
              if (!isPlainRecord(frame)) continue;
              if (frame.type === "baseline" && Array.isArray(frame.items)) {
                baselineEmitted = true;
                queue.push({ type: "baseline", items: [...frame.items, ...preBaselineCloudItems] });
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
        syncCloudSessionsOnReconnect
      };
    }
    module2.exports = {
      createAggregators
    };
  }
});

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/transport-mux.js
var require_transport_mux = __commonJS({
  "../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/transport-mux.js"(exports, module2) {
    "use strict";
    var {
      createIdRouter,
      extractTargetFromCall,
      isHostGlobalEndpoint,
      isPlainRecord,
      normalizeEndpoint
    } = require_id_routing();
    var {
      rewritePayloadToRaw,
      rewriteValueToVirtual
    } = require_wire_rewriter();
    var {
      errorToRpcFailure,
      normalizeBackend,
      rpcError
    } = require_stream_utils();
    var { createEventsMultiplexer } = require_events_mux();
    var { createAggregators } = require_aggregators();
    var AGGREGATED_ENDPOINTS = Object.freeze([
      "workspace/follow",
      "session/control",
      "session/list",
      "session/search",
      "session/projections"
    ]);
    function unwrapCreateArgs(payload) {
      if (!isPlainRecord(payload)) return {};
      const level1 = isPlainRecord(payload.args) ? payload.args : payload;
      if (isPlainRecord(level1.request)) return level1.request;
      return level1;
    }
    function applyCreateChoiceToPayload(payload, choice) {
      const hasPatch = typeof choice.patchArgs === "function";
      const hasExec = choice.executionTarget !== void 0;
      const hasDevice = typeof choice.targetDeviceId === "string" && choice.targetDeviceId.length > 0;
      if (!hasPatch && !hasExec && !hasDevice) return payload;
      const transform = (args) => {
        let next = { ...args };
        if (hasExec) next.executionTarget = choice.executionTarget;
        if (hasDevice) next.targetDeviceId = choice.targetDeviceId;
        if (hasPatch && choice.patchArgs) next = choice.patchArgs(next);
        return next;
      };
      if (isPlainRecord(payload) && isPlainRecord(payload.args)) {
        if (isPlainRecord(payload.args.request)) {
          return { ...payload, args: { ...payload.args, request: transform(payload.args.request) } };
        }
        return { ...payload, args: transform(payload.args) };
      }
      if (isPlainRecord(payload)) {
        if (isPlainRecord(payload.request)) {
          return { ...payload, request: transform(payload.request) };
        }
        return transform(payload);
      }
      return payload;
    }
    function annotateCloudCreateResult(rewritten, choice) {
      if (!isPlainRecord(rewritten)) return rewritten;
      const targetMode = typeof rewritten.targetMode === "string" && rewritten.targetMode ? rewritten.targetMode : choice.mode;
      const execTarget = isPlainRecord(rewritten.executionTarget) ? rewritten.executionTarget : null;
      const choiceExecTarget = isPlainRecord(choice.executionTarget) ? choice.executionTarget : null;
      const candidates = [rewritten.targetDeviceId, execTarget?.deviceId, choiceExecTarget?.deviceId, choice.targetDeviceId];
      const targetDeviceId = candidates.find((v) => typeof v === "string" && v) || "";
      return {
        ...rewritten,
        ...targetMode ? { targetMode } : {},
        ...targetDeviceId ? { targetDeviceId } : {}
      };
    }
    function normalizeTargetChoice(rawChoice, inferred, defaultSpaceId) {
      if (rawChoice === "local") return { backend: "local", mode: "local" };
      if (rawChoice === "cloud") {
        return {
          backend: "cloud",
          mode: "sandbox",
          ...defaultSpaceId ? { spaceId: defaultSpaceId } : {}
        };
      }
      if (rawChoice && typeof rawChoice === "object") {
        if (rawChoice.backend === "cloud") {
          const spaceId = rawChoice.spaceId || (inferred.backend === "cloud" ? inferred.spaceId || void 0 : void 0) || defaultSpaceId;
          return { ...rawChoice, ...spaceId ? { spaceId } : {} };
        }
        return rawChoice;
      }
      if (inferred.backend === "cloud") {
        return {
          backend: "cloud",
          mode: "sandbox",
          ...inferred.spaceId ? { spaceId: inferred.spaceId } : {}
        };
      }
      return { backend: "local", mode: "local" };
    }
    function taggedStreamError(code, message) {
      const err = (
        /** @type {Error & { code: string, details: Record<string, unknown> }} */
        new Error(message)
      );
      err.code = code;
      err.details = {};
      return err;
    }
    function createDualBackendTransport(options) {
      if (!options || !options.local) {
        throw new TypeError("transport-mux: options.local is required");
      }
      const router = options.router || createIdRouter();
      const local = normalizeBackend("local", options.local);
      const eventsMux = options.eventsMux || createEventsMultiplexer({
        local: options.local,
        cloud: options.cloud,
        clouds: options.clouds,
        router,
        backoffBaseMs: options.backoffBaseMs,
        backoffFactor: options.backoffFactor,
        backoffMaxMs: options.backoffMaxMs,
        jitter: options.jitter,
        onCloudStateChange: options.onCloudStateChange,
        onCloudRecovered: options.onCloudRecovered,
        onCloudError: options.onCloudError
      });
      const cloudBackends = eventsMux.cloudBackends;
      const aggregators = createAggregators({
        local,
        cloudBackends,
        router,
        eventsMux,
        cloudListTimeoutMs: options.cloudListTimeoutMs,
        backoffBaseMs: options.backoffBaseMs,
        backoffFactor: options.backoffFactor,
        backoffMaxMs: options.backoffMaxMs,
        jitter: options.jitter
      });
      const defaultCloudSpaceId = () => cloudBackends.keys().next().value;
      async function dispatchLocalCreate(normalized, payload, signal) {
        const res = await local.rpc.call("/api", normalized, payload, signal);
        if (!res.ok || !isPlainRecord(res.value)) return res;
        if (normalized === "session/create" && typeof res.value.sessionId === "string") {
          router.registerLocal("session", res.value.sessionId);
          return res;
        }
        if (normalized === "workspace/create" && isPlainRecord(res.value.workspace) && typeof res.value.workspace.workspaceId === "string") {
          router.registerLocal("workspace", res.value.workspace.workspaceId);
        }
        return res;
      }
      async function dispatchCloudCreate(normalized, payload, choice, signal) {
        const spaceId = choice.spaceId;
        if (!spaceId) {
          return rpcError("gateway/carrier-lost", `No cloud space configured for ${normalized}`);
        }
        const cloudBackend = cloudBackends.get(spaceId);
        if (!cloudBackend || !cloudBackend.isAvailable()) {
          return rpcError("gateway/carrier-lost", `Cloud space "${spaceId}" is unavailable for ${normalized}`, { spaceId });
        }
        const rawPayload = rewritePayloadToRaw(normalized, applyCreateChoiceToPayload(payload, choice), "cloud", spaceId, router);
        try {
          const res = await cloudBackend.rpc.call("/api", normalized, rawPayload, signal);
          if (!res.ok) return res;
          const rewritten = rewriteValueToVirtual(normalized, res.value, spaceId, router, "connected");
          return { ok: true, value: annotateCloudCreateResult(rewritten, choice) };
        } catch (error) {
          return errorToRpcFailure(error, "gateway/carrier-lost");
        }
      }
      async function handleCreateCall(normalized, payload, signal) {
        const inferred = extractTargetFromCall(normalized, payload, router);
        if (inferred.kind === "conflict") {
          return rpcError("gateway/bad-request", inferred.error || "Conflicting targets in create call");
        }
        const rawChoice = options.targetResolver ? await options.targetResolver({
          endpoint: normalized,
          payload,
          args: unwrapCreateArgs(payload),
          router,
          inferredTarget: inferred
        }) : void 0;
        const choice = normalizeTargetChoice(rawChoice, inferred, defaultCloudSpaceId());
        if (inferred.backend === "local" && choice.backend === "cloud") {
          return rpcError("gateway/bad-request", `Cannot create cloud session inside local workspace/session "${inferred.virtualId}"`);
        }
        if (inferred.backend === "cloud" && (choice.backend !== "cloud" || choice.spaceId && choice.spaceId !== inferred.spaceId)) {
          return rpcError("gateway/bad-request", `Target mismatch against cloud parent "${inferred.virtualId}"`);
        }
        return choice.backend === "local" ? dispatchLocalCreate(normalized, payload, signal) : dispatchCloudCreate(normalized, payload, choice, signal);
      }
      function pruneDeletedRoutes(normalized, target, value) {
        if (normalized === "session/delete" && isPlainRecord(value) && Array.isArray(value.deletedSessionIds)) {
          for (const sid of value.deletedSessionIds) {
            if (typeof sid !== "string") continue;
            router.remove("session", sid);
            aggregators.cloudProjectionsCache.delete(sid);
            if (target.spaceId) aggregators.cloudSessionCache.get(target.spaceId)?.delete(sid);
          }
          return;
        }
        if (normalized === "workspace/delete" && target.virtualId) {
          router.remove("workspace", target.virtualId);
        }
      }
      async function call(channel, endpoint, payload, signal) {
        if (channel !== "/api") {
          return local.rpc.call(channel, endpoint, payload, signal);
        }
        const normalized = normalizeEndpoint(endpoint);
        if (normalized === "$events/result") {
          return eventsMux.routeEventResult(endpoint, payload, signal);
        }
        if (normalized === "session/list") return aggregators.callSessionList(payload, signal);
        if (normalized === "session/search") return aggregators.callSessionSearch(payload, signal);
        if (normalized === "session/projections") return aggregators.callSessionProjections(payload, signal);
        if (normalized === "session/create" || normalized === "workspace/create") {
          return handleCreateCall(normalized, payload, signal);
        }
        if (isHostGlobalEndpoint(normalized)) {
          return local.rpc.call(channel, endpoint, payload, signal);
        }
        const target = extractTargetFromCall(normalized, payload, router);
        if (target.kind === "conflict" || target.kind === "missing-target") {
          return rpcError("gateway/bad-request", target.error || `Invalid target for ${normalized}`);
        }
        if (target.backend !== "cloud" || !target.spaceId) {
          return local.rpc.call(channel, endpoint, payload, signal);
        }
        const cloudBackend = cloudBackends.get(target.spaceId);
        if (!cloudBackend || !cloudBackend.isAvailable()) {
          return rpcError("gateway/carrier-lost", `Cloud space "${target.spaceId}" is unavailable for ${normalized}`, {
            spaceId: target.spaceId
          });
        }
        const rawPayload = rewritePayloadToRaw(normalized, payload, "cloud", target.spaceId, router);
        try {
          const res = await cloudBackend.rpc.call(channel, normalized, rawPayload, signal);
          if (!res.ok) return res;
          const rewritten = rewriteValueToVirtual(normalized, res.value, target.spaceId, router, "connected");
          pruneDeletedRoutes(normalized, target, rewritten);
          return { ok: true, value: rewritten };
        } catch (error) {
          return errorToRpcFailure(error, "gateway/carrier-lost");
        }
      }
      function open(channel, endpoint, payload, signal, uplink) {
        if (channel !== "/api") {
          if (typeof local.rpc.open !== "function") {
            throw new Error(`transport-mux: local backend has no open() for ${channel}/${endpoint}`);
          }
          return local.rpc.open(channel, endpoint, payload, signal, uplink);
        }
        const normalized = normalizeEndpoint(endpoint);
        if (normalized === "$events") return eventsMux.openVirtualEventsStream(payload, signal);
        if (normalized === "workspace/follow") return aggregators.openWorkspaceFollow(payload, signal);
        if (normalized === "session/control") return aggregators.openSessionControl(payload, signal);
        if (normalized === "sessionStatus/follow") return aggregators.openSessionStatusFollow(payload, signal);
        if (isHostGlobalEndpoint(normalized)) {
          if (typeof local.rpc.open !== "function") {
            throw new Error(`transport-mux: local backend has no open() for ${normalized}`);
          }
          return local.rpc.open(channel, endpoint, payload, signal, uplink);
        }
        const target = extractTargetFromCall(normalized, payload, router);
        if (target.kind === "conflict" || target.kind === "missing-target") {
          throw taggedStreamError("gateway/bad-request", target.error || `Invalid stream target for ${normalized}`);
        }
        if (target.backend !== "cloud" || !target.spaceId) {
          if (typeof local.rpc.open !== "function") {
            throw new Error(`transport-mux: local backend has no open() for ${normalized}`);
          }
          return local.rpc.open(channel, endpoint, payload, signal, uplink);
        }
        const spaceId = target.spaceId;
        const cloudBackend = cloudBackends.get(spaceId);
        if (!cloudBackend || !cloudBackend.isAvailable() || typeof cloudBackend.rpc.open !== "function") {
          throw taggedStreamError("gateway/carrier-lost", `Cloud space "${spaceId}" stream unavailable for ${normalized}`);
        }
        const rawPayload = rewritePayloadToRaw(normalized, payload, "cloud", spaceId, router);
        const source = cloudBackend.rpc.open(channel, normalized, rawPayload, signal, uplink);
        return mapAsyncIterable(source, (item) => rewriteValueToVirtual(normalized, item, spaceId, router, "connected"));
      }
      async function* mapAsyncIterable(source, mapper) {
        for await (const item of source) {
          yield mapper(item);
        }
      }
      const rawLocal = local.raw;
      return {
        rpc: { call, open },
        ...rawLocal.loadBundle ? { loadBundle: rawLocal.loadBundle } : {},
        ...rawLocal.resolveAsset ? { resolveAsset: rawLocal.resolveAsset } : {},
        ...rawLocal.ownsHost !== void 0 ? { ownsHost: rawLocal.ownsHost } : {},
        ...rawLocal.createWebSocket ? { createWebSocket: rawLocal.createWebSocket } : {},
        ...rawLocal.streamBaseUrl !== void 0 ? { streamBaseUrl: rawLocal.streamBaseUrl } : {},
        $mux: {
          aggregators,
          cloudBackends,
          dispose: () => eventsMux.dispose(),
          eventsMux,
          getCloudClientId: (spaceId) => eventsMux.getCloudClientId(spaceId),
          getCloudState: (spaceId) => eventsMux.getCloudState(spaceId),
          notifyCloudAvailable: (spaceId) => eventsMux.notifyCloudAvailable(spaceId),
          reconnectCloud: (spaceId) => eventsMux.reconnectCloud(spaceId),
          router,
          setCloud: (cloud, clouds) => eventsMux.setCloud(cloud, clouds)
        }
      };
    }
    module2.exports = {
      createDualBackendTransport
    };
  }
});

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/upload-mux.js
var require_upload_mux = __commonJS({
  "../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/upload-mux.js"(exports, module2) {
    "use strict";
    var { createIdRouter } = require_id_routing();
    var RELATIVE_DUMMY_ORIGIN = "http://wisle-upload.invalid";
    function normalizeUploadTarget(target, label) {
      if (!target) return null;
      if (typeof target === "function") {
        return { fetch: target, spaceId: "default", isAvailable: () => true };
      }
      if (typeof target === "object" && typeof target.fetch === "function") {
        const desc = (
          /** @type {CloudUploadDescriptor} */
          target
        );
        const fetchFn = desc.fetch.bind(desc);
        return {
          fetch: fetchFn,
          spaceId: desc.spaceId || "default",
          isAvailable: () => {
            if (typeof desc.isAvailable === "function") return Boolean(desc.isAvailable());
            if (desc.connected === false || desc.authenticated === false) return false;
            return true;
          }
        };
      }
      throw new TypeError(`upload-mux: ${label} must provide a fetch function`);
    }
    function parseUploadInput(input) {
      if (input instanceof URL) {
        const cloned = new URL(input.href);
        return {
          url: cloned,
          formatWith: (updated) => new URL(updated.href)
        };
      }
      if (typeof input !== "string" || input.length === 0) {
        throw new TypeError("upload-mux: upload input must be a non-empty string or URL");
      }
      const isAbsolute = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(input);
      if (isAbsolute) {
        const parsed2 = new URL(input);
        return {
          url: parsed2,
          formatWith: (updated) => updated.href
        };
      }
      const hasLeadingSlash = input.startsWith("/");
      const parsed = new URL(hasLeadingSlash ? input : `/${input}`, RELATIVE_DUMMY_ORIGIN);
      return {
        url: parsed,
        formatWith: (updated) => {
          const path = hasLeadingSlash ? updated.pathname : updated.pathname.slice(1);
          return `${path}${updated.search}`;
        }
      };
    }
    function createDualFileUpload(options) {
      if (!options || !options.local) {
        throw new TypeError("upload-mux: options.local is required");
      }
      const normalizedLocal = normalizeUploadTarget(options.local, "options.local");
      if (!normalizedLocal) {
        throw new TypeError("upload-mux: options.local is required");
      }
      const localTarget = normalizedLocal;
      const router = options.router || createIdRouter();
      const cloudTargets = /* @__PURE__ */ new Map();
      const setCloud = (cloud, clouds) => {
        cloudTargets.clear();
        const single = normalizeUploadTarget(cloud, "options.cloud");
        if (single) cloudTargets.set(single.spaceId, single);
        const list = clouds instanceof Map ? [...clouds.values()] : Array.isArray(clouds) ? clouds : [];
        for (const item of list) {
          const norm = normalizeUploadTarget(item, "options.clouds[]");
          if (norm) cloudTargets.set(norm.spaceId, norm);
        }
      };
      setCloud(options.cloud, options.clouds);
      async function uploadFetch(input, init) {
        const { url, formatWith } = parseUploadInput(input);
        const sessionId = url.searchParams.get("sessionId");
        if (!sessionId) {
          throw new TypeError("upload-mux: missing sessionId query parameter in upload request");
        }
        const resolved = router.resolveSessionId(sessionId);
        if (resolved.backend === "local") {
          return localTarget.fetch(input, init);
        }
        const spaceId = resolved.spaceId;
        const cloudTarget = spaceId ? cloudTargets.get(spaceId) : void 0;
        if (!cloudTarget || !cloudTarget.isAvailable()) {
          throw new Error(`upload-mux: cloud upload backend for space "${spaceId}" is unavailable`);
        }
        url.searchParams.set("sessionId", resolved.rawId);
        return cloudTarget.fetch(formatWith(url), init);
      }
      return {
        fetch: uploadFetch,
        setCloud,
        router
      };
    }
    module2.exports = {
      createDualFileUpload
    };
  }
});

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/index.js
var require_cloud_multiplexer = __commonJS({
  "../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/src/shared/cloud-multiplexer/index.js"(exports, module2) {
    "use strict";
    var {
      HOST_GLOBAL_NAMESPACES,
      createIdRouter,
      decodeCloudEventId,
      decodeCloudId: decodeCloudId3,
      encodeCloudEventId,
      encodeCloudId,
      extractTargetFromCall,
      isHostGlobalEndpoint
    } = require_id_routing();
    var {
      rewritePayloadToRaw,
      rewriteValueToVirtual
    } = require_wire_rewriter();
    var { createEventsMultiplexer } = require_events_mux();
    var { createDualBackendTransport } = require_transport_mux();
    var { createDualFileUpload } = require_upload_mux();
    var { AsyncQueue } = require_stream_utils();
    function createWisleCloudMultiplexer2(options) {
      const router = options.router || createIdRouter();
      const transport = createDualBackendTransport({
        ...options,
        router
      });
      const localUpload = options.localUpload || (options.local.fetch ? { fetch: options.local.fetch } : null);
      const resolvedCloudUpload = options.cloudUpload || (options.cloud && options.cloud.fetch ? {
        fetch: options.cloud.fetch,
        spaceId: options.cloud.spaceId,
        isAvailable: options.cloud.isAvailable,
        connected: options.cloud.connected,
        authenticated: options.cloud.authenticated
      } : null);
      const cloudUploadsFromArray = options.cloudUploads || extractCloudUploads(options.clouds);
      const fileUpload = localUpload ? createDualFileUpload({
        local: localUpload,
        cloud: resolvedCloudUpload,
        clouds: cloudUploadsFromArray,
        router
      }) : null;
      return {
        transport,
        fileUpload,
        router,
        $mux: transport.$mux,
        setCloud(cloud, clouds) {
          transport.$mux.setCloud(cloud, clouds);
          if (fileUpload) {
            const nextCloudUpload = cloud && cloud.fetch ? {
              fetch: cloud.fetch,
              spaceId: cloud.spaceId,
              isAvailable: cloud.isAvailable,
              connected: cloud.connected,
              authenticated: cloud.authenticated
            } : null;
            fileUpload.setCloud(nextCloudUpload, extractCloudUploads(clouds));
          }
        },
        dispose() {
          transport.$mux.dispose();
        }
      };
    }
    function extractCloudUploads(clouds) {
      if (!clouds) return void 0;
      const list = clouds instanceof Map ? [...clouds.values()] : clouds;
      const out = [];
      for (const item of list) {
        if (item && typeof item.fetch === "function") {
          out.push({
            fetch: item.fetch,
            spaceId: item.spaceId,
            isAvailable: item.isAvailable,
            connected: item.connected,
            authenticated: item.authenticated
          });
        }
      }
      return out;
    }
    module2.exports = {
      AsyncQueue,
      HOST_GLOBAL_NAMESPACES,
      createDualBackendTransport,
      createDualFileUpload,
      createEventsMultiplexer,
      createIdRouter,
      createWisleCloudMultiplexer: createWisleCloudMultiplexer2,
      decodeCloudEventId,
      decodeCloudId: decodeCloudId3,
      encodeCloudEventId,
      encodeCloudId,
      extractTargetFromCall,
      isHostGlobalEndpoint,
      rewritePayloadToRaw,
      rewriteValueToVirtual
    };
  }
});

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/index.js
var index_exports = {};
__export(index_exports, {
  NS: () => NS,
  apply: () => apply,
  bootstrapCloudMultiplexer: () => bootstrapCloudMultiplexer,
  createCloudAccountSection: () => createCloudAccountSection,
  createCloudLauncher: () => createCloudLauncher,
  createCloudModelRoutingFooter: () => createCloudModelRoutingFooter,
  createCloudNotices: () => createCloudNotices,
  createCloudStore: () => createCloudStore,
  createDeepSeekAccountStore: () => createDeepSeekAccountStore,
  createHeroTargetSelector: () => createHeroTargetSelector,
  createModelSyncExtras: () => createModelSyncExtras,
  createSessionHandoffActions: () => createSessionHandoffActions,
  createSessionRowBadge: () => createSessionRowBadge,
  en: () => en,
  inject: () => inject,
  name: () => name,
  zh: () => zh
});
module.exports = __toCommonJS(index_exports);
var React8 = __toESM(require("react"), 1);

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/locales.js
var NS = "dsh-cloud";
var zh = Object.freeze({
  "launcher.menu": "\u8D26\u53F7\u4E0E\u8BBE\u7F6E\u83DC\u5355",
  "launcher.settings": "\u8BBE\u7F6E",
  "launcher.account": "\u9CB8\u5C7F\u8D26\u53F7",
  "launcher.accountSignIn": "\u767B\u5F55\u8D26\u53F7\u2026",
  "launcher.accountManage": "\u8D26\u53F7\u7BA1\u7406",
  "launcher.signIn": "\u767B\u5F55\u9CB8\u5C7F\u8D26\u53F7",
  "launcher.signOut": "\u9000\u51FA\u9CB8\u5C7F\u8D26\u53F7",
  "launcher.signOutWisle": "\u9000\u51FA\u9CB8\u5C7F\u8D26\u53F7",
  "launcher.signOutDeepSeek": "\u9000\u51FA DeepSeek \u8D26\u53F7",
  "launcher.signedOut": "\u672A\u767B\u5F55",
  "launcher.officialCloud": "\u5B98\u65B9\u4E91",
  "launcher.selfHosted": "\u81EA\u5EFA\u670D\u52A1\u5668",
  "launcher.noticeForeign": "\u5F53\u524D\u8BBE\u5907\u5C5E\u4E8E\u5176\u4ED6\u8D26\u53F7\u7ED1\u5B9A\uFF0C\u70B9\u51FB\u8FDB\u5165\u8D26\u53F7\u8BBE\u7F6E\u786E\u8BA4\u66FF\u6362\u6216\u53D6\u6D88\u3002",
  "launcher.noticeTombstone": "\u672C\u673A\u7ED1\u5B9A\u5DF2\u540A\u9500\uFF0C\u8BF7\u91CD\u65B0\u767B\u5F55\u9CB8\u5C7F\u8D26\u53F7\u6062\u590D\u8FDE\u63A5\u3002",
  "launcher.noticeBroken": "\u672C\u673A\u8FDE\u63A5\u51ED\u636E\u5F02\u5E38\uFF0C\u70B9\u51FB\u8FDB\u5165\u8D26\u53F7\u8BBE\u7F6E\u68C0\u67E5\u3002",
  "launcher.noticeOrphaned": "\u672A\u627E\u5230\u5BF9\u5E94\u7684\u5DE5\u4F5C\u7A7A\u95F4\uFF0C\u8BF7\u5237\u65B0\u6216\u5207\u6362\u3002",
  "account.nav": "\u8D26\u53F7",
  "account.title": "\u8D26\u53F7",
  "account.summary": "\u7BA1\u7406\u9CB8\u5C7F\u4E91\u7AEF\u534F\u540C\u8D26\u53F7\u4E0E DeepSeek \u5B98\u65B9\u8D26\u53F7\u3002",
  "account.wisleTitle": "\u9CB8\u5C7F\u8D26\u53F7",
  "account.wisleSummarySignedOut": "\u767B\u5F55\u540E\u53EF\u4F7F\u7528\u4E91\u7AEF\u6C99\u7BB1\u3001\u8DE8\u7AEF\u63A5\u529B\u3001\u51ED\u636E\u4E91\u540C\u6B65\u4E0E\u624B\u673A\u8FDC\u7A0B\u534F\u4F5C\u3002",
  "account.wisleSummaryCustom": "\u5F53\u524D\u79C1\u6709\u670D\u52A1\u5668\uFF1A{host} \xB7 \u767B\u5F55\u540E\u53EF\u4F7F\u7528\u4E91\u7AEF\u534F\u540C\u4E0E\u8BBE\u5907\u96A7\u9053\u3002",
  "account.wisleSignIn": "\u767B\u5F55\u9CB8\u5C7F",
  "account.wisleWaiting": "\u6B63\u5728\u7B49\u5F85\u6D4F\u89C8\u5668\u5B8C\u6210\u6388\u6743\u2026",
  "account.wisleOpenAuth": "\u6253\u5F00\u6388\u6743\u9875",
  "account.wisleAccountCenter": "\u8D26\u53F7\u4E2D\u5FC3 \u2197",
  "account.wislePasswordSignIn": "\u8D26\u53F7\u5BC6\u7801\u767B\u5F55",
  "account.serverSwitchLink": "\u4F7F\u7528\u79C1\u6709\u670D\u52A1\u5668",
  "account.serverCurrentCustom": "\u5F53\u524D\u79C1\u6709\u670D\u52A1\u5668\uFF1A{host} \xB7 \u5207\u6362",
  "account.serverModalTitle": "\u8FDE\u63A5\u79C1\u6709\u670D\u52A1\u5668",
  "account.serverModalDesc": "\u9ED8\u8BA4\u76F4\u8FDE whaleisle.net \u5B98\u65B9\u4E91\u3002\u82E5\u56E2\u961F\u90E8\u7F72\u4E86\u79C1\u6709 Wisle-Cloud\uFF0C\u53EF\u5728\u6B64\u5207\u6362\u3002",
  "account.serverUseOfficial": "\u5207\u56DE\u5B98\u65B9\u4E91",
  "account.serverFallbackTitle": "\u81EA\u5EFA\u670D\u52A1\u5668\u5907\u7528\u767B\u5F55",
  "account.wisleBadgeOnline": "\u5DF2\u767B\u5F55",
  "account.wisleBadgeOffline": "\u672A\u767B\u5F55",
  "account.desktopRequired": "\u5F53\u524D\u8FD0\u884C\u5728\u7EAF\u672C\u5730\u6D4F\u89C8\u5668\u6A21\u5F0F\u4E0B\uFF0C\u8D26\u53F7\u51ED\u636E\u7531\u684C\u9762\u7AEF\u5B89\u5168\u6258\u7BA1\u3002",
  "account.serverMode": "\u8FDE\u63A5\u65B9\u5F0F",
  "account.serverOrigin": "\u670D\u52A1\u5668\u5730\u5740",
  "account.serverOriginPlaceholder": "\u4F8B\u5982 https://your-server.com \u6216 http://IP:8790",
  "account.saveServer": "\u8FDE\u63A5\u6D4B\u8BD5",
  "account.connectServer": "\u8FDE\u63A5",
  "account.serverReachable": "\u670D\u52A1\u5668\u5DF2\u8FDE\u901A\uFF1A{name}",
  "account.authTabLabel": "\u8BA4\u8BC1\u65B9\u5F0F",
  "account.oauthSignIn": "\u6D4F\u89C8\u5668\u6388\u6743\u767B\u5F55",
  "account.oauthWaiting": "\u6B63\u5728\u7B49\u5F85\u6D4F\u89C8\u5668\u5B8C\u6210\u6388\u6743\u2026",
  "account.oauthCancel": "\u53D6\u6D88",
  "account.externalTitle": "\u7B2C\u4E09\u65B9\u767B\u5F55",
  "account.externalSignIn": "\u4F7F\u7528 {provider} \u767B\u5F55",
  "account.passwordTabSignIn": "\u767B\u5F55",
  "account.passwordTabRegister": "\u6CE8\u518C\u8D26\u53F7",
  "account.email": "\u90AE\u7BB1",
  "account.emailPlaceholder": "name@example.com",
  "account.password": "\u5BC6\u7801",
  "account.passwordPlaceholder": "\u8F93\u5165\u5BC6\u7801",
  "account.displayName": "\u6635\u79F0\uFF08\u53EF\u9009\uFF09",
  "account.displayNamePlaceholder": "\u5728\u5DE5\u4F5C\u533A\u4E0E\u8BBE\u5907\u4E2D\u663E\u793A\u7684\u540D\u79F0",
  "account.submitSignIn": "\u767B\u5F55\u9CB8\u5C7F\u8D26\u53F7",
  "account.submitRegister": "\u521B\u5EFA\u8D26\u53F7\u5E76\u767B\u5F55",
  "account.signOut": "\u9000\u51FA\u767B\u5F55",
  "account.identityTitle": "\u9CB8\u5C7F\u8D26\u53F7",
  "account.tunnelConnected": "\u8BBE\u5907\u96A7\u9053\u5728\u7EBF",
  "account.tunnelDisconnected": "\u8BBE\u5907\u96A7\u9053\u672A\u8FDE\u63A5",
  "account.activeTasks": "\u8FDB\u884C\u4E2D\u7684\u534F\u4F5C\u4EFB\u52A1\uFF1A{count}",
  "account.advancedTitle": "\u9AD8\u7EA7\u4E0E\u5B89\u5168\u8BBE\u7F6E",
  "account.billingTitle": "\u7528\u91CF\u4E0E\u914D\u989D",
  "account.billingRefresh": "\u5237\u65B0",
  "account.billingBalance": "\u8D26\u6237\u4F59\u989D",
  "account.billingUsage": "\u672C\u5468\u671F\u5DF2\u7528 / \u914D\u989D\u4E0A\u9650",
  "account.billingQuotaUnlimited": "\u4E0D\u9650\u989D",
  "account.billingLedgerTitle": "\u6700\u8FD1\u8D26\u5355\u8BB0\u5F55",
  "account.billingLedgerEmpty": "\u6682\u65E0\u8D26\u5355\u8BB0\u5F55",
  "account.billingUnavailable": "\u5F53\u524D\u670D\u52A1\u5668\u672A\u5F00\u542F\u8BA1\u8D39",
  "account.walletStatusActive": "\u94B1\u5305\u6B63\u5E38",
  "account.walletStatusFrozen": "\u94B1\u5305\u5DF2\u51BB\u7ED3",
  "account.walletStatusExhausted": "\u4F59\u989D\u5DF2\u8017\u5C3D",
  "account.walletStatusSuspended": "\u94B1\u5305\u5DF2\u505C\u7528",
  "account.subPlanLabel": "\u5F53\u524D\u65B9\u6848",
  "account.subStatusActive": "\u751F\u6548\u4E2D",
  "account.subStatusExpired": "\u5DF2\u8FC7\u671F",
  "account.subExpiresAt": "\u5230\u671F\u65F6\u95F4\uFF1A{date}",
  "account.subComputeMinutes": "\u7B97\u529B\u5206\u949F\u6570\uFF08\u5269\u4F59 / \u603B\u989D\uFF09",
  "account.subComputeValue": "{remaining} / {included} \u5206\u949F",
  "account.subHoursEquivalent": "\u6298\u5408\uFF1A1C/2G \u7EA6 {h1} \u5C0F\u65F6 \xB7 2C/4G \u7EA6 {h2} \u5C0F\u65F6",
  "account.subConcurrency": "\u5E76\u53D1\u4E91\u7AEF\u6C99\u7BB1",
  "account.subFreeNotice": "Free \u65B9\u6848\u542B 0 \u5206\u949F\u4E91\u7AEF\u6C99\u7BB1\u7B97\u529B\uFF08\u9632\u6EE5\u7528\u9650\u5236\uFF09\uFF1B\u7EAF\u672C\u5730\u4F7F\u7528\u4E0E\u81EA\u5EFA\u670D\u52A1\u5668\u59CB\u7EC8\u514D\u8D39\u3002",
  "account.subRedeemLabel": "\u8BA2\u9605\u5151\u6362\u7801",
  "account.subRedeemPlaceholder": "\u8F93\u5165 Pro / Max \u5151\u6362\u7801\uFF08\u5982 WISLE-PRO-XXXX\uFF09",
  "account.subRedeemButton": "\u6FC0\u6D3B\u5151\u6362\u7801",
  "account.subRedeemSuccess": "\u5151\u6362\u7801\u5DF2\u6FC0\u6D3B\uFF0C\u8BA2\u9605\u65B9\u6848\u5DF2\u5237\u65B0\u3002",
  "account.subRedeemSuccessPlan": "\u5151\u6362\u6210\u529F\uFF1A\u5DF2\u542F\u7528 {plan} \u65B9\u6848\u3002",
  "account.subRedeemError": "\u5151\u6362\u7801\u6FC0\u6D3B\u5931\u8D25",
  "account.subRedeemPersonalHint": "\u5F53\u524D\u7A7A\u95F4\u4E3A\u56E2\u961F/\u4ED6\u4EBA\u6240\u6709\uFF0C\u5151\u6362\u7801\u5C06\u6FC0\u6D3B\u81F3\u4F60\u7684\u4E2A\u4EBA\u8D26\u53F7\u3002",
  "account.subMachineTitle": "\u4E91\u7AEF\u6C99\u7BB1\u89C4\u683C\uFF08{space}\uFF09",
  "account.subMachineDefaultSpace": "\u5F53\u524D\u5DE5\u4F5C\u7A7A\u95F4",
  "account.subMachineS1c2g": "1C/2G \xB7 1x",
  "account.subMachineM2c4g": "2C/4G \xB7 2x",
  "account.subMachineDisabledFree": "Free \u65B9\u6848\u5728\u5F00\u542F\u8BA1\u8D39\u6821\u9A8C\u540E\u4E0D\u53EF\u542F\u52A8\u4E91\u7AEF\u6C99\u7BB1\uFF1B\u5151\u6362 Pro / Max \u540E\u53EF\u5207\u6362\u89C4\u683C\uFF08\u7EAF\u672C\u5730\u4E0E\u81EA\u5EFA\u670D\u514D\u8D39\uFF09\u3002",
  "account.subMachineDisabledRole": "\u4EC5\u5DE5\u4F5C\u7A7A\u95F4 Owner \u6216 Admin \u53EF\u4FEE\u6539\u6C99\u7BB1\u5BB9\u5668\u89C4\u683C\u3002",
  "account.subMachineDisabledNoSpace": "\u8BF7\u5148\u9009\u62E9\u53EF\u7528\u7684\u5DE5\u4F5C\u7A7A\u95F4\u3002",
  "account.subMachineSaved": "\u5DF2\u5207\u6362\u4E3A {size}",
  "account.subMachineError": "\u6C99\u7BB1\u89C4\u683C\u66F4\u65B0\u5931\u8D25",
  "account.spacesTitle": "\u5DE5\u4F5C\u7A7A\u95F4",
  "account.spacesEmpty": "\u6682\u65E0\u53EF\u7528\u5DE5\u4F5C\u7A7A\u95F4",
  "account.devicesTitle": "\u5DF2\u8FDE\u63A5\u8BBE\u5907",
  "account.devicesRefresh": "\u5237\u65B0",
  "account.devicesEmpty": "\u6682\u65E0\u5DF2\u8FDE\u63A5\u8BBE\u5907",
  "account.revokeDevice": "\u79FB\u9664",
  "account.foreignTitle": "\u5F53\u524D\u8BBE\u5907\u5DF2\u7ED1\u5B9A\u5176\u4ED6\u8D26\u53F7",
  "account.foreignDesc": "\u6B64\u8BBE\u5907\u6B64\u524D\u7ED1\u5B9A\u8FC7\u5176\u4ED6\u9CB8\u5C7F\u8D26\u53F7\u3002\u4F60\u53EF\u4EE5\u5C06\u5176\u5207\u6362\u7ED1\u5B9A\u5230\u5F53\u524D\u8D26\u53F7\uFF0C\u6216\u53D6\u6D88\u5E76\u4FDD\u6301\u539F\u72B6\u3002",
  "account.foreignReplace": "\u5207\u6362\u5230\u5F53\u524D\u8D26\u53F7",
  "account.foreignCancel": "\u53D6\u6D88",
  "account.deviceState.unpaired": "\u672A\u8FDE\u63A5",
  "account.deviceState.active": "\u5DF2\u5728\u7EBF",
  "account.deviceState.signed-out": "\u5DF2\u9000\u51FA",
  "account.deviceState.foreign": "\u5F52\u5C5E\u5176\u4ED6\u8D26\u53F7",
  "account.deviceState.tombstone": "\u5DF2\u79FB\u9664",
  "account.deviceState.orphaned": "\u7A7A\u95F4\u5F02\u5E38",
  "account.deviceState.broken": "\u9700\u8981\u91CD\u8FDE",
  "account.deviceState.stopped": "\u5DF2\u6682\u505C",
  "account.trustTitle": "\u672C\u673A\u6267\u884C\u5B89\u5168\u6821\u9A8C",
  "account.trustDesc": "\u63A7\u5236\u4E91\u7AEF\u4EFB\u52A1\u5728\u672C\u673A\u6267\u884C\u547D\u4EE4\u6216\u8BFB\u5199\u5DE5\u4F5C\u533A\u65F6\u7684\u5B89\u5168\u6821\u9A8C\u5F3A\u5EA6\u3002",
  "account.trust.enforce": "\u4E25\u683C\u4FDD\u62A4",
  "account.trust.observe": "\u4EC5\u8BB0\u5F55",
  "account.trust.off": "\u5173\u95ED\u6821\u9A8C",
  "account.sealIntact": "\u5B89\u5168\u6821\u9A8C\u6B63\u5E38",
  "account.sealTampered": "\u68C0\u6D4B\u5230\u672C\u5730\u7B56\u7565\u5F02\u5E38\uFF0C\u5DF2\u9501\u5B9A\u4E25\u683C\u4FDD\u62A4",
  "account.lockedEnforce": "\u5F53\u524D\u5B89\u5168\u6821\u9A8C\u5DF2\u9501\u5B9A\u4E3A\u4E25\u683C\u4FDD\u62A4\uFF0C\u6682\u4E0D\u5141\u8BB8\u964D\u7EA7\u6216\u65B0\u5EFA\u514D\u786E\u8BA4\u6388\u6743\u3002",
  "account.grantsTitle": "\u514D\u786E\u8BA4\u76EE\u5F55\u6388\u6743",
  "account.grantsEmpty": "\u6682\u65E0\u514D\u786E\u8BA4\u6388\u6743\u89C4\u5219",
  "account.grantScope": "\u6743\u9650\u7EA7\u522B",
  "account.grantScopeReadOnly": "\u4EC5\u8BFB\u53D6\u5DE5\u4F5C\u533A",
  "account.grantScopeRun": "\u5141\u8BB8\u5199\u5165\u4E0E\u672C\u5730\u8FD0\u884C",
  "account.grantPathPlaceholder": "\u5DE5\u4F5C\u533A\u7EDD\u5BF9\u8DEF\u5F84\uFF08\u4F8B\u5982 D:\\repo\uFF09",
  "account.grantRepoPlaceholder": "\u903B\u8F91\u4ED3\u5E93\u6807\u8BC6\uFF08\u53EF\u9009\uFF09",
  "account.grantLabelPlaceholder": "\u5907\u6CE8\uFF08\u53EF\u9009\uFF09",
  "account.grantTtlPlaceholder": "\u5929\u6570 (1-30)",
  "account.grantAdd": "\u6DFB\u52A0\u6388\u6743",
  "account.grantRevoke": "\u64A4\u9500",
  "account.linkedTitle": "\u8054\u90A6\u81EA\u5EFA\u8282\u70B9\u76EE\u5F55",
  "account.linkedSwitchOfficial": "\u5207\u56DE\u5B98\u65B9\u4E91",
  "account.linkedCachedHint": "\u5F53\u524D\u8FDE\u63A5\u81EA\u5EFA\u8282\u70B9\uFF1B\u4EE5\u4E0B\u76EE\u5F55\u6765\u81EA\u672C\u5730\u975E\u654F\u611F\u7F13\u5B58\uFF0C\u7BA1\u7406\u6216\u65B0\u589E\u8282\u70B9\u8BF7\u5148\u5207\u56DE\u5B98\u65B9\u4E91\u3002",
  "account.linkedEmpty": "\u6682\u65E0\u5173\u8054\u7684\u81EA\u5EFA Wisle-Cloud \u8282\u70B9",
  "account.linkedPolicyAny": "\u5141\u8BB8\u4EFB\u610F Wisle \u8D26\u53F7",
  "account.linkedPolicyOwner": "\u4EC5\u672C\u4EBA\u767B\u5F55",
  "account.linkedCurrentBadge": "\u5F53\u524D\u8282\u70B9",
  "account.linkedConnect": "\u8FDE\u63A5\u8282\u70B9",
  "account.linkedConnected": "\u5F53\u524D\u8FDE\u63A5",
  "account.linkedTogglePolicy": "\u5207\u6362\u7B56\u7565",
  "account.linkedRotate": "\u8F6E\u6362\u5BC6\u94A5",
  "account.linkedDelete": "\u5220\u9664",
  "account.linkedAddTitle": "\u767B\u8BB0\u65B0\u7684\u81EA\u5EFA\u8282\u70B9",
  "account.linkedNamePlaceholder": "\u8282\u70B9\u540D\u79F0\uFF08\u4F8B\u5982 \u6211\u7684\u65B0\u52A0\u5761 VPS\uFF09",
  "account.linkedOriginPlaceholder": "\u8282\u70B9\u5730\u5740\uFF08\u4F8B\u5982 https://node.example.com\uFF09",
  "account.linkedAllowAnyLabel": "\u5141\u8BB8\u4EFB\u610F Wisle \u5B98\u65B9\u8D26\u53F7\u4F7F\u7528\u6B64\u81EA\u5EFA\u8282\u70B9",
  "account.linkedAddButton": "\u767B\u8BB0\u8282\u70B9",
  "account.linkedCreateSuccess": "\u81EA\u5EFA\u8282\u70B9\u5DF2\u767B\u8BB0\uFF0C\u8BF7\u53CA\u65F6\u590D\u5236\u4E0B\u65B9\u7684\u4E00\u6B21\u6027 OIDC \u914D\u7F6E\u7247\u6BB5\u3002",
  "account.linkedActionFailed": "\u8282\u70B9\u64CD\u4F5C\u5931\u8D25",
  "account.linkedSecretTitle": "\u4E00\u6B21\u6027\u8282\u70B9 OIDC \u914D\u7F6E\uFF08{name}\uFF09",
  "account.linkedSecretHint": "\u8BE5\u5BC6\u94A5\u4EC5\u663E\u793A\u4E00\u6B21\u3001\u4E0D\u4F1A\u843D\u76D8\u7F13\u5B58\uFF1B\u8BF7\u7ACB\u5373\u590D\u5236\u5230\u81EA\u5EFA\u8282\u70B9 `.env` \u540E\u5173\u95ED\u3002",
  "account.linkedCopySnippet": "\u590D\u5236\u914D\u7F6E",
  "account.linkedCopied": "\u5DF2\u590D\u5236",
  "account.linkedDismissSecret": "\u5173\u95ED\u5E76\u6E05\u9664\u663E\u793A",
  "deepseek.title": "DeepSeek \u8D26\u53F7",
  "deepseek.signedIn": "\u5DF2\u767B\u5F55",
  "deepseek.signedOut": "\u672A\u767B\u5F55",
  "deepseek.summarySignedOut": "\u767B\u5F55\u540E\u53EF\u4F7F\u7528 DeepSeek \u5B98\u65B9\u6A21\u578B\u3001\u8054\u7F51\u641C\u7D22\u4E0E\u989D\u5EA6\u7BA1\u7406\u3002",
  "deepseek.signIn": "\u767B\u5F55 DeepSeek",
  "deepseek.signOut": "\u9000\u51FA\u767B\u5F55",
  "deepseek.waiting": "\u6B63\u5728\u7B49\u5F85\u6D4F\u89C8\u5668\u5B8C\u6210\u6388\u6743\u2026",
  "deepseek.openAuth": "\u6253\u5F00\u6388\u6743\u9875",
  "deepseek.cancel": "\u53D6\u6D88",
  "deepseek.balance": "\u5145\u503C\u4F59\u989D",
  "deepseek.bonusBalance": "\u8D60\u91D1\u4F59\u989D",
  "deepseek.usage": "\u67E5\u8BE2\u7528\u91CF",
  "deepseek.topUp": "\u53BB\u5145\u503C",
  "deepseek.loading": "\u6B63\u5728\u83B7\u53D6\u8D26\u6237\u4FE1\u606F\u2026",
  "deepseek.unavailable": "\u524D\u5F80\u5F00\u653E\u5E73\u53F0\u67E5\u770B",
  "modelSync.title": "Wisle \u4E91\u8FDE\u63A5\u540C\u6B65\u4E0E\u8DEF\u7531",
  "modelSync.shortTitle": "\u4E91\u7AEF\u540C\u6B65",
  "modelSync.syncedStatus": "\u5DF2\u540C\u6B65",
  "modelSync.syncingStatus": "\u540C\u6B65\u4E2D\u2026",
  "modelSync.routingGroupTitle": "Wisle \u4E91\u6A21\u578B\u8DEF\u7531",
  "modelSync.routingDesc": "\u5F53\u4E2A\u4EBA\u8FDE\u63A5\u3001Space \u5171\u4EAB\u4E0E\u670D\u52A1\u7AEF\u9ED8\u8BA4\u5747\u53EF\u7528\u65F6\uFF0C\u6309\u6B64\u987A\u5E8F\u56DE\u9000\u6A21\u578B\u8BF7\u6C42\u3002",
  "modelSync.toggleLabel": "\u540C\u6B65\u5230\u4E91\u7AEF",
  "modelSync.toggleDesc": "\u9ED8\u8BA4\u5173\u95ED\uFF1B\u5173\u95ED\u540E\u4EC5\u6E05\u9664\u4E91\u7AEF\u5BC6\u6587\u526F\u672C\uFF0C\u4E0D\u4F1A\u540A\u9500\u6216\u5220\u9664\u672C\u673A\u53CA\u4E0A\u6E38\u6A21\u578B\u4EE4\u724C\u3002",
  "modelSync.offNotice": "\u4EC5\u6E05\u9664\u4E91\u7AEF\u5BC6\u6587\uFF0C\u4E0D\u540A\u9500\u672C\u673A/\u4E0A\u6E38\u4EE4\u724C\u3002",
  "modelSync.onNotice": "\u5DF2\u52A0\u5BC6\u4E0A\u4F20\u81F3 Wisle \u4E91\u5E76\u542F\u7528\u540C\u6B65\u3002",
  "modelSync.secretPlaceholder": "\u8F93\u5165\u8981\u52A0\u5BC6\u540C\u6B65\u7684 API Key\uFF08\u4E0D\u4F1A\u626B\u63CF\u672C\u5730\u73AF\u5883\u53D8\u91CF\uFF09",
  "modelSync.secretLabel": "API Key",
  "modelSync.baseUrlPlaceholder": "\u53EF\u9009\u81EA\u5B9A\u4E49\u7AEF\u70B9 Base URL\uFF08https://...\uFF09",
  "modelSync.baseUrlLabel": "\u7AEF\u70B9 Base URL",
  "modelSync.confirmUpload": "\u52A0\u5BC6\u5E76\u540C\u6B65\u5230\u4E91\u7AEF",
  "modelSync.cancelUpload": "\u53D6\u6D88",
  "modelSync.scopeLabel": "\u540C\u6B65\u4F5C\u7528\u57DF",
  "modelSync.scopePersonal": "\u4E2A\u4EBA\u8FDE\u63A5",
  "modelSync.scopeSpace": "Space \u5171\u4EAB",
  "modelSync.noActiveSpace": "\u8BF7\u5148\u9009\u62E9\u53EF\u7528\u7684\u5DE5\u4F5C\u7A7A\u95F4\u540E\u518D\u540C\u6B65\u81F3 Space \u5171\u4EAB\u3002",
  "modelSync.routingLabel": "\u8DEF\u7531\u7B56\u7565",
  "modelSync.policyPersonalFirst": "\u4E2A\u4EBA\u8FDE\u63A5 > Space \u5171\u4EAB > \u670D\u52A1\u7AEF\u9ED8\u8BA4",
  "modelSync.policySpaceFirst": "Space \u5171\u4EAB > \u4E2A\u4EBA\u8FDE\u63A5 > \u670D\u52A1\u7AEF\u9ED8\u8BA4",
  "modelSync.policyServerFirst": "\u670D\u52A1\u7AEF\u9ED8\u8BA4 > \u4E2A\u4EBA\u8FDE\u63A5 > Space \u5171\u4EAB",
  "modelSync.policyPersonalNoFallback": "\u4E2A\u4EBA\u8FDE\u63A5 > Space \u5171\u4EAB\uFF08\u7981\u6B62\u56DE\u9000\u670D\u52A1\u7AEF\u9ED8\u8BA4\uFF09",
  "badge.cloudSandbox": "\u4E91\u7AEF\u6C99\u7BB1",
  "badge.cloudLocal": "\u4E91\u7AEF\xB7\u672C\u673A\u8FD0\u884C",
  "badge.local": "\u672C\u5730",
  "target.label": "\u6267\u884C\u76EE\u6807",
  "target.local": "\u672C\u673A",
  "target.cloudSandbox": "\u4E91\u7AEF\u6C99\u7BB1",
  "target.cloudLocalWorktree": "\u4E91\u7AEF\xB7\u6302\u672C\u673A Worktree",
  "machine.heading": "\u673A\u5668",
  "machine.cloud": "\u4E91\u7AEF",
  "machine.signedOut": "\u672A\u767B\u5F55",
  "machine.thisPc": "\u6B64 PC",
  "machine.openFolder": "\u6253\u5F00\u6587\u4EF6\u5939\u2026",
  "machine.otherDevices": "\u5176\u4ED6\u8BBE\u5907",
  "machine.noOtherDevices": "\u6682\u65E0\u5176\u4ED6\u53EF\u7528\u8BBE\u5907",
  "machine.manageRemote": "\u7BA1\u7406\u8FDC\u7A0B\u5DE5\u4F5C\u533A\u2026",
  "machine.remoteOffline": "\u79BB\u7EBF",
  "machine.sshLabel": "SSH",
  "machine.sshSelectFailed": "\u5207\u6362\u8FDC\u7A0B\u5DE5\u4F5C\u533A\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5 SSH \u673A\u5668\u72B6\u6001",
  "machine.switchFailed": "\u5207\u6362\u6267\u884C\u76EE\u6807\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u4E91\u7AEF\u8FDE\u63A5\u540E\u91CD\u8BD5",
  "account.spaceActive": "\u5F53\u524D",
  "handoff.toLocal": "\u5728\u672C\u5730\u7F16\u8BD1\u8FD0\u884C / \u540C\u6B65\u5230\u672C\u5730 Worktree",
  "handoff.toCloud": "\u63A5\u529B\u5230\u4E91\u7AEF\u6C99\u7BB1",
  "handoff.modalLocalTitle": "\u540C\u6B65\u5E76\u63A5\u529B\u5230\u672C\u5730 Worktree",
  "handoff.modalCloudTitle": "\u63A5\u529B\u4F1A\u8BDD\u5230\u4E91\u7AEF\u6C99\u7BB1",
  "handoff.targetRepo": "\u672C\u5730\u4ED3\u5E93\u8DEF\u5F84",
  "handoff.targetRepoPlaceholder": "\u4F8B\u5982 D:\\repos\\my-app \u6216 /workspace/my-app",
  "handoff.snapshotId": "\u5FEB\u7167 ID",
  "handoff.snapshotPlaceholder": "\u81EA\u52A8\u4F7F\u7528\u6700\u65B0\u5FEB\u7167\u6216\u8F93\u5165 snapshotId",
  "handoff.buildCommand": "\u53EF\u9009\u672C\u5730\u6784\u5EFA\u547D\u4EE4",
  "handoff.buildCommandPlaceholder": "\u4F8B\u5982 npm test\uFF08\u53EF\u7559\u7A7A\uFF09",
  "handoff.confirm": "\u5F00\u59CB\u63A5\u529B",
  "handoff.cancel": "\u53D6\u6D88",
  "handoff.success": "\u63A5\u529B\u8BF7\u6C42\u5DF2\u53D1\u8D77",
  "bundle.export": "\u5BFC\u51FA\u8FC1\u79FB\u4E0A\u4E91",
  "bundle.import": "\u8FC1\u79FB\u5230\u672C\u5730\u4F1A\u8BDD",
  "bundle.panelToggle": "\u4F1A\u8BDD\u8FC1\u79FB\u9762\u677F",
  "bundle.modalTitle": "Portable Session Bundle \u53CC\u5411\u8FC1\u79FB",
  "bundle.modalExportDesc": "\u5C06\u5F53\u524D\u672C\u5730\u4F1A\u8BDD\u4E8B\u4EF6\u4E0E\u9644\u4EF6\u6253\u5305\u5BFC\u51FA\u81F3\u4E91\u7AEF Space\uFF0C\u4E0D\u62F7\u8D1D\u672C\u673A SQLite \u5E93\u3002",
  "bundle.modalImportDesc": "\u5C06\u4E91\u7AEF\u4F1A\u8BDD\u6216 Bundle \u6821\u9A8C SHA-256 \u540E\u843D\u76D8\u4E3A\u672C\u673A\u72EC\u7ACB\u4F1A\u8BDD\u3002",
  "bundle.cloudSessionId": "\u4E91\u7AEF\u4F1A\u8BDD ID",
  "bundle.cloudSessionPlaceholder": "\u4F8B\u5982 ses_01J...\uFF08\u9ED8\u8BA4\u5F53\u524D\u4E91\u7AEF\u4F1A\u8BDD\uFF09",
  "bundle.bundleId": "Bundle ID\uFF08\u53EF\u9009\uFF09",
  "bundle.bundleIdPlaceholder": "\u53EF\u9009\u6307\u5B9A bundleId",
  "bundle.targetWorkspace": "\u76EE\u6807\u672C\u673A\u5DE5\u4F5C\u533A\u8DEF\u5F84\uFF08\u53EF\u9009\uFF09",
  "bundle.targetWorkspacePlaceholder": "\u4F8B\u5982 D:\\repos\\my-app\uFF08\u7559\u7A7A\u5219\u6309\u903B\u8F91\u4ED3\u5E93\u6620\u5C04\uFF09",
  "bundle.confirmExport": "\u7ACB\u5373\u5BFC\u51FA\u4E0A\u4E91",
  "bundle.confirmImport": "\u7ACB\u5373\u8FC1\u79FB\u843D\u76D8",
  "bundle.exportSuccess": "\u5DF2\u5BFC\u51FA\u4E0A\u4E91\uFF1A{id}",
  "bundle.importSuccess": "\u5DF2\u8FC1\u79FB\u4E3A\u672C\u673A\u4F1A\u8BDD\uFF1A{id}",
  "bundle.failed": "\u8FC1\u79FB\u5931\u8D25\uFF1A{error}",
  "common.close": "\u5173\u95ED",
  "common.retry": "\u91CD\u8BD5"
});
var en = Object.freeze({
  "launcher.menu": "Account & Settings Menu",
  "launcher.settings": "Settings",
  "launcher.account": "Wisle Account",
  "launcher.accountSignIn": "Sign in\u2026",
  "launcher.accountManage": "Manage Accounts",
  "launcher.signIn": "Sign in to Wisle",
  "launcher.signOut": "Sign out of Wisle",
  "launcher.signOutWisle": "Sign out of Wisle",
  "launcher.signOutDeepSeek": "Sign out of DeepSeek",
  "launcher.signedOut": "Not signed in",
  "launcher.officialCloud": "Official Cloud",
  "launcher.selfHosted": "Self-Hosted Server",
  "launcher.noticeForeign": "Device belongs to another account. Open Account settings to switch or cancel.",
  "launcher.noticeTombstone": "Device binding was revoked. Sign in again to restore connectivity.",
  "launcher.noticeBroken": "Local cloud credential state needs attention in Account settings.",
  "launcher.noticeOrphaned": "Active Workspace was not found. Refresh or switch Workspace.",
  "account.nav": "Account",
  "account.title": "Account",
  "account.summary": "Manage your Wisle collaboration account and DeepSeek official account.",
  "account.wisleTitle": "Wisle Account",
  "account.wisleSummarySignedOut": "Sign in for cloud sandboxes, cross-device handoff, encrypted sync, and mobile collaboration.",
  "account.wisleSummaryCustom": "Private server: {host} \xB7 Sign in to connect workspaces and device tunnel.",
  "account.wisleSignIn": "Sign In to Wisle",
  "account.wisleWaiting": "Waiting for browser authorization\u2026",
  "account.wisleOpenAuth": "Open Sign-In Page",
  "account.wisleAccountCenter": "Account Center \u2197",
  "account.wislePasswordSignIn": "Password Sign-In",
  "account.serverSwitchLink": "Use private server",
  "account.serverCurrentCustom": "Private server: {host} \xB7 Switch",
  "account.serverModalTitle": "Server Connection",
  "account.serverModalDesc": "Connects to whaleisle.net official cloud by default, or configure a self-hosted Wisle-Cloud server.",
  "account.serverUseOfficial": "Switch to Official Cloud",
  "account.serverFallbackTitle": "Self-hosted fallback credentials",
  "account.wisleBadgeOnline": "Signed in",
  "account.wisleBadgeOffline": "Not signed in",
  "account.desktopRequired": "Running in local browser mode; desktop credentials are managed by the desktop app.",
  "account.serverMode": "Connection",
  "account.serverOrigin": "Server URL",
  "account.serverOriginPlaceholder": "e.g. https://your-server.com or http://IP:8790",
  "account.saveServer": "Test Connection",
  "account.connectServer": "Connect",
  "account.serverReachable": "Server reachable: {name}",
  "account.authTabLabel": "Sign-in method",
  "account.oauthSignIn": "Continue in Browser",
  "account.oauthWaiting": "Waiting for browser authorization\u2026",
  "account.oauthCancel": "Cancel",
  "account.externalTitle": "Single Sign-On",
  "account.externalSignIn": "Continue with {provider}",
  "account.passwordTabSignIn": "Sign In",
  "account.passwordTabRegister": "Create Account",
  "account.email": "Email",
  "account.emailPlaceholder": "name@example.com",
  "account.password": "Password",
  "account.passwordPlaceholder": "Enter password",
  "account.displayName": "Display name (optional)",
  "account.displayNamePlaceholder": "Shown across devices and workspaces",
  "account.submitSignIn": "Sign In to Wisle",
  "account.submitRegister": "Create Account & Sign In",
  "account.signOut": "Sign Out",
  "account.identityTitle": "Wisle Account",
  "account.tunnelConnected": "Device tunnel online",
  "account.tunnelDisconnected": "Device tunnel offline",
  "account.activeTasks": "Active tasks: {count}",
  "account.advancedTitle": "Advanced & Security",
  "account.billingTitle": "Usage & Quota",
  "account.billingRefresh": "Refresh",
  "account.billingBalance": "Balance",
  "account.billingUsage": "Period usage / quota limit",
  "account.billingQuotaUnlimited": "Unlimited",
  "account.billingLedgerTitle": "Recent activity",
  "account.billingLedgerEmpty": "No billing entries yet",
  "account.billingUnavailable": "Billing is not enabled on this server",
  "account.walletStatusActive": "Wallet Active",
  "account.walletStatusFrozen": "Wallet Frozen",
  "account.walletStatusExhausted": "Wallet Exhausted",
  "account.walletStatusSuspended": "Wallet Suspended",
  "account.subPlanLabel": "Current Plan",
  "account.subStatusActive": "Active",
  "account.subStatusExpired": "Expired",
  "account.subExpiresAt": "Expires: {date}",
  "account.subComputeMinutes": "Compute Minutes (Remaining / Included)",
  "account.subComputeValue": "{remaining} / {included} min",
  "account.subHoursEquivalent": "Equivalent: ~{h1}h @ 1C/2G \xB7 ~{h2}h @ 2C/4G",
  "account.subConcurrency": "Concurrent Sandboxes",
  "account.subFreeNotice": "Free plan includes 0 cloud sandbox minutes; local desktop and self-hosted servers remain 100% free.",
  "account.subRedeemLabel": "Redemption Code",
  "account.subRedeemPlaceholder": "Enter Pro / Max code (e.g. WISLE-PRO-XXXX)",
  "account.subRedeemButton": "Redeem",
  "account.subRedeemSuccess": "Code redeemed and subscription updated.",
  "account.subRedeemSuccessPlan": "Code redeemed: {plan} plan is now active.",
  "account.subRedeemError": "Failed to redeem code",
  "account.subRedeemPersonalHint": "This shared workspace is owned by someone else; redeeming applies to your personal account.",
  "account.subMachineTitle": "Cloud Sandbox Spec ({space})",
  "account.subMachineDefaultSpace": "Active Workspace",
  "account.subMachineS1c2g": "1C/2G \xB7 1x",
  "account.subMachineM2c4g": "2C/4G \xB7 2x",
  "account.subMachineDisabledFree": "Free plan cannot launch enforced cloud sandboxes. Redeem Pro / Max to change specs (local & self-hosted remain free).",
  "account.subMachineDisabledRole": "Only workspace Owners or Admins can change sandbox machine size.",
  "account.subMachineDisabledNoSpace": "Select an active workspace first.",
  "account.subMachineSaved": "Updated sandbox spec to {size}",
  "account.subMachineError": "Failed to update sandbox spec",
  "account.spacesTitle": "Workspaces",
  "account.spacesEmpty": "No workspaces available",
  "account.devicesTitle": "Paired Devices",
  "account.devicesRefresh": "Refresh",
  "account.devicesEmpty": "No paired devices",
  "account.revokeDevice": "Remove",
  "account.foreignTitle": "Device Bound to Another Account",
  "account.foreignDesc": "This device was previously bound to another Wisle account. Switch it to your current account or cancel.",
  "account.foreignReplace": "Switch to This Account",
  "account.foreignCancel": "Cancel",
  "account.deviceState.unpaired": "Unpaired",
  "account.deviceState.active": "Online",
  "account.deviceState.signed-out": "Signed Out",
  "account.deviceState.foreign": "Account Conflict",
  "account.deviceState.tombstone": "Removed",
  "account.deviceState.orphaned": "Workspace Issue",
  "account.deviceState.broken": "Needs Reconnect",
  "account.deviceState.stopped": "Paused",
  "account.trustTitle": "Local Execution Security",
  "account.trustDesc": "Controls verification when cloud tasks run commands or access workspaces on this device.",
  "account.trust.enforce": "Strict Protection",
  "account.trust.observe": "Log Only",
  "account.trust.off": "Off",
  "account.sealIntact": "Security policy intact",
  "account.sealTampered": "Policy anomaly detected; locked to Strict Protection",
  "account.lockedEnforce": "Strict Protection is locked; downgrades and new unattended grants are disabled.",
  "account.grantsTitle": "Trusted Directory Grants",
  "account.grantsEmpty": "No trusted directory grants",
  "account.grantScope": "Permission",
  "account.grantScopeReadOnly": "Read only",
  "account.grantScopeRun": "Read, write & run",
  "account.grantPathPlaceholder": "Workspace path (e.g. D:\\repo)",
  "account.grantRepoPlaceholder": "Repository key (optional)",
  "account.grantLabelPlaceholder": "Note (optional)",
  "account.grantTtlPlaceholder": "Days (1-30)",
  "account.grantAdd": "Add Grant",
  "account.grantRevoke": "Revoke",
  "account.linkedTitle": "Federated Self-Hosted Nodes",
  "account.linkedSwitchOfficial": "Switch to Official Cloud",
  "account.linkedCachedHint": "Connected to a self-hosted node. Showing cached non-sensitive directory; switch back to Official Cloud to edit nodes.",
  "account.linkedEmpty": "No federated self-hosted nodes linked yet",
  "account.linkedPolicyAny": "Any Wisle User",
  "account.linkedPolicyOwner": "Owner Only",
  "account.linkedCurrentBadge": "Active Node",
  "account.linkedConnect": "Connect",
  "account.linkedConnected": "Connected",
  "account.linkedTogglePolicy": "Toggle Policy",
  "account.linkedRotate": "Rotate Secret",
  "account.linkedDelete": "Remove",
  "account.linkedAddTitle": "Link Self-Hosted Node",
  "account.linkedNamePlaceholder": "Node name (e.g. My SG VPS)",
  "account.linkedOriginPlaceholder": "Node origin (e.g. https://node.example.com)",
  "account.linkedAllowAnyLabel": "Allow any official Wisle user to sign into this node",
  "account.linkedAddButton": "Register Node",
  "account.linkedCreateSuccess": "Node registered. Copy the one-time OIDC config snippet below before closing.",
  "account.linkedActionFailed": "Linked node operation failed",
  "account.linkedSecretTitle": "One-Time OIDC Config ({name})",
  "account.linkedSecretHint": "Displayed once and never saved locally. Paste into your node `.env` file before dismissing.",
  "account.linkedCopySnippet": "Copy Config",
  "account.linkedCopied": "Copied",
  "account.linkedDismissSecret": "Dismiss & Clear",
  "deepseek.title": "DeepSeek Account",
  "deepseek.signedIn": "Signed in",
  "deepseek.signedOut": "Not signed in",
  "deepseek.summarySignedOut": "Sign in to use official DeepSeek models, web search, and balance management.",
  "deepseek.signIn": "Sign In to DeepSeek",
  "deepseek.signOut": "Sign Out",
  "deepseek.waiting": "Waiting for browser authorization\u2026",
  "deepseek.openAuth": "Open Sign-In Page",
  "deepseek.cancel": "Cancel",
  "deepseek.balance": "Top-up Balance",
  "deepseek.bonusBalance": "Bonus Balance",
  "deepseek.usage": "Usage",
  "deepseek.topUp": "Top Up",
  "deepseek.loading": "Loading account details\u2026",
  "deepseek.unavailable": "Open DeepSeek Platform",
  "modelSync.title": "Wisle Cloud Sync & Routing",
  "modelSync.shortTitle": "Cloud Sync",
  "modelSync.syncedStatus": "Synced",
  "modelSync.syncingStatus": "Syncing\u2026",
  "modelSync.routingGroupTitle": "Wisle Cloud Model Routing",
  "modelSync.routingDesc": "Fallback order used when personal, Space-shared, and server-default model credentials are available.",
  "modelSync.toggleLabel": "Sync to Cloud",
  "modelSync.toggleDesc": "Off by default. Turning off clears only cloud ciphertext and never revokes local or upstream tokens.",
  "modelSync.offNotice": "Clears only cloud ciphertext; local/upstream tokens are not revoked.",
  "modelSync.onNotice": "Encrypted and synced to Wisle Cloud.",
  "modelSync.secretPlaceholder": "Enter API Key to encrypt & sync (no local env scan)",
  "modelSync.secretLabel": "API Key",
  "modelSync.baseUrlPlaceholder": "Optional endpoint Base URL (https://...)",
  "modelSync.baseUrlLabel": "Endpoint Base URL",
  "modelSync.confirmUpload": "Encrypt & Sync",
  "modelSync.cancelUpload": "Cancel",
  "modelSync.scopeLabel": "Sync Scope",
  "modelSync.scopePersonal": "Personal",
  "modelSync.scopeSpace": "Space Shared",
  "modelSync.noActiveSpace": "Select an active Space before syncing to Space shared credentials.",
  "modelSync.routingLabel": "Routing Policy",
  "modelSync.policyPersonalFirst": "Personal > Space Shared > Server Default",
  "modelSync.policySpaceFirst": "Space Shared > Personal > Server Default",
  "modelSync.policyServerFirst": "Server Default > Personal > Space Shared",
  "modelSync.policyPersonalNoFallback": "Personal > Space Shared (Block Server Fallback)",
  "badge.cloudSandbox": "Cloud Sandbox",
  "badge.cloudLocal": "Cloud \xB7 Local Run",
  "badge.local": "Local",
  "target.label": "Execution Target",
  "target.local": "Local",
  "target.cloudSandbox": "Cloud Sandbox",
  "target.cloudLocalWorktree": "Cloud \xB7 Local Worktree",
  "machine.heading": "Machines",
  "machine.cloud": "Cloud",
  "machine.signedOut": "Not signed in",
  "machine.thisPc": "This PC",
  "machine.openFolder": "Open folder\u2026",
  "machine.otherDevices": "Other devices",
  "machine.noOtherDevices": "No other devices available",
  "machine.manageRemote": "Manage remote workspaces\u2026",
  "machine.remoteOffline": "Offline",
  "machine.sshLabel": "SSH",
  "machine.sshSelectFailed": "Failed to switch remote workspace. Check SSH machine status.",
  "machine.switchFailed": "Failed to switch execution target. Check cloud connection and retry.",
  "account.spaceActive": "Active",
  "handoff.toLocal": "Run / Sync to Local Worktree",
  "handoff.toCloud": "Handoff to Cloud Sandbox",
  "handoff.modalLocalTitle": "Sync & Handoff to Local Worktree",
  "handoff.modalCloudTitle": "Handoff Session to Cloud Sandbox",
  "handoff.targetRepo": "Local Repo Path",
  "handoff.targetRepoPlaceholder": "e.g. D:\\repos\\my-app or /workspace/my-app",
  "handoff.snapshotId": "Snapshot ID",
  "handoff.snapshotPlaceholder": "Latest snapshot or explicit snapshotId",
  "handoff.buildCommand": "Optional Local Build Command",
  "handoff.buildCommandPlaceholder": "e.g. npm test",
  "handoff.confirm": "Start Handoff",
  "handoff.cancel": "Cancel",
  "handoff.success": "Handoff started",
  "bundle.export": "Export to Cloud",
  "bundle.import": "Import to Local Session",
  "bundle.panelToggle": "Session Migration",
  "bundle.modalTitle": "Portable Session Bundle Migration",
  "bundle.modalExportDesc": "Export the current local session events and attachments as a Portable Bundle to Wisle Cloud.",
  "bundle.modalImportDesc": "Verify SHA-256 and materialize a cloud session or bundle as an independent local session.",
  "bundle.cloudSessionId": "Cloud Session ID",
  "bundle.cloudSessionPlaceholder": "e.g. ses_01J... (defaults to active cloud session)",
  "bundle.bundleId": "Bundle ID (optional)",
  "bundle.bundleIdPlaceholder": "Optional explicit bundleId",
  "bundle.targetWorkspace": "Target Local Workspace (optional)",
  "bundle.targetWorkspacePlaceholder": "e.g. D:\\repos\\my-app (or map from logicalRepoKey)",
  "bundle.confirmExport": "Export to Cloud",
  "bundle.confirmImport": "Import to Local",
  "bundle.exportSuccess": "Exported to cloud: {id}",
  "bundle.importSuccess": "Imported local session: {id}",
  "bundle.failed": "Migration failed: {error}",
  "common.close": "Close",
  "common.retry": "Retry"
});

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/styles.js
var STYLE_ID = "dsh-cloud";
var CSS = `
.dshc-launcherLayer { position: relative; flex: none; display: flex; align-items: center; width: 100%; min-width: 0; }
.dshc-launcherLayer[data-inset='true'] { padding-inline: 2px; box-sizing: border-box; }
.dshc-launcherTrigger {
  display: flex; align-items: center; gap: 8px; box-sizing: border-box;
  width: 100%; height: 44px; padding: 6px 8px;
  border: 0; border-radius: var(--dsw-radius-md);
  background: transparent; color: var(--dsw-alias-label-primary); font: inherit;
  font-size: 14px; line-height: 22px; cursor: pointer; overflow: hidden; text-align: left; user-select: none;
}
.dshc-launcherTrigger[data-signed-out='true'] { height: 36px; padding-top: 7px; padding-bottom: 7px; color: var(--dsw-alias-label-secondary); }
.dshc-launcherTrigger:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dshc-launcherTrigger:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.dshc-launcherRail { width: 36px; }
.dshc-launcherRail .dshc-launcherTrigger,
.dshc-launcherRail .dshc-launcherTrigger[data-signed-out='true'] {
  width: 36px; height: 36px; justify-content: center; padding: 0; gap: 0;
}
.dshc-avatar {
  flex: none; width: 24px; height: 24px; border-radius: 50%; corner-shape: round; overflow: hidden;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 600;
  background: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-label-primary-foreground);
}
.dshc-avatarDeepSeek {
  background: var(--dsw-alias-bg-skeleton); color: var(--dsw-alias-label-secondary);
}
.dshc-avatarImg { width: 100%; height: 100%; object-fit: cover; display: block; }
.dshc-launcherLabel { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshc-noticeCard {
  display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 10px; margin-bottom: 4px;
  box-sizing: border-box; border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-state-warn-primary);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font-size: 12px; line-height: 18px; text-align: left; cursor: pointer; box-shadow: var(--dsw-shadow-lv2);
}

.dshc-page {
  display: flex; flex-direction: column; gap: 16px; max-width: 640px; padding: 4px 0 16px;
  color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 22px;
}
.dshc-pageHeader { display: flex; flex-direction: column; gap: 4px; }
.dshc-pageTitle { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; }
.dshc-pageSub { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }

.dshc-card {
  display: flex; flex-direction: column; gap: 16px; padding: 16px 20px;
  border: 0.5px solid var(--dsw-alias-settings-card-stroke);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-settings-card-fill);
}
.dshc-cardWarn { border-color: var(--dsw-alias-state-warn-primary); }
.dshc-cardHead { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.dshc-cardIdentity { display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1 1 240px; }
.dshc-cardAvatar {
  flex: none; width: 36px; height: 36px; border-radius: 50%; corner-shape: round; overflow: hidden;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 14px; font-weight: 600;
  background: var(--dsw-alias-bg-skeleton); color: var(--dsw-alias-label-secondary);
}
.dshc-cardAvatarBrand {
  background: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-label-primary-foreground);
}
.dshc-cardIdentityCopy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.dshc-cardTitle { font-size: 14px; line-height: 22px; font-weight: 600; display: flex; align-items: center; gap: 8px; }
.dshc-cardSub { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.dshc-divider { border-top: 0.5px solid var(--dsw-alias-border-l2); }

.dshc-form { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.dshc-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dshc-fieldLabel { font-size: 12px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.dshc-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.dshc-rowBetween { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; min-height: 32px; }
.dshc-col { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.dshc-grow { flex: 1; min-width: 0; }
.dshc-fullInput { width: 100%; box-sizing: border-box; }
.dshc-serverOriginRow { display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; flex-wrap: nowrap; }
.dshc-serverOriginRow > .dshc-grow { flex: 1 1 0%; width: auto; min-width: 0; }
.dshc-caption { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.dshc-secondary { color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
.dshc-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; }
.dshc-ok { color: var(--dsw-alias-state-success-primary); font-size: 12px; line-height: 18px; }
.dshc-mono { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12px; }
.dshc-amount { font-size: 16px; line-height: 24px; font-weight: 500; font-variant-numeric: tabular-nums; }
.dshc-list { display: flex; flex-direction: column; gap: 8px; }
.dshc-listItem {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 10px 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md);
}
.dshc-statusPill {
  display: inline-flex; align-items: center; gap: 6px; font-size: 12px; line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.dshc-link {
  color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px;
  text-decoration: none; padding: 4px 10px; border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l3);
}
.dshc-link:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dshc-advancedBody { display: flex; flex-direction: column; gap: 14px; padding-top: 12px; }

.dshc-extras {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 0.5px solid var(--dsw-alias-border-l2);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dshc-extrasRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 28px;
}
.dshc-extrasLead {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.dshc-extrasControls {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
.dshc-extrasTip {
  display: inline-flex;
  align-items: center;
  color: var(--dsw-alias-label-tertiary);
  cursor: help;
}
.dshc-routingCard {
  margin-top: 4px;
}
.dshc-grantForm {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dshc-grantRow1 {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) 96px;
  gap: 8px;
  align-items: center;
}
.dshc-grantRow2 {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
}
.dshc-badge {
  display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 14px;
  font-size: 11px; line-height: 20px; font-weight: 500; white-space: nowrap;
  border: 0.5px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-1);
}
.dshc-badgeCloud {
  border-color: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-state-business-primary);
}
.dshc-badgeHybrid {
  border-color: var(--dsw-alias-state-success-primary); color: var(--dsw-alias-state-success-primary);
}
.dshc-heroTarget { display: inline-flex; align-items: center; min-width: 0; }
.dshc-machineTrigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  max-width: 240px;
  padding: 0 8px;
  border: none;
  border-radius: var(--dsw-radius-sm, 6px);
  background: transparent;
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.dshc-machineTrigger:hover,
.dshc-machineTrigger[aria-expanded='true'] {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dshc-machineName {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshc-machineDot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex: none;
  background: var(--dsw-alias-label-tertiary);
}
.dshc-machineDotOnline { background: var(--dsw-alias-state-success-primary); }
.dshc-machineDotCloud { background: var(--dsw-alias-state-business-primary); }
.dshc-machineChevron { color: var(--dsw-alias-label-caption); flex: none; }
.dshc-machineMenu[role='menu'] {
  min-width: min(284px, calc(100vw - 24px));
  max-width: min(400px, calc(100vw - 24px));
}
.dshc-menuRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-width: 0;
}
.dshc-menuRowMain {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
}
.dshc-menuRowTitle {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshc-menuMeta {
  flex: none;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 16px;
  font-weight: 400;
  white-space: nowrap;
}
.dshc-menuInlineAction {
  flex: none;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  padding: 1px 6px;
  border-radius: var(--dsw-radius-xs, 4px);
  white-space: nowrap;
  cursor: pointer;
}
.dshc-menuInlineAction:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
}
.dshc-menuSubItem {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-width: 180px;
}
.dshc-menuSubText {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.dshc-headerActions { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dshc-statGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.dshc-statBox {
  display: flex; flex-direction: column; gap: 4px; padding: 10px 12px;
  border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform);
}
.dshc-bundleFeedbackOk { font-size: 12px; color: var(--dsw-alias-state-success-primary); }
.dshc-bundleFeedbackErr { font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.dshc-serverFooter { display: flex; justify-content: flex-end; padding: 2px 4px 0; }
.dshc-serverLink {
  border: 0; background: transparent; padding: 4px 8px; border-radius: var(--dsw-radius-sm, 6px);
  font: inherit; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary);
  cursor: pointer; transition: color 0.15s ease, background 0.15s ease;
}
.dshc-serverLink:hover { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); }
.dshc-modalDesc { margin: 0 0 12px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.dshc-btnPrimary[aria-busy='true']:disabled {
  opacity: 1;
  background: var(--dsw-alias-button-primary-hover);
  color: var(--dsw-alias-label-primary-foreground);
}
.dshc-btnPrimary[aria-busy='true']:disabled svg[data-state='ongoing'] {
  color: currentColor;
}
.dshc-btnPrimary:disabled:not([aria-busy='true']) {
  opacity: 1;
  background: color-mix(in srgb, var(--dsw-alias-button-primary-fill) 18%, var(--dsw-alias-bg-base));
  color: color-mix(in srgb, var(--dsw-alias-label-primary) 72%, var(--dsw-alias-bg-base));
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l3);
}
.dshc-serverModal[role='dialog'] { width: min(440px, 100%); max-height: 100%; }
.dshc-serverModalContent { overflow-y: auto; min-height: 0; }
.dshc-serverModal [data-dsh-modal-footer],
.dshc-modalFooter { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.dshc-modalFieldRow { padding: 6px 0; }
.dshc-serverModalBody { padding: 0; box-sizing: border-box; }
.dshc-subBox {
  display: flex; flex-direction: column; gap: 10px; padding: 12px;
  border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
}
.dshc-progressTrack {
  width: 100%; height: 6px; border-radius: 999px; overflow: hidden;
  background: var(--dsw-alias-bg-skeleton);
}
.dshc-progressFill {
  height: 100%; border-radius: 999px;
  background: var(--dsw-alias-state-business-primary);
  transition: width 0.2s ease;
}
.dshc-infoBanner {
  padding: 8px 10px; border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px;
}
.dshc-snippetBox {
  margin: 0; padding: 10px 12px; border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px; line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere;
}
`;
function installCloudStyles() {
  if (typeof document === "undefined" || !document.head) return () => {
  };
  const existing = document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`);
  if (existing) return () => {
  };
  const style = document.createElement("style");
  style.dataset.plugin = "dsh-cloud";
  style.dataset.pluginCss = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
  return () => style.remove();
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/cloud-store-normalize.js
var EXECUTION_TARGETS = Object.freeze([
  "local",
  "cloud-sandbox",
  "cloud-local-target"
]);
var VALID_PLAN_IDS = /* @__PURE__ */ new Set(["free", "pro", "max"]);
var VALID_MACHINE_SIZES = /* @__PURE__ */ new Set(["s_1c2g", "m_2c4g"]);
var OIDC_PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
var TRUST_MODES = Object.freeze(["enforce", "observe", "off"]);
var DEFAULT_ROUTING_POLICY = Object.freeze({
  tierOrder: Object.freeze(["personal", "space", "server_default"]),
  blockServerFallback: false
});
var BLOCKED_DEVICE_STATES = /* @__PURE__ */ new Set(["tombstone", "foreign", "broken", "orphaned"]);
function normalizeDeviceState(raw, prev) {
  if (typeof raw === "string" && raw) {
    return {
      state: raw,
      reason: null,
      canConnect: raw === "active",
      deviceId: prev?.deviceId || null,
      foreignUserId: null,
      minClientVersion: null
    };
  }
  if (raw && typeof raw === "object") {
    const rec = (
      /** @type {Record<string, any>} */
      raw
    );
    const name2 = typeof rec.state === "string" && rec.state ? rec.state : "unpaired";
    return {
      state: name2,
      reason: typeof rec.reason === "string" ? rec.reason : null,
      canConnect: typeof rec.canConnect === "boolean" ? rec.canConnect : name2 === "active",
      deviceId: typeof rec.deviceId === "string" ? rec.deviceId : null,
      foreignUserId: typeof rec.foreignUserId === "string" ? rec.foreignUserId : null,
      minClientVersion: typeof rec.minClientVersion === "string" ? rec.minClientVersion : null
    };
  }
  return prev || {
    state: "unpaired",
    reason: null,
    canConnect: false,
    deviceId: null,
    foreignUserId: null,
    minClientVersion: null
  };
}
function normalizeTrustMode(raw, prev) {
  if (typeof raw === "string" && raw) {
    return {
      mode: raw,
      effectiveMode: raw,
      sealIntact: true,
      tamperDetected: false,
      keychainUnavailable: false,
      lockedToEnforce: false,
      canDowngrade: true,
      canIssueStandingGrant: true,
      reason: null
    };
  }
  if (raw && typeof raw === "object") {
    const rec = (
      /** @type {Record<string, any>} */
      raw
    );
    const mode = typeof rec.mode === "string" && rec.mode ? rec.mode : "enforce";
    const effectiveMode = typeof rec.effectiveMode === "string" && rec.effectiveMode ? rec.effectiveMode : mode;
    const lockedToEnforce = Boolean(rec.lockedToEnforce);
    return {
      mode,
      effectiveMode,
      sealIntact: typeof rec.sealIntact === "boolean" ? rec.sealIntact : true,
      tamperDetected: Boolean(rec.tamperDetected),
      keychainUnavailable: Boolean(rec.keychainUnavailable),
      lockedToEnforce,
      canDowngrade: typeof rec.canDowngrade === "boolean" ? rec.canDowngrade : !lockedToEnforce,
      canIssueStandingGrant: typeof rec.canIssueStandingGrant === "boolean" ? rec.canIssueStandingGrant : !lockedToEnforce,
      reason: typeof rec.reason === "string" ? rec.reason : null
    };
  }
  return prev || {
    mode: "enforce",
    effectiveMode: "enforce",
    sealIntact: true,
    tamperDetected: false,
    keychainUnavailable: false,
    lockedToEnforce: false,
    canDowngrade: true,
    canIssueStandingGrant: true,
    reason: null
  };
}
function deviceStateNameOf(state) {
  const ds = state?.deviceState;
  if (typeof ds === "string" && ds) return ds;
  if (ds && typeof ds.state === "string" && ds.state) return ds.state;
  return "unpaired";
}
function isDeviceBlocked(state) {
  const name2 = deviceStateNameOf(state);
  if (BLOCKED_DEVICE_STATES.has(name2)) return true;
  if (state?.deviceState && typeof state.deviceState === "object" && state.deviceState.canConnect === false) {
    return true;
  }
  return false;
}
function normalizeProviderEntry(item) {
  if (typeof item === "string") {
    const id2 = item.trim();
    return id2 ? { id: id2, name: id2, kind: id2 } : null;
  }
  if (!item || typeof item !== "object") return null;
  const id = String(item.id || item.provider || "").trim();
  if (!id) return null;
  const kind = item.kind ? String(item.kind) : id;
  const name2 = item.name ? String(item.name) : id;
  const startUrl = typeof item.startUrl === "string" ? item.startUrl : void 0;
  return { id, name: name2, kind, ...startUrl ? { startUrl } : {} };
}
function extractAuthProviders(raw) {
  if (!raw) return [];
  const root = typeof raw === "object" && !Array.isArray(raw) && "data" in /** @type {any} */
  raw ? (
    /** @type {any} */
    raw.data
  ) : raw;
  const list = Array.isArray(root) ? root : root?.providers || root?.items || [];
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of list) {
    const entry = normalizeProviderEntry(item);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    out.push(entry);
  }
  return out;
}
function firstNonEmptyString(values, fallback) {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return fallback;
}
function normalizeLedgerEntry(entry, idx) {
  const rec = entry && typeof entry === "object" ? entry : {};
  const id = firstNonEmptyString([String(rec.id || ""), String(rec.entryId || "")], String(idx));
  const kind = firstNonEmptyString([rec.kind, rec.type], "usage");
  const description = firstNonEmptyString([rec.description, rec.note, rec.reason, kind], "");
  const amountCents = Number.isFinite(Number(rec.amountCents)) ? Number(rec.amountCents) : 0;
  const createdAtMs = Number.isFinite(Number(rec.createdAtMs)) ? Number(rec.createdAtMs) : null;
  return { id, kind, amountCents, description, createdAtMs };
}
function pickLedgerList(root) {
  for (const cand of [root.ledger, root.items, root.ledgerItems, root.entries]) {
    if (Array.isArray(cand)) return cand;
  }
  return [];
}
function nullableFiniteNum(value) {
  if (value === null || value === void 0 || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}
function nonNegNum(value, fallback = 0) {
  if (value === null || value === void 0 || value === "") return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, num) : fallback;
}
function normalizeSpaceEntry(space) {
  if (!space || typeof space !== "object") return space;
  const rec = (
    /** @type {Record<string, any>} */
    space
  );
  const rawSize = typeof rec.sandboxMachineSize === "string" ? rec.sandboxMachineSize.trim() : "";
  const sandboxMachineSize = rawSize === "m_2c4g" ? "m_2c4g" : "s_1c2g";
  return {
    ...rec,
    sandboxMachineSize,
    sandboxConfigAllowed: typeof rec.sandboxConfigAllowed === "boolean" ? rec.sandboxConfigAllowed : null
  };
}
function authContextOf(s) {
  const userId = s?.user?.id || s?.user?.userId || s?.user?.email || "";
  return {
    signedIn: Boolean(s?.signedIn),
    serverOrigin: String(s?.serverOrigin || ""),
    userId: String(userId),
    activeSpaceId: String(s?.activeSpaceId || "")
  };
}
function sameAuthContext(a, b, { checkSpace = true } = {}) {
  if (a.signedIn !== b.signedIn) return false;
  if (a.serverOrigin !== b.serverOrigin) return false;
  if (a.userId !== b.userId) return false;
  if (checkSpace && a.activeSpaceId !== b.activeSpaceId) return false;
  return true;
}
function normalizeSubscriptionSummary(raw) {
  if (!raw || typeof raw !== "object") return null;
  const rec = (
    /** @type {Record<string, any>} */
    raw
  );
  const rawPlan = typeof rec.planId === "string" ? rec.planId.trim().toLowerCase() : "free";
  const planId = VALID_PLAN_IDS.has(rawPlan) ? rawPlan : "free";
  const defaultPlanName = planId === "max" ? "Max" : planId === "pro" ? "Pro" : "Free";
  const includedComputeMinutes = nonNegNum(rec.includedComputeMinutes, 0);
  const usedComputeMinutes = nonNegNum(rec.usedComputeMinutes, 0);
  const remainingComputeMinutes = rec.remainingComputeMinutes !== void 0 && rec.remainingComputeMinutes !== null ? nonNegNum(rec.remainingComputeMinutes, 0) : Math.max(0, includedComputeMinutes - usedComputeMinutes);
  const allowedMachineSizes = Array.isArray(rec.allowedMachineSizes) ? rec.allowedMachineSizes.filter((s) => typeof s === "string" && VALID_MACHINE_SIZES.has(s)) : planId === "free" ? [] : ["s_1c2g", "m_2c4g"];
  const rawDefaultSize = typeof rec.defaultMachineSize === "string" ? rec.defaultMachineSize.trim() : "";
  const defaultMachineSize = VALID_MACHINE_SIZES.has(rawDefaultSize) ? rawDefaultSize : allowedMachineSizes[0] || null;
  const defaultMaxCreds = planId === "max" ? 500 : planId === "pro" ? 100 : 10;
  return {
    subscriptionId: typeof rec.subscriptionId === "string" ? rec.subscriptionId : null,
    ownerUserId: typeof rec.ownerUserId === "string" ? rec.ownerUserId : null,
    planId,
    planName: firstNonEmptyString([rec.planName], defaultPlanName),
    status: firstNonEmptyString([rec.status], "active"),
    billingCycle: firstNonEmptyString([rec.billingCycle], "monthly"),
    source: firstNonEmptyString([rec.source], "default"),
    includedComputeMinutes,
    usedComputeMinutes,
    remainingComputeMinutes,
    currentPeriodStartMs: nullableFiniteNum(rec.currentPeriodStartMs),
    currentPeriodEndMs: nullableFiniteNum(rec.currentPeriodEndMs),
    activeSandboxes: nonNegNum(rec.activeSandboxes, 0),
    maxConcurrentSandboxes: nonNegNum(rec.maxConcurrentSandboxes, 0),
    allowedMachineSizes,
    defaultMachineSize,
    sandboxDiskGb: nonNegNum(rec.sandboxDiskGb, 0),
    bundleStorageGb: nonNegNum(rec.bundleStorageGb, 0),
    allowCloudSandbox: typeof rec.allowCloudSandbox === "boolean" ? rec.allowCloudSandbox : planId !== "free",
    allowHandoff: typeof rec.allowHandoff === "boolean" ? rec.allowHandoff : planId !== "free",
    allowBundleSync: typeof rec.allowBundleSync === "boolean" ? rec.allowBundleSync : planId !== "free",
    maxSyncedCredentials: nonNegNum(rec.maxSyncedCredentials, defaultMaxCreds),
    enforcementEnabled: Boolean(rec.enforcementEnabled)
  };
}
function normalizeBillingSummary(raw) {
  if (!raw || typeof raw !== "object") return null;
  const root = (
    /** @type {Record<string, any>} */
    "data" in raw && raw.data && typeof raw.data === "object" ? raw.data : raw
  );
  if (root.ok === false) return null;
  const account = root.account && typeof root.account === "object" ? root.account : root;
  const numOrNull = (v) => nullableFiniteNum(v);
  const currency = firstNonEmptyString([account.currency], "USD").toUpperCase();
  const status = firstNonEmptyString([account.status], "active");
  const subscription = normalizeSubscriptionSummary(root.subscription ?? account.subscription ?? null);
  return {
    loaded: true,
    balanceCents: numOrNull(account.balanceCents ?? account.balance),
    currency,
    quotaLimitCents: account.quotaLimitCents === null ? null : numOrNull(account.quotaLimitCents ?? account.quotaCents),
    usedThisPeriodCents: numOrNull(account.usedThisPeriodCents ?? account.usedCents),
    status,
    subscription,
    ledger: pickLedgerList(root).map(normalizeLedgerEntry)
  };
}
function normalizeLinkedServerEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const rec = (
    /** @type {Record<string, any>} */
    raw
  );
  const id = typeof rec.id === "string" ? rec.id.trim() : "";
  const name2 = typeof rec.name === "string" ? rec.name.trim() : "";
  const serverOrigin = typeof rec.serverOrigin === "string" ? rec.serverOrigin.trim().replace(/\/+$/, "") : "";
  const oidcClientId = typeof rec.oidcClientId === "string" ? rec.oidcClientId.trim() : "";
  const redirectUri = typeof rec.redirectUri === "string" ? rec.redirectUri.trim() : "";
  if (!id || !name2 || !serverOrigin || !oidcClientId || !redirectUri) return null;
  const rawProvider = typeof rec.oidcProviderId === "string" && rec.oidcProviderId.trim() ? rec.oidcProviderId.trim() : "wisle";
  const oidcProviderId = OIDC_PROVIDER_ID_RE.test(rawProvider) ? rawProvider : "wisle";
  return {
    id,
    name: name2,
    serverOrigin,
    serverId: typeof rec.serverId === "string" && rec.serverId.trim() ? rec.serverId.trim() : null,
    oidcProviderId,
    oidcClientId,
    redirectUri,
    allowAnyWisleUser: Boolean(rec.allowAnyWisleUser),
    createdAtMs: nonNegNum(rec.createdAtMs, 0),
    updatedAtMs: nonNegNum(rec.updatedAtMs, 0),
    lastUsedAtMs: nullableFiniteNum(rec.lastUsedAtMs)
  };
}
function normalizeLinkedServersPayload(raw) {
  if (!raw || typeof raw !== "object") return null;
  const root = (
    /** @type {Record<string, any>} */
    "data" in raw && raw.data && typeof raw.data === "object" ? raw.data : raw
  );
  if (root.ok === false) return null;
  if (!Array.isArray(root.servers)) return null;
  return {
    enabled: Boolean(root.enabled),
    oidcIssuer: typeof root.oidcIssuer === "string" ? root.oidcIssuer.trim().replace(/\/+$/, "") : "",
    cached: Boolean(root.cached),
    servers: root.servers.map(normalizeLinkedServerEntry).filter(Boolean)
  };
}
function createEmptyCloudState() {
  return {
    available: false,
    loaded: false,
    signedIn: false,
    signInPending: false,
    authorizeUrl: null,
    officialAvailable: false,
    serverOrigin: "",
    serverMode: "self-hosted",
    serverInfo: null,
    authProviders: [],
    user: null,
    activeSpaceId: "",
    spaces: [],
    deviceState: normalizeDeviceState("unpaired"),
    trustMode: normalizeTrustMode("enforce"),
    standingGrants: [],
    tunnelConnected: false,
    activeTunnelTasks: [],
    proxyBaseUrl: null,
    localDevices: [],
    serverDevices: [],
    devices: [],
    syncedCredentials: [],
    routingPolicy: { tierOrder: [...DEFAULT_ROUTING_POLICY.tierOrder], blockServerFallback: false },
    billingSummary: null,
    linkedServers: [],
    linkedServersEnabled: false,
    linkedServersCached: false,
    linkedServersIssuer: "",
    lastLinkedServerSecret: null,
    lastBundleMigration: null,
    executionTarget: "local",
    targetDeviceId: "",
    sessionTargets: {},
    sessionTargetMeta: {},
    busy: false,
    error: "",
    notice: ""
  };
}
var CLOUD_ERROR_PATTERNS = [
  [/SERVER_ORIGIN_REQUIRED|Please.*serverOrigin|填写服务器地址/i, "\u8BF7\u5148\u586B\u5199\u5408\u6CD5\u7684\u670D\u52A1\u5668\u5730\u5740\uFF08\u4F8B\u5982 http://IP:8790\uFF09"],
  [/OAUTH_CANCELLED|OAuth PKCE (manager disposed|flow cancelled)|OAuth sign-in cancelled|Sign-in superseded/i, ""],
  [/OAUTH_TIMEOUT|OAuth PKCE login timed out/i, "\u6D4F\u89C8\u5668\u6388\u6743\u8D85\u65F6\uFF0C\u8BF7\u91CD\u65B0\u53D1\u8D77\u767B\u5F55"],
  [/OAUTH_UNAVAILABLE/i, "\u5F53\u524D\u670D\u52A1\u5668\u672A\u5F00\u542F\u6D4F\u89C8\u5668\u6388\u6743\uFF0C\u8BF7\u4F7F\u7528\u90AE\u7BB1\u4E0E\u5BC6\u7801\u767B\u5F55"],
  [/OFFICIAL_CLOUD_UNAVAILABLE/i, "\u5F53\u524D\u672A\u914D\u7F6E\u5B98\u65B9\u4E91\u670D\u52A1\uFF0C\u8BF7\u4F7F\u7528\u81EA\u5EFA\u670D\u52A1\u5668"],
  [/SERVER_UNREACHABLE|fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|timeout|aborted/i, "\u65E0\u6CD5\u8FDE\u63A5\u670D\u52A1\u5668\uFF0C\u8BF7\u68C0\u67E5\u670D\u52A1\u5668\u5730\u5740\u6216\u7F51\u7EDC\u8FDE\u901A\u6027"],
  [/AUTH_INVALID_CREDENTIALS|Invalid credentials/i, "\u8D26\u53F7\u6216\u5BC6\u7801\u9519\u8BEF"],
  [/USER_ALREADY_EXISTS|already exists|already registered/i, "\u8BE5\u90AE\u7BB1\u6216\u7528\u6237\u540D\u5DF2\u6CE8\u518C\uFF0C\u8BF7\u76F4\u63A5\u767B\u5F55"],
  [/VALIDATION_ERROR.*(http|origin|url)/i, "\u670D\u52A1\u5668\u5730\u5740\u683C\u5F0F\u65E0\u6548\uFF0C\u8BF7\u4EE5 http:// \u6216 https:// \u5F00\u5934"],
  [/^SUBSCRIPTION_REQUIRED(?::\s*)?$/i, "\u5F53\u524D\u8BA2\u9605\u65B9\u6848\u4E0D\u652F\u6301\u4E91\u7AEF\u6C99\u7BB1\uFF0C\u8BF7\u5148\u5151\u6362\u6216\u5347\u7EA7\u81F3 Pro / Max \u65B9\u6848"],
  [/^PLAN_LIMIT_EXCEEDED(?::\s*)?$/i, "\u5DF2\u8D85\u51FA\u5F53\u524D\u8BA2\u9605\u65B9\u6848\u9650\u989D\uFF0C\u8BF7\u8C03\u6574\u914D\u7F6E\u6216\u5347\u7EA7\u65B9\u6848"]
];
function formatCloudErrorMessage(raw) {
  if (raw && typeof raw === "object" && "code" in raw && /** @type {any} */
  raw.code === "OAUTH_CANCELLED") {
    return "";
  }
  const msg = raw instanceof Error ? raw.message : String(raw || "").trim();
  if (!msg) return "";
  for (const [pattern, text] of CLOUD_ERROR_PATTERNS) {
    if (
      /** @type {RegExp} */
      pattern.test(msg)
    ) return (
      /** @type {string} */
      text
    );
  }
  return msg.replace(/^[A-Z][A-Z0-9_]+:\s*/, "");
}
function resolveCloudBridge(explicitBridge) {
  if (explicitBridge && typeof explicitBridge.getState === "function") {
    return explicitBridge;
  }
  const win = typeof globalThis !== "undefined" ? (
    /** @type {any} */
    globalThis.window || globalThis
  ) : null;
  const candidate = win && win.shell && win.shell.cloud ? win.shell.cloud : null;
  if (candidate && typeof candidate.getState === "function") {
    return candidate;
  }
  return null;
}
function routingPresetOf(policy) {
  if (policy && typeof policy === "object") {
    const rec = (
      /** @type {{ tierOrder?: unknown, order?: unknown, blockServerFallback?: unknown }} */
      policy
    );
    const list = Array.isArray(rec.tierOrder) ? rec.tierOrder : Array.isArray(rec.order) ? rec.order : null;
    if (list) {
      if (list[0] === "personal" && rec.blockServerFallback === true) return "personal-no-fallback";
      if (list[0] === "space") return "space-first";
      if (list[0] === "server_default" || list[0] === "server-default") return "server-first";
    }
  }
  return "personal-first";
}
function buildRoutingPolicy(preset) {
  if (preset === "space-first") {
    return { tierOrder: ["space", "personal", "server_default"], blockServerFallback: false };
  }
  if (preset === "server-first") {
    return { tierOrder: ["server_default", "personal", "space"], blockServerFallback: false };
  }
  if (preset === "personal-no-fallback") {
    return { tierOrder: ["personal", "space", "server_default"], blockServerFallback: true };
  }
  return { tierOrder: ["personal", "space", "server_default"], blockServerFallback: false };
}
function normalizeExecutionTarget(target) {
  return EXECUTION_TARGETS.includes(target) ? target : "local";
}
function deviceKeyOf(dev) {
  if (!dev || typeof dev !== "object") return "";
  return dev.deviceId || dev.id || "";
}
function mergeDeviceEntry(prev, loc, id) {
  return {
    ...prev || {},
    ...loc,
    name: prev?.name || loc.name || id,
    platform: prev?.platform || loc.platform
  };
}
function mergeDevicesResponse(devRes) {
  if (Array.isArray(devRes)) {
    return { localDevices: [], serverDevices: devRes, merged: devRes };
  }
  if (!devRes || typeof devRes !== "object") {
    return { localDevices: [], serverDevices: [], merged: [] };
  }
  const localDevices = Array.isArray(devRes.localDevices) ? devRes.localDevices : [];
  const serverDevices = Array.isArray(devRes.serverDevices) ? devRes.serverDevices : Array.isArray(devRes.devices) ? devRes.devices : [];
  const byId = /* @__PURE__ */ new Map();
  for (const srv of serverDevices) {
    const id = deviceKeyOf(srv);
    if (id) byId.set(id, { ...srv });
  }
  for (const loc of localDevices) {
    const id = deviceKeyOf(loc);
    if (id) byId.set(id, mergeDeviceEntry(byId.get(id), loc, id));
  }
  const merged = byId.size > 0 ? Array.from(byId.values()) : [...serverDevices, ...localDevices];
  return { localDevices, serverDevices, merged };
}
function getRoutableRemoteDevices(state) {
  if (!state || !state.signedIn) return [];
  const currentDeviceId = String(state.deviceState?.deviceId || "").trim();
  const serverDevices = Array.isArray(state.serverDevices) ? state.serverDevices : [];
  return serverDevices.filter((dev) => {
    if (!dev || dev.isCurrent || dev.current) return false;
    const devId = deviceKeyOf(dev);
    if (!devId) return false;
    if (currentDeviceId && devId === currentDeviceId) return false;
    return true;
  });
}
function isRoutableRemoteDevice(state, targetDeviceId) {
  const targetId = typeof targetDeviceId === "string" ? targetDeviceId.trim() : "";
  if (!targetId) return false;
  return getRoutableRemoteDevices(state).some((dev) => deviceKeyOf(dev) === targetId);
}
function resolvePendingAuthPatch(prev, src, signedIn) {
  const signInPending = typeof src.signInPending === "boolean" ? src.signInPending : signedIn ? false : prev.signInPending;
  let authorizeUrl = null;
  if (signInPending) {
    if (typeof src.authorizeUrl === "string" && src.authorizeUrl.trim()) {
      authorizeUrl = src.authorizeUrl.trim();
    } else if (src.authorizeUrl !== null) {
      authorizeUrl = prev.authorizeUrl;
    }
  }
  return { signInPending, authorizeUrl };
}
function resolveIdentityPatch(prev, src, signedIn) {
  const spaces = Array.isArray(src.spaces) ? src.spaces.map(normalizeSpaceEntry) : signedIn ? (prev.spaces || []).map(normalizeSpaceEntry) : [];
  const activeSpaceId = typeof src.activeSpaceId === "string" ? src.activeSpaceId : signedIn ? prev.activeSpaceId : "";
  const deviceState = src.deviceState !== void 0 ? normalizeDeviceState(src.deviceState, prev.deviceState) : signedIn ? prev.deviceState : normalizeDeviceState("signed-out");
  return {
    user: src.user !== void 0 ? src.user : signedIn ? prev.user : null,
    activeSpaceId,
    spaces,
    deviceState,
    tunnelConnected: typeof src.tunnelConnected === "boolean" ? src.tunnelConnected : signedIn ? prev.tunnelConnected : false,
    activeTunnelTasks: Array.isArray(src.activeTunnelTasks) ? src.activeTunnelTasks : signedIn ? prev.activeTunnelTasks : []
  };
}
function resetContextSwitchCaches(next) {
  next.billingSummary = null;
  next.localDevices = [];
  next.serverDevices = [];
  next.devices = [];
  next.syncedCredentials = [];
  next.executionTarget = "local";
  next.targetDeviceId = "";
}
function resetAccountSwitchCaches(next) {
  next.linkedServers = [];
  next.linkedServersEnabled = false;
  next.linkedServersCached = false;
  next.linkedServersIssuer = "";
  next.lastLinkedServerSecret = null;
}
function resetSignedOutFields(next) {
  resetContextSwitchCaches(next);
  resetAccountSwitchCaches(next);
  next.executionTarget = "local";
  next.targetDeviceId = "";
}
function mergeCloudState(prev, raw) {
  if (!raw || typeof raw !== "object") return prev;
  const src = (
    /** @type {Record<string, any>} */
    raw
  );
  const signedIn = Boolean(src.signedIn);
  const proxyRaw = typeof src.proxyBaseUrl === "string" ? src.proxyBaseUrl.trim() : "";
  const serverMode = src.serverMode === "self-hosted" || src.serverMode === "official" ? src.serverMode : prev.serverMode;
  const next = {
    ...prev,
    available: true,
    loaded: true,
    signedIn,
    ...resolvePendingAuthPatch(prev, src, signedIn),
    officialAvailable: typeof src.officialAvailable === "boolean" ? src.officialAvailable : prev.officialAvailable,
    serverOrigin: typeof src.serverOrigin === "string" ? src.serverOrigin : prev.serverOrigin,
    serverMode,
    serverInfo: src.serverInfo !== void 0 ? src.serverInfo : prev.serverInfo,
    ...resolveIdentityPatch(prev, src, signedIn),
    trustMode: src.trustMode !== void 0 ? normalizeTrustMode(src.trustMode, prev.trustMode) : prev.trustMode,
    standingGrants: Array.isArray(src.standingGrants) ? src.standingGrants : prev.standingGrants,
    proxyBaseUrl: proxyRaw || null
  };
  if (!next.signedIn) {
    resetSignedOutFields(next);
    return next;
  }
  const prevCtx = authContextOf(prev);
  const nextCtx = authContextOf(next);
  if (prevCtx.signedIn && !sameAuthContext(prevCtx, nextCtx)) {
    resetContextSwitchCaches(next);
    if (!sameAuthContext(prevCtx, nextCtx, { checkSpace: false })) {
      resetAccountSwitchCaches(next);
    }
  }
  return next;
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/cloud-store.js
var AUTH_OVERRIDE_METHODS = /* @__PURE__ */ new Set(["setServer", "signInPassword", "signOut"]);
function extractResultErrorMessage(method, result) {
  const rawMsg = typeof result?.error === "string" ? result.error : result?.error?.message || `${method} failed`;
  return formatCloudErrorMessage(rawMsg);
}
function formatFailureText(method, res, err) {
  if (err !== void 0) {
    return formatCloudErrorMessage(err) || `${method} failed`;
  }
  return extractResultErrorMessage(method, res) || `${method} failed`;
}
function isFailedBridgeResult(result) {
  return Boolean(result && typeof result === "object" && result.ok === false);
}
function createCloudStore(options = {}) {
  const bridge = resolveCloudBridge(options.cloudApi);
  let state = {
    ...createEmptyCloudState(),
    available: Boolean(bridge)
  };
  const listeners = /* @__PURE__ */ new Set();
  let offStateChanged = null;
  let started = false;
  let disposed = false;
  let refreshGen = 0;
  let billingGen = 0;
  let redeemGen = 0;
  let sandboxConfigGen = 0;
  let linkedServersGen = 0;
  let linkedServersActionGen = 0;
  let oauthPhase = "idle";
  let authOpGen = 0;
  let pendingBridgeCalls = 0;
  const createTargetOverrides = [];
  const computeBusy = () => pendingBridgeCalls > 0 || oauthPhase === "starting" || oauthPhase === "cancelling";
  const emit = () => {
    for (const listener of [...listeners]) {
      listener();
    }
  };
  const setState = (updater) => {
    if (disposed) return;
    const next = updater(state);
    if (next === state) return;
    state = next;
    emit();
  };
  const getSnapshot = () => state;
  const subscribe = (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const bumpScopedEpochs = () => {
    billingGen += 1;
    redeemGen += 1;
    sandboxConfigGen += 1;
    linkedServersGen += 1;
    linkedServersActionGen += 1;
  };
  const applySignedInResponses = (base, devRes, credRes, billRes, linkedRes) => {
    let updated = base;
    if (devRes) {
      const { localDevices, serverDevices, merged } = mergeDevicesResponse(devRes);
      updated = { ...updated, localDevices, serverDevices, devices: merged };
      if (updated.executionTarget === "cloud-local-target" && updated.targetDeviceId) {
        if (!isRoutableRemoteDevice(updated, updated.targetDeviceId)) {
          updated = { ...updated, executionTarget: "local", targetDeviceId: "" };
        }
      }
    }
    if (credRes) {
      const items = credRes.items || credRes.credentials || (Array.isArray(credRes) ? credRes : null);
      if (Array.isArray(items)) updated = { ...updated, syncedCredentials: items };
      if (credRes.routingPolicy) updated = { ...updated, routingPolicy: credRes.routingPolicy };
    }
    const normalizedLinked = normalizeLinkedServersPayload(linkedRes);
    if (normalizedLinked) {
      updated = {
        ...updated,
        linkedServers: normalizedLinked.servers,
        linkedServersEnabled: normalizedLinked.enabled,
        linkedServersCached: normalizedLinked.cached,
        linkedServersIssuer: normalizedLinked.oidcIssuer
      };
    }
    const normalizedBill = normalizeBillingSummary(billRes);
    return normalizedBill ? { ...updated, billingSummary: normalizedBill } : updated;
  };
  const syncExternalSnapshot = (raw) => {
    if (disposed) return state;
    const prevCtx = authContextOf(state);
    const merged = mergeCloudState(state, raw);
    if (merged === state) return state;
    if (!sameAuthContext(prevCtx, authContextOf(merged))) {
      bumpScopedEpochs();
    }
    if (oauthPhase === "cancelling") {
      const held = {
        ...merged,
        signInPending: state.signInPending,
        authorizeUrl: state.authorizeUrl,
        busy: computeBusy()
      };
      setState(() => held);
      return held;
    }
    if (merged.signInPending && (oauthPhase === "starting" || oauthPhase === "idle")) {
      oauthPhase = "waiting";
    } else if (!merged.signInPending && oauthPhase === "waiting") {
      oauthPhase = "idle";
    }
    const synced = { ...merged, busy: computeBusy() };
    setState(() => synced);
    return synced;
  };
  const refreshDetails = async () => {
    if (!bridge || disposed) return state;
    const gen = ++refreshGen;
    try {
      const nextRaw = await bridge.getState();
      if (disposed || gen !== refreshGen) return state;
      const immediateState = syncExternalSnapshot(nextRaw);
      const detailCtx = authContextOf(immediateState);
      if (immediateState.signedIn) {
        const arg = immediateState.activeSpaceId ? { spaceId: immediateState.activeSpaceId } : void 0;
        const call = (fn) => typeof fn === "function" ? fn(arg).catch(() => null) : null;
        const callNoArg = (fn) => typeof fn === "function" ? fn().catch(() => null) : null;
        const bGen = ++billingGen;
        const lGen = ++linkedServersGen;
        const linkedPromise = callNoArg(bridge.listLinkedServers);
        const [devRes, credRes, billRes] = await Promise.all([
          call(bridge.listDevices),
          call(bridge.listSyncedCredentials),
          call(bridge.getBillingSummary)
        ]);
        if (disposed || gen !== refreshGen || !sameAuthContext(detailCtx, authContextOf(state))) return state;
        const effectiveBillRes = bGen === billingGen ? billRes : null;
        const linkedPending = /* @__PURE__ */ Symbol("linked-pending");
        const settledLinked = await Promise.race([linkedPromise, Promise.resolve(linkedPending)]);
        if (settledLinked !== linkedPending) {
          const effectiveLinkedRes = lGen === linkedServersGen ? settledLinked : null;
          setState((prev) => applySignedInResponses(prev, devRes, credRes, effectiveBillRes, effectiveLinkedRes));
        } else {
          setState((prev) => applySignedInResponses(prev, devRes, credRes, effectiveBillRes, null));
          if (linkedPromise && typeof linkedPromise.then === "function") {
            void linkedPromise.then((linkedRes) => {
              if (disposed || lGen !== linkedServersGen || !sameAuthContext(detailCtx, authContextOf(state), { checkSpace: false })) {
                return;
              }
              setState((prev) => applySignedInResponses(prev, null, null, null, linkedRes));
            });
          }
        }
      } else if (typeof bridge.listAuthProviders === "function") {
        const opts = immediateState.serverOrigin ? { serverOrigin: immediateState.serverOrigin } : void 0;
        const provRes = await bridge.listAuthProviders(opts).catch(() => null);
        if (disposed || gen !== refreshGen || !sameAuthContext(detailCtx, authContextOf(state), { checkSpace: false })) return state;
        if (provRes) {
          setState((prev) => ({ ...prev, authProviders: extractAuthProviders(provRes) }));
        }
      }
      return state;
    } catch (err) {
      if (disposed || gen !== refreshGen) return state;
      const message = formatCloudErrorMessage(err);
      setState((prev) => ({ ...prev, error: message }));
      return state;
    }
  };
  const runBridgeCall = async (method, args = [], onSuccess, onFailure, callOpts = {}) => {
    if (disposed || !bridge || typeof bridge[method] !== "function") {
      return { ok: false, error: `${method} unavailable` };
    }
    const startCtx = authContextOf(state);
    const requireSameSession = Boolean(callOpts.requireSameSession);
    const requireSameSpace = Boolean(callOpts.requireSameSpace);
    const isStaleCall = () => {
      if (typeof callOpts.isCurrentEpoch === "function" && !callOpts.isCurrentEpoch()) return true;
      if (requireSameSession && !sameAuthContext(startCtx, authContextOf(state), { checkSpace: requireSameSpace })) {
        return true;
      }
      return false;
    };
    if (AUTH_OVERRIDE_METHODS.has(method)) {
      authOpGen += 1;
      if (oauthPhase !== "cancelling") oauthPhase = "idle";
    }
    pendingBridgeCalls += 1;
    setState((prev) => ({ ...prev, busy: computeBusy(), error: "", notice: "" }));
    let outcome = { ok: false, error: `${method} failed` };
    let nextError = null;
    let stale = false;
    try {
      const result = await bridge[method](...args);
      if (disposed) return { ok: false, error: "store disposed" };
      if (isStaleCall()) {
        stale = true;
        return { ok: false, stale: true, error: "" };
      }
      if (isFailedBridgeResult(result)) {
        nextError = extractResultErrorMessage(method, result);
        outcome = { ok: false, error: nextError, raw: result };
      } else {
        if (onSuccess) onSuccess(result);
        await refreshDetails();
        if (disposed) return { ok: false, error: "store disposed" };
        if (isStaleCall()) {
          stale = true;
          return { ok: false, stale: true, error: "" };
        }
        outcome = result == null ? { ok: true } : { ok: true, result };
      }
    } catch (err) {
      if (disposed) return { ok: false, error: "store disposed" };
      if (isStaleCall()) {
        stale = true;
        return { ok: false, stale: true, error: "" };
      }
      nextError = formatCloudErrorMessage(err);
      outcome = { ok: false, error: nextError };
    } finally {
      pendingBridgeCalls = Math.max(0, pendingBridgeCalls - 1);
      if (!disposed && stale) {
        setState((prev) => ({ ...prev, busy: computeBusy() }));
      }
    }
    if (disposed) return { ok: false, error: "store disposed" };
    if (stale) return { ok: false, stale: true, error: "" };
    if (nextError && onFailure) onFailure(nextError);
    setState((prev) => ({
      ...prev,
      busy: computeBusy(),
      ...nextError !== null ? { error: nextError } : {}
    }));
    return outcome;
  };
  const applyOAuthFailure = (message, rawResult) => {
    if (oauthPhase === "cancelling" && !message) {
      return { ok: false, cancelled: true };
    }
    oauthPhase = "idle";
    setState((prev) => ({
      ...prev,
      busy: computeBusy(),
      signInPending: false,
      authorizeUrl: null,
      ...message ? { error: message } : {}
    }));
    if (rawResult !== void 0) {
      return { ok: false, error: message, raw: rawResult };
    }
    return message ? { ok: false, error: message } : { ok: false, cancelled: true };
  };
  const runOAuthSignIn = async (method, args = []) => {
    if (disposed || !bridge || typeof bridge[method] !== "function") {
      return { ok: false, error: `${method} unavailable` };
    }
    const opGen = ++authOpGen;
    oauthPhase = "starting";
    setState((prev) => ({ ...prev, busy: computeBusy(), error: "", notice: "" }));
    try {
      const result = await bridge[method](...args);
      if (disposed || opGen !== authOpGen) return { ok: false, cancelled: true };
      if (isFailedBridgeResult(result)) {
        return applyOAuthFailure(extractResultErrorMessage(method, result), result);
      }
      oauthPhase = "idle";
      await refreshDetails();
      if (opGen === authOpGen) {
        setState((prev) => ({ ...prev, busy: computeBusy() }));
      }
      return result == null ? { ok: true } : { ok: true, result };
    } catch (err) {
      if (disposed || opGen !== authOpGen) return { ok: false, cancelled: true };
      return applyOAuthFailure(formatCloudErrorMessage(err), void 0);
    }
  };
  const cancelSignIn = async () => {
    if (disposed) return { ok: false, error: "store disposed" };
    if (oauthPhase === "cancelling") return { ok: true };
    if (!bridge || typeof bridge.cancelSignIn !== "function") {
      authOpGen += 1;
      oauthPhase = "idle";
      setState((prev) => ({ ...prev, busy: computeBusy(), signInPending: false, authorizeUrl: null, error: "" }));
      await refreshDetails();
      return { ok: true };
    }
    const cancelGen = authOpGen;
    oauthPhase = "cancelling";
    setState((prev) => ({ ...prev, busy: computeBusy(), error: "", notice: "" }));
    let cancelRes = null;
    let cancelErr = (
      /** @type {unknown} */
      void 0
    );
    try {
      cancelRes = await bridge.cancelSignIn();
    } catch (err) {
      cancelErr = err;
    }
    if (disposed) return { ok: false, error: "store disposed" };
    if (authOpGen !== cancelGen) {
      if (oauthPhase === "cancelling") oauthPhase = "idle";
      return cancelErr !== void 0 || cancelRes?.ok === false ? { ok: false, error: formatFailureText("cancelSignIn", cancelRes, cancelErr) } : { ok: true };
    }
    if (cancelErr !== void 0 || cancelRes?.ok === false) {
      const message = formatFailureText("cancelSignIn", cancelRes, cancelErr);
      oauthPhase = state.signInPending ? "waiting" : "idle";
      setState((prev) => ({ ...prev, busy: computeBusy(), error: message }));
      await refreshDetails();
      return { ok: false, error: message };
    }
    authOpGen += 1;
    oauthPhase = "idle";
    setState((prev) => ({ ...prev, busy: computeBusy(), signInPending: false, authorizeUrl: null, error: "" }));
    await refreshDetails();
    return { ok: true };
  };
  const listAuthProviders = async (opts) => {
    if (disposed || !bridge || typeof bridge.listAuthProviders !== "function") {
      return { ok: false, providers: [] };
    }
    try {
      const res = await bridge.listAuthProviders(opts);
      if (disposed) return { ok: false, providers: [] };
      const providers = extractAuthProviders(res);
      setState((prev) => ({ ...prev, authProviders: providers }));
      return { ok: true, providers };
    } catch {
      return { ok: false, providers: state.authProviders || [] };
    }
  };
  const listLinkedServers = async () => {
    if (disposed || !bridge || typeof bridge.listLinkedServers !== "function") {
      return { ok: false, error: "listLinkedServers unavailable" };
    }
    const reqId = ++linkedServersGen;
    const startCtx = authContextOf(state);
    try {
      const res = await bridge.listLinkedServers();
      if (disposed) return { ok: false, error: "store disposed" };
      if (reqId !== linkedServersGen || !sameAuthContext(startCtx, authContextOf(state), { checkSpace: false })) {
        return { ok: false, stale: true, error: "" };
      }
      const parsed = normalizeLinkedServersPayload(res);
      if (!parsed) {
        return { ok: false, error: extractResultErrorMessage("listLinkedServers", res) };
      }
      setState((prev) => ({
        ...prev,
        linkedServers: parsed.servers,
        linkedServersEnabled: parsed.enabled,
        linkedServersCached: parsed.cached,
        linkedServersIssuer: parsed.oidcIssuer
      }));
      return { ok: true, ...parsed };
    } catch (err) {
      return { ok: false, error: formatCloudErrorMessage(err) };
    }
  };
  const applyLinkedSecretReceipt = (res) => {
    const server = normalizeLinkedServerEntry(res?.server);
    if (!server) return;
    linkedServersGen += 1;
    const snippet = typeof res?.oidcEnvSnippet === "string" ? res.oidcEnvSnippet : "";
    const secret = typeof res?.oidcClientSecret === "string" ? res.oidcClientSecret : "";
    const issuer = typeof res?.oidcIssuer === "string" ? res.oidcIssuer : "";
    setState((prev) => ({
      ...prev,
      linkedServers: [...(prev.linkedServers || []).filter((s) => s.id !== server.id), server],
      ...issuer ? { linkedServersIssuer: issuer } : {},
      lastLinkedServerSecret: secret || snippet ? { server, oidcClientSecret: secret, oidcIssuer: issuer, oidcEnvSnippet: snippet } : prev.lastLinkedServerSecret
    }));
  };
  const getBillingSummary = async (opts) => {
    if (disposed || !bridge || typeof bridge.getBillingSummary !== "function") {
      return { ok: false, error: "getBillingSummary unavailable" };
    }
    const reqId = ++billingGen;
    const startCtx = authContextOf(state);
    const effectiveOpts = opts?.spaceId ? opts : startCtx.activeSpaceId ? { ...opts || {}, spaceId: startCtx.activeSpaceId } : opts;
    const requestedSpaceId = typeof effectiveOpts?.spaceId === "string" ? effectiveOpts.spaceId.trim() : "";
    const isStaleBilling = () => {
      if (reqId !== billingGen) return true;
      const curCtx = authContextOf(state);
      if (!sameAuthContext(startCtx, curCtx, { checkSpace: false })) return true;
      if (requestedSpaceId && curCtx.activeSpaceId && requestedSpaceId !== curCtx.activeSpaceId) return true;
      return false;
    };
    try {
      const res = await bridge.getBillingSummary(effectiveOpts);
      if (disposed) return { ok: false, error: "store disposed" };
      if (isStaleBilling()) return { ok: false, stale: true, error: "" };
      const summary = normalizeBillingSummary(res);
      if (!summary) {
        const message = typeof res?.error === "string" ? res.error : res?.error?.message || "getBillingSummary failed";
        return { ok: false, error: message };
      }
      setState((prev) => ({ ...prev, billingSummary: summary }));
      return { ok: true, summary };
    } catch (err) {
      if (isStaleBilling()) return { ok: false, stale: true, error: "" };
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };
  const start = async () => {
    if (started || disposed || !bridge) return state;
    started = true;
    if (typeof bridge.onStateChanged === "function") {
      const unsub = bridge.onStateChanged((nextRaw) => {
        if (disposed) return;
        syncExternalSnapshot(nextRaw);
        void refreshDetails();
      });
      offStateChanged = typeof unsub === "function" ? unsub : null;
    }
    return refreshDetails();
  };
  const dispose = () => {
    disposed = true;
    refreshGen += 1;
    bumpScopedEpochs();
    authOpGen += 1;
    oauthPhase = "idle";
    pendingBridgeCalls = 0;
    started = false;
    if (offStateChanged) {
      offStateChanged();
      offStateChanged = null;
    }
    listeners.clear();
  };
  const setExecutionTarget = (target, opts) => {
    const normalized = normalizeExecutionTarget(target);
    setState((prev) => {
      const hasDevice = opts && Object.prototype.hasOwnProperty.call(opts, "targetDeviceId");
      const nextDeviceId = hasDevice ? String(opts.targetDeviceId || "").trim() : normalized === "cloud-local-target" ? prev.targetDeviceId || "" : "";
      if (normalized === "cloud-local-target" && nextDeviceId && !isRoutableRemoteDevice(prev, nextDeviceId)) {
        return {
          ...prev,
          executionTarget: "local",
          targetDeviceId: ""
        };
      }
      return {
        ...prev,
        executionTarget: normalized,
        targetDeviceId: normalized === "cloud-local-target" ? nextDeviceId : ""
      };
    });
  };
  const recordSessionTarget = (sessionId, mode, meta = {}) => {
    if (!sessionId) return;
    setState((prev) => ({
      ...prev,
      sessionTargets: { ...prev.sessionTargets, [sessionId]: mode },
      sessionTargetMeta: {
        ...prev.sessionTargetMeta || {},
        [sessionId]: {
          mode,
          spaceId: String(meta?.spaceId || "").trim(),
          deviceId: String(meta?.deviceId || "").trim()
        }
      }
    }));
  };
  const runWithCreateTarget = async (target, fn) => {
    const entry = { target };
    createTargetOverrides.push(entry);
    try {
      return await fn();
    } finally {
      const idx = createTargetOverrides.lastIndexOf(entry);
      if (idx >= 0) createTargetOverrides.splice(idx, 1);
    }
  };
  const matchCreateTargetOverride = (ctx) => {
    for (let i = createTargetOverrides.length - 1; i >= 0; i -= 1) {
      const candidate = createTargetOverrides[i]?.target;
      if (!candidate) continue;
      if (candidate.endpoint && candidate.endpoint !== ctx?.endpoint) continue;
      if (candidate.path !== void 0 && candidate.path !== ctx?.args?.path) continue;
      return candidate;
    }
    return null;
  };
  const clearFeedback = () => setState((prev) => ({ ...prev, error: "", notice: "" }));
  return {
    isAvailable: () => Boolean(bridge),
    getSnapshot,
    subscribe,
    start,
    dispose,
    refreshDetails,
    clearFeedback,
    setExecutionTarget,
    recordSessionTarget,
    runWithCreateTarget,
    matchCreateTargetOverride,
    setServer: (payload) => runBridgeCall("setServer", [payload], (res) => {
      if (res && typeof res === "object") syncExternalSnapshot(res);
    }),
    listAuthProviders,
    signInOAuth: (opts) => runOAuthSignIn("signInOAuth", opts ? [opts] : []),
    cancelSignIn,
    openExternalUrl: (rawUrl) => {
      if (typeof rawUrl !== "string") return;
      const target = rawUrl.trim();
      if (!/^https?:\/\//i.test(target)) return;
      const win = typeof globalThis !== "undefined" ? (
        /** @type {any} */
        globalThis.window || globalThis
      ) : null;
      if (typeof win?.shell?.openExternal === "function") {
        void win.shell.openExternal(target).catch(() => {
        });
        return;
      }
      win?.open?.(target, "_blank", "noopener,noreferrer");
    },
    signInExternalOAuth: (payload) => runOAuthSignIn("signInExternalOAuth", [payload]),
    signInPassword: (payload) => runBridgeCall("signInPassword", [payload]),
    signOut: () => runBridgeCall("signOut", [], () => {
      syncExternalSnapshot({
        signedIn: false,
        user: null,
        activeSpaceId: "",
        spaces: [],
        deviceState: normalizeDeviceState("signed-out"),
        proxyBaseUrl: null
      });
    }),
    confirmForeignDevice: (payload) => runBridgeCall("confirmForeignDevice", [payload]),
    listDevices: (opts) => runBridgeCall("listDevices", opts ? [opts] : []),
    revokeDevice: (payload) => runBridgeCall("revokeDevice", [{
      deviceId: payload.deviceId,
      reason: payload.reason === "second-factor" ? "second-factor" : "revoked"
    }]),
    setTrustMode: (payload) => runBridgeCall("setTrustMode", [payload], (res) => {
      if (res?.trustMode) setState((prev) => ({ ...prev, trustMode: normalizeTrustMode(res.trustMode, prev.trustMode) }));
    }),
    grantStanding: (payload) => runBridgeCall("grantStanding", [payload]),
    revokeStanding: (payload) => runBridgeCall("revokeStanding", [payload]),
    listSyncedCredentials: (opts) => runBridgeCall("listSyncedCredentials", opts ? [opts] : []),
    setCredentialSync: (payload) => runBridgeCall("setCredentialSync", [{ ...payload, revokeUpstream: false }]),
    setModelRouting: (payload) => runBridgeCall("setModelRouting", [payload], (res) => {
      const nextPolicy = res?.tierOrder ? res : payload?.policy;
      if (nextPolicy) setState((prev) => ({ ...prev, routingPolicy: nextPolicy }));
    }),
    getBillingSummary,
    listLinkedServers,
    createLinkedServer: (payload) => {
      const reqId = ++linkedServersActionGen;
      return runBridgeCall("createLinkedServer", [payload], applyLinkedSecretReceipt, void 0, {
        requireSameSession: true,
        requireSameSpace: false,
        isCurrentEpoch: () => reqId === linkedServersActionGen
      });
    },
    updateLinkedServer: (payload) => {
      const reqId = ++linkedServersActionGen;
      return runBridgeCall("updateLinkedServer", [payload], (res) => {
        const server = normalizeLinkedServerEntry(res?.server);
        if (!server) return;
        linkedServersGen += 1;
        setState((prev) => ({
          ...prev,
          linkedServers: (prev.linkedServers || []).map((s) => s.id === server.id ? server : s)
        }));
      }, void 0, {
        requireSameSession: true,
        requireSameSpace: false,
        isCurrentEpoch: () => reqId === linkedServersActionGen
      });
    },
    rotateLinkedServerSecret: (payload) => {
      const reqId = ++linkedServersActionGen;
      return runBridgeCall("rotateLinkedServerSecret", [payload], applyLinkedSecretReceipt, void 0, {
        requireSameSession: true,
        requireSameSpace: false,
        isCurrentEpoch: () => reqId === linkedServersActionGen
      });
    },
    deleteLinkedServer: (payload) => {
      const reqId = ++linkedServersActionGen;
      return runBridgeCall("deleteLinkedServer", [payload], () => {
        const deletedId = String(payload?.id || "");
        linkedServersGen += 1;
        setState((prev) => ({
          ...prev,
          linkedServers: (prev.linkedServers || []).filter((s) => s.id !== deletedId),
          lastLinkedServerSecret: prev.lastLinkedServerSecret?.server?.id === deletedId ? null : prev.lastLinkedServerSecret
        }));
      }, void 0, {
        requireSameSession: true,
        requireSameSpace: false,
        isCurrentEpoch: () => reqId === linkedServersActionGen
      });
    },
    switchLinkedServer: (payload) => {
      setState((prev) => prev.lastLinkedServerSecret ? { ...prev, lastLinkedServerSecret: null } : prev);
      return runOAuthSignIn("switchLinkedServer", [payload]);
    },
    dismissLinkedServerSecret: () => setState((prev) => ({ ...prev, lastLinkedServerSecret: null })),
    redeemSubscriptionCode: (payload) => {
      const reqId = ++redeemGen;
      const normalized = typeof payload === "string" ? { code: payload.trim().toUpperCase() } : {
        code: String(payload?.code || "").trim().toUpperCase(),
        ...typeof payload?.spaceId === "string" && payload.spaceId.trim() ? { spaceId: payload.spaceId.trim() } : {}
      };
      return runBridgeCall("redeemSubscriptionCode", [normalized], (res) => {
        const sub = normalizeSubscriptionSummary(res?.subscription);
        if (!sub) return;
        billingGen += 1;
        setState((prev) => {
          const activeSpaceId = typeof prev.activeSpaceId === "string" ? prev.activeSpaceId.trim() : "";
          const currentUserId = String(prev?.user?.id || prev?.user?.userId || "").trim();
          const activeSpace = (prev.spaces || []).find((sp) => (sp?.spaceId || sp?.id) === activeSpaceId) || null;
          const ownerUserId = typeof activeSpace?.ownerUserId === "string" ? activeSpace.ownerUserId.trim() : "";
          const appliesToActiveSpace = !activeSpaceId || normalized.spaceId && normalized.spaceId === activeSpaceId || Boolean(ownerUserId && currentUserId && ownerUserId === currentUserId);
          if (!appliesToActiveSpace) return prev;
          return {
            ...prev,
            billingSummary: prev.billingSummary ? { ...prev.billingSummary, subscription: sub } : {
              loaded: true,
              balanceCents: 0,
              currency: "USD",
              quotaLimitCents: null,
              usedThisPeriodCents: 0,
              status: "active",
              subscription: sub,
              ledger: []
            }
          };
        });
      }, void 0, {
        requireSameSession: true,
        requireSameSpace: Boolean(normalized.spaceId),
        isCurrentEpoch: () => reqId === redeemGen
      });
    },
    setSpaceSandboxConfig: (payload) => {
      const reqId = ++sandboxConfigGen;
      return runBridgeCall("setSpaceSandboxConfig", [payload], (res) => {
        const nextSpace = res?.space && typeof res.space === "object" ? normalizeSpaceEntry(res.space) : null;
        const targetId = res?.spaceId || nextSpace?.id || nextSpace?.spaceId || payload?.spaceId;
        const nextSize = res?.sandboxMachineSize || nextSpace?.sandboxMachineSize || payload?.machineSize;
        if (targetId && (nextSize === "s_1c2g" || nextSize === "m_2c4g")) {
          setState((prev) => ({
            ...prev,
            spaces: (prev.spaces || []).map((sp) => {
              const id = sp?.spaceId || sp?.id;
              return id === targetId ? normalizeSpaceEntry({ ...sp, ...nextSpace || {}, sandboxMachineSize: nextSize }) : sp;
            })
          }));
        }
      }, void 0, {
        requireSameSession: true,
        requireSameSpace: true,
        isCurrentEpoch: () => reqId === sandboxConfigGen
      });
    },
    handoffToLocal: (payload) => runBridgeCall("handoffToLocal", [payload], () => {
      setState((prev) => ({ ...prev, notice: "handoff-local-ok" }));
    }),
    handoffToCloud: (payload) => runBridgeCall("handoffToCloud", [payload], () => {
      setState((prev) => ({ ...prev, notice: "handoff-cloud-ok" }));
    }),
    exportSessionToCloud: (payload) => runBridgeCall("exportSessionToCloud", [payload], (res) => {
      setState((prev) => ({
        ...prev,
        notice: "bundle-export-ok",
        lastBundleMigration: { direction: "export", ok: true, ...res && typeof res === "object" ? res : {} }
      }));
    }, (error) => {
      setState((prev) => ({
        ...prev,
        lastBundleMigration: { direction: "export", ok: false, error }
      }));
    }),
    importSessionFromCloud: (payload) => runBridgeCall("importSessionFromCloud", [payload], (res) => {
      setState((prev) => ({
        ...prev,
        notice: "bundle-import-ok",
        lastBundleMigration: { direction: "import", ok: true, ...res && typeof res === "object" ? res : {} }
      }));
    }, (error) => {
      setState((prev) => ({
        ...prev,
        lastBundleMigration: { direction: "import", ok: false, error }
      }));
    })
  };
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/deepseek-account-store.js
var ACTIVE_ATTEMPT_PHASES = /* @__PURE__ */ new Set(["initializing", "waiting-browser", "exchanging", "committing"]);
function createEmptyDeepSeekState() {
  return {
    available: false,
    signedIn: false,
    signingIn: false,
    failed: false,
    phase: null,
    attemptId: null,
    authorizeUrl: null,
    links: { usageUrl: "", topUpUrl: "" },
    profile: null,
    balance: null,
    avatar: null,
    busy: false,
    error: ""
  };
}
function defaultDesktopFlag() {
  const g = typeof globalThis !== "undefined" ? (
    /** @type {any} */
    globalThis
  ) : {};
  const shell = g.shell;
  return "dshDesktop" in g || typeof shell?.getConfig === "function" && typeof shell?.saveConfig === "function";
}
function defaultCallbackOrigin(desktop) {
  const g = typeof globalThis !== "undefined" ? (
    /** @type {any} */
    globalThis
  ) : {};
  const streamBase = g.__DSH_TRANSPORT__?.streamBaseUrl;
  if (desktop && typeof streamBase === "string" && streamBase) {
    try {
      return new URL(streamBase).origin;
    } catch {
    }
  }
  return g.location?.origin || "http://127.0.0.1";
}
function defaultClientMeta(accountUi, locale) {
  if (typeof accountUi?.clientMetadata === "function") {
    return accountUi.clientMetadata(locale);
  }
  return {
    version: "0.0.0",
    locale,
    timezoneOffsetSeconds: -(/* @__PURE__ */ new Date()).getTimezoneOffset() * 60
  };
}
function normalizeDeepSeekBalance(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.status === "ready") {
    return {
      wallets: Array.isArray(raw.value) ? raw.value : [],
      bonusWallets: Array.isArray(raw.bonusWallets) ? raw.bonusWallets : []
    };
  }
  if (Array.isArray(raw.wallets) || Array.isArray(raw.bonusWallets)) {
    return {
      wallets: Array.isArray(raw.wallets) ? raw.wallets : [],
      bonusWallets: Array.isArray(raw.bonusWallets) ? raw.bonusWallets : []
    };
  }
  return null;
}
function safeRead(getter) {
  try {
    return getter();
  } catch {
    return null;
  }
}
function createDeepSeekAccountStore(options = {}) {
  const ctx = options.ctx || null;
  const listeners = /* @__PURE__ */ new Set();
  let state = createEmptyDeepSeekState();
  let disposed = false;
  let detailsGen = 0;
  let lastLoadedUrl = "";
  let activeImage = null;
  let pollTimer = null;
  let injectedAccountUi = null;
  let injectedRemoteAccount = null;
  let injectedTheme = null;
  const getAccountUi = () => injectedAccountUi || safeRead(() => typeof ctx?.get === "function" ? ctx.get("accountUi") : null);
  const getRemoteAccount = () => injectedRemoteAccount || safeRead(() => typeof ctx?.get === "function" ? ctx.get("remote.account") : null) || safeRead(() => typeof ctx?.get === "function" ? ctx.get("remote")?.account : null);
  const getLocale = () => safeRead(() => typeof ctx?.locale?.getSnapshot === "function" ? ctx.locale.getSnapshot().active : typeof ctx?.locale?.current === "string" ? ctx.locale.current : "zh-CN") || "zh-CN";
  const getColorScheme = () => safeRead(() => (injectedTheme || ctx?.get?.("theme"))?.getTheme?.()?.active?.colorScheme) || "light";
  const emit = () => {
    for (const fn of [...listeners]) fn();
  };
  const setState = (updater) => {
    const next = typeof updater === "function" ? updater(state) : updater;
    if (next === state) return;
    state = next;
    emit();
  };
  const detachImage = () => {
    if (activeImage) {
      activeImage.onload = null;
      activeImage.onerror = null;
      activeImage = null;
    }
  };
  const loadAvatarUrl = (url) => {
    const clean = typeof url === "string" && url.trim() ? url.trim() : "";
    if (!clean) {
      lastLoadedUrl = "";
      detachImage();
      setState((prev) => ({ ...prev, avatar: null }));
      return;
    }
    if (lastLoadedUrl === clean && state.avatar?.url === clean) return;
    lastLoadedUrl = clean;
    detachImage();
    const ImageCtor = typeof globalThis !== "undefined" ? (
      /** @type {any} */
      globalThis.Image
    ) : void 0;
    if (typeof ImageCtor !== "function") {
      setState((prev) => ({ ...prev, avatar: { url: clean, status: "ready" } }));
      return;
    }
    const img = new ImageCtor();
    activeImage = img;
    img.referrerPolicy = "no-referrer";
    setState((prev) => ({ ...prev, avatar: { url: clean, status: "loading" } }));
    img.onload = () => {
      if (activeImage !== img || disposed) return;
      setState((prev) => ({ ...prev, avatar: { url: clean, status: "ready" } }));
    };
    img.onerror = () => {
      if (activeImage !== img || disposed) return;
      setState((prev) => ({ ...prev, avatar: { url: clean, status: "failed" } }));
    };
    img.src = clean;
  };
  const syncFromAccountUi = (incomingSnap) => {
    const remoteAccount = getRemoteAccount();
    const accountUi = getAccountUi();
    const snap = incomingSnap || accountUi?.getSnapshot?.() || null;
    const available = Boolean(remoteAccount || accountUi);
    if (!snap) {
      setState((prev) => ({ ...prev, available }));
      return null;
    }
    const view = snap.view;
    const attempt = view?.attempt || null;
    const phase = typeof attempt?.phase === "string" ? attempt.phase : null;
    const signedIn = view?.status === "credential-stored";
    const signingIn = Boolean(phase && ACTIVE_ATTEMPT_PHASES.has(phase));
    const profileReady = snap.details?.profile?.status === "ready" ? snap.details.profile.value : null;
    const balanceReady = normalizeDeepSeekBalance(snap.details?.balance);
    const snapAvatar = snap.avatar && snap.avatar.url ? snap.avatar : null;
    if (!signedIn) {
      lastLoadedUrl = "";
      detachImage();
    } else if (snapAvatar) {
      lastLoadedUrl = snapAvatar.url;
    } else if (profileReady?.avatarUrl && !lastLoadedUrl) {
      loadAvatarUrl(profileReady.avatarUrl);
    }
    setState((prev) => ({
      ...prev,
      available,
      signedIn,
      signingIn,
      failed: Boolean(snap.failed),
      phase,
      attemptId: attempt?.id || null,
      authorizeUrl: typeof attempt?.authorizeUrl === "string" ? attempt.authorizeUrl : null,
      links: {
        usageUrl: typeof view?.links?.usageUrl === "string" ? view.links.usageUrl : "",
        topUpUrl: typeof view?.links?.topUpUrl === "string" ? view.links.topUpUrl : ""
      },
      profile: signedIn ? profileReady || prev.profile : null,
      balance: signedIn ? balanceReady || prev.balance : null,
      avatar: signedIn ? snapAvatar || prev.avatar : null
    }));
    return { view, signedIn, profileReady, balanceReady };
  };
  const fetchDetails = async () => {
    const remoteAccount = getRemoteAccount();
    const accountUi = getAccountUi();
    const synced = syncFromAccountUi();
    if (!synced?.signedIn || !remoteAccount) return;
    if (synced.profileReady && synced.balanceReady) return;
    const gen = ++detailsGen;
    const meta = defaultClientMeta(accountUi, getLocale());
    try {
      const [profRes, balRes] = await Promise.all([
        typeof remoteAccount.getProfile === "function" ? remoteAccount.getProfile(meta).catch(() => null) : null,
        typeof remoteAccount.getBalance === "function" ? remoteAccount.getBalance(meta).catch(() => null) : null
      ]);
      if (disposed || gen !== detailsGen) return;
      const profile = profRes?.ok && profRes.value?.status === "ready" ? profRes.value.value : null;
      const balance = balRes?.ok ? normalizeDeepSeekBalance(balRes.value) : null;
      setState((prev) => ({
        ...prev,
        profile: profile || prev.profile,
        balance: balance || prev.balance
      }));
      if (profile?.avatarUrl) {
        loadAvatarUrl(profile.avatarUrl);
      }
    } catch {
    }
  };
  const refresh = async () => {
    syncFromAccountUi();
    await fetchDetails();
  };
  const signIn = async () => {
    const remoteAccount = getRemoteAccount();
    const accountUi = getAccountUi();
    if (!remoteAccount || typeof remoteAccount.startSignIn !== "function") {
      setState((prev) => ({ ...prev, error: "\u5F53\u524D\u73AF\u5883\u672A\u542F\u7528 DeepSeek \u8D26\u53F7\u670D\u52A1" }));
      return { ok: false };
    }
    setState((prev) => ({ ...prev, busy: true, error: "" }));
    try {
      const desktop = defaultDesktopFlag();
      const origin = defaultCallbackOrigin(desktop);
      const meta = defaultClientMeta(accountUi, getLocale());
      const res = await remoteAccount.startSignIn(meta, origin, desktop ? "desktop" : "web");
      if (!res?.ok) {
        const msg = res?.error?.message || "\u53D1\u8D77 DeepSeek \u767B\u5F55\u5931\u8D25";
        setState((prev) => ({ ...prev, busy: false, error: msg }));
        return { ok: false, error: msg };
      }
      const attempt = res.value;
      if (!desktop && attempt?.authorizeUrl && typeof globalThis?.open === "function") {
        try {
          const authUrl = new URL(attempt.authorizeUrl);
          authUrl.searchParams.set("theme", getColorScheme() === "dark" ? "dark" : "light");
          globalThis.open(authUrl.toString(), "_blank", "noopener,noreferrer");
        } catch {
          globalThis.open(attempt.authorizeUrl, "_blank", "noopener,noreferrer");
        }
      }
      syncFromAccountUi();
      setState((prev) => ({ ...prev, busy: false }));
      return { ok: true, attempt };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setState((prev) => ({ ...prev, busy: false, error: msg }));
      return { ok: false, error: msg };
    }
  };
  const cancelSignIn = async () => {
    const remoteAccount = getRemoteAccount();
    const id = state.attemptId;
    if (!remoteAccount || !id || typeof remoteAccount.cancelSignIn !== "function") return { ok: true };
    setState((prev) => ({ ...prev, busy: true, error: "" }));
    try {
      await remoteAccount.cancelSignIn(id);
      syncFromAccountUi();
      setState((prev) => ({ ...prev, busy: false, signingIn: false }));
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setState((prev) => ({ ...prev, busy: false, error: msg }));
      return { ok: false, error: msg };
    }
  };
  const signOut = async () => {
    const remoteAccount = getRemoteAccount();
    const accountUi = getAccountUi();
    if (!remoteAccount || typeof remoteAccount.signOut !== "function") return { ok: false };
    setState((prev) => ({ ...prev, busy: true, error: "" }));
    try {
      const meta = defaultClientMeta(accountUi, getLocale());
      const res = await remoteAccount.signOut(meta);
      if (!res?.ok) {
        const msg = res?.error?.message || "\u9000\u51FA DeepSeek \u8D26\u53F7\u5931\u8D25";
        setState((prev) => ({ ...prev, busy: false, error: msg }));
        return { ok: false, error: msg };
      }
      lastLoadedUrl = "";
      detachImage();
      setState((prev) => ({
        ...prev,
        signedIn: false,
        profile: null,
        balance: null,
        avatar: null,
        busy: false
      }));
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setState((prev) => ({ ...prev, busy: false, error: msg }));
      return { ok: false, error: msg };
    }
  };
  const ensurePollTimer = () => {
    if (pollTimer || disposed || typeof setInterval !== "function") return;
    if (!getAccountUi() && !getRemoteAccount()) return;
    let ticks = 0;
    pollTimer = setInterval(() => {
      if (disposed || ++ticks > 120) {
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = null;
        return;
      }
      const curSnap = getAccountUi()?.getSnapshot?.();
      if (curSnap?.view?.status === "credential-stored" && !state.signedIn) {
        syncFromAccountUi(curSnap);
        void fetchDetails();
      } else if (curSnap?.details?.profile?.status === "ready" && !state.profile) {
        syncFromAccountUi(curSnap);
      }
    }, 1500);
    if (pollTimer?.unref) pollTimer.unref();
  };
  const start = () => {
    const cleanups = [];
    syncFromAccountUi();
    void fetchDetails();
    if (typeof ctx?.on === "function") {
      const off = ctx.on("account-ui/change", (snap) => {
        syncFromAccountUi(snap);
        void fetchDetails();
      });
      if (typeof off === "function") cleanups.push(off);
    }
    if (typeof ctx?.on === "function") {
      const offRefresh = ctx.on("account-ui/refresh", async () => {
        await refresh();
      });
      if (typeof offRefresh === "function") cleanups.push(offRefresh);
    }
    ensurePollTimer();
    return () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      for (const fn of cleanups) fn?.();
    };
  };
  const bindAccountUi = (svc) => {
    injectedAccountUi = svc || null;
    syncFromAccountUi();
    void fetchDetails();
    ensurePollTimer();
    return () => {
      if (injectedAccountUi === svc) injectedAccountUi = null;
      syncFromAccountUi();
    };
  };
  const bindRemoteAccount = (svc) => {
    injectedRemoteAccount = svc || null;
    syncFromAccountUi();
    void fetchDetails();
    ensurePollTimer();
    return () => {
      if (injectedRemoteAccount === svc) injectedRemoteAccount = null;
      syncFromAccountUi();
    };
  };
  const bindTheme = (svc) => {
    injectedTheme = svc || null;
    return () => {
      if (injectedTheme === svc) injectedTheme = null;
    };
  };
  const dispose = () => {
    disposed = true;
    detailsGen += 1;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    detachImage();
    listeners.clear();
  };
  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start,
    bindAccountUi,
    bindRemoteAccount,
    bindTheme,
    dispose,
    refresh,
    signIn,
    cancelSignIn,
    signOut,
    clearError: () => setState((prev) => prev.error ? { ...prev, error: "" } : prev),
    avatarFailed: () => {
      detachImage();
      setState((prev) => prev.avatar ? { ...prev, avatar: { ...prev.avatar, status: "failed" } } : prev);
    },
    openAuthorizeUrl: () => {
      const rawUrl = state.authorizeUrl;
      if (!rawUrl || typeof globalThis?.open !== "function") return;
      try {
        const u = new URL(rawUrl);
        u.searchParams.set("theme", getColorScheme() === "dark" ? "dark" : "light");
        globalThis.open(u.toString(), "_blank", "noopener,noreferrer");
      } catch {
        globalThis.open(rawUrl, "_blank", "noopener,noreferrer");
      }
    },
    openPlatformUrl: (kind) => {
      const url = kind === "top-up" ? state.links.topUpUrl : state.links.usageUrl;
      if (url && typeof globalThis?.open === "function") {
        globalThis.open(url, "_blank", "noopener,noreferrer");
      }
    }
  };
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/multiplexer-boot.js
var import_cloud_multiplexer = __toESM(require_cloud_multiplexer(), 1);

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/harness-rpc-backend.js
var nextIdCounter = 0;
function trimTrailingSlashes(url) {
  return String(url || "").replace(/\/+$/, "");
}
function nextCorrelationId() {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  nextIdCounter += 1;
  return `wisle-${Date.now()}-${nextIdCounter}`;
}
function createMarkedStreamError(message, marker) {
  const err = (
    /** @type {Error & { code?: string, details?: any, dshRemoteStreamFailure?: any }} */
    new Error(message)
  );
  err.code = marker.kind === "remote" ? marker.code : "gateway/carrier-lost";
  if (marker.kind === "remote") err.details = marker.details;
  err.dshRemoteStreamFailure = marker;
  return err;
}
function extractAbortSignal(signalOrOpts) {
  if (!signalOrOpts || typeof signalOrOpts !== "object") return void 0;
  const obj = (
    /** @type {any} */
    signalOrOpts
  );
  if (typeof obj.aborted === "boolean" && typeof obj.addEventListener === "function") {
    return (
      /** @type {AbortSignal} */
      obj
    );
  }
  if (obj.signal && typeof obj.signal.aborted === "boolean") {
    return obj.signal;
  }
  return void 0;
}
function resolveRemoteMuxWsUrl(baseUrl, channel = "/api", locationObj) {
  const root = trimTrailingSlashes(baseUrl);
  const cleanChannel = `/${trimTrailingSlashes(String(channel || "/api")).replace(/^\/+/, "")}`;
  if (root) {
    const target = `${root}${cleanChannel}/remote.mux`;
    const parsed = new URL(target, "http://127.0.0.1");
    parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    return parsed.toString();
  }
  const win = typeof globalThis !== "undefined" ? (
    /** @type {any} */
    globalThis.window
  ) : null;
  const loc = locationObj || win?.location || globalThis.location;
  if (loc && typeof loc.host === "string" && loc.host) {
    const wsProto = loc.protocol === "https:" ? "wss:" : "ws:";
    return `${wsProto}//${loc.host}${cleanChannel}/remote.mux`;
  }
  return `ws://127.0.0.1${cleanChannel}/remote.mux`;
}
function createStreamInbox() {
  const entries = [];
  let waiter = null;
  let closed = false;
  const wake = () => {
    const fn = waiter;
    waiter = null;
    if (fn) fn();
  };
  return {
    pushItem(value) {
      if (closed) return;
      entries.push({ kind: "item", value });
      wake();
    },
    end() {
      if (closed) return;
      closed = true;
      entries.push({ kind: "end" });
      wake();
    },
    fail(error) {
      if (closed) return;
      closed = true;
      entries.push({ kind: "error", error });
      wake();
    },
    async next() {
      while (entries.length === 0) {
        await new Promise((resolve) => {
          waiter = () => resolve(void 0);
        });
      }
      return entries.shift();
    }
  };
}
function handleServerMuxFrame(text, streams) {
  if (typeof text !== "string") {
    throw createMarkedStreamError("api gateway: Remote stream WebSocket requires text messages", { kind: "carrier" });
  }
  const frame = JSON.parse(text);
  const stream = frame && typeof frame === "object" ? streams.get(frame.streamId) : null;
  if (!stream) return;
  if (frame.type === "item") {
    stream.inbox.pushItem(frame.value);
    return;
  }
  stream.stopPump?.();
  if (frame.type === "end") {
    stream.inbox.end();
    return;
  }
  if (frame.type === "error") {
    const errObj = frame.error && typeof frame.error === "object" ? frame.error : {};
    const msg = typeof errObj.message === "string" ? errObj.message : "Remote stream error";
    const code = typeof errObj.code === "string" ? errObj.code : "gateway/internal";
    const details = errObj.details && typeof errObj.details === "object" ? errObj.details : {};
    stream.inbox.fail(createMarkedStreamError(msg, { kind: "remote", code, details }));
  }
}
function pumpStreamUplink(socket, streamId, uplink, signal, inbox) {
  let stopping = false;
  const iterator = uplink[Symbol.asyncIterator]();
  const stop = () => {
    stopping = true;
    void iterator.return?.().catch(() => void 0);
  };
  const onAbort = () => stop();
  signal?.addEventListener?.("abort", onAbort, { once: true });
  const done = (async () => {
    try {
      while (!stopping && !signal?.aborted && socket.readyState === 1) {
        const next = await iterator.next();
        if (stopping || signal?.aborted || socket.readyState !== 1) return;
        if (next.done) {
          socket.send(JSON.stringify({ type: "end", streamId }));
          return;
        }
        socket.send(JSON.stringify({ type: "item", streamId, value: next.value }));
      }
    } catch (error) {
      inbox.fail(error);
    } finally {
      signal?.removeEventListener?.("abort", onAbort);
    }
  })();
  return { stop, done };
}
function createRemoteMuxSocketClient({ wsUrl, protocols, wsFactory }) {
  let activeSocket = null;
  let connectingPromise = null;
  let disposed = false;
  const streams = /* @__PURE__ */ new Map();
  const failAllStreams = (error) => {
    for (const stream of streams.values()) {
      stream.stopPump?.();
      stream.inbox.fail(error);
    }
    streams.clear();
  };
  const openPhysicalSocket = () => {
    const createWs = typeof wsFactory === "function" ? wsFactory : (url, protos) => {
      const WsCtor = globalThis.WebSocket;
      if (typeof WsCtor !== "function") throw new Error("WebSocket is unavailable");
      return Array.isArray(protos) && protos.length > 0 ? new WsCtor(url, protos) : new WsCtor(url);
    };
    const socket = createWs(wsUrl, protocols);
    return new Promise((resolve, reject) => {
      let settled = false;
      const dropSocket = (msg) => {
        const carrierErr = createMarkedStreamError(msg, { kind: "carrier" });
        if (activeSocket === socket) {
          activeSocket = null;
          failAllStreams(carrierErr);
        }
        if (!settled) {
          settled = true;
          reject(carrierErr);
        }
      };
      const onOpen = () => {
        settled = true;
        activeSocket = socket;
        resolve(socket);
      };
      const onMessage = (event) => {
        try {
          handleServerMuxFrame(event?.data, streams);
        } catch (err) {
          const carrierErr = createMarkedStreamError("api gateway: invalid Remote stream frame", { kind: "carrier" });
          if (activeSocket === socket) activeSocket = null;
          failAllStreams(err instanceof Error ? err : carrierErr);
          socket.close?.(4002, "invalid Remote stream frame");
        }
      };
      socket.addEventListener("open", onOpen, { once: true });
      socket.addEventListener("message", onMessage);
      socket.addEventListener("error", () => dropSocket("api gateway: Remote stream WebSocket error"));
      socket.addEventListener("close", () => dropSocket("api gateway: Remote stream WebSocket closed"), { once: true });
    });
  };
  const ensureSocket = async (signal) => {
    if (disposed) {
      throw createMarkedStreamError("api gateway: Remote stream client disposed", { kind: "carrier" });
    }
    if (activeSocket && activeSocket.readyState === 1) return activeSocket;
    if (!connectingPromise) {
      connectingPromise = openPhysicalSocket().finally(() => {
        connectingPromise = null;
      });
    }
    if (!signal) return connectingPromise;
    if (signal.aborted) throw signal.reason || new Error("Aborted");
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(signal.reason || new Error("Aborted"));
      signal.addEventListener("abort", onAbort, { once: true });
      connectingPromise.then(
        (sock) => {
          signal.removeEventListener("abort", onAbort);
          resolve(sock);
        },
        (err) => {
          signal.removeEventListener("abort", onAbort);
          reject(err);
        }
      );
    });
  };
  const sendOpenFrame = (socket, streamId, endpoint, payload) => {
    socket.send(JSON.stringify({
      type: "open",
      streamId,
      endpoint: String(endpoint || "").replace(/^\/+/, ""),
      payload: payload ?? {}
    }));
  };
  const sendCancelFrame = (socket, streamId) => {
    if (!socket || socket.readyState !== 1) return;
    try {
      socket.send(JSON.stringify({ type: "cancel", streamId }));
    } catch {
    }
  };
  async function* drainStreamInbox(inbox, signal, onTerminal) {
    while (true) {
      const frame = await inbox.next();
      signal?.throwIfAborted?.();
      if (frame.kind === "item") {
        yield frame.value;
        continue;
      }
      onTerminal();
      if (frame.kind === "error") throw frame.error;
      return;
    }
  }
  async function* open(endpoint, payload, signal, uplink) {
    signal?.throwIfAborted?.();
    const streamId = nextCorrelationId();
    const inbox = createStreamInbox();
    const entry = { inbox };
    const onAbort = () => inbox.fail(signal?.reason || new Error("Aborted"));
    signal?.addEventListener?.("abort", onAbort, { once: true });
    let socket = null;
    let opened = false;
    let terminal = false;
    let pump = null;
    try {
      socket = await ensureSocket(signal);
      signal?.throwIfAborted?.();
      streams.set(streamId, entry);
      sendOpenFrame(socket, streamId, endpoint, payload);
      opened = true;
      if (uplink !== void 0) {
        pump = pumpStreamUplink(socket, streamId, uplink, signal, inbox);
        entry.stopPump = pump.stop;
      }
      yield* drainStreamInbox(inbox, signal, () => {
        terminal = true;
      });
    } finally {
      signal?.removeEventListener?.("abort", onAbort);
      streams.delete(streamId);
      pump?.stop();
      if (opened && !terminal) sendCancelFrame(socket, streamId);
      if (pump) await pump.done;
    }
  }
  const dispose = () => {
    disposed = true;
    const sock = activeSocket;
    activeSocket = null;
    failAllStreams(createMarkedStreamError("api gateway: Remote stream client disposed", { kind: "carrier" }));
    try {
      sock?.close?.(1e3, "disposed");
    } catch {
    }
  };
  return { open, dispose };
}
function setBinaryAttachmentAtPath(root, pathSegments, bytes) {
  let parent = root;
  let key = "value";
  for (const seg of pathSegments) {
    const current = Reflect.get(parent, key);
    if (!current || typeof current !== "object") {
      throw new TypeError("connection: invalid binary response path");
    }
    parent = current;
    key = seg;
  }
  Object.defineProperty(parent, key, {
    value: bytes,
    enumerable: true,
    writable: true,
    configurable: true
  });
}
async function parseMultipartServerResponse(response, expectedRpcId) {
  const form = await response.formData();
  const metadataRaw = form.get("metadata");
  if (typeof metadataRaw !== "string") {
    throw new TypeError("connection: invalid binary response fields");
  }
  const envelope = JSON.parse(metadataRaw);
  const decoded = unwrapServerEnvelope(envelope, expectedRpcId);
  if (!decoded.ok) return decoded;
  const root = { value: decoded.value };
  const attachments = Array.isArray(envelope.attachments) ? envelope.attachments : [];
  for (const att of attachments) {
    const part = form.get(att.part);
    if (part && typeof part === "object" && typeof part.arrayBuffer === "function" && Array.isArray(att.path)) {
      const bytes = new Uint8Array(await part.arrayBuffer());
      setBinaryAttachmentAtPath(root, att.path, bytes);
    }
  }
  return { ok: true, value: root.value };
}
function unwrapServerEnvelope(envelope, expectedRpcId) {
  if (envelope && typeof envelope === "object" && envelope.type === "server-response") {
    if (typeof envelope.rpcId === "string" && envelope.rpcId !== expectedRpcId) {
      return {
        ok: false,
        error: {
          code: "gateway/carrier-lost",
          message: `rpcId mismatch: sent ${expectedRpcId}, got ${envelope.rpcId}`,
          details: {}
        }
      };
    }
    if (envelope.result && typeof envelope.result === "object") return envelope.result;
  }
  if (envelope && typeof envelope === "object" && "ok" in envelope) {
    return envelope;
  }
  return { ok: true, value: envelope };
}
async function parseHttpRpcResponse(response, channel, cleanEndpoint, expectedRpcId) {
  if (!response.ok) {
    let parsedErr = null;
    try {
      parsedErr = await response.json();
    } catch {
      parsedErr = null;
    }
    if (parsedErr && typeof parsedErr === "object" && parsedErr.ok === false && parsedErr.error) {
      return parsedErr;
    }
    const errObj = parsedErr?.error && typeof parsedErr.error === "object" ? parsedErr.error : {};
    return {
      ok: false,
      error: {
        code: errObj.code || (response.status === 401 ? "gateway/unauthorized" : "gateway/carrier-lost"),
        message: errObj.message || `transport failure for ${channel}/${cleanEndpoint}: HTTP ${response.status}`,
        details: { status: response.status }
      }
    };
  }
  const mediaType = response.headers?.get?.("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType === "multipart/form-data") {
    return parseMultipartServerResponse(response, expectedRpcId);
  }
  const json = await response.json();
  return unwrapServerEnvelope(json, expectedRpcId);
}
function createHarnessRpcBackend({
  spaceId,
  baseUrl,
  credentials,
  wsProtocols,
  isAvailable,
  fetchImpl = globalThis.fetch,
  wsFactory,
  locationObj
}) {
  const root = trimTrailingSlashes(baseUrl);
  const apiFetch = typeof fetchImpl === "function" ? fetchImpl.bind(globalThis) : null;
  const effectiveCreds = credentials || (spaceId ? "omit" : "include");
  const effectiveProtocols = Array.isArray(wsProtocols) ? wsProtocols : spaceId ? ["wisle.v1"] : void 0;
  const muxClients = /* @__PURE__ */ new Map();
  const getMuxClient = (channel) => {
    const ch = `/${trimTrailingSlashes(String(channel || "/api")).replace(/^\/+/, "")}`;
    let client = muxClients.get(ch);
    if (!client) {
      client = createRemoteMuxSocketClient({
        wsUrl: resolveRemoteMuxWsUrl(root, ch, locationObj),
        protocols: effectiveProtocols,
        wsFactory
      });
      muxClients.set(ch, client);
    }
    return client;
  };
  return {
    spaceId,
    isAvailable,
    fetch(input, init) {
      if (!apiFetch) return Promise.reject(new Error("fetch is unavailable"));
      const raw = typeof input === "string" ? input : String(input || "");
      const clean = raw.replace(/^\/+/, "");
      const url = root ? `${root}/${clean}` : `/${clean}`;
      return apiFetch(url, { ...init, credentials: effectiveCreds });
    },
    rpc: {
      async call(channel, endpoint, payload, signalOrOpts) {
        if (!apiFetch) {
          return { ok: false, error: { code: "gateway/unavailable", message: "fetch is unavailable", details: {} } };
        }
        const cleanEndpoint = String(endpoint || "").replace(/^\/+/, "");
        const base = trimTrailingSlashes(String(channel || "/api"));
        const normChannel = base.startsWith("/") ? base : `/${base}`;
        const url = root ? `${root}${normChannel}/${cleanEndpoint}` : `${normChannel}/${cleanEndpoint}`;
        const rpcId = nextCorrelationId();
        const signal = extractAbortSignal(signalOrOpts);
        const res = await apiFetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            type: "client-request",
            rpcId,
            method: cleanEndpoint,
            payload: payload === void 0 ? {} : payload
          }),
          credentials: effectiveCreds,
          ...signal ? { signal } : {}
        });
        return parseHttpRpcResponse(res, normChannel, cleanEndpoint, rpcId);
      },
      open(channel, endpoint, payload, signal, uplink) {
        if (channel !== "/api") {
          throw new Error(`connection: streams require the /api channel, got ${JSON.stringify(channel)}`);
        }
        return getMuxClient(channel).open(endpoint, payload, signal, uplink);
      }
    },
    dispose() {
      for (const client of muxClients.values()) client.dispose();
      muxClients.clear();
    }
  };
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/multiplexer-boot.js
var { createWisleCloudMultiplexer, decodeCloudId } = import_cloud_multiplexer.default;
function pickSpaceId(state) {
  if (state.activeSpaceId) return state.activeSpaceId;
  const first = Array.isArray(state.spaces) ? state.spaces[0] : null;
  return first?.spaceId || first?.id || "";
}
function pickLocalDeviceId(state) {
  if (typeof state.targetDeviceId === "string" && state.targetDeviceId.trim()) {
    return state.targetDeviceId.trim();
  }
  if (state.deviceState?.deviceId) return state.deviceState.deviceId;
  const localDev = Array.isArray(state.devices) ? state.devices.find((d) => Boolean(d?.isCurrent || d?.current)) : null;
  return localDev?.deviceId || localDev?.id || "local-desktop";
}
function createTargetResolver(getState, getCreateOverride) {
  return (ctx) => {
    const override = typeof getCreateOverride === "function" ? getCreateOverride(ctx) : null;
    if (override) {
      return override;
    }
    if (ctx?.inferredTarget?.backend === "local") {
      return { backend: "local", mode: "local" };
    }
    const state = getState();
    const target = state.executionTarget;
    if (!state.signedIn || !state.proxyBaseUrl || isDeviceBlocked(state) || target === "local") {
      return { backend: "local", mode: "local" };
    }
    const spaceId = pickSpaceId(state);
    if (!spaceId) {
      return { backend: "local", mode: "local" };
    }
    if (target === "cloud-local-target") {
      const targetId = typeof state.targetDeviceId === "string" ? state.targetDeviceId.trim() : "";
      if (targetId && !isRoutableRemoteDevice(state, targetId)) {
        return { backend: "local", mode: "local" };
      }
      return {
        backend: "cloud",
        spaceId,
        mode: "local-target",
        executionTarget: {
          kind: "local-daemon",
          deviceId: pickLocalDeviceId(state)
        }
      };
    }
    return { backend: "cloud", spaceId, mode: "sandbox" };
  };
}
function buildLocalBackend(originalTransport, originalFileUpload, fetchImpl, wsFactory, locationObj) {
  const fallback = createHarnessRpcBackend({
    spaceId: null,
    baseUrl: "",
    credentials: "include",
    isAvailable: () => true,
    fetchImpl,
    wsFactory,
    locationObj
  });
  return {
    isAvailable: () => true,
    fetch: originalFileUpload && typeof originalFileUpload.fetch === "function" ? originalFileUpload.fetch.bind(originalFileUpload) : fallback.fetch,
    rpc: originalTransport && originalTransport.rpc ? originalTransport.rpc : fallback.rpc,
    dispose: () => {
      if (!originalTransport?.rpc) fallback.dispose();
    }
  };
}
function buildCloudBackends(state, readState, customFactory, opts = {}) {
  if (!state.signedIn || !state.proxyBaseUrl) return [];
  const spaceIds = /* @__PURE__ */ new Set();
  if (typeof state.activeSpaceId === "string" && state.activeSpaceId) {
    spaceIds.add(state.activeSpaceId);
  }
  for (const sp of Array.isArray(state.spaces) ? state.spaces : []) {
    const id = typeof sp === "string" ? sp : sp?.spaceId || sp?.id;
    if (typeof id === "string" && id) spaceIds.add(id);
  }
  const baseRoot = trimTrailingSlashes(state.proxyBaseUrl);
  const descriptors = [];
  for (const spaceId of spaceIds) {
    if (typeof customFactory === "function") {
      descriptors.push(customFactory(spaceId, state));
    } else {
      const encodedSpace = encodeURIComponent(spaceId);
      descriptors.push(createHarnessRpcBackend({
        spaceId,
        baseUrl: `${baseRoot}/${encodedSpace}/spaces/${encodedSpace}`,
        credentials: "omit",
        wsProtocols: ["wisle.v1"],
        fetchImpl: opts.fetchImpl,
        wsFactory: opts.wsFactory,
        isAvailable: () => {
          const cur = readState();
          return Boolean(
            cur.signedIn && cur.proxyBaseUrl && !isDeviceBlocked(cur)
          );
        }
      }));
    }
  }
  return descriptors;
}
function restoreWindowGlobals(win, snapshot) {
  if (!win) return;
  if (snapshot.hadTransport) win.__DSH_TRANSPORT__ = snapshot.transport;
  else delete win.__DSH_TRANSPORT__;
  if (snapshot.hadFileUpload) win.__DSH_FILE_UPLOAD__ = snapshot.fileUpload;
  else delete win.__DSH_FILE_UPLOAD__;
}
function bootstrapCloudMultiplexer(options = {}) {
  const win = options.windowObj ?? (typeof globalThis !== "undefined" ? (
    /** @type {any} */
    globalThis.window
  ) : null);
  const cloudApi = resolveCloudBridge(options.cloudApi);
  const store = options.cloudStore || null;
  if (!cloudApi) {
    return {
      isActive: () => false,
      getMux: () => null,
      sync: async () => false,
      dispose: () => void 0
    };
  }
  const original = {
    hadTransport: Boolean(win && Object.prototype.hasOwnProperty.call(win, "__DSH_TRANSPORT__")),
    transport: win ? win.__DSH_TRANSPORT__ : void 0,
    hadFileUpload: Boolean(win && Object.prototype.hasOwnProperty.call(win, "__DSH_FILE_UPLOAD__")),
    fileUpload: win ? win.__DSH_FILE_UPLOAD__ : void 0
  };
  let latestState = store ? store.getSnapshot() : { signedIn: false, proxyBaseUrl: null, deviceState: normalizeDeviceState("unpaired") };
  let mux = null;
  let activeLocalBackend = null;
  let activeCloudBackends = [];
  let attachedSignature = "";
  let disposed = false;
  let offCloud = null;
  const getEffectiveState = () => {
    if (!store) return latestState;
    const snap = store.getSnapshot();
    return snap.loaded ? snap : latestState;
  };
  const triggerReconnect = () => {
    const conn = (typeof options.getConnection === "function" ? options.getConnection() : null) || options.connection || null;
    if (conn && typeof conn.reconnect === "function") {
      try {
        conn.reconnect();
      } catch {
      }
    }
  };
  const computeSignature = (state) => {
    const spaces = Array.isArray(state.spaces) ? state.spaces : [];
    const spaceIds = Array.from(new Set([
      typeof state.activeSpaceId === "string" ? state.activeSpaceId : "",
      ...spaces.map((sp) => typeof sp === "string" ? sp : sp?.spaceId || sp?.id || "")
    ].filter(Boolean)));
    return `${state.activeSpaceId || ""}|${trimTrailingSlashes(state.proxyBaseUrl)}|${spaceIds.join(",")}`;
  };
  const disposeBackends = (list) => {
    for (const item of list) {
      try {
        item?.dispose?.();
      } catch {
      }
    }
  };
  const attachMux = (state) => {
    const cloudList = buildCloudBackends(state, getEffectiveState, options.createCloudBackend, {
      fetchImpl: options.fetchImpl,
      wsFactory: options.wsFactory
    });
    const primary = cloudList[0] || null;
    if (!mux) {
      const localBackend = typeof options.createLocalBackend === "function" ? options.createLocalBackend(original.transport, original.fileUpload) : buildLocalBackend(
        original.transport,
        original.fileUpload,
        options.fetchImpl,
        options.wsFactory,
        win?.location
      );
      activeLocalBackend = localBackend;
      activeCloudBackends = cloudList;
      mux = createWisleCloudMultiplexer({
        local: localBackend,
        cloud: primary,
        clouds: cloudList,
        targetResolver: createTargetResolver(
          getEffectiveState,
          (ctx) => typeof store?.matchCreateTargetOverride === "function" ? store.matchCreateTargetOverride(ctx) : null
        )
      });
      if (win) {
        const muxRpc = mux.transport.rpc;
        const wrappedRpc = {
          call: async (channel, endpoint, payload, callOpts) => {
            const response = await muxRpc.call(channel, endpoint, payload, callOpts);
            if (endpoint === "session/create" && response?.ok && response?.value?.sessionId && store) {
              const rawMode = response.value.targetMode;
              const execKind = response.value.executionTarget?.kind;
              const parsed = decodeCloudId(response.value.sessionId);
              const mode = rawMode === "local-target" || rawMode === "cloud-local-target" || execKind === "local-daemon" ? "cloud-local-target" : parsed ? "cloud-sandbox" : "local";
              const deviceId = String(
                response.value.targetDeviceId || response.value.executionTarget?.deviceId || ""
              ).trim();
              store.recordSessionTarget(response.value.sessionId, mode, {
                spaceId: parsed?.spaceId || "",
                deviceId
              });
            }
            return response;
          },
          open: (channel, endpoint, payload, signal, uplink) => muxRpc.open(channel, endpoint, payload, signal, uplink)
        };
        win.__DSH_TRANSPORT__ = { ...original.transport || {}, rpc: wrappedRpc };
        win.__DSH_FILE_UPLOAD__ = mux.fileUpload;
      }
      return;
    }
    const prevClouds = activeCloudBackends;
    activeCloudBackends = cloudList;
    mux.setCloud(primary, cloudList);
    disposeBackends(prevClouds);
  };
  const detachMux = () => {
    if (!mux) return false;
    mux.dispose();
    mux = null;
    disposeBackends(activeCloudBackends);
    activeCloudBackends = [];
    try {
      activeLocalBackend?.dispose?.();
    } catch {
    }
    activeLocalBackend = null;
    attachedSignature = "";
    restoreWindowGlobals(win, original);
    return true;
  };
  const applyState = (rawState) => {
    if (disposed || !rawState || typeof rawState !== "object") return false;
    latestState = {
      ...latestState,
      ...rawState,
      deviceState: rawState.deviceState !== void 0 ? normalizeDeviceState(rawState.deviceState, latestState.deviceState) : latestState.deviceState
    };
    const ready = Boolean(
      latestState.signedIn && typeof latestState.proxyBaseUrl === "string" && latestState.proxyBaseUrl.trim() !== "" && !isDeviceBlocked(latestState)
    );
    if (!ready) {
      if (detachMux()) triggerReconnect();
      return false;
    }
    const wasActive = mux !== null;
    const prevSignature = attachedSignature;
    const nextSignature = computeSignature(latestState);
    attachMux(latestState);
    attachedSignature = nextSignature;
    if (!wasActive || prevSignature !== nextSignature) {
      triggerReconnect();
    }
    return true;
  };
  const sync = async () => {
    try {
      const raw = await cloudApi.getState();
      return applyState(raw);
    } catch {
      return false;
    }
  };
  if (typeof cloudApi.onStateChanged === "function") {
    const unsub = cloudApi.onStateChanged((nextState) => {
      applyState(nextState);
    });
    offCloud = typeof unsub === "function" ? unsub : null;
  }
  return {
    isActive: () => mux !== null,
    getMux: () => mux,
    applyState,
    sync,
    dispose: () => {
      disposed = true;
      if (offCloud) {
        offCloud();
        offCloud = null;
      }
      detachMux();
    }
  };
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/CloudLauncher.js
var React = __toESM(require("react"), 1);
var Primitives = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);
var import_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
var h = React.createElement;
var FALLBACK_DEEPSEEK_STATE = Object.freeze({
  available: false,
  signedIn: false,
  signingIn: false,
  profile: null,
  balance: null,
  avatar: null,
  busy: false,
  error: ""
});
function resolveActionLabel(entry, locale) {
  const label = entry?.options?.label;
  if (typeof label === "function") {
    try {
      const value = label(locale);
      return typeof value === "string" && value ? value : String(entry?.options?.id || "");
    } catch {
      return String(entry?.options?.id || "");
    }
  }
  return typeof label === "string" && label ? label : String(entry?.options?.id || "");
}
function useLauncherActions(slots, localeService) {
  const getSnapshot = () => ({
    entries: typeof slots?.entriesOfSlot === "function" ? slots.entriesOfSlot("settings.launcher.action") : slots?.entries?.("settings.launcher.action") || [],
    locale: typeof localeService?.current === "string" ? localeService.current : "zh-CN"
  });
  const [snap, setSnap] = React.useState(getSnapshot);
  React.useEffect(() => {
    const update = () => setSnap(getSnapshot());
    update();
    const unsubs = [];
    if (typeof slots?.subscribe === "function") {
      unsubs.push(slots.subscribe("settings.launcher.action", update));
    }
    if (typeof localeService?.subscribe === "function") {
      unsubs.push(localeService.subscribe(update));
    }
    return () => {
      for (const unsub of unsubs) unsub?.();
    };
  }, [slots, localeService]);
  const sorted = [...snap.entries || []].sort(
    (a, b) => (a?.options?.order ?? 0) - (b?.options?.order ?? 0)
  );
  return { entries: sorted, locale: snap.locale };
}
function buildLauncherMenuItems({ actions, locale, settingsShortcut, hasCloudBridge, cloudState, deepseekState, t }) {
  const settingsItem = {
    id: "settings",
    label: t("launcher.settings"),
    icon: h(import_dsh_client_ui_primitives.IconSettingsOutlineRegular, { size: 14 }),
    ...settingsShortcut === void 0 ? {} : { shortcut: settingsShortcut }
  };
  const actionItems = actions.map((entry) => {
    const actionId = entry?.options?.id;
    return {
      id: `action:${actionId}`,
      label: resolveActionLabel(entry, locale),
      icon: actionId === "remote" ? h(import_dsh_client_ui_primitives.IconDeviceOutline16, { size: 16 }) : h(import_dsh_client_ui_primitives.IconSettingsOutlineMedium, { size: 16 })
    };
  });
  const anySignedIn = Boolean(cloudState.signedIn || deepseekState.signedIn);
  const showAccountEntries = Boolean(hasCloudBridge || deepseekState.available || anySignedIn);
  if (!showAccountEntries) {
    return [settingsItem, ...actionItems];
  }
  return [
    settingsItem,
    ...actionItems,
    { type: "separator", id: "sep-account" },
    {
      id: "account-open",
      label: t("launcher.accountManage"),
      icon: h(import_dsh_client_ui_primitives.IconUserOutlineRegular, { size: 14 })
    }
  ];
}
function resolveLauncherIdentity(cloudState, deepseekState, t) {
  if (cloudState.signedIn) {
    const user = cloudState.user || {};
    const displayName = user.displayName || user.username || user.email || user.id || user.userId || t("launcher.account");
    const avatarUrl = typeof user.avatarUrl === "string" && user.avatarUrl.trim() ? user.avatarUrl.trim() : "";
    const dotState = deviceStateNameOf(cloudState) === "active" && cloudState.tunnelConnected ? "done" : "idle";
    return {
      source: "wisle",
      signedIn: true,
      label: String(displayName),
      avatarUrl,
      avatarText: String(displayName).trim().slice(0, 1).toUpperCase() || "W",
      dotState
    };
  }
  if (deepseekState.signedIn) {
    const profile = deepseekState.profile || {};
    const displayName = profile.name || profile.contact || t("deepseek.title");
    const readyAvatar = deepseekState.avatar?.status === "ready" ? deepseekState.avatar.url : "";
    return {
      source: "deepseek",
      signedIn: true,
      label: String(displayName),
      avatarUrl: readyAvatar || "",
      avatarText: String(displayName).trim().slice(0, 1).toUpperCase() || "D",
      dotState: null
    };
  }
  return {
    source: "none",
    signedIn: false,
    label: t("launcher.settings"),
    avatarUrl: "",
    avatarText: "",
    dotState: null
  };
}
function LauncherAvatar({ identity, imgFailed, onImgError, onDeepSeekAvatarError }) {
  const isDeepSeek = identity.source === "deepseek";
  const className = isDeepSeek ? "dshc-avatar dshc-avatarDeepSeek" : "dshc-avatar";
  if (identity.avatarUrl && !imgFailed) {
    return h(
      "span",
      { className, "aria-hidden": "true" },
      h("img", {
        className: "dshc-avatarImg",
        src: identity.avatarUrl,
        alt: "",
        referrerPolicy: "no-referrer",
        onError: () => {
          onImgError();
          if (isDeepSeek) onDeepSeekAvatarError?.();
        }
      })
    );
  }
  const FishLogo3 = Primitives.FishLogo;
  const isComponentType6 = (comp) => typeof comp === "function" || typeof comp === "object" && comp !== null && "$$typeof" in comp;
  if (isDeepSeek && isComponentType6(FishLogo3) && (!identity.avatarText || identity.avatarText === "\u6DF1")) {
    return h("span", { className, "aria-hidden": "true" }, h(FishLogo3, { size: 14 }));
  }
  return h("span", { className, "aria-hidden": "true" }, identity.avatarText);
}
function createCloudLauncher({
  slots,
  locale: localeService,
  cloudStore,
  useCloudState,
  deepseekStore = null,
  useDeepSeekState = null
}) {
  return function CloudLauncher(props) {
    const { wide = true, settingsOpen = false, settingsShortcut, openSettings, renderSlot, t } = props;
    const cloudState = useCloudState();
    const deepseekState = typeof useDeepSeekState === "function" ? useDeepSeekState() : FALLBACK_DEEPSEEK_STATE;
    const { entries: actions, locale } = useLauncherActions(slots, localeService);
    const [menuOpen, setMenuOpen] = React.useState(false);
    const [selectedAction, setSelectedAction] = React.useState(
      /** @type {string | null} */
      null
    );
    const [imgFailed, setImgFailed] = React.useState(false);
    const triggerRef = React.useRef(
      /** @type {HTMLButtonElement | null} */
      null
    );
    const settingsWasOpen = React.useRef(false);
    React.useEffect(() => {
      if (settingsOpen && !settingsWasOpen.current) {
        void cloudStore.refreshDetails();
        void deepseekStore?.refresh?.();
      }
      settingsWasOpen.current = settingsOpen;
    }, [settingsOpen]);
    React.useEffect(() => {
      if (selectedAction !== null && !actions.some((a) => a?.options?.id === selectedAction)) {
        setSelectedAction(null);
      }
    }, [actions, selectedAction]);
    const identity = resolveLauncherIdentity(cloudState, deepseekState, t);
    React.useEffect(() => {
      setImgFailed(false);
    }, [identity.avatarUrl, identity.source]);
    const closeAction = React.useCallback(() => {
      setSelectedAction(null);
      triggerRef.current?.focus?.();
    }, []);
    const hasCloudBridge = cloudStore.isAvailable();
    const triggerButton = h(
      "button",
      {
        ref: triggerRef,
        type: "button",
        className: "dshc-launcherTrigger",
        "data-collapsed": !wide,
        "data-signed-out": !identity.signedIn,
        "data-launcher-source": identity.source,
        "aria-haspopup": "menu",
        "aria-expanded": menuOpen,
        "aria-label": t("launcher.menu"),
        "data-cloud-launcher": identity.signedIn ? "signed-in" : "signed-out",
        onClick: () => setMenuOpen((prev) => !prev)
      },
      identity.signedIn ? h(LauncherAvatar, {
        identity,
        imgFailed,
        onImgError: () => setImgFailed(true),
        onDeepSeekAvatarError: () => deepseekStore?.avatarFailed?.()
      }) : h(import_dsh_client_ui_primitives.IconSettingsOutlineMedium, { size: 16 }),
      wide ? h("span", { className: "dshc-launcherLabel" }, identity.label) : null,
      wide && identity.dotState ? h(import_dsh_client_ui_primitives.StateDot, { state: identity.dotState }) : null
    );
    const menuItems = buildLauncherMenuItems({
      actions,
      locale,
      settingsShortcut,
      hasCloudBridge,
      cloudState,
      deepseekState,
      t
    });
    const handleSelect = (id) => {
      setMenuOpen(false);
      if (id === "settings") {
        triggerRef.current?.focus?.();
        openSettings();
      } else if (id === "account-open") {
        triggerRef.current?.focus?.();
        openSettings("account");
      } else if (typeof id === "string" && id.startsWith("action:")) {
        setSelectedAction(id.slice("action:".length));
      }
    };
    return h(
      "div",
      {
        className: wide ? "dshc-launcherLayer" : "dshc-launcherLayer dshc-launcherRail",
        "data-inset": identity.signedIn && wide
      },
      h(import_dsh_client_ui_primitives.Menu, {
        open: menuOpen,
        side: "top",
        portal: true,
        autoFocus: true,
        className: wide ? "dshc-launcherLayer" : "dshc-launcherLayer dshc-launcherRail",
        anchor: triggerButton,
        items: menuItems,
        onClose: () => setMenuOpen(false),
        onSelect: handleSelect
      }),
      selectedAction !== null && typeof renderSlot === "function" ? renderSlot("settings.launcher.action", { close: closeAction }, { only: selectedAction }) : null
    );
  };
}
function createCloudNotices({ useCloudState }) {
  return function CloudNotices({ openSettings, t }) {
    const state = useCloudState();
    if (!state.signedIn) return null;
    const devStateName = deviceStateNameOf(state);
    const noticeKey = devStateName === "foreign" ? "launcher.noticeForeign" : devStateName === "tombstone" ? "launcher.noticeTombstone" : devStateName === "broken" ? "launcher.noticeBroken" : devStateName === "orphaned" ? "launcher.noticeOrphaned" : "";
    if (!noticeKey) return null;
    return h(
      "button",
      {
        type: "button",
        className: "dshc-noticeCard",
        role: "status",
        "data-cloud-notice": devStateName,
        onClick: () => openSettings("account")
      },
      h(import_dsh_client_ui_primitives.StateDot, { state: "error" }),
      h("span", null, t(noticeKey))
    );
  };
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/CloudAccountSection.js
var React5 = __toESM(require("react"), 1);
var Primitives4 = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);
var import_dsh_client_ui_primitives4 = require("@deepseek-ai/dsh-client-ui-primitives");

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/CloudAccountSignedOut.js
var React2 = __toESM(require("react"), 1);
var Primitives2 = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);
var import_dsh_client_ui_primitives2 = require("@deepseek-ai/dsh-client-ui-primitives");
var h2 = React2.createElement;
var isComponentType = (comp) => typeof comp === "function" || typeof comp === "object" && comp !== null && "$$typeof" in comp;
function SafeSegmentedControl({ id, label, value, options, onChange }) {
  const SegmentedControl2 = Primitives2.SegmentedControl;
  if (isComponentType(SegmentedControl2)) {
    return h2(SegmentedControl2, { id, label, value, options, onChange });
  }
  return h2(
    "div",
    { className: "dshc-row", role: "group", "aria-label": label },
    options.map((opt) => h2(
      import_dsh_client_ui_primitives2.Button,
      {
        key: opt.value,
        type: "button",
        variant: value === opt.value ? "primary" : "ghost",
        size: "sm",
        "aria-pressed": value === opt.value,
        disabled: Boolean(opt.disabled),
        onClick: () => onChange(opt.value)
      },
      opt.label
    ))
  );
}
function SafeFieldRow({ label, hint, children }) {
  const SettingsFieldRow2 = Primitives2.SettingsFieldRow;
  if (isComponentType(SettingsFieldRow2)) {
    return h2(SettingsFieldRow2, { label, className: "dshc-modalFieldRow", ...hint ? { hint } : {} }, children);
  }
  return h2(
    "div",
    { className: "dshc-field" },
    h2("span", { className: "dshc-fieldLabel" }, label),
    children,
    hint || null
  );
}
function ExternalAuthSection({ providers, busy, onSelect, t }) {
  if (!Array.isArray(providers) || providers.length === 0) return null;
  return h2(
    "div",
    { className: "dshc-col", "data-cloud-section": "external-auth" },
    h2("div", { className: "dshc-divider" }),
    h2("div", { className: "dshc-fieldLabel" }, t("account.externalTitle")),
    h2(
      "div",
      { className: "dshc-row" },
      providers.map((provider) => h2(
        import_dsh_client_ui_primitives2.Button,
        {
          key: provider.id,
          type: "button",
          variant: "outline",
          size: "sm",
          "data-auth-provider": provider.id,
          disabled: busy,
          onClick: () => onSelect(provider.id)
        },
        t("account.externalSignIn", { provider: provider.name || provider.id })
      ))
    )
  );
}
function CloudServerDialog({ open, onClose, state, cloudStore, t }) {
  const officialAvailable = Boolean(state.officialAvailable);
  const initialMode = state.serverMode === "official" && officialAvailable ? "official" : "self-hosted";
  const [serverMode, setServerMode] = React2.useState(initialMode);
  const [serverOrigin, setServerOrigin] = React2.useState(typeof state.serverOrigin === "string" ? state.serverOrigin : "");
  const [localProviders, setLocalProviders] = React2.useState(
    /** @type {Array<{ id: string, name?: string }>} */
    []
  );
  const [register, setRegister] = React2.useState(false);
  const [email, setEmail] = React2.useState("");
  const [secretInput, setSecretInput] = React2.useState("");
  const [displayName, setDisplayName] = React2.useState("");
  const [testingServer, setTestingServer] = React2.useState(false);
  const [submittingPassword, setSubmittingPassword] = React2.useState(false);
  const [verifiedInfo, setVerifiedInfo] = React2.useState(
    /** @type {{ origin: string, name: string } | null} */
    null
  );
  const lastExternalModeRef = React2.useRef(initialMode);
  const lastExternalOriginRef = React2.useRef(typeof state.serverOrigin === "string" ? state.serverOrigin : "");
  React2.useEffect(() => {
    const resolvedMode = state.serverMode === "official" && state.officialAvailable ? "official" : "self-hosted";
    if (resolvedMode !== lastExternalModeRef.current) {
      lastExternalModeRef.current = resolvedMode;
      setServerMode(resolvedMode);
    }
    if (!state.officialAvailable && serverMode === "official") {
      setServerMode("self-hosted");
    }
    if (typeof state.serverOrigin === "string" && state.serverOrigin !== lastExternalOriginRef.current) {
      lastExternalOriginRef.current = state.serverOrigin;
      setServerOrigin(state.serverOrigin);
    }
  }, [state.serverMode, state.serverOrigin, state.officialAvailable]);
  React2.useEffect(() => {
    let active = true;
    const trimmedInputOrigin = serverOrigin.trim();
    if (serverMode === "self-hosted" && !trimmedInputOrigin) {
      setLocalProviders([]);
      return () => {
        active = false;
      };
    }
    const fallbackOrigin = serverMode === state.serverMode && typeof state.serverOrigin === "string" ? state.serverOrigin.trim() : "";
    const origin = trimmedInputOrigin || fallbackOrigin;
    const opts = origin ? { serverOrigin: origin } : void 0;
    const load = async () => {
      try {
        if (typeof cloudStore?.listAuthProviders === "function") {
          const res = await cloudStore.listAuthProviders(opts);
          if (active && Array.isArray(res?.providers)) setLocalProviders(res.providers);
          return;
        }
        const raw = await globalThis?.window?.shell?.cloud?.listAuthProviders?.(opts);
        if (active && raw) setLocalProviders(extractAuthProviders(raw));
      } catch {
        if (active) setLocalProviders([]);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [cloudStore, serverMode, state.serverMode, state.serverOrigin]);
  const switchMode = (nextMode) => {
    if (nextMode === "official" && !officialAvailable) return;
    setServerMode(nextMode);
    setVerifiedInfo(null);
    cloudStore.clearFeedback?.();
    if (nextMode === "official") {
      void cloudStore.setServer({ mode: "official" });
      onClose?.();
      return;
    }
    const trimmed = serverOrigin.trim();
    if (state.serverMode === "official" && trimmed === String(state.serverOrigin || "").trim()) {
      setServerOrigin("");
    }
  };
  const applyServer = async () => {
    const trimmed = serverOrigin.trim();
    if (serverMode === "self-hosted" && !trimmed) return;
    setVerifiedInfo(null);
    setTestingServer(true);
    try {
      const res = await cloudStore.setServer({
        mode: serverMode,
        ...trimmed ? { serverOrigin: trimmed } : {},
        verify: true
      });
      if (res?.ok !== false) {
        const info = res?.result?.serverInfo || state.serverInfo;
        const serverName = info?.displayName || info?.serverName || info?.name || info?.serverId || trimmed;
        setVerifiedInfo({ origin: trimmed, name: String(serverName) });
      }
    } finally {
      setTestingServer(false);
    }
  };
  const handleOAuth = () => {
    onClose?.();
    void cloudStore.signInOAuth({
      ...serverMode === "self-hosted" && serverOrigin.trim() ? { serverOrigin: serverOrigin.trim() } : {}
    });
  };
  const handleExternalOAuth = (provider) => {
    const trimmed = serverOrigin.trim();
    const payload = {
      provider,
      ...trimmed ? { serverOrigin: trimmed } : {}
    };
    onClose?.();
    if (typeof cloudStore?.signInExternalOAuth === "function") {
      void cloudStore.signInExternalOAuth(payload);
      return;
    }
    void globalThis?.window?.shell?.cloud?.signInExternalOAuth?.(payload);
  };
  const handlePasswordSubmit = async (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    if (!email.trim() || !secretInput || !serverOrigin.trim()) return;
    setSubmittingPassword(true);
    try {
      const res = await cloudStore.signInPassword({
        email: email.trim(),
        password: secretInput,
        ...register && displayName.trim() ? { displayName: displayName.trim() } : {},
        register,
        ...serverOrigin.trim() ? { serverOrigin: serverOrigin.trim() } : {}
      });
      if (res?.ok !== false) onClose?.();
    } finally {
      setSubmittingPassword(false);
    }
  };
  const trimmedOrigin = serverOrigin.trim();
  const savedOrigin = String(state.serverOrigin || "").trim();
  const serverOriginDirty = serverMode === "self-hosted" && Boolean(trimmedOrigin) && (trimmedOrigin !== savedOrigin || state.serverMode !== "self-hosted");
  const stateProviders = Array.isArray(state.authProviders) ? state.authProviders : [];
  const sameServerContext = serverMode === (state.serverMode || "self-hosted") || Boolean(trimmedOrigin) && trimmedOrigin === savedOrigin;
  const authProviders = sameServerContext && stateProviders.length > 0 ? stateProviders : localProviders;
  const oauthSupported = serverMode === "official" || Boolean(state.serverInfo?.oauth?.enabled);
  const showReachable = verifiedInfo && verifiedInfo.origin === trimmedOrigin;
  const showAuthActions = serverMode === "self-hosted" && !state.signedIn;
  const body = h2(
    "div",
    { className: "dshc-form dshc-serverModalBody", "data-cloud-signed-out-form": "true" },
    h2("p", { className: "dshc-modalDesc" }, t("account.serverModalDesc")),
    officialAvailable ? h2(
      SafeFieldRow,
      { label: t("account.serverMode") },
      h2(SafeSegmentedControl, {
        id: "wisle-server-mode",
        label: t("account.serverMode"),
        value: serverMode,
        options: [
          { value: "official", label: t("launcher.officialCloud") },
          { value: "self-hosted", label: t("launcher.selfHosted") }
        ],
        onChange: switchMode
      })
    ) : null,
    serverMode === "self-hosted" ? h2(
      SafeFieldRow,
      {
        label: t("account.serverOrigin"),
        hint: showReachable ? h2("div", { className: "dshc-ok", "data-cloud-server-status": "reachable" }, t("account.serverReachable", { name: verifiedInfo.name })) : null
      },
      h2(
        "div",
        { className: "dshc-serverOriginRow" },
        h2(import_dsh_client_ui_primitives2.Input, {
          variant: "form",
          className: "dshc-grow",
          value: serverOrigin,
          onChange: (e) => {
            const nextVal = e?.target ? e.target.value : String(e || "");
            setServerOrigin(nextVal);
            if (verifiedInfo && verifiedInfo.origin !== nextVal.trim()) setVerifiedInfo(null);
          },
          onBlur: () => {
            if (serverOriginDirty && !testingServer) void applyServer();
          },
          onKeyDown: (e) => {
            if (e?.key === "Enter") {
              e?.preventDefault?.();
              if (serverOriginDirty && !testingServer) void applyServer();
            }
          },
          placeholder: t("account.serverOriginPlaceholder"),
          "aria-label": t("account.serverOrigin"),
          autoComplete: "url"
        }),
        serverOriginDirty ? h2(
          import_dsh_client_ui_primitives2.Button,
          {
            type: "button",
            variant: "outline",
            size: "sm",
            "data-cloud-action": "test-server",
            loading: testingServer,
            disabled: testingServer || !trimmedOrigin,
            onClick: () => void applyServer()
          },
          t("account.connectServer")
        ) : null
      )
    ) : state.serverOrigin ? h2("div", { className: "dshc-caption dshc-mono" }, state.serverOrigin) : null,
    showAuthActions ? h2(
      "div",
      { className: "dshc-col" },
      h2("div", { className: "dshc-divider" }),
      h2(
        "form",
        { id: "dshc-server-auth-form", className: "dshc-form", onSubmit: handlePasswordSubmit },
        h2(
          SafeFieldRow,
          { label: t("account.serverFallbackTitle") },
          h2(SafeSegmentedControl, {
            id: "wisle-auth-mode",
            label: t("account.authTabLabel"),
            value: register ? "register" : "signin",
            options: [
              { value: "signin", label: t("account.passwordTabSignIn") },
              { value: "register", label: t("account.passwordTabRegister") }
            ],
            onChange: (next) => {
              setRegister(next === "register");
              cloudStore.clearFeedback?.();
            }
          })
        ),
        h2(
          SafeFieldRow,
          { label: t("account.email") },
          h2(import_dsh_client_ui_primitives2.Input, {
            variant: "form",
            className: "dshc-fullInput",
            type: "email",
            value: email,
            onChange: (e) => setEmail(e?.target ? e.target.value : String(e || "")),
            placeholder: t("account.emailPlaceholder"),
            "aria-label": t("account.email"),
            autoComplete: "email"
          })
        ),
        h2(
          SafeFieldRow,
          { label: t("account.password") },
          h2(import_dsh_client_ui_primitives2.Input, {
            variant: "form",
            className: "dshc-fullInput",
            type: "password",
            value: secretInput,
            onChange: (e) => setSecretInput(e?.target ? e.target.value : String(e || "")),
            placeholder: t("account.passwordPlaceholder"),
            "aria-label": t("account.password"),
            autoComplete: register ? "new-password" : "current-password"
          })
        ),
        register ? h2(
          SafeFieldRow,
          { label: t("account.displayName") },
          h2(import_dsh_client_ui_primitives2.Input, {
            variant: "form",
            className: "dshc-fullInput",
            value: displayName,
            onChange: (e) => setDisplayName(e?.target ? e.target.value : String(e || "")),
            placeholder: t("account.displayNamePlaceholder"),
            "aria-label": t("account.displayName"),
            autoComplete: "nickname"
          })
        ) : null
      ),
      h2(ExternalAuthSection, {
        providers: authProviders,
        busy: Boolean(state.busy || state.signInPending),
        onSelect: handleExternalOAuth,
        t
      })
    ) : null
  );
  const footer = h2(
    React2.Fragment,
    null,
    h2(
      import_dsh_client_ui_primitives2.Button,
      { type: "button", variant: "ghost", size: "sm", onClick: onClose },
      t("common.close")
    ),
    showAuthActions && oauthSupported ? h2(
      import_dsh_client_ui_primitives2.Button,
      {
        type: "button",
        variant: "outline",
        size: "sm",
        disabled: Boolean(state.busy || state.signInPending || !trimmedOrigin),
        onClick: handleOAuth
      },
      t("account.oauthSignIn")
    ) : null,
    showAuthActions ? h2(
      import_dsh_client_ui_primitives2.Button,
      {
        type: "submit",
        form: "dshc-server-auth-form",
        variant: "primary",
        size: "sm",
        className: "dshc-btnPrimary",
        loading: submittingPassword,
        disabled: submittingPassword || !email.trim() || !secretInput || !trimmedOrigin,
        onClick: (e) => {
          if (!e?.currentTarget?.form) void handlePasswordSubmit(e);
        }
      },
      register ? t("account.submitRegister") : t("account.submitSignIn")
    ) : null
  );
  const Modal3 = Primitives2.Modal;
  if (isComponentType(Modal3)) {
    return h2(
      Modal3,
      {
        open,
        onClose,
        title: t("account.serverModalTitle"),
        closeLabel: t("common.close"),
        className: "dshc-serverModal",
        contentClassName: "dshc-serverModalContent",
        footer
      },
      body
    );
  }
  return h2(
    "div",
    {
      role: "dialog",
      "aria-modal": "true",
      "aria-label": t("account.serverModalTitle"),
      "data-cloud-server-modal": "true",
      className: "dshc-card"
    },
    h2("strong", null, t("account.serverModalTitle")),
    body,
    h2("div", { className: "dshc-modalFooter", "data-dsh-modal-footer": "true" }, footer)
  );
}
function CloudServerModal({ open, onClose, state, cloudStore, t }) {
  if (!open) return null;
  return h2(CloudServerDialog, { open, onClose, state, cloudStore, t });
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/CloudLinkedServersPanel.js
var React3 = __toESM(require("react"), 1);
var import_dsh_client_ui_primitives3 = require("@deepseek-ai/dsh-client-ui-primitives");
var h3 = React3.createElement;
async function copySnippetText(rawText) {
  const nav = typeof globalThis !== "undefined" ? globalThis.navigator : null;
  if (nav?.clipboard && typeof nav.clipboard.writeText === "function") {
    await nav.clipboard.writeText(rawText);
    return true;
  }
  const doc = typeof document !== "undefined" ? document : null;
  if (doc?.createElement && doc?.body) {
    const ta = doc.createElement("textarea");
    ta.value = rawText;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    doc.body.appendChild(ta);
    ta.select?.();
    const ok = typeof doc.execCommand === "function" ? doc.execCommand("copy") : false;
    ta.remove();
    return Boolean(ok);
  }
  return false;
}
function LinkedServerSecretBanner({ secretReceipt, copied, onCopy, onDismiss, t }) {
  const name2 = secretReceipt?.server?.name || secretReceipt?.server?.serverOrigin || "";
  const snippet = String(secretReceipt?.oidcEnvSnippet || "");
  if (!snippet && !secretReceipt?.oidcClientSecret) return null;
  return h3(
    "div",
    { className: "dshc-subBox", "data-linked-server-secret": "true" },
    h3(
      "div",
      { className: "dshc-rowBetween" },
      h3("span", { className: "dshc-fieldLabel" }, t("account.linkedSecretTitle", { name: name2 })),
      h3(
        "div",
        { className: "dshc-row" },
        h3(
          import_dsh_client_ui_primitives3.Button,
          {
            type: "button",
            variant: "primary",
            size: "sm",
            "data-linked-action": "copy-snippet",
            onClick: onCopy
          },
          copied ? t("account.linkedCopied") : t("account.linkedCopySnippet")
        ),
        h3(
          import_dsh_client_ui_primitives3.Button,
          {
            type: "button",
            variant: "ghost",
            size: "sm",
            "data-linked-action": "dismiss-secret",
            onClick: onDismiss
          },
          t("account.linkedDismissSecret")
        )
      )
    ),
    h3("div", { className: "dshc-caption" }, t("account.linkedSecretHint")),
    h3("pre", { className: "dshc-snippetBox", "data-linked-server-snippet": "true" }, snippet || secretReceipt.oidcClientSecret)
  );
}
function LinkedServerRow({ srv, isCurrent, busy, canManage, onConnect, onTogglePolicy, onRotate, onDelete, t }) {
  const allowAny = Boolean(srv.allowAnyWisleUser);
  const policyLabel = allowAny ? t("account.linkedPolicyAny") : t("account.linkedPolicyOwner");
  return h3(
    "div",
    { key: srv.id, className: "dshc-listItem", "data-linked-server-item": srv.id },
    h3(
      "div",
      { className: "dshc-col dshc-grow" },
      h3(
        "div",
        { className: "dshc-row" },
        h3("strong", null, srv.name || srv.serverOrigin),
        h3(import_dsh_client_ui_primitives3.Tag, { tone: "outline" }, policyLabel),
        isCurrent ? h3(import_dsh_client_ui_primitives3.Tag, { tone: "outline" }, t("account.linkedCurrentBadge")) : null
      ),
      h3("div", { className: "dshc-caption dshc-mono" }, `${srv.serverOrigin} \xB7 ${srv.oidcProviderId || "wisle"}`)
    ),
    h3(
      "div",
      { className: "dshc-row" },
      h3(
        import_dsh_client_ui_primitives3.Button,
        {
          type: "button",
          variant: isCurrent ? "ghost" : "primary",
          size: "sm",
          "data-linked-action": "connect",
          "data-linked-server-id": srv.id,
          disabled: busy || isCurrent,
          onClick: () => onConnect(srv)
        },
        isCurrent ? t("account.linkedConnected") : t("account.linkedConnect")
      ),
      canManage ? h3(
        import_dsh_client_ui_primitives3.Button,
        {
          type: "button",
          variant: "ghost",
          size: "sm",
          "data-linked-action": "toggle-policy",
          "data-linked-server-id": srv.id,
          disabled: busy,
          onClick: () => onTogglePolicy(srv)
        },
        t("account.linkedTogglePolicy")
      ) : null,
      canManage ? h3(
        import_dsh_client_ui_primitives3.Button,
        {
          type: "button",
          variant: "ghost",
          size: "sm",
          "data-linked-action": "rotate",
          "data-linked-server-id": srv.id,
          disabled: busy,
          onClick: () => onRotate(srv)
        },
        t("account.linkedRotate")
      ) : null,
      canManage ? h3(
        import_dsh_client_ui_primitives3.Button,
        {
          type: "button",
          variant: "ghost",
          size: "sm",
          "data-linked-action": "delete",
          "data-linked-server-id": srv.id,
          disabled: busy,
          onClick: () => onDelete(srv)
        },
        t("account.linkedDelete")
      ) : null
    )
  );
}
function CreateLinkedServerForm({ name: name2, serverOrigin, allowAny, submitting, disabled, onName, onOrigin, onAllowAny, onSubmit, t }) {
  const safeName = typeof name2 === "string" ? name2 : "";
  const safeOrigin = typeof serverOrigin === "string" ? serverOrigin : "";
  return h3(
    "div",
    { className: "dshc-col", "data-linked-server-form": "true" },
    h3("div", { className: "dshc-fieldLabel" }, t("account.linkedAddTitle")),
    h3(
      "div",
      { className: "dshc-row" },
      h3(import_dsh_client_ui_primitives3.Input, {
        className: "dshc-grow",
        value: safeName,
        "data-linked-input": "name",
        placeholder: t("account.linkedNamePlaceholder"),
        disabled,
        onChange: (e) => onName(e?.target ? e.target.value : String(e || ""))
      }),
      h3(import_dsh_client_ui_primitives3.Input, {
        className: "dshc-grow",
        value: safeOrigin,
        "data-linked-input": "origin",
        placeholder: t("account.linkedOriginPlaceholder"),
        disabled,
        onChange: (e) => onOrigin(e?.target ? e.target.value : String(e || ""))
      })
    ),
    h3(
      "div",
      { className: "dshc-rowBetween" },
      h3(
        "label",
        { className: "dshc-row dshc-caption", style: { cursor: "pointer" } },
        h3("input", {
          type: "checkbox",
          checked: allowAny === true,
          disabled,
          "data-linked-input": "allow-any",
          onChange: (e) => onAllowAny(Boolean(e?.target?.checked))
        }),
        h3("span", null, t("account.linkedAllowAnyLabel"))
      ),
      h3(
        import_dsh_client_ui_primitives3.Button,
        {
          type: "button",
          variant: "outline",
          size: "sm",
          "data-linked-action": "create",
          loading: submitting === true,
          disabled: disabled || submitting === true || !safeName.trim() || !safeOrigin.trim(),
          onClick: onSubmit
        },
        t("account.linkedAddButton")
      )
    )
  );
}
var DEFAULT_PANEL_FORM = Object.freeze({
  name: "",
  serverOrigin: "",
  allowAny: false,
  submitting: false,
  copied: false,
  feedback: (
    /** @type {{ tone: 'ok' | 'error', text: string } | null} */
    null
  )
});
function CloudLinkedServersPanel({ state, cloudStore, t }) {
  const [rawForm, setRawForm] = React3.useState(DEFAULT_PANEL_FORM);
  const form = rawForm && typeof rawForm === "object" ? { ...DEFAULT_PANEL_FORM, ...rawForm } : DEFAULT_PANEL_FORM;
  const patchForm = (patch) => setRawForm((prev) => ({
    ...prev && typeof prev === "object" ? { ...DEFAULT_PANEL_FORM, ...prev } : DEFAULT_PANEL_FORM,
    ...patch
  }));
  const currentUserId = String(state.user?.id || state.user?.userId || "").trim();
  const contextKey = `${Boolean(state.signedIn)}|${state.serverOrigin || ""}|${currentUserId}`;
  React3.useEffect(() => {
    patchForm({ submitting: false, copied: false, feedback: null });
  }, [contextKey]);
  const servers = Array.isArray(state.linkedServers) ? state.linkedServers : [];
  const canManage = Boolean(state.linkedServersEnabled);
  const isSelfHosted = state.serverMode === "self-hosted";
  const currentOrigin = typeof state.serverOrigin === "string" ? state.serverOrigin.replace(/\/+$/, "") : "";
  const handleCreate = async () => {
    const trimmedName = form.name.trim();
    const trimmedOrigin = form.serverOrigin.trim();
    if (!trimmedName || !trimmedOrigin || form.submitting || state.busy) return;
    patchForm({ submitting: true, feedback: null, copied: false });
    try {
      const res = await cloudStore.createLinkedServer?.({
        name: trimmedName,
        serverOrigin: trimmedOrigin,
        allowAnyWisleUser: Boolean(form.allowAny)
      });
      if (res?.stale) return;
      if (res && res.ok === false) {
        patchForm({ feedback: { tone: "error", text: res.error || t("account.linkedActionFailed") } });
        return;
      }
      patchForm({
        name: "",
        serverOrigin: "",
        allowAny: false,
        feedback: { tone: "ok", text: t("account.linkedCreateSuccess") }
      });
    } catch (err) {
      patchForm({
        feedback: { tone: "error", text: err instanceof Error ? err.message : t("account.linkedActionFailed") }
      });
    } finally {
      patchForm({ submitting: false });
    }
  };
  const handleCopy = async () => {
    const text = String(state.lastLinkedServerSecret?.oidcEnvSnippet || state.lastLinkedServerSecret?.oidcClientSecret || "");
    if (!text) return;
    try {
      const ok = await copySnippetText(text);
      if (ok) patchForm({ copied: true });
    } catch {
    }
  };
  return h3(
    "div",
    { className: "dshc-col", "data-cloud-section": "linked-servers" },
    h3(
      "div",
      { className: "dshc-rowBetween" },
      h3(
        "div",
        { className: "dshc-row" },
        h3("span", { className: "dshc-fieldLabel" }, t("account.linkedTitle")),
        h3(
          "span",
          { "data-cloud-current-node-badge": isSelfHosted ? "self-hosted" : "official" },
          h3(import_dsh_client_ui_primitives3.Tag, { tone: "outline" }, isSelfHosted ? t("launcher.selfHosted") : t("launcher.officialCloud"))
        )
      ),
      isSelfHosted ? h3(
        import_dsh_client_ui_primitives3.Button,
        {
          type: "button",
          variant: "outline",
          size: "sm",
          "data-linked-action": "switch-official",
          disabled: Boolean(state.busy),
          onClick: () => cloudStore.switchLinkedServer?.({ mode: "official" })
        },
        t("account.linkedSwitchOfficial")
      ) : null
    ),
    !canManage && state.linkedServersCached ? h3("div", { className: "dshc-caption", "data-linked-cached-hint": "true" }, t("account.linkedCachedHint")) : null,
    state.lastLinkedServerSecret ? h3(LinkedServerSecretBanner, {
      secretReceipt: state.lastLinkedServerSecret,
      copied: form.copied,
      onCopy: () => void handleCopy(),
      onDismiss: () => {
        patchForm({ copied: false });
        cloudStore.dismissLinkedServerSecret?.();
      },
      t
    }) : null,
    servers.length === 0 ? h3("div", { className: "dshc-caption", "data-linked-empty": "true" }, t("account.linkedEmpty")) : h3(
      "div",
      { className: "dshc-list" },
      servers.map((srv) => h3(LinkedServerRow, {
        key: srv.id,
        srv,
        isCurrent: Boolean(currentOrigin && srv.serverOrigin === currentOrigin),
        busy: Boolean(state.busy),
        canManage,
        onConnect: (target) => cloudStore.switchLinkedServer?.({
          serverOrigin: target.serverOrigin,
          oidcProviderId: target.oidcProviderId || "wisle"
        }),
        onTogglePolicy: (target) => cloudStore.updateLinkedServer?.({
          id: target.id,
          allowAnyWisleUser: !target.allowAnyWisleUser
        }),
        onRotate: (target) => {
          patchForm({ copied: false });
          return cloudStore.rotateLinkedServerSecret?.({ id: target.id });
        },
        onDelete: (target) => cloudStore.deleteLinkedServer?.({ id: target.id }),
        t
      }))
    ),
    form.feedback ? h3("div", { className: form.feedback.tone === "error" ? "dshc-error" : "dshc-ok", "data-linked-feedback": form.feedback.tone }, form.feedback.text) : null,
    canManage ? h3(CreateLinkedServerForm, {
      name: form.name,
      serverOrigin: form.serverOrigin,
      allowAny: form.allowAny,
      submitting: form.submitting,
      disabled: Boolean(state.busy),
      onName: (v) => patchForm({ name: v }),
      onOrigin: (v) => patchForm({ serverOrigin: v }),
      onAllowAny: (v) => patchForm({ allowAny: v }),
      onSubmit: () => void handleCreate(),
      t
    }) : null
  );
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/SafeToast.js
var React4 = __toESM(require("react"), 1);
var Primitives3 = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);
var h4 = React4.createElement;
var isComponentType2 = (comp) => typeof comp === "function" || typeof comp === "object" && comp !== null && "$$typeof" in comp;
function SafeToast({ text, tone, holdMs = 4500, onDone }) {
  if (!text) return null;
  const Toast2 = Primitives3.Toast;
  if (isComponentType2(Toast2)) {
    return h4(Toast2, { text, tone, holdMs, onDone });
  }
  return h4(
    "div",
    {
      role: tone === "error" ? "alert" : "status",
      className: tone === "error" ? "dshc-error" : "dshc-ok",
      "data-toast-tone": tone,
      "data-cloud-toast": tone
    },
    text
  );
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/CloudAccountSection.js
var h5 = React5.createElement;
var isComponentType3 = (comp) => typeof comp === "function" || typeof comp === "object" && comp !== null && "$$typeof" in comp;
var FALLBACK_DEEPSEEK_STATE2 = Object.freeze({
  available: false,
  signedIn: false,
  signingIn: false,
  failed: false,
  phase: null,
  attemptId: null,
  authorizeUrl: null,
  links: { usageUrl: "", topUpUrl: "" },
  profile: null,
  balance: null,
  avatar: null,
  busy: false,
  error: ""
});
var DEVICE_STATE_KEYS = Object.freeze([
  "unpaired",
  "active",
  "signed-out",
  "foreign",
  "tombstone",
  "orphaned",
  "broken",
  "stopped"
]);
function formatDeviceState(t, stateName) {
  const key = DEVICE_STATE_KEYS.includes(stateName) ? stateName : "unpaired";
  return t(`account.deviceState.${key}`);
}
function SafeDisclosureRow({ icon, title, open, onToggle, children }) {
  const DisclosureRow2 = Primitives4.DisclosureRow;
  if (isComponentType3(DisclosureRow2)) {
    return h5(
      "div",
      { "data-cloud-advanced-toggle": open ? "open" : "closed" },
      h5(
        DisclosureRow2,
        {
          icon,
          title,
          open,
          expandable: true,
          expandOnRowClick: true,
          onToggle
        },
        children
      )
    );
  }
  return h5(
    "div",
    { className: "dshc-col" },
    h5(
      import_dsh_client_ui_primitives4.Button,
      {
        type: "button",
        variant: "ghost",
        size: "sm",
        "data-cloud-advanced-toggle": open ? "open" : "closed",
        "aria-expanded": open,
        onClick: onToggle
      },
      title
    ),
    open ? children : null
  );
}
function CardAvatar({ brand = false, avatarUrl = "", fallbackGlyph = "", fallbackIcon = null, onError }) {
  const [failed, setFailed] = React5.useState(false);
  React5.useEffect(() => {
    setFailed(false);
  }, [avatarUrl]);
  const className = brand ? "dshc-cardAvatar dshc-cardAvatarBrand" : "dshc-cardAvatar";
  if (avatarUrl && !failed) {
    return h5(
      "span",
      { className, "aria-hidden": "true" },
      h5("img", {
        className: "dshc-avatarImg",
        src: avatarUrl,
        alt: "",
        referrerPolicy: "no-referrer",
        onError: () => {
          setFailed(true);
          onError?.();
        }
      })
    );
  }
  if (fallbackIcon && !fallbackGlyph) {
    return h5("span", { className, "aria-hidden": "true" }, fallbackIcon);
  }
  return h5("span", { className, "aria-hidden": "true" }, fallbackGlyph || fallbackIcon);
}
function SpacesPanel({ state, t }) {
  const spaces = Array.isArray(state.spaces) ? state.spaces : [];
  if (spaces.length === 0) return null;
  return h5(
    "div",
    { className: "dshc-col", "data-cloud-section": "spaces" },
    h5("div", { className: "dshc-fieldLabel" }, t("account.spacesTitle")),
    h5(
      "div",
      { className: "dshc-list" },
      spaces.map((sp, index) => {
        const id = typeof sp === "string" ? sp : sp?.spaceId || sp?.id || String(index);
        const title = typeof sp === "object" && sp?.name ? sp.name : id;
        const active = id === state.activeSpaceId;
        const machineSize = typeof sp === "object" && sp?.sandboxMachineSize === "m_2c4g" ? t("account.subMachineM2c4g") : t("account.subMachineS1c2g");
        return h5(
          "div",
          { key: id, className: "dshc-listItem" },
          h5("span", null, title),
          h5(
            "div",
            { className: "dshc-row" },
            h5("span", { "data-cloud-space-machine": id }, h5(import_dsh_client_ui_primitives4.Tag, { tone: "outline" }, machineSize)),
            active ? h5(import_dsh_client_ui_primitives4.Tag, { tone: "outline" }, t("account.spaceActive")) : null
          )
        );
      })
    )
  );
}
function DevicesPanel({ state, cloudStore, t }) {
  const devices = Array.isArray(state.devices) ? state.devices : [];
  const spaceId = state.activeSpaceId || "";
  const currentDevState = deviceStateNameOf(state);
  const deviceReason = state.deviceState?.reason || "";
  return h5(
    "div",
    { className: "dshc-col", "data-cloud-section": "devices" },
    h5(
      "div",
      { className: "dshc-rowBetween" },
      h5(
        "div",
        { className: "dshc-row" },
        h5("span", { className: "dshc-fieldLabel" }, t("account.devicesTitle")),
        h5(import_dsh_client_ui_primitives4.Tag, { tone: "outline" }, formatDeviceState(t, currentDevState))
      ),
      h5(
        import_dsh_client_ui_primitives4.Button,
        {
          type: "button",
          variant: "ghost",
          size: "sm",
          disabled: state.busy,
          onClick: () => void cloudStore.listDevices(spaceId ? { spaceId } : void 0)
        },
        t("account.devicesRefresh")
      )
    ),
    deviceReason ? h5("div", { className: "dshc-caption" }, deviceReason) : null,
    currentDevState === "foreign" ? h5(
      "div",
      { className: "dshc-listItem", "data-foreign-device-banner": "true" },
      h5(
        "div",
        { className: "dshc-col dshc-grow" },
        h5("strong", null, t("account.foreignTitle")),
        h5("div", { className: "dshc-caption" }, t("account.foreignDesc"))
      ),
      h5(
        "div",
        { className: "dshc-row" },
        h5(
          import_dsh_client_ui_primitives4.Button,
          {
            type: "button",
            variant: "primary",
            size: "sm",
            className: "dshc-btnPrimary",
            disabled: state.busy,
            onClick: () => void cloudStore.confirmForeignDevice({ spaceId, action: "replace" })
          },
          t("account.foreignReplace")
        ),
        h5(
          import_dsh_client_ui_primitives4.Button,
          {
            type: "button",
            variant: "ghost",
            size: "sm",
            disabled: state.busy,
            onClick: () => void cloudStore.confirmForeignDevice({ spaceId, action: "cancel" })
          },
          t("account.foreignCancel")
        )
      )
    ) : null,
    devices.length === 0 ? h5("div", { className: "dshc-caption" }, t("account.devicesEmpty")) : h5(
      "div",
      { className: "dshc-list" },
      devices.map((dev, idx) => {
        const deviceId = dev?.deviceId || dev?.id || String(idx);
        const name2 = dev?.name || dev?.hostname || deviceId;
        const devState = dev?.state || "active";
        return h5(
          "div",
          { key: deviceId, className: "dshc-listItem" },
          h5(
            "div",
            { className: "dshc-col" },
            h5("span", null, name2),
            h5("span", { className: "dshc-caption dshc-mono" }, `${deviceId} \xB7 ${formatDeviceState(t, devState)}`)
          ),
          h5(
            import_dsh_client_ui_primitives4.Button,
            {
              type: "button",
              variant: "ghost",
              size: "sm",
              disabled: state.busy || devState === "tombstone",
              onClick: () => void cloudStore.revokeDevice({ deviceId, reason: "revoked" })
            },
            t("account.revokeDevice")
          )
        );
      })
    )
  );
}
function TrustAndGrantsPanel({ state, cloudStore, t }) {
  const [scope, setScope] = React5.useState("read-only");
  const [workspacePath, setWorkspacePath] = React5.useState("");
  const [logicalRepoKey, setLogicalRepoKey] = React5.useState("");
  const [label, setLabel] = React5.useState("");
  const [ttlDays, setTtlDays] = React5.useState("30");
  const grants = Array.isArray(state.standingGrants) ? state.standingGrants : [];
  const trust = state.trustMode || {};
  const effectiveTrustMode = trust.effectiveMode || trust.mode || "enforce";
  const downgradeLocked = Boolean(trust.lockedToEnforce || trust.canDowngrade === false);
  const grantsLocked = trust.canIssueStandingGrant === false;
  const handleGrant = () => {
    if (grantsLocked) return;
    const parsed = Number.parseInt(ttlDays, 10);
    const clampedDays = Number.isFinite(parsed) ? Math.min(30, Math.max(1, parsed)) : 30;
    const trimmedPath = workspacePath.trim();
    const trimmedRepo = logicalRepoKey.trim();
    if (!trimmedPath && !trimmedRepo) return;
    void cloudStore.grantStanding({
      scope: scope === "run" ? "run" : "read-only",
      ...trimmedPath ? { workspacePath: trimmedPath } : {},
      ...trimmedRepo ? { logicalRepoKey: trimmedRepo } : {},
      ttlDays: clampedDays,
      ...label.trim() ? { label: label.trim() } : {}
    });
    setWorkspacePath("");
    setLogicalRepoKey("");
    setLabel("");
  };
  return h5(
    "div",
    { className: "dshc-col", "data-cloud-section": "trust-grants" },
    h5(
      "div",
      { className: "dshc-rowBetween" },
      h5("span", { className: "dshc-fieldLabel" }, t("account.trustTitle")),
      h5(
        import_dsh_client_ui_primitives4.Tag,
        { tone: "outline", "data-seal-status": trust.sealIntact === false ? "tampered" : "intact" },
        trust.tamperDetected || trust.sealIntact === false ? t("account.sealTampered") : t("account.sealIntact")
      )
    ),
    h5("div", { className: "dshc-caption" }, t("account.trustDesc")),
    downgradeLocked ? h5("div", { className: "dshc-error", "data-trust-locked": "true" }, trust.reason || t("account.lockedEnforce")) : null,
    h5(
      "div",
      { className: "dshc-row", role: "group", "aria-label": t("account.trustTitle") },
      TRUST_MODES.map((mode) => h5(
        import_dsh_client_ui_primitives4.Button,
        {
          key: mode,
          type: "button",
          variant: effectiveTrustMode === mode ? "primary" : "ghost",
          size: "sm",
          "aria-pressed": effectiveTrustMode === mode,
          disabled: state.busy || downgradeLocked && mode !== "enforce",
          onClick: () => void cloudStore.setTrustMode({ mode })
        },
        t(`account.trust.${mode}`)
      ))
    ),
    h5("div", { className: "dshc-fieldLabel", style: { marginTop: 4 } }, t("account.grantsTitle")),
    grants.length === 0 ? h5("div", { className: "dshc-caption" }, t("account.grantsEmpty")) : h5(
      "div",
      { className: "dshc-list" },
      grants.map((grant, idx) => {
        const grantId = grant?.grantId || grant?.id || String(idx);
        const desc = grant?.label || grant?.pathPrefixes?.[0] || grant?.logicalRepoKey || grantId;
        const tier = grant?.allowedTier || grant?.scope || "read-only";
        return h5(
          "div",
          { key: grantId, className: "dshc-listItem" },
          h5(
            "div",
            { className: "dshc-col" },
            h5("span", null, desc),
            h5("span", { className: "dshc-caption dshc-mono" }, `${tier} \xB7 ${grantId}`)
          ),
          h5(
            import_dsh_client_ui_primitives4.Button,
            {
              type: "button",
              variant: "ghost",
              size: "sm",
              disabled: state.busy,
              onClick: () => void cloudStore.revokeStanding({ grantId })
            },
            t("account.grantRevoke")
          )
        );
      })
    ),
    h5(
      "div",
      { className: "dshc-grantForm" },
      h5(
        "div",
        { className: "dshc-grantRow1" },
        h5(import_dsh_client_ui_primitives4.SettingsSelect, {
          variant: "inline",
          portal: true,
          value: scope,
          options: [
            { id: "read-only", label: t("account.grantScopeReadOnly") },
            { id: "run", label: t("account.grantScopeRun") }
          ],
          onChange: (next) => setScope(next),
          "aria-label": t("account.grantScope")
        }),
        h5(import_dsh_client_ui_primitives4.Input, {
          value: workspacePath,
          onChange: (e) => setWorkspacePath(e?.target ? e.target.value : String(e || "")),
          placeholder: t("account.grantPathPlaceholder")
        }),
        h5(import_dsh_client_ui_primitives4.Input, {
          value: ttlDays,
          onChange: (e) => setTtlDays(e?.target ? e.target.value : String(e || "")),
          placeholder: t("account.grantTtlPlaceholder")
        })
      ),
      h5(
        "div",
        { className: "dshc-grantRow2" },
        h5(import_dsh_client_ui_primitives4.Input, {
          value: logicalRepoKey,
          onChange: (e) => setLogicalRepoKey(e?.target ? e.target.value : String(e || "")),
          placeholder: t("account.grantRepoPlaceholder")
        }),
        h5(import_dsh_client_ui_primitives4.Input, {
          value: label,
          onChange: (e) => setLabel(e?.target ? e.target.value : String(e || "")),
          placeholder: t("account.grantLabelPlaceholder")
        }),
        h5(
          import_dsh_client_ui_primitives4.Button,
          {
            type: "button",
            variant: "outline",
            size: "sm",
            disabled: state.busy || grantsLocked || !workspacePath.trim() && !logicalRepoKey.trim(),
            onClick: handleGrant
          },
          t("account.grantAdd")
        )
      )
    )
  );
}
function formatBillingMoney(cents, currency = "USD") {
  if (cents === null || cents === void 0 || !Number.isFinite(Number(cents))) return "-";
  const numeric = Number(cents);
  const sign = numeric < 0 ? "-" : "";
  const formatted = (Math.abs(numeric) / 100).toFixed(2);
  const code = String(currency || "USD").toUpperCase();
  if (code === "CNY") return `${sign}\xA5${formatted}`;
  if (code === "USD") return `${sign}$${formatted}`;
  return `${sign}${formatted} ${code}`;
}
function BillingLedgerList({ ledger, currency, t }) {
  if (!Array.isArray(ledger) || ledger.length === 0) {
    return h5("div", { className: "dshc-caption", "data-cloud-billing": "ledger-empty" }, t("account.billingLedgerEmpty"));
  }
  return h5(
    "div",
    { className: "dshc-list", "data-cloud-billing": "ledger" },
    ledger.slice(0, 10).map((entry, idx) => {
      const id = String(entry?.id || idx);
      const desc = entry?.description || entry?.kind || id;
      return h5(
        "div",
        { key: id, className: "dshc-listItem", "data-cloud-ledger-item": id },
        h5(
          "div",
          { className: "dshc-col" },
          h5("span", null, desc),
          h5("span", { className: "dshc-caption dshc-mono" }, entry?.kind || "usage")
        ),
        h5("span", { className: "dshc-mono" }, formatBillingMoney(entry?.amountCents, currency))
      );
    })
  );
}
function formatComputeHours(minutes, multiplier) {
  const numeric = Number(minutes);
  if (!Number.isFinite(numeric) || numeric <= 0) return "0";
  const hours = numeric / (60 * multiplier);
  const rounded = Math.round(hours * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
function formatExpiryDate(ms) {
  if (ms === null || ms === void 0 || !Number.isFinite(Number(ms)) || Number(ms) <= 0) return "";
  return new Date(Number(ms)).toISOString().slice(0, 10);
}
function resolveMachineDisabledReason(sub, activeSpace, activeSpaceId, t) {
  if (!activeSpaceId) return t("account.subMachineDisabledNoSpace");
  const role = typeof activeSpace?.role === "string" ? activeSpace.role.trim().toLowerCase() : "";
  if (typeof activeSpace?.sandboxConfigAllowed === "boolean") {
    if (activeSpace.sandboxConfigAllowed) return "";
    return role && role !== "owner" && role !== "admin" ? t("account.subMachineDisabledRole") : t("account.subMachineDisabledFree");
  }
  const noAllowedSizes = Array.isArray(sub.allowedMachineSizes) && sub.allowedMachineSizes.length === 0;
  if (sub.enforcementEnabled && (sub.planId === "free" || !sub.allowCloudSandbox || noAllowedSizes)) {
    return t("account.subMachineDisabledFree");
  }
  if (role && role !== "owner" && role !== "admin") {
    return t("account.subMachineDisabledRole");
  }
  return "";
}
var SANDBOX_MACHINE_OPTIONS = Object.freeze([
  Object.freeze({ id: "s_1c2g", labelKey: "account.subMachineS1c2g" }),
  Object.freeze({ id: "m_2c4g", labelKey: "account.subMachineM2c4g" })
]);
var WALLET_STATUS_META = Object.freeze({
  active: Object.freeze({ key: "account.walletStatusActive", tone: "outline" }),
  frozen: Object.freeze({ key: "account.walletStatusFrozen", tone: "danger" }),
  exhausted: Object.freeze({ key: "account.walletStatusExhausted", tone: "warning" }),
  suspended: Object.freeze({ key: "account.walletStatusSuspended", tone: "danger" })
});
function formatWalletStatusMeta(rawStatus, t) {
  const status = typeof rawStatus === "string" ? rawStatus.trim().toLowerCase() : "";
  if (!status) return null;
  const known = WALLET_STATUS_META[status];
  if (known) return { label: t(known.key), tone: known.tone };
  return { label: String(rawStatus).trim(), tone: "outline" };
}
function BillingSummaryPanel({ state, cloudStore, t }) {
  const [localBillingState, setLocalBillingState] = React5.useState(
    /** @type {{ key: string, summary: Record<string, any> } | null} */
    null
  );
  const [loading, setLoading] = React5.useState(false);
  const [redeemCode, setRedeemCode] = React5.useState("");
  const [redeeming, setRedeeming] = React5.useState(false);
  const [redeemFeedbackState, setRedeemFeedbackState] = React5.useState(
    /** @type {{ key: string, seq: number, tone: 'ok' | 'error', text: string } | null} */
    null
  );
  const [updatingMachine, setUpdatingMachine] = React5.useState(false);
  const [machineFeedbackState, setMachineFeedbackState] = React5.useState(
    /** @type {{ key: string, seq: number, tone: 'ok' | 'error', text: string } | null} */
    null
  );
  const spacesList = Array.isArray(state.spaces) ? state.spaces : [];
  const activeSpace = spacesList.find((sp) => (sp?.spaceId || sp?.id) === state.activeSpaceId) || spacesList[0] || null;
  const activeSpaceId = String(state.activeSpaceId || activeSpace?.spaceId || activeSpace?.id || "");
  const currentUserId = String(state.user?.id || state.user?.userId || "").trim();
  const contextKey = `${Boolean(state.signedIn)}|${state.serverOrigin || ""}|${currentUserId}|${activeSpaceId}`;
  const contextKeyRef = React5.useRef(contextKey);
  const billingReqRef = React5.useRef(0);
  const redeemReqRef = React5.useRef(0);
  const machineReqRef = React5.useRef(0);
  const feedbackSeqRef = React5.useRef(0);
  contextKeyRef.current = contextKey;
  const localBilling = localBillingState && localBillingState.key === contextKey ? localBillingState.summary : null;
  const redeemFeedback = redeemFeedbackState && redeemFeedbackState.key === contextKey ? redeemFeedbackState : null;
  const machineFeedback = machineFeedbackState && machineFeedbackState.key === contextKey ? machineFeedbackState : null;
  const loadBilling = async () => {
    const reqId = ++billingReqRef.current;
    const capturedKey = contextKeyRef.current;
    const queryOpts = activeSpaceId ? { spaceId: activeSpaceId } : void 0;
    setLoading(true);
    try {
      if (typeof cloudStore?.getBillingSummary === "function") {
        const res = await cloudStore.getBillingSummary(queryOpts);
        if (reqId !== billingReqRef.current || contextKeyRef.current !== capturedKey) return;
        if (res?.summary) setLocalBillingState({ key: capturedKey, summary: res.summary });
        return;
      }
      const raw = await globalThis?.window?.shell?.cloud?.getBillingSummary?.(queryOpts);
      if (reqId !== billingReqRef.current || contextKeyRef.current !== capturedKey) return;
      const normalized = normalizeBillingSummary(raw);
      if (normalized) setLocalBillingState({ key: capturedKey, summary: normalized });
    } catch {
      if (reqId === billingReqRef.current && contextKeyRef.current === capturedKey) {
        setLocalBillingState(null);
      }
    } finally {
      if (reqId === billingReqRef.current && contextKeyRef.current === capturedKey) setLoading(false);
    }
  };
  React5.useEffect(() => {
    billingReqRef.current += 1;
    redeemReqRef.current += 1;
    machineReqRef.current += 1;
    setLocalBillingState(null);
    setRedeemFeedbackState(null);
    setMachineFeedbackState(null);
    setLoading(false);
    setRedeeming(false);
    setUpdatingMachine(false);
  }, [contextKey]);
  React5.useEffect(() => {
    if (!state.signedIn || state.billingSummary?.loaded) return;
    void loadBilling();
  }, [state.signedIn, contextKey]);
  const rawSummary = state.billingSummary || localBilling;
  const summary = rawSummary && rawSummary.loaded ? rawSummary : normalizeBillingSummary(rawSummary);
  const currency = summary?.currency || "USD";
  const quotaText = !summary ? "-" : `${formatBillingMoney(summary.usedThisPeriodCents, currency)} / ${summary.quotaLimitCents === null ? t("account.billingQuotaUnlimited") : formatBillingMoney(summary.quotaLimitCents, currency)}`;
  const sub = summary?.subscription || null;
  const activeSpaceName = String(activeSpace?.name || activeSpaceId || t("account.subMachineDefaultSpace"));
  const spaceOwnerId = typeof activeSpace?.ownerUserId === "string" ? activeSpace.ownerUserId.trim() : "";
  const isOwnedActiveSpace = Boolean(
    activeSpaceId && spaceOwnerId && currentUserId && spaceOwnerId === currentUserId
  );
  const isNonOwnerSpace = Boolean(activeSpace && !isOwnedActiveSpace);
  const redeemSpaceId = isOwnedActiveSpace ? activeSpaceId : void 0;
  const currentMachineSize = activeSpace?.sandboxMachineSize === "m_2c4g" ? "m_2c4g" : activeSpace?.sandboxMachineSize === "s_1c2g" ? "s_1c2g" : sub?.defaultMachineSize || "s_1c2g";
  const machineDisabledReason = sub ? resolveMachineDisabledReason(sub, activeSpace, activeSpaceId, t) : "";
  const expiryDate = sub ? formatExpiryDate(sub.currentPeriodEndMs) : "";
  const computeProgressPct = sub && sub.includedComputeMinutes > 0 ? Math.min(100, Math.max(0, Math.round(sub.remainingComputeMinutes / sub.includedComputeMinutes * 100))) : 0;
  const subStatusLabel = sub ? sub.status === "expired" ? t("account.subStatusExpired") : sub.status === "active" ? t("account.subStatusActive") : sub.status : "";
  const subStatusTone = sub?.status === "expired" ? "warning" : "outline";
  const walletStatus = formatWalletStatusMeta(summary?.status, t);
  const handleRedeem = async () => {
    const trimmed = redeemCode.trim().toUpperCase();
    if (!trimmed || redeeming || state.busy) return;
    const reqId = ++redeemReqRef.current;
    const capturedKey = contextKeyRef.current;
    setRedeeming(true);
    setRedeemFeedbackState(null);
    try {
      const payload = { code: trimmed, ...redeemSpaceId ? { spaceId: redeemSpaceId } : {} };
      const res = typeof cloudStore?.redeemSubscriptionCode === "function" ? await cloudStore.redeemSubscriptionCode(payload) : await globalThis?.window?.shell?.cloud?.redeemSubscriptionCode?.(payload);
      if (reqId !== redeemReqRef.current || contextKeyRef.current !== capturedKey || res?.stale) return;
      if (res && res.ok === false) {
        setRedeemFeedbackState({ key: capturedKey, seq: ++feedbackSeqRef.current, tone: "error", text: res.error || t("account.subRedeemError") });
        return;
      }
      setRedeemCode("");
      const planLabel = res?.result?.subscription?.planName || res?.subscription?.planName || "";
      setRedeemFeedbackState({
        key: capturedKey,
        seq: ++feedbackSeqRef.current,
        tone: "ok",
        text: planLabel ? t("account.subRedeemSuccessPlan", { plan: planLabel }) : t("account.subRedeemSuccess")
      });
    } catch (err) {
      if (reqId === redeemReqRef.current && contextKeyRef.current === capturedKey) {
        setRedeemFeedbackState({
          key: capturedKey,
          seq: ++feedbackSeqRef.current,
          tone: "error",
          text: err instanceof Error ? err.message : t("account.subRedeemError")
        });
      }
    } finally {
      if (reqId === redeemReqRef.current && contextKeyRef.current === capturedKey) setRedeeming(false);
    }
  };
  const handleMachineSizeChange = async (machineSize) => {
    if (!activeSpaceId || machineDisabledReason || updatingMachine || state.busy) return;
    if (machineSize === currentMachineSize) return;
    const reqId = ++machineReqRef.current;
    const capturedKey = contextKeyRef.current;
    setUpdatingMachine(true);
    setMachineFeedbackState(null);
    try {
      const payload = { spaceId: activeSpaceId, machineSize };
      const res = typeof cloudStore?.setSpaceSandboxConfig === "function" ? await cloudStore.setSpaceSandboxConfig(payload) : await globalThis?.window?.shell?.cloud?.setSpaceSandboxConfig?.(payload);
      if (reqId !== machineReqRef.current || contextKeyRef.current !== capturedKey || res?.stale) return;
      if (res && res.ok === false) {
        setMachineFeedbackState({ key: capturedKey, seq: ++feedbackSeqRef.current, tone: "error", text: res.error || t("account.subMachineError") });
        return;
      }
      const sizeLabel = machineSize === "m_2c4g" ? t("account.subMachineM2c4g") : t("account.subMachineS1c2g");
      setMachineFeedbackState({ key: capturedKey, seq: ++feedbackSeqRef.current, tone: "ok", text: t("account.subMachineSaved", { size: sizeLabel }) });
    } catch (err) {
      if (reqId === machineReqRef.current && contextKeyRef.current === capturedKey) {
        setMachineFeedbackState({
          key: capturedKey,
          seq: ++feedbackSeqRef.current,
          tone: "error",
          text: err instanceof Error ? err.message : t("account.subMachineError")
        });
      }
    } finally {
      if (reqId === machineReqRef.current && contextKeyRef.current === capturedKey) setUpdatingMachine(false);
    }
  };
  return h5(
    "div",
    { className: "dshc-col", "data-cloud-section": "billing" },
    h5(
      "div",
      { className: "dshc-rowBetween" },
      h5(
        "div",
        { className: "dshc-row" },
        h5("span", { className: "dshc-fieldLabel" }, t("account.billingTitle")),
        sub ? h5("span", { "data-cloud-subscription": "plan-tag" }, h5(import_dsh_client_ui_primitives4.Tag, { tone: "outline" }, sub.planName)) : null,
        walletStatus ? h5("span", { "data-cloud-billing": "wallet-status" }, h5(import_dsh_client_ui_primitives4.Tag, { tone: walletStatus.tone }, walletStatus.label)) : null
      ),
      h5(
        import_dsh_client_ui_primitives4.Button,
        {
          type: "button",
          variant: "ghost",
          size: "sm",
          "data-cloud-action": "refresh-billing",
          loading,
          disabled: state.busy || loading,
          onClick: () => void loadBilling()
        },
        t("account.billingRefresh")
      )
    ),
    !summary ? h5("div", { className: "dshc-caption", "data-cloud-billing": "unavailable" }, t("account.billingUnavailable")) : h5(
      "div",
      { className: "dshc-col" },
      sub ? h5(
        "div",
        { className: "dshc-subBox", "data-cloud-subscription": "panel" },
        h5(
          "div",
          { className: "dshc-rowBetween" },
          h5(
            "div",
            { className: "dshc-row" },
            h5("span", { className: "dshc-fieldLabel" }, t("account.subPlanLabel")),
            h5("span", { "data-cloud-subscription": "plan-name" }, h5(import_dsh_client_ui_primitives4.Tag, { tone: "outline" }, sub.planName)),
            h5("span", { "data-cloud-subscription": "status" }, h5(import_dsh_client_ui_primitives4.Tag, { tone: subStatusTone }, subStatusLabel))
          ),
          expiryDate ? h5("span", { className: "dshc-caption", "data-cloud-subscription": "expiry" }, t("account.subExpiresAt", { date: expiryDate })) : null
        ),
        sub.planId === "free" && sub.enforcementEnabled ? h5("div", { className: "dshc-infoBanner", "data-cloud-subscription": "free-notice" }, t("account.subFreeNotice")) : null,
        h5(
          "div",
          { className: "dshc-statGrid" },
          h5(
            "div",
            { className: "dshc-statBox", "data-cloud-subscription": "compute" },
            h5("span", { className: "dshc-caption" }, t("account.subComputeMinutes")),
            h5("strong", { className: "dshc-mono" }, t("account.subComputeValue", {
              remaining: sub.remainingComputeMinutes,
              included: sub.includedComputeMinutes
            })),
            h5("div", { className: "dshc-progressTrack" }, h5("div", {
              className: "dshc-progressFill",
              style: { width: `${computeProgressPct}%` }
            })),
            h5("span", { className: "dshc-caption" }, t("account.subHoursEquivalent", {
              h1: formatComputeHours(sub.remainingComputeMinutes, 1),
              h2: formatComputeHours(sub.remainingComputeMinutes, 2)
            }))
          ),
          h5(
            "div",
            { className: "dshc-statBox", "data-cloud-subscription": "concurrency" },
            h5("span", { className: "dshc-caption" }, t("account.subConcurrency")),
            h5("strong", { className: "dshc-mono" }, `${sub.activeSandboxes} / ${sub.maxConcurrentSandboxes}`)
          )
        ),
        h5(
          "div",
          { className: "dshc-col", "data-cloud-subscription": "redeem" },
          h5("span", { className: "dshc-fieldLabel" }, t("account.subRedeemLabel")),
          h5(
            "div",
            { className: "dshc-row" },
            h5(import_dsh_client_ui_primitives4.Input, {
              className: "dshc-grow",
              value: redeemCode,
              "data-cloud-input": "redeem-code",
              "aria-label": t("account.subRedeemLabel"),
              placeholder: t("account.subRedeemPlaceholder"),
              onChange: (e) => setRedeemCode(e?.target ? e.target.value : String(e || ""))
            }),
            h5(
              import_dsh_client_ui_primitives4.Button,
              {
                type: "button",
                variant: "primary",
                size: "sm",
                className: "dshc-btnPrimary",
                "data-cloud-action": "redeem-code",
                loading: redeeming,
                disabled: Boolean(state.busy || redeeming || !redeemCode.trim()),
                onClick: () => handleRedeem()
              },
              t("account.subRedeemButton")
            )
          ),
          redeemFeedback ? h5(SafeToast, {
            key: `redeem:${redeemFeedback.seq}:${redeemFeedback.text}`,
            text: redeemFeedback.text,
            tone: redeemFeedback.tone === "error" ? "error" : "success",
            holdMs: redeemFeedback.tone === "error" ? 5e3 : 3500,
            onDone: () => setRedeemFeedbackState((cur) => cur && cur.seq === redeemFeedback.seq ? null : cur)
          }) : null,
          isNonOwnerSpace ? h5("div", { className: "dshc-caption", "data-cloud-subscription": "redeem-personal-hint" }, t("account.subRedeemPersonalHint")) : null
        ),
        h5(
          "div",
          { className: "dshc-col", "data-cloud-subscription": "machine-size" },
          h5("span", { className: "dshc-fieldLabel" }, t("account.subMachineTitle", { space: activeSpaceName })),
          h5(
            "div",
            { className: "dshc-row", role: "group", "aria-label": t("account.subMachineTitle", { space: activeSpaceName }) },
            SANDBOX_MACHINE_OPTIONS.map((opt) => {
              const disallowedByPlan = sub.enforcementEnabled && Array.isArray(sub.allowedMachineSizes) && sub.allowedMachineSizes.length > 0 && !sub.allowedMachineSizes.includes(opt.id);
              const active = currentMachineSize === opt.id;
              return h5(
                import_dsh_client_ui_primitives4.Button,
                {
                  key: opt.id,
                  type: "button",
                  variant: active ? "primary" : "outline",
                  size: "sm",
                  "data-cloud-machine-size": opt.id,
                  "aria-pressed": active,
                  disabled: Boolean(state.busy || updatingMachine || machineDisabledReason || disallowedByPlan),
                  onClick: () => handleMachineSizeChange(opt.id)
                },
                t(opt.labelKey)
              );
            })
          ),
          machineDisabledReason ? h5("div", { className: "dshc-caption", "data-cloud-machine-hint": "disabled" }, machineDisabledReason) : null,
          machineFeedback ? h5(SafeToast, {
            key: `machine:${machineFeedback.seq}:${machineFeedback.text}`,
            text: machineFeedback.text,
            tone: machineFeedback.tone === "error" ? "error" : "success",
            holdMs: machineFeedback.tone === "error" ? 5e3 : 3500,
            onDone: () => setMachineFeedbackState((cur) => cur && cur.seq === machineFeedback.seq ? null : cur)
          }) : null
        )
      ) : null,
      h5(
        "div",
        { className: "dshc-statGrid" },
        h5(
          "div",
          { className: "dshc-statBox", "data-cloud-billing": "balance" },
          h5("span", { className: "dshc-caption" }, t("account.billingBalance")),
          h5("strong", { className: "dshc-mono" }, formatBillingMoney(summary.balanceCents, currency))
        ),
        h5(
          "div",
          { className: "dshc-statBox", "data-cloud-billing": "usage" },
          h5("span", { className: "dshc-caption" }, t("account.billingUsage")),
          h5("strong", { className: "dshc-mono" }, quotaText)
        )
      ),
      h5("div", { className: "dshc-caption" }, t("account.billingLedgerTitle")),
      h5(BillingLedgerList, { ledger: summary.ledger, currency, t })
    )
  );
}
function WisleBrandGlyph() {
  return h5(
    "svg",
    {
      width: 18,
      height: 18,
      viewBox: "0 0 24 24",
      fill: "currentColor",
      "aria-hidden": "true"
    },
    h5("path", {
      d: "M3.2 14.3c0-4.4 3.6-7.6 8.3-7.6 3.7 0 6.5 2 7.5 5.1.8-.3 1.8-1 2.2-2.1.2-.5.8-.6 1.2-.3.5.4.7 1.3.4 2.4-.4 1.3-1.4 2.4-2.7 2.9-.7 1.7-2.4 2.8-4.7 2.8H7.1c-2.3 0-3.9-1.2-3.9-3.2Zm4.6-2.1a1.1 1.1 0 1 0 2.2 0 1.1 1.1 0 0 0-2.2 0Z"
    }),
    h5("path", {
      d: "M5.5 19.3c2-.9 3.6-.9 5.5 0 1.5.7 2.8.7 4.4 0 .6-.3 1.3 0 1.5.6.2.6 0 1.2-.6 1.5-2.1.9-4 .9-6 0-1.4-.6-2.6-.6-4.1 0-.6.3-1.2 0-1.5-.6-.2-.6 0-1.2.8-1.5Z",
      opacity: 0.72
    })
  );
}
function formatOriginHost(origin) {
  if (!origin || typeof origin !== "string") return "";
  try {
    return new URL(origin).host;
  } catch {
    return origin.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }
}
function WisleAccountCard({ state, cloudStore, onOpenServerModal, t }) {
  const [advancedOpen, setAdvancedOpen] = React5.useState(false);
  const user = state.user || {};
  const displayName = user.displayName || user.username || user.email || user.id || user.userId || t("account.wisleTitle");
  const avatarUrl = typeof user.avatarUrl === "string" && user.avatarUrl.trim() ? user.avatarUrl.trim() : "";
  const initialGlyph = String(displayName).trim().slice(0, 1).toUpperCase() || "W";
  const taskCount = Array.isArray(state.activeTunnelTasks) ? state.activeTunnelTasks.length : Number(state.activeTunnelTasks || 0);
  const serverHost = formatOriginHost(state.serverOrigin || "");
  const isCustomSelfHosted = state.serverMode === "self-hosted" && Boolean(serverHost);
  const subtitle = state.signedIn ? [user.email || "", serverHost || ""].filter(Boolean).join(" \xB7 ") : state.signInPending ? t("account.wisleWaiting") : isCustomSelfHosted ? t("account.wisleSummaryCustom", { host: serverHost }) : t("account.wisleSummarySignedOut");
  const currentDevState = deviceStateNameOf(state);
  const cardWarn = state.signedIn && (currentDevState === "foreign" || Boolean(state.trustMode?.tamperDetected));
  const oauthDisabled = isCustomSelfHosted && state.serverInfo?.oauth?.enabled === false;
  const accountCenterUrl = state.serverOrigin ? (() => {
    try {
      return new URL("/account", state.serverOrigin).toString();
    } catch {
      return "";
    }
  })() : "";
  const handlePrimarySignIn = () => {
    if (!cloudStore.isAvailable()) return;
    if (state.serverMode === "self-hosted" && (!state.serverOrigin || oauthDisabled)) {
      onOpenServerModal();
      return;
    }
    void cloudStore.signInOAuth();
  };
  return h5(
    "div",
    { className: cardWarn ? "dshc-card dshc-cardWarn" : "dshc-card", "data-cloud-section": "wisle" },
    h5(
      "div",
      { className: "dshc-cardHead" },
      h5(
        "div",
        { className: "dshc-cardIdentity" },
        state.signedIn ? h5(CardAvatar, {
          brand: true,
          avatarUrl,
          fallbackGlyph: initialGlyph
        }) : h5(CardAvatar, {
          brand: false,
          fallbackIcon: h5(WisleBrandGlyph)
        }),
        h5(
          "div",
          { className: "dshc-cardIdentityCopy" },
          h5(
            "div",
            { className: "dshc-cardTitle" },
            h5("span", null, state.signedIn ? displayName : t("account.wisleTitle")),
            h5(
              import_dsh_client_ui_primitives4.Tag,
              { tone: "outline" },
              state.signedIn ? state.tunnelConnected ? t("account.tunnelConnected") : t("account.wisleBadgeOnline") : t("account.wisleBadgeOffline")
            ),
            state.signedIn && state.billingSummary?.subscription?.planName ? h5("span", { "data-cloud-subscription": "header-plan" }, h5(import_dsh_client_ui_primitives4.Tag, { tone: "outline" }, state.billingSummary.subscription.planName)) : null
          ),
          subtitle ? h5("div", { className: "dshc-cardSub" }, subtitle) : null
        )
      ),
      state.signedIn ? h5(
        "div",
        { className: "dshc-row" },
        accountCenterUrl ? h5(
          import_dsh_client_ui_primitives4.Button,
          {
            type: "button",
            variant: "ghost",
            size: "sm",
            "data-wisle-action": "account-center",
            onClick: () => cloudStore.openExternalUrl?.(accountCenterUrl)
          },
          t("account.wisleAccountCenter")
        ) : null,
        h5(
          import_dsh_client_ui_primitives4.Button,
          {
            type: "button",
            variant: "outline",
            size: "sm",
            "data-wisle-action": "signout",
            loading: state.busy,
            disabled: state.busy,
            onClick: () => void cloudStore.signOut()
          },
          t("account.signOut")
        )
      ) : state.signInPending ? h5(
        "div",
        { className: "dshc-row", "data-cloud-oauth-pending": "true" },
        state.authorizeUrl ? h5(
          import_dsh_client_ui_primitives4.Button,
          {
            type: "button",
            variant: "outline",
            size: "sm",
            "data-wisle-action": "open-auth",
            onClick: () => cloudStore.openExternalUrl?.(state.authorizeUrl)
          },
          t("account.wisleOpenAuth")
        ) : null,
        h5(
          import_dsh_client_ui_primitives4.Button,
          {
            type: "button",
            variant: "ghost",
            size: "sm",
            "data-wisle-action": "cancel",
            "data-cloud-action": "cancel-oauth",
            disabled: Boolean(state.busy),
            onClick: () => void cloudStore.cancelSignIn?.()
          },
          t("account.oauthCancel")
        )
      ) : h5(
        import_dsh_client_ui_primitives4.Button,
        {
          type: "button",
          variant: "primary",
          size: "md",
          className: "dshc-btnPrimary",
          "data-wisle-action": oauthDisabled ? "open-server-modal" : "signin",
          loading: Boolean(state.busy),
          disabled: !cloudStore.isAvailable() || Boolean(state.busy),
          onClick: handlePrimarySignIn
        },
        oauthDisabled ? t("account.wislePasswordSignIn") : t("account.wisleSignIn")
      )
    ),
    !cloudStore.isAvailable() ? h5("div", { className: "dshc-caption" }, t("account.desktopRequired")) : state.signedIn ? h5(
      "div",
      { className: "dshc-col", "data-cloud-section": "identity" },
      taskCount > 0 ? h5("div", { className: "dshc-caption" }, t("account.activeTasks", { count: taskCount })) : null,
      currentDevState === "foreign" ? h5(
        "div",
        { className: "dshc-listItem", "data-foreign-device-banner": "true" },
        h5(
          "div",
          { className: "dshc-col dshc-grow" },
          h5("strong", null, t("account.foreignTitle")),
          h5("div", { className: "dshc-caption" }, t("account.foreignDesc"))
        ),
        h5(
          "div",
          { className: "dshc-row" },
          h5(
            import_dsh_client_ui_primitives4.Button,
            {
              type: "button",
              variant: "primary",
              size: "sm",
              className: "dshc-btnPrimary",
              disabled: state.busy,
              onClick: () => void cloudStore.confirmForeignDevice({ spaceId: state.activeSpaceId || "", action: "replace" })
            },
            t("account.foreignReplace")
          ),
          h5(
            import_dsh_client_ui_primitives4.Button,
            {
              type: "button",
              variant: "ghost",
              size: "sm",
              disabled: state.busy,
              onClick: () => void cloudStore.confirmForeignDevice({ spaceId: state.activeSpaceId || "", action: "cancel" })
            },
            t("account.foreignCancel")
          )
        )
      ) : null,
      h5("div", { className: "dshc-divider" }),
      h5(
        SafeDisclosureRow,
        {
          icon: h5(import_dsh_client_ui_primitives4.IconSettingsOutlineRegular, { size: 16 }),
          title: t("account.advancedTitle"),
          open: advancedOpen,
          onToggle: () => setAdvancedOpen((prev) => !prev)
        },
        h5(
          "div",
          { className: "dshc-advancedBody" },
          h5(CloudLinkedServersPanel, { state, cloudStore, t }),
          h5("div", { className: "dshc-divider" }),
          h5(SpacesPanel, { state, t }),
          h5(DevicesPanel, { state, cloudStore, t }),
          h5("div", { className: "dshc-divider" }),
          h5(BillingSummaryPanel, { state, cloudStore, t }),
          h5("div", { className: "dshc-divider" }),
          h5(TrustAndGrantsPanel, { state, cloudStore, t })
        )
      )
    ) : null
  );
}
function formatWalletList(wallets) {
  if (!Array.isArray(wallets) || wallets.length === 0) return "-";
  return wallets.map((w) => {
    const symbol = w?.currency === "CNY" ? "\xA5" : "$";
    const val = Number.parseFloat(String(w?.balance ?? "0"));
    return Number.isFinite(val) ? `${symbol}${val.toFixed(2)}` : `${symbol}0.00`;
  }).join(" / ");
}
function DeepSeekAccountCard({ state, deepseekStore, t }) {
  const FishLogo3 = Primitives4.FishLogo;
  const GlobeIcon = Primitives4.IconGlobeOutlineRegular;
  const fallbackIcon = isComponentType3(FishLogo3) ? h5(FishLogo3, { size: 18 }) : isComponentType3(GlobeIcon) ? h5(GlobeIcon, { size: 18 }) : h5(import_dsh_client_ui_primitives4.IconUserOutlineMedium, { size: 18 });
  const profile = state.profile || null;
  const title = state.signedIn ? profile?.name || profile?.contact || t("deepseek.title") : t("deepseek.title");
  const subtitle = state.signedIn ? state.signingIn ? t("deepseek.waiting") : profile?.contact || t("deepseek.loading") : state.signingIn ? t("deepseek.waiting") : t("deepseek.summarySignedOut");
  const avatarUrl = state.signedIn && state.avatar?.status === "ready" ? state.avatar.url : "";
  const initialGlyph = state.signedIn && profile?.name ? String(profile.name).trim().slice(0, 1).toUpperCase() : "";
  const primaryWallets = Array.isArray(state.balance?.wallets) ? state.balance.wallets : [];
  const bonusWallets = (Array.isArray(state.balance?.bonusWallets) ? state.balance.bonusWallets : []).filter((w) => Number.parseFloat(String(w?.balance ?? "0")) > 0);
  const openExternal = (event, kind, fallbackUrl) => {
    if (!fallbackUrl) return;
    if (typeof deepseekStore?.openPlatformUrl === "function") {
      event?.preventDefault?.();
      deepseekStore.openPlatformUrl(kind);
    }
  };
  return h5(
    "div",
    { className: "dshc-card", "data-cloud-section": "deepseek" },
    h5(
      "div",
      { className: "dshc-cardHead" },
      h5(
        "div",
        { className: "dshc-cardIdentity" },
        h5(CardAvatar, {
          brand: false,
          avatarUrl,
          fallbackGlyph: initialGlyph,
          fallbackIcon,
          onError: () => deepseekStore?.avatarFailed?.()
        }),
        h5(
          "div",
          { className: "dshc-cardIdentityCopy" },
          h5(
            "div",
            { className: "dshc-cardTitle" },
            h5("span", null, title),
            h5(
              import_dsh_client_ui_primitives4.Tag,
              { tone: "outline" },
              state.signedIn ? t("deepseek.signedIn") : t("deepseek.signedOut")
            )
          ),
          h5("div", { className: "dshc-cardSub" }, subtitle)
        )
      ),
      state.signedIn ? h5(
        import_dsh_client_ui_primitives4.Button,
        {
          type: "button",
          variant: "outline",
          size: "sm",
          "data-deepseek-action": "signout",
          loading: Boolean(state.busy),
          disabled: Boolean(state.busy),
          onClick: () => void deepseekStore?.signOut?.()
        },
        t("deepseek.signOut")
      ) : state.signingIn ? h5(
        "div",
        { className: "dshc-row" },
        state.authorizeUrl ? h5(
          import_dsh_client_ui_primitives4.Button,
          {
            type: "button",
            variant: "outline",
            size: "sm",
            "data-deepseek-action": "open-auth",
            onClick: () => deepseekStore?.openAuthorizeUrl?.()
          },
          t("deepseek.openAuth")
        ) : null,
        h5(
          import_dsh_client_ui_primitives4.Button,
          {
            type: "button",
            variant: "ghost",
            size: "sm",
            "data-deepseek-action": "cancel",
            disabled: Boolean(state.busy),
            onClick: () => void deepseekStore?.cancelSignIn?.()
          },
          t("deepseek.cancel")
        )
      ) : h5(
        import_dsh_client_ui_primitives4.Button,
        {
          type: "button",
          variant: "primary",
          size: "md",
          className: "dshc-btnPrimary",
          "data-deepseek-action": "signin",
          loading: Boolean(state.busy),
          disabled: !state.available || Boolean(state.busy),
          onClick: () => void deepseekStore?.signIn?.()
        },
        t("deepseek.signIn")
      )
    ),
    state.signedIn ? h5(
      "div",
      { className: "dshc-col" },
      h5("div", { className: "dshc-divider" }),
      h5(
        "div",
        { className: "dshc-statGrid" },
        h5(
          "div",
          { className: "dshc-statBox", "data-deepseek-balance": "primary" },
          h5("span", { className: "dshc-caption" }, t("deepseek.balance")),
          h5("span", { className: "dshc-amount" }, state.balance ? formatWalletList(primaryWallets) : t("deepseek.loading"))
        ),
        bonusWallets.length > 0 ? h5(
          "div",
          { className: "dshc-statBox", "data-deepseek-balance": "bonus" },
          h5("span", { className: "dshc-caption" }, t("deepseek.bonusBalance")),
          h5("span", { className: "dshc-amount" }, formatWalletList(bonusWallets))
        ) : null
      ),
      state.links?.usageUrl || state.links?.topUpUrl ? h5(
        "div",
        { className: "dshc-row" },
        state.links.usageUrl ? h5("a", {
          className: "dshc-link",
          href: state.links.usageUrl,
          target: "_blank",
          rel: "noreferrer",
          onClick: (e) => openExternal(e, "usage", state.links.usageUrl)
        }, t("deepseek.usage")) : null,
        state.links.topUpUrl ? h5("a", {
          className: "dshc-link",
          href: state.links.topUpUrl,
          target: "_blank",
          rel: "noreferrer",
          onClick: (e) => openExternal(e, "top-up", state.links.topUpUrl)
        }, t("deepseek.topUp")) : null
      ) : null
    ) : null
  );
}
function createCloudAccountSection({
  cloudStore,
  useCloudState,
  deepseekStore = null,
  useDeepSeekState = null
}) {
  return function CloudAccountSection({ indexOnly, t }) {
    const cloudState = useCloudState();
    const deepseekState = typeof useDeepSeekState === "function" ? useDeepSeekState() : FALLBACK_DEEPSEEK_STATE2;
    const [serverModalOpen, setServerModalOpen] = React5.useState(false);
    if (indexOnly) {
      return h5(
        "div",
        null,
        h5("h2", null, t("account.title")),
        h5("p", null, t("account.summary")),
        h5("span", null, t("account.wisleTitle")),
        h5("span", null, t("deepseek.title")),
        h5("span", null, t("launcher.selfHosted")),
        h5("span", null, t("account.linkedTitle")),
        h5("span", null, t("account.billingTitle")),
        h5("span", null, t("account.trustTitle")),
        h5("span", null, t("account.grantsTitle"))
      );
    }
    const activeError = cloudState.error || deepseekState.error || "";
    const clearToast = () => {
      if (cloudState.error || cloudState.notice) cloudStore.clearFeedback?.();
      if (deepseekState.error) deepseekStore?.clearError?.();
    };
    const customHost = cloudState.serverMode === "self-hosted" ? formatOriginHost(cloudState.serverOrigin || "") : "";
    const SettingsPage2 = Primitives4.SettingsPage;
    const SettingsPageHeader2 = Primitives4.SettingsPageHeader;
    const headerEl = isComponentType3(SettingsPageHeader2) ? h5(SettingsPageHeader2, { title: t("account.title"), description: t("account.summary") }) : h5(
      "div",
      { className: "dshc-pageHeader" },
      h5("h2", { className: "dshc-pageTitle" }, t("account.title")),
      h5("div", { className: "dshc-pageSub" }, t("account.summary"))
    );
    const content = [
      headerEl,
      activeError ? h5(SafeToast, {
        key: `err:${activeError}`,
        text: activeError,
        tone: "error",
        holdMs: 5e3,
        onDone: clearToast
      }) : null,
      !activeError && cloudState.notice ? h5(SafeToast, {
        key: `notice:${cloudState.notice}`,
        text: cloudState.notice,
        tone: "success",
        holdMs: 3500,
        onDone: clearToast
      }) : null,
      h5(WisleAccountCard, {
        key: "wisle-card",
        state: cloudState,
        cloudStore,
        onOpenServerModal: () => setServerModalOpen(true),
        t
      }),
      h5(DeepSeekAccountCard, { key: "deepseek-card", state: deepseekState, deepseekStore, t }),
      h5(
        "div",
        { key: "server-footer", className: "dshc-serverFooter" },
        h5(
          "button",
          {
            type: "button",
            className: "dshc-serverLink",
            "data-cloud-action": "open-server-modal",
            onClick: () => setServerModalOpen(true)
          },
          customHost ? t("account.serverCurrentCustom", { host: customHost }) : t("account.serverSwitchLink")
        )
      ),
      h5(CloudServerModal, {
        key: "server-modal",
        open: serverModalOpen,
        onClose: () => setServerModalOpen(false),
        state: cloudState,
        cloudStore,
        t
      })
    ];
    if (isComponentType3(SettingsPage2)) {
      return h5(
        "div",
        { "data-cloud-account-section": "true" },
        h5(SettingsPage2, null, ...content)
      );
    }
    return h5(
      "div",
      { className: "dshc-page", "data-cloud-account-section": "true" },
      ...content
    );
  };
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/ModelSyncExtras.js
var React6 = __toESM(require("react"), 1);
var Primitives5 = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);
var import_dsh_client_ui_primitives5 = require("@deepseek-ai/dsh-client-ui-primitives");
var h6 = React6.createElement;
var isComponentType4 = (comp) => typeof comp === "function" || typeof comp === "object" && comp !== null && "$$typeof" in comp;
function CloudOutlineGlyph() {
  return h6(
    "svg",
    { width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
    h6("path", {
      d: "M4.75 12.25h6.5a2.75 2.75 0 0 0 .44-5.46A4 4 0 0 0 4.08 5.6 2.75 2.75 0 0 0 4.75 12.25Z",
      stroke: "currentColor",
      strokeWidth: 1.25,
      strokeLinecap: "round",
      strokeLinejoin: "round"
    })
  );
}
function SyncInfoTip({ label }) {
  const Tooltip2 = Primitives5.Tooltip;
  const InfoIcon = Primitives5.IconInfoOutline14;
  const trigger = h6(
    "span",
    {
      className: "dshc-extrasTip",
      tabIndex: 0,
      "aria-label": label,
      ...!isComponentType4(Tooltip2) ? { title: label } : {}
    },
    isComponentType4(InfoIcon) ? h6(InfoIcon, { size: 14 }) : h6(
      "svg",
      { width: 13, height: 13, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
      h6("circle", { cx: 8, cy: 8, r: 6.25, stroke: "currentColor", strokeWidth: 1.25 }),
      h6("path", { d: "M8 7.2v3.6M8 5.1h.01", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" })
    )
  );
  if (isComponentType4(Tooltip2)) {
    return h6(Tooltip2, { label, portal: true, side: "top" }, trigger);
  }
  return trigger;
}
function providerKeyOf(provider) {
  if (!provider || typeof provider !== "object") return "";
  return String(provider.provider || provider.id || "");
}
function buildUserSecretPayload(fields) {
  if (fields.authKind === "oauth") {
    const accessToken = fields.credentialInput.trim();
    const refreshToken = fields.refreshInput.trim();
    const parsedExp = Number.parseInt(fields.expiresAtInput, 10);
    if (!accessToken || !refreshToken) return null;
    const expiresAtMs = Number.isFinite(parsedExp) && parsedExp > 0 ? parsedExp : Date.now() + 36e5;
    return { accessToken, refreshToken, expiresAtMs };
  }
  const apiKey = fields.credentialInput.trim();
  if (!apiKey) return null;
  const trimmedBase = fields.baseUrlInput.trim();
  return {
    apiKey,
    ...trimmedBase ? { baseUrl: trimmedBase } : {}
  };
}
function SecretUploadForm({ providerId, busy, onSubmit, onCancel, t }) {
  const [authKind, setAuthKind] = React6.useState("api_key");
  const [credentialInput, setCredentialInput] = React6.useState("");
  const [refreshInput, setRefreshInput] = React6.useState("");
  const [expiresAtInput, setExpiresAtInput] = React6.useState("");
  const [baseUrlInput, setBaseUrlInput] = React6.useState("");
  const secretPayload = buildUserSecretPayload({
    authKind,
    credentialInput,
    baseUrlInput,
    refreshInput,
    expiresAtInput
  });
  return h6(
    "div",
    { className: "dshc-col", "data-cloud-secret-form": providerId },
    h6("div", { className: "dshc-caption" }, t("modelSync.toggleDesc")),
    h6(
      "div",
      { className: "dshc-row" },
      h6(import_dsh_client_ui_primitives5.SettingsSelect, {
        variant: "inline",
        portal: true,
        value: authKind,
        options: [
          { id: "api_key", label: "API Key" },
          { id: "oauth", label: "OAuth Token" }
        ],
        onChange: (next) => setAuthKind(next),
        "aria-label": "Credential Type"
      })
    ),
    h6(import_dsh_client_ui_primitives5.Input, {
      type: "password",
      value: credentialInput,
      onChange: (e) => setCredentialInput(e?.target ? e.target.value : String(e || "")),
      placeholder: authKind === "oauth" ? "Access Token" : t("modelSync.secretPlaceholder"),
      "aria-label": authKind === "oauth" ? "Access Token" : t("modelSync.secretLabel")
    }),
    authKind === "oauth" ? h6(import_dsh_client_ui_primitives5.Input, {
      type: "password",
      value: refreshInput,
      onChange: (e) => setRefreshInput(e?.target ? e.target.value : String(e || "")),
      placeholder: "Refresh Token",
      "aria-label": "Refresh Token"
    }) : h6(import_dsh_client_ui_primitives5.Input, {
      value: baseUrlInput,
      onChange: (e) => setBaseUrlInput(e?.target ? e.target.value : String(e || "")),
      placeholder: t("modelSync.baseUrlPlaceholder"),
      "aria-label": t("modelSync.baseUrlLabel")
    }),
    authKind === "oauth" ? h6(import_dsh_client_ui_primitives5.Input, {
      value: expiresAtInput,
      onChange: (e) => setExpiresAtInput(e?.target ? e.target.value : String(e || "")),
      placeholder: "expiresAtMs (epoch ms, optional)",
      "aria-label": "expiresAtMs"
    }) : null,
    h6(
      "div",
      { className: "dshc-row" },
      h6(
        import_dsh_client_ui_primitives5.Button,
        {
          variant: "primary",
          size: "sm",
          className: "dshc-btnPrimary",
          disabled: busy || !secretPayload,
          loading: busy,
          onClick: () => {
            if (secretPayload) onSubmit(secretPayload);
          }
        },
        t("modelSync.confirmUpload")
      ),
      h6(
        import_dsh_client_ui_primitives5.Button,
        {
          variant: "ghost",
          size: "sm",
          disabled: busy,
          onClick: onCancel
        },
        t("modelSync.cancelUpload")
      )
    )
  );
}
function createModelSyncExtras({ cloudStore, useCloudState }) {
  return function ModelSyncExtras({ provider, t }) {
    const state = useCloudState();
    const providerId = providerKeyOf(provider);
    const [selectedScope, setSelectedScope] = React6.useState(
      /** @type {'personal' | 'space' | null} */
      null
    );
    const [uploadTarget, setUploadTarget] = React6.useState(
      /** @type {{ scope: 'personal' | 'space', spaceId: string } | null} */
      null
    );
    const secretPromptOpen = uploadTarget !== null;
    const [feedback, setFeedback] = React6.useState(
      /** @type {{ seq: number, kind: 'ok' | 'error', text: string } | null} */
      null
    );
    const feedbackSeqRef = React6.useRef(0);
    const pushFeedback = (kind, text) => {
      feedbackSeqRef.current += 1;
      setFeedback({ seq: feedbackSeqRef.current, kind, text });
    };
    if (!cloudStore.isAvailable() || !state.signedIn || !providerId || providerId === "deepseek-account") {
      return null;
    }
    const creds = Array.isArray(state.syncedCredentials) ? state.syncedCredentials : [];
    const providerCreds = creds.filter((item) => item && item.provider === providerId && item.enabled !== false);
    const personalSynced = providerCreds.some((item) => (item.scope || "personal") === "personal");
    const spaceSynced = providerCreds.some((item) => item.scope === "space");
    const hasAnySynced = personalSynced || spaceSynced;
    const scope = uploadTarget?.scope ?? selectedScope ?? (personalSynced ? "personal" : spaceSynced ? "space" : "personal");
    const matching = providerCreds.find((item) => (item.scope || "personal") === scope) || null;
    const enabled = Boolean(matching);
    const activeSpaceId = String(state.activeSpaceId || "").trim();
    const disableSync = async () => {
      setFeedback(null);
      const targetSpaceId = scope === "space" ? String(matching?.spaceId || activeSpaceId || "").trim() : "";
      if (scope === "space" && !targetSpaceId && !matching?.id) {
        pushFeedback("error", t("modelSync.noActiveSpace"));
        return;
      }
      const res = await cloudStore.setCredentialSync({
        provider: providerId,
        scope,
        enabled: false,
        revokeUpstream: false,
        ...matching?.id ? { credentialId: matching.id } : {},
        ...scope === "space" && targetSpaceId ? { spaceId: targetSpaceId } : {}
      });
      if (res && res.ok !== false) {
        setUploadTarget(null);
        pushFeedback("ok", t("modelSync.offNotice"));
      } else {
        pushFeedback("error", res?.error || "Credential unsync failed");
      }
    };
    const handleToggle = (nextEnabled) => {
      setFeedback(null);
      if (nextEnabled) {
        if (scope === "space" && !activeSpaceId) {
          pushFeedback("error", t("modelSync.noActiveSpace"));
          return;
        }
        setSelectedScope(scope);
        setUploadTarget({ scope, spaceId: scope === "space" ? activeSpaceId : "" });
        return;
      }
      void disableSync();
    };
    const submitSecretUpload = async (secret) => {
      setFeedback(null);
      const targetScope = uploadTarget?.scope || scope;
      const targetSpaceId = targetScope === "space" ? String(uploadTarget ? uploadTarget.spaceId : activeSpaceId).trim() : "";
      if (targetScope === "space" && !targetSpaceId) {
        pushFeedback("error", t("modelSync.noActiveSpace"));
        return;
      }
      const res = await cloudStore.setCredentialSync({
        provider: providerId,
        scope: targetScope,
        enabled: true,
        ...targetScope === "space" ? { spaceId: targetSpaceId } : {},
        secret,
        revokeUpstream: false
      });
      if (res && res.ok !== false) {
        setUploadTarget(null);
        pushFeedback("ok", t("modelSync.onNotice"));
      } else {
        pushFeedback("error", res?.error || "Credential sync failed");
      }
    };
    return h6(
      "div",
      { className: "dshc-extras", "data-cloud-provider-extras": providerId },
      h6(
        "div",
        { className: "dshc-extrasRow" },
        h6(
          "div",
          { className: "dshc-extrasLead" },
          h6(CloudOutlineGlyph),
          h6("span", null, t("modelSync.shortTitle")),
          h6(SyncInfoTip, { label: t("modelSync.toggleDesc") }),
          enabled ? h6("span", { className: "dshc-caption" }, `\xB7 ${t("modelSync.syncedStatus")}`) : null
        ),
        h6(
          "div",
          { className: "dshc-extrasControls" },
          hasAnySynced || secretPromptOpen || selectedScope !== null ? h6(import_dsh_client_ui_primitives5.SettingsSelect, {
            size: "sm",
            variant: "inline",
            portal: true,
            value: scope,
            options: [
              { id: "personal", label: t("modelSync.scopePersonal") },
              { id: "space", label: t("modelSync.scopeSpace") }
            ],
            onChange: (next) => {
              if (next === "space" && !activeSpaceId) {
                pushFeedback("error", t("modelSync.noActiveSpace"));
                return;
              }
              setSelectedScope(next);
              if (uploadTarget !== null) {
                setUploadTarget({ scope: next, spaceId: next === "space" ? activeSpaceId : "" });
              }
              setFeedback(null);
            },
            "aria-label": t("modelSync.scopeLabel")
          }) : null,
          h6(import_dsh_client_ui_primitives5.Switch, {
            checked: enabled,
            disabled: state.busy,
            label: t("modelSync.toggleLabel"),
            onChange: handleToggle
          })
        )
      ),
      feedback ? h6(SafeToast, {
        key: `sync:${feedback.seq}:${feedback.text}`,
        text: feedback.text,
        tone: feedback.kind === "error" ? "error" : "success",
        holdMs: feedback.kind === "error" ? 5e3 : 3500,
        onDone: () => setFeedback((cur) => cur && cur.seq === feedback.seq ? null : cur)
      }) : null,
      secretPromptOpen ? h6(SecretUploadForm, {
        providerId,
        busy: state.busy,
        onSubmit: (secret) => {
          void submitSecretUpload(secret);
        },
        onCancel: () => setUploadTarget(null),
        t
      }) : null
    );
  };
}
function createCloudModelRoutingFooter({ cloudStore, useCloudState }) {
  return function CloudModelRoutingFooter({ t }) {
    const state = useCloudState();
    if (!cloudStore.isAvailable() || !state.signedIn) {
      return null;
    }
    const routingPreset = routingPresetOf(state.routingPolicy);
    const handlePolicyChange = (preset) => {
      void cloudStore.setModelRouting({
        ...state.activeSpaceId ? { spaceId: state.activeSpaceId } : {},
        policy: buildRoutingPolicy(preset)
      });
    };
    const selectEl = h6(import_dsh_client_ui_primitives5.SettingsSelect, {
      variant: "inline",
      portal: true,
      value: routingPreset,
      options: [
        { id: "personal-first", label: t("modelSync.policyPersonalFirst") },
        { id: "space-first", label: t("modelSync.policySpaceFirst") },
        { id: "server-first", label: t("modelSync.policyServerFirst") },
        { id: "personal-no-fallback", label: t("modelSync.policyPersonalNoFallback") }
      ],
      onChange: handlePolicyChange,
      "aria-label": t("modelSync.routingLabel")
    });
    const SettingsGroup2 = Primitives5.SettingsGroup;
    const SettingsRow2 = Primitives5.SettingsRow;
    if (isComponentType4(SettingsGroup2) && isComponentType4(SettingsRow2)) {
      return h6(
        "div",
        { className: "dshc-routingCard", "data-cloud-routing-footer": "true" },
        h6(
          SettingsGroup2,
          { title: t("modelSync.routingGroupTitle") },
          h6(
            SettingsRow2,
            {
              title: t("modelSync.routingLabel"),
              description: t("modelSync.routingDesc"),
              control: selectEl
            }
          )
        )
      );
    }
    return h6(
      "div",
      { className: "dshc-card dshc-routingCard", "data-cloud-routing-footer": "true" },
      h6(
        "div",
        { className: "dshc-rowBetween" },
        h6(
          "div",
          { className: "dshc-col" },
          h6("span", { className: "dshc-cardTitle" }, t("modelSync.routingGroupTitle")),
          h6("span", { className: "dshc-caption" }, t("modelSync.routingDesc"))
        ),
        selectEl
      )
    );
  };
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/HybridExecutionUi.js
var React7 = __toESM(require("react"), 1);
var Primitives6 = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);
var import_dsh_client_ui_primitives6 = require("@deepseek-ai/dsh-client-ui-primitives");
var import_cloud_multiplexer2 = __toESM(require_cloud_multiplexer(), 1);
var { decodeCloudId: decodeCloudId2 } = import_cloud_multiplexer2.default;
var h7 = React7.createElement;
function resolveSessionBadgeKind(sessionId, state, sessionMeta) {
  const decoded = decodeCloudId2(sessionId);
  if (decoded) {
    const tracked = state.sessionTargets?.[sessionId];
    if (tracked === "cloud-local-target" || sessionMeta?.targetMode === "local-target" || sessionMeta?.executionTarget?.kind === "local-daemon") {
      return "cloud-local";
    }
    return "cloud-sandbox";
  }
  if (state.signedIn) {
    return "local";
  }
  return null;
}
function createSessionRowBadge({ useCloudState }) {
  return function CloudSessionRowBadge({ sessionId, useSessions, t }) {
    const state = useCloudState();
    const sessionMeta = typeof useSessions === "function" ? useSessions((s) => s?.byId?.[sessionId]) : void 0;
    const kind = resolveSessionBadgeKind(sessionId, state, sessionMeta);
    if (!kind) return null;
    const className = kind === "cloud-local" ? "dshc-badge dshc-badgeHybrid" : kind === "cloud-sandbox" ? "dshc-badge dshc-badgeCloud" : "dshc-badge";
    const labelKey = kind === "cloud-local" ? "badge.cloudLocal" : kind === "cloud-sandbox" ? "badge.cloudSandbox" : "badge.local";
    return h7("span", { className, "data-cloud-badge": kind }, t(labelKey));
  };
}
var isComponentType5 = (comp) => typeof comp === "function" || typeof comp === "object" && comp !== null && "$$typeof" in comp;
function CloudOutlineIcon({ size = 16 }) {
  return h7(
    "svg",
    { width: size, height: size, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
    h7("path", {
      d: "M4.75 12.25h6.5a2.75 2.75 0 0 0 .44-5.46A4 4 0 0 0 4.08 5.6 2.75 2.75 0 0 0 4.75 12.25Z",
      stroke: "currentColor",
      strokeWidth: 1.25,
      strokeLinecap: "round",
      strokeLinejoin: "round"
    })
  );
}
function LaptopIcon({ size = 16 } = {}) {
  return h7(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.4,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true"
    },
    h7("rect", { x: 2.25, y: 3, width: 11.5, height: 7.75, rx: 1.4 }),
    h7("path", { d: "M1 12.75h14" })
  );
}
function ServerIcon({ size = 16 }) {
  const Icon = Primitives6.IconServerOutline16;
  if (isComponentType5(Icon)) return h7(Icon, { size });
  return h7(
    "svg",
    { width: size, height: size, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
    h7("rect", { x: 2.25, y: 2.5, width: 11.5, height: 4.5, rx: 1.25, stroke: "currentColor", strokeWidth: 1.25 }),
    h7("rect", { x: 2.25, y: 9, width: 11.5, height: 4.5, rx: 1.25, stroke: "currentColor", strokeWidth: 1.25 }),
    h7("circle", { cx: 4.5, cy: 4.75, r: 0.75, fill: "currentColor" }),
    h7("circle", { cx: 4.5, cy: 11.25, r: 0.75, fill: "currentColor" })
  );
}
function ChevronDownIcon() {
  const Icon = Primitives6.IconChevronDownOutlineRegular;
  if (isComponentType5(Icon)) return h7(Icon, { size: 12, className: "dshc-machineChevron" });
  return h7(
    "svg",
    { width: 12, height: 12, viewBox: "0 0 12 12", fill: "none", className: "dshc-machineChevron", "aria-hidden": "true" },
    h7("path", { d: "M3 4.5 6 7.5 9 4.5", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" })
  );
}
function CheckIcon() {
  const Icon = Primitives6.IconCheckOutlineRegular;
  if (isComponentType5(Icon)) return h7(Icon, { size: 14 });
  return h7(
    "svg",
    { width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
    h7("path", { d: "M3.5 8.5 6.5 11.5 12.5 5", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" })
  );
}
function getWindowRef() {
  return globalThis?.window || (typeof globalThis?.shell !== "undefined" ? globalThis : null);
}
function getDesktopShell() {
  return getWindowRef()?.shell || globalThis?.shell || null;
}
function readDesktopHostname() {
  const host = getDesktopShell()?.hostname;
  return typeof host === "string" && host.trim() ? host.trim() : "";
}
function openWorkspacePickerFlow(onOpenWorkspacePicker) {
  if (typeof onOpenWorkspacePicker === "function") {
    onOpenWorkspacePicker();
    return;
  }
  const doc = globalThis?.document;
  if (doc && typeof doc.querySelector === "function") {
    const chip = doc.querySelector('[data-composer-flow] [aria-haspopup="menu"]:not([data-cloud-target-selector])');
    if (chip && typeof chip.click === "function") {
      chip.click();
      return;
    }
  }
  const nativePick = getDesktopShell()?.pickWorkspaceDirectory;
  if (typeof nativePick === "function") {
    void nativePick();
  }
}
function openSettingsSection(sectionId) {
  const shellOpen = getDesktopShell()?.openSettings;
  if (typeof shellOpen === "function") {
    void shellOpen(sectionId);
    return;
  }
  const doc = globalThis?.document;
  if (!doc || typeof doc.querySelector !== "function") return;
  const sectionBtn = doc.querySelector(`[data-dsh-settings-section="${sectionId}"]`);
  if (sectionBtn && typeof sectionBtn.click === "function") {
    sectionBtn.click();
    return;
  }
  const trigger = doc.querySelector("[data-dsh-settings-trigger]");
  if (trigger && typeof trigger.click === "function") {
    trigger.click();
    setTimeout(() => {
      const delayedBtn = doc.querySelector(`[data-dsh-settings-section="${sectionId}"]`);
      if (delayedBtn && typeof delayedBtn.click === "function") delayedBtn.click();
    }, 30);
  }
}
async function requestSshSelection(machineId, fallbackError) {
  let errMsg = "";
  try {
    const res = await fetch("/api/dsh-remote/current", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: machineId })
    });
    let body = null;
    try {
      body = res && typeof res.json === "function" ? await res.json() : null;
    } catch {
      body = null;
    }
    if (!res || !res.ok || body && body.ok === false) {
      errMsg = typeof body?.error === "string" && body.error.trim() ? body.error.trim() : fallbackError;
    }
  } catch (err) {
    errMsg = err && typeof err === "object" && typeof err.message === "string" && err.message.trim() ? err.message.trim() : fallbackError;
  }
  return errMsg ? { ok: false, error: errMsg } : { ok: true, error: "" };
}
function resolveLocalWorkspaceId(workspacesSvc) {
  const snap = workspacesSvc?.list?.getSnapshot?.();
  const items = Array.isArray(snap?.items) ? snap.items : [];
  const localItem = items.find((item) => item && typeof item.workspaceId === "string" && !decodeCloudId2(item.workspaceId));
  return localItem ? localItem.workspaceId : "";
}
function pickExpectedSpaceId(state) {
  if (typeof state?.activeSpaceId === "string" && state.activeSpaceId.trim()) {
    return state.activeSpaceId.trim();
  }
  const first = Array.isArray(state?.spaces) ? state.spaces[0] : null;
  return String(first?.spaceId || first?.id || "").trim();
}
function normalizeSessionMode(rawMode, execKind) {
  const mode = typeof rawMode === "string" ? rawMode.trim() : "";
  if (mode === "local-target" || mode === "cloud-local-target" || execKind === "local-daemon") {
    return "cloud-local-target";
  }
  if (mode === "sandbox" || mode === "cloud-sandbox") return "cloud-sandbox";
  if (mode === "local") return "local";
  return "";
}
function resolveSessionMetaSource(raw, sessionsSvc, createdId) {
  const resObj = raw && typeof raw === "object" ? raw.value && typeof raw.value === "object" ? raw.value : raw : null;
  const listed = createdId ? sessionsSvc?.list?.getSnapshot?.()?.byId?.[createdId] || null : null;
  return { resObj, listed };
}
function extractActualSessionMeta(createdId, raw, cloudState, sessionsSvc) {
  const { resObj, listed } = resolveSessionMetaSource(raw, sessionsSvc, createdId);
  const storeMeta = createdId ? cloudState?.sessionTargetMeta?.[createdId] || null : null;
  const inStoreMode = createdId ? String(cloudState?.sessionTargets?.[createdId] || "") : "";
  const mode = normalizeSessionMode(
    resObj?.targetMode ?? resObj?.executionTarget?.kind ?? storeMeta?.mode ?? inStoreMode ?? listed?.targetMode,
    resObj?.executionTarget?.kind ?? listed?.executionTarget?.kind
  );
  const parsed = createdId ? decodeCloudId2(createdId) : null;
  const spaceId = String(
    resObj?.spaceId || storeMeta?.spaceId || listed?.spaceId || parsed?.spaceId || ""
  ).trim();
  const deviceId = String(
    resObj?.targetDeviceId || resObj?.executionTarget?.deviceId || resObj?.deviceId || storeMeta?.deviceId || listed?.targetDeviceId || listed?.executionTarget?.deviceId || ""
  ).trim();
  return {
    mode,
    spaceId,
    deviceId,
    hasStoreRecord: Boolean(inStoreMode)
  };
}
function needsTargetSessionRebind({ nextTarget, nextDeviceId, nextSpaceId, prevTarget, prevDeviceId, sessionId, state }) {
  const parsed = sessionId ? decodeCloudId2(sessionId) : null;
  if (nextTarget === "cloud-sandbox") {
    if (!sessionId || !parsed) return true;
    if (nextSpaceId && parsed.spaceId !== nextSpaceId) return true;
    return state?.sessionTargets?.[sessionId] !== "cloud-sandbox" || Boolean(state?.sessionTargetMeta?.[sessionId]?.deviceId);
  }
  if (nextTarget === "cloud-local-target") {
    if (!sessionId || !parsed) return true;
    if (nextSpaceId && parsed.spaceId !== nextSpaceId) return true;
    const knownDeviceId = state?.sessionTargetMeta?.[sessionId]?.deviceId || prevDeviceId;
    return state?.sessionTargets?.[sessionId] !== "cloud-local-target" || nextDeviceId !== knownDeviceId;
  }
  return Boolean(parsed) || prevTarget !== "local" && Boolean(sessionId);
}
function extractCreatedSessionId(res) {
  if (typeof res === "string") return res.trim();
  if (res && typeof res === "object") {
    if (res.ok === false) return "";
    if (typeof res.value?.sessionId === "string") return res.value.sessionId.trim();
    if (typeof res.sessionId === "string") return res.sessionId.trim();
  }
  return "";
}
function extractCreateError(res) {
  return res && typeof res === "object" && res.ok === false ? res.error?.message || "" : "";
}
function matchesTargetSession({ nextTarget, nextSpaceId, nextDeviceId, createdId, actualMeta }) {
  if (!createdId) return nextTarget === "local";
  const parsedCloud = decodeCloudId2(createdId);
  if (nextTarget === "local") {
    return !parsedCloud && (!actualMeta.mode || actualMeta.mode === "local");
  }
  if (!parsedCloud) return false;
  if (nextSpaceId && (parsedCloud.spaceId !== nextSpaceId || actualMeta.spaceId && actualMeta.spaceId !== nextSpaceId)) {
    return false;
  }
  if (nextTarget === "cloud-sandbox") {
    return (!actualMeta.mode || actualMeta.mode === "cloud-sandbox") && !actualMeta.deviceId;
  }
  if (nextTarget === "cloud-local-target") {
    if (actualMeta.mode && actualMeta.mode !== "cloud-local-target") return false;
    if (nextDeviceId && actualMeta.deviceId && actualMeta.deviceId !== nextDeviceId) return false;
    if (nextDeviceId && actualMeta.hasStoreRecord && !actualMeta.deviceId) return false;
    return true;
  }
  return false;
}
async function createBoundBlankSession({ nextTarget, sessionsSvc, uiWorkspaceSvc, workspacesSvc, connectionSvc }) {
  if (nextTarget === "local") {
    const localWsId = resolveLocalWorkspaceId(workspacesSvc);
    if (localWsId && typeof sessionsSvc?.create === "function") {
      const res = await sessionsSvc.create({ workspaceId: localWsId });
      const createdId = extractCreatedSessionId(res);
      return createdId ? { attempted: true, ok: true, sessionId: createdId, raw: res } : { attempted: true, ok: false, error: extractCreateError(res) };
    }
    if (typeof uiWorkspaceSvc?.openNoDirectory === "function") {
      await uiWorkspaceSvc.openNoDirectory();
      return { attempted: true, ok: true, sessionId: "", raw: null };
    }
    return { attempted: false, ok: true, sessionId: "", raw: null };
  }
  if (typeof sessionsSvc?.create === "function") {
    const res = await sessionsSvc.create({});
    const createdId = extractCreatedSessionId(res);
    return createdId ? { attempted: true, ok: true, sessionId: createdId, raw: res } : { attempted: true, ok: false, error: extractCreateError(res) };
  }
  if (typeof connectionSvc?.rpc?.call === "function") {
    const res = await connectionSvc.rpc.call("/api", "session/create", { args: {} });
    const createdId = extractCreatedSessionId(res);
    return createdId ? { attempted: true, ok: true, sessionId: createdId, raw: res } : { attempted: true, ok: false, error: extractCreateError(res) };
  }
  return { attempted: false, ok: true, sessionId: "", raw: null };
}
async function pickDirectoryPath(uiWorkspaceSvc) {
  const picker = typeof uiWorkspaceSvc?.selectDirectory === "function" ? () => uiWorkspaceSvc.selectDirectory() : typeof uiWorkspaceSvc?.pickDirectory === "function" ? () => uiWorkspaceSvc.pickDirectory() : null;
  if (!picker) return "";
  const chosenPath = await picker();
  return typeof chosenPath === "string" && chosenPath.trim() ? chosenPath : "";
}
async function createAndOpenLocalWorkspace({ chosenPath, cloudStore, uiWorkspaceSvc, workspacesSvc }) {
  const invokeCreate = () => workspacesSvc.create({ path: chosenPath });
  const created = typeof cloudStore?.runWithCreateTarget === "function" ? await cloudStore.runWithCreateTarget({ backend: "local", mode: "local", endpoint: "workspace/create", path: chosenPath }, invokeCreate) : await invokeCreate();
  if (!created?.workspaceId || decodeCloudId2(created.workspaceId)) {
    throw new Error("Failed to create local workspace");
  }
  if (typeof uiWorkspaceSvc?.openWorkspace === "function") {
    let committed = false;
    await uiWorkspaceSvc.openWorkspace(created.workspaceId, (openedSessionId) => {
      if (openedSessionId) committed = true;
    });
    return { workspaceId: created.workspaceId, committed };
  }
  return { workspaceId: created.workspaceId, committed: true };
}
function createHeroTargetSelector({
  cloudStore,
  useCloudState,
  getConnection,
  getSessions,
  getUiWorkspace,
  getWorkspaces
}) {
  return function HeroTargetSelector({ t, sessionId, openWithDraft, onOpenWorkspacePicker }) {
    const state = useCloudState();
    const hasDesktopShell = Boolean(getDesktopShell());
    const [open, setOpen] = React7.useState(false);
    const [presentHostName, setPresentHostName] = React7.useState("");
    const [remoteMachines, setRemoteMachines] = React7.useState(
      /** @type {Array<Record<string, any>>} */
      []
    );
    const [remoteCurrentId, setRemoteCurrentId] = React7.useState("");
    const [remoteStatus, setRemoteStatus] = React7.useState(
      /** @type {Record<string, any> | null} */
      null
    );
    const [sshError, setSshError] = React7.useState("");
    const hostProbeStarted = React7.useRef(false);
    const selectionSeqRef = React7.useRef(0);
    const canFetch = typeof fetch === "function" && Boolean(getWindowRef());
    React7.useEffect(() => {
      if (!canFetch || readDesktopHostname() || hostProbeStarted.current) return;
      hostProbeStarted.current = true;
      void fetch("/api/present.host").then((res) => res && res.ok ? res.json() : null).then((data) => {
        if (data && typeof data.name === "string" && data.name.trim()) {
          setPresentHostName(data.name.trim());
        }
      }).catch(() => {
      });
    }, [canFetch]);
    const refreshRemoteMachines = React7.useCallback(async () => {
      if (!canFetch) return;
      const [machinesRes, statusRes] = await Promise.allSettled([
        fetch("/api/dsh-remote/machines").then((r) => r && r.ok ? r.json() : null),
        fetch("/api/dsh-remote/status").then((r) => r && r.ok ? r.json() : null)
      ]);
      if (machinesRes.status === "fulfilled" && machinesRes.value && Array.isArray(machinesRes.value.machines)) {
        setRemoteMachines(machinesRes.value.machines);
        setRemoteCurrentId(String(machinesRes.value.currentId || ""));
      }
      if (statusRes.status === "fulfilled" && statusRes.value && typeof statusRes.value === "object") {
        setRemoteStatus(statusRes.value);
      }
    }, [canFetch]);
    React7.useEffect(() => {
      if (canFetch) {
        void refreshRemoteMachines();
      }
    }, [canFetch, open, refreshRemoteMachines]);
    if (!cloudStore.isAvailable() && !hasDesktopShell) return null;
    const localHostname = readDesktopHostname() || presentHostName || t("target.local");
    const otherCloudDevices = getRoutableRemoteDevices(state);
    const activeTarget = state.signedIn ? state.executionTarget || "local" : "local";
    const selectedCloudDev = activeTarget === "cloud-local-target" && state.targetDeviceId ? otherCloudDevices.find((dev) => String(dev.deviceId || dev.id || "") === String(state.targetDeviceId)) : null;
    const sshConnectedId = remoteStatus?.connected ? String(remoteStatus.machineId || remoteCurrentId || "") : "";
    const activeSshMachine = activeTarget === "local" && remoteStatus?.connected ? remoteMachines.find((m) => String(m?.id || "") === sshConnectedId) || (remoteStatus.host ? { id: sshConnectedId || "ssh", name: remoteStatus.host, host: remoteStatus.host } : null) : null;
    let triggerIcon = h7(LaptopIcon, { size: 16 });
    let triggerLabel = localHostname;
    let triggerDotClass = "dshc-machineDot dshc-machineDotOnline";
    let selectedTopId = "local";
    if (activeTarget === "cloud-sandbox") {
      triggerIcon = h7(CloudOutlineIcon, { size: 16 });
      triggerLabel = t("machine.cloud");
      triggerDotClass = "dshc-machineDot dshc-machineDotCloud";
      selectedTopId = "cloud-sandbox";
    } else if (selectedCloudDev) {
      const online = selectedCloudDev.status === "active" || selectedCloudDev.online === true;
      triggerIcon = h7(ServerIcon, { size: 16 });
      triggerLabel = String(selectedCloudDev.name || selectedCloudDev.hostname || selectedCloudDev.deviceId || selectedCloudDev.id);
      triggerDotClass = online ? "dshc-machineDot dshc-machineDotOnline" : "dshc-machineDot";
      selectedTopId = `cloud-dev:${selectedCloudDev.deviceId || selectedCloudDev.id}`;
    } else if (activeSshMachine) {
      triggerIcon = h7(ServerIcon, { size: 16 });
      triggerLabel = String(activeSshMachine.name || activeSshMachine.host);
      triggerDotClass = "dshc-machineDot dshc-machineDotOnline";
      selectedTopId = `ssh:${activeSshMachine.id}`;
    }
    const clearActiveSsh = async (seq) => {
      if (!canFetch || !sshConnectedId && !remoteCurrentId) return true;
      const cleared = await requestSshSelection("", t("machine.sshSelectFailed"));
      if (seq !== selectionSeqRef.current) return false;
      if (!cleared.ok) {
        setSshError(cleared.error);
        void refreshRemoteMachines();
        return false;
      }
      setSshError("");
      setRemoteCurrentId("");
      setRemoteStatus((prev) => prev ? { ...prev, connected: false, machineId: "" } : prev);
      void refreshRemoteMachines();
      return true;
    };
    const rebindTargetSession = async ({ nextTarget, nextDeviceId, prevTarget, prevDeviceId, seq }) => {
      const nextSpaceId = pickExpectedSpaceId(cloudStore.getSnapshot());
      if (!needsTargetSessionRebind({ nextTarget, nextDeviceId, nextSpaceId, prevTarget, prevDeviceId, sessionId, state })) return;
      const sessionsSvc = getSessions?.();
      const uiWorkspaceSvc = getUiWorkspace?.();
      const workspacesSvc = getWorkspaces?.();
      const connectionSvc = getConnection?.();
      let outcome;
      try {
        outcome = await createBoundBlankSession({
          nextTarget,
          sessionsSvc,
          uiWorkspaceSvc,
          workspacesSvc,
          connectionSvc
        });
      } catch (err) {
        outcome = {
          attempted: true,
          ok: false,
          error: err && typeof err === "object" && typeof err.message === "string" ? err.message : ""
        };
      }
      if (seq !== selectionSeqRef.current) return;
      if (!outcome.attempted) return;
      const latestSnap = cloudStore.getSnapshot();
      const actualMeta = outcome.ok ? extractActualSessionMeta(outcome.sessionId, outcome.raw, latestSnap, sessionsSvc) : { mode: "", spaceId: "", deviceId: "", hasStoreRecord: false };
      if (!outcome.ok || !matchesTargetSession({ nextTarget, nextSpaceId, nextDeviceId, createdId: outcome.sessionId, actualMeta })) {
        cloudStore.setExecutionTarget(prevTarget, { targetDeviceId: prevDeviceId });
        setSshError(outcome.error || t("machine.switchFailed"));
        return;
      }
      setSshError("");
      if (outcome.sessionId) {
        if (!actualMeta.hasStoreRecord) {
          cloudStore.recordSessionTarget(outcome.sessionId, nextTarget, {
            spaceId: actualMeta.spaceId || nextSpaceId,
            deviceId: actualMeta.deviceId || (nextTarget === "cloud-local-target" ? nextDeviceId : "")
          });
        }
        if (typeof openWithDraft === "function") openWithDraft(outcome.sessionId);
        else uiWorkspaceSvc?.openSession?.(outcome.sessionId);
      }
    };
    const handleOpenFolder = async (event) => {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      const seq = ++selectionSeqRef.current;
      setOpen(false);
      const uiWorkspaceSvc = getUiWorkspace?.();
      const workspacesSvc = getWorkspaces?.();
      const canDirectPick = Boolean(
        (typeof uiWorkspaceSvc?.selectDirectory === "function" || typeof uiWorkspaceSvc?.pickDirectory === "function") && typeof workspacesSvc?.create === "function"
      );
      if (!canDirectPick) {
        openWorkspacePickerFlow(onOpenWorkspacePicker);
        return;
      }
      let chosenPath = "";
      try {
        chosenPath = await pickDirectoryPath(uiWorkspaceSvc);
      } catch (err) {
        if (seq === selectionSeqRef.current) {
          setSshError(err && typeof err === "object" && typeof err.message === "string" && err.message.trim() ? err.message.trim() : t("machine.switchFailed"));
        }
        return;
      }
      if (!chosenPath || seq !== selectionSeqRef.current) return;
      let opened;
      try {
        opened = await createAndOpenLocalWorkspace({ chosenPath, cloudStore, uiWorkspaceSvc, workspacesSvc });
      } catch (err) {
        if (seq === selectionSeqRef.current) {
          setSshError(err && typeof err === "object" && typeof err.message === "string" && err.message.trim() ? err.message.trim() : t("machine.switchFailed"));
        }
        return;
      }
      if (seq !== selectionSeqRef.current || !opened?.committed) return;
      const latestState = cloudStore.getSnapshot();
      if (latestState.signedIn && (latestState.executionTarget || "local") !== "local") {
        cloudStore.setExecutionTarget("local");
      }
      await clearActiveSsh(seq);
    };
    const otherSubItems = [];
    for (const dev of otherCloudDevices) {
      const devId = String(dev.deviceId || dev.id || "");
      const devLabel = String(dev.name || dev.hostname || devId);
      const devSub = dev.model || [dev.platform, dev.arch].filter(Boolean).join(" \xB7 ") || "Wisle Cloud";
      const online = dev.status === "active" || dev.online === true;
      const isSelected = activeTarget === "cloud-local-target" && String(state.targetDeviceId || "") === devId;
      otherSubItems.push({
        id: `cloud-dev:${devId}`,
        label: h7(
          "span",
          { className: "dshc-menuSubItem" },
          h7(
            "span",
            { className: "dshc-menuSubText" },
            h7("span", { className: "dshc-menuRowTitle" }, devLabel),
            h7("span", { className: "dshc-menuMeta" }, devSub)
          ),
          h7(
            "span",
            { className: "dshc-menuRowMain" },
            h7("span", { className: online ? "dshc-machineDot dshc-machineDotOnline" : "dshc-machineDot" }),
            isSelected ? h7(CheckIcon) : null
          )
        )
      });
    }
    for (const machine of remoteMachines) {
      if (!machine || !machine.id) continue;
      const mId = String(machine.id);
      const mTitle = String(machine.name || machine.host || mId);
      const portPart = machine.port && Number(machine.port) !== 22 ? `:${machine.port}` : "";
      const userHost = `${machine.username ? `${machine.username}@` : ""}${machine.host || ""}${portPart}`;
      const mSub = [userHost, machine.workspace].filter(Boolean).join(" \xB7 ") || t("machine.sshLabel");
      const isConnected = Boolean(remoteStatus?.connected && String(remoteStatus.machineId || "") === mId);
      const isSelected = Boolean(activeSshMachine && String(activeSshMachine.id) === mId);
      otherSubItems.push({
        id: `ssh:${mId}`,
        label: h7(
          "span",
          { className: "dshc-menuSubItem" },
          h7(
            "span",
            { className: "dshc-menuSubText" },
            h7("span", { className: "dshc-menuRowTitle" }, mTitle),
            h7("span", { className: "dshc-menuMeta" }, mSub)
          ),
          h7(
            "span",
            { className: "dshc-menuRowMain" },
            h7("span", { className: isConnected ? "dshc-machineDot dshc-machineDotOnline" : "dshc-machineDot" }),
            isSelected ? h7(CheckIcon) : null
          )
        )
      });
    }
    const totalOtherCount = otherCloudDevices.length + remoteMachines.length;
    if (totalOtherCount === 0) {
      otherSubItems.push({
        id: "other-empty",
        label: h7("span", { className: "dshc-menuMeta" }, t("machine.noOtherDevices")),
        disabled: true
      });
    }
    otherSubItems.push({ type: "separator", id: "other-sep" });
    otherSubItems.push({
      id: "manage-remote",
      label: t("machine.manageRemote")
    });
    const menuItems = [
      { type: "label", id: "machine-label", text: t("machine.heading") },
      {
        id: "cloud-sandbox",
        icon: h7(CloudOutlineIcon, { size: 16 }),
        label: h7(
          "span",
          { className: "dshc-menuRow" },
          h7("span", { className: "dshc-menuRowTitle" }, t("machine.cloud")),
          !state.signedIn ? h7("span", { className: "dshc-menuMeta" }, t("machine.signedOut")) : null
        )
      },
      {
        id: "local",
        icon: h7(LaptopIcon, { size: 16 }),
        label: h7(
          "span",
          { className: "dshc-menuRow" },
          h7(
            "span",
            { className: "dshc-menuRowMain" },
            h7("span", { className: "dshc-menuRowTitle" }, localHostname),
            h7("span", { className: "dshc-menuMeta" }, t("machine.thisPc"))
          ),
          h7(
            "span",
            {
              role: "button",
              tabIndex: 0,
              className: "dshc-menuInlineAction",
              "data-cloud-open-folder": "true",
              onPointerDown: (e) => {
                e?.stopPropagation?.();
              },
              onClick: (e) => {
                void handleOpenFolder(e);
              },
              onKeyDown: (e) => {
                if (e?.key === "Enter" || e?.key === " ") void handleOpenFolder(e);
              }
            },
            t("machine.openFolder")
          )
        )
      },
      {
        id: "other-devices",
        icon: h7(ServerIcon, { size: 16 }),
        label: h7(
          "span",
          { className: "dshc-menuRow" },
          h7("span", { className: "dshc-menuRowTitle" }, t("machine.otherDevices")),
          totalOtherCount > 0 ? h7("span", { className: "dshc-menuMeta" }, String(totalOtherCount)) : null
        ),
        submenu: otherSubItems
      }
    ];
    const handleSelect = async (itemId) => {
      const seq = ++selectionSeqRef.current;
      const prevTarget = activeTarget;
      const prevDeviceId = String(state.targetDeviceId || "");
      setOpen(false);
      if (itemId === "cloud-sandbox") {
        if (!state.signedIn) {
          openSettingsSection("account");
          return;
        }
        cloudStore.setExecutionTarget("cloud-sandbox");
        await rebindTargetSession({ nextTarget: "cloud-sandbox", nextDeviceId: "", prevTarget, prevDeviceId, seq });
        return;
      }
      if (itemId === "local") {
        if (!await clearActiveSsh(seq)) return;
        cloudStore.setExecutionTarget("local");
        await rebindTargetSession({ nextTarget: "local", nextDeviceId: "", prevTarget, prevDeviceId, seq });
        return;
      }
      if (typeof itemId === "string" && itemId.startsWith("cloud-dev:")) {
        const devId = itemId.slice("cloud-dev:".length);
        cloudStore.setExecutionTarget("cloud-local-target", { targetDeviceId: devId });
        await rebindTargetSession({ nextTarget: "cloud-local-target", nextDeviceId: devId, prevTarget, prevDeviceId, seq });
        return;
      }
      if (typeof itemId === "string" && itemId.startsWith("ssh:")) {
        const machineId = itemId.slice("ssh:".length);
        const snapshotCtx = (s) => {
          const target = s?.signedIn ? s.executionTarget || "local" : "local";
          return `${s?.signedIn ? "1" : "0"}|${s?.serverOrigin || ""}|${s?.user?.id || ""}|${s?.activeSpaceId || ""}|${target}|${String(s?.targetDeviceId || "")}`;
        };
        const startCtx = snapshotCtx(state);
        if (canFetch) {
          const switched = await requestSshSelection(machineId, t("machine.sshSelectFailed"));
          if (seq !== selectionSeqRef.current) return;
          if (!switched.ok) {
            setSshError(switched.error);
            void refreshRemoteMachines();
            return;
          }
          setSshError("");
          setRemoteCurrentId(machineId);
          setRemoteStatus((prev) => ({ ...prev || {}, connected: true, machineId }));
        }
        const latestState = cloudStore.getSnapshot();
        if (seq !== selectionSeqRef.current || snapshotCtx(latestState) !== startCtx) return;
        const latestTarget = latestState.signedIn ? latestState.executionTarget || "local" : "local";
        if (latestState.signedIn && latestTarget !== "local") {
          cloudStore.setExecutionTarget("local");
        }
        openWorkspacePickerFlow(onOpenWorkspacePicker);
        return;
      }
      if (itemId === "manage-remote") {
        openSettingsSection("remote-workspace");
      }
    };
    const triggerButton = h7(
      "button",
      {
        type: "button",
        className: "dshc-machineTrigger",
        "data-cloud-target-selector": "true",
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-label": t("target.label"),
        onClick: () => setOpen((prev) => !prev)
      },
      triggerIcon,
      h7("span", { className: "dshc-machineName" }, triggerLabel),
      h7("span", { className: triggerDotClass, "aria-hidden": "true" }),
      h7(ChevronDownIcon)
    );
    return h7(
      "div",
      { className: "dshc-heroTarget" },
      sshError ? h7(SafeToast, {
        key: `ssh-err:${sshError}`,
        text: sshError,
        tone: "error",
        holdMs: 4e3,
        onDone: () => setSshError("")
      }) : null,
      h7(import_dsh_client_ui_primitives6.Menu, {
        open,
        side: "bottom",
        align: "start",
        portal: true,
        autoFocus: true,
        listClassName: "dshc-machineMenu",
        anchor: triggerButton,
        items: menuItems,
        selectedId: selectedTopId,
        onSelect: (id) => {
          void handleSelect(id);
        },
        onClose: () => setOpen(false)
      })
    );
  };
}
async function invokeBundleBridge(cloudStore, method, payload) {
  try {
    if (typeof cloudStore?.[method] === "function") {
      const res = await cloudStore[method](payload);
      if (res && typeof res === "object") return res;
    }
    const bridgeFn = globalThis?.window?.shell?.cloud?.[method];
    if (typeof bridgeFn === "function") {
      const raw = await bridgeFn(payload);
      return raw && typeof raw === "object" ? raw : { ok: true };
    }
    return { ok: false, error: `${method} unavailable` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
function buildImportPayload({ decoded, activeSpaceId, cloudSessionInput, bundleIdInput, workspaceInput, cwd }) {
  const trimmedSession = cloudSessionInput.trim();
  const explicitDecoded = trimmedSession ? decodeCloudId2(trimmedSession) : null;
  const targetSpaceId = explicitDecoded?.spaceId || decoded?.spaceId || activeSpaceId;
  const targetCloudId = explicitDecoded?.rawId || trimmedSession || (decoded ? decoded.rawId : "");
  const trimmedBundleId = bundleIdInput.trim();
  if (!targetSpaceId || !targetCloudId && !trimmedBundleId) return null;
  const targetWorkspace = workspaceInput.trim() || (typeof cwd === "string" ? cwd : "");
  return {
    targetCloudId,
    trimmedBundleId,
    payload: {
      spaceId: targetSpaceId,
      ...targetCloudId ? { sessionId: targetCloudId, cloudSessionId: targetCloudId } : {},
      ...trimmedBundleId ? { bundleId: trimmedBundleId } : {},
      ...targetWorkspace ? { targetWorkspacePath: targetWorkspace } : {}
    }
  };
}
function resolveBundleFeedback({ localFeedback, state, t }) {
  if (localFeedback) return localFeedback;
  const last = state?.lastBundleMigration;
  if (!last || typeof last !== "object") return null;
  if (last.ok === false) {
    return { kind: "error", text: t("bundle.failed", { error: last.error || state.error || "failed" }) };
  }
  if (last.direction === "export") {
    const id = last.cloudSessionId || last.sessionId || last.bundleId || "-";
    return { kind: "ok", text: t("bundle.exportSuccess", { id }) };
  }
  if (last.direction === "import") {
    const id = last.localSessionId || last.sessionId || "-";
    return { kind: "ok", text: t("bundle.importSuccess", { id }) };
  }
  return null;
}
function HandoffModal({
  modalMode,
  repoPath,
  setRepoPath,
  snapshotId,
  setSnapshotId,
  buildCmd,
  setBuildCmd,
  busy,
  onClose,
  onConfirm,
  t
}) {
  return h7(
    import_dsh_client_ui_primitives6.Modal,
    {
      open: modalMode !== null,
      onClose: () => {
        if (!busy) onClose();
      },
      title: modalMode === "toLocal" ? t("handoff.modalLocalTitle") : t("handoff.modalCloudTitle"),
      closeLabel: t("common.close"),
      footer: h7(
        React7.Fragment,
        null,
        h7(
          import_dsh_client_ui_primitives6.Button,
          { variant: "ghost", size: "sm", disabled: busy, onClick: onClose },
          t("handoff.cancel")
        ),
        h7(
          import_dsh_client_ui_primitives6.Button,
          {
            variant: "primary",
            size: "sm",
            disabled: busy || !repoPath.trim(),
            loading: busy,
            onClick: () => void onConfirm()
          },
          t("handoff.confirm")
        )
      )
    },
    h7(
      "div",
      { className: "dshc-col" },
      h7(import_dsh_client_ui_primitives6.Input, {
        value: repoPath,
        onChange: (e) => setRepoPath(e?.target ? e.target.value : String(e || "")),
        placeholder: t("handoff.targetRepoPlaceholder"),
        "aria-label": t("handoff.targetRepo")
      }),
      modalMode === "toLocal" ? h7(import_dsh_client_ui_primitives6.Input, {
        value: snapshotId,
        onChange: (e) => setSnapshotId(e?.target ? e.target.value : String(e || "")),
        placeholder: t("handoff.snapshotPlaceholder"),
        "aria-label": t("handoff.snapshotId")
      }) : null,
      modalMode === "toLocal" ? h7(import_dsh_client_ui_primitives6.Input, {
        value: buildCmd,
        onChange: (e) => setBuildCmd(e?.target ? e.target.value : String(e || "")),
        placeholder: t("handoff.buildCommandPlaceholder"),
        "aria-label": t("handoff.buildCommand")
      }) : null
    )
  );
}
function BundleMigrationModal({
  open,
  busy,
  isCloudSession,
  activeSpaceId,
  cloudSessionInput,
  setCloudSessionInput,
  bundleIdInput,
  setBundleIdInput,
  workspaceInput,
  setWorkspaceInput,
  feedback,
  onClose,
  onExport,
  onImport,
  t
}) {
  return h7(
    import_dsh_client_ui_primitives6.Modal,
    {
      open,
      onClose: () => {
        if (!busy) onClose();
      },
      title: t("bundle.modalTitle"),
      closeLabel: t("common.close"),
      footer: h7(
        React7.Fragment,
        null,
        h7(
          import_dsh_client_ui_primitives6.Button,
          { variant: "ghost", size: "sm", disabled: busy, onClick: onClose },
          t("handoff.cancel")
        ),
        !isCloudSession ? h7(
          import_dsh_client_ui_primitives6.Button,
          {
            variant: "primary",
            size: "sm",
            "data-cloud-bundle-submit": "export",
            disabled: busy || !activeSpaceId,
            loading: busy,
            onClick: () => void onExport()
          },
          t("bundle.confirmExport")
        ) : null,
        h7(
          import_dsh_client_ui_primitives6.Button,
          {
            variant: isCloudSession ? "primary" : "ghost",
            size: "sm",
            "data-cloud-bundle-submit": "import",
            disabled: busy || !activeSpaceId || !isCloudSession && !cloudSessionInput.trim() && !bundleIdInput.trim(),
            loading: busy,
            onClick: () => void onImport()
          },
          t("bundle.confirmImport")
        )
      )
    },
    h7(
      "div",
      { className: "dshc-col", "data-cloud-bundle-panel": "true" },
      h7("div", { className: "dshc-caption" }, isCloudSession ? t("bundle.modalImportDesc") : t("bundle.modalExportDesc")),
      h7(import_dsh_client_ui_primitives6.Input, {
        value: cloudSessionInput,
        onChange: (e) => setCloudSessionInput(e?.target ? e.target.value : String(e || "")),
        placeholder: t("bundle.cloudSessionPlaceholder"),
        "aria-label": t("bundle.cloudSessionId")
      }),
      h7(import_dsh_client_ui_primitives6.Input, {
        value: bundleIdInput,
        onChange: (e) => setBundleIdInput(e?.target ? e.target.value : String(e || "")),
        placeholder: t("bundle.bundleIdPlaceholder"),
        "aria-label": t("bundle.bundleId")
      }),
      h7(import_dsh_client_ui_primitives6.Input, {
        value: workspaceInput,
        onChange: (e) => setWorkspaceInput(e?.target ? e.target.value : String(e || "")),
        placeholder: t("bundle.targetWorkspacePlaceholder"),
        "aria-label": t("bundle.targetWorkspace")
      }),
      feedback ? h7(
        "div",
        {
          className: feedback.kind === "error" ? "dshc-bundleFeedbackErr" : "dshc-bundleFeedbackOk",
          "data-cloud-bundle-modal-feedback": feedback.kind
        },
        feedback.text
      ) : null
    )
  );
}
function createSessionHandoffActions({ cloudStore, useCloudState }) {
  return function CloudSessionHeaderActions({ sessionId, useSessions, t }) {
    const state = useCloudState();
    const cwd = typeof useSessions === "function" ? useSessions((s) => sessionId ? s?.byId?.[sessionId]?.cwd : void 0) : void 0;
    const [modalMode, setModalMode] = React7.useState(
      /** @type {'toLocal' | 'toCloud' | null} */
      null
    );
    const [bundleOpen, setBundleOpen] = React7.useState(false);
    const [bundleBusy, setBundleBusy] = React7.useState(false);
    const [repoPath, setRepoPath] = React7.useState("");
    const [snapshotId, setSnapshotId] = React7.useState("latest");
    const [buildCmd, setBuildCmd] = React7.useState("");
    const [cloudSessionInput, setCloudSessionInput] = React7.useState("");
    const [bundleIdInput, setBundleIdInput] = React7.useState("");
    const [workspaceInput, setWorkspaceInput] = React7.useState("");
    const [localFeedback, setLocalFeedback] = React7.useState(
      /** @type {{ kind: 'ok' | 'error', text: string } | null} */
      null
    );
    if (!cloudStore.isAvailable() || !state.signedIn || !sessionId) return null;
    const decoded = decodeCloudId2(sessionId);
    const activeSpaceId = decoded?.spaceId || state.activeSpaceId || "";
    const isBusy = Boolean(state.busy || bundleBusy);
    const openDialog = (mode) => {
      setRepoPath(typeof cwd === "string" ? cwd : "");
      setSnapshotId("latest");
      setBuildCmd("");
      setModalMode(mode);
    };
    const openBundlePanel = () => {
      setCloudSessionInput(decoded ? decoded.rawId : "");
      setBundleIdInput("");
      setWorkspaceInput(typeof cwd === "string" ? cwd : "");
      setBundleOpen(true);
    };
    const submitHandoff = async () => {
      const trimmedPath = repoPath.trim();
      if (!trimmedPath || !activeSpaceId) return;
      if (modalMode === "toLocal") {
        await cloudStore.handoffToLocal({
          spaceId: activeSpaceId,
          sessionId: decoded ? decoded.rawId : sessionId,
          snapshotId: snapshotId.trim() || "latest",
          targetRepoPath: trimmedPath,
          ...buildCmd.trim() ? { runBuildCommand: buildCmd.trim() } : {}
        });
      } else if (modalMode === "toCloud") {
        await cloudStore.handoffToCloud({
          spaceId: activeSpaceId,
          sessionId: decoded ? decoded.rawId : sessionId,
          sourceRepoPath: trimmedPath
        });
      }
      setModalMode(null);
    };
    const runExportBundle = async () => {
      if (!activeSpaceId) return;
      setLocalFeedback(null);
      setBundleBusy(true);
      const workspacePath = workspaceInput.trim() || (typeof cwd === "string" ? cwd : "");
      const res = await invokeBundleBridge(cloudStore, "exportSessionToCloud", {
        localSessionId: sessionId,
        sessionId,
        spaceId: activeSpaceId,
        ...workspacePath ? { workspacePath } : {}
      });
      setBundleBusy(false);
      if (res.ok === false) {
        setLocalFeedback({ kind: "error", text: t("bundle.failed", { error: res.error || "export failed" }) });
        return;
      }
      const data = res.result && typeof res.result === "object" ? res.result : res;
      const exportedId = data.cloudSessionId || data.sessionId || data.bundleId || activeSpaceId;
      setLocalFeedback({ kind: "ok", text: t("bundle.exportSuccess", { id: exportedId }) });
      setBundleOpen(false);
    };
    const runImportBundle = async () => {
      const built = buildImportPayload({ decoded, activeSpaceId, cloudSessionInput, bundleIdInput, workspaceInput, cwd });
      if (!built) return;
      setLocalFeedback(null);
      setBundleBusy(true);
      const res = await invokeBundleBridge(cloudStore, "importSessionFromCloud", built.payload);
      setBundleBusy(false);
      if (res.ok === false) {
        setLocalFeedback({ kind: "error", text: t("bundle.failed", { error: res.error || "import failed" }) });
        return;
      }
      const data = res.result && typeof res.result === "object" ? res.result : res;
      const localId = data.localSessionId || data.sessionId || built.targetCloudId || built.trimmedBundleId;
      setLocalFeedback({ kind: "ok", text: t("bundle.importSuccess", { id: localId }) });
      setBundleOpen(false);
    };
    const actionButton = decoded ? h7(
      import_dsh_client_ui_primitives6.Button,
      {
        variant: "ghost",
        size: "sm",
        disabled: isBusy,
        "data-cloud-handoff": "to-local",
        onClick: () => openDialog("toLocal")
      },
      t("handoff.toLocal")
    ) : h7(
      import_dsh_client_ui_primitives6.Button,
      {
        variant: "ghost",
        size: "sm",
        disabled: isBusy || !activeSpaceId,
        "data-cloud-handoff": "to-cloud",
        onClick: () => openDialog("toCloud")
      },
      t("handoff.toCloud")
    );
    const quickBundleButton = decoded ? h7(
      import_dsh_client_ui_primitives6.Button,
      {
        variant: "ghost",
        size: "sm",
        disabled: isBusy || !activeSpaceId,
        "data-cloud-bundle": "import",
        onClick: () => void runImportBundle()
      },
      t("bundle.import")
    ) : h7(
      import_dsh_client_ui_primitives6.Button,
      {
        variant: "ghost",
        size: "sm",
        disabled: isBusy || !activeSpaceId,
        "data-cloud-bundle": "export",
        onClick: () => void runExportBundle()
      },
      t("bundle.export")
    );
    const feedback = resolveBundleFeedback({ localFeedback, state, t });
    return h7(
      "div",
      { className: "dshc-headerActions" },
      actionButton,
      quickBundleButton,
      h7(
        import_dsh_client_ui_primitives6.Button,
        {
          variant: "ghost",
          size: "sm",
          disabled: isBusy,
          "data-cloud-bundle": "panel",
          onClick: openBundlePanel
        },
        t("bundle.panelToggle")
      ),
      feedback ? h7(
        "span",
        {
          className: feedback.kind === "error" ? "dshc-bundleFeedbackErr" : "dshc-bundleFeedbackOk",
          "data-cloud-bundle-feedback": feedback.kind
        },
        feedback.text
      ) : null,
      h7(HandoffModal, {
        modalMode,
        repoPath,
        setRepoPath,
        snapshotId,
        setSnapshotId,
        buildCmd,
        setBuildCmd,
        busy: isBusy,
        onClose: () => setModalMode(null),
        onConfirm: submitHandoff,
        t
      }),
      h7(BundleMigrationModal, {
        open: bundleOpen,
        busy: isBusy,
        isCloudSession: Boolean(decoded),
        activeSpaceId,
        cloudSessionInput,
        setCloudSessionInput,
        bundleIdInput,
        setBundleIdInput,
        workspaceInput,
        setWorkspaceInput,
        feedback,
        onClose: () => setBundleOpen(false),
        onExport: runExportBundle,
        onImport: runImportBundle,
        t
      })
    );
  };
}

// ../../Users/48818/.gemini/antigravity/brain/cb967852-1a6f-431b-be99-edae078cc607/scratch/wt-overhaul-merge/vendor/dsh-cloud/client-src/index.js
var name = "dsh-cloud";
var inject = ["slots", "locale"];
function hasSlotSpec(slots, key) {
  if (!slots) return false;
  if (typeof slots.specDynamic === "function") return Boolean(slots.specDynamic(key));
  if (typeof slots.spec === "function") return Boolean(slots.spec(key));
  return false;
}
function safeGetService(target, key) {
  try {
    return typeof target?.get === "function" ? target.get(key) : null;
  } catch {
    return null;
  }
}
function apply(ctx) {
  const cloudStore = createCloudStore();
  const deepseekStore = createDeepSeekAccountStore({ ctx });
  const useCloudState = () => React8.useSyncExternalStore(cloudStore.subscribe, cloudStore.getSnapshot, cloudStore.getSnapshot);
  const useDeepSeekState = () => React8.useSyncExternalStore(deepseekStore.subscribe, deepseekStore.getSnapshot, deepseekStore.getSnapshot);
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-cloud: dictionaries");
  ctx.effect(installCloudStyles, "dsh-cloud: styles");
  let injectedConnection = null;
  let injectedSessions = null;
  let injectedUiWorkspace = null;
  let injectedWorkspaces = null;
  const t = ctx.locale.bind(NS);
  const muxBridge = bootstrapCloudMultiplexer({
    cloudStore,
    connection: safeGetService(ctx, "connection"),
    getConnection: () => injectedConnection || safeGetService(ctx, "connection")
  });
  if (typeof ctx.inject === "function") {
    ctx.inject(["connection"], (scope) => {
      scope.effect(() => {
        injectedConnection = scope.connection || safeGetService(scope, "connection");
        void muxBridge.sync();
        return () => {
          injectedConnection = null;
        };
      }, "dsh-cloud: connection");
    });
    ctx.inject(["sessions"], (scope) => {
      scope.effect(() => {
        injectedSessions = scope.sessions || safeGetService(scope, "sessions");
        return () => {
          injectedSessions = null;
        };
      }, "dsh-cloud: sessions");
    });
    ctx.inject(["uiWorkspace"], (scope) => {
      scope.effect(() => {
        injectedUiWorkspace = scope.uiWorkspace || safeGetService(scope, "uiWorkspace");
        return () => {
          injectedUiWorkspace = null;
        };
      }, "dsh-cloud: uiWorkspace");
    });
    ctx.inject(["workspaces"], (scope) => {
      scope.effect(() => {
        injectedWorkspaces = scope.workspaces || safeGetService(scope, "workspaces");
        return () => {
          injectedWorkspaces = null;
        };
      }, "dsh-cloud: workspaces");
    });
    ctx.inject(["accountUi"], (scope) => {
      scope.effect(() => deepseekStore.bindAccountUi(scope.accountUi || safeGetService(scope, "accountUi")), "dsh-cloud: accountUi");
    });
    ctx.inject(["remote", "remote.account"], (scope) => {
      scope.effect(() => deepseekStore.bindRemoteAccount(scope.remote?.account || safeGetService(scope, "remote.account")), "dsh-cloud: remote.account");
    });
    ctx.inject(["theme"], (scope) => {
      scope.effect(() => deepseekStore.bindTheme(scope.theme || safeGetService(scope, "theme")), "dsh-cloud: theme");
    });
  }
  ctx.effect(() => {
    const stopDeepSeek = deepseekStore.start();
    void cloudStore.start().then(() => muxBridge.sync());
    return () => {
      stopDeepSeek?.();
      deepseekStore.dispose();
      muxBridge.dispose();
      cloudStore.dispose();
    };
  }, "dsh-cloud: dual account stores and multiplexer");
  const CloudLauncher = createCloudLauncher({
    slots: ctx.slots,
    locale: ctx.locale,
    cloudStore,
    useCloudState,
    deepseekStore,
    useDeepSeekState
  });
  const CloudNotices = createCloudNotices({ useCloudState });
  const CloudAccountSection = createCloudAccountSection({
    cloudStore,
    useCloudState,
    deepseekStore,
    useDeepSeekState
  });
  const ModelSyncExtras = createModelSyncExtras({ cloudStore, useCloudState });
  const CloudModelRoutingFooter = createCloudModelRoutingFooter({ cloudStore, useCloudState });
  const CloudSessionRowBadge = createSessionRowBadge({ useCloudState });
  const HeroTargetSelector = createHeroTargetSelector({
    cloudStore,
    useCloudState,
    getConnection: () => injectedConnection || safeGetService(ctx, "connection"),
    getSessions: () => injectedSessions || safeGetService(ctx, "sessions"),
    getUiWorkspace: () => injectedUiWorkspace || safeGetService(ctx, "uiWorkspace"),
    getWorkspaces: () => injectedWorkspaces || safeGetService(ctx, "workspaces")
  });
  const CloudSessionHeaderActions = createSessionHandoffActions({ cloudStore, useCloudState });
  ctx.effect(() => ctx.slots.inject("settings.launcher", () => {
    const childDeclared = hasSlotSpec(ctx.slots, "settings.launcher.action");
    return ctx.slots.register({
      name: "settings.launcher",
      locale: NS,
      priority: -10,
      ...childDeclared ? {} : { children: { "settings.launcher.action": { kind: "list", scope: "root" } } }
    }, CloudLauncher);
  }), "dsh-cloud: settings.launcher");
  ctx.effect(() => ctx.slots.inject("settings.notice", () => ctx.slots.register({
    name: "settings.notice",
    locale: NS,
    priority: -10
  }, CloudNotices)), "dsh-cloud: settings.notice");
  ctx.effect(() => ctx.slots.inject("settings.section", () => ctx.slots.register({
    name: "settings.section",
    id: "account",
    order: -10,
    priority: -10,
    label: () => t("account.nav"),
    locale: NS
  }, CloudAccountSection)), "dsh-cloud: settings.section(account)");
  ctx.effect(() => ctx.slots.inject("settings.models.provider-card.extras", () => ctx.slots.register({
    name: "settings.models.provider-card.extras",
    id: "dsh-cloud-sync",
    order: 10,
    locale: NS
  }, ModelSyncExtras)), "dsh-cloud: provider-card extras");
  ctx.effect(() => ctx.slots.inject("settings.models.footer", () => ctx.slots.register({
    name: "settings.models.footer",
    id: "dsh-cloud-routing",
    order: 10,
    locale: NS
  }, CloudModelRoutingFooter)), "dsh-cloud: models footer routing");
  ctx.effect(() => ctx.slots.inject("sidebar.session.row.badge", () => ctx.slots.register({
    name: "sidebar.session.row.badge",
    id: "dsh-cloud-session-badge",
    order: 5,
    locale: NS
  }, CloudSessionRowBadge)), "dsh-cloud: sidebar session badge");
  ctx.effect(() => ctx.slots.inject("conversation.hero.options", () => ctx.slots.register({
    name: "conversation.hero.options",
    id: "dsh-cloud-target",
    order: 10,
    locale: NS
  }, HeroTargetSelector)), "dsh-cloud: conversation hero target");
  ctx.effect(() => ctx.slots.inject("conversation.session.header.actions", () => ctx.slots.register({
    name: "conversation.session.header.actions",
    id: "dsh-cloud-handoff",
    order: 20,
    locale: NS
  }, CloudSessionHeaderActions)), "dsh-cloud: session header handoff");
}

    return module.exports;
  }
});
