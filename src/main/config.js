const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('node:util');
const { app, safeStorage } = require('electron');
const { projectRoot } = require('./paths');
const { DEFAULT_CLOSE_TO_TRAY } = require('./close-behavior');
const { normalizeRelayHostToken } = require('../shared/relay-auth');
const { normalizeRemotePatch, normalizeRemoteIceServers } = require('./remote-patch');
const { normalizeGrowthState } = require('./pet-growth');
const { normalizeStats } = require('./pet-stats');
const petSettings = require('./pet-settings');
const { normalizeUpdateProxy } = require('./system-proxy');
const { PRODUCT_NAME, LEGACY_PRODUCT_NAMES } = require('../shared/product-identity');
const { atomicWriteFileSync } = require('../shared/fs-safe');

const REMOTE_FEATURE_ENABLED = true;

const DEFAULTS = {
  workspace: '',
  host: '127.0.0.1',
  port: 3080,
  apiKey: '',
  baseUrl: '',
  dshBin: '',
  nodeBin: '',
  closeToTray: DEFAULT_CLOSE_TO_TRAY,
  approvalPopupEnabled: true,
  openAtLogin: false,
  openDevTools: false,
  theme: 'deepseek',
  locale: 'zh',
  githubToken: '',
  remoteEnabled: false,
  remotePort: 6767,
  remoteToken: '',
  remoteMode: 'relay',
  remoteBindAddress: '127.0.0.1',
  remoteLanTls: false,
  remoteRelayUrl: '',
  remoteRelayEndpoint: '',
  remoteRelayUseTls: false,
  remoteAppBaseUrl: '',
  remoteRelayToken: '',
  remoteIceServers: [],
  harnessAutoRestart: true,
  harnessRestartMaxAttempts: 3,
  harnessRestartBaseDelayMs: 1000,
  pluginRecovery: {
    skipUserPlugins: false,
    reason: '',
    at: '',
    appVersion: '',
  },
  quitAfterStart: true,
  autoStartDesktop: true,
  askOnUpdate: true,
  // Update center: download new versions in the background, then offer the install.
  autoDownloadUpdates: true,
  // Plain HTTP proxy for update downloads ('' = follow the system proxy).
  updateProxy: '',
  // Download route for the managed DSHD runtime ('' = user has not picked yet;
  // enum mirrors src/launcher/release-source.js ROUTES keys).
  downloadRoute: '',
  disabledPlugins: [],
  projectEnabled: true,
  // Built-in Bots (Whale assistant) — on by default; only an explicit `false` disables it.
  whaleAssistantEnabled: true,
  // Remote workspaces (SSH) — on by default; toggling restarts Harness so
  // the dsh-remote overlay composes or drops on the next start. Distinct
  // from `remoteEnabled`, which gates the phone/LAN remote pairing daemon.
  remoteWorkspaceEnabled: true,
  // Message channels (dsh-im, Settings → Remote → 消息渠道) — on by default;
  // toggling restarts Harness so the dsh-im overlay composes or drops on the
  // next start. A skip-user-plugins recovery start drops it too when the
  // recorded failure evidence names dsh-im.
  dshImEnabled: true,
  // External ACP agents (dsh-acp-agents, Settings → 内置功能) — off by default; toggling restarts Harness.
  acpAgentsEnabled: false,
  // Windows RDP Child Session background desktop host — opt-in.
  backgroundDesktopEnabled: false,
  starPrompt: {
    starredAt: '',
    dismissedForever: false,
    snoozedUntil: '',
  },
  pet: {
    enabled: true,
    xRatio: 0.82,
    yRatio: 0.72,
    petId: '',
  },
  live2dPet: {
    enabled: false,
    x: null,
    y: null,
    growth: { points: 0, tokensFed: 0, tokensSeen: 0 },
    stats: { satiety: 70, mood: 70, affection: 0, lastTick: 0, care: {} },
    settings: petSettings.defaultSettings(),
    dsh: petSettings.defaultDshState(),
    fileEaten: { total: 0, history: [] },
    assistantSessionId: '',
  },
};

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clampRatio(value, fallback) {
  const ratio = Number(value);
  return Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : fallback;
}

