/**
 * Headless-capable confirmation channel abstraction (`ConfirmationProvider`)
 * for dsh-whale model tools.
 *
 * - Default desktop provider preserves loopback `/desktop/confirm` and
 *   `/desktop/show-secret` semantics 100%, failing closed when unattended or
 *   when the desktop control channel is absent.
 * - Cloud confirmation provider (`createCloudConfirmationProvider`) hands
 *   interactive confirmations off to `Needs You` (`enqueueNeedsYou`) and allows
 *   unattended pulse turns ONLY on verified `standing-grant` allowlist hits
 *   with an audit trail (never bypassing non-owner IM or abort guards).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { internalSecret } from '../../dsh-shared/lib/internal-secret.mjs';
import {
  ABORTED_TEXT,
  NON_OWNER_IM_REFUSAL_TEXT,
  UNATTENDED_REFUSAL_TEXT,
  isNonOwnerImTurn,
  isUnattendedPulseTurn,
} from './call-origin.js';

export const CONFIRM_TIMEOUT_MS = 240_000;
export const CONFIRM_TOOL_TIMEOUT_MS = 250_000;

export const DECLINED_TEXT = '用户拒绝了这次操作，不要重试，除非用户再次明确要求。';
export const NEEDS_YOU_PENDING_TEXT = '当前操作已转入 Needs You 等待审批，在用户明确批准前未执行。';
export { ABORTED_TEXT, NON_OWNER_IM_REFUSAL_TEXT, UNATTENDED_REFUSAL_TEXT };

const PROVIDER_STATE_SYMBOL = Symbol.for('whaleisle.dsh-whale.confirmationProviderState');
const RESET_TO_DEFAULT = Symbol('whaleisle.dsh-whale.confirmationProviderDefault');
const MAX_AUDIT_ENTRIES = 500;
const ACTIVE_GRANT_STATUSES = new Set(['active', 'approved', 'verified']);

/** @returns {{ url: string, token: string } | null} */
export function controlConfig() {
  const url = String(process.env.DSH_DESKTOP_INSTALL_URL ?? '').trim();
  const token = internalSecret('DSH_DESKTOP_INSTALL_TOKEN').trim();
  return url && token ? { url, token } : null;
}

/** @param {AbortSignal | null | undefined} signal */
function buildControlSignal(signal) {
  const timeout = AbortSignal.timeout(CONFIRM_TIMEOUT_MS);
  if (!signal) return timeout;
  return typeof AbortSignal.any === 'function' ? AbortSignal.any([timeout, signal]) : signal;
}

/**
 * @param {{ url: string, token: string }} control
 * @param {string} pathname
 * @param {any} body
 * @param {AbortSignal | null | undefined} signal
 * @param {typeof fetch} [fetchImpl]
 */
