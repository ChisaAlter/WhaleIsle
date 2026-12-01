import {
  assertSupportedChannel,
  canonicalSenderId,
  cleanDisplayName,
  cleanString,
  createSpeakerMetadata,
  derivePairingRequestId,
  generatePairingCode,
  isObjectRecord,
  pairingGuideText,
  publicOwner,
  publicPending,
  resolveLegacyOwnerCandidates,
} from './single-owner-policy.mjs';

/**
 * @typedef {import('./single-owner-policy.mjs').BotGateRecord} BotGateRecord
 * @typedef {import('./single-owner-policy.mjs').GateEvaluateInboundParams} GateEvaluateInboundParams
 * @typedef {import('./single-owner-policy.mjs').GateHarnessLike} GateHarnessLike
 * @typedef {import('./single-owner-policy.mjs').PolicyOverrideOptions} PolicyOverrideOptions
 * @typedef {import('./single-owner-policy.mjs').PublicOwner} PublicOwner
 * @typedef {import('./single-owner-policy.mjs').PublicPending} PublicPending
 * @typedef {import('./single-owner-policy.mjs').SpeakerMetadata} SpeakerMetadata
 * @typedef {import('./single-owner-policy.mjs').StoredOwner} StoredOwner
 * @typedef {import('./single-owner-policy.mjs').StoredPending} StoredPending
 */

/**
 * @typedef {Object} BotGatePublicStatus
 * @property {string} channel
 * @property {string | null} botId
 * @property {'single-owner'} mode
 * @property {Readonly<PublicOwner> | null} owner
 * @property {readonly Readonly<PublicPending>[]} pending
 * @property {number} ttlMs
 * @property {number} maxPending
 */

/**
 * @typedef {Object} InboundEvaluationResult
 * @property {boolean} enforced
 * @property {boolean} allowed
 * @property {string} reason
 * @property {Readonly<SpeakerMetadata>} speaker
 * @property {Readonly<PublicOwner> | null} [owner]
 * @property {Readonly<PublicPending>} [pairing]
 * @property {string | null} replyText
 */

/**
 * @typedef {Object} GateHostAdapter
 * @property {(preset?: string | null) => boolean} isWhaleEnforcedSync
 * @property {(options: PolicyOverrideOptions & { preset?: string | null, home?: string | undefined }) => boolean} isWhaleEnforced
 * @property {(options?: { channel?: string, botId?: string, botConfig?: Record<string, unknown> | null, senderId?: unknown }) => boolean} isOwner
 * @property {(params: { channel: string, botId: string, botConfig?: Record<string, unknown> | null }) => string | null} ownerPlatformUserId
 * @property {(params: Record<string, unknown>) => Promise<Readonly<InboundEvaluationResult>>} evaluateInbound
 * @property {(params: { channel: string, botId: string, botConfig?: Record<string, unknown> | null }) => Readonly<BotGatePublicStatus>} publicStatus
 */

/**
 * @param {string} channel
 * @param {{ platformUserId?: string } | null | undefined} owner
 * @param {unknown} senderId
 * @returns {boolean}
 */
export function matchesOwner(channel, owner, senderId) {
  if (!owner || !owner.platformUserId || owner.platformUserId === '*') return false;
  const ownerComparable = canonicalSenderId(channel, owner.platformUserId);
  const senderComparable = canonicalSenderId(channel, senderId);
  if (!ownerComparable || !senderComparable || ownerComparable === '*' || senderComparable === '*') {
    return false;
  }
  return ownerComparable === senderComparable;
}

/**
 * @param {BotGateRecord} record
 * @param {number} nowMs
 * @returns {boolean}
 */
export function pruneExpiredPending(record, nowMs) {
  const before = record.pending.length;
  record.pending = record.pending.filter((entry) => {
    const exp = Date.parse(entry.expiresAt);
    return Number.isFinite(exp) && exp > nowMs;
  });
  return record.pending.length !== before;
}

/**
 * @param {BotGateRecord} record
 * @param {string} channel
 * @param {Record<string, unknown> | null | undefined} botConfig
 * @param {number} nowMs
 * @param {(candidateId: string, existingKey: string | null) => string} stableKeyFn
 * @returns {boolean}
 */
export function syncMigratedOwner(record, channel, botConfig, nowMs, stableKeyFn) {
  if (record.revoked) return false;
  if (record.owner && record.owner.source !== 'migrated') return false;
  if (!isObjectRecord(botConfig)) return false;

  const legacy = resolveLegacyOwnerCandidates(channel, botConfig);
  if (!legacy.singleCandidate) {
    if (record.owner?.source === 'migrated') {
      record.owner = null;
      return true;
    }
    return false;
  }
  const existingComparable = record.owner
    ? canonicalSenderId(channel, record.owner.platformUserId)
    : null;
  const candidateComparable = canonicalSenderId(channel, legacy.singleCandidate);
  if (existingComparable && existingComparable === candidateComparable) return false;

  record.owner = {
    senderKey: stableKeyFn(legacy.singleCandidate, record.owner?.senderKey ?? null),
    platformUserId: legacy.singleCandidate,
    displayName: cleanDisplayName(botConfig.ownerDisplayName, '已迁移主人'),
    pairedAt: new Date(nowMs).toISOString(),
    source: 'migrated',
  };
  record.pending = [];
  return true;
}

