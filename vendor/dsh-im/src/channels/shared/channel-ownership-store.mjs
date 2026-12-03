import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import {
  CHANNEL_OWNERSHIP_MODES,
  ChannelOwnershipError,
  HANDOFF_STATES,
  PENDING_HANDOFF_STATES,
  atomicWriteJson,
  buildRefusal,
  cleanString,
  errorCode,
  isObjectRecord,
  normalizeOwnershipMode,
  ownershipKey,
} from './channel-ownership-types.mjs';
import {
  computeWhatsappAuthFingerprint,
  findWhatsappConflictInEntries,
  validateWhatsappHandoff,
  writeWhatsappAuthDirFence,
} from './whatsapp-auth-fence.mjs';

/**
 * @typedef {import('./channel-ownership-types.mjs').ChannelOwnershipEntry} ChannelOwnershipEntry
 * @typedef {import('./channel-ownership-types.mjs').PendingHandoffRecord} PendingHandoffRecord
 */

/**
 * @typedef {Object} ValidateHandoffParams
 * @property {string} [channel]
 * @property {string | null} [botId]
 * @property {Partial<ChannelOwnershipEntry> | null} [currentRecord]
 * @property {string} [toMode]
 * @property {string | null} [toInstanceId]
 * @property {number} [expectedGeneration]
 * @property {boolean} [sourceStopped]
 * @property {boolean} [drained]
 * @property {string} [whatsappAuthMode]
 * @property {boolean} [allowAuthCopy]
 * @property {boolean} [preserveSourceAuth]
 * @property {boolean} [copyAuthDir]
 * @property {string | null} [sourceAuthDir]
 * @property {string | null} [targetAuthDir]
 */

/**
 * @typedef {Object} ValidatedHandoffPlan
 * @property {string} channel
 * @property {string | null} botId
 * @property {'local' | 'hosted-in-cloud'} fromMode
 * @property {'local' | 'hosted-in-cloud'} toMode
 * @property {string | null} fromInstanceId
 * @property {string | null} toInstanceId
 * @property {number} generation
 */

/**
 * @param {ValidateHandoffParams} params
 * @param {string | null} normChannel
 * @param {string | null} normBotId
 * @param {'local' | 'hosted-in-cloud' | null} targetMode
 * @param {number} currentGeneration
 * @returns {void}
 */
function assertHandoffPreconditions(params, normChannel, normBotId, targetMode, currentGeneration) {
  const currentRecord = params.currentRecord;
  if (params.expectedGeneration !== undefined && params.expectedGeneration !== currentGeneration) {
    throw new ChannelOwnershipError(buildRefusal({
      code: 'ownership-handoff-conflict',
      reason: 'generation-mismatch',
      channel: normChannel,
      botId: normBotId,
      ownershipMode: currentRecord?.mode ?? null,
      generation: currentGeneration,
      message: `原子交接 CAS 版本冲突：期望 generation=${params.expectedGeneration}，实际=${currentGeneration}。`,
    }));
  }
  const currentHandoffState = cleanString(currentRecord?.handoffState);
  if (currentHandoffState && PENDING_HANDOFF_STATES.has(currentHandoffState)) {
    throw new ChannelOwnershipError(buildRefusal({
      code: 'ownership-handoff-pending',
      reason: 'handoff-already-in-progress',
      channel: normChannel,
      botId: normBotId,
      ownershipMode: currentRecord?.mode ?? null,
      handoffState: currentHandoffState,
      generation: currentGeneration,
      message: '已有未完成的原子交接在进行中，禁止并发覆盖。',
    }));
  }
  if (params.sourceStopped !== true && params.drained !== true) {
    throw new ChannelOwnershipError(buildRefusal({
      code: 'ownership-source-not-stopped',
      reason: 'source-still-active',
      channel: normChannel,
      botId: normBotId,
      ownershipMode: currentRecord?.mode ?? CHANNEL_OWNERSHIP_MODES.LOCAL,
      generation: currentGeneration,
      message: '原子交接前必须确认原端连接已完全停机（sourceStopped=true），防止双活脑裂。',
    }));
  }
  if (normChannel === 'whatsapp' && targetMode) {
    validateWhatsappHandoff({
      botId: normBotId,
      whatsappAuthMode: params.whatsappAuthMode,
      allowAuthCopy: params.allowAuthCopy,
      preserveSourceAuth: params.preserveSourceAuth,
      copyAuthDir: params.copyAuthDir,
      sourceAuthDir: params.sourceAuthDir,
      targetAuthDir: params.targetAuthDir,
      toMode: targetMode,
      toInstanceId: cleanString(params.toInstanceId),
    });
  }
}