function normalizePetState(value) {
  const source = isPlainObject(value) ? value : {};
  return {
    enabled: source.enabled !== false,
    xRatio: clampRatio(source.xRatio, DEFAULTS.pet.xRatio),
    yRatio: clampRatio(source.yRatio, DEFAULTS.pet.yRatio),
    petId: typeof source.petId === 'string' ? source.petId : '',
  };
}

function normalizePetStateInConfig(config) {
  return {
    ...config,
    pet: normalizePetState(config?.pet),
  };
}

function normalizeLive2dPetState(value) {
  if (value !== undefined && value === settingsCache?.config.live2dPet) return value;
  const source = isPlainObject(value) ? value : {};
  return {
    enabled: source.enabled === true,
    x: Number.isFinite(source.x) ? Math.round(source.x) : null,
    y: Number.isFinite(source.y) ? Math.round(source.y) : null,
    growth: normalizeGrowthState(source.growth),
    stats: normalizeStats(source.stats),
    settings: petSettings.normalizeSettings(source.settings),
    dsh: petSettings.normalizeDshState(source.dsh),
    fileEaten: petSettings.normalizeFileEaten(source.fileEaten),
    assistantSessionId: typeof source.assistantSessionId === 'string'
      ? source.assistantSessionId : '',
  };
}

function normalizeLive2dPetStateInConfig(config) {
  return {
    ...config,
    live2dPet: normalizeLive2dPetState(config?.live2dPet),
  };
}

/** @param {unknown} value */
function normalizeStarPromptState(value) {
  const source = isPlainObject(value) ? /** @type {Record<string, unknown>} */ (value) : {};
  return {
    starredAt: typeof source.starredAt === 'string' ? source.starredAt.trim() : '',
    dismissedForever: source.dismissedForever === true,
    snoozedUntil: typeof source.snoozedUntil === 'string' ? source.snoozedUntil.trim() : '',
  };
}

/** @param {Record<string, any>} config */
function normalizeStarPromptInConfig(config) {
  return {
    ...config,
    starPrompt: normalizeStarPromptState(config?.starPrompt),
  };
}

function normalizeRendererConfigPatch(patch) {
  if (!isPlainObject(patch)) {
    throw new TypeError('Config patch must be an object');
  }
  const next = {};
  for (const [key, value] of Object.entries(patch)) {
    if (['closeToTray', 'approvalPopupEnabled', 'openAtLogin', 'openDevTools', 'harnessAutoRestart', 'autoStartDesktop', 'projectEnabled', 'whaleAssistantEnabled', 'remoteWorkspaceEnabled', 'dshImEnabled', 'acpAgentsEnabled', 'backgroundDesktopEnabled'].includes(key)) {
      if (typeof value !== 'boolean') {
        throw new TypeError(`${key} must be a boolean`);
      }
      next[key] = value;
      continue;
    }
    if (key === 'harnessRestartMaxAttempts') {
      if (!Number.isInteger(value) || value < 1 || value > 10) {
        throw new TypeError(`${key} must be an integer from 1 to 10`);
      }
      next[key] = value;
      continue;
    }
    if (key === 'harnessRestartBaseDelayMs') {
      if (!Number.isInteger(value) || value < 500 || value > 30_000) {
        throw new TypeError(`${key} must be an integer from 500 to 30000`);
      }
      next[key] = value;
      continue;
    }
    if (key === 'locale') {
      if (value !== 'zh' && value !== 'en') {
        throw new TypeError('locale must be zh or en');
      }
      next.locale = value;
      continue;
    }
    if (key === 'theme') {
      if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)) {
        throw new TypeError('theme must be a valid theme id');
      }
      next.theme = value;
      continue;
    }
    if (key === 'downloadRoute') {
      if (!['', 'github', 'cnb'].includes(value)) {
        throw new TypeError('downloadRoute must be "", "github" or "cnb"');
      }
      next[key] = value;
      continue;
    }
    if (key === 'githubToken') {
      if (typeof value !== 'string' || value.length > 512 || /[\r\n\0]/.test(value)) {
        throw new TypeError('githubToken must be a valid string');
      }
      next.githubToken = value.trim();
      continue;
    }
    throw new Error(`Config field is not renderer-writable: ${key}`);
  }
  return next;
}