/**
 * @param {StoredPending[]} pendingList
 * @returns {string}
 */
function allocateUniquePairingCode(pendingList) {
  const usedCodes = new Set(pendingList.map((item) => item.code));
  let code = generatePairingCode();
  for (let attempt = 0; attempt < 8 && usedCodes.has(code); attempt += 1) {
    code = generatePairingCode();
  }
  return code;
}

/**
 * @param {string} channel
 * @param {StoredOwner | null} owner
 * @param {string} normalizedSender
 * @param {unknown[] | undefined} alternateIds
 * @returns {boolean}
 */
export function matchesAnySenderId(channel, owner, normalizedSender, alternateIds) {
  const candidates = [normalizedSender];
  if (Array.isArray(alternateIds)) {
    for (const alt of alternateIds) {
      const cleaned = cleanString(alt);
      if (cleaned) candidates.push(cleaned);
    }
  }
  return candidates.some((candidate) => candidate !== '*' && matchesOwner(channel, owner, candidate));
}

/**
 * @param {{
 *   record: BotGateRecord,
 *   channel: string,
 *   chat: 'private' | 'group',
 *   matchedOwner: boolean,
 *   normalizedSender: string,
 *   displayName: unknown,
 *   now: number,
 *   ttlMs: number,
 *   maxPending: number,
 *   dirty: boolean,
 *   persist: () => Promise<void>,
 * }} ctx
 * @returns {Promise<Readonly<InboundEvaluationResult>>}
 */
export async function resolveInboundDecision(ctx) {
  const { record, chat, matchedOwner } = ctx;
  if (chat === 'group') {
    if (ctx.dirty) await ctx.persist();
    return Object.freeze({
      enforced: true,
      allowed: false,
      reason: 'group-forbidden',
      speaker: createSpeakerMetadata({ role: matchedOwner ? 'owner' : 'none', chat: 'group' }),
      replyText: null,
    });
  }
  if (matchedOwner) {
    if (ctx.dirty) await ctx.persist();
    return Object.freeze({
      enforced: true,
      allowed: true,
      reason: 'owner',
      speaker: createSpeakerMetadata({ role: 'owner', chat: 'private' }),
      owner: publicOwner(record.owner),
      replyText: null,
    });
  }
  if (record.owner) {
    if (ctx.dirty) await ctx.persist();
    return Object.freeze({
      enforced: true,
      allowed: false,
      reason: 'not-owner',
      speaker: createSpeakerMetadata({ role: 'none', chat: 'private' }),
      replyText: null,
    });
  }
  return upsertPendingPairing(ctx);
}

/**
 * @param {{
 *   record: BotGateRecord,
 *   channel: string,
 *   normalizedSender: string,
 *   displayName: unknown,
 *   now: number,
 *   ttlMs: number,
 *   maxPending: number,
 *   dirty: boolean,
 *   persist: () => Promise<void>,
 * }} ctx
 * @returns {Promise<Readonly<InboundEvaluationResult>>}
 */
async function upsertPendingPairing(ctx) {
  const { record, channel, normalizedSender, now } = ctx;
  let dirty = ctx.dirty;
  const senderComparable = canonicalSenderId(channel, normalizedSender);
  const isoNow = new Date(now).toISOString();
  const isoExpires = new Date(now + ctx.ttlMs).toISOString();
  let entry = record.pending.find(
    (item) => canonicalSenderId(channel, item.platformUserId) === senderComparable,
  );
  if (entry) {
    entry.lastSeenAt = isoNow;
    entry.expiresAt = isoExpires;
    if (cleanString(ctx.displayName)) entry.displayName = cleanDisplayName(ctx.displayName);
    dirty = true;
  } else {
    if (record.pending.length >= ctx.maxPending) {
      if (dirty) await ctx.persist();
      return Object.freeze({
        enforced: true,
        allowed: false,
        reason: 'pairing-flood-limit',
        speaker: createSpeakerMetadata({ role: 'none', chat: 'private' }),
        replyText: null,
      });
    }
    entry = {
      requestId: derivePairingRequestId(),
      code: allocateUniquePairingCode(record.pending),
      platformUserId: normalizedSender,
      displayName: cleanDisplayName(ctx.displayName),
      requestedAt: isoNow,
      lastSeenAt: isoNow,
      expiresAt: isoExpires,
    };
    record.pending.push(entry);
    dirty = true;
  }
  if (dirty) await ctx.persist();
  return Object.freeze({
    enforced: true,
    allowed: false,
    reason: 'pairing-required',
    speaker: createSpeakerMetadata({ role: 'none', chat: 'private' }),
    pairing: publicPending(entry),
    replyText: pairingGuideText(entry.code),
  });
}

