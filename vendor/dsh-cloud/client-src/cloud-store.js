/**
 * External store bridging the frozen `window.shell.cloud` desktop contract
 * and real `src/main/cloud/cloud-runtime.js` + `credential-broker.js` shapes
 * cleanly into `dsh-cloud` components and tests.
 */

export const EXECUTION_TARGETS = Object.freeze([
  'local',
  'cloud-sandbox',
  'cloud-local-target',
]);

export const TRUST_MODES = Object.freeze(['enforce', 'observe', 'off']);

export const DEFAULT_ROUTING_POLICY = Object.freeze({
  tierOrder: Object.freeze(['personal', 'space', 'server_default']),
  blockServerFallback: false,
});

const BLOCKED_DEVICE_STATES = new Set(['tombstone', 'foreign', 'broken', 'orphaned']);

/**
 * Normalize `deviceState` from either `cloud-runtime.js` object or string fallback.
 * @param {unknown} raw
 * @param {Record<string, any>} [prev]
 */
export function normalizeDeviceState(raw, prev) {
  if (typeof raw === 'string' && raw) {
    return {
      state: raw,
      reason: null,
      canConnect: raw === 'active',
      deviceId: prev?.deviceId || null,
      foreignUserId: null,
      minClientVersion: null,
    };
  }
  if (raw && typeof raw === 'object') {
    const rec = /** @type {Record<string, any>} */ (raw);
    const name = typeof rec.state === 'string' && rec.state ? rec.state : 'unpaired';
    return {
      state: name,
      reason: typeof rec.reason === 'string' ? rec.reason : null,
      canConnect: typeof rec.canConnect === 'boolean' ? rec.canConnect : name === 'active',
      deviceId: typeof rec.deviceId === 'string' ? rec.deviceId : null,
      foreignUserId: typeof rec.foreignUserId === 'string' ? rec.foreignUserId : null,
      minClientVersion: typeof rec.minClientVersion === 'string' ? rec.minClientVersion : null,
    };
  }
  return prev || {
    state: 'unpaired',
    reason: null,
    canConnect: false,
    deviceId: null,
    foreignUserId: null,
    minClientVersion: null,
  };
}

/**
 * Normalize `trustMode` from either `cloud-runtime.js` object or string fallback.
 * @param {unknown} raw
 * @param {Record<string, any>} [prev]
 */
export function normalizeTrustMode(raw, prev) {
  if (typeof raw === 'string' && raw) {
    return {
      mode: raw,
      effectiveMode: raw,
      sealIntact: true,
      tamperDetected: false,
      keychainUnavailable: false,
      lockedToEnforce: false,
      canDowngrade: true,
      canIssueStandingGrant: true,
      reason: null,
    };
  }
  if (raw && typeof raw === 'object') {
    const rec = /** @type {Record<string, any>} */ (raw);
    const mode = typeof rec.mode === 'string' && rec.mode ? rec.mode : 'enforce';
    const effectiveMode = typeof rec.effectiveMode === 'string' && rec.effectiveMode ? rec.effectiveMode : mode;
    const lockedToEnforce = Boolean(rec.lockedToEnforce);
    return {
      mode,
      effectiveMode,
      sealIntact: typeof rec.sealIntact === 'boolean' ? rec.sealIntact : true,
      tamperDetected: Boolean(rec.tamperDetected),
      keychainUnavailable: Boolean(rec.keychainUnavailable),
      lockedToEnforce,
      canDowngrade: typeof rec.canDowngrade === 'boolean' ? rec.canDowngrade : !lockedToEnforce,
      canIssueStandingGrant: typeof rec.canIssueStandingGrant === 'boolean' ? rec.canIssueStandingGrant : !lockedToEnforce,
      reason: typeof rec.reason === 'string' ? rec.reason : null,
    };
  }
  return prev || {
    mode: 'enforce',
    effectiveMode: 'enforce',
    sealIntact: true,
    tamperDetected: false,
    keychainUnavailable: false,
    lockedToEnforce: false,
    canDowngrade: true,
    canIssueStandingGrant: true,
    reason: null,
  };
}

/**
 * Extract state string name from normalized or raw `deviceState`.
 * @param {Record<string, any>} state
 * @returns {string}
 */
export function deviceStateNameOf(state) {
  const ds = state?.deviceState;
  if (typeof ds === 'string' && ds) return ds;
  if (ds && typeof ds.state === 'string' && ds.state) return ds.state;
  return 'unpaired';
}

/**
 * Determine whether the device state must block cloud backend routing/connections.
 * @param {Record<string, any>} state
 * @returns {boolean}
 */
export function isDeviceBlocked(state) {
  const name = deviceStateNameOf(state);
  if (BLOCKED_DEVICE_STATES.has(name)) return true;
  if (state?.deviceState && typeof state.deviceState === 'object' && state.deviceState.canConnect === false) {
    return true;
  }
  return false;
}