/**
 * Validate preconditions for an atomic single-active ownership handoff.
 *
 * @param {ValidateHandoffParams} [params]
 * @returns {Readonly<ValidatedHandoffPlan>}
 */
export function validateAtomicHandoff(params = {}) {
  const normChannel = cleanString(params.channel)?.toLowerCase() ?? null;
  const normBotId = cleanString(params.botId);
  const targetMode = normalizeOwnershipMode(params.toMode);
  if (!normChannel || !targetMode) {
    throw new ChannelOwnershipError(buildRefusal({
      code: 'ownership-handoff-invalid',
      reason: 'invalid-handoff-target',
      channel: normChannel,
      botId: normBotId,
      ownershipMode: targetMode,
      message: '原子交接需要有效的 channel 与目标归属模式（local / hosted-in-cloud）。',
    }));
  }

  const rawGen = params.currentRecord?.generation;
  const currentGeneration = typeof rawGen === 'number' && Number.isInteger(rawGen) ? rawGen : 0;
  assertHandoffPreconditions(params, normChannel, normBotId, targetMode, currentGeneration);

  const currentMode = normalizeOwnershipMode(params.currentRecord?.mode) ?? CHANNEL_OWNERSHIP_MODES.LOCAL;
  const currentInstance = cleanString(params.currentRecord?.ownerInstanceId);
  const nextInstance = cleanString(params.toInstanceId);
  if (currentMode === targetMode && currentInstance === nextInstance) {
    throw new ChannelOwnershipError(buildRefusal({
      code: 'ownership-handoff-noop',
      reason: 'already-owned-by-target',
      channel: normChannel,
      botId: normBotId,
      ownershipMode: targetMode,
      ownerInstanceId: nextInstance,
      generation: currentGeneration,
      message: '目标端已持有当前渠道归属权，无需重复交接。',
    }));
  }

  return Object.freeze({
    channel: normChannel,
    botId: normBotId,
    fromMode: currentMode,
    toMode: targetMode,
    fromInstanceId: currentInstance,
    toInstanceId: nextInstance,
    generation: currentGeneration,
  });
}

/**
 * @param {unknown} raw
 * @returns {{ version: 1, channels: Record<string, ChannelOwnershipEntry> }}
 */
function normalizeStoreDocument(raw) {
  if (!isObjectRecord(raw)) {
    throw new Error('Channel ownership document must be a JSON object');
  }
  /** @type {Record<string, ChannelOwnershipEntry>} */
  const channels = {};
  const entries = isObjectRecord(raw.channels) ? raw.channels : {};
  for (const [key, entry] of Object.entries(entries)) {
    if (!isObjectRecord(entry)) continue;
    const mode = normalizeOwnershipMode(entry.mode);
    if (!mode) throw new Error(`Invalid ownership mode for ${key}`);
    channels[key] = {
      .../** @type {ChannelOwnershipEntry} */ (/** @type {unknown} */ (entry)),
      mode,
    };
  }
  return { version: 1, channels };
}

/**
 * @param {string} filePath
 * @returns {string | null}
 */
function resolveDirOrNull(filePath) {
  const cleaned = cleanString(filePath);
  return cleaned ? resolve(cleaned) : null;
}

/**
 * @param {string | null | undefined} override
 * @param {string | null} fallback
 * @returns {string | null}
 */
function resolveOverrideDir(override, fallback) {
  return (override ? resolveDirOrNull(override) : null) ?? fallback;
}

/**
 * @param {unknown} channel
 * @param {unknown} botId
 * @param {string} message
 * @returns {never}
 */
function throwMissingHandoff(channel, botId, message) {
  throw new ChannelOwnershipError(buildRefusal({
    code: 'ownership-handoff-invalid',
    reason: 'missing-or-mismatched-handoff',
    channel: cleanString(channel),
    botId: cleanString(botId),
    message,
  }));
}

/**
 * Persisted store tracking per-channel single-active ownership (`local` vs `hosted-in-cloud`)
 * and atomic CAS handoffs.
 */
export class ChannelOwnershipStore {
  /** @type {string | null} */
  #path;
  /** @type {{ version: 1, channels: Record<string, ChannelOwnershipEntry> }} */
  #state = { version: 1, channels: {} };
  /** @type {unknown} */
  #loadError = null;
  /** @type {Promise<void>} */
  #writeQueue = Promise.resolve();

  /**
   * @param {{ path?: string | null }} [options]
   */
  constructor(options = {}) {
    this.#path = cleanString(options.path);
  }

