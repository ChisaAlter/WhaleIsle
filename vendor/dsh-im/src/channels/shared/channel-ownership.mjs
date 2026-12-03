import {
  CHANNEL_OWNERSHIP_MODES,
  CHANNEL_TRANSPORTS,
  ChannelOwnershipError,
  HANDOFF_STATES,
  PENDING_HANDOFF_STATES,
  VALID_RUNTIME_MODES,
  WHATSAPP_FENCE_FILENAME,
  buildRefusal,
  channelTransportKind,
  cleanString,
  isCloudHostedOwnership,
  isObjectRecord,
  normalizeOwnershipMode,
  ownershipKey,
} from './channel-ownership-types.mjs';
import {
  computeWhatsappAuthFingerprint,
  evaluateWhatsappAuthDirGuard,
  readWhatsappAuthDirFence,
  writeWhatsappAuthDirFence,
} from './whatsapp-auth-fence.mjs';
import {
  ChannelOwnershipStore,
  sharedChannelOwnershipStore,
  validateAtomicHandoff,
} from './channel-ownership-store.mjs';

export {
  CHANNEL_OWNERSHIP_MODES,
  CHANNEL_TRANSPORTS,
  ChannelOwnershipError,
  ChannelOwnershipStore,
  HANDOFF_STATES,
  WHATSAPP_FENCE_FILENAME,
  channelTransportKind,
  computeWhatsappAuthFingerprint,
  isCloudHostedOwnership,
  normalizeOwnershipMode,
  ownershipKey,
  readWhatsappAuthDirFence,
  sharedChannelOwnershipStore,
  validateAtomicHandoff,
  writeWhatsappAuthDirFence,
};

/**
 * @typedef {import('./channel-ownership-types.mjs').OwnershipDecision} OwnershipDecision
 * @typedef {import('./channel-ownership-types.mjs').OwnershipRefusalDetails} OwnershipRefusalDetails
 * @typedef {import('./channel-ownership-types.mjs').OwnershipStoreLike} OwnershipStoreLike
 * @typedef {import('./channel-ownership-types.mjs').ParsedOwnershipRecord} ParsedOwnershipRecord
 */

/**
 * @typedef {Object} ChannelStartOwnershipParams
 * @property {string | null | undefined} [channel]
 * @property {string | null | undefined} [botId]
 * @property {unknown} [ownership]
 * @property {OwnershipStoreLike | null | undefined} [ownershipStore]
 * @property {Record<string, unknown> | null | undefined} [config]
 * @property {string | null | undefined} [authDir]
 * @property {string | undefined} [runtimeMode]
 * @property {string | null | undefined} [instanceId]
 */

/**
 * @param {{
 *   channel: string,
 *   botId: string | null,
 *   ownership: unknown,
 *   ownershipStore: OwnershipStoreLike | null | undefined,
 *   config: Record<string, unknown> | null | undefined,
 * }} params
 * @returns {{ source: string, raw: unknown }}
 */
function resolveOwnershipRecord(params) {
  if (params.ownership !== undefined && params.ownership !== null) {
    return { source: 'explicit', raw: params.ownership };
  }
  const config = params.config;
  if (isObjectRecord(config)) {
    if (config.ownership !== undefined && config.ownership !== null) {
      return { source: 'config', raw: config.ownership };
    }
    if (config.hostedInCloud === true) {
      return { source: 'config', raw: { mode: CHANNEL_OWNERSHIP_MODES.HOSTED_IN_CLOUD } };
    }
  }
  const stored = params.ownershipStore?.get?.({ channel: params.channel, botId: params.botId });
  if (stored) return { source: 'store', raw: stored };
  return {
    source: 'default',
    raw: { mode: CHANNEL_OWNERSHIP_MODES.LOCAL, handoffState: HANDOFF_STATES.IDLE, generation: 0 },
  };
}

/**
 * @param {unknown} raw
 * @returns {ParsedOwnershipRecord | null}
 */
