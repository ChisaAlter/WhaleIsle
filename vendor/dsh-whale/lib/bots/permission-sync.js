/**
 * Harness permission-preset mapping and live session synchronization for Wisle Bots.
 *
 * Bridges `BOT_PERMISSION_MODES` (`read-only` / `workspace-write` / `auto-review` / `full-access`)
 * to DeepSeek Harness `ctx.permissionPresets` (`read-only` / `workspace-write` / `danger-full-access` / `auto`)
 * across session creation, lazy agent restoration (`agent/created`), and live `updateBot` changes.
 */
import path from 'node:path';
import { mapBotPermissionModeToHarnessPreset } from '../../src/shared/index.js';
import { BOT_PRESET_ID, BOT_WORKER_PRESET_ID } from '../preset.js';
import { botsRootDir } from './fs-home.js';

/** @param {any} ctx @param {string} key */
function getCtxService(ctx, key) {
  if (!ctx) return null;
  if (typeof ctx.get === 'function') {
    const val = ctx.get(key);
    if (val !== undefined && val !== null) return val;
  }
  return ctx[key] ?? null;
}

/** @param {any} service */
function availablePresetNames(service) {
  return service && Array.isArray(service.names) ? service.names : null;
}

/** @param {unknown} error */
function formatError(error) {
  return error instanceof Error ? error.message : String(error ?? 'unknown_error');
}

