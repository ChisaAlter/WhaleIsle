'use strict';

/**
 * Local device trust store (`device-trust.json` + DPAPI-encrypted `device-trust.json.seal`).
 *
 * Security invariants:
 * - Strict 3-step write order: `.next` -> `.seal` -> atomic rename to `device-trust.json`.
 * - Zero plaintext fallback: if OS Keychain (`safeStorage`) is unavailable, or `.seal`
 *   is missing / undecryptable / digest-mismatched / mode-conflicting, fails closed
 *   locked to `enforce`, discards all grants & trusted workspaces, and forbids
 *   downgrading or issuing `standing-grant`.
 * - Mode downgrades (`enforce` -> `observe`/`off`) and `standing-grant` issuance
 *   require explicit approval from an injected native confirmation callback.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFileSync, renameWithRetrySync, safeRemoveSync } = require('../../shared/fs-safe');
const { constantTimeEqual } = require('../../shared/secret');
const { loadWorkspaceAuthority } = require('../workspace-authority');
const {
  DEFAULT_ENVELOPE_SCHEME,
  assertRegularWriteTarget,
  canUseSafeStorage,
  createCloudError,
  decryptEnvelope,
  encryptPayload,
  isPlainObject,
  readFileNoFollowSync,
  resolveSafeStorage,
  sha256Base64Url,
} = require('./crypto-envelope');
const {
  classifyInboundAction,
  isTierSpoofed,
  buildValidatedStandingGrant,
  parseActiveStandingGrant,
  findMatchingStandingGrant,
  isSensitiveUserCredentialPath,
} = require('./trust-policy');

const TRUST_FILENAME = 'device-trust.json';
const TRUST_SEAL_FILENAME = 'device-trust.json.seal';
const TRUST_NEXT_FILENAME = 'device-trust.json.next';
const TRUST_SEAL_SCHEME = DEFAULT_ENVELOPE_SCHEME;

const TRUST_MODES = new Set(['enforce', 'observe', 'off']);
const MODE_STRICTNESS = Object.freeze({
  enforce: 3,
  observe: 2,
  off: 1,
});

/**
 * @typedef {import('./crypto-envelope').SafeStorageLike} SafeStorageLike
 * @typedef {import('./trust-policy').StandingGrantRecord} StandingGrantRecord
 * @typedef {import('./trust-policy').PermissionTier} PermissionTier
 */

/**
 * @typedef {'enforce' | 'observe' | 'off'} TrustMode
 */

/**
 * @typedef {object} TrustDocument
 * @property {number} version
 * @property {TrustMode} mode
 * @property {string[]} trustedWorkspaces
 * @property {StandingGrantRecord[]} standingGrants
 * @property {number} updatedAtMs
 */

/**
 * @typedef {object} LoadedTrustState
 * @property {TrustMode} mode
 * @property {TrustMode} effectiveMode
 * @property {string[]} trustedWorkspaces
 * @property {StandingGrantRecord[]} standingGrants
 * @property {boolean} initialized
 * @property {boolean} sealIntact
 * @property {boolean} tamperDetected
 * @property {boolean} keychainUnavailable
 * @property {boolean} lockedToEnforce
 * @property {boolean} canDowngrade
 * @property {boolean} canIssueStandingGrant
 * @property {string} reason
 */

/**
 * @param {string} reason
 * @param {boolean} keychainUnavailable
 * @param {boolean} tamperDetected
 * @returns {LoadedTrustState}
 */
function failClosedEnforceState(reason, keychainUnavailable, tamperDetected) {
  return {
    mode: 'enforce',
    effectiveMode: 'enforce',
    trustedWorkspaces: [],
    standingGrants: [],
    initialized: false,
    sealIntact: false,
    tamperDetected,
    keychainUnavailable,
    lockedToEnforce: true,
    canDowngrade: false,
    canIssueStandingGrant: false,
    reason,
  };
}

/**
 * @param {unknown} decision
 * @returns {boolean}
 */
function isNativeApprovalGranted(decision) {
  if (decision === true) return true;
  return isPlainObject(decision) && decision.approved === true;
}

/**
 * Validate native confirmation callback result; never allow silent bypass.
 * @param {((prompt: Record<string, unknown>) => Promise<unknown> | unknown) | undefined} confirmNative
 * @param {Record<string, unknown>} payload
 * @param {string} errorCode
 */
