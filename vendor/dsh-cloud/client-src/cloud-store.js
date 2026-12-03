/**
 * External store bridging the frozen `window.shell.cloud` desktop contract
 * and real `src/main/cloud/cloud-runtime.js` + `credential-broker.js` shapes
 * cleanly into `dsh-cloud` components and tests.
 */

import {
  TRUST_MODES,
  buildRoutingPolicy,
  createEmptyCloudState,
  deviceStateNameOf,
  extractAuthProviders,
  formatCloudErrorMessage,
  isDeviceBlocked,
  mergeCloudState,
  mergeDevicesResponse,
  normalizeBillingSummary,
  normalizeDeviceState,
  normalizeExecutionTarget,
  normalizeTrustMode,
  resolveCloudBridge,
  routingPresetOf,
} from './cloud-store-normalize.js';

export {
  TRUST_MODES,
  buildRoutingPolicy,
  deviceStateNameOf,
  extractAuthProviders,
  isDeviceBlocked,
  normalizeBillingSummary,
  normalizeDeviceState,
  resolveCloudBridge,
  routingPresetOf,
};

const AUTH_OVERRIDE_METHODS = new Set(['setServer', 'signInPassword', 'signOut']);

function extractResultErrorMessage(method, result) {
  const rawMsg = typeof result?.error === 'string'
    ? result.error
    : (result?.error?.message || `${method} failed`);
  return formatCloudErrorMessage(rawMsg);
}

function formatFailureText(method, res, err) {
  if (err !== undefined) {
    return formatCloudErrorMessage(err) || `${method} failed`;
  }
  return extractResultErrorMessage(method, res) || `${method} failed`;
}

