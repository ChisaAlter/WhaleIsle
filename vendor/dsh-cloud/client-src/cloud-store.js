/**
 * External store bridging the frozen `window.shell.cloud` desktop contract
 * cleanly into `dsh-cloud` components and tests.
 */

export const EXECUTION_TARGETS = Object.freeze([
  'local',
  'cloud-sandbox',
  'cloud-local-target',
]);

export const TRUST_MODES = Object.freeze(['enforce', 'observe', 'off']);

export const DEFAULT_ROUTING_POLICY = Object.freeze({
  preset: 'personal-first',
  order: ['personal', 'space', 'server-default'],
});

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
    deviceState: 'unpaired',
    trustMode: 'enforce',
    standingGrants: [],
    tunnelConnected: false,
    activeTunnelTasks: 0,
    proxyBaseUrl: null,
    devices: [],
    syncedCredentials: [],
    routingPolicy: { ...DEFAULT_ROUTING_POLICY },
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
 * Normalize a routing policy value to a displayable preset key.
 * @param {unknown} policy
 * @returns {string}
 */
export function routingPresetOf(policy) {
  if (typeof policy === 'string' && policy) return policy;
  if (policy && typeof policy === 'object') {
    const rec = /** @type {{ preset?: unknown, order?: unknown }} */ (policy);
    if (typeof rec.preset === 'string' && rec.preset) return rec.preset;
    if (Array.isArray(rec.order)) {
      if (rec.order[0] === 'space') return 'space-first';
      if (rec.order[0] === 'server-default') return 'server-only';
    }
  }
  return 'personal-first';
}

/**
 * Build structured routing policy payload expected by desktop IPC.
 * @param {string} preset
 * @returns {{ preset: string, order: string[] }}
 */
export function buildRoutingPolicy(preset) {
  if (preset === 'space-first') {
    return { preset: 'space-first', order: ['space', 'personal', 'server-default'] };
  }
  if (preset === 'server-only') {
    return { preset: 'server-only', order: ['server-default'] };
  }
  return { preset: 'personal-first', order: ['personal', 'space', 'server-default'] };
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
  const next = {
    ...prev,
    available: true,
    loaded: true,
    signedIn: Boolean(src.signedIn),
    serverOrigin: typeof src.serverOrigin === 'string' ? src.serverOrigin : prev.serverOrigin,
    serverMode: src.serverMode === 'self-hosted' ? 'self-hosted' : (src.serverMode === 'official' ? 'official' : prev.serverMode),
    serverInfo: src.serverInfo !== undefined ? src.serverInfo : prev.serverInfo,
    user: src.user !== undefined ? src.user : (src.signedIn ? prev.user : null),
    activeSpaceId: typeof src.activeSpaceId === 'string' ? src.activeSpaceId : (src.signedIn ? prev.activeSpaceId : ''),
    spaces: Array.isArray(src.spaces) ? src.spaces : (src.signedIn ? prev.spaces : []),
    deviceState: typeof src.deviceState === 'string' ? src.deviceState : (src.signedIn ? prev.deviceState : 'unpaired'),
    trustMode: typeof src.trustMode === 'string' ? src.trustMode : prev.trustMode,
    standingGrants: Array.isArray(src.standingGrants) ? src.standingGrants : prev.standingGrants,
    tunnelConnected: typeof src.tunnelConnected === 'boolean' ? src.tunnelConnected : (src.signedIn ? prev.tunnelConnected : false),
    activeTunnelTasks: Number.isFinite(src.activeTunnelTasks) ? Number(src.activeTunnelTasks) : 0,
    proxyBaseUrl: typeof src.proxyBaseUrl === 'string' && src.proxyBaseUrl.trim() ? src.proxyBaseUrl.trim() : null,
  };
  if (!next.signedIn) {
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

  /**
   * Invoke a bridge method safely, surfacing human-readable errors.
   * @template T
   * @param {string} method
   * @param {any[]} args
   * @param {(res: T) => void} [onSuccess]
   * @returns {Promise<T | null>}
   */
  const runBridgeCall = async (method, args = [], onSuccess) => {
    if (!bridge || typeof bridge[method] !== 'function') {
      return null;
    }
    setState((prev) => ({ ...prev, busy: true, error: '', notice: '' }));
    try {
      const result = await bridge[method](...args);
      if (result && typeof result === 'object' && result.ok === false) {
        const message = typeof result.error === 'string'
          ? result.error
          : (result.error?.message || `${method} failed`);
        setState((prev) => ({ ...prev, busy: false, error: message }));
        return result;
      }
      if (onSuccess) onSuccess(result);
      await refreshDetails();
      setState((prev) => ({ ...prev, busy: false }));
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setState((prev) => ({ ...prev, busy: false, error: message }));
      return null;
    }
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
          const list = Array.isArray(devRes) ? devRes : (Array.isArray(devRes.devices) ? devRes.devices : null);
          if (list) nextState = { ...nextState, devices: list };
        }
        if (credRes) {
          const creds = Array.isArray(credRes) ? credRes : (Array.isArray(credRes.credentials) ? credRes.credentials : null);
          if (creds) nextState = { ...nextState, syncedCredentials: creds };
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
      setState((prev) => mergeCloudState(prev, { signedIn: false, user: null, activeSpaceId: '', spaces: [], deviceState: 'signed-out', proxyBaseUrl: null }));
    }),
    confirmForeignDevice: (payload) => runBridgeCall('confirmForeignDevice', [payload]),
    listDevices: (opts) => runBridgeCall('listDevices', opts ? [opts] : []),
    revokeDevice: (payload) => runBridgeCall('revokeDevice', [payload]),
    setTrustMode: (payload) => runBridgeCall('setTrustMode', [payload], () => {
      if (payload?.mode) setState((prev) => ({ ...prev, trustMode: payload.mode }));
    }),
    grantStanding: (payload) => runBridgeCall('grantStanding', [payload]),
    revokeStanding: (payload) => runBridgeCall('revokeStanding', [payload]),
    listSyncedCredentials: (opts) => runBridgeCall('listSyncedCredentials', opts ? [opts] : []),
    setCredentialSync: (payload) => runBridgeCall('setCredentialSync', [{ ...payload, revokeUpstream: false }]),
    setModelRouting: (payload) => runBridgeCall('setModelRouting', [payload], () => {
      if (payload?.policy) setState((prev) => ({ ...prev, routingPolicy: payload.policy }));
    }),
    handoffToLocal: (payload) => runBridgeCall('handoffToLocal', [payload], () => {
      setState((prev) => ({ ...prev, notice: 'handoff-local-ok' }));
    }),
    handoffToCloud: (payload) => runBridgeCall('handoffToCloud', [payload], () => {
      setState((prev) => ({ ...prev, notice: 'handoff-cloud-ok' }));
    }),
  };
}
