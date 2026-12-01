import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * @typedef {'local' | 'cloud' | 'hosted-in-cloud'} OwnershipMode
 * @typedef {'idle' | 'prepared' | 'drained' | 'committed' | 'aborted'} HandoffState
 * @typedef {'local' | 'cloud'} RuntimeMode
 * @typedef {'relink' | 'exclusive-move'} WhatsappHandoffMode
 */

/**
 * @typedef {Object} PendingHandoffRecord
 * @property {string} handoffId
 * @property {'local' | 'hosted-in-cloud'} fromMode
 * @property {'local' | 'hosted-in-cloud'} toMode
 * @property {string | null} fromInstanceId
 * @property {string | null} toInstanceId
 * @property {string | null} whatsappAuthMode
 * @property {string | null} sourceAuthDir
 * @property {string | null} targetAuthDir
 * @property {string} startedAt
 */

/**
 * @typedef {Object} ChannelOwnershipEntry
 * @property {string} channel
 * @property {string | null} botId
 * @property {'local' | 'hosted-in-cloud'} mode
 * @property {string | null} ownerInstanceId
 * @property {string} handoffState
 * @property {number} generation
 * @property {string | null} authDir
 * @property {string | null} authDirFingerprint
 * @property {PendingHandoffRecord | null} pendingHandoff
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} ParsedOwnershipRecord
 * @property {'local' | 'hosted-in-cloud'} mode
 * @property {string | null} ownerInstanceId
 * @property {string} handoffState
 * @property {number} generation
 * @property {string | null} authDir
 * @property {string | null} authDirFingerprint
 */

/**
 * @typedef {Object} OwnershipRefusalDetails
 * @property {false} [allowed]
 * @property {string} code
 * @property {string} reason
 * @property {string | null} [channel]
 * @property {string | null} [botId]
 * @property {string} [transport]
 * @property {string | null} [ownershipMode]
 * @property {string} [runtimeMode]
 * @property {string | null} [ownerInstanceId]
 * @property {string | null} [handoffState]
 * @property {number | null} [generation]
 * @property {string} message
 */

/**
 * @typedef {Object} OwnershipAllowedDetails
 * @property {true} allowed
 * @property {'ok'} code
 * @property {'owned-by-runtime'} reason
 * @property {string} channel
 * @property {string | null} botId
 * @property {string} transport
 * @property {'local' | 'hosted-in-cloud'} ownershipMode
 * @property {string} runtimeMode
 * @property {string | null} ownerInstanceId
 * @property {string} handoffState
 * @property {number} generation
 */

/**
 * @typedef {OwnershipRefusalDetails | OwnershipAllowedDetails} OwnershipDecision
 */

/**
 * @typedef {Object} OwnershipStoreLike
 * @property {unknown} [loadError]
 * @property {(query?: { channel?: string | null, botId?: string | null }) => unknown} [get]
 * @property {(query?: {
 *   botId?: string | null,
 *   authDir?: string | null,
 *   authDirFingerprint?: string | null,
 *   runtimeMode?: string,
 * }) => Partial<ChannelOwnershipEntry> | null | undefined} [findWhatsappAuthConflict]
 */

export const CHANNEL_OWNERSHIP_MODES = Object.freeze({
  LOCAL: /** @type {const} */ ('local'),
  CLOUD: /** @type {const} */ ('cloud'),
  HOSTED_IN_CLOUD: /** @type {const} */ ('hosted-in-cloud'),
});

export const HANDOFF_STATES = Object.freeze({
  IDLE: /** @type {const} */ ('idle'),
  PREPARED: /** @type {const} */ ('prepared'),
  DRAINED: /** @type {const} */ ('drained'),
  COMMITTED: /** @type {const} */ ('committed'),
  ABORTED: /** @type {const} */ ('aborted'),
});

/** @type {Readonly<Record<string, string>>} */
export const CHANNEL_TRANSPORTS = Object.freeze({
  feishu: 'outbound-websocket',
  dingtalk: 'outbound-websocket',
  wecom: 'outbound-websocket',
  qq: 'outbound-websocket',
  slack: 'outbound-websocket',
  discord: 'outbound-websocket',
  weixin: 'long-polling',
  telegram: 'long-polling',
  whatsapp: 'whatsapp-multidevice',
  office: 'outbound-websocket',
});

