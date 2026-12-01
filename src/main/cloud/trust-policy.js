'use strict';

/**
 * Inbound device-tunnel permission tiers (`read-only` / `run` / `computer-use`),
 * sensitive path barriers, and 30-day `standing-grant` validation/matching.
 */

const os = require('node:os');
const path = require('node:path');
const { isPathInside } = require('../workspace-authority');
const { createCloudError, isPlainObject, normalizeNonEmptyId } = require('./crypto-envelope');

const MAX_STANDING_GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const READ_ONLY_METHODS = new Set([
  'drive_status',
  'folder_browse',
  'fs.stat',
  'fs.list',
  'fs.read',
  'git.status',
  'git.diff',
  'git.log',
  'git.branch_list',
  'worktree_list',
  'handoff_probe',
  'dev_loop_status',
  'ports.list',
]);

const RUN_METHODS = new Set([
  'fs.write',
  'fs.delete',
  'subprocess.exec',
  'subprocess.kill',
  'pty.spawn',
  'pty.write',
  'pty.resize',
  'pty.kill',
  'worktree_ensure',
  'worktree_archive',
  'worktree_restore',
  'worktree_delete',
  'handoff_capture',
  'handoff_restore',
  'handoff_release',
  'dev_loop_start',
  'dev_loop_stop',
  'ports.forward',
  'ports.close',
  'git.commit',
  'git.checkout',
  'git.stage_patch',
  'git.unstage_patch',
]);

const COMPUTER_USE_METHODS = new Set([
  'screen.capture',
  'screen.record',
  'input.mouse',
  'input.keyboard',
  'window.focus',
]);

const TIER_RANK = Object.freeze({
  'read-only': 1,
  run: 2,
  'computer-use': 3,
});

