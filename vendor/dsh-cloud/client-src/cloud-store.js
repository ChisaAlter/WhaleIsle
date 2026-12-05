/**
 * External store bridging the frozen `window.shell.cloud` desktop contract
 * and real `src/main/cloud/cloud-runtime.js` + `credential-broker.js` shapes
 * cleanly into `dsh-cloud` components and tests.
 */

import {
  TRUST_MODES,
  authContextOf,
  buildRoutingPolicy,
  createEmptyCloudState,
  deviceStateNameOf,
  extractAuthProviders,
  formatCloudErrorMessage,
  getRoutableRemoteDevices,
  isDeviceBlocked,
  isRoutableRemoteDevice,
  mergeCloudState,
  mergeDevicesResponse,
  normalizeBillingSummary,
  normalizeDeviceState,
  normalizeExecutionTarget,
  normalizeLinkedServerEntry,
  normalizeLinkedServersPayload,
  normalizeSpaceEntry,
  normalizeSubscriptionSummary,
  normalizeTrustMode,
  resolveCloudBridge,
  routingPresetOf,
  sameAuthContext,
} from './cloud-store-normalize.js';

export {
  TRUST_MODES,
  buildRoutingPolicy,
  deviceStateNameOf,
  extractAuthProviders,
  getRoutableRemoteDevices,
  isDeviceBlocked,
  isRoutableRemoteDevice,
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
  let billingGen = 0;
  let redeemGen = 0;
  let sandboxConfigGen = 0;
  let linkedServersGen = 0;
  let linkedServersActionGen = 0;
  /** @type {'idle' | 'starting' | 'waiting' | 'cancelling'} */
  let oauthPhase = 'idle';
  let authOpGen = 0;
  let pendingBridgeCalls = 0;
  /** @type {Array<{ target: Record<string, any> }>} */
  const createTargetOverrides = [];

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
      if (updated.executionTarget === 'cloud-local-target' && updated.targetDeviceId) {
        if (!isRoutableRemoteDevice(updated, updated.targetDeviceId)) {
          updated = { ...updated, executionTarget: 'local', targetDeviceId: '' };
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
        linkedServersIssuer: normalizedLinked.oidcIssuer,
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
      const detailCtx = authContextOf(immediateState);
      if (immediateState.signedIn) {
        const arg = immediateState.activeSpaceId ? { spaceId: immediateState.activeSpaceId } : undefined;
        const call = (fn) => (typeof fn === 'function' ? fn(arg).catch(() => null) : null);
        const callNoArg = (fn) => (typeof fn === 'function' ? fn().catch(() => null) : null);
        const bGen = ++billingGen;
        const lGen = ++linkedServersGen;
        const linkedPromise = callNoArg(bridge.listLinkedServers);
        const [devRes, credRes, billRes] = await Promise.all([
          call(bridge.listDevices),
          call(bridge.listSyncedCredentials),
          call(bridge.getBillingSummary),
        ]);
        if (disposed || gen !== refreshGen || !sameAuthContext(detailCtx, authContextOf(state))) return state;
        const effectiveBillRes = bGen === billingGen ? billRes : null;
        const linkedPending = Symbol('linked-pending');
        const settledLinked = await Promise.race([linkedPromise, Promise.resolve(linkedPending)]);
        if (settledLinked !== linkedPending) {
          const effectiveLinkedRes = lGen === linkedServersGen ? settledLinked : null;
          setState((prev) => applySignedInResponses(prev, devRes, credRes, effectiveBillRes, effectiveLinkedRes));
        } else {
          setState((prev) => applySignedInResponses(prev, devRes, credRes, effectiveBillRes, null));
          if (linkedPromise && typeof linkedPromise.then === 'function') {
            void linkedPromise.then((linkedRes) => {
              if (disposed || lGen !== linkedServersGen || !sameAuthContext(detailCtx, authContextOf(state), { checkSpace: false })) {
                return;
              }
              setState((prev) => applySignedInResponses(prev, null, null, null, linkedRes));
            });
          }
        }
      } else if (typeof bridge.listAuthProviders === 'function') {
        const opts = immediateState.serverOrigin ? { serverOrigin: immediateState.serverOrigin } : undefined;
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

  /**
   * Invoke a bridge method safely, always returning structured `{ ok, ... }` on failure.
   * Guards against stale async completions across session/space switches and overlapping calls.
   * @param {string} method
   * @param {any[]} args
   * @param {(res: any) => void} [onSuccess]
   * @param {(message: string) => void} [onFailure]
   * @param {{ requireSameSession?: boolean, requireSameSpace?: boolean, isCurrentEpoch?: () => boolean }} [callOpts]
   */
  const runBridgeCall = async (method, args = [], onSuccess, onFailure, callOpts = {}) => {
    if (disposed || !bridge || typeof bridge[method] !== 'function') {
      return { ok: false, error: `${method} unavailable` };
    }
    const startCtx = authContextOf(state);
    const requireSameSession = Boolean(callOpts.requireSameSession);
    const requireSameSpace = Boolean(callOpts.requireSameSpace);
    const isStaleCall = () => {
      if (typeof callOpts.isCurrentEpoch === 'function' && !callOpts.isCurrentEpoch()) return true;
      if (requireSameSession && !sameAuthContext(startCtx, authContextOf(state), { checkSpace: requireSameSpace })) {
        return true;
      }
      return false;
    };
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
    let stale = false;
    try {
      const result = await bridge[method](...args);
      if (disposed) return { ok: false, error: 'store disposed' };
      if (isStaleCall()) {
        stale = true;
        return { ok: false, stale: true, error: '' };
      }
      if (isFailedBridgeResult(result)) {
        nextError = extractResultErrorMessage(method, result);
        outcome = { ok: false, error: nextError, raw: result };
      } else {
        if (onSuccess) onSuccess(result);
        await refreshDetails();
        if (disposed) return { ok: false, error: 'store disposed' };
        if (isStaleCall()) {
          stale = true;
          return { ok: false, stale: true, error: '' };
        }
        outcome = result == null ? { ok: true } : { ok: true, result };
      }
    } catch (err) {
      if (disposed) return { ok: false, error: 'store disposed' };
      if (isStaleCall()) {
        stale = true;
        return { ok: false, stale: true, error: '' };
      }
      nextError = formatCloudErrorMessage(err);
      outcome = { ok: false, error: nextError };
    } finally {
      pendingBridgeCalls = Math.max(0, pendingBridgeCalls - 1);
      if (!disposed && stale) {
        setState((prev) => ({ ...prev, busy: computeBusy() }));
      }
    }
    if (disposed) return { ok: false, error: 'store disposed' };
    if (stale) return { ok: false, stale: true, error: '' };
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
   * @param {'signInOAuth' | 'signInExternalOAuth' | 'switchLinkedServer'} method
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

  const listLinkedServers = async () => {
    if (disposed || !bridge || typeof bridge.listLinkedServers !== 'function') {
      return { ok: false, error: 'listLinkedServers unavailable' };
    }
    const reqId = ++linkedServersGen;
    const startCtx = authContextOf(state);
    try {
      const res = await bridge.listLinkedServers();
      if (disposed) return { ok: false, error: 'store disposed' };
      if (reqId !== linkedServersGen || !sameAuthContext(startCtx, authContextOf(state), { checkSpace: false })) {
        return { ok: false, stale: true, error: '' };
      }
      const parsed = normalizeLinkedServersPayload(res);
      if (!parsed) {
        return { ok: false, error: extractResultErrorMessage('listLinkedServers', res) };
      }
      setState((prev) => ({
        ...prev,
        linkedServers: parsed.servers,
        linkedServersEnabled: parsed.enabled,
        linkedServersCached: parsed.cached,
        linkedServersIssuer: parsed.oidcIssuer,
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
    const snippet = typeof res?.oidcEnvSnippet === 'string' ? res.oidcEnvSnippet : '';
    const secret = typeof res?.oidcClientSecret === 'string' ? res.oidcClientSecret : '';
    const issuer = typeof res?.oidcIssuer === 'string' ? res.oidcIssuer : '';
    setState((prev) => ({
      ...prev,
      linkedServers: [...(prev.linkedServers || []).filter((s) => s.id !== server.id), server],
      ...(issuer ? { linkedServersIssuer: issuer } : {}),
      lastLinkedServerSecret: secret || snippet
        ? { server, oidcClientSecret: secret, oidcIssuer: issuer, oidcEnvSnippet: snippet }
        : prev.lastLinkedServerSecret,
    }));
  };

  const getBillingSummary = async (opts) => {
    if (disposed || !bridge || typeof bridge.getBillingSummary !== 'function') {
      return { ok: false, error: 'getBillingSummary unavailable' };
    }
    const reqId = ++billingGen;
    const startCtx = authContextOf(state);
    const effectiveOpts = opts?.spaceId
      ? opts
      : (startCtx.activeSpaceId ? { ...(opts || {}), spaceId: startCtx.activeSpaceId } : opts);
    const requestedSpaceId = typeof effectiveOpts?.spaceId === 'string' ? effectiveOpts.spaceId.trim() : '';
    const isStaleBilling = () => {
      if (reqId !== billingGen) return true;
      const curCtx = authContextOf(state);
      if (!sameAuthContext(startCtx, curCtx, { checkSpace: false })) return true;
      if (requestedSpaceId && curCtx.activeSpaceId && requestedSpaceId !== curCtx.activeSpaceId) return true;
      return false;
    };
    try {
      const res = await bridge.getBillingSummary(effectiveOpts);
      if (disposed) return { ok: false, error: 'store disposed' };
      if (isStaleBilling()) return { ok: false, stale: true, error: '' };
      const summary = normalizeBillingSummary(res);
      if (!summary) {
        const message = typeof res?.error === 'string' ? res.error : (res?.error?.message || 'getBillingSummary failed');
        return { ok: false, error: message };
      }
      setState((prev) => ({ ...prev, billingSummary: summary }));
      return { ok: true, summary };
    } catch (err) {
      if (isStaleBilling()) return { ok: false, stale: true, error: '' };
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
    bumpScopedEpochs();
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

  /**
   * @param {'local' | 'cloud-sandbox' | 'cloud-local-target'} target
   * @param {{ targetDeviceId?: string }} [opts]
   */
  const setExecutionTarget = (target, opts) => {
    const normalized = normalizeExecutionTarget(target);
    setState((prev) => {
      const hasDevice = opts && Object.prototype.hasOwnProperty.call(opts, 'targetDeviceId');
      const nextDeviceId = hasDevice
        ? String(opts.targetDeviceId || '').trim()
        : (normalized === 'cloud-local-target' ? (prev.targetDeviceId || '') : '');
      if (normalized === 'cloud-local-target' && nextDeviceId && !isRoutableRemoteDevice(prev, nextDeviceId)) {
        return {
          ...prev,
          executionTarget: 'local',
          targetDeviceId: '',
        };
      }
      return {
        ...prev,
        executionTarget: normalized,
        targetDeviceId: normalized === 'cloud-local-target' ? nextDeviceId : '',
      };
    });
  };

  /** @param {string} sessionId @param {'cloud-local-target' | 'cloud-sandbox' | 'local'} mode @param {{ spaceId?: string, deviceId?: string }} [meta] */
  const recordSessionTarget = (sessionId, mode, meta = {}) => {
    if (!sessionId) return;
    setState((prev) => ({
      ...prev,
      sessionTargets: { ...prev.sessionTargets, [sessionId]: mode },
      sessionTargetMeta: {
        ...(prev.sessionTargetMeta || {}),
        [sessionId]: {
          mode,
          spaceId: String(meta?.spaceId || '').trim(),
          deviceId: String(meta?.deviceId || '').trim(),
        },
      },
    }));
  };

  /**
   * Scope an explicit create-call target override across `fn()` without mutating global `executionTarget`.
   * @template T
   * @param {Record<string, any>} target
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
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

  /** @param {{ endpoint?: string, args?: Record<string, any> }} [ctx] */
  const matchCreateTargetOverride = (ctx) => {
    for (let i = createTargetOverrides.length - 1; i >= 0; i -= 1) {
      const candidate = createTargetOverrides[i]?.target;
      if (!candidate) continue;
      if (candidate.endpoint && candidate.endpoint !== ctx?.endpoint) continue;
      if (candidate.path !== undefined && candidate.path !== ctx?.args?.path) continue;
      return candidate;
    }
    return null;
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
    runWithCreateTarget,
    matchCreateTargetOverride,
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
    listLinkedServers,
    createLinkedServer: (payload) => {
      const reqId = ++linkedServersActionGen;
      return runBridgeCall('createLinkedServer', [payload], applyLinkedSecretReceipt, undefined, {
        requireSameSession: true,
        requireSameSpace: false,
        isCurrentEpoch: () => reqId === linkedServersActionGen,
      });
    },
    updateLinkedServer: (payload) => {
      const reqId = ++linkedServersActionGen;
      return runBridgeCall('updateLinkedServer', [payload], (res) => {
        const server = normalizeLinkedServerEntry(res?.server);
        if (!server) return;
        linkedServersGen += 1;
        setState((prev) => ({
          ...prev,
          linkedServers: (prev.linkedServers || []).map((s) => (s.id === server.id ? server : s)),
        }));
      }, undefined, {
        requireSameSession: true,
        requireSameSpace: false,
        isCurrentEpoch: () => reqId === linkedServersActionGen,
      });
    },
    rotateLinkedServerSecret: (payload) => {
      const reqId = ++linkedServersActionGen;
      return runBridgeCall('rotateLinkedServerSecret', [payload], applyLinkedSecretReceipt, undefined, {
        requireSameSession: true,
        requireSameSpace: false,
        isCurrentEpoch: () => reqId === linkedServersActionGen,
      });
    },
    deleteLinkedServer: (payload) => {
      const reqId = ++linkedServersActionGen;
      return runBridgeCall('deleteLinkedServer', [payload], () => {
        const deletedId = String(payload?.id || '');
        linkedServersGen += 1;
        setState((prev) => ({
          ...prev,
          linkedServers: (prev.linkedServers || []).filter((s) => s.id !== deletedId),
          lastLinkedServerSecret: prev.lastLinkedServerSecret?.server?.id === deletedId ? null : prev.lastLinkedServerSecret,
        }));
      }, undefined, {
        requireSameSession: true,
        requireSameSpace: false,
        isCurrentEpoch: () => reqId === linkedServersActionGen,
      });
    },
    switchLinkedServer: (payload) => {
      setState((prev) => (prev.lastLinkedServerSecret ? { ...prev, lastLinkedServerSecret: null } : prev));
      return runOAuthSignIn('switchLinkedServer', [payload]);
    },
    dismissLinkedServerSecret: () => setState((prev) => ({ ...prev, lastLinkedServerSecret: null })),
    redeemSubscriptionCode: (payload) => {
      const reqId = ++redeemGen;
      const normalized = typeof payload === 'string'
        ? { code: payload.trim().toUpperCase() }
        : {
          code: String(payload?.code || '').trim().toUpperCase(),
          ...(typeof payload?.spaceId === 'string' && payload.spaceId.trim() ? { spaceId: payload.spaceId.trim() } : {}),
        };
      return runBridgeCall('redeemSubscriptionCode', [normalized], (res) => {
        const sub = normalizeSubscriptionSummary(res?.subscription);
        if (!sub) return;
        billingGen += 1;
        setState((prev) => {
          const activeSpaceId = typeof prev.activeSpaceId === 'string' ? prev.activeSpaceId.trim() : '';
          const currentUserId = String(prev?.user?.id || prev?.user?.userId || '').trim();
          const activeSpace = (prev.spaces || []).find((sp) => (sp?.spaceId || sp?.id) === activeSpaceId) || null;
          const ownerUserId = typeof activeSpace?.ownerUserId === 'string' ? activeSpace.ownerUserId.trim() : '';
          const appliesToActiveSpace = !activeSpaceId
            || (normalized.spaceId && normalized.spaceId === activeSpaceId)
            || Boolean(ownerUserId && currentUserId && ownerUserId === currentUserId);
          if (!appliesToActiveSpace) return prev;
          return {
            ...prev,
            billingSummary: prev.billingSummary
              ? { ...prev.billingSummary, subscription: sub }
              : {
                loaded: true,
                balanceCents: 0,
                currency: 'USD',
                quotaLimitCents: null,
                usedThisPeriodCents: 0,
                status: 'active',
                subscription: sub,
                ledger: [],
              },
          };
        });
      }, undefined, {
        requireSameSession: true,
        requireSameSpace: Boolean(normalized.spaceId),
        isCurrentEpoch: () => reqId === redeemGen,
      });
    },
    setSpaceSandboxConfig: (payload) => {
      const reqId = ++sandboxConfigGen;
      return runBridgeCall('setSpaceSandboxConfig', [payload], (res) => {
        const nextSpace = res?.space && typeof res.space === 'object' ? normalizeSpaceEntry(res.space) : null;
        const targetId = res?.spaceId || nextSpace?.id || nextSpace?.spaceId || payload?.spaceId;
        const nextSize = res?.sandboxMachineSize || nextSpace?.sandboxMachineSize || payload?.machineSize;
        if (targetId && (nextSize === 's_1c2g' || nextSize === 'm_2c4g')) {
          setState((prev) => ({
            ...prev,
            spaces: (prev.spaces || []).map((sp) => {
              const id = sp?.spaceId || sp?.id;
              return id === targetId ? normalizeSpaceEntry({ ...sp, ...(nextSpace || {}), sandboxMachineSize: nextSize }) : sp;
            }),
          }));
        }
      }, undefined, {
        requireSameSession: true,
        requireSameSpace: true,
        isCurrentEpoch: () => reqId === sandboxConfigGen,
      });
    },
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