function parseOwnershipRecord(raw) {
  if (typeof raw === 'string') {
    const mode = normalizeOwnershipMode(raw);
    if (!mode) return null;
    return {
      mode,
      handoffState: HANDOFF_STATES.IDLE,
      generation: 0,
      ownerInstanceId: null,
      authDir: null,
      authDirFingerprint: null,
    };
  }
  if (!isObjectRecord(raw)) return null;
  const candidateMode = raw.mode ?? (raw.hostedInCloud === true ? CHANNEL_OWNERSHIP_MODES.HOSTED_IN_CLOUD : undefined);
  const mode = normalizeOwnershipMode(candidateMode);
  if (!mode) return null;
  const generation = typeof raw.generation === 'number' && Number.isInteger(raw.generation)
    ? raw.generation
    : 0;
  return {
    mode,
    ownerInstanceId: cleanString(raw.ownerInstanceId),
    handoffState: cleanString(raw.handoffState) ?? HANDOFF_STATES.IDLE,
    generation,
    authDir: cleanString(raw.authDir),
    authDirFingerprint: cleanString(raw.authDirFingerprint),
  };
}

/**
 * @param {{
 *   normChannel: string | null,
 *   normBotId: string | null,
 *   transport: string,
 *   rawRuntimeMode: unknown,
 *   effectiveRuntimeMode: string,
 *   ownershipStore: OwnershipStoreLike | null | undefined,
 * }} ctx
 * @returns {Readonly<OwnershipRefusalDetails> | null}
 */
function checkStartInputs(ctx) {
  if (!ctx.normChannel) {
    return buildRefusal({
      code: 'ownership-invalid-channel',
      reason: 'missing-channel',
      channel: null,
      botId: ctx.normBotId,
      transport: ctx.transport,
      runtimeMode: String(ctx.rawRuntimeMode ?? 'local'),
      message: 'Missing channel name for single-active ownership check.',
    });
  }
  if (!VALID_RUNTIME_MODES.has(ctx.effectiveRuntimeMode)) {
    return buildRefusal({
      code: 'ownership-invalid-runtime-mode',
      reason: 'invalid-runtime-mode',
      channel: ctx.normChannel,
      botId: ctx.normBotId,
      transport: ctx.transport,
      runtimeMode: String(ctx.rawRuntimeMode),
      message: `Unsupported channel runtimeMode: ${String(ctx.rawRuntimeMode)}`,
    });
  }
  if (ctx.ownershipStore?.loadError) {
    return buildRefusal({
      code: 'ownership-store-corrupt',
      reason: 'store-corrupt',
      channel: ctx.normChannel,
      botId: ctx.normBotId,
      transport: ctx.transport,
      runtimeMode: ctx.effectiveRuntimeMode,
      message: '渠道归属状态存储损坏，已按 Fail-Closed 拒绝启动连接。',
    });
  }
  return null;
}

/**
 * @param {ParsedOwnershipRecord} record
 * @param {{
 *   normChannel: string,
 *   normBotId: string | null,
 *   transport: string,
 *   effectiveRuntimeMode: string,
 *   effectiveInstanceId: string | null,
 * }} ctx
 * @returns {Readonly<OwnershipRefusalDetails> | null}
 */
