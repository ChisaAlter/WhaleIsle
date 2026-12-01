import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import {
  CHANNEL_OWNERSHIP_MODES,
  ChannelOwnershipError,
  PENDING_HANDOFF_STATES,
  VALID_WHATSAPP_HANDOFF_MODES,
  WHATSAPP_FENCE_FILENAME,
  atomicWriteJson,
  buildRefusal,
  cleanString,
  errorCode,
  isCloudHostedOwnership,
  isObjectRecord,
  normalizeOwnershipMode,
} from './channel-ownership-types.mjs';

/**
 * @typedef {import('./channel-ownership-types.mjs').ChannelOwnershipEntry} ChannelOwnershipEntry
 * @typedef {import('./channel-ownership-types.mjs').OwnershipRefusalDetails} OwnershipRefusalDetails
 * @typedef {import('./channel-ownership-types.mjs').OwnershipStoreLike} OwnershipStoreLike
 */

/**
 * Compute an opaque SHA-256 identity fingerprint from a WhatsApp Baileys
 * `creds.json` so copied `authDir` snapshots can be detected without exposing
 * raw Signal keys.
 *
 * @param {unknown} authDir
 * @returns {Promise<string | null>}
 */
export async function computeWhatsappAuthFingerprint(authDir) {
  const dir = cleanString(authDir);
  if (!dir) return null;
  try {
    const raw = await readFile(join(dir, 'creds.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (!isObjectRecord(parsed)) return 'corrupt-creds';
    const me = isObjectRecord(parsed.me) ? parsed.me : null;
    const noiseKey = isObjectRecord(parsed.noiseKey) ? parsed.noiseKey : null;
    const signedIdentityKey = isObjectRecord(parsed.signedIdentityKey) ? parsed.signedIdentityKey : null;
    const meId = me?.id ?? null;
    const noisePub = noiseKey?.public ?? null;
    const identityPub = signedIdentityKey?.public ?? null;
    if (!meId && !noisePub && !identityPub) return null;
    const digest = createHash('sha256')
      .update(JSON.stringify({ meId, noisePub, identityPub }))
      .digest('hex');
    return `wa_auth_${digest}`;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    return 'corrupt-creds';
  }
}

/**
 * Read the local ownership fence file inside a WhatsApp `authDir`, if present.
 *
 * @param {unknown} authDir
 * @returns {Promise<Record<string, unknown> | null>}
 */
export async function readWhatsappAuthDirFence(authDir) {
  const dir = cleanString(authDir);
  if (!dir) return null;
  try {
    const parsed = JSON.parse(await readFile(join(dir, WHATSAPP_FENCE_FILENAME), 'utf8'));
    return isObjectRecord(parsed) ? parsed : { corrupt: true };
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    return { corrupt: true };
  }
}

/**
 * Persist an atomic ownership fence file inside a WhatsApp `authDir`.
 *
 * @param {unknown} authDir
 * @param {Record<string, unknown>} fence
 * @returns {Promise<void>}
 */
export async function writeWhatsappAuthDirFence(authDir, fence) {
  const dir = cleanString(authDir);
  if (!dir) throw new TypeError('authDir is required to write WhatsApp ownership fence');
  await atomicWriteJson(join(dir, WHATSAPP_FENCE_FILENAME), {
    version: 1,
    channel: 'whatsapp',
    ...fence,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * @param {unknown} fenceMode
 * @param {string} runtimeMode
 * @returns {boolean}
 */
function isFenceModeMismatch(fenceMode, runtimeMode) {
  if (!fenceMode) return true;
  if (runtimeMode === 'local' && isCloudHostedOwnership(fenceMode)) return true;
  return runtimeMode === 'cloud' && fenceMode === CHANNEL_OWNERSHIP_MODES.LOCAL;
}

/**
 * @param {Record<string, unknown>} fence
 * @param {{
 *   botId: string | null,
 *   runtimeMode: string,
 *   instanceId: string | null,
 *   transport: string,
 * }} ctx
 * @returns {Readonly<OwnershipRefusalDetails> | null}
 */
function evaluateWhatsappFenceRefusal(fence, ctx) {
  if (fence.corrupt) {
    return buildRefusal({
      code: 'whatsapp-authdir-dual-active',
      reason: 'authdir-fence-corrupt',
      channel: 'whatsapp',
      botId: ctx.botId,
      transport: ctx.transport,
      runtimeMode: ctx.runtimeMode,
      message: 'WhatsApp authDir 归属围栏文件损坏，禁止启动多设备会话。',
    });
  }

  const fenceMode = normalizeOwnershipMode(fence.mode);
  const fenceState = cleanString(fence.handoffState);
  const fenceBot = cleanString(fence.botId);
  const fenceInstance = cleanString(fence.ownerInstanceId);
  const fencePending = fenceState ? PENDING_HANDOFF_STATES.has(fenceState) : false;
  const botMismatch = Boolean(ctx.botId && fenceBot && fenceBot !== ctx.botId);
  const instanceMismatch = Boolean(ctx.instanceId && fenceInstance && fenceInstance !== ctx.instanceId);

  if (!fencePending && !isFenceModeMismatch(fenceMode, ctx.runtimeMode) && !botMismatch && !instanceMismatch) {
    return null;
  }

  return buildRefusal({
    code: 'whatsapp-authdir-dual-active',
    reason: fencePending ? 'authdir-handoff-pending' : 'authdir-fenced-to-other-owner',
    channel: 'whatsapp',
    botId: ctx.botId,
    transport: ctx.transport,
    ownershipMode: fenceMode,
    runtimeMode: ctx.runtimeMode,
    ownerInstanceId: fenceInstance,
    handoffState: fenceState,
    message: 'WhatsApp authDir 已被围栏锁定给云端或其他实例，禁止在当前运行时复制或双活启动。',
  });
}

/**
 * Guard WhatsApp multi-device startup against fenced or copied `authDir` snapshots.
 *
 * @param {{
 *   botId: string | null,
 *   authDir: unknown,
 *   runtimeMode: string,
 *   instanceId: string | null,
 *   ownershipStore: OwnershipStoreLike | null | undefined,
 *   transport: string,
 * }} params
 * @returns {Promise<Readonly<OwnershipRefusalDetails> | null>}
 */
export async function evaluateWhatsappAuthDirGuard(params) {
  const dir = cleanString(params.authDir);
  if (!dir) return null;

  const fence = await readWhatsappAuthDirFence(dir);
  if (fence) {
    const fenceRefusal = evaluateWhatsappFenceRefusal(fence, params);
    if (fenceRefusal) return fenceRefusal;
  }

  const fingerprint = await computeWhatsappAuthFingerprint(dir);
  if (fingerprint === 'corrupt-creds') {
    return buildRefusal({
      code: 'whatsapp-authdir-dual-active',
      reason: 'authdir-creds-corrupt',
      channel: 'whatsapp',
      botId: params.botId,
      transport: params.transport,
      runtimeMode: params.runtimeMode,
      message: 'WhatsApp creds.json 损坏，禁止启动多设备会话。',
    });
  }

  const conflict = params.ownershipStore?.findWhatsappAuthConflict?.({
    botId: params.botId,
    authDir: dir,
    authDirFingerprint: fingerprint,
    runtimeMode: params.runtimeMode,
  });
  if (!conflict) return null;

  return buildRefusal({
    code: 'whatsapp-authdir-dual-active',
    reason: 'authdir-copied-dual-active',
    channel: 'whatsapp',
    botId: params.botId,
    transport: params.transport,
    ownershipMode: conflict.mode ?? null,
    runtimeMode: params.runtimeMode,
    ownerInstanceId: conflict.ownerInstanceId ?? null,
    generation: conflict.generation ?? null,
    message: '检测到重复或已移交的 WhatsApp authDir 指纹，严格禁止端云复制双活。',
  });
}

/**
 * @param {ChannelOwnershipEntry} entry
 * @param {{
 *   normBotId: string | null,
 *   resolvedDir: string | null,
 *   fp: string | null,
 *   runtimeIsCloud: boolean,
 * }} ctx
 * @returns {boolean}
 */
function hasWhatsappEntryConflict(entry, ctx) {
  const entryMode = normalizeOwnershipMode(entry.mode);
  const entryIsCloud = isCloudHostedOwnership(entryMode);
  const sameBot = Boolean(ctx.normBotId && entry.botId && entry.botId === ctx.normBotId);
  const entryDir = cleanString(entry.authDir);

  if (ctx.resolvedDir && entryDir && resolve(entryDir) === ctx.resolvedDir) {
    if (!sameBot || entryIsCloud !== ctx.runtimeIsCloud || PENDING_HANDOFF_STATES.has(entry.handoffState)) {
      return true;
    }
  }
  if (ctx.fp && ctx.fp !== 'corrupt-creds' && entry.authDirFingerprint === ctx.fp) {
    const differentDir = Boolean(ctx.resolvedDir && entryDir && resolve(entryDir) !== ctx.resolvedDir);
    if (!sameBot || entryIsCloud !== ctx.runtimeIsCloud || differentDir) {
      return true;
    }
  }
  return false;
}

/**
 * Scan stored ownership entries for shared or copied WhatsApp auth directories.
 *
 * @param {Iterable<ChannelOwnershipEntry>} entries
 * @param {{
 *   botId?: string | null,
 *   authDir?: string | null,
 *   authDirFingerprint?: string | null,
 *   runtimeMode?: string,
 * }} [options]
 * @returns {ChannelOwnershipEntry | null}
 */
export function findWhatsappConflictInEntries(entries, options = {}) {
  const rawDir = cleanString(options.authDir);
  const ctx = {
    normBotId: cleanString(options.botId),
    resolvedDir: rawDir ? resolve(rawDir) : null,
    fp: cleanString(options.authDirFingerprint),
    runtimeIsCloud: options.runtimeMode === 'cloud',
  };
  for (const entry of entries) {
    if (entry.channel !== 'whatsapp') continue;
    if (hasWhatsappEntryConflict(entry, ctx)) {
      return structuredClone(entry);
    }
  }
  return null;
}

/**
 * Validate WhatsApp-specific handoff strategy and disallow `authDir` copy dual-active.
 *
 * @param {{
 *   botId: string | null,
 *   whatsappAuthMode?: unknown,
 *   allowAuthCopy?: boolean,
 *   preserveSourceAuth?: boolean,
 *   copyAuthDir?: boolean,
 *   sourceAuthDir?: unknown,
 *   targetAuthDir?: unknown,
 *   toMode: 'local' | 'hosted-in-cloud',
 *   toInstanceId: string | null,
 * }} params
 * @returns {void}
 */
export function validateWhatsappHandoff(params) {
  const waMode = cleanString(params.whatsappAuthMode);
  const copyRequested = waMode === 'copy'
    || params.allowAuthCopy === true
    || params.preserveSourceAuth === true
    || params.copyAuthDir === true;
  if (copyRequested) {
    throw new ChannelOwnershipError(buildRefusal({
      code: 'whatsapp-authdir-copy-forbidden',
      reason: 'whatsapp-authdir-copy-dual-active-forbidden',
      channel: 'whatsapp',
      botId: params.botId,
      ownershipMode: params.toMode,
      ownerInstanceId: params.toInstanceId,
      message: '严禁通过复制 WhatsApp authDir 实现端云双活；必须先停机并走唯一所有权迁移（exclusive-move）或重新扫码绑定（relink）。',
    }));
  }
  if (!waMode || !VALID_WHATSAPP_HANDOFF_MODES.has(waMode)) {
    throw new ChannelOwnershipError(buildRefusal({
      code: 'whatsapp-handoff-strategy-required',
      reason: 'missing-whatsapp-handoff-strategy',
      channel: 'whatsapp',
      botId: params.botId,
      ownershipMode: params.toMode,
      ownerInstanceId: params.toInstanceId,
      message: 'WhatsApp 原子交接必须显式声明策略为 "relink" 或 "exclusive-move"。',
    }));
  }
  const sourceDir = cleanString(params.sourceAuthDir);
  const targetDir = cleanString(params.targetAuthDir);
  if (waMode === 'exclusive-move' && sourceDir && targetDir && resolve(sourceDir) === resolve(targetDir)) {
    throw new ChannelOwnershipError(buildRefusal({
      code: 'whatsapp-authdir-dual-active',
      reason: 'shared-whatsapp-authdir-forbidden',
      channel: 'whatsapp',
      botId: params.botId,
      ownershipMode: params.toMode,
      ownerInstanceId: params.toInstanceId,
      message: '源端与目标端不能共用同一个 WhatsApp authDir 路径。',
    }));
  }
}