/**
 * Create a baseline empty cloud UI state (zero side effects for signed-out / web).
 * @returns {Record<string, any>}
 */
export function createEmptyCloudState() {
  return {
    available: false,
    loaded: false,
    signedIn: false,
    serverOrigin: '',
    serverMode: 'official',
    serverInfo: null,
    user: null,
    activeSpaceId: '',
    spaces: [],
    deviceState: normalizeDeviceState('unpaired'),
    trustMode: normalizeTrustMode('enforce'),
    standingGrants: [],
    tunnelConnected: false,
    activeTunnelTasks: [],
    proxyBaseUrl: null,
    localDevices: [],
    serverDevices: [],
    devices: [],
    syncedCredentials: [],
    routingPolicy: { tierOrder: [...DEFAULT_ROUTING_POLICY.tierOrder], blockServerFallback: false },
    executionTarget: 'local',
    sessionTargets: {},
    busy: false,
    error: '',
    notice: '',
  };
}

/**
 * Resolve `window.shell.cloud` without throwing in headless or browser-only runs.
 * @param {any} [explicitBridge]
 * @returns {any | null}
 */
export function resolveCloudBridge(explicitBridge) {
  if (explicitBridge && typeof explicitBridge.getState === 'function') {
    return explicitBridge;
  }
  const win = typeof globalThis !== 'undefined' ? /** @type {any} */ (globalThis).window || globalThis : null;
  const candidate = win && win.shell && win.shell.cloud ? win.shell.cloud : null;
  if (candidate && typeof candidate.getState === 'function') {
    return candidate;
  }
  return null;
}

/**
 * Normalize a routing policy object (`tierOrder`, `blockServerFallback`) into a UI preset key.
 * @param {unknown} policy
 * @returns {string}
 */
export function routingPresetOf(policy) {
  if (policy && typeof policy === 'object') {
    const rec = /** @type {{ tierOrder?: unknown, order?: unknown, blockServerFallback?: unknown }} */ (policy);
    const list = Array.isArray(rec.tierOrder) ? rec.tierOrder : (Array.isArray(rec.order) ? rec.order : null);
    if (list) {
      if (list[0] === 'personal' && rec.blockServerFallback === true) return 'personal-no-fallback';
      if (list[0] === 'space') return 'space-first';
      if (list[0] === 'server_default' || list[0] === 'server-default') return 'server-first';
    }
  }
  return 'personal-first';
}

/**
 * Build structured 3-tier routing policy aligned with `credential-broker.js` (`normalizeRoutingPolicy`).
 * @param {string} preset
 * @returns {{ tierOrder: Array<'personal' | 'space' | 'server_default'>, blockServerFallback: boolean }}
 */
export function buildRoutingPolicy(preset) {
  if (preset === 'space-first') {
    return { tierOrder: ['space', 'personal', 'server_default'], blockServerFallback: false };
  }
  if (preset === 'server-first') {
    return { tierOrder: ['server_default', 'personal', 'space'], blockServerFallback: false };
  }
  if (preset === 'personal-no-fallback') {
    return { tierOrder: ['personal', 'space', 'server_default'], blockServerFallback: true };
  }
  return { tierOrder: ['personal', 'space', 'server_default'], blockServerFallback: false };
}

/**
 * Merge `{ localDevices, serverDevices }` into one normalized deduplicated device list.
 * @param {any} devRes
 * @returns {{ localDevices: any[], serverDevices: any[], merged: any[] }}
 */
function mergeDevicesResponse(devRes) {
  if (Array.isArray(devRes)) {
    return { localDevices: [], serverDevices: devRes, merged: devRes };
  }
  if (!devRes || typeof devRes !== 'object') {
    return { localDevices: [], serverDevices: [], merged: [] };
  }
  const localDevices = Array.isArray(devRes.localDevices) ? devRes.localDevices : [];
  const serverDevices = Array.isArray(devRes.serverDevices)
    ? devRes.serverDevices
    : (Array.isArray(devRes.devices) ? devRes.devices : []);
  const byId = new Map();
  for (const srv of serverDevices) {
    const id = srv?.deviceId || srv?.id;
    if (id) byId.set(id, { ...srv });
  }
  for (const loc of localDevices) {
    const id = loc?.deviceId || loc?.id;
    if (!id) continue;
    const prev = byId.get(id) || {};
    byId.set(id, {
      ...prev,
      ...loc,
      name: prev.name || loc.name || id,
      platform: prev.platform || loc.platform,
    });
  }
  const merged = byId.size > 0 ? Array.from(byId.values()) : [...serverDevices, ...localDevices];
  return { localDevices, serverDevices, merged };
}