function checkOwnershipAssignment(record, ctx) {
  if (PENDING_HANDOFF_STATES.has(record.handoffState)) {
    return buildRefusal({
      code: 'ownership-handoff-pending',
      reason: 'handoff-in-progress',
      channel: ctx.normChannel,
      botId: ctx.normBotId,
      transport: ctx.transport,
      ownershipMode: record.mode,
      runtimeMode: ctx.effectiveRuntimeMode,
      ownerInstanceId: record.ownerInstanceId,
      handoffState: record.handoffState,
      generation: record.generation,
      message: `渠道 ${ctx.normChannel} 正在执行原子交接（${record.handoffState}），交接完成前禁止任何一端启动连接。`,
    });
  }
  const suffix = ctx.normBotId ? ` (${ctx.normBotId})` : '';
  if (ctx.effectiveRuntimeMode === 'local' && isCloudHostedOwnership(record.mode)) {
    return buildRefusal({
      code: 'channel-hosted-in-cloud',
      reason: 'hosted-in-cloud',
      channel: ctx.normChannel,
      botId: ctx.normBotId,
      transport: ctx.transport,
      ownershipMode: record.mode,
      runtimeMode: ctx.effectiveRuntimeMode,
      ownerInstanceId: record.ownerInstanceId,
      handoffState: record.handoffState,
      generation: record.generation,
      message: `渠道 ${ctx.normChannel}${suffix} 当前归属 Wisle 云端托管（hosted-in-cloud），本机已拒绝启动重复的 ${ctx.transport} 连接。`,
    });
  }
  if (ctx.effectiveRuntimeMode === 'cloud' && record.mode === CHANNEL_OWNERSHIP_MODES.LOCAL) {
    return buildRefusal({
      code: 'channel-owned-locally',
      reason: 'owned-locally',
      channel: ctx.normChannel,
      botId: ctx.normBotId,
      transport: ctx.transport,
      ownershipMode: record.mode,
      runtimeMode: ctx.effectiveRuntimeMode,
      ownerInstanceId: record.ownerInstanceId,
      handoffState: record.handoffState,
      generation: record.generation,
      message: `渠道 ${ctx.normChannel}${suffix} 当前归属桌面本机（local），云端已拒绝启动重复的 ${ctx.transport} 连接。`,
    });
  }
  if (ctx.effectiveInstanceId && record.ownerInstanceId && ctx.effectiveInstanceId !== record.ownerInstanceId) {
    return buildRefusal({
      code: 'ownership-instance-mismatch',
      reason: 'owner-instance-mismatch',
      channel: ctx.normChannel,
      botId: ctx.normBotId,
      transport: ctx.transport,
      ownershipMode: record.mode,
      runtimeMode: ctx.effectiveRuntimeMode,
      ownerInstanceId: record.ownerInstanceId,
      handoffState: record.handoffState,
      generation: record.generation,
      message: `渠道归属实例 ${record.ownerInstanceId} 与当前实例 ${ctx.effectiveInstanceId} 不匹配，拒绝双活启动。`,
    });
  }
  return null;
}

/**
 * Evaluate whether the current runtime (`local` desktop or `cloud`) is allowed
 * to start an outbound WS / long-polling / WhatsApp multi-device session.
 *
 * @param {ChannelStartOwnershipParams} [params]
 * @returns {Promise<Readonly<OwnershipDecision>>}
 */
export async function evaluateChannelStartOwnership(params = {}) {
  const normChannel = cleanString(params.channel)?.toLowerCase() ?? null;
  const normBotId = cleanString(params.botId);
  const transport = channelTransportKind(normChannel);
  const rawRuntimeMode = params.runtimeMode ?? 'local';
  const effectiveRuntimeMode = cleanString(params.runtimeMode ?? params.config?.runtimeMode)?.toLowerCase() ?? 'local';

  const inputRefusal = checkStartInputs({
    normChannel,
    normBotId,
    transport,
    rawRuntimeMode,
    effectiveRuntimeMode,
    ownershipStore: params.ownershipStore,
  });
  if (inputRefusal) return inputRefusal;

  const channelName = /** @type {string} */ (normChannel);
  const resolved = resolveOwnershipRecord({
    channel: channelName,
    botId: normBotId,
    ownership: params.ownership,
    ownershipStore: params.ownershipStore,
    config: params.config,
  });
  const record = parseOwnershipRecord(resolved.raw);
  if (!record) {
    return buildRefusal({
      code: 'ownership-invalid-state',
      reason: 'invalid-ownership-record',
      channel: channelName,
      botId: normBotId,
      transport,
      runtimeMode: effectiveRuntimeMode,
      message: '渠道单活归属配置无效，已按 Fail-Closed 拒绝启动。',
    });
  }

  const effectiveInstanceId = cleanString(params.instanceId ?? params.config?.instanceId);
  const assignmentRefusal = checkOwnershipAssignment(record, {
    normChannel: channelName,
    normBotId,
    transport,
    effectiveRuntimeMode,
    effectiveInstanceId,
  });
  if (assignmentRefusal) return assignmentRefusal;

  if (channelName === 'whatsapp') {
    const waRefusal = await evaluateWhatsappAuthDirGuard({
      botId: normBotId,
      authDir: params.authDir,
      runtimeMode: effectiveRuntimeMode,
      instanceId: effectiveInstanceId,
      ownershipStore: params.ownershipStore,
      transport,
    });
    if (waRefusal) return waRefusal;
  }

  return Object.freeze({
    allowed: /** @type {const} */ (true),
    code: /** @type {const} */ ('ok'),
    reason: /** @type {const} */ ('owned-by-runtime'),
    channel: channelName,
    botId: normBotId,
    transport,
    ownershipMode: record.mode,
    runtimeMode: effectiveRuntimeMode,
    ownerInstanceId: record.ownerInstanceId,
    handoffState: record.handoffState,
    generation: record.generation,
  });
}