/**
 * @param {PolicyOverrideOptions} options
 * @returns {PolicyOverrideOptions}
 */
export function pickPolicyOverrides(options) {
  return {
    ...(options.whaleAssistantEnabled !== undefined ? { whaleAssistantEnabled: options.whaleAssistantEnabled } : {}),
    ...(options.config !== undefined ? { config: options.config } : {}),
    ...(options.env !== undefined ? { env: options.env } : {}),
    ...(options.cloudIsolatedHome !== undefined ? { cloudIsolatedHome: options.cloudIsolatedHome } : {}),
  };
}

/**
 * Bind a lightweight per-bot gate facade for bridges, runtimes, and slash command guards.
 *
 * @template TGate
 * @param {TGate & {
 *   isWhaleEnforced: (options?: PolicyOverrideOptions & { preset?: string | null, home?: string | undefined }) => boolean,
 *   isOwner: (options?: { channel?: string, botId?: string, botConfig?: Record<string, unknown> | null, senderId?: unknown }) => boolean,
 *   ownerPlatformUserId: (params: { channel: string, botId: string, botConfig?: Record<string, unknown> | null }) => string | null,
 *   evaluateInbound: (params: GateEvaluateInboundParams) => Promise<Readonly<InboundEvaluationResult>>,
 *   publicStatus: (params: { channel: string, botId: string, botConfig?: Record<string, unknown> | null }) => Readonly<BotGatePublicStatus>,
 * }} gate
 * @param {string | undefined} defaultHome
 * @param {PolicyOverrideOptions & {
 *   channel: string,
 *   botId: string,
 *   botConfig?: Record<string, unknown> | null,
 *   getBotConfig?: () => (Record<string, unknown> | null | undefined),
 *   getPreset?: () => (string | null | undefined),
 *   home?: string | undefined,
 * }} params
 */
export function createBotGateFacade(gate, defaultHome, params) {
  const channel = params.channel;
  assertSupportedChannel(channel);
  const id = cleanString(params.botId);
  if (!id) throw new TypeError('botId is required');
  const home = params.home !== undefined ? params.home : defaultHome;
  const policyOverrides = pickPolicyOverrides(params);
  const resolveConfig = () => (typeof params.getBotConfig === 'function' ? params.getBotConfig() : params.botConfig);
  /** @param {GateHarnessLike | null | undefined} harness */
  const resolvePreset = async (harness) => {
    if (typeof params.getPreset === 'function') return params.getPreset() ?? null;
    if (typeof harness?.agentPresetSettings === 'function') {
      return (await harness.agentPresetSettings())?.agentPreset ?? null;
    }
    return null;
  };
  return Object.freeze({
    channel,
    botId: id,
    gate,
    /** @param {string | null} [preset] */
    isWhaleEnforcedSync: (preset = null) => gate.isWhaleEnforced({
      preset: preset ?? (typeof params.getPreset === 'function' ? (params.getPreset() ?? null) : null),
      home: home ?? process.env.DSH_HOME,
      ...policyOverrides,
    }),
    /** @param {GateHarnessLike | null} [harness] */
    isWhaleEnforced: async (harness) => gate.isWhaleEnforced({
      preset: await resolvePreset(harness),
      home: home ?? process.env.DSH_HOME,
      ...policyOverrides,
    }),
    /** @param {unknown} senderId */
    isOwner: (senderId) => gate.isOwner({
      channel,
      botId: id,
      botConfig: resolveConfig(),
      senderId,
    }),
    getOwnerPlatformUserId: () => gate.ownerPlatformUserId({
      channel,
      botId: id,
      botConfig: resolveConfig(),
    }),
    /**
     * @param {{
     *   senderId?: unknown,
     *   senderAlternateIds?: unknown[],
     *   displayName?: unknown,
     *   chatType?: string,
     *   harness?: GateHarnessLike | null,
     *   preset?: string | null,
     * }} [inbound]
     */
    evaluateInbound: async (inbound = {}) => {
      const effectivePreset = inbound.preset !== undefined
        ? inbound.preset
        : await resolvePreset(inbound.harness);
      return gate.evaluateInbound({
        channel,
        botId: id,
        botConfig: resolveConfig(),
        senderId: inbound.senderId,
        senderAlternateIds: inbound.senderAlternateIds,
        displayName: inbound.displayName,
        chatType: inbound.chatType,
        preset: effectivePreset,
        home: home ?? process.env.DSH_HOME,
        ...policyOverrides,
      });
    },
    publicStatus: () => gate.publicStatus({
      channel,
      botId: id,
      botConfig: resolveConfig(),
    }),
  });
}