/**
 * Bind addresses the remote gateway may listen on: loopback default (127.0.0.1),
 * the all-interfaces wildcard (0.0.0.0 when explicitly set), or one dotted-quad
 * IPv4. Anything else falls back to the default so a corrupt config can never
 * widen or break the listener.
 */
function normalizeRemoteBindAddress(value) {
  const raw = String(value || '').trim();
  if (raw === '0.0.0.0') {
    return raw;
  }
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(raw)) {
    return DEFAULTS.remoteBindAddress;
  }
  const octets = raw.split('.').map((part) => Number(part));
  return octets.every((part) => part >= 0 && part <= 255) ? raw : DEFAULTS.remoteBindAddress;
}

function normalizeRemoteConfig(config) {
  const next = { ...config };
  next.remoteEnabled = REMOTE_FEATURE_ENABLED && next.remoteEnabled === true;
  // ChisaCode Away uses host:port endpoints. Empty → desktop built-in relay.
  const {
    DEFAULT_PUBLIC_APP_BASE_URL,
    DEFAULT_RELAY_ENDPOINT,
    DEFAULT_RELAY_USE_TLS,
    LEGACY_DEFAULT_PUBLIC_APP_BASE_URL,
    LEGACY_DEFAULT_RELAY_ENDPOINT,
    normalizePublicAppBaseUrl,
    normalizeRelayEndpoint,
  } = require('../shared/lan');
  const relayCandidate = typeof next.remoteRelayUrl === 'string'
    ? next.remoteRelayUrl
    : (next.remoteRelayEndpoint || '');
  const normalizedEndpoint = normalizeRelayEndpoint(relayCandidate);
  const useBuiltInRelay = !normalizedEndpoint || normalizedEndpoint === LEGACY_DEFAULT_RELAY_ENDPOINT;
  const endpoint = useBuiltInRelay ? DEFAULT_RELAY_ENDPOINT : normalizedEndpoint;
  next.remoteRelayEndpoint = endpoint;
  next.remoteRelayUrl = endpoint;
  next.remoteRelayUseTls = useBuiltInRelay ? DEFAULT_RELAY_USE_TLS : next.remoteRelayUseTls === true;
  // Empty stays empty — never backfill the relay origin as an SPA landing host.
  const appBaseUrl = normalizePublicAppBaseUrl(next.remoteAppBaseUrl, {
    relayEndpoint: endpoint,
  });
  next.remoteAppBaseUrl = appBaseUrl === LEGACY_DEFAULT_PUBLIC_APP_BASE_URL
    || appBaseUrl === DEFAULT_PUBLIC_APP_BASE_URL
    ? ''
    : appBaseUrl;
  // Legacy host token is ignored for product pairing; keep field for migration clears.
  next.remoteRelayToken = normalizeRelayHostToken(next.remoteRelayToken);
  next.remoteMode = next.remoteMode === 'lan' ? 'lan' : 'relay';
  const remotePort = Number(next.remotePort);
  next.remotePort = Number.isInteger(remotePort) && remotePort >= 1024 && remotePort <= 65535
    ? remotePort
    : DEFAULTS.remotePort;
  next.remoteBindAddress = normalizeRemoteBindAddress(next.remoteBindAddress);
  next.remoteLanTls = next.remoteLanTls === true;
  next.remoteIceServers = normalizeRemoteIceServers(next.remoteIceServers, { strict: false });
  return next;
}