  /** @returns {unknown} */
  get loadError() {
    return this.#loadError;
  }

  /** @returns {Promise<this>} */
  async load() {
    this.#loadError = null;
    if (!this.#path) return this;
    try {
      const parsed = JSON.parse(await readFile(this.#path, 'utf8'));
      this.#state = normalizeStoreDocument(parsed);
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        this.#state = { version: 1, channels: {} };
        return this;
      }
      this.#loadError = error;
      throw error;
    }
    return this;
  }

  /**
   * @param {{ channel?: string | null, botId?: string | null }} [query]
   * @returns {ChannelOwnershipEntry | null}
   */
  get(query = {}) {
    const ch = cleanString(query.channel)?.toLowerCase();
    if (!ch) return null;
    const id = cleanString(query.botId);
    const botEntry = id ? this.#state.channels[`${ch}:${id}`] : undefined;
    if (botEntry) return structuredClone(botEntry);
    const channelEntry = this.#state.channels[ch];
    return channelEntry ? structuredClone(channelEntry) : null;
  }

  /** @returns {ChannelOwnershipEntry[]} */
  list() {
    return structuredClone(Object.values(this.#state.channels));
  }

  /**
   * @param {{
   *   botId?: string | null,
   *   authDir?: string | null,
   *   authDirFingerprint?: string | null,
   *   runtimeMode?: string,
   * }} [options]
   * @returns {ChannelOwnershipEntry | null}
   */
  findWhatsappAuthConflict(options = {}) {
    return findWhatsappConflictInEntries(Object.values(this.#state.channels), options);
  }

  /**
   * @param {{
   *   channel: string,
   *   botId?: string | null,
   *   ownerInstanceId?: string | null,
   *   authDir?: string | null,
   *   authDirFingerprint?: string | null,
   * }} options
   * @returns {Promise<ChannelOwnershipEntry>}
   */
  async markHostedInCloud(options) {
    return this.#setMode({ ...options, mode: CHANNEL_OWNERSHIP_MODES.HOSTED_IN_CLOUD });
  }

  /**
   * @param {{
   *   channel: string,
   *   botId?: string | null,
   *   ownerInstanceId?: string | null,
   *   authDir?: string | null,
   *   authDirFingerprint?: string | null,
   * }} options
   * @returns {Promise<ChannelOwnershipEntry>}
   */
  async setLocal(options) {
    return this.#setMode({ ...options, mode: CHANNEL_OWNERSHIP_MODES.LOCAL });
  }

  /**
   * @param {{
   *   channel: string,
   *   botId?: string | null,
   *   mode: 'local' | 'hosted-in-cloud',
   *   ownerInstanceId?: string | null,
   *   authDir?: string | null,
   *   authDirFingerprint?: string | null,
   * }} params
   * @returns {Promise<ChannelOwnershipEntry>}
   */
  async #setMode(params) {
    const key = ownershipKey(params.channel, params.botId);
    const normChannel = cleanString(params.channel)?.toLowerCase() ?? '';
    const prev = this.#state.channels[key];
    const resolvedDir = params.authDir ? resolveDirOrNull(params.authDir) : null;
    const computedFp = cleanString(params.authDir) ? await computeWhatsappAuthFingerprint(params.authDir) : null;
    const fp = params.authDirFingerprint ?? computedFp ?? prev?.authDirFingerprint ?? null;
    this.#state.channels[key] = {
      channel: normChannel,
      botId: cleanString(params.botId),
      mode: params.mode,
      ownerInstanceId: cleanString(params.ownerInstanceId),
      handoffState: HANDOFF_STATES.COMMITTED,
      generation: (prev && Number.isInteger(prev.generation) ? prev.generation : 0) + 1,
      authDir: resolvedDir ?? prev?.authDir ?? null,
      authDirFingerprint: fp && fp !== 'corrupt-creds' ? fp : null,
      pendingHandoff: null,
      updatedAt: new Date().toISOString(),
    };
    await this.#persist();
    return structuredClone(this.#state.channels[key]);
  }

  /**
   * Begin an atomic two-phase ownership handoff (`PREPARED`).
   *
   * @param {ValidateHandoffParams} [params]
   * @returns {Promise<{ handoffId: string, record: ChannelOwnershipEntry }>}
   */
  async beginHandoff(params = {}) {
    const key = ownershipKey(params.channel, params.botId);
    const prev = this.#state.channels[key] ?? null;
    const validated = validateAtomicHandoff({ ...params, currentRecord: prev });
    const handoffId = `handoff_${randomUUID()}`;
    const sourceDir = cleanString(params.sourceAuthDir);
    const targetDir = cleanString(params.targetAuthDir);
    const sourceFp = validated.channel === 'whatsapp' && sourceDir
      ? await computeWhatsappAuthFingerprint(sourceDir)
      : prev?.authDirFingerprint ?? null;

    /** @type {ChannelOwnershipEntry} */
    const record = {
      channel: validated.channel,
      botId: validated.botId,
      mode: validated.fromMode,
      ownerInstanceId: validated.fromInstanceId,
      handoffState: HANDOFF_STATES.PREPARED,
      generation: validated.generation,
      authDir: sourceDir ? resolve(sourceDir) : prev?.authDir ?? null,
      authDirFingerprint: sourceFp && sourceFp !== 'corrupt-creds' ? sourceFp : null,
      pendingHandoff: {
        handoffId,
        fromMode: validated.fromMode,
        toMode: validated.toMode,
        fromInstanceId: validated.fromInstanceId,
        toInstanceId: validated.toInstanceId,
        whatsappAuthMode: cleanString(params.whatsappAuthMode),
        sourceAuthDir: sourceDir ? resolve(sourceDir) : null,
        targetAuthDir: targetDir ? resolve(targetDir) : null,
        startedAt: new Date().toISOString(),
      },
      updatedAt: new Date().toISOString(),
    };

    if (validated.channel === 'whatsapp' && sourceDir) {
      await writeWhatsappAuthDirFence(sourceDir, {
        botId: validated.botId,
        mode: validated.fromMode,
        ownerInstanceId: validated.toInstanceId,
        handoffState: HANDOFF_STATES.PREPARED,
        handoffId,
      });
    }
    this.#state.channels[key] = record;
    await this.#persist();
    return { handoffId, record: structuredClone(record) };
  }

  /**
   * Validate and finalize a prepared handoff once the source runtime has stopped/drained.
   *
   * @param {{
   *   channel?: string,
   *   botId?: string | null,
   *   handoffId?: string,
   *   sourceStopped?: boolean,
   *   drained?: boolean,
   *   whatsappAuthMode?: string,
   *   allowAuthCopy?: boolean,
   *   preserveSourceAuth?: boolean,
   *   copyAuthDir?: boolean,
   *   sourceAuthDir?: string | null,
   *   targetAuthDir?: string | null,
   *   authDirFingerprint?: string | null,
   * }} [params]
   * @returns {Promise<ChannelOwnershipEntry>}
   */
  async commitHandoff(params = {}) {
    const key = ownershipKey(params.channel, params.botId);
    const current = this.#state.channels[key];
    const pending = this.#assertPendingCommit(current, params);
    const effSourceDir = resolveOverrideDir(params.sourceAuthDir, pending.sourceAuthDir);
    const effTargetDir = resolveOverrideDir(params.targetAuthDir, pending.targetAuthDir);
    if (current.channel === 'whatsapp') {
      validateWhatsappHandoff({
        botId: current.botId,
        whatsappAuthMode: params.whatsappAuthMode ?? pending.whatsappAuthMode,
        allowAuthCopy: params.allowAuthCopy,
        preserveSourceAuth: params.preserveSourceAuth,
        copyAuthDir: params.copyAuthDir,
        sourceAuthDir: effSourceDir,
        targetAuthDir: effTargetDir,
        toMode: pending.toMode,
        toInstanceId: pending.toInstanceId,
      });
    }

    const nextGeneration = (Number.isInteger(current.generation) ? current.generation : 0) + 1;
    const fp = await this.#resolveCommitFingerprint(params.authDirFingerprint, current.authDirFingerprint, effTargetDir);
    if (current.channel === 'whatsapp' && effSourceDir) {
      await writeWhatsappAuthDirFence(effSourceDir, {
        botId: current.botId,
        mode: pending.toMode,
        ownerInstanceId: pending.toInstanceId,
        handoffState: HANDOFF_STATES.COMMITTED,
        generation: nextGeneration,
        handoffId: pending.handoffId,
      });
    }

    this.#state.channels[key] = {
      channel: current.channel,
      botId: current.botId,
      mode: pending.toMode,
      ownerInstanceId: pending.toInstanceId,
      handoffState: HANDOFF_STATES.COMMITTED,
      generation: nextGeneration,
      authDir: effTargetDir ?? current.authDir ?? null,
      authDirFingerprint: fp && fp !== 'corrupt-creds' ? fp : null,
      pendingHandoff: null,
      updatedAt: new Date().toISOString(),
    };
    await this.#persist();
    return structuredClone(this.#state.channels[key]);
  }

  /**
   * @param {ChannelOwnershipEntry | undefined} current
   * @param {{
   *   channel?: string,
   *   botId?: string | null,
   *   handoffId?: string,
   *   sourceStopped?: boolean,
   *   drained?: boolean,
   * }} params
   * @returns {PendingHandoffRecord}
   */
  #assertPendingCommit(current, params) {
    const pending = current?.pendingHandoff;
    if (!current || !pending || pending.handoffId !== cleanString(params.handoffId)) {
      throwMissingHandoff(params.channel, params.botId, '未找到匹配的进行中原子交接，拒绝提交。');
    }
    const confirmedCurrent = /** @type {ChannelOwnershipEntry} */ (current);
    const confirmedPending = /** @type {PendingHandoffRecord} */ (pending);
    if (params.sourceStopped !== true && params.drained !== true) {
      throw new ChannelOwnershipError(buildRefusal({
        code: 'ownership-source-not-stopped',
        reason: 'source-still-active',
        channel: confirmedCurrent.channel,
        botId: confirmedCurrent.botId,
        message: '提交原子交接前必须确认原端已完全停机。',
      }));
    }
    return confirmedPending;
  }

  /**
   * @param {string | null | undefined} explicitFp
   * @param {string | null | undefined} currentFp
   * @param {string | null} targetDir
   * @returns {Promise<string | null>}
   */
  async #resolveCommitFingerprint(explicitFp, currentFp, targetDir) {
    const cleanExplicit = cleanString(explicitFp);
    if (cleanExplicit) return cleanExplicit;
    if (currentFp) return currentFp;
    return targetDir ? computeWhatsappAuthFingerprint(targetDir) : null;
  }

  /**
   * Abort a prepared handoff and restore the previous ownership assignment.
   *
   * @param {{ channel?: string, botId?: string | null, handoffId?: string }} [params]
   * @returns {Promise<ChannelOwnershipEntry>}
   */
  async abortHandoff(params = {}) {
    const key = ownershipKey(params.channel, params.botId);
    const current = this.#state.channels[key];
    const pending = current?.pendingHandoff;
    if (!current || !pending || pending.handoffId !== cleanString(params.handoffId)) {
      throwMissingHandoff(params.channel, params.botId, '未找到匹配的原子交接记录，无法中止。');
    }
    if (current.channel === 'whatsapp' && pending.sourceAuthDir) {
      await writeWhatsappAuthDirFence(pending.sourceAuthDir, {
        botId: current.botId,
        mode: pending.fromMode,
        ownerInstanceId: pending.fromInstanceId,
        handoffState: HANDOFF_STATES.ABORTED,
        generation: current.generation,
      });
    }
    this.#state.channels[key] = {
      ...current,
      mode: pending.fromMode,
      ownerInstanceId: pending.fromInstanceId,
      handoffState: HANDOFF_STATES.ABORTED,
      pendingHandoff: null,
      updatedAt: new Date().toISOString(),
    };
    await this.#persist();
    return structuredClone(this.#state.channels[key]);
  }

  /** @returns {Promise<void>} */
  async #persist() {
    if (!this.#path) return;
    const snapshot = this.#state;
    const op = this.#writeQueue.then(() => atomicWriteJson(this.#path ?? '', snapshot));
    this.#writeQueue = op.then(() => undefined, () => undefined);
    await op;
  }
}

/** @type {Map<string, Promise<ChannelOwnershipStore>>} */
const SHARED_OWNERSHIP_STORES = new Map();

/**
 * Get or load the process-shared {@link ChannelOwnershipStore} for a given `DSH_HOME`.
 *
 * @param {string | undefined} [dshHome]
 * @returns {Promise<ChannelOwnershipStore>}
 */
export async function sharedChannelOwnershipStore(dshHome = process.env.DSH_HOME) {
  const root = cleanString(dshHome) ? resolve(String(dshHome)) : null;
  const key = root ?? '__memory__';
  const existing = SHARED_OWNERSHIP_STORES.get(key);
  if (existing) return existing;
  const filePath = root ? join(root, 'integrations', 'dsh-im', 'channel-ownership.json') : null;
  const store = new ChannelOwnershipStore({ path: filePath });
  const loading = store.load().then(() => store, (error) => {
    SHARED_OWNERSHIP_STORES.delete(key);
    throw error;
  });
  SHARED_OWNERSHIP_STORES.set(key, loading);
  return loading;
}