function isFailedBridgeResult(result) {
  return Boolean(result && typeof result === 'object' && result.ok === false);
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
  let disposed = false;
  let refreshGen = 0;
  /** @type {'idle' | 'starting' | 'waiting' | 'cancelling'} */
  let oauthPhase = 'idle';
  let authOpGen = 0;
  let pendingBridgeCalls = 0;

  const computeBusy = () => pendingBridgeCalls > 0 || oauthPhase === 'starting' || oauthPhase === 'cancelling';

  const emit = () => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  /** @param {(prev: Record<string, any>) => Record<string, any>} updater */
  const setState = (updater) => {
    if (disposed) return;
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

  const applySignedInResponses = (base, devRes, credRes, billRes) => {
    let updated = base;
    if (devRes) {
      const { localDevices, serverDevices, merged } = mergeDevicesResponse(devRes);
      updated = { ...updated, localDevices, serverDevices, devices: merged };
    }
    if (credRes) {
      const items = credRes.items || credRes.credentials || (Array.isArray(credRes) ? credRes : null);
      if (Array.isArray(items)) updated = { ...updated, syncedCredentials: items };
      if (credRes.routingPolicy) updated = { ...updated, routingPolicy: credRes.routingPolicy };
    }
    const normalizedBill = normalizeBillingSummary(billRes);
    return normalizedBill ? { ...updated, billingSummary: normalizedBill } : updated;
  };

  const syncExternalSnapshot = (raw) => {
    if (disposed) return state;
    const merged = mergeCloudState(state, raw);
    if (merged === state) return state;
    if (oauthPhase === 'cancelling') {
      const held = {
        ...merged,
        signInPending: state.signInPending,
        authorizeUrl: state.authorizeUrl,
        busy: computeBusy(),
      };
      setState(() => held);
      return held;
    }
    if (merged.signInPending && (oauthPhase === 'starting' || oauthPhase === 'idle')) {
      oauthPhase = 'waiting';
    } else if (!merged.signInPending && oauthPhase === 'waiting') {
      oauthPhase = 'idle';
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
      if (immediateState.signedIn) {
        const arg = immediateState.activeSpaceId ? { spaceId: immediateState.activeSpaceId } : undefined;
        const call = (fn) => (typeof fn === 'function' ? fn(arg).catch(() => null) : null);
        const [devRes, credRes, billRes] = await Promise.all([
          call(bridge.listDevices),
          call(bridge.listSyncedCredentials),
          call(bridge.getBillingSummary),
        ]);
        if (disposed || gen !== refreshGen) return state;
        setState((prev) => applySignedInResponses(prev, devRes, credRes, billRes));
      } else if (typeof bridge.listAuthProviders === 'function') {
        const opts = immediateState.serverOrigin ? { serverOrigin: immediateState.serverOrigin } : undefined;
        const provRes = await bridge.listAuthProviders(opts).catch(() => null);
        if (disposed || gen !== refreshGen) return state;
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

  /**
   * Invoke a bridge method safely, always returning structured `{ ok, ... }` on failure.
   * @param {string} method
   * @param {any[]} args
   * @param {(res: any) => void} [onSuccess]
   * @param {(message: string) => void} [onFailure]
   */
  const runBridgeCall = async (method, args = [], onSuccess, onFailure) => {
    if (disposed || !bridge || typeof bridge[method] !== 'function') {
      return { ok: false, error: `${method} unavailable` };
    }
    if (AUTH_OVERRIDE_METHODS.has(method)) {
      authOpGen += 1;
      if (oauthPhase !== 'cancelling') oauthPhase = 'idle';
    }
    pendingBridgeCalls += 1;
    setState((prev) => ({ ...prev, busy: computeBusy(), error: '', notice: '' }));
    /** @type {Record<string, any>} */
    let outcome = { ok: false, error: `${method} failed` };
    /** @type {string | null} */
    let nextError = null;
    try {
      const result = await bridge[method](...args);
      if (disposed) return { ok: false, error: 'store disposed' };
      if (isFailedBridgeResult(result)) {
        nextError = extractResultErrorMessage(method, result);
        outcome = { ok: false, error: nextError, raw: result };
      } else {
        if (onSuccess) onSuccess(result);
        await refreshDetails();
        outcome = result == null ? { ok: true } : { ok: true, result };
      }
    } catch (err) {
      nextError = formatCloudErrorMessage(err);
      outcome = { ok: false, error: nextError };
    } finally {
      pendingBridgeCalls = Math.max(0, pendingBridgeCalls - 1);
    }
    if (disposed) return { ok: false, error: 'store disposed' };
    if (nextError && onFailure) onFailure(nextError);
    setState((prev) => ({
      ...prev,
      busy: computeBusy(),
      ...(nextError !== null ? { error: nextError } : {}),
    }));
    return outcome;
  };

  const applyOAuthFailure = (message, rawResult) => {
    if (oauthPhase === 'cancelling' && !message) {
      return { ok: false, cancelled: true };
    }
    oauthPhase = 'idle';
    setState((prev) => ({
      ...prev,
      busy: computeBusy(),
      signInPending: false,
      authorizeUrl: null,
      ...(message ? { error: message } : {}),
    }));
    if (rawResult !== undefined) {
      return { ok: false, error: message, raw: rawResult };
    }
    return message ? { ok: false, error: message } : { ok: false, cancelled: true };
  };

  /**
   * @param {'signInOAuth' | 'signInExternalOAuth'} method
   * @param {any[]} args
   */
  const runOAuthSignIn = async (method, args = []) => {
    if (disposed || !bridge || typeof bridge[method] !== 'function') {
      return { ok: false, error: `${method} unavailable` };
    }
    const opGen = ++authOpGen;
    oauthPhase = 'starting';
    setState((prev) => ({ ...prev, busy: computeBusy(), error: '', notice: '' }));
    try {
      const result = await bridge[method](...args);
      if (disposed || opGen !== authOpGen) return { ok: false, cancelled: true };
      if (isFailedBridgeResult(result)) {
        return applyOAuthFailure(extractResultErrorMessage(method, result), result);
      }
      oauthPhase = 'idle';
      await refreshDetails();
      if (opGen === authOpGen) {
        setState((prev) => ({ ...prev, busy: computeBusy() }));
      }
      return result == null ? { ok: true } : { ok: true, result };
    } catch (err) {
      if (disposed || opGen !== authOpGen) return { ok: false, cancelled: true };
      return applyOAuthFailure(formatCloudErrorMessage(err), undefined);
    }
  };

  const cancelSignIn = async () => {
    if (disposed) return { ok: false, error: 'store disposed' };
    if (oauthPhase === 'cancelling') return { ok: true };
    if (!bridge || typeof bridge.cancelSignIn !== 'function') {
      authOpGen += 1;
      oauthPhase = 'idle';
      setState((prev) => ({ ...prev, busy: computeBusy(), signInPending: false, authorizeUrl: null, error: '' }));
      await refreshDetails();
      return { ok: true };
    }
    const cancelGen = authOpGen;
    oauthPhase = 'cancelling';
    setState((prev) => ({ ...prev, busy: computeBusy(), error: '', notice: '' }));
    let cancelRes = null;
    let cancelErr = /** @type {unknown} */ (undefined);
    try {
      cancelRes = await bridge.cancelSignIn();
    } catch (err) {
      cancelErr = err;
    }
    if (disposed) return { ok: false, error: 'store disposed' };
    if (authOpGen !== cancelGen) {
      if (oauthPhase === 'cancelling') oauthPhase = 'idle';
      return cancelErr !== undefined || cancelRes?.ok === false
        ? { ok: false, error: formatFailureText('cancelSignIn', cancelRes, cancelErr) }
        : { ok: true };
    }
    if (cancelErr !== undefined || cancelRes?.ok === false) {
      const message = formatFailureText('cancelSignIn', cancelRes, cancelErr);
      oauthPhase = state.signInPending ? 'waiting' : 'idle';
      setState((prev) => ({ ...prev, busy: computeBusy(), error: message }));
      await refreshDetails();
      return { ok: false, error: message };
    }
    authOpGen += 1;
    oauthPhase = 'idle';
    setState((prev) => ({ ...prev, busy: computeBusy(), signInPending: false, authorizeUrl: null, error: '' }));
    await refreshDetails();
    return { ok: true };
  };

  const listAuthProviders = async (opts) => {
    if (disposed || !bridge || typeof bridge.listAuthProviders !== 'function') {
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

  const getBillingSummary = async (opts) => {
    if (disposed || !bridge || typeof bridge.getBillingSummary !== 'function') {
      return { ok: false, error: 'getBillingSummary unavailable' };
    }
    try {
      const res = await bridge.getBillingSummary(opts);
      if (disposed) return { ok: false, error: 'store disposed' };
      const summary = normalizeBillingSummary(res);
      if (!summary) {
        const message = typeof res?.error === 'string' ? res.error : (res?.error?.message || 'getBillingSummary failed');
        return { ok: false, error: message };
      }
      setState((prev) => ({ ...prev, billingSummary: summary }));
      return { ok: true, summary };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };

  const start = async () => {
    if (started || disposed || !bridge) return state;
    started = true;
    if (typeof bridge.onStateChanged === 'function') {
      const unsub = bridge.onStateChanged((nextRaw) => {
        if (disposed) return;
        syncExternalSnapshot(nextRaw);
        void refreshDetails();
      });
      offStateChanged = typeof unsub === 'function' ? unsub : null;
    }
    return refreshDetails();
  };

  const dispose = () => {
    disposed = true;
    refreshGen += 1;
    authOpGen += 1;
    oauthPhase = 'idle';
    pendingBridgeCalls = 0;
    started = false;
    if (offStateChanged) {
      offStateChanged();
      offStateChanged = null;
    }
    listeners.clear();
  };

  /** @param {'local' | 'cloud-sandbox' | 'cloud-local-target'} target */
  const setExecutionTarget = (target) => {
    setState((prev) => ({ ...prev, executionTarget: normalizeExecutionTarget(target) }));
  };

  /** @param {string} sessionId @param {'cloud-local-target' | 'cloud-sandbox' | 'local'} mode */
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
      if (res && typeof res === 'object') syncExternalSnapshot(res);
    }),
    listAuthProviders,
    signInOAuth: (opts) => runOAuthSignIn('signInOAuth', opts ? [opts] : []),
    cancelSignIn,
    openExternalUrl: (rawUrl) => {
      if (typeof rawUrl !== 'string') return;
      const target = rawUrl.trim();
      if (!/^https?:\/\//i.test(target)) return;
      const win = typeof globalThis !== 'undefined' ? /** @type {any} */ (globalThis).window || globalThis : null;
      if (typeof win?.shell?.openExternal === 'function') {
        void win.shell.openExternal(target).catch(() => {});
        return;
      }
      win?.open?.(target, '_blank', 'noopener,noreferrer');
    },
    signInExternalOAuth: (payload) => runOAuthSignIn('signInExternalOAuth', [payload]),
    signInPassword: (payload) => runBridgeCall('signInPassword', [payload]),
    signOut: () => runBridgeCall('signOut', [], () => {
      syncExternalSnapshot({
        signedIn: false,
        user: null,
        activeSpaceId: '',
        spaces: [],
        deviceState: normalizeDeviceState('signed-out'),
        proxyBaseUrl: null,
      });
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
    getBillingSummary,
    handoffToLocal: (payload) => runBridgeCall('handoffToLocal', [payload], () => {
      setState((prev) => ({ ...prev, notice: 'handoff-local-ok' }));
    }),
    handoffToCloud: (payload) => runBridgeCall('handoffToCloud', [payload], () => {
      setState((prev) => ({ ...prev, notice: 'handoff-cloud-ok' }));
    }),
    exportSessionToCloud: (payload) => runBridgeCall('exportSessionToCloud', [payload], (res) => {
      setState((prev) => ({
        ...prev,
        notice: 'bundle-export-ok',
        lastBundleMigration: { direction: 'export', ok: true, ...(res && typeof res === 'object' ? res : {}) },
      }));
    }, (error) => {
      setState((prev) => ({
        ...prev,
        lastBundleMigration: { direction: 'export', ok: false, error },
      }));
    }),
    importSessionFromCloud: (payload) => runBridgeCall('importSessionFromCloud', [payload], (res) => {
      setState((prev) => ({
        ...prev,
        notice: 'bundle-import-ok',
        lastBundleMigration: { direction: 'import', ok: true, ...(res && typeof res === 'object' ? res : {}) },
      }));
    }, (error) => {
      setState((prev) => ({
        ...prev,
        lastBundleMigration: { direction: 'import', ok: false, error },
      }));
    }),
  };
}