const SHELL_CHAINING_RE = /[;|&`$\r\n<>]/;

/**
 * @typedef {'read-only' | 'run' | 'computer-use' | 'unknown'} PermissionTier
 */

/**
 * @typedef {object} StandingGrantRecord
 * @property {string} grantId
 * @property {string} spaceId
 * @property {string} botId
 * @property {string | null} deviceId
 * @property {string} logicalRepoKey
 * @property {'read-only' | 'run'} allowedTier
 * @property {string[]} toolAllowlist
 * @property {string[]} pathPrefixes
 * @property {string[]} commandPrefixes
 * @property {number} createdAtMs
 * @property {number} expiresAtMs
 * @property {number | null} revokedAtMs
 * @property {{ scheme: string, issuedAtMs: number, nonce: string, trustMode: string, digest: string } | null} localAttestation
 */

/**
 * Classify an inbound RPC method into its authoritative security tier.
 * Unknown methods always return `'unknown'` and are denied fail-closed.
 * @param {unknown} method
 * @returns {PermissionTier}
 */
function classifyInboundAction(method) {
  if (typeof method !== 'string' || !method.trim()) return 'unknown';
  const name = method.trim();
  if (READ_ONLY_METHODS.has(name)) return 'read-only';
  if (RUN_METHODS.has(name)) return 'run';
  if (COMPUTER_USE_METHODS.has(name)) return 'computer-use';
  return 'unknown';
}

/**
 * True when caller supplied a lower tier than the method's authoritative tier.
 * @param {unknown} claimedTier
 * @param {PermissionTier} canonicalTier
 * @returns {boolean}
 */
function isTierSpoofed(claimedTier, canonicalTier) {
  if (claimedTier === undefined || claimedTier === null || claimedTier === '') {
    return false;
  }
  if (typeof claimedTier !== 'string') return true;
  if (canonicalTier === 'unknown') return true;
  if (!Object.prototype.hasOwnProperty.call(TIER_RANK, claimedTier)) return true;
  const claimedRank = TIER_RANK[/** @type {keyof typeof TIER_RANK} */ (claimedTier)];
  const canonicalRank = TIER_RANK[canonicalTier];
  return claimedRank < canonicalRank;
}

/**
 * Normalize a relative prefix inside a workspace (returns `'.'` or `'a/b'`).
 * @param {unknown} raw
 * @returns {string | null}
 */
function normalizeRelativePrefix(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replaceAll('\\', '/').replace(/^\.\/+/, '').replace(/\/+$/, '');
  if (!cleaned || cleaned === '.') return '.';
  if (cleaned === '*' || cleaned.startsWith('/') || /^[A-Za-z]:/.test(cleaned)) return null;
  const parts = cleaned.split('/');
  if (parts.some((seg) => seg === '..' || seg === '.' || seg === '')) return null;
  return parts.join('/');
}

/**
 * Validate a string array of non-wildcard scope prefixes.
 * @param {unknown} input
 * @param {(val: unknown) => string | null} normalizer
 * @returns {string[]}
 */
function sanitizePrefixList(input, normalizer) {
  if (!Array.isArray(input)) return [];
  /** @type {string[]} */
  const out = [];
  for (const item of input) {
    const normalized = normalizer(item);
    if (!normalized) {
      throw createCloudError('VALIDATION_ERROR', `Invalid or wildcard standing-grant prefix: ${String(item)}`);
    }
    if (!out.includes(normalized)) out.push(normalized);
  }
  return out;
}

/**
 * @param {unknown} raw
 * @returns {string | null}
 */
function normalizeCommandPrefix(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '*' || SHELL_CHAINING_RE.test(trimmed)) return null;
  return trimmed;
}

/**
 * Validate tool allowlist for a standing grant: non-empty, no wildcards, and
 * every tool must stay within `allowedTier`.
 * @param {unknown} tools
 * @param {'read-only' | 'run'} allowedTier
 * @returns {string[]}
 */
function validateStandingGrantTools(tools, allowedTier) {
  if (!Array.isArray(tools) || tools.length === 0) {
    throw createCloudError('VALIDATION_ERROR', 'standing-grant toolAllowlist must be a non-empty array');
  }
  const maxRank = TIER_RANK[allowedTier];
  /** @type {string[]} */
  const out = [];
  for (const raw of tools) {
    if (typeof raw !== 'string' || raw.trim() === '*' || !raw.trim()) {
      throw createCloudError('VALIDATION_ERROR', 'standing-grant forbids wildcard or empty tools');
    }
    const tool = raw.trim();
    const tier = classifyInboundAction(tool);
    if (tier === 'unknown' || tier === 'computer-use' || TIER_RANK[tier] > maxRank) {
      throw createCloudError(
        'FORBIDDEN_STANDING_GRANT_TOOL',
        `Tool "${tool}" (${tier}) exceeds standing-grant allowedTier "${allowedTier}"`,
      );
    }
    if (!out.includes(tool)) out.push(tool);
  }
  return out;
}

/**
 * Extract optional trimmed string field from a plain object.
 * @param {unknown} value
 * @returns {string}
 */
function optionalFieldString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

/**
 * Resolve and validate standing-grant `createdAtMs` and `ttlMs` (strictly `<= 30 days`).
 * @param {Record<string, unknown>} input
 * @param {number} currentMs
 * @returns {{ createdAtMs: number, expiresAtMs: number }}
 */
function resolveStandingGrantWindow(input, currentMs) {
  const createdAtMs = typeof input.createdAtMs === 'number' && Number.isFinite(input.createdAtMs)
    ? Math.trunc(input.createdAtMs)
    : currentMs;
  let ttlMs = 0;
  if (typeof input.expiresAtMs === 'number' && Number.isFinite(input.expiresAtMs)) {
    ttlMs = Math.trunc(input.expiresAtMs) - createdAtMs;
  } else if (typeof input.ttlMs === 'number' && Number.isFinite(input.ttlMs)) {
    ttlMs = Math.trunc(input.ttlMs);
  }
  if (ttlMs <= 0 || ttlMs > MAX_STANDING_GRANT_TTL_MS) {
    throw createCloudError(
      'STANDING_GRANT_TTL_EXCEEDED',
      `standing-grant lifetime must be > 0 and <= 30 days (${MAX_STANDING_GRANT_TTL_MS}ms)`,
    );
  }
  return { createdAtMs, expiresAtMs: createdAtMs + ttlMs };
}

/**
 * Validate and normalize a candidate standing grant against 30-day & tier rules.
 * @param {unknown} input
 * @param {number} currentMs
 * @returns {Omit<StandingGrantRecord, 'localAttestation'>}
 */
function buildValidatedStandingGrant(input, currentMs) {
  if (!isPlainObject(input)) {
    throw createCloudError('VALIDATION_ERROR', 'standing-grant must be an object');
  }
  const allowedTier = input.allowedTier;
  if (allowedTier === 'computer-use') {
    throw createCloudError('FORBIDDEN_STANDING_GRANT_TIER', 'standing-grant is strictly forbidden for computer-use');
  }
  if (allowedTier !== 'read-only' && allowedTier !== 'run') {
    throw createCloudError('VALIDATION_ERROR', `Invalid standing-grant allowedTier: ${String(allowedTier)}`);
  }
  const spaceId = normalizeNonEmptyId(input.spaceId, 'spaceId', 256);
  const botId = normalizeNonEmptyId(input.botId, 'botId', 256);
  const deviceId = optionalFieldString(input.deviceId) || null;
  const logicalRepoKey = optionalFieldString(input.logicalRepoKey);
  const toolAllowlist = validateStandingGrantTools(input.toolAllowlist, allowedTier);
  const pathPrefixes = sanitizePrefixList(input.pathPrefixes, normalizeRelativePrefix);
  const commandPrefixes = sanitizePrefixList(input.commandPrefixes, normalizeCommandPrefix);
  if (allowedTier === 'run' && !logicalRepoKey && pathPrefixes.length === 0 && commandPrefixes.length === 0) {
    throw createCloudError(
      'VALIDATION_ERROR',
      'run-tier standing-grant must scope logicalRepoKey, pathPrefixes, or commandPrefixes',
    );
  }
  const window = resolveStandingGrantWindow(input, currentMs);
  return {
    grantId: optionalFieldString(input.grantId),
    spaceId,
    botId,
    deviceId,
    logicalRepoKey,
    allowedTier,
    toolAllowlist,
    pathPrefixes,
    commandPrefixes,
    createdAtMs: window.createdAtMs,
    expiresAtMs: window.expiresAtMs,
    revokedAtMs: null,
  };
}

/**
 * Validate a stored standing grant record during load / runtime matching.
 * @param {unknown} raw
 * @param {number} currentMs
 * @returns {StandingGrantRecord | null}
 */
function parseActiveStandingGrant(raw, currentMs) {
  if (!isPlainObject(raw)) return null;
  if (raw.revokedAtMs !== null && raw.revokedAtMs !== undefined) return null;
  try {
    const validated = buildValidatedStandingGrant(raw, currentMs);
    if (!validated.grantId) return null;
    if (validated.expiresAtMs <= currentMs) return null;
    const attestation = isPlainObject(raw.localAttestation)
      ? {
        scheme: String(raw.localAttestation.scheme || ''),
        issuedAtMs: Number(raw.localAttestation.issuedAtMs || 0),
        nonce: String(raw.localAttestation.nonce || ''),
        trustMode: String(raw.localAttestation.trustMode || ''),
        digest: String(raw.localAttestation.digest || ''),
      }
      : null;
    if (!attestation || !attestation.digest || !attestation.nonce) return null;
    return { ...validated, localAttestation: attestation };
  } catch {
    // Malformed, expired, >30d, or disallowed-tier grants are dropped fail-closed.
    return null;
  }
}

/**
 * True if `candidateCommand` safely starts with one of `prefixes` without shell chaining.
 * @param {string} candidateCommand
 * @param {string[]} prefixes
 * @returns {boolean}
 */
function matchesCommandPrefixes(candidateCommand, prefixes) {
  const cmd = candidateCommand.trim();
  if (!cmd || SHELL_CHAINING_RE.test(cmd)) return false;
  return prefixes.some((prefix) => cmd === prefix || cmd.startsWith(`${prefix} `));
}

/**
 * True if `candidateRelPath` is inside one of `prefixes`.
 * @param {string} candidateRelPath
 * @param {string[]} prefixes
 * @returns {boolean}
 */
function matchesPathPrefixes(candidateRelPath, prefixes) {
  const rel = normalizeRelativePrefix(candidateRelPath);
  if (!rel) return false;
  return prefixes.some((prefix) => prefix === '.' || rel === prefix || rel.startsWith(`${prefix}/`));
}

/**
 * Check whether a single grant satisfies lifetime, identity, tool, and scope checks.
 * @param {StandingGrantRecord} grant
 * @param {{
 *   method: string,
 *   spaceId?: string,
 *   botId?: string,
 *   deviceId?: string,
 *   logicalRepoKey?: string,
 *   relativePath?: string,
 *   command?: string,
 * }} request
 * @param {number} maxRank
 * @param {number} currentMs
 * @returns {boolean}
 */
function doesGrantAuthorizeRequest(grant, request, maxRank, currentMs) {
  const withinTtl = grant.revokedAtMs === null
    && (grant.expiresAtMs - grant.createdAtMs) <= MAX_STANDING_GRANT_TTL_MS
    && grant.expiresAtMs > currentMs;
  if (!withinTtl) return false;
  if (TIER_RANK[grant.allowedTier] < maxRank || !grant.toolAllowlist.includes(request.method)) return false;
  if (grant.spaceId !== request.spaceId || grant.botId !== request.botId) return false;
  if (grant.deviceId && grant.deviceId !== request.deviceId) return false;
  if (grant.logicalRepoKey && grant.logicalRepoKey !== request.logicalRepoKey) return false;
  if (grant.pathPrefixes.length > 0 && !matchesPathPrefixes(request.relativePath || '.', grant.pathPrefixes)) return false;
  if (grant.commandPrefixes.length > 0 && !matchesCommandPrefixes(request.command || '', grant.commandPrefixes)) return false;
  return true;
}

/**
 * Check whether an active standing grant authorizes a `run` or `read-only` request.
 * @param {StandingGrantRecord[]} grants
 * @param {{
 *   method: string,
 *   spaceId?: string,
 *   botId?: string,
 *   deviceId?: string,
 *   logicalRepoKey?: string,
 *   relativePath?: string,
 *   command?: string,
 * }} request
 * @param {PermissionTier} canonicalTier
 * @param {number} currentMs
 * @returns {StandingGrantRecord | null}
 */
function findMatchingStandingGrant(grants, request, canonicalTier, currentMs) {
  if (canonicalTier !== 'read-only' && canonicalTier !== 'run') return null;
  const maxRank = TIER_RANK[canonicalTier];
  for (const grant of grants) {
    if (doesGrantAuthorizeRequest(grant, request, maxRank, currentMs)) return grant;
  }
  return null;
}

/**
 * Detect high-risk credential directories (`.ssh`, `.aws`, `.gnupg`, `.kube`)
 * for browse-level read-only paths outside workspace containment.
 * @param {string} candidatePath
 * @returns {boolean}
 */
function isSensitiveUserCredentialPath(candidatePath) {
  const home = os.homedir();
  const resolved = path.resolve(candidatePath);
  const sensitiveDirs = ['.ssh', '.aws', '.gnupg', '.kube'].map((name) => path.join(home, name));
  if (sensitiveDirs.some((dir) => isPathInside(dir, resolved))) return true;
  const segments = resolved.split(/[\\/]+/).map((s) => s.toLowerCase());
  return segments.includes('.ssh') || segments.includes('.aws') || segments.includes('.gnupg');
}

module.exports = {
  MAX_STANDING_GRANT_TTL_MS,
  READ_ONLY_METHODS,
  RUN_METHODS,
  COMPUTER_USE_METHODS,
  classifyInboundAction,
  isTierSpoofed,
  buildValidatedStandingGrant,
  parseActiveStandingGrant,
  findMatchingStandingGrant,
  isSensitiveUserCredentialPath,
};
