import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import {
  EMPTY_DOCUMENT,
  MAX_PENDING_PAIRINGS,
  OWNER_KEY_PATTERN,
  PAIRING_TTL_MS,
  SINGLE_OWNER_CHANNELS,
  WHALE_RESTRICTED_COMMAND_PATTERN,
  assertSupportedChannel,
  attachImmutableSpeaker,
  canonicalSenderId,
  cleanDisplayName,
  cleanString,
  createSpeakerMetadata,
  deriveOwnerSenderKey,
  derivePairingRequestId,
  errorCode,
  formatSpeakerRpcId,
  generatePairingCode,
  isObjectRecord,
  isSingleOwnerChannel,
  isWhaleEnforcedForHarness,
  isWhalePolicyEnforced,
  isWhaleRestrictedCommand,
  normalizeDocument,
  normalizeSpeakerMetadata,
  parseSpeakerFromRpcId,
  publicOwner,
  publicPending,
  resolveLegacyOwnerCandidates,
  whaleRestrictedCommandReply,
} from './single-owner-policy.mjs';
import {
  createBotGateFacade,
  matchesAnySenderId,
  matchesOwner,
  pruneExpiredPending,
  resolveInboundDecision,
  syncMigratedOwner,
} from './single-owner-inbound.mjs';

export {
  MAX_PENDING_PAIRINGS,
  PAIRING_TTL_MS,
  SINGLE_OWNER_CHANNELS,
  WHALE_RESTRICTED_COMMAND_PATTERN,
  attachImmutableSpeaker,
  createSpeakerMetadata,
  deriveOwnerSenderKey,
  derivePairingRequestId,
  formatSpeakerRpcId,
  generatePairingCode,
  isSingleOwnerChannel,
  isWhaleEnforcedForHarness,
  isWhalePolicyEnforced,
  isWhaleRestrictedCommand,
  normalizeSpeakerMetadata,
  parseSpeakerFromRpcId,
  resolveLegacyOwnerCandidates,
  whaleRestrictedCommandReply,
};

/**
 * @typedef {import('./single-owner-policy.mjs').BotGateRecord} BotGateRecord
 * @typedef {import('./single-owner-policy.mjs').PolicyOverrideOptions} PolicyOverrideOptions
 * @typedef {import('./single-owner-policy.mjs').PublicOwner} PublicOwner
 * @typedef {import('./single-owner-policy.mjs').PublicPending} PublicPending
 * @typedef {import('./single-owner-policy.mjs').SingleOwnerDocument} SingleOwnerDocument
 * @typedef {import('./single-owner-policy.mjs').StoredOwner} StoredOwner
 * @typedef {import('./single-owner-inbound.mjs').BotGatePublicStatus} BotGatePublicStatus
 * @typedef {import('./single-owner-inbound.mjs').InboundEvaluationResult} InboundEvaluationResult
 */

/**
 * @typedef {Object} OwnerChangeEvent
 * @property {'approve' | 'revoke'} action
 * @property {string} channel
 * @property {string} botId
 * @property {string | undefined} [platformUserId]
 * @property {string | null} senderKey
 */

/**
 * Centralized single-owner private-assistant access gate and cross-channel
 * pending-pairing store for all 9 IM channels (excluding AI Office Connector).
 */
export class SingleOwnerAccessGate {
  /** @type {string | null} */
  #path;
  /** @type {number} */
  #ttlMs;
  /** @type {number} */
  #maxPending;
  /** @type {() => number} */
  #clock;
  /** @type {string | undefined} */
  #defaultHome;
  /** @type {PolicyOverrideOptions} */
  #policyOptions;
  /** @type {SingleOwnerDocument} */
  #state = structuredClone(EMPTY_DOCUMENT);
  /** @type {Promise<void>} */
  #writeQueue = Promise.resolve();
  /** @type {Set<(event: OwnerChangeEvent) => unknown>} */
  #ownerListeners = new Set();
  /** @type {Map<string, string>} */
  #migratedKeys = new Map();
  /** @type {Map<string, () => unknown>} */
  #botConfigSources = new Map();