/**
 * Normalize partial state patches returned by `window.shell.cloud`.
 * @param {Record<string, any>} prev
 * @param {unknown} raw
 * @returns {Record<string, any>}
 */
function mergeCloudState(prev, raw) {
  if (!raw || typeof raw !== 'object') return prev;
  const src = /** @type {Record<string, any>} */ (raw);
  const signedIn = Boolean(src.signedIn);
  const next = {
    ...prev,
    available: true,
    loaded: true,
    signedIn,
    serverOrigin: typeof src.serverOrigin === 'string' ? src.serverOrigin : prev.serverOrigin,
    serverMode: src.serverMode === 'self-hosted' ? 'self-hosted' : (src.serverMode === 'official' ? 'official' : prev.serverMode),
    serverInfo: src.serverInfo !== undefined ? src.serverInfo : prev.serverInfo,
    user: src.user !== undefined ? src.user : (signedIn ? prev.user : null),
    activeSpaceId: typeof src.activeSpaceId === 'string' ? src.activeSpaceId : (signedIn ? prev.activeSpaceId : ''),
    spaces: Array.isArray(src.spaces) ? src.spaces : (signedIn ? prev.spaces : []),
    deviceState: src.deviceState !== undefined
      ? normalizeDeviceState(src.deviceState, prev.deviceState)
      : (signedIn ? prev.deviceState : normalizeDeviceState('signed-out')),
    trustMode: src.trustMode !== undefined ? normalizeTrustMode(src.trustMode, prev.trustMode) : prev.trustMode,
    standingGrants: Array.isArray(src.standingGrants) ? src.standingGrants : prev.standingGrants,
    tunnelConnected: typeof src.tunnelConnected === 'boolean' ? src.tunnelConnected : (signedIn ? prev.tunnelConnected : false),
    activeTunnelTasks: Array.isArray(src.activeTunnelTasks)
      ? src.activeTunnelTasks
      : (signedIn ? prev.activeTunnelTasks : []),
    proxyBaseUrl: typeof src.proxyBaseUrl === 'string' && src.proxyBaseUrl.trim() ? src.proxyBaseUrl.trim() : null,
  };
  if (!next.signedIn) {
    next.localDevices = [];
    next.serverDevices = [];
    next.devices = [];
    next.syncedCredentials = [];
    next.executionTarget = 'local';
  }
  return next;
}

/**
 * Create a subscribable client store around `window.shell.cloud`.
 * Safe in signed-out desktop and pure local `dsh web` environments.
 * @param {{ cloudApi?: any }} [options]
 */
