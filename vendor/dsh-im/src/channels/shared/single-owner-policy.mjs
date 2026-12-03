import { randomInt, randomUUID } from 'node:crypto';

import { t } from './i18n.mjs';
import { resolveWhaleAssistantPolicy } from './whale-policy.mjs';

/**
 * @typedef {'owner' | 'guest' | 'none'} SpeakerRole
 * @typedef {'private' | 'group'} SpeakerChatType
 */

/**
 * @typedef {Object} SpeakerMetadata
 * @property {SpeakerRole} role
 * @property {SpeakerChatType} chat
 */

/**
 * @typedef {Object} StoredOwner
 * @property {string} senderKey
 * @property {string} platformUserId
 * @property {string} displayName
 * @property {string} pairedAt
 * @property {'migrated' | 'paired' | 'manual'} source
 */

/**
 * @typedef {Object} StoredPending
 * @property {string} requestId
 * @property {string} code
 * @property {string} platformUserId
 * @property {string} displayName
 * @property {string} requestedAt
 * @property {string} lastSeenAt
 * @property {string} expiresAt
 */

/**
 * @typedef {Object} BotGateRecord
 * @property {string} channel
 * @property {string} botId
 * @property {StoredOwner | null} owner
 * @property {boolean} revoked
 * @property {StoredPending[]} pending
 */

/**
 * @typedef {Object} SingleOwnerDocument
 * @property {1} version
 * @property {Record<string, BotGateRecord>} bots
 */

/**
 * @typedef {Object} PublicOwner
 * @property {string} senderKey
 * @property {string} displayName
 * @property {string} pairedAt
 * @property {'migrated' | 'paired' | 'manual'} source
 */

/**
 * @typedef {Object} PublicPending
 * @property {string} requestId
 * @property {string} code
 * @property {string} displayName
 * @property {string} requestedAt
 * @property {string} lastSeenAt
 * @property {string} expiresAt
 */

/**
 * @typedef {Object} PolicyOverrideOptions
 * @property {boolean} [whaleAssistantEnabled]
 * @property {{ whaleAssistantEnabled?: unknown } | null} [config]
 * @property {Record<string, string | undefined> | NodeJS.ProcessEnv} [env]
 * @property {boolean} [cloudIsolatedHome]
 */

/**
 * @typedef {Object} LegacyOwnerResolution
 * @property {readonly string[]} candidates
 * @property {boolean} hadWildcard
 * @property {string | null} singleCandidate
 */

/**
 * @typedef {Object} GateHarnessLike
 * @property {{ isWhaleEnforced?: (harness: unknown) => (boolean | Promise<boolean>) } | null} [accessGate]
 * @property {() => Promise<{ agentPreset?: string | null } | null | undefined>} [agentPresetSettings]
 */

/**
 * @typedef {PolicyOverrideOptions & {
 *   channel: string,
 *   botId: string,
 *   botConfig?: Record<string, unknown> | null,
 *   senderId?: unknown,
 *   senderAlternateIds?: unknown[],
 *   displayName?: unknown,
 *   chatType?: string,
 *   preset?: string | null,
 *   home?: string | undefined,
 *   now?: number,
 * }} GateEvaluateInboundParams
 */

export const SINGLE_OWNER_CHANNELS = Object.freeze([
  'weixin',
  'whatsapp',
  'telegram',
  'feishu',
  'qq',
  'dingtalk',
  'wecom',
  'slack',
  'discord',
]);

/** @type {Set<string>} */
export const CHANNEL_SET = new Set(SINGLE_OWNER_CHANNELS);

export const PAIRING_TTL_MS = 60 * 60 * 1000;
export const MAX_PENDING_PAIRINGS = 20;

const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIRING_CODE_LENGTH = 6;
export const OWNER_KEY_PATTERN = /^im_owner_[a-f0-9]{32}$/;
export const REQUEST_ID_PATTERN = /^im_pair_[a-f0-9]{32}$/;

/** @type {Set<string>} */
const VALID_ROLES = new Set(['owner', 'guest', 'none']);
/** @type {Set<string>} */
const VALID_CHATS = new Set(['private', 'group']);
/** @type {Set<string>} */
const WHALE_MANAGED_PRESETS = new Set(['whale-girl', 'dsh-bot', 'dsh-bot-worker']);

export const WHALE_RESTRICTED_COMMAND_PATTERN = /^\/(?:workspace|workspacelist|sessionlist|session|preset|presetlist|new)(?=$|\s)/iu;

