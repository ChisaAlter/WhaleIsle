import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { resolveWhaleAssistantPolicy } from './whale-policy.mjs';

/**
 * @typedef {Object} ImBotRoute
 * @property {string} routeKey
 * @property {string} channel
 * @property {string | null} accountId
 * @property {string | null} botId
 * @property {string} sessionId
 */

/**
 * @typedef {Object} WhaleSessionResolution
 * @property {string | null} preset
 * @property {string} residentId
 * @property {string | null} sessionId
 * @property {string | null} [botId]
 * @property {string} [routeKey]
 */

/**
 * @typedef {Object} WhaleSessionStateLike
 * @property {(key: string) => (string | null | undefined)} [sessionFor]
 * @property {(key: string) => ({ kind?: string } | null | undefined)} [bindingFor]
 */

/**
 * @typedef {Object} WhaleHarnessLike
 * @property {{ channel?: string, botId?: string } | null} [accessGate]
 * @property {() => Promise<{ agentPreset?: string | null } | null | undefined>} [agentPresetSettings]
 * @property {(sessionId: string) => Promise<string | null | undefined>} [sessionPreset]
 */

/**
 * @typedef {Object} WhaleSessionOptions
 * @property {string | undefined} [home]
 * @property {WhaleSessionStateLike | null} [state]
 * @property {string} [key]
 * @property {string} [channel]
 * @property {string} [accountId]
 * @property {boolean} [whaleAssistantEnabled]
 * @property {{ whaleAssistantEnabled?: unknown } | null} [config]
 * @property {Record<string, string | undefined> | NodeJS.ProcessEnv} [env]
 * @property {boolean} [cloudIsolatedHome]
 */

/**
 * @param {unknown} value
 * @returns {string}
 */