export const WHATSAPP_FENCE_FILENAME = '.dsh-ownership.json';
/** @type {Set<string>} */
export const VALID_RUNTIME_MODES = new Set(['local', 'cloud']);
/** @type {Set<string>} */
export const VALID_WHATSAPP_HANDOFF_MODES = new Set(['relink', 'exclusive-move']);
/** @type {Set<string>} */
export const PENDING_HANDOFF_STATES = new Set([HANDOFF_STATES.PREPARED, HANDOFF_STATES.DRAINED]);

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isObjectRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
export function cleanString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * @param {unknown} error
 * @returns {string | undefined}
 */
export function errorCode(error) {
  if (!isObjectRecord(error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

/**
 * @param {unknown} value
 * @returns {'local' | 'hosted-in-cloud' | null}
 */
export function normalizeOwnershipMode(value) {
  const raw = cleanString(value)?.toLowerCase();
  if (!raw) return null;
  if (raw === 'local') return CHANNEL_OWNERSHIP_MODES.LOCAL;
  if (raw === 'hosted-in-cloud' || raw === 'hosted_in_cloud' || raw === 'cloud') {
    return CHANNEL_OWNERSHIP_MODES.HOSTED_IN_CLOUD;
  }
  return null;
}

/**
 * @param {unknown} mode
 * @returns {boolean}
 */
export function isCloudHostedOwnership(mode) {
  return normalizeOwnershipMode(mode) === CHANNEL_OWNERSHIP_MODES.HOSTED_IN_CLOUD;
}

/**
 * @param {unknown} channel
 * @returns {string}
 */
export function channelTransportKind(channel) {
  const key = cleanString(channel)?.toLowerCase();
  return (key && CHANNEL_TRANSPORTS[key]) || 'unknown';
}

/**
 * @param {unknown} channel
 * @param {unknown} [botId]
 * @returns {string}
 */
export function ownershipKey(channel, botId = null) {
  const ch = cleanString(channel)?.toLowerCase();
  if (!ch) throw new TypeError('channel is required');
  const id = cleanString(botId);
  return id ? `${ch}:${id}` : ch;
}

/**
 * Structured error thrown when single-active channel ownership or atomic handoff rejects an operation.
 */
export class ChannelOwnershipError extends Error {
  /**
   * @param {OwnershipRefusalDetails | string} details
   */
  constructor(details) {
    /** @type {Partial<OwnershipRefusalDetails>} */
    const info = isObjectRecord(details)
      ? details
      : { message: String(details ?? 'Ownership conflict') };
    super(info.message || 'Channel start refused by single-active ownership guard');
    this.name = 'ChannelOwnershipError';
    /** @type {string} */
    this.code = info.code ?? 'channel-ownership-refused';
    /** @type {string} */
    this.reason = info.reason ?? 'ownership-conflict';
    /** @type {string | null} */
    this.channel = info.channel ?? null;
    /** @type {string | null} */
    this.botId = info.botId ?? null;
    /** @type {string} */
    this.transport = info.transport ?? 'unknown';
    /** @type {string | null} */
    this.ownershipMode = info.ownershipMode ?? null;
    /** @type {Readonly<Partial<OwnershipRefusalDetails>>} */
    this.details = Object.freeze({ ...info });
  }
}

/**
 * Build a frozen structured refusal payload for ownership or handoff rejections.
 *
 * @param {OwnershipRefusalDetails} params
 * @returns {Readonly<OwnershipRefusalDetails>}
 */
export function buildRefusal(params) {
  const ch = cleanString(params.channel)?.toLowerCase() ?? null;
  const generation = typeof params.generation === 'number' && Number.isInteger(params.generation)
    ? params.generation
    : null;
  return Object.freeze({
    allowed: /** @type {const} */ (false),
    code: params.code,
    reason: params.reason,
    channel: ch,
    botId: cleanString(params.botId),
    transport: params.transport ?? channelTransportKind(ch),
    ownershipMode: params.ownershipMode ?? null,
    runtimeMode: params.runtimeMode ?? 'local',
    ownerInstanceId: cleanString(params.ownerInstanceId),
    handoffState: cleanString(params.handoffState),
    generation,
    message: params.message,
  });
}

/**
 * Atomically write a JSON document using a sibling temporary file + rename.
 *
 * @param {string} filePath
 * @param {unknown} payload
 * @param {number} [mode]
 * @returns {Promise<void>}
 */
export async function atomicWriteJson(filePath, payload, mode = 0o600) {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode });
  await rename(tempPath, filePath);
}