/** @type {Readonly<{ version: 1, bots: Record<string, BotGateRecord> }>} */
export const EMPTY_DOCUMENT = Object.freeze({
  version: /** @type {const} */ (1),
  bots: Object.freeze({}),
});

/** @type {Readonly<Record<SpeakerRole, number>>} */
const ROLE_RANK = Object.freeze({ none: 0, guest: 1, owner: 2 });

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
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
export function cleanDisplayName(value, fallback = 'IM 用户') {
  const cleaned = cleanString(value);
  return (cleaned ?? t(fallback)).replace(/[\r\n\t]+/g, ' ').slice(0, 80);
}

/**
 * @param {unknown} error
 * @returns {string | undefined}
 */
export function errorCode(error) {
  if (error === null || typeof error !== 'object' || !('code' in error)) return undefined;
  const code = /** @type {{ code?: unknown }} */ (error).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * @param {unknown} channel
 * @returns {asserts channel is string}
 */
export function assertSupportedChannel(channel) {
  if (typeof channel !== 'string' || !CHANNEL_SET.has(channel)) {
    throw new TypeError(`Unsupported single-owner IM channel: ${String(channel)}`);
  }
}

/**
 * @param {unknown} channel
 * @returns {boolean}
 */
export function isSingleOwnerChannel(channel) {
  return typeof channel === 'string' && CHANNEL_SET.has(channel);
}

/** @returns {string} */
export function deriveOwnerSenderKey() {
  return `im_owner_${randomUUID().replaceAll('-', '')}`;
}

/** @returns {string} */
export function derivePairingRequestId() {
  return `im_pair_${randomUUID().replaceAll('-', '')}`;
}

/** @returns {string} */
export function generatePairingCode() {
  let code = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i += 1) {
    code += PAIRING_CODE_ALPHABET[randomInt(0, PAIRING_CODE_ALPHABET.length)];
  }
  return code;
}

/**
 * @param {unknown} text
 * @returns {boolean}
 */
export function isWhaleRestrictedCommand(text) {
  return typeof text === 'string' && WHALE_RESTRICTED_COMMAND_PATTERN.test(text.trim());
}

/**
 * @param {string} [text]
 * @returns {string}
 */
export function whaleRestrictedCommandReply(text = '') {
  const normalized = typeof text === 'string' ? text.trim().toLowerCase() : '';
  if (/^\/new(?=$|\s)/u.test(normalized)) {
    return t('鲸鱼娘只有一条常驻对话，继续发送消息即可。');
  }
  return t('鲸鱼娘单人私人助理模式下，IM 仅支持直接对话与基础控制，不支持通过斜杠命令切换工作区、会话或预设，请在桌面端设置中调整。');
}

/**
 * @param {{ role?: string, chat?: string }} [options]
 * @returns {Readonly<SpeakerMetadata>}
 */
export function createSpeakerMetadata(options = {}) {
  const role = typeof options.role === 'string' && VALID_ROLES.has(options.role)
    ? /** @type {SpeakerRole} */ (options.role)
    : 'none';
  const chat = typeof options.chat === 'string' && VALID_CHATS.has(options.chat)
    ? /** @type {SpeakerChatType} */ (options.chat)
    : 'private';
  return Object.freeze({ role, chat });
}

/**
 * @param {unknown} speaker
 * @returns {Readonly<SpeakerMetadata> | null}
 */
export function normalizeSpeakerMetadata(speaker) {
  if (!isObjectRecord(speaker)) return null;
  if (typeof speaker.role !== 'string' || !VALID_ROLES.has(speaker.role)) return null;
  if (typeof speaker.chat !== 'string' || !VALID_CHATS.has(speaker.chat)) return null;
  return Object.freeze({
    role: /** @type {SpeakerRole} */ (speaker.role),
    chat: /** @type {SpeakerChatType} */ (speaker.chat),
  });
}

/**
 * Attach irreversible speaker taint metadata to an inbound message or options
 * object. Once stamped, a lower-trust role cannot be upgraded in place.
 *
 * @template T
 * @param {T} target
 * @param {{ role?: string, chat?: string } | null | undefined} speaker
 * @returns {T}
 */