async function requireNativeApproval(confirmNative, payload, errorCode) {
  if (typeof confirmNative !== 'function') {
    throw createCloudError(errorCode, 'Native confirmation callback is required');
  }
  const decision = await confirmNative(payload);
  if (!isNativeApprovalGranted(decision)) {
    throw createCloudError(errorCode, 'User declined native security confirmation');
  }
}

const WORKSPACE_SCOPED_PREFIXES = ['fs.', 'git.', 'worktree_', 'handoff_'];

/**
 * @param {string} method
 * @returns {boolean}
 */
function requiresWorkspaceScope(method) {
  if (method === 'subprocess.exec' || method === 'dev_loop_start') return true;
  return WORKSPACE_SCOPED_PREFIXES.some((prefix) => method.startsWith(prefix));
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function trimmedString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Verify workspace/path requirements for an inbound tunnel request.
 * @param {ReturnType<typeof loadWorkspaceAuthority>} authority
 * @param {Record<string, unknown>} request
 * @param {PermissionTier} tier
 * @returns {{ ok: true, relativePath: string } | { ok: false, reason: string }}
 */
function verifyRequestWorkspacePath(authority, request, tier) {
  const method = String(request.method || '');
  const reqPath = trimmedString(request.path);
  const reqCwd = trimmedString(request.cwd);
  const reqRel = trimmedString(request.relativePath);
  if (method === 'drive_status') return { ok: true, relativePath: '.' };
  if (method === 'folder_browse') {
    return reqPath && isSensitiveUserCredentialPath(reqPath)
      ? { ok: false, reason: 'sensitive-path-blocked' }
      : { ok: true, relativePath: '.' };
  }
  if (!requiresWorkspaceScope(method) && !reqCwd && !reqPath) {
    return { ok: true, relativePath: '.' };
  }
  if (!reqCwd) {
    if (reqPath && tier === 'read-only' && isSensitiveUserCredentialPath(reqPath)) {
      return { ok: false, reason: 'sensitive-path-blocked' };
    }
    return { ok: false, reason: 'workspace-cwd-required' };
  }
  const authorizedCwd = authority.resolveAuthorizedCwd(reqCwd);
  if (!authorizedCwd) return { ok: false, reason: 'workspace-unauthorized' };
  const candidateRel = reqRel || reqPath;
  if (!candidateRel) return { ok: true, relativePath: '.' };
  const resolvedInside = authority.resolveInside(authorizedCwd, candidateRel);
  if (!resolvedInside) return { ok: false, reason: 'path-escape-blocked' };
  const rel = path.relative(authorizedCwd, resolvedInside).replaceAll('\\', '/') || '.';
  return { ok: true, relativePath: rel };
}

/**
 * Create a sealed local device trust manager bound to `device-trust.json(.seal)`.
 * @param {{
 *   userDataDir: string,
 *   safeStorage?: SafeStorageLike | null,
 *   confirmNative?: (prompt: Record<string, unknown>) => Promise<unknown> | unknown,
 *   workspaceAuthority?: ReturnType<typeof loadWorkspaceAuthority>,
 *   now?: () => number,
 *   onWritePhase?: (phase: 'next' | 'seal' | 'rename', paths: { nextFilePath: string, sealFilePath: string, trustFilePath: string }) => void,
 * }} options
 */
function createDeviceTrustManager(options) {
  if (!options || typeof options.userDataDir !== 'string' || !options.userDataDir.trim()) {
    throw createCloudError('VALIDATION_ERROR', 'device-trust requires userDataDir');
  }
  const userDataDir = path.resolve(options.userDataDir.trim());
  const trustFilePath = path.join(userDataDir, TRUST_FILENAME);
  const sealFilePath = path.join(userDataDir, TRUST_SEAL_FILENAME);
  const nextFilePath = path.join(userDataDir, TRUST_NEXT_FILENAME);
  const storage = resolveSafeStorage(options.safeStorage);
  const confirmNative = options.confirmNative;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const onWritePhase = typeof options.onWritePhase === 'function' ? options.onWritePhase : null;

  /** @returns {ReturnType<typeof loadWorkspaceAuthority>} */
  function authority() {
    return options.workspaceAuthority || loadWorkspaceAuthority();
  }

  /**
   * Commit trust configuration in strict 3-step sealed order:
   * 1) write `.next`, 2) write DPAPI `.seal`, 3) atomic rename `.next` -> `device-trust.json`.
   * @param {TrustDocument} doc
   * @returns {LoadedTrustState}
   */
  function writeSealedTrust(doc) {
    if (!canUseSafeStorage(storage)) {
      throw createCloudError(
        'KEYCHAIN_UNAVAILABLE',
        'OS keychain is unavailable; device-trust refuses plaintext persistence',
      );
    }
    const jsonText = `${JSON.stringify(doc, null, 2)}\n`;
    const digest = sha256Base64Url(jsonText);
    const sealEnvelope = encryptPayload(
      storage,
      { version: 1, mode: doc.mode, digest },
      TRUST_SEAL_SCHEME,
    );
    const sealText = `${JSON.stringify(sealEnvelope, null, 2)}\n`;
    const paths = { nextFilePath, sealFilePath, trustFilePath };
    assertRegularWriteTarget(nextFilePath);
    assertRegularWriteTarget(sealFilePath);
    assertRegularWriteTarget(trustFilePath);
    try {
      atomicWriteFileSync(nextFilePath, jsonText, { encoding: 'utf8', mode: 0o600 });
      if (onWritePhase) onWritePhase('next', paths);
      atomicWriteFileSync(sealFilePath, sealText, { encoding: 'utf8', mode: 0o600 });
      if (onWritePhase) onWritePhase('seal', paths);
      renameWithRetrySync(nextFilePath, trustFilePath);
      if (onWritePhase) onWritePhase('rename', paths);
    } catch (error) {
      safeRemoveSync(nextFilePath);
      throw error;
    }
    return load();
  }

  /**
   * Read and validate the sealed trust pair (`device-trust.json` + `.seal`).
   * @param {string} trustText
   * @param {string} sealText
   * @returns {LoadedTrustState}
   */
  function verifySealedPair(trustText, sealText) {
    /** @type {unknown} */
    let rawSeal;
    try {
      rawSeal = JSON.parse(sealText);
    } catch {
      return failClosedEnforceState('seal-corrupt', false, true);
    }
    const decryptedSeal = decryptEnvelope(storage, rawSeal, TRUST_SEAL_SCHEME);
    if (!decryptedSeal.ok) {
      const keychainGone = decryptedSeal.reason === 'keychain-unavailable';
      return failClosedEnforceState(keychainGone ? 'keychain-unavailable' : 'seal-decrypt-failed', keychainGone, true);
    }
    const sealObj = isPlainObject(decryptedSeal.data) ? decryptedSeal.data : null;
    if (!sealObj || typeof sealObj.digest !== 'string' || !TRUST_MODES.has(String(sealObj.mode))) {
      return failClosedEnforceState('seal-invalid-payload', false, true);
    }
    /** @type {unknown} */
    let parsedTrust;
    try {
      parsedTrust = JSON.parse(trustText);
    } catch {
      return failClosedEnforceState('trust-corrupt', false, true);
    }
    if (!isPlainObject(parsedTrust) || !TRUST_MODES.has(String(parsedTrust.mode))) {
      return failClosedEnforceState('trust-invalid-schema', false, true);
    }
    if (!constantTimeEqual(sha256Base64Url(trustText), sealObj.digest)) {
      return failClosedEnforceState('digest-mismatch', false, true);
    }
    if (sealObj.mode !== parsedTrust.mode) {
      return failClosedEnforceState('mode-conflict', false, true);
    }
    const currentMs = now();
    const workspaces = Array.isArray(parsedTrust.trustedWorkspaces)
      ? parsedTrust.trustedWorkspaces.filter((item) => typeof item === 'string' && Boolean(authority().resolveAuthorizedCwd(item)))
      : [];
    const grants = Array.isArray(parsedTrust.standingGrants)
      ? parsedTrust.standingGrants
        .map((item) => parseActiveStandingGrant(item, currentMs))
        .filter((item) => item !== null)
      : [];
    const mode = /** @type {TrustMode} */ (parsedTrust.mode);
    return {
      mode,
      effectiveMode: mode,
      trustedWorkspaces: workspaces,
      standingGrants: /** @type {StandingGrantRecord[]} */ (grants),
      initialized: true,
      sealIntact: true,
      tamperDetected: false,
      keychainUnavailable: false,
      lockedToEnforce: false,
      canDowngrade: true,
      canIssueStandingGrant: true,
      reason: 'ok',
    };
  }

  /**
   * Read and verify `device-trust.json` + `device-trust.json.seal`.
   * Fails closed to `enforce` on any missing/corrupt/mismatched seal or missing keychain.
   * @returns {LoadedTrustState}
   */
  function load() {
    const trustRead = readFileNoFollowSync(trustFilePath);
    const sealRead = readFileNoFollowSync(sealFilePath);
    const hasAnyArtifact = trustRead.status !== 'missing' || sealRead.status !== 'missing';

    if (!canUseSafeStorage(storage)) {
      return failClosedEnforceState('keychain-unavailable', true, hasAnyArtifact);
    }
    if (trustRead.status === 'missing' && sealRead.status === 'missing') {
      return {
        mode: 'enforce',
        effectiveMode: 'enforce',
        trustedWorkspaces: [],
        standingGrants: [],
        initialized: false,
        sealIntact: false,
        tamperDetected: false,
        keychainUnavailable: false,
        lockedToEnforce: false,
        canDowngrade: true,
        canIssueStandingGrant: true,
        reason: 'uninitialized',
      };
    }
    if (trustRead.status !== 'ok') {
      const reason = trustRead.status === 'missing' ? 'trust-missing' : `trust-${trustRead.status}`;
      return failClosedEnforceState(reason, false, true);
    }
    if (sealRead.status !== 'ok') {
      const reason = sealRead.status === 'missing' ? 'seal-missing' : `seal-${sealRead.status}`;
      return failClosedEnforceState(reason, false, true);
    }
    return verifySealedPair(trustRead.text, sealRead.text);
  }

  /**
   * Ensure a clean initial sealed `enforce` config is persisted when Keychain is available.
   * Refuses if Keychain is unavailable or existing files are tampered.
   * @returns {LoadedTrustState}
   */
  function ensureInitialized() {
    const state = load();
    if (state.keychainUnavailable) {
      throw createCloudError('KEYCHAIN_UNAVAILABLE', 'Cannot initialize device-trust without OS keychain');
    }
    if (state.tamperDetected) {
      throw createCloudError('TRUST_TAMPERED_LOCKED', `Trust store tampered (${state.reason}); reset required`);
    }
    if (state.initialized) return state;
    return writeSealedTrust({
      version: 1,
      mode: 'enforce',
      trustedWorkspaces: [],
      standingGrants: [],
      updatedAtMs: now(),
    });
  }

  /**
   * Reset a tampered store back to clean `enforce` (empty grants/workspaces)
   * after explicit native user confirmation. Still forbidden without Keychain.
   * @param {{ confirmNative?: (prompt: Record<string, unknown>) => Promise<unknown> | unknown }} [opts]
   * @returns {Promise<LoadedTrustState>}
   */
  async function resetAfterTamper(opts = {}) {
    if (!canUseSafeStorage(storage)) {
      throw createCloudError('KEYCHAIN_UNAVAILABLE', 'Cannot seal device-trust without OS keychain');
    }
    const state = load();
    await requireNativeApproval(
      opts.confirmNative || confirmNative,
      { kind: 'trust-reset', reason: state.reason },
      'NATIVE_CONFIRMATION_REQUIRED',
    );
    return writeSealedTrust({
      version: 1,
      mode: 'enforce',
      trustedWorkspaces: [],
      standingGrants: [],
      updatedAtMs: now(),
    });
  }

  /**
   * Change device trust mode (`enforce` | `observe` | `off`).
   * Downgrades require explicit native confirmation and intact keychain/seal.
   * @param {TrustMode} nextMode
   * @param {{ reason?: string, confirmNative?: (prompt: Record<string, unknown>) => Promise<unknown> | unknown }} [opts]
   * @returns {Promise<LoadedTrustState>}
   */
  async function setMode(nextMode, opts = {}) {
    if (!TRUST_MODES.has(nextMode)) {
      throw createCloudError('VALIDATION_ERROR', `Invalid trust mode: ${String(nextMode)}`);
    }
    const state = load();
    if (state.keychainUnavailable) {
      throw createCloudError('KEYCHAIN_UNAVAILABLE', 'Cannot change device-trust mode without OS keychain');
    }
    if (state.tamperDetected) {
      throw createCloudError('TRUST_TAMPERED_LOCKED', `Device trust is locked to enforce (${state.reason})`);
    }
    if (MODE_STRICTNESS[nextMode] < MODE_STRICTNESS[state.mode]) {
      await requireNativeApproval(
        opts.confirmNative || confirmNative,
        {
          kind: 'trust-mode-downgrade',
          fromMode: state.mode,
          toMode: nextMode,
          reason: opts.reason || '',
        },
        'NATIVE_CONFIRMATION_REQUIRED',
      );
    }
    return writeSealedTrust({
      version: 1,
      mode: nextMode,
      trustedWorkspaces: state.trustedWorkspaces,
      standingGrants: state.standingGrants,
      updatedAtMs: now(),
    });
  }

  /**
   * Issue a bounded (<= 30 day) `standing-grant` after native user confirmation.
   * Strictly forbidden for `computer-use`, without keychain, or on tampered store.
   * @param {Record<string, unknown>} grantInput
   * @param {{ confirmNative?: (prompt: Record<string, unknown>) => Promise<unknown> | unknown }} [opts]
   * @returns {Promise<{ grant: StandingGrantRecord, state: LoadedTrustState }>}
   */
  async function issueStandingGrant(grantInput, opts = {}) {
    const state = load();
    if (state.keychainUnavailable) {
      throw createCloudError('KEYCHAIN_UNAVAILABLE', 'Cannot issue standing-grant without OS keychain');
    }
    if (state.tamperDetected) {
      throw createCloudError('TRUST_TAMPERED_LOCKED', `Device trust is locked to enforce (${state.reason})`);
    }
    const ts = now();
    const validated = buildValidatedStandingGrant(grantInput, ts);
    const grantId = validated.grantId || `sg_${crypto.randomUUID().replaceAll('-', '')}`;
    const previewGrant = Object.assign({}, validated, { grantId });
    await requireNativeApproval(
      opts.confirmNative || confirmNative,
      {
        kind: 'standing-grant',
        grant: previewGrant,
      },
      'NATIVE_CONFIRMATION_REQUIRED',
    );
    const nonce = crypto.randomBytes(16).toString('base64url');
    const attestationDigest = sha256Base64Url(
      JSON.stringify({ ...previewGrant, nonce, issuedAtMs: ts, trustMode: state.mode }),
    );
    /** @type {StandingGrantRecord} */
    const fullGrant = Object.assign({}, previewGrant, {
      localAttestation: {
        scheme: 'wisle-seal-attestation-v1',
        issuedAtMs: ts,
        nonce,
        trustMode: state.mode,
        digest: attestationDigest,
      },
    });
    const nextState = writeSealedTrust({
      version: 1,
      mode: state.mode,
      trustedWorkspaces: state.trustedWorkspaces,
      standingGrants: [...state.standingGrants, fullGrant],
      updatedAtMs: ts,
    });
    return { grant: fullGrant, state: nextState };
  }

  /**
   * Revoke an existing standing grant by ID and re-seal.
   * @param {string} grantId
   * @returns {LoadedTrustState}
   */
  function revokeStandingGrant(grantId) {
    const state = load();
    if (state.keychainUnavailable) {
      throw createCloudError('KEYCHAIN_UNAVAILABLE', 'Cannot revoke standing-grant without OS keychain');
    }
    if (state.tamperDetected) {
      throw createCloudError('TRUST_TAMPERED_LOCKED', `Device trust is locked to enforce (${state.reason})`);
    }
    const ts = now();
    const remaining = state.standingGrants.filter((g) => g.grantId !== grantId);
    return writeSealedTrust({
      version: 1,
      mode: state.mode,
      trustedWorkspaces: state.trustedWorkspaces,
      standingGrants: remaining,
      updatedAtMs: ts,
    });
  }

  /**
   * Add a workspace directory validated by `workspace-authority` and re-seal.
   * @param {string} workspacePath
   * @returns {LoadedTrustState}
   */
  function trustWorkspace(workspacePath) {
    const state = load();
    if (state.keychainUnavailable) {
      throw createCloudError('KEYCHAIN_UNAVAILABLE', 'Cannot trust workspace without OS keychain');
    }
    if (state.tamperDetected) {
      throw createCloudError('TRUST_TAMPERED_LOCKED', `Device trust is locked to enforce (${state.reason})`);
    }
    const authorized = authority().resolveAuthorizedCwd(workspacePath);
    if (!authorized) {
      throw createCloudError('WORKSPACE_UNAUTHORIZED', `Workspace is outside workspace-authority: ${String(workspacePath)}`);
    }
    const nextWorkspaces = state.trustedWorkspaces.includes(authorized)
      ? state.trustedWorkspaces
      : [...state.trustedWorkspaces, authorized];
    return writeSealedTrust({
      version: 1,
      mode: state.mode,
      trustedWorkspaces: nextWorkspaces,
      standingGrants: state.standingGrants,
      updatedAtMs: now(),
    });
  }

  /**
   * Evaluate an inbound device-tunnel request against the verified `.seal`
   * policy, three-tier gate, workspace authority, standing grants, and optional
   * single-action native confirmation callback.
   * @param {{
   *   method: string,
   *   permissionTier?: string,
   *   spaceId?: string,
   *   botId?: string,
   *   deviceId?: string,
   *   cwd?: string,
   *   path?: string,
   *   relativePath?: string,
   *   logicalRepoKey?: string,
   *   command?: string,
   * }} request
   * @param {{ confirmAction?: (prompt: Record<string, unknown>) => Promise<unknown> | unknown }} [evalOpts]
   * @returns {Promise<{
   *   allowed: boolean,
   *   decision: string,
   *   tier: PermissionTier,
   *   mode: TrustMode,
   *   code?: string,
   *   reason?: string,
   *   grantId?: string,
   *   auditWarning?: boolean,
   * }>}
   */
  async function evaluateInboundAction(request, evalOpts = {}) {
    const state = load();
    const tier = classifyInboundAction(request?.method);
    if (tier === 'unknown') {
      return {
        allowed: false,
        decision: 'deny',
        tier,
        mode: state.effectiveMode,
        code: 'DEVICE_TRUST_DENIED',
        reason: 'unknown-method',
      };
    }
    if (isTierSpoofed(request?.permissionTier, tier)) {
      return {
        allowed: false,
        decision: 'deny',
        tier,
        mode: state.effectiveMode,
        code: 'DEVICE_TRUST_DENIED',
        reason: 'tier-mismatch',
      };
    }
    const pathCheck = verifyRequestWorkspacePath(authority(), request, tier);
    if (!pathCheck.ok) {
      return {
        allowed: false,
        decision: 'deny',
        tier,
        mode: state.effectiveMode,
        code: 'DEVICE_TRUST_DENIED',
        reason: pathCheck.reason,
      };
    }
    if (state.effectiveMode === 'off') {
      return { allowed: true, decision: 'allow-off', tier, mode: 'off' };
    }
    if (state.effectiveMode === 'observe' && tier !== 'computer-use') {
      return {
        allowed: true,
        decision: 'allow-observed',
        tier,
        mode: 'observe',
        auditWarning: tier === 'run',
      };
    }
    if (tier === 'read-only') {
      return { allowed: true, decision: 'allow-read-only', tier, mode: state.effectiveMode };
    }
    if (tier === 'run' && state.effectiveMode === 'enforce' && !state.tamperDetected && !state.keychainUnavailable) {
      const matched = findMatchingStandingGrant(
        state.standingGrants,
        {
          method: String(request.method),
          spaceId: request.spaceId,
          botId: request.botId,
          deviceId: request.deviceId,
          logicalRepoKey: request.logicalRepoKey,
          relativePath: pathCheck.relativePath,
          command: request.command,
        },
        tier,
        now(),
      );
      if (matched) {
        return {
          allowed: true,
          decision: 'allow-standing-grant',
          tier,
          mode: 'enforce',
          grantId: matched.grantId,
        };
      }
    }
    if (typeof evalOpts.confirmAction === 'function') {
      const approved = isNativeApprovalGranted(
        await evalOpts.confirmAction({ kind: 'inbound-action', tier, request }),
      );
      if (approved) {
        return { allowed: true, decision: 'allow-once', tier, mode: state.effectiveMode };
      }
    }
    return {
      allowed: false,
      decision: 'deny',
      tier,
      mode: state.effectiveMode,
      code: 'DEVICE_TRUST_DENIED',
      reason: state.tamperDetected
        ? `trust-tampered:${state.reason}`
        : tier === 'computer-use'
          ? 'computer-use-confirmation-required'
          : 'confirmation-required',
    };
  }

  return {
    trustFilePath,
    sealFilePath,
    nextFilePath,
    load,
    ensureInitialized,
    resetAfterTamper,
    setMode,
    issueStandingGrant,
    revokeStandingGrant,
    trustWorkspace,
    evaluateInboundAction,
    classifyInboundAction,
  };
}

module.exports = {
  TRUST_FILENAME,
  TRUST_SEAL_FILENAME,
  TRUST_NEXT_FILENAME,
  TRUST_SEAL_SCHEME,
  createDeviceTrustManager,
  classifyInboundAction,
};