export function createCloudStore(options = {}) {
  const bridge = resolveCloudBridge(options.cloudApi);
  let state = {
    ...createEmptyCloudState(),
    available: Boolean(bridge),
  };
  /** @type {Set<() => void>} */
  const listeners = new Set();
  /** @type {(() => void) | null} */
  let offStateChanged = null;
  let started = false;
  let refreshGen = 0;

  const emit = () => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  /** @param {(prev: Record<string, any>) => Record<string, any>} updater */
  const setState = (updater) => {
    const next = updater(state);
    if (next === state) return;
    state = next;
    emit();
  };

  const getSnapshot = () => state;

  /** @param {() => void} listener */
  const subscribe = (listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };

  const refreshDetails = async () => {
    if (!bridge) return state;
    const gen = ++refreshGen;
    try {
      const nextRaw = await bridge.getState();
      if (gen !== refreshGen) return state;
      let nextState = mergeCloudState(state, nextRaw);
      if (nextState.signedIn) {
        const spaceId = nextState.activeSpaceId || undefined;
        const [devRes, credRes] = await Promise.all([
          typeof bridge.listDevices === 'function' ? bridge.listDevices(spaceId ? { spaceId } : undefined).catch(() => null) : null,
          typeof bridge.listSyncedCredentials === 'function' ? bridge.listSyncedCredentials(spaceId ? { spaceId } : undefined).catch(() => null) : null,
        ]);
        if (gen !== refreshGen) return state;
        if (devRes) {
          const { localDevices, serverDevices, merged } = mergeDevicesResponse(devRes);
          nextState = { ...nextState, localDevices, serverDevices, devices: merged };
        }
        if (credRes) {
          const items = Array.isArray(credRes.items)
            ? credRes.items
            : (Array.isArray(credRes.credentials) ? credRes.credentials : (Array.isArray(credRes) ? credRes : null));
          if (items) nextState = { ...nextState, syncedCredentials: items };
          if (credRes.routingPolicy) nextState = { ...nextState, routingPolicy: credRes.routingPolicy };
        }
      }
      setState(() => nextState);
      return nextState;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setState((prev) => ({ ...prev, error: message }));
      return state;
    }
  };

  /**
   * Invoke a bridge method safely, always returning structured `{ ok, ... }` on failure.
   * @param {string} method
   * @param {any[]} args
   * @param {(res: any) => void} [onSuccess]
   */
  const runBridgeCall = async (method, args = [], onSuccess) => {
    if (!bridge || typeof bridge[method] !== 'function') {
      return { ok: false, error: `${method} unavailable` };
    }
    setState((prev) => ({ ...prev, busy: true, error: '', notice: '' }));
    try {
      const result = await bridge[method](...args);
      if (result && typeof result === 'object' && result.ok === false) {
        const message = typeof result.error === 'string'
          ? result.error
          : (result.error?.message || `${method} failed`);
        setState((prev) => ({ ...prev, busy: false, error: message }));
        return { ok: false, error: message, raw: result };
      }
      if (onSuccess) onSuccess(result);
      await refreshDetails();
      setState((prev) => ({ ...prev, busy: false }));
      return result !== undefined && result !== null ? { ok: true, result } : { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setState((prev) => ({ ...prev, busy: false, error: message }));
      return { ok: false, error: message };
    }
  };

  const start = async () => {
    if (started || !bridge) return state;
    started = true;
    if (typeof bridge.onStateChanged === 'function') {
      const unsub = bridge.onStateChanged((nextRaw) => {
        setState((prev) => mergeCloudState(prev, nextRaw));
        void refreshDetails();
      });
      offStateChanged = typeof unsub === 'function' ? unsub : null;
    }
    return refreshDetails();
  };

  const dispose = () => {
    refreshGen += 1;
    started = false;
    if (offStateChanged) {
      offStateChanged();
      offStateChanged = null;
    }
    listeners.clear();
  };

  /** @param {'local' | 'cloud-sandbox' | 'cloud-local-target'} target */
  const setExecutionTarget = (target) => {
    const valid = EXECUTION_TARGETS.includes(target) ? target : 'local';
    setState((prev) => ({ ...prev, executionTarget: valid }));
  };

  /**
   * Record execution mode metadata for a virtual or local session id.
   * @param {string} sessionId
   * @param {'cloud-local-target' | 'cloud-sandbox' | 'local'} mode
   */
  const recordSessionTarget = (sessionId, mode) => {
    if (!sessionId) return;
    setState((prev) => ({
      ...prev,
      sessionTargets: { ...prev.sessionTargets, [sessionId]: mode },
    }));
  };

  const clearFeedback = () => setState((prev) => ({ ...prev, error: '', notice: '' }));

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
    setServer: (payload) => runBridgeCall('setServer', [payload], (res) => {
      if (res && typeof res === 'object') setState((prev) => mergeCloudState(prev, res));
    }),
    signInOAuth: (opts) => runBridgeCall('signInOAuth', opts ? [opts] : []),
    signInPassword: (payload) => runBridgeCall('signInPassword', [payload]),
    signOut: () => runBridgeCall('signOut', [], () => {
      setState((prev) => mergeCloudState(prev, {
        signedIn: false,
        user: null,
        activeSpaceId: '',
        spaces: [],
        deviceState: normalizeDeviceState('signed-out'),
        proxyBaseUrl: null,
      }));
    }),
    confirmForeignDevice: (payload) => runBridgeCall('confirmForeignDevice', [payload]),
    listDevices: (opts) => runBridgeCall('listDevices', opts ? [opts] : []),
    revokeDevice: (payload) => runBridgeCall('revokeDevice', [{
      deviceId: payload.deviceId,
      reason: payload.reason === 'second-factor' ? 'second-factor' : 'revoked',
    }]),
    setTrustMode: (payload) => runBridgeCall('setTrustMode', [payload], (res) => {
      if (res?.trustMode) setState((prev) => ({ ...prev, trustMode: normalizeTrustMode(res.trustMode, prev.trustMode) }));
    }),
    grantStanding: (payload) => runBridgeCall('grantStanding', [payload]),
    revokeStanding: (payload) => runBridgeCall('revokeStanding', [payload]),
    listSyncedCredentials: (opts) => runBridgeCall('listSyncedCredentials', opts ? [opts] : []),
    setCredentialSync: (payload) => runBridgeCall('setCredentialSync', [{ ...payload, revokeUpstream: false }]),
    setModelRouting: (payload) => runBridgeCall('setModelRouting', [payload], (res) => {
      const nextPolicy = res?.tierOrder ? res : payload?.policy;
      if (nextPolicy) setState((prev) => ({ ...prev, routingPolicy: nextPolicy }));
    }),
    handoffToLocal: (payload) => runBridgeCall('handoffToLocal', [payload], () => {
      setState((prev) => ({ ...prev, notice: 'handoff-local-ok' }));
    }),
    handoffToCloud: (payload) => runBridgeCall('handoffToCloud', [payload], () => {
      setState((prev) => ({ ...prev, notice: 'handoff-cloud-ok' }));
    }),
  };
}