export function attachImmutableSpeaker(target, speaker) {
  if (!target || typeof target !== 'object') return target;
  const targetRecord = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (target));
  const next = createSpeakerMetadata(speaker ?? undefined);
  const existing = normalizeSpeakerMetadata(targetRecord.speaker);
  if (existing && ROLE_RANK[next.role] > ROLE_RANK[existing.role]) {
    throw new Error(`Refusing to upgrade immutable speaker role from ${existing.role} to ${next.role}`);
  }
  const existingDescriptor = Object.getOwnPropertyDescriptor(target, 'speaker');
  if (existingDescriptor && existingDescriptor.configurable === false) {
    return target;
  }
  Object.defineProperty(target, 'speaker', {
    value: next,
    writable: false,
    configurable: false,
    enumerable: true,
  });
  return target;
}

/**
 * @param {string} prefix
 * @param {{ role?: string, chat?: string } | null | undefined} speaker
 * @param {string} [uuid]
 * @returns {string}
 */
export function formatSpeakerRpcId(prefix, speaker, uuid = randomUUID()) {
  const safePrefix = cleanString(prefix) ?? 'im';
  const normalized = normalizeSpeakerMetadata(speaker);
  if (!normalized) return `${safePrefix}-${uuid}`;
  return `${safePrefix}-${normalized.role}-${normalized.chat}-${uuid}`;
}

/**
 * @param {unknown} rpcId
 * @returns {Readonly<SpeakerMetadata> | null}
 */
export function parseSpeakerFromRpcId(rpcId) {
  if (typeof rpcId !== 'string' || !rpcId) return null;
  const match = /^[a-z0-9_]+-(owner|guest|none)-(private|group)-[a-f0-9-]+$/i.exec(rpcId.trim());
  if (!match) return null;
  return createSpeakerMetadata({
    role: match[1].toLowerCase(),
    chat: match[2].toLowerCase(),
  });
}

/**
 * Determine whether a bot is subject to Whale single-owner private-assistant
 * enforcement. Bots explicitly bound to a non-whale-girl / non-dsh-bot preset
 * retain their original channel policy.
 *
 * @param {PolicyOverrideOptions & { preset?: string | null, home?: string | undefined }} [options]
 * @returns {boolean}
 */
export function isWhalePolicyEnforced(options = {}) {
  const normalizedPreset = cleanString(options.preset);
  if (normalizedPreset) {
    return WHALE_MANAGED_PRESETS.has(normalizedPreset);
  }
  const home = options.home !== undefined ? options.home : process.env.DSH_HOME;
  const { enabled, imDefault } = resolveWhaleAssistantPolicy({
    home,
    whaleAssistantEnabled: options.whaleAssistantEnabled,
    config: options.config,
    env: options.env,
    cloudIsolatedHome: options.cloudIsolatedHome,
    throwOnMalformedJson: false,
  });
  return enabled && imDefault;
}

/**
 * @param {GateHarnessLike | null | undefined} harness
 * @param {PolicyOverrideOptions & { home?: string | undefined }} [options]
 * @returns {Promise<boolean>}
 */