/** @param {string} a @param {string} b */
function samePath(a, b) {
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

/**
 * Resolve the Harness permission preset name for a Bot `permissionMode`.
 * @param {unknown} mode
 * @param {any} ctx
 * @param {{ fallbackDefault?: boolean }} [options]
 * @returns {string | null}
 */
export function resolveHarnessPermissionPreset(mode, ctx = null, { fallbackDefault = false } = {}) {
  const service = getCtxService(ctx, 'permissionPresets');
  const mapped = mapBotPermissionModeToHarnessPreset(mode, availablePresetNames(service));
  if (mapped) return mapped;
  if (!fallbackDefault) return null;
  const def = service && typeof service.defaultPreset === 'string' ? service.defaultPreset.trim() : '';
  return def || 'workspace-write';
}

/** @param {any} ctx @param {string} sessionId @param {any} explicitSession */
function resolveLiveSession(ctx, sessionId, explicitSession = null) {
  if (explicitSession) return explicitSession;
  if (!sessionId) return null;
  const sessions = getCtxService(ctx, 'sessions');
  if (sessions && typeof sessions.get === 'function') {
    const found = sessions.get(sessionId);
    if (found) return found;
  }
  const agents = getCtxService(ctx, 'agents');
  if (agents && typeof agents.get === 'function') {
    const agent = agents.get(sessionId);
    return agent ? (agent.session ?? null) : null;
  }
  return null;
}

/** @param {any} ctx @param {any} service @param {any} liveSession @param {string} sessionId @param {string} preset */
function applyViaLiveSession(ctx, service, liveSession, sessionId, preset) {
  try {
    service.set(liveSession, preset);
    return { applied: true, preset };
  } catch (error) {
    const msg = formatError(error);
    ctx?.logger?.warn?.(`[dsh-bots:permission-sync] set("${sessionId}", "${preset}") failed: ${msg}`);
    return { applied: false, preset, error: msg };
  }
}

/** @param {any} ctx @param {any} service @param {any} liveSession @param {string} sessionId @param {string} preset */
function applyViaSetPreset(ctx, service, liveSession, sessionId, preset) {
  const sessions = getCtxService(ctx, 'sessions');
  if (sessions && typeof sessions.get === 'function' && !liveSession) {
    return { applied: false, preset, deferred: true };
  }
  try {
    service.setPreset({ sessionId, preset });
    return { applied: true, preset };
  } catch (error) {
    const msg = formatError(error);
    ctx?.logger?.warn?.(`[dsh-bots:permission-sync] setPreset("${sessionId}", "${preset}") failed: ${msg}`);
    return { applied: false, preset, error: msg };
  }
}

/**
 * Apply a Bot `permissionMode` to a live Harness session via `ctx.permissionPresets`.
 * @param {{
 *   ctx: any,
 *   sessionId: string,
 *   mode: unknown,
 *   session?: any,
 *   fallbackDefault?: boolean,
 * }} params
 */
export function applySessionPermissionPreset({ ctx, sessionId, mode, session = null, fallbackDefault = false }) {
  const service = getCtxService(ctx, 'permissionPresets');
  const preset = resolveHarnessPermissionPreset(mode, ctx, { fallbackDefault });
  if (!preset || !service) return { applied: false, preset };
  const liveSession = resolveLiveSession(ctx, sessionId, session);
  if (liveSession && typeof service.set === 'function') {
    return applyViaLiveSession(ctx, service, liveSession, sessionId, preset);
  }
  if (sessionId && typeof service.setPreset === 'function') {
    return applyViaSetPreset(ctx, service, liveSession, sessionId, preset);
  }
  return { applied: false, preset, deferred: true };
}

/**
 * Synchronize a Bot's updated `permissionMode` across its Home Chat and open non-Look-Around sessions.
 * @param {{ ctx: any, botsStore: any, botId: string, mode: unknown }} params
 */
export function syncBotSessionsPermissionMode({ ctx, botsStore, botId, mode }) {
  const bot = botsStore?.getBot?.(botId);
  if (!bot) return { botId, mode: null, preset: null, updatedSessionIds: [] };
  const preset = resolveHarnessPermissionPreset(mode, ctx, { fallbackDefault: true });
  /** @type {Set<string>} */
  const targetIds = new Set();
  if (bot.chatSessionId) targetIds.add(String(bot.chatSessionId));
  for (const chat of botsStore.listChats?.(bot.id, { includeClosed: false }) ?? []) {
    if (chat?.kind === 'look-around') continue;
    if (chat?.sessionId) targetIds.add(String(chat.sessionId));
  }
  /** @type {string[]} */
  const updatedSessionIds = [];
  for (const sid of targetIds) {
    const res = applySessionPermissionPreset({ ctx, sessionId: sid, mode, fallbackDefault: true });
    if (res.applied) updatedSessionIds.push(sid);
  }
  return { botId: bot.id, mode: typeof mode === 'string' && mode.trim() ? mode.trim() : null, preset, updatedSessionIds };
}

/** @param {any} botsStore @param {string} sid @param {any} header @param {string | undefined} dshHome */
function resolveBotModeForSession(botsStore, sid, header, dshHome) {
  const chat = typeof botsStore.getChat === 'function' ? botsStore.getChat(sid) : null;
  let bot = chat && chat.botId ? botsStore.getBot(chat.botId) : null;
  if (!bot && typeof botsStore.listBots === 'function') {
    bot = botsStore.listBots().find((/** @type {any} */ b) => b.chatSessionId === sid) ?? null;
  }
  if (!bot && header?.agentPreset === BOT_PRESET_ID && typeof header?.cwd === 'string' && dshHome && typeof botsStore.listBots === 'function') {
    const root = botsRootDir(dshHome);
    bot = botsStore.listBots().find((/** @type {any} */ b) => samePath(header.cwd, path.join(root, b.folder))) ?? null;
  }
  if (!bot) return null;
  return {
    mode: chat && chat.kind === 'look-around' ? 'read-only' : (bot.permissionMode ?? null),
  };
}

/** @param {any} payload */
function extractAgentInfo(payload) {
  const agent = payload && payload.agent ? payload.agent : payload;
  const session = agent ? (agent.session ?? null) : null;
  const sid = String((agent && agent.id) || (session && session.id) || '').trim();
  const header = session ? (session.header ?? null) : null;
  return { session, sid, header };
}

/**
 * Keep lazily restored or newly activated Bot agents synchronized with the Bot's
 * current `permissionMode` (restoring Harness `defaultPreset` when `permissionMode`
 * was cleared back to `null`, and pinning Look Around agents to `read-only`).
 * Supports eager host-level mounting via lazy `getRuntime(hint)` so cold-start
 * session restores before the first `/dsh-bots/*` request are never missed.
 * @param {{ ctx: any, botsStore?: any, dshHome?: string, getRuntime?: ((hint?: { forceForBotPreset?: boolean }) => any) | null }} params
 */
export function installAgentPermissionSync({ ctx, botsStore = null, dshHome = '', getRuntime = null }) {
  if (typeof ctx?.on !== 'function') return () => {};
  const off = ctx.on('agent/created', (/** @type {any} */ payload) => {
    const { session, sid, header } = extractAgentInfo(payload);
    if (!sid) return;
    const isBotPreset = header?.agentPreset === BOT_PRESET_ID || header?.agentPreset === BOT_WORKER_PRESET_ID;
    const runtime = typeof getRuntime === 'function' ? getRuntime({ forceForBotPreset: isBotPreset }) : null;
    const store = runtime?.botsStore ?? botsStore;
    if (!store) return;
    const resolved = resolveBotModeForSession(store, sid, header, runtime?.dshHome ?? dshHome);
    if (!resolved) return;
    applySessionPermissionPreset({ ctx, sessionId: sid, mode: resolved.mode, session, fallbackDefault: true });
  }, { global: true });
  return () => {
    try { off?.(); } catch { /* Best-effort agent permission sync teardown. */ }
  };
}

/**
 * Refresh the Harness presentation title for a Bot's Home Chat session after rename.
 * @param {{ controller: any, sessionId: string, owner: string, title: string, signal?: AbortSignal }} params
 */
export async function syncHomeChatPresentation({ controller, sessionId, owner, title, signal }) {
  if (!sessionId || !title || typeof controller?.setPresentation !== 'function') return false;
  try {
    await controller.setPresentation(
      { sessionId, presentation: { owner, title } },
      signal ?? new AbortController().signal,
    );
    return true;
  } catch {
    return false;
  }
}
