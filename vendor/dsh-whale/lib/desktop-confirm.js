/**
 * Confirmation client for model tools whose side effects require explicit owner
 * authorization. Delegates to the active `ConfirmationProvider`:
 * - Default desktop provider rides the loopback `/desktop/confirm` control channel
 *   with zero change to desktop security semantics.
 * - Headless cloud deployments inject a `ConfirmationProvider` (e.g. via
 *   `setConfirmationProvider` or `withConfirmationProvider`) to route interactive
 *   prompts to `Needs You` and enforce verified `standing-grant` allowlists on
 *   unattended pulse turns.
 *
 * Non-owner IM turns and aborted signals ALWAYS fail closed before any provider
 * runs.
 */
import {
  ABORTED_TEXT,
  CONFIRM_TIMEOUT_MS,
  CONFIRM_TOOL_TIMEOUT_MS,
  DECLINED_TEXT,
  NEEDS_YOU_PENDING_TEXT,
  NON_OWNER_IM_REFUSAL_TEXT,
  UNATTENDED_REFUSAL_TEXT,
  controlConfig,
  createCloudConfirmationProvider,
  createDesktopConfirmationProvider,
  getConfirmationProvider,
  normalizeConfirmationRequest,
  raceWithAbort,
  setConfirmationProvider,
  withConfirmationProvider,
} from './confirmation-provider.js';
import {
  classifyCallOrigin,
  isNonOwnerImTurn,
  isUnattendedPulseTurn,
} from './call-origin.js';

export {
  ABORTED_TEXT,
  CONFIRM_TIMEOUT_MS,
  CONFIRM_TOOL_TIMEOUT_MS,
  DECLINED_TEXT,
  NEEDS_YOU_PENDING_TEXT,
  NON_OWNER_IM_REFUSAL_TEXT,
  UNATTENDED_REFUSAL_TEXT,
  controlConfig,
  createCloudConfirmationProvider,
  createDesktopConfirmationProvider,
  getConfirmationProvider,
  setConfirmationProvider,
  withConfirmationProvider,
};

/**
 * Ask the active confirmation provider to authorize a model-initiated action.
 * `{ ok: true }` means explicitly allowed; non-owner IM, aborted, declined,
 * unapproved Needs You, or missing channel all fail closed.
 * @param {any} request
 * @param {AbortSignal | null | undefined} [signal]
 * @param {any} [exec]
 */
export async function confirmModelAction(request, signal, exec) {
  const effectiveSignal = signal ?? exec?.signal;
  if (effectiveSignal?.aborted) return { ok: false, aborted: true };
  if (isNonOwnerImTurn(exec)) {
    return { ok: false, nonOwnerIm: true, error: NON_OWNER_IM_REFUSAL_TEXT };
  }
  const origin = classifyCallOrigin(exec);
  const unattended = origin.kind === 'pulse' || isUnattendedPulseTurn(exec);
  const provider = getConfirmationProvider();
  const normalized = normalizeConfirmationRequest(request);
  const decision = await raceWithAbort(
    provider.confirm(normalized, {
      signal: effectiveSignal,
      exec,
      origin,
      unattended,
    }),
    effectiveSignal,
  );
  if (effectiveSignal?.aborted) return { ok: false, aborted: true };
  if (!decision || typeof decision !== 'object') return { ok: false };
  return decision;
}

/**
 * @param {any} confirmation
 * @param {AbortSignal | null | undefined} [signal]
 */
export function refusalTextFor(confirmation, signal) {
  if (confirmation?.nonOwnerIm) return NON_OWNER_IM_REFUSAL_TEXT;
  if (confirmation?.aborted || signal?.aborted) return ABORTED_TEXT;
  if (confirmation?.needsYou && !confirmation?.declined) return NEEDS_YOU_PENDING_TEXT;
  if (confirmation?.unattended) return UNATTENDED_REFUSAL_TEXT;
  return DECLINED_TEXT;
}

/**
 * Show a generated secret in a desktop dialog instead of returning it to the
 * model. `{ ok: true }` means it was displayed; otherwise the caller must not
 * put the secret into tool output.
 * @param {any} request
 * @param {AbortSignal | null | undefined} [signal]
 */
export async function showDesktopSecret(request, signal) {
  if (signal?.aborted) return { ok: false, aborted: true };
  const provider = getConfirmationProvider();
  if (typeof provider?.showSecret === 'function') {
    return provider.showSecret(request, { signal });
  }
  return createDesktopConfirmationProvider().showSecret(request, { signal });
}
