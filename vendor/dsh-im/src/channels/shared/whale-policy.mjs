import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * @typedef {Record<string, unknown>} JsonObject
 */

/**
 * @typedef {Object} WhalePolicyOptions
 * @property {string | undefined} [home]
 * @property {boolean | undefined} [whaleAssistantEnabled]
 * @property {{ whaleAssistantEnabled?: unknown } | null | undefined} [config]
 * @property {Record<string, string | undefined> | NodeJS.ProcessEnv | undefined} [env]
 * @property {boolean | undefined} [cloudIsolatedHome]
 * @property {boolean} [throwOnMalformedJson]
 */

/**
 * @typedef {Object} WhaleAssistantPolicy
 * @property {boolean} enabled
 * @property {boolean} imDefault
 * @property {JsonObject} settings
 * @property {boolean} isolated
 * @property {'explicit' | 'env' | 'settings' | 'desktop-parent-config' | 'default'} source
 */

/**
 * @param {unknown} value
 * @returns {value is JsonObject}
 */
function isObjectRecord(value) {
  return value !== null && typeof value === 'object';
}

/**
 * @param {string} filePath
 * @param {{ throwOnMalformed?: boolean }} [options]
 * @returns {unknown}
 */
function readJsonOptional(filePath, options = {}) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    const code = isObjectRecord(error) ? error.code : undefined;
    if (code === 'ENOENT') return null;
    if (options.throwOnMalformed) throw error;
    return null;
  }
}

/**
 * @param {{ whaleAssistantEnabled?: unknown, config?: { whaleAssistantEnabled?: unknown } | null }} [options]
 * @returns {boolean | undefined}
 */
function explicitBoolean(options = {}) {
  if (typeof options.whaleAssistantEnabled === 'boolean') return options.whaleAssistantEnabled;
  const config = options.config;
  if (isObjectRecord(config) && typeof config.whaleAssistantEnabled === 'boolean') {
    return config.whaleAssistantEnabled;
  }
  return undefined;
}

/**
 * @param {unknown} raw
 * @returns {boolean | undefined}
 */
function parseEnvBoolean(raw) {
  if (raw === undefined || raw === null) return undefined;
  const normalized = String(raw).trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on') return true;
  return false;
}

/**
 * @param {JsonObject | null | undefined} settings
 * @returns {boolean | undefined}
 */
function settingsBoolean(settings) {
  if (!isObjectRecord(settings)) return undefined;
  if (typeof settings.whaleAssistantEnabled === 'boolean') return settings.whaleAssistantEnabled;
  if (typeof settings.assistantEnabled === 'boolean') return settings.assistantEnabled;
  if (typeof settings.enabled === 'boolean') return settings.enabled;
  return undefined;
}

/**
 * Resolve effective assistant enablement using precedence rules.
 *
 * @param {{
 *   whaleAssistantEnabled?: boolean,
 *   config?: { whaleAssistantEnabled?: unknown } | null,
 *   env?: Record<string, string | undefined>,
 *   settings: JsonObject,
 *   home?: string,
 *   isolated: boolean,
 *   throwOnMalformedJson: boolean,
 * }} params
 * @returns {{ enabled: boolean, source: WhaleAssistantPolicy['source'] }}
 */
function resolveEnabledSource(params) {
  const fromExplicit = explicitBoolean({
    whaleAssistantEnabled: params.whaleAssistantEnabled,
    config: params.config,
  });
  if (fromExplicit !== undefined) return { enabled: fromExplicit, source: 'explicit' };

  const fromEnv = parseEnvBoolean(params.env?.DSH_WHALE_ASSISTANT_ENABLED);
  if (fromEnv !== undefined) return { enabled: fromEnv, source: 'env' };

  const fromSettings = settingsBoolean(params.settings);
  if (fromSettings !== undefined) return { enabled: fromSettings, source: 'settings' };

  if (!params.isolated && typeof params.home === 'string' && params.home.length > 0) {
    const parentCfg = readJsonOptional(join(dirname(params.home), 'config.json'), {
      throwOnMalformed: params.throwOnMalformedJson,
    });
    if (isObjectRecord(parentCfg)) {
      return {
        enabled: parentCfg.whaleAssistantEnabled !== false,
        source: 'desktop-parent-config',
      };
    }
  }

  return { enabled: true, source: 'default' };
}

/**
 * Check whether cloud tenant isolation prevents reading parent desktop config.
 *
 * @param {{ cloudIsolatedHome?: boolean, env?: Record<string, string | undefined> }} [options]
 * @returns {boolean}
 */
export function isCloudIsolatedHome(options = {}) {
  if (typeof options.cloudIsolatedHome === 'boolean') return options.cloudIsolatedHome;
  const env = options.env ?? process.env;
  return String(env?.DSH_CLOUD_ISOLATED_HOME ?? '').trim() === '1';
}

/**
 * Resolve Whale Assistant enablement and IM default policy without cross-tenant
 * parent-directory (`dirname(home)/config.json`) reads under cloud isolation.
 *
 * Precedence for `enabled`:
 * 1. Explicit config (`whaleAssistantEnabled` / `config.whaleAssistantEnabled`)
 * 2. `env.DSH_WHALE_ASSISTANT_ENABLED`
 * 3. `$DSH_HOME/data/whale/settings.json` (`whaleAssistantEnabled` / `assistantEnabled` / `enabled`)
 * 4. Legacy desktop parent `dirname(home)/config.json` ONLY when `DSH_CLOUD_ISOLATED_HOME !== '1'`
 * 5. Default `true`
 *
 * @param {WhalePolicyOptions} [options]
 * @returns {WhaleAssistantPolicy}
 */
export function resolveWhaleAssistantPolicy(options = {}) {
  const env = options.env ?? process.env;
  const home = options.home !== undefined ? options.home : process.env.DSH_HOME;
  const throwOnMalformedJson = Boolean(options.throwOnMalformedJson);
  const isolated = isCloudIsolatedHome({ cloudIsolatedHome: options.cloudIsolatedHome, env });
  const parsedSettings = typeof home === 'string' && home.length > 0
    ? readJsonOptional(join(home, 'data', 'whale', 'settings.json'), { throwOnMalformed: throwOnMalformedJson })
    : null;
  const settings = isObjectRecord(parsedSettings) ? parsedSettings : {};
  const imDefault = settings.imDefault === true;
  const { enabled, source } = resolveEnabledSource({
    whaleAssistantEnabled: options.whaleAssistantEnabled,
    config: options.config,
    env,
    settings,
    home,
    isolated,
    throwOnMalformedJson,
  });
  return { enabled, imDefault, settings, isolated, source };
}