async function postControl(control, pathname, body, signal, fetchImpl = fetch) {
  if (signal?.aborted) return { ok: false, aborted: true };
  let response;
  try {
    response = await fetchImpl(`${control.url}${pathname}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${control.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      // The dialog waits on a human, so this matches the install timeout,
      // while aborting immediately when the caller's tool execution cancels.
      signal: buildControlSignal(signal),
    });
  } catch {
    return signal?.aborted ? { ok: false, aborted: true } : { ok: false };
  }
  if (signal?.aborted) return { ok: false, aborted: true };
  try {
    const json = await response.json();
    if (signal?.aborted) return { ok: false, aborted: true };
    return json;
  } catch {
    return { ok: false };
  }
}

/** @param {any} request */
export function normalizeConfirmationRequest(request) {
  return {
    tool: String(request?.tool ?? ''),
    action: String(request?.action ?? ''),
    effect: String(request?.effect ?? ''),
    // Optional scope narrows a run-scoped "always" or standing grant to the
    // exact same target set (e.g. the sorted sensitive keys a config patch writes).
    scope: String(request?.scope ?? ''),
    summary: String(request?.summary ?? ''),
    details: String(request?.details ?? ''),
  };
}

/** @param {any} request */
function normalizeSecretRequest(request) {
  return {
    title: String(request?.title ?? ''),
    label: String(request?.label ?? ''),
    secret: String(request?.secret ?? ''),
    hint: String(request?.hint ?? ''),
  };
}

/**
 * Create the default Electron main-process confirmation provider using
 * `/desktop/confirm` and `/desktop/show-secret`.
 * @param {{ getControlConfig?: () => ({ url: string, token: string } | null), fetchImpl?: typeof fetch }} [options]
 */
export function createDesktopConfirmationProvider({
  getControlConfig = controlConfig,
  fetchImpl = fetch,
} = {}) {
  return Object.freeze({
    kind: 'desktop',
    /**
     * @param {any} request
     * @param {{ signal?: AbortSignal | null, exec?: any, unattended?: boolean }} [context]
     */
    async confirm(request, context = {}) {
      const signal = context.signal;
      if (signal?.aborted) return { ok: false, aborted: true };
      if (isNonOwnerImTurn(context.exec)) {
        return { ok: false, nonOwnerIm: true, error: NON_OWNER_IM_REFUSAL_TEXT };
      }
      if (context.unattended === true || isUnattendedPulseTurn(context.exec)) {
        return { ok: false, unattended: true, error: UNATTENDED_REFUSAL_TEXT };
      }
      const control = getControlConfig();
      if (!control) return { ok: false };
      return postControl(
        control,
        '/desktop/confirm',
        normalizeConfirmationRequest(request),
        signal,
        fetchImpl,
      );
    },
    /**
     * @param {any} request
     * @param {{ signal?: AbortSignal | null }} [context]
     */
    async showSecret(request, context = {}) {
      const signal = context.signal;
      if (signal?.aborted) return { ok: false, aborted: true };
      const control = getControlConfig();
      if (!control) return { ok: false };
      return postControl(
        control,
        '/desktop/show-secret',
        normalizeSecretRequest(request),
        signal,
        fetchImpl,
      );
    },
  });
}

const DEFAULT_DESKTOP_PROVIDER = createDesktopConfirmationProvider();

/** @returns {{ als: AsyncLocalStorage<any>, registered: any }} */
function getProviderState() {
  const store = /** @type {Record<symbol, any>} */ (globalThis);
  if (!store[PROVIDER_STATE_SYMBOL]) {
    store[PROVIDER_STATE_SYMBOL] = {
      als: new AsyncLocalStorage(),
      registered: null,
    };
  }
  return store[PROVIDER_STATE_SYMBOL];
}

/** @param {any} provider */
function assertValidProvider(provider) {
  if (!provider || typeof provider !== 'object' || typeof provider.confirm !== 'function') {
    throw new TypeError('ConfirmationProvider must be an object implementing confirm(request, context)');
  }
  return provider;
}

/**
 * Register or clear the process-level confirmation provider.
 * Returns a restore function for deterministic teardown.
 * @param {any} provider
 * @returns {() => void}
 */
export function setConfirmationProvider(provider) {
  const state = getProviderState();
  const previous = state.registered;
  const next = provider == null ? null : assertValidProvider(provider);
  state.registered = next;
  return () => {
    if (state.registered === next) {
      state.registered = previous;
    }
  };
}

/**
 * Run `fn` with a scoped confirmation provider via `AsyncLocalStorage`.
 * Passing `null`/`undefined` scopes back to the default desktop provider.
 * @template T
 * @param {any} provider
 * @param {() => T} fn
 * @returns {T}
 */
export function withConfirmationProvider(provider, fn) {
  const state = getProviderState();
  const scoped = provider == null ? RESET_TO_DEFAULT : assertValidProvider(provider);
  return state.als.run(scoped, fn);
}

/**
 * Resolve the currently active confirmation provider:
 * AsyncLocalStorage scope -> explicit `setConfirmationProvider` -> desktop default.
 */
export function getConfirmationProvider() {
  const state = getProviderState();
  const scoped = state.als.getStore();
  if (scoped === RESET_TO_DEFAULT) return DEFAULT_DESKTOP_PROVIDER;
  if (scoped) return scoped;
  return state.registered ?? DEFAULT_DESKTOP_PROVIDER;
}

/** @param {any} candidate @param {string} actual */
function matchesExactField(candidate, actual) {
  if (candidate === undefined || candidate === null) return true;
  if (Array.isArray(candidate)) {
    return candidate.some((entry) => typeof entry === 'string' && entry !== '*' && entry === actual);
  }
  return typeof candidate === 'string' && candidate !== '*' && candidate === actual;
}

/** @param {any} grant @param {number} nowMs */
function isGrantActiveAt(grant, nowMs) {
  if (grant.revoked === true || Boolean(grant.revokedAt)) return false;
  if (grant.status !== undefined && !ACTIVE_GRANT_STATUSES.has(String(grant.status))) return false;
  if (grant.expiresAt === undefined || grant.expiresAt === null) return true;
  const expMs = typeof grant.expiresAt === 'number'
    ? grant.expiresAt
    : Date.parse(String(grant.expiresAt));
  return Number.isFinite(expMs) && expMs > nowMs;
}

/** @param {any} decision @param {any} grant */
function extractGrantIdentity(decision, grant) {
  const grantId = String(grant.grantId ?? grant.id ?? decision.grantId ?? decision.id ?? '').trim();
  const explicitFalse = decision.verified === false || grant.verified === false;
  const explicitTrue = decision.verified === true || grant.verified === true;
  if (explicitFalse || (!grantId && !explicitTrue)) return null;
  return grantId || 'standing-grant';
}

/** @param {any} grant @param {ReturnType<typeof normalizeConfirmationRequest>} request */
function matchesGrantScope(grant, request) {
  if (!matchesExactField(grant.tools ?? grant.tool, request.tool)) return false;
  if (!matchesExactField(grant.actions ?? grant.action, request.action)) return false;
  if (!matchesExactField(grant.effects ?? grant.effect, request.effect)) return false;
  const scope = grant.scopes ?? grant.scope;
  if (scope !== undefined && scope !== null && (request.scope || scope !== '')) {
    if (!matchesExactField(scope, request.scope)) return false;
  }
  return true;
}

/**
 * Strictly verify a `checkStandingGrant` result against time, revocation,
 * verification flag, and tool/action/effect/scope constraints.
 * @param {any} decision
 * @param {ReturnType<typeof normalizeConfirmationRequest>} request
 * @param {number} [nowMs]
 * @returns {{ allowed: true, grantId: string } | { allowed: false, reason: string }}
 */
export function verifyStandingGrantDecision(decision, request, nowMs = Date.now()) {
  if (!decision || typeof decision !== 'object') return { allowed: false, reason: 'invalid-grant' };
  const grant = decision.grant && typeof decision.grant === 'object' ? decision.grant : decision;
  const allowedFlag = decision.ok === true || decision.allowed === true || decision.matched === true || grant.allowed === true;
  if (!allowedFlag) return { allowed: false, reason: 'not-matched' };
  const grantId = extractGrantIdentity(decision, grant);
  if (!grantId) return { allowed: false, reason: 'unverified' };
  if (decision.revoked === true || !isGrantActiveAt(grant, nowMs)) return { allowed: false, reason: 'inactive-or-expired' };
  if (!matchesGrantScope(grant, request)) return { allowed: false, reason: 'scope-mismatch' };
  return { allowed: true, grantId };
}

/** @param {any} value */
function extractNeedsYouId(value) {
  if (!value || typeof value !== 'object') return '';
  return String(value.needsYouId ?? value.itemUid ?? value.id ?? '').trim();
}

/**
 * Race an async provider operation with `AbortSignal` so mid-flight aborts
 * resolve immediately without leaking abort listeners.
 * @template T
 * @param {Promise<T> | T} operation
 * @param {AbortSignal | null | undefined} signal
 * @returns {Promise<T | { ok: false, aborted: true }>}
 */
export async function raceWithAbort(operation, signal) {
  if (signal?.aborted) return { ok: false, aborted: true };
  if (!signal) return operation;
  /** @type {() => void} */
  let onAbort = () => {};
  const abortPromise = new Promise((resolve) => {
    onAbort = () => resolve({ ok: false, aborted: true });
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([Promise.resolve(operation), abortPromise]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** @param {any} value @param {string} [needsYouId] */
function interpretInteractiveNeedsYouResult(value, needsYouId) {
  if (!value || typeof value !== 'object') return { ok: false };
  if (value.aborted === true) return { ok: false, aborted: true };
  if (value.status === 'needs_you' || value.queued === true || value.pending === true) {
    return {
      ok: false,
      needsYou: true,
      pending: true,
      status: 'needs_you',
      ...(needsYouId ? { needsYouId } : {}),
      error: NEEDS_YOU_PENDING_TEXT,
    };
  }
  const declined = value.declined === true
    || value.rejected === true
    || value.decision === 'declined'
    || value.decision === 'rejected'
    || value.status === 'declined'
    || value.status === 'rejected';
  if (declined) return { ok: false, declined: true, status: 'declined' };
  const approved = value.ok === true
    || value.approved === true
    || value.decision === 'approved'
    || value.status === 'approved';
  if (approved) return { ...value, ok: true, via: value.via ?? 'needs-you' };
  return { ok: false };
}

/**
 * @param {any[]} auditLog
 * @param {any} auditEntry
 * @param {((entry: any) => any) | undefined} onAudit
 */
async function recordStandingGrantAudit(auditLog, auditEntry, onAudit) {
  auditLog.push(auditEntry);
  if (auditLog.length > MAX_AUDIT_ENTRIES) {
    auditLog.splice(0, auditLog.length - MAX_AUDIT_ENTRIES);
  }
  if (typeof onAudit === 'function') {
    await onAudit(auditEntry);
  }
}

/** @param {ReturnType<typeof normalizeConfirmationRequest>} request @param {any} context @param {string} grantId @param {number} nowMs */
function buildStandingGrantAuditEntry(request, context, grantId, nowMs) {
  return Object.freeze({
    type: 'standing_grant_used',
    decision: 'allowed',
    via: 'standing-grant',
    grantId,
    tool: request.tool,
    action: request.action,
    effect: request.effect,
    scope: request.scope,
    turnKind: 'unattended-pulse',
    sessionId: context?.exec?.agent?.id ?? context?.exec?.agent?.session?.id ?? null,
    rpcId: context?.origin?.message?.data?.source?.rpcId ?? null,
    timestamp: new Date(nowMs).toISOString(),
  });
}

/**
 * Create the headless cloud confirmation provider:
 * - Interactive turns route to `enqueueNeedsYou` (Web/Desktop/Mobile/IM approval).
 * - Unattended pulse turns pass ONLY on verified `standing-grant` hits (audited);
 *   misses queue `needs_you` or fail closed cleanly.
 * @param {{
 *   enqueueNeedsYou?: (request: any, context: any) => Promise<any> | any,
 *   checkStandingGrant?: (request: any, context: any) => Promise<any> | any,
 *   onAudit?: (entry: any) => Promise<void> | void,
 *   unattendedPolicy?: 'needs_you' | 'deny',
 *   now?: () => number,
 * }} [options]
 */
export function createCloudConfirmationProvider({
  enqueueNeedsYou,
  checkStandingGrant,
  onAudit,
  unattendedPolicy = 'needs_you',
  now = () => Date.now(),
} = {}) {
  /** @type {any[]} */
  const auditLog = [];

  /** @param {ReturnType<typeof normalizeConfirmationRequest>} normalized @param {any} context */
  async function handleUnattended(normalized, context) {
    const signal = context.signal;
    if (typeof checkStandingGrant === 'function') {
      let rawGrant = null;
      try {
        rawGrant = await checkStandingGrant(normalized, context);
      } catch {
        rawGrant = null;
      }
      if (signal?.aborted) return { ok: false, aborted: true };
      const verified = verifyStandingGrantDecision(rawGrant, normalized, now());
      if (verified.allowed) {
        const audit = buildStandingGrantAuditEntry(normalized, context, verified.grantId, now());
        await recordStandingGrantAudit(auditLog, audit, onAudit);
        return { ok: true, via: 'standing-grant', grantId: verified.grantId, audit };
      }
    }
    if (unattendedPolicy === 'deny' || typeof enqueueNeedsYou !== 'function') {
      return { ok: false, unattended: true, error: UNATTENDED_REFUSAL_TEXT };
    }
    try {
      const queued = await enqueueNeedsYou(normalized, {
        ...context,
        unattended: true,
        reason: 'standing_grant_miss',
      });
      if (signal?.aborted) return { ok: false, aborted: true };
      if (!queued || typeof queued !== 'object' || queued.rejected === true || queued.queued === false) {
        return { ok: false, unattended: true, error: UNATTENDED_REFUSAL_TEXT };
      }
      const needsYouId = extractNeedsYouId(queued);
      return {
        ok: false,
        unattended: true,
        needsYou: true,
        status: 'needs_you',
        ...(needsYouId ? { needsYouId } : {}),
        error: NEEDS_YOU_PENDING_TEXT,
      };
    } catch {
      return signal?.aborted
        ? { ok: false, aborted: true }
        : { ok: false, unattended: true, error: UNATTENDED_REFUSAL_TEXT };
    }
  }

  /** @param {ReturnType<typeof normalizeConfirmationRequest>} normalized @param {any} context */
  async function handleInteractive(normalized, context) {
    const signal = context.signal;
    if (typeof enqueueNeedsYou !== 'function') {
      return { ok: false, reason: 'needs-you-unavailable' };
    }
    let response;
    try {
      response = await enqueueNeedsYou(normalized, {
        ...context,
        unattended: false,
        reason: 'interactive_confirm',
      });
    } catch {
      return signal?.aborted ? { ok: false, aborted: true } : { ok: false, reason: 'enqueue-failed' };
    }
    if (signal?.aborted) return { ok: false, aborted: true };
    return interpretInteractiveNeedsYouResult(response, extractNeedsYouId(response));
  }

  return Object.freeze({
    kind: 'cloud',
    getAuditLog: () => structuredClone(auditLog),
    /**
     * @param {any} request
     * @param {{ signal?: AbortSignal | null, exec?: any, origin?: any, unattended?: boolean }} [context]
     */
    async confirm(request, context = {}) {
      const signal = context.signal;
      if (signal?.aborted) return { ok: false, aborted: true };
      if (isNonOwnerImTurn(context.exec)) {
        return { ok: false, nonOwnerIm: true, error: NON_OWNER_IM_REFUSAL_TEXT };
      }
      const normalized = normalizeConfirmationRequest(request);
      const unattended = context.unattended === true || isUnattendedPulseTurn(context.exec);
      return unattended
        ? handleUnattended(normalized, context)
        : handleInteractive(normalized, context);
    },
  });
}