function cleanStr(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObjectRecord(value) {
  return value !== null && typeof value === 'object';
}

/**
 * @param {string} filePath
 * @returns {unknown}
 */
function readJsonOptional(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    const code = isObjectRecord(error) ? error.code : undefined;
    if (code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * @param {string} home
 * @returns {Record<string, unknown> | null}
 */
function loadImRoutesMap(home) {
  try {
    const doc = readJsonOptional(join(home, 'data', 'bots', '_meta', 'im-routes.json'));
    if (!isObjectRecord(doc) || !isObjectRecord(doc.routes)) return null;
    return doc.routes;
  } catch {
    return null;
  }
}

/**
 * @param {Record<string, unknown>} routes
 * @param {string} normChannel
 * @param {string} normAccount
 * @returns {ImBotRoute | null}
 */
function pickActiveRoute(routes, normChannel, normAccount) {
  const candidates = normAccount ? [`${normChannel}:${normAccount}`, normChannel] : [normChannel];
  for (const routeKey of candidates) {
    const entry = routes[routeKey];
    if (!isObjectRecord(entry)) continue;
    if (entry.enabled === false || entry.paused === true) continue;
    const sessionId = cleanStr(entry.sessionId);
    if (!sessionId) continue;
    return {
      routeKey,
      channel: normChannel,
      accountId: normAccount || null,
      botId: cleanStr(entry.botId) || null,
      sessionId,
    };
  }
  return null;
}

/**
 * Look up a per-channel or per-account multi-bot route in
 * `$DSH_HOME/data/bots/_meta/im-routes.json`.
 * Returns `null` on miss, disabled route, or missing/invalid file so callers
 * seamlessly fall back to legacy `data/whale/settings.json`.
 *
 * @param {{ home?: string | undefined, channel?: string, accountId?: string }} [options]
 * @returns {ImBotRoute | null}
 */
export function resolveImBotRoute(options = {}) {
  const home = options.home !== undefined ? options.home : process.env.DSH_HOME;
  if (typeof home !== 'string' || !home) return null;
  const normChannel = cleanStr(options.channel).toLowerCase();
  if (!normChannel) return null;
  const routes = loadImRoutesMap(home);
  if (!routes) return null;
  return pickActiveRoute(routes, normChannel, cleanStr(options.accountId));
}

/**
 * @param {string | null | undefined} preset
 * @param {boolean} hasMultiBotRoute
 * @returns {boolean}
 */
function isWhalePresetCompatible(preset, hasMultiBotRoute) {
  if (!preset || preset === 'whale-girl') return true;
  return hasMultiBotRoute && preset === 'dsh-bot';
}

/**
 * @param {WhaleHarnessLike | null | undefined} harness
 * @param {WhaleSessionStateLike | null | undefined} state
 * @param {string | undefined} key
 * @param {boolean} hasChannel
 * @returns {Promise<boolean>}
 */
async function isManualBindingCompatible(harness, state, key, hasChannel) {
  if (!state || !key || typeof state.sessionFor !== 'function') return true;
  const bound = state.sessionFor(key);
  if (!bound || !harness || typeof harness.sessionPreset !== 'function') return true;
  const binding = typeof state.bindingFor === 'function' ? state.bindingFor(key) : null;
  if (binding?.kind !== 'manual') return true;
  const boundPreset = await harness.sessionPreset(bound);
  return isWhalePresetCompatible(boundPreset, hasChannel);
}

/** Resolve policy separately from persisted chat bindings. No Session is created.
 *
 * @param {WhaleHarnessLike | null | undefined} harness
 * @param {WhaleSessionOptions} [options]
 * @returns {Promise<WhaleSessionResolution>}
 */
export async function whaleSessionResolution(harness, options = {}) {
  const effectiveChannel = cleanStr(options.channel) || cleanStr(harness?.accessGate?.channel);
  const effectiveAccountId = cleanStr(options.accountId) || cleanStr(harness?.accessGate?.botId);
  const presetSettings = harness && typeof harness.agentPresetSettings === 'function'
    ? await harness.agentPresetSettings()
    : null;
  const preset = presetSettings?.agentPreset || null;
  const hasChannel = Boolean(effectiveChannel);
  if (!isWhalePresetCompatible(preset, hasChannel)) {
    return { preset, residentId: '', sessionId: null };
  }
  const bindingOk = await isManualBindingCompatible(harness, options.state, options.key, hasChannel);
  if (!bindingOk) {
    return { preset, residentId: '', sessionId: null };
  }
  return currentWhaleSessionResolution(preset, {
    home: options.home,
    channel: effectiveChannel,
    accountId: effectiveAccountId,
    whaleAssistantEnabled: options.whaleAssistantEnabled,
    config: options.config,
    env: options.env,
    cloudIsolatedHome: options.cloudIsolatedHome,
  });
}

/** Final same-process send admission reads the latest switches without yielding.
 *
 * @param {string | null} preset
 * @param {WhaleSessionOptions} [options]
 * @returns {WhaleSessionResolution}
 */
export function currentWhaleSessionResolution(preset, options = {}) {
  const home = options.home !== undefined ? options.home : process.env.DSH_HOME;
  const policy = resolveWhaleAssistantPolicy({
    home,
    whaleAssistantEnabled: options.whaleAssistantEnabled,
    config: options.config,
    env: options.env,
    cloudIsolatedHome: options.cloudIsolatedHome,
    throwOnMalformedJson: true,
  });
  const enabled = policy.enabled;

  const route = enabled
    ? resolveImBotRoute({ home, channel: options.channel, accountId: options.accountId })
    : null;
  if (route && isWhalePresetCompatible(preset, true)) {
    return {
      preset,
      residentId: route.sessionId,
      sessionId: route.sessionId,
      botId: route.botId,
      routeKey: route.routeKey,
    };
  }

  if (preset && preset !== 'whale-girl') return { preset, residentId: '', sessionId: null };
  const explicit = preset === 'whale-girl';
  const settings = policy.settings;
  const residentId = cleanStr(settings.sessionId);
  const available = enabled && settings.imDefault === true && Boolean(residentId);
  if (explicit && !available) {
    throw Object.assign(new Error('The resident whale assistant is unavailable for IM.'),
      { code: enabled && residentId ? 'whale-im-disabled' : 'whale-session-unavailable' });
  }
  return { preset, residentId, sessionId: available && (!preset || explicit) ? residentId : null };
}

/** The shared default never creates a second whale conversation.
 *
 * @param {WhaleHarnessLike | null | undefined} harness
 * @param {WhaleSessionOptions} [options]
 * @returns {Promise<string | null>}
 */
export async function sharedWhaleSessionId(harness, options) {
  return (await whaleSessionResolution(harness, options)).sessionId;
}