function normalizeHarnessRecovery(config) {
  const next = { ...config };
  next.harnessAutoRestart = typeof next.harnessAutoRestart === 'boolean'
    ? next.harnessAutoRestart
    : DEFAULTS.harnessAutoRestart;
  const maxAttempts = Number(next.harnessRestartMaxAttempts);
  next.harnessRestartMaxAttempts = Number.isInteger(maxAttempts) && maxAttempts >= 1 && maxAttempts <= 10
    ? maxAttempts
    : DEFAULTS.harnessRestartMaxAttempts;
  const baseDelayMs = Number(next.harnessRestartBaseDelayMs);
  next.harnessRestartBaseDelayMs = Number.isInteger(baseDelayMs) && baseDelayMs >= 500 && baseDelayMs <= 30_000
    ? baseDelayMs
    : DEFAULTS.harnessRestartBaseDelayMs;
  return next;
}

function normalizePluginRecovery(config) {
  const value = isPlainObject(config.pluginRecovery) ? config.pluginRecovery : {};
  return {
    ...config,
    pluginRecovery: {
      skipUserPlugins: value.skipUserPlugins === true,
      reason: typeof value.reason === 'string' ? value.reason.slice(0, 500) : '',
      at: typeof value.at === 'string' ? value.at.slice(0, 80) : '',
      appVersion: typeof value.appVersion === 'string' ? value.appVersion.slice(0, 80) : '',
      logTail: Array.isArray(value.logTail)
        ? value.logTail.filter((line) => typeof line === 'string').slice(-80).map((line) => line.slice(0, 240))
        : [],
    },
  };
}

function normalizeDisabledPlugins(list) {
  const { withoutAcpAgentsAliases } = require('./dsh-acp-agents-desktop');
  const { withoutDshImAliases } = require('./dsh-im-desktop');
  const { withoutDshWhaleAliases } = require('./dsh-whale-desktop');
  const { withoutDshRemoteAliases } = require('./dsh-remote-desktop');
  const { withoutUsagePanelAliases } = require('./usage-panel-preset');
  const { withoutTaskControlAliases } = require('./task-control-overlay');
  return [...new Set(withoutTaskControlAliases(withoutDshWhaleAliases(withoutDshRemoteAliases(withoutUsagePanelAliases(withoutDshImAliases(withoutAcpAgentsAliases(
    (Array.isArray(list) ? list : [])
      .map((name) => String(name || '').trim())
      .filter(Boolean),
  )))))))];
}

/** A stored proxy that no longer parses is dropped rather than breaking every update check.
 * @param {unknown} value
 */
function validUpdateProxy(value) {
  try { return normalizeUpdateProxy(value); } catch { return ''; }
}

function normalizeLauncherSettings(config) {
  return {
    ...config,
    acpAgentsEnabled: config.acpAgentsEnabled === true,
    backgroundDesktopEnabled: config.backgroundDesktopEnabled === true,
    approvalPopupEnabled: config.approvalPopupEnabled !== false,
    quitAfterStart: config.quitAfterStart !== false,
    autoStartDesktop: config.autoStartDesktop !== false,
    askOnUpdate: config.askOnUpdate !== false,
    autoDownloadUpdates: config.autoDownloadUpdates !== false,
    updateProxy: validUpdateProxy(config.updateProxy),
    downloadRoute: config.downloadRoute === 'gitee' ? 'cnb' : ['github', 'cnb'].includes(config.downloadRoute) ? config.downloadRoute : '',
    disabledPlugins: normalizeDisabledPlugins(config.disabledPlugins),
  };
}