  /**
   * @param {PolicyOverrideOptions & {
   *   path?: string | null,
   *   ttlMs?: number,
   *   maxPending?: number,
   *   clock?: () => number,
   *   home?: string | undefined,
   * }} [options]
   */
  constructor(options = {}) {
    const ttl = options.ttlMs ?? PAIRING_TTL_MS;
    const maxPending = options.maxPending ?? MAX_PENDING_PAIRINGS;
    this.#path = cleanString(options.path);
    this.#ttlMs = Number.isFinite(ttl) && ttl > 0 ? Math.floor(ttl) : PAIRING_TTL_MS;
    this.#maxPending = Number.isInteger(maxPending) && maxPending > 0
      ? maxPending
      : MAX_PENDING_PAIRINGS;
    this.#clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
    this.#defaultHome = options.home;
    this.#policyOptions = {
      whaleAssistantEnabled: options.whaleAssistantEnabled,
      config: options.config,
      env: options.env,
      cloudIsolatedHome: options.cloudIsolatedHome,
    };
  }

  /**
   * @param {string} channel
   * @param {(() => unknown) | null | undefined} listBotConfigs
   * @returns {() => void}
   */
  registerBotConfigSource(channel, listBotConfigs) {
    assertSupportedChannel(channel);
    if (typeof listBotConfigs !== 'function') {
      this.#botConfigSources.delete(channel);
      return () => {};
    }
    this.#botConfigSources.set(channel, listBotConfigs);
    return () => {
      if (this.#botConfigSources.get(channel) === listBotConfigs) {
        this.#botConfigSources.delete(channel);
      }
    };
  }

  /**
   * @param {string} channel
   * @param {string} botId
   * @param {string} candidateId
   * @param {string | null} [existingKey]
   * @returns {string}
   */
  #stableMigratedKey(channel, botId, candidateId, existingKey = null) {
    const comparable = canonicalSenderId(channel, candidateId) ?? candidateId;
    const cacheKey = `${channel}:${botId}:${comparable}`;
    if (existingKey && OWNER_KEY_PATTERN.test(existingKey)) {
      this.#migratedKeys.set(cacheKey, existingKey);
      return existingKey;
    }
    const existing = this.#migratedKeys.get(cacheKey);
    if (existing) return existing;
    const created = deriveOwnerSenderKey();
    this.#migratedKeys.set(cacheKey, created);
    return created;
  }

  /**
   * @param {string} channel
   * @param {string | null} botId
   * @returns {Record<string, unknown> | undefined}
   */
  #lookupRegisteredBotConfig(channel, botId) {
    const listFn = this.#botConfigSources.get(channel);
    const rows = typeof listFn === 'function' ? safeCallRows(listFn) : null;
    if (!rows) return undefined;
    const found = rows.find((row) => isObjectRecord(row) && cleanString(row.botId ?? row.id) === botId);
    return isObjectRecord(found) ? found : undefined;
  }

  /**
   * @param {(event: OwnerChangeEvent) => unknown} listener
   * @returns {() => boolean}
   */
  onOwnerChange(listener) {
    if (typeof listener !== 'function') throw new TypeError('listener must be a function');
    this.#ownerListeners.add(listener);
    return () => this.#ownerListeners.delete(listener);
  }

  /** @returns {Promise<this>} */
  async load() {
    if (!this.#path) return this;
    try {
      const raw = JSON.parse(await readFile(this.#path, 'utf8'));
      this.#state = normalizeDocument(raw);
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error;
      this.#state = structuredClone(EMPTY_DOCUMENT);
    }
    return this;
  }

  /**
   * @param {unknown} channel
   * @param {unknown} botId
   * @returns {string}
   */
  botKey(channel, botId) {
    assertSupportedChannel(channel);
    const id = cleanString(botId);
    if (!id) throw new TypeError('botId is required');
    return `${channel}:${id}`;
  }

  /**
   * @param {PolicyOverrideOptions & { preset?: string | null, home?: string | undefined }} [options]
   * @returns {boolean}
   */
  isWhaleEnforced(options = {}) {
    return isWhalePolicyEnforced({
      preset: options.preset ?? null,
      home: options.home !== undefined ? options.home : (this.#defaultHome ?? process.env.DSH_HOME),
      whaleAssistantEnabled: options.whaleAssistantEnabled !== undefined
        ? options.whaleAssistantEnabled
        : this.#policyOptions.whaleAssistantEnabled,
      config: options.config !== undefined ? options.config : this.#policyOptions.config,
      env: options.env !== undefined ? options.env : this.#policyOptions.env,
      cloudIsolatedHome: options.cloudIsolatedHome !== undefined
        ? options.cloudIsolatedHome
        : this.#policyOptions.cloudIsolatedHome,
    });
  }

  /**
   * @param {string} channel
   * @param {unknown} botId
   * @returns {BotGateRecord}
   */
  #ensureRecord(channel, botId) {
    const key = this.botKey(channel, botId);
    const id = cleanString(botId) ?? '';
    if (!this.#state.bots[key]) {
      this.#state.bots[key] = {
        channel,
        botId: id,
        owner: null,
        revoked: false,
        pending: [],
      };
    }
    return this.#state.bots[key];
  }

  /** Fast check of whether senderId is the sole owner of this bot. Never allows '*'.
   *
   * @param {{
   *   channel?: string,
   *   botId?: string,
   *   botConfig?: Record<string, unknown> | null,
   *   senderId?: unknown,
   *   now?: number,
   * }} [options]
   * @returns {boolean}
   */
  isOwner(options = {}) {
    const channel = options.channel;
    assertSupportedChannel(channel);
    const normalizedSender = cleanString(options.senderId);
    if (!normalizedSender || normalizedSender === '*') return false;
    const key = this.botKey(channel, options.botId);
    const record = this.#state.bots[key];
    if (record?.revoked) return false;
    if (record?.owner && record.owner.source !== 'migrated') {
      return matchesOwner(channel, record.owner, normalizedSender);
    }
    if (isObjectRecord(options.botConfig)) {
      const legacy = resolveLegacyOwnerCandidates(channel, options.botConfig);
      if (!legacy.singleCandidate) return false;
      return matchesOwner(channel, { platformUserId: legacy.singleCandidate }, normalizedSender);
    }
    return matchesOwner(channel, record?.owner, normalizedSender);
  }

  /**
   * @param {{
   *   channel: string,
   *   botId: string,
   *   botConfig?: Record<string, unknown> | null,
   *   senderId?: unknown,
   *   senderAlternateIds?: unknown[],
   *   displayName?: unknown,
   *   chatType?: string,
   *   preset?: string | null,
   *   home?: string | undefined,
   *   whaleAssistantEnabled?: boolean,
   *   config?: { whaleAssistantEnabled?: unknown } | null,
   *   env?: Record<string, string | undefined> | NodeJS.ProcessEnv,
   *   cloudIsolatedHome?: boolean,
   *   now?: number,
   * }} params
   * @returns {Promise<Readonly<InboundEvaluationResult>>}
   */
  async evaluateInbound(params) {
    const channel = params.channel;
    assertSupportedChannel(channel);
    const chat = params.chatType === 'group' ? 'group' : 'private';
    const enforced = this.isWhaleEnforced({
      preset: params.preset ?? null,
      home: params.home ?? this.#defaultHome ?? process.env.DSH_HOME,
      ...(params.whaleAssistantEnabled !== undefined ? { whaleAssistantEnabled: params.whaleAssistantEnabled } : {}),
      ...(params.config !== undefined ? { config: params.config } : {}),
      ...(params.env !== undefined ? { env: params.env } : {}),
      ...(params.cloudIsolatedHome !== undefined ? { cloudIsolatedHome: params.cloudIsolatedHome } : {}),
    });
    if (!enforced) {
      return Object.freeze({
        enforced: false,
        allowed: true,
        reason: 'legacy-policy',
        speaker: createSpeakerMetadata({ role: 'guest', chat }),
        replyText: null,
      });
    }

    const normalizedSender = cleanString(params.senderId);
    if (!normalizedSender || normalizedSender === '*') {
      return Object.freeze({
        enforced: true,
        allowed: false,
        reason: 'invalid-sender',
        speaker: createSpeakerMetadata({ role: 'none', chat }),
        replyText: null,
      });
    }

    const now = params.now ?? this.#clock();
    const record = this.#ensureRecord(channel, params.botId);
    let dirty = pruneExpiredPending(record, now);
    const synced = syncMigratedOwner(
      record,
      channel,
      params.botConfig,
      now,
      (candidateId, existingKey) => this.#stableMigratedKey(channel, record.botId, candidateId, existingKey),
    );
    if (synced) dirty = true;

    const matchedOwner = matchesAnySenderId(channel, record.owner, normalizedSender, params.senderAlternateIds);
    return resolveInboundDecision({
      record,
      channel,
      chat,
      matchedOwner,
      normalizedSender,
      displayName: params.displayName,
      now,
      ttlMs: this.#ttlMs,
      maxPending: this.#maxPending,
      dirty,
      persist: () => this.#persist(),
    });
  }

  /**
   * @param {{ channel: string, botId: string, requestId?: string, code?: string, now?: number }} params
   * @returns {Promise<Readonly<BotGatePublicStatus>>}
   */
  async approvePairing(params) {
    const now = params.now ?? this.#clock();
    const record = this.#ensureRecord(params.channel, params.botId);
    pruneExpiredPending(record, now);
    const reqId = cleanString(params.requestId);
    const normCode = cleanString(params.code)?.toUpperCase() ?? null;
    if (!reqId && !normCode) {
      throw Object.assign(new Error('Pairing requestId or code is required.'), { code: 'bad-request' });
    }
    const match = record.pending.find((entry) => (
      Boolean(reqId && entry.requestId === reqId) || Boolean(normCode && entry.code === normCode)
    ));
    if (!match) {
      throw Object.assign(
        new Error('配对请求不存在或已过期，请重新私聊机器人获取配对码。'),
        { code: 'pairing-not-found' },
      );
    }
    /** @type {StoredOwner} */
    const owner = {
      senderKey: deriveOwnerSenderKey(),
      platformUserId: match.platformUserId,
      displayName: match.displayName,
      pairedAt: new Date(now).toISOString(),
      source: 'paired',
    };
    record.owner = owner;
    record.revoked = false;
    record.pending = [];
    await this.#persist();
    await this.#notifyOwnerChange({
      action: 'approve',
      channel: params.channel,
      botId: record.botId,
      platformUserId: owner.platformUserId,
      senderKey: owner.senderKey,
    });
    return this.publicStatus({ channel: params.channel, botId: params.botId, now });
  }

  /**
   * @param {{ channel: string, botId: string, requestId?: string, now?: number }} params
   * @returns {Promise<Readonly<BotGatePublicStatus>>}
   */
  async rejectPairing(params) {
    const now = params.now ?? this.#clock();
    const record = this.#ensureRecord(params.channel, params.botId);
    pruneExpiredPending(record, now);
    const reqId = cleanString(params.requestId);
    if (!reqId) {
      throw Object.assign(new Error('requestId is required.'), { code: 'bad-request' });
    }
    const before = record.pending.length;
    record.pending = record.pending.filter((entry) => entry.requestId !== reqId);
    if (record.pending.length === before) {
      throw Object.assign(new Error('配对请求不存在或已过期。'), { code: 'pairing-not-found' });
    }
    await this.#persist();
    return this.publicStatus({ channel: params.channel, botId: params.botId, now });
  }

  /**
   * @param {{ channel: string, botId: string, senderKey?: string, now?: number }} params
   * @returns {Promise<Readonly<BotGatePublicStatus>>}
   */
  async revokeOwner(params) {
    const now = params.now ?? this.#clock();
    const record = this.#ensureRecord(params.channel, params.botId);
    pruneExpiredPending(record, now);
    const key = cleanString(params.senderKey);
    if (key && record.owner && record.owner.senderKey !== key) {
      throw Object.assign(new Error('已配对主人标识不匹配。'), { code: 'owner-mismatch' });
    }
    const previousKey = record.owner?.senderKey ?? null;
    record.owner = null;
    record.revoked = true;
    await this.#persist();
    await this.#notifyOwnerChange({
      action: 'revoke',
      channel: params.channel,
      botId: record.botId,
      senderKey: previousKey,
    });
    return this.publicStatus({ channel: params.channel, botId: params.botId, now });
  }

  /**
   * @param {{
   *   channel: string,
   *   botId: string,
   *   platformUserId?: unknown,
   *   displayName?: unknown,
   *   source?: string,
   *   now?: number,
   * }} params
   * @returns {Promise<Readonly<BotGatePublicStatus>>}
   */
  async setOwner(params) {
    const now = params.now ?? this.#clock();
    const userId = cleanString(params.platformUserId);
    if (!userId || userId === '*') {
      throw Object.assign(new Error('Owner user id cannot be empty or wildcard (*).'), { code: 'invalid-owner' });
    }
    const record = this.#ensureRecord(params.channel, params.botId);
    const src = params.source;
    /** @type {StoredOwner['source']} */
    const normalizedSource = src === 'migrated' || src === 'paired' || src === 'manual' ? src : 'manual';
    /** @type {StoredOwner} */
    const owner = {
      senderKey: deriveOwnerSenderKey(),
      platformUserId: userId,
      displayName: cleanDisplayName(params.displayName, '已配对主人'),
      pairedAt: new Date(now).toISOString(),
      source: normalizedSource,
    };
    record.owner = owner;
    record.revoked = false;
    record.pending = [];
    await this.#persist();
    await this.#notifyOwnerChange({
      action: 'approve',
      channel: params.channel,
      botId: record.botId,
      platformUserId: owner.platformUserId,
      senderKey: owner.senderKey,
    });
    return this.publicStatus({ channel: params.channel, botId: params.botId, now });
  }

  /**
   * Internal same-process lookup for host adapters (e.g. Feishu task binding)
   * to sync the paired owner without ever exposing raw platform IDs via RPC.
   *
   * @param {{ channel: string, botId: string, botConfig?: Record<string, unknown> | null }} params
   * @returns {string | null}
   */
  ownerPlatformUserId(params) {
    const key = this.botKey(params.channel, params.botId);
    const id = cleanString(params.botId);
    const effectiveConfig = params.botConfig ?? this.#lookupRegisteredBotConfig(params.channel, id);
    const record = this.#state.bots[key];
    if (record?.revoked) return null;
    if (record?.owner?.platformUserId && record.owner.source !== 'migrated') {
      return record.owner.platformUserId;
    }
    if (isObjectRecord(effectiveConfig)) {
      const legacy = resolveLegacyOwnerCandidates(params.channel, effectiveConfig);
      if (legacy.singleCandidate) return legacy.singleCandidate;
    }
    if (record?.owner?.platformUserId && record.owner.source === 'migrated' && !effectiveConfig) {
      return record.owner.platformUserId;
    }
    return null;
  }

  /**
   * @param {{
   *   channel: string,
   *   botId: string,
   *   botConfig?: Record<string, unknown> | null,
   *   now?: number,
   * }} params
   * @returns {Readonly<BotGatePublicStatus>}
   */
  publicStatus(params) {
    const now = params.now ?? this.#clock();
    const key = this.botKey(params.channel, params.botId);
    const id = cleanString(params.botId);
    const effectiveConfig = params.botConfig ?? this.#lookupRegisteredBotConfig(params.channel, id);
    const record = this.#state.bots[key]
      ?? { channel: params.channel, botId: id ?? '', owner: null, revoked: false, pending: [] };
    const pending = record.pending.filter((entry) => {
      const exp = Date.parse(entry.expiresAt);
      return Number.isFinite(exp) && exp > now;
    });
    const owner = this.#resolveEffectivePublicOwner(record, params.channel, id, effectiveConfig, now);
    return Object.freeze({
      channel: params.channel,
      botId: id,
      mode: /** @type {const} */ ('single-owner'),
      owner: publicOwner(owner),
      pending: Object.freeze(pending.map(publicPending)),
      ttlMs: this.#ttlMs,
      maxPending: this.#maxPending,
    });
  }

  /**
   * @param {BotGateRecord} record
   * @param {string} channel
   * @param {string | null} id
   * @param {Record<string, unknown> | undefined | null} effectiveConfig
   * @param {number} now
   * @returns {StoredOwner | null}
   */
  #resolveEffectivePublicOwner(record, channel, id, effectiveConfig, now) {
    const owner = record.owner;
    if (record.revoked || (owner && owner.source !== 'migrated') || !isObjectRecord(effectiveConfig)) {
      return owner;
    }
    const legacy = resolveLegacyOwnerCandidates(channel, effectiveConfig);
    if (!legacy.singleCandidate) {
      return owner?.source === 'migrated' ? null : owner;
    }
    if (owner && matchesOwner(channel, owner, legacy.singleCandidate)) {
      return owner;
    }
    return {
      senderKey: this.#stableMigratedKey(channel, id ?? '', legacy.singleCandidate, owner?.senderKey ?? null),
      platformUserId: legacy.singleCandidate,
      displayName: cleanDisplayName(effectiveConfig.ownerDisplayName, '已迁移主人'),
      pairedAt: new Date(now).toISOString(),
      source: 'migrated',
    };
  }

  /**
   * @param {{ now?: number }} [options]
   * @returns {Readonly<BotGatePublicStatus>[]}
   */
  listPublicStatuses(options = {}) {
    const now = options.now ?? this.#clock();
    /** @type {Set<string>} */
    const seenKeys = new Set();
    /** @type {Readonly<BotGatePublicStatus>[]} */
    const statuses = [];
    for (const record of Object.values(this.#state.bots)) {
      seenKeys.add(`${record.channel}:${record.botId}`);
      statuses.push(this.publicStatus({ channel: record.channel, botId: record.botId, now }));
    }
    for (const [channel, listFn] of this.#botConfigSources.entries()) {
      const rows = safeCallRows(listFn);
      if (!rows) continue;
      for (const row of rows) {
        if (!isObjectRecord(row)) continue;
        const id = cleanString(row.botId ?? row.id);
        if (!id || seenKeys.has(`${channel}:${id}`)) continue;
        seenKeys.add(`${channel}:${id}`);
        statuses.push(this.publicStatus({ channel, botId: id, botConfig: row, now }));
      }
    }
    return statuses;
  }

  /**
   * Bind a lightweight per-bot gate facade for bridges, runtimes, and slash command guards.
   *
   * @param {PolicyOverrideOptions & {
   *   channel: string,
   *   botId: string,
   *   botConfig?: Record<string, unknown> | null,
   *   getBotConfig?: () => (Record<string, unknown> | null | undefined),
   *   getPreset?: () => (string | null | undefined),
   *   home?: string | undefined,
   * }} params
   */
  createBotGate(params) {
    return createBotGateFacade(this, this.#defaultHome, params);
  }

  /**
   * @param {OwnerChangeEvent} event
   * @returns {Promise<void>}
   */
  async #notifyOwnerChange(event) {
    for (const listener of [...this.#ownerListeners]) {
      try {
        await listener(event);
      } catch {
        // Listener failures must not revert committed owner persistence.
      }
    }
  }

  /** @returns {Promise<void>} */
  async #persist() {
    const targetPath = this.#path;
    if (!targetPath) return;
    const snapshot = `${JSON.stringify(this.#state, null, 2)}\n`;
    const operation = this.#writeQueue.then(async () => {
      await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
      const tempPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(tempPath, snapshot, { encoding: 'utf8', mode: 0o600 });
      await rename(tempPath, targetPath);
    });
    this.#writeQueue = operation.then(() => undefined, () => undefined);
    await operation;
  }
}

/**
 * @param {() => unknown} listFn
 * @returns {unknown[] | null}
 */
function safeCallRows(listFn) {
  try {
    const rows = listFn();
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

/** @type {Map<string, Promise<SingleOwnerAccessGate>>} */
const SHARED_GATES = new Map();

/**
 * @param {string | undefined} [dshHome]
 * @returns {Promise<SingleOwnerAccessGate>}
 */
export async function sharedSingleOwnerGate(dshHome = process.env.DSH_HOME) {
  const root = cleanString(dshHome) ? resolve(String(dshHome)) : null;
  const key = root ?? '__memory__';
  const existing = SHARED_GATES.get(key);
  if (existing) return existing;
  const filePath = root ? join(root, 'integrations', 'dsh-im', 'single-owner-access.json') : null;
  const gate = new SingleOwnerAccessGate({ path: filePath, home: root ?? undefined });
  const loading = gate.load().then(() => gate, (error) => {
    SHARED_GATES.delete(key);
    throw error;
  });
  SHARED_GATES.set(key, loading);
  return loading;
}