/**
 * Assert channel ownership and throw {@link ChannelOwnershipError} when refused.
 *
 * @param {ChannelStartOwnershipParams} [params]
 * @returns {Promise<Readonly<import('./channel-ownership-types.mjs').OwnershipAllowedDetails>>}
 */
export async function assertChannelStartOwnership(params) {
  const decision = await evaluateChannelStartOwnership(params);
  if (!decision.allowed) {
    throw new ChannelOwnershipError(decision);
  }
  return decision;
}

/**
 * Runtime start helper: guards `#start()` before any WS / long-poll / WhatsApp
 * session or Harness startup, updating `status` on structured refusal.
 *
 * @param {ChannelStartOwnershipParams & {
 *   status?: object | null,
 *   connectionStateKey?: string | null,
 * }} [params]
 * @returns {Promise<Readonly<import('./channel-ownership-types.mjs').OwnershipAllowedDetails>>}
 */
export async function guardRuntimeStart(params = {}) {
  const connectionStateKey = params.connectionStateKey === undefined ? 'connectionState' : params.connectionStateKey;
  const statusObj = isObjectRecord(params.status) ? /** @type {Record<string, unknown>} */ (params.status) : null;
  try {
    const result = await assertChannelStartOwnership({
      channel: params.channel,
      botId: params.botId,
      config: params.config,
      authDir: params.authDir,
      ownership: params.ownership,
      ownershipStore: params.ownershipStore,
      runtimeMode: params.runtimeMode,
      instanceId: params.instanceId,
    });
    if (statusObj) {
      statusObj.ownershipRefusal = null;
    }
    return result;
  } catch (error) {
    if (error instanceof ChannelOwnershipError && statusObj) {
      statusObj.ready = false;
      if (connectionStateKey) statusObj[connectionStateKey] = 'failed';
      statusObj.lastError = error.message;
      statusObj.ownershipRefusal = error.details;
    }
    throw error;
  }
}

/**
 * Extract safe error `{ code, message }` preserving structured ownership error codes.
 *
 * @param {unknown} error
 * @param {string} fallbackCode
 * @param {string} fallbackMessage
 * @returns {Readonly<{ code: string, message: string }>}
 */
export function ownershipSafeError(error, fallbackCode, fallbackMessage) {
  if (error instanceof ChannelOwnershipError) {
    return Object.freeze({ code: error.code, message: error.message });
  }
  if (isObjectRecord(error) && error.name === 'ChannelOwnershipError' && typeof error.code === 'string') {
    return Object.freeze({
      code: error.code,
      message: typeof error.message === 'string' ? error.message : fallbackMessage,
    });
  }
  return Object.freeze({ code: fallbackCode, message: fallbackMessage });
}

/**
 * Resolve the active {@link ChannelOwnershipStore} from controller internals,
 * explicit config, or the shared `$DSH_HOME` store.
 *
 * @param {{ ownershipStore?: ChannelOwnershipStore | null } | null | undefined} internals
 * @param {{ ownershipStore?: ChannelOwnershipStore | null, dshHome?: string } | null | undefined} config
 * @returns {Promise<ChannelOwnershipStore>}
 */
export async function resolveSharedOwnershipStore(internals, config) {
  return internals?.ownershipStore
    ?? config?.ownershipStore
    ?? sharedChannelOwnershipStore(config?.dshHome);
}