function normalizeLauncherConfigPatch(patch) {
  if (!isPlainObject(patch)) {
    throw new TypeError('Config patch must be an object');
  }
  const next = {};
  for (const [key, value] of Object.entries(patch)) {
    if (['quitAfterStart', 'autoStartDesktop', 'askOnUpdate', 'closeToTray'].includes(key)) {
      if (typeof value !== 'boolean') {
        throw new TypeError(`${key} must be a boolean`);
      }
      next[key] = value;
      continue;
    }
    if (key === 'downloadRoute') {
      if (!['', 'github', 'cnb'].includes(value)) {
        throw new TypeError('downloadRoute must be "", "github" or "cnb"');
      }
      next[key] = value;
      continue;
    }
    if (key === 'components') {
      // Lane-owned namespace (launcher components platform): renderer writes
      // whole object blobs; the components module validates the inner shape.
      if (!isPlainObject(value) || JSON.stringify(value).length > 65536) {
        throw new TypeError('components must be a plain object under 64KiB');
      }
      next[key] = value;
      continue;
    }
    throw new Error(`Config field is not launcher-writable: ${key}`);
  }
  return next;
}

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function credentialsPath() {
  return path.join(app.getPath('userData'), 'credentials.json');
}

/**
 * Parse JSON the way these files are really written: Windows editors and PowerShell 5.1 prepend a UTF-8 byte order mark,
 * which JSON.parse rejects, so a hand-edited file would otherwise be treated as corrupt and replaced by the defaults.
 * @param {string} text file contents.
 * @returns {unknown} the parsed value.
 */
function parseJsonText(text) {
  return JSON.parse(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text);
}

/**
 * Read the settings file. A missing file is empty; a file that does not parse
 * is moved aside so its contents survive the defaults written after it. Any
 * other read failure marks the file unreadable: a save must not replace
 * settings it could not see.
 */
function readSettingsFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return error.code === 'ENOENT' ? { stored: {} } : { stored: {}, unreadable: error };
  }
  try {
    const parsed = parseJsonText(text);
    return { stored: isPlainObject(parsed) ? parsed : {} };
  } catch {
    try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch (error) { return { stored: {}, unreadable: error }; }
    return { stored: {} };
  }
}

function writeJson(file, data, options = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // The launcher and the desktop are separate processes writing the same files.
  atomicWriteFileSync(file, JSON.stringify(data, null, 2), { encoding: 'utf8', ...options });
}

/** Envelope marker for OS-keychain-encrypted credentials.json. */
const CREDENTIALS_ENVELOPE_VERSION = 'safeStorage-v1';

/**
 * The injectable safeStorage face (tests replace it; plain Node has none).
 * Encryption is used only when the OS keychain is actually available —
 * otherwise reads and writes stay plaintext so no platform loses credentials.
 */
let safeStorageImpl = safeStorage;
/** @type {any} */
let credentialsCache = null;
/** @type {any} */
let canEncryptVerifiedImpl = null;

function setSafeStorageForTests(impl) {
  safeStorageImpl = impl === undefined ? safeStorage : impl;
  credentialsCache = null;
  canEncryptVerifiedImpl = null;
}

function getCachedCredentials(file, canEncrypt, fresh) {
  const key = settingsFileKey(file);
  if (!fresh && key !== null && credentialsCache?.key === key
      && credentialsCache.safeStorage === safeStorageImpl
      && credentialsCache.canEncrypt === canEncrypt) {
    return { key, hit: credentialsCache.creds };
  }
  return { key, hit: null };
}

function cacheCredentialsResult(file, key, canEncrypt, creds) {
  const afterKey = settingsFileKey(file);
  if (key !== null && afterKey !== null && key === afterKey) {
    credentialsCache = { key: afterKey, safeStorage: safeStorageImpl, canEncrypt, creds: freezeSettings(creds) };
    return credentialsCache.creds;
  }
  return creds;
}

function canEncryptCredentials() {
  if (safeStorageImpl && canEncryptVerifiedImpl === safeStorageImpl) return true;
  try {
    const ok = Boolean(safeStorageImpl
      && typeof safeStorageImpl.isEncryptionAvailable === 'function'
      && safeStorageImpl.isEncryptionAvailable()
      && typeof safeStorageImpl.encryptString === 'function'
      && typeof safeStorageImpl.decryptString === 'function');
    if (ok) canEncryptVerifiedImpl = safeStorageImpl;
    return ok;
  } catch {
    return false;
  }
}