export async function isWhaleEnforcedForHarness(harness, options = {}) {
  if (typeof harness?.accessGate?.isWhaleEnforced === 'function') {
    return harness.accessGate.isWhaleEnforced(harness);
  }
  let preset = null;
  if (typeof harness?.agentPresetSettings === 'function') {
    try {
      preset = (await harness.agentPresetSettings())?.agentPreset ?? null;
    } catch {
      preset = null;
    }
  }
  return isWhalePolicyEnforced({
    preset,
    home: options.home ?? process.env.DSH_HOME,
    whaleAssistantEnabled: options.whaleAssistantEnabled,
    config: options.config,
    env: options.env,
    cloudIsolatedHome: options.cloudIsolatedHome,
  });
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
function normalizeWhatsappComparableId(value) {
  const cleaned = cleanString(value);
  if (!cleaned) return null;
  if (cleaned === '*') return '*';
  const stripped = cleaned.toLowerCase().replace(/^\+/, '');
  const atIndex = stripped.indexOf('@');
  const local = atIndex >= 0 ? stripped.slice(0, atIndex) : stripped;
  const colonIndex = local.indexOf(':');
  const digits = colonIndex >= 0 ? local.slice(0, colonIndex) : local;
  return digits || stripped;
}

/**
 * @param {string} channel
 * @param {unknown} value
 * @returns {string | null}
 */
export function canonicalSenderId(channel, value) {
  const cleaned = cleanString(value);
  if (!cleaned) return null;
  if (cleaned === '*') return '*';
  if (channel === 'whatsapp') return normalizeWhatsappComparableId(cleaned);
  return cleaned;
}

/**
 * @param {string[]} raw
 * @param {() => void} markWildcard
 * @param {unknown} value
 * @returns {void}
 */
function pushCandidateValue(raw, markWildcard, value) {
  const id = cleanString(value);
  if (!id) return;
  if (id === '*') {
    markWildcard();
    return;
  }
  raw.push(id);
}

/**
 * @param {Record<string, unknown>} config
 * @param {(value: unknown) => void} push
 * @returns {void}
 */
function collectFeishuCandidates(config, push) {
  const list = Array.isArray(config.ownerOpenIds)
    ? config.ownerOpenIds
    : (config.ownerOpenId ? [config.ownerOpenId] : []);
  for (const entry of list) push(entry);
}

/**
 * @param {Record<string, unknown>} config
 * @param {(value: unknown) => void} push
 * @returns {void}
 */
function collectDingtalkCandidates(config, push) {
  const rawEntries = config.approvedSenders;
  const entries = Array.isArray(rawEntries)
    ? rawEntries
    : (rawEntries instanceof Set ? [...rawEntries] : []);
  for (const entry of entries) {
    push(typeof entry === 'string' ? entry : (isObjectRecord(entry) ? entry.staffId : undefined));
  }
}

/**
 * @param {Record<string, unknown>} config
 * @param {(value: unknown) => void} push
 * @param {() => void} markWildcard
 * @returns {void}
 */
function collectTelegramCandidates(config, push, markWildcard) {
  const mode = cleanString(config.accessMode) ?? 'compatible';
  if (mode === 'private-allowlist' && Array.isArray(config.allowedUsers)) {
    for (const entry of config.allowedUsers) push(String(entry));
    return;
  }
  if (mode === 'compatible') markWildcard();
}

/**
 * @param {Record<string, unknown>} config
 * @param {(value: unknown) => void} push
 * @param {() => void} markWildcard
 * @returns {void}
 */
function collectWhatsappCandidates(config, push, markWildcard) {
  const mode = cleanString(config.accessMode) ?? 'self-only';
  if (mode === 'open') {
    markWildcard();
  } else if (mode === 'self-only') {
    push(config.accountJid);
  } else if (mode === 'private-allowlist' && Array.isArray(config.allowedNumbers)) {
    for (const entry of config.allowedNumbers) push(entry);
  }
}

/**
 * @param {Record<string, unknown>} config
 * @param {(value: unknown) => void} push
 * @returns {void}
 */
function collectDefaultLegacyCandidates(config, push) {
  const explicit = Array.isArray(config.allowedSenders)
    ? config.allowedSenders
    : (config.ownerUserId ? [config.ownerUserId] : []);
  for (const entry of explicit) push(entry);
}

/** @type {Record<string, (config: Record<string, unknown>, push: (value: unknown) => void, markWildcard: () => void) => void>} */
const LEGACY_CHANNEL_COLLECTORS = {
  weixin: (config, push) => push(config.ownerUserId),
  feishu: (config, push) => collectFeishuCandidates(config, push),
  qq: (config, push) => push(config.ownerUserOpenid),
  dingtalk: (config, push) => collectDingtalkCandidates(config, push),
  telegram: collectTelegramCandidates,
  whatsapp: collectWhatsappCandidates,
};

/**
 * Extract legacy allowlist candidates for smooth single-owner migration.
 * - Exactly 1 explicit non-'*' ID -> smooth auto-upgrade as sole owner.
 * - '*', multiple IDs, or empty -> fail-closed (singleCandidate: null).
 *
 * @param {string} channel
 * @param {Record<string, unknown> | null | undefined} [botConfig]
 * @returns {Readonly<LegacyOwnerResolution>}
 */
export function resolveLegacyOwnerCandidates(channel, botConfig = {}) {
  assertSupportedChannel(channel);
  const config = isObjectRecord(botConfig) ? botConfig : {};
  /** @type {string[]} */
  const raw = [];
  let hadWildcard = false;
  const markWildcard = () => { hadWildcard = true; };
  /** @param {unknown} value */
  const push = (value) => pushCandidateValue(raw, markWildcard, value);

  const collector = LEGACY_CHANNEL_COLLECTORS[channel] ?? collectDefaultLegacyCandidates;
  collector(config, push, markWildcard);

  /** @type {string[]} */
  const deduped = [];
  /** @type {Set<string>} */
  const seen = new Set();
  for (const id of raw) {
    const comparable = canonicalSenderId(channel, id);
    if (!comparable || comparable === '*') {
      hadWildcard = true;
      continue;
    }
    if (!seen.has(comparable)) {
      seen.add(comparable);
      deduped.push(id);
    }
  }
  const singleCandidate = !hadWildcard && deduped.length === 1 ? deduped[0] : null;
  return Object.freeze({
    candidates: Object.freeze(deduped),
    hadWildcard,
    singleCandidate,
  });
}

/**
 * @param {StoredOwner | null | undefined} owner
 * @returns {Readonly<PublicOwner> | null}
 */
export function publicOwner(owner) {
  if (!owner) return null;
  return Object.freeze({
    senderKey: owner.senderKey,
    displayName: owner.displayName,
    pairedAt: owner.pairedAt,
    source: owner.source,
  });
}

/**
 * @param {StoredPending} entry
 * @returns {Readonly<PublicPending>}
 */
export function publicPending(entry) {
  return Object.freeze({
    requestId: entry.requestId,
    code: entry.code,
    displayName: entry.displayName,
    requestedAt: entry.requestedAt,
    lastSeenAt: entry.lastSeenAt,
    expiresAt: entry.expiresAt,
  });
}

/**
 * @param {unknown} value
 * @returns {StoredOwner | null}
 */
function normalizeStoredOwner(value) {
  if (!isObjectRecord(value)) return null;
  const senderKey = cleanString(value.senderKey);
  const platformUserId = cleanString(value.platformUserId);
  if (!senderKey || !OWNER_KEY_PATTERN.test(senderKey) || !platformUserId || platformUserId === '*') {
    return null;
  }
  const src = value.source;
  /** @type {StoredOwner['source']} */
  const source = src === 'migrated' || src === 'paired' || src === 'manual' ? src : 'paired';
  return {
    senderKey,
    platformUserId,
    displayName: cleanDisplayName(value.displayName, '已配对主人'),
    pairedAt: cleanString(value.pairedAt) ?? new Date().toISOString(),
    source,
  };
}

/**
 * @param {unknown} value
 * @returns {StoredPending | null}
 */
function normalizeStoredPending(value) {
  if (!isObjectRecord(value)) return null;
  const requestId = cleanString(value.requestId);
  const code = cleanString(value.code)?.toUpperCase();
  const platformUserId = cleanString(value.platformUserId);
  const requestedAt = cleanString(value.requestedAt);
  const lastSeenAt = cleanString(value.lastSeenAt) ?? requestedAt;
  const expiresAt = cleanString(value.expiresAt);
  if (!requestId || !REQUEST_ID_PATTERN.test(requestId) || !code
    || !platformUserId || platformUserId === '*' || !requestedAt || !lastSeenAt || !expiresAt) {
    return null;
  }
  return {
    requestId,
    code,
    platformUserId,
    displayName: cleanDisplayName(value.displayName),
    requestedAt,
    lastSeenAt,
    expiresAt,
  };
}

/**
 * @param {unknown} value
 * @returns {SingleOwnerDocument}
 */
export function normalizeDocument(value) {
  if (!isObjectRecord(value) || value.version !== 1 || !isObjectRecord(value.bots)) {
    return structuredClone(EMPTY_DOCUMENT);
  }
  /** @type {Record<string, BotGateRecord>} */
  const bots = {};
  for (const [key, entry] of Object.entries(value.bots)) {
    if (!isObjectRecord(entry)) continue;
    const channel = cleanString(entry.channel);
    const botId = cleanString(entry.botId);
    if (!channel || !CHANNEL_SET.has(channel) || !botId) continue;
    const owner = normalizeStoredOwner(entry.owner);
    /** @type {StoredPending[]} */
    const pending = [];
    if (Array.isArray(entry.pending)) {
      for (const item of entry.pending) {
        const normalized = normalizeStoredPending(item);
        if (normalized) pending.push(normalized);
        if (pending.length >= MAX_PENDING_PAIRINGS) break;
      }
    }
    bots[key] = {
      channel,
      botId,
      owner,
      revoked: entry.revoked === true,
      pending,
    };
  }
  return { version: 1, bots };
}

/**
 * @param {string} code
 * @returns {string}
 */
export function pairingGuideText(code) {
  return t(
    '此机器人已启用单人私人助理模式，尚未绑定唯一主人。请在桌面端「IM机器人」设置中核对并确认配对码 {code}（1 小时内有效）。',
    { code },
  );
}