function isEncryptedCredentialsFile(raw) {
  return Boolean(raw)
    && typeof raw === 'object'
    && raw.version === CREDENTIALS_ENVELOPE_VERSION
    && typeof raw.payload === 'string';
}

/**
 * Read credentials.json, decrypting the safeStorage envelope when present.
 * A legacy plaintext file that can now be encrypted is migrated in place
 * (one-time rewrite) so secrets do not stay on disk in the clear.
 */
/**
 * Credentials that exist but cannot be read or decrypted right now (a locked
 * keyring, a denied keychain prompt, a file held by another program) are
 * `unreadable`: reads see none, and saves leave the file untouched.
 */
function readCredentials(fresh = false) {
  const file = credentialsPath();
  const canEncrypt = canEncryptCredentials();
  const { key, hit } = getCachedCredentials(file, canEncrypt, fresh);
  if (hit) return { creds: hit, needsWrite: false };
  credentialsCache = null;
  let raw;
  try {
    raw = parseJsonText(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return error.code === 'ENOENT' ? { creds: {}, needsWrite: true } : { creds: {}, needsWrite: false, unreadable: true };
  }
  if (isEncryptedCredentialsFile(raw)) {
    if (!canEncrypt) return { creds: {}, needsWrite: false, unreadable: true };
    try {
      const json = safeStorageImpl.decryptString(Buffer.from(raw.payload, 'base64'));
      const parsed = JSON.parse(json);
      const creds = parsed && typeof parsed === 'object' ? parsed : {};
      return { creds: cacheCredentialsResult(file, key, canEncrypt, creds), needsWrite: false };
    } catch {
      return { creds: {}, needsWrite: false, unreadable: true };
    }
  }
  const plain = raw && typeof raw === 'object' ? raw : {};
  let needsWrite = false;
  if (canEncrypt) {
    try {
      writeCredentials(plain);
    } catch {
      needsWrite = true;
    }
    return { creds: plain, needsWrite };
  }
  return { creds: cacheCredentialsResult(file, key, canEncrypt, plain), needsWrite };
}

/**
 * User-visible credential storage mode for About / diagnostics:
 * `encrypted` when safeStorage (OS keychain) protects credentials.json,
 * `plaintext` on platforms where it falls back to a clear-text file
 * (e.g. Linux without an unlocked keyring).
 */
function credentialStorageMode() {
  return canEncryptCredentials() ? 'encrypted' : 'plaintext';
}

/** Persist credentials, encrypted via safeStorage whenever the OS allows. */
function writeCredentials(data) {
  credentialsCache = null;
  const file = credentialsPath();
  // Owner-only: the plaintext fallback must not be readable by other local users.
  if (!canEncryptCredentials()) {
    writeJson(file, data, { mode: 0o600 });
    return;
  }
  const payload = safeStorageImpl.encryptString(JSON.stringify(data)).toString('base64');
  writeJson(file, { version: CREDENTIALS_ENVELOPE_VERSION, payload }, { mode: 0o600 });
}

function isUnsafeWorkspace(dir) {
  if (!app.isPackaged || !dir) return false;
  const resources = path.normalize(process.resourcesPath);
  const resolved = path.normalize(dir);
  return resolved === resources || resolved.startsWith(`${resources}${path.sep}`);
}

function defaultWorkspace() {
  if (app.isPackaged) {
    const documents = app.getPath('documents');
    for (const legacyName of LEGACY_PRODUCT_NAMES) {
      const legacy = path.join(documents, legacyName);
      if (fs.existsSync(legacy)) return legacy;
    }
    return path.join(documents, PRODUCT_NAME);
  }
  return projectRoot();
}

/** @param {string} workspace */
function hasStoredWorkspace(workspace) {
  return Boolean(workspace && settingsCache?.stored?.workspace === workspace && settingsCache.key === settingsFileKey(configPath()));
}

// The pet ledger can contain tens of thousands of entries. Reuse only the
// normalized settings of an unchanged file; credentials remain a live read.
let settingsCache = /** @type {any} */ (null);

function settingsFileKey(file) {
  try {
    const stat = fs.statSync(file, { bigint: true });
    return [file, stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
  } catch {
    return null;
  }
}

function freezeSettings(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) freezeSettings(child);
  return Object.freeze(value);
}

function readConfigLayers(fresh = false) {
  const file = configPath();
  const key = settingsFileKey(file);
  let stored;
  let configUnreadable;
  let settings;
  if (!fresh && key !== null && settingsCache?.key === key) {
    ({ stored, config: settings } = settingsCache);
  } else {
    settingsCache = null;
    ({ stored, unreadable: configUnreadable } = readSettingsFile(file));
    settings = normalizeLauncherSettings(
      normalizeStarPromptInConfig(
        normalizePetStateInConfig(normalizeLive2dPetStateInConfig(normalizeRemoteConfig(normalizePluginRecovery(normalizeHarnessRecovery({ ...DEFAULTS, ...stored }))))),
      ),
    );
    if (!settings.workspace || isUnsafeWorkspace(settings.workspace)) {
      settings.workspace = defaultWorkspace();
    }
    if (settings.locale !== 'en' && settings.locale !== 'zh') {
      settings.locale = DEFAULTS.locale;
    }
    delete settings.pluginSubagent;
    delete settings.pluginGenUi;
    delete settings.dshbotEnabled;
    delete settings.dshbotPreset;
    // A missing, unreadable, corrupt, or concurrently replaced file must be
    // read again. In particular, never let cached defaults authorize a save.
    if (key !== null && !configUnreadable && key === settingsFileKey(file)) {
      settingsCache = { key, stored: freezeSettings(stored), config: freezeSettings(settings) };
    }
  }
  const { creds, needsWrite, unreadable: credentialsUnreadable = false } = readCredentials(fresh);
  const config = {
    ...settings,
    apiKey: typeof creds.apiKey === 'string' ? creds.apiKey : stored.apiKey || '',
    baseUrl: typeof creds.baseUrl === 'string' ? creds.baseUrl : stored.baseUrl || '',
    githubToken: typeof creds.githubToken === 'string' ? creds.githubToken : stored.githubToken || '',
    remoteToken: typeof creds.remoteToken === 'string' ? creds.remoteToken : stored.remoteToken || '',
    remoteRelayToken: normalizeRelayHostToken(typeof creds.remoteRelayToken === 'string' ? creds.remoteRelayToken : ''),
    remoteDevices: Array.isArray(creds.remoteDevices) ? [...creds.remoteDevices] : [],
  };
  return { config, stored, creds, credentialsNeedWrite: needsWrite, configUnreadable, credentialsUnreadable };
}

function loadConfig() {
  return readConfigLayers().config;
}

/**
 * Monotonic revision for the on-disk config. A start reads one snapshot and
 * must not silently mix it with values written by a Settings save that lands
 * in the middle of the start (port, disabled list, built-in plugin toggles).
 */
let configRevisionValue = 0;

function configRevision() {
  return configRevisionValue;
}

/**
 * One consistent config read: the parsed values plus the revision they belong
 * to. Long-running work keeps the object and compares the revision later.
 */
function readConfigSnapshot() {
  const revision = configRevisionValue;
  return { config: loadConfig(), revision };
}

const CREDENTIAL_KEYS = ['apiKey', 'baseUrl', 'githubToken', 'remoteToken', 'remoteRelayToken', 'remoteDevices'];

function saveConfig(next) {
  const { config: current, stored, creds, credentialsNeedWrite, configUnreadable, credentialsUnreadable } = readConfigLayers(true);
  if (configUnreadable) {
    throw new Error(`设置文件暂时无法读取，未保存：${configUnreadable.code || configUnreadable.message}`);
  }
  const credentialPatch = CREDENTIAL_KEYS.some((key) => Object.prototype.hasOwnProperty.call(next || {}, key));
  if (credentialsUnreadable && credentialPatch) {
    throw new Error('凭据暂时无法读取（系统钥匙串不可用或文件被占用），未保存，原有凭据保持不变');
  }
  const merged = normalizeLauncherSettings(
    normalizeStarPromptInConfig(
      normalizePetStateInConfig(normalizeLive2dPetStateInConfig(normalizeRemoteConfig(normalizePluginRecovery(normalizeHarnessRecovery({ ...current, ...next }))))),
    ),
  );
  if (merged.githubToken === '********') merged.githubToken = current.githubToken;
  if (merged.apiKey === '********') merged.apiKey = current.apiKey;
  merged.locale = merged.locale === 'en' ? 'en' : 'zh';
  delete merged.pluginSubagent;
  delete merged.pluginGenUi;
  delete merged.dshbotEnabled;
  delete merged.dshbotPreset;
  const { apiKey, baseUrl, githubToken, remoteToken, remoteRelayToken, remoteDevices, ...publicLayer } = merged;
  if (!isDeepStrictEqual(stored, publicLayer)) {
    writeJson(configPath(), publicLayer);
  }
  const credentials = {
    apiKey: apiKey || '',
    baseUrl: baseUrl || '',
    githubToken: githubToken || '',
    remoteToken: remoteToken || '',
    remoteRelayToken: remoteRelayToken || '',
    remoteDevices: Array.isArray(remoteDevices) ? remoteDevices : [],
  };
  if (!credentialsUnreadable && (credentialsNeedWrite || !isDeepStrictEqual(creds, credentials))) {
    writeCredentials(credentials);
  }
  configRevisionValue += 1;
  return merged;
}

function publicConfig(config) {
  return {
    ...config,
    starPrompt: normalizeStarPromptState(config?.starPrompt),
    pet: normalizePetState(config?.pet),
    live2dPet: normalizeLive2dPetState(config?.live2dPet),
    apiKey: config.apiKey ? '********' : '',
    githubToken: config.githubToken ? '********' : '',
    hasApiKey: Boolean(config.apiKey),
    hasGithubToken: Boolean(config.githubToken),
    remoteEnabled: Boolean(config.remoteEnabled),
    remoteAvailable: REMOTE_FEATURE_ENABLED,
    remotePort: Number(config.remotePort) || DEFAULTS.remotePort,
    remoteMode: config.remoteMode === 'lan' ? 'lan' : 'relay',
    remoteBindAddress: normalizeRemoteBindAddress(config.remoteBindAddress),
    remoteLanTls: config.remoteLanTls === true,
    remoteRelayUrl: config.remoteRelayUrl || '',
    remoteToken: '',
    remoteRelayToken: '',
    remoteDevices: [],
  };
}

function parkRemoteSnapshot(snap) {
  const base = snap && typeof snap === 'object' ? snap : {};
  return {
    ...base,
    available: false,
    enabled: false,
    listening: false,
    urls: [],
    token: '',
    pairingQr: '',
    pairingLinkUrl: '',
    pairingExpiresAtMs: null,
  };
}

function readDisabledPlugins(options = {}) {
  if (Array.isArray(options.disabledPlugins)) return options.disabledPlugins;
  try {
    if (!app?.getPath) return [];
    return loadConfig().disabledPlugins || [];
  } catch {
    return [];
  }
}

module.exports = {
  DEFAULTS,
  REMOTE_FEATURE_ENABLED,
  loadConfig,
  readConfigSnapshot,
  configRevision,
  saveConfig,
  publicConfig,
  parkRemoteSnapshot,
  defaultWorkspace,
  hasStoredWorkspace,
  configPath,
  credentialsPath,
  credentialStorageMode,
  setSafeStorageForTests,
  readDisabledPlugins,
  normalizeHarnessRecovery,
  normalizePluginRecovery,
  normalizeRendererConfigPatch,
  normalizeLauncherConfigPatch,
  normalizePetState,
  normalizeRemotePatch,
  normalizeRemoteBindAddress,
  normalizeRemoteConfig,
};
