const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-config-test-'));
const electronPath = require.resolve('electron');
require.cache[electronPath] = {
  id: electronPath,
  filename: electronPath,
  loaded: true,
  exports: {
    app: {
      isPackaged: false,
      getPath(name) {
        if (name === 'userData') return userData;
        if (name === 'documents') return userData;
        return userData;
      },
    },
  },
};

const {
  DEFAULTS,
  REMOTE_FEATURE_ENABLED,
  loadConfig,
  publicConfig,
  parkRemoteSnapshot,
  saveConfig,
  normalizeHarnessRecovery,
  normalizeRendererConfigPatch,
  normalizeLauncherConfigPatch,
  normalizeRemotePatch,
  normalizePetState,
} = require('./config');

test.after(() => {
  fs.rmSync(userData, { recursive: true, force: true });
});

test('Live2D pet is opt-in through config defaults and persistence', () => {
  assert.equal(DEFAULTS.live2dPet.enabled, false);
  for (const live2dPet of [undefined, {}, { enabled: 'true' }, { enabled: false }]) {
    assert.equal(publicConfig({ live2dPet }).live2dPet.enabled, false);
  }
  saveConfig({ live2dPet: { enabled: true, x: 12, y: 34 } });
  assert.equal(loadConfig().live2dPet.enabled, true);
  saveConfig({ live2dPet: { enabled: false, x: 12, y: 34 } });
  assert.equal(loadConfig().live2dPet.enabled, false);
  assert.equal(loadConfig().live2dPet.x, 12);
});

test('whale assistant defaults on while an explicit opt-out persists', () => {
  const before = loadConfig();
  try {
    assert.equal(DEFAULTS.whaleAssistantEnabled, true);
    fs.writeFileSync(path.join(userData, 'config.json'), '{}');
    assert.equal(loadConfig().whaleAssistantEnabled, true);
    saveConfig({ whaleAssistantEnabled: false });
    assert.equal(loadConfig().whaleAssistantEnabled, false);
    saveConfig({ whaleAssistantEnabled: true });
    assert.equal(loadConfig().whaleAssistantEnabled, true);
  } finally {
    saveConfig(before);
  }
});

test('Project defaults on for new and existing settings without a saved choice, while explicit opt-out persists', () => {
  const before = loadConfig();
  try {
    assert.equal(DEFAULTS.projectEnabled, true);
    fs.unlinkSync(path.join(userData, 'config.json'));
    assert.equal(loadConfig().projectEnabled, true, 'new profile');
    fs.writeFileSync(path.join(userData, 'config.json'), '{}');
    assert.equal(loadConfig().projectEnabled, true, 'existing profile without a saved Project choice');
    saveConfig({ projectEnabled: false });
    assert.equal(loadConfig().projectEnabled, false);
    saveConfig({ projectEnabled: true });
    assert.equal(loadConfig().projectEnabled, true);
  } finally {
    saveConfig(before);
  }
});

test('approvalPopupEnabled defaults on, persists, and is renderer-writable', () => {
  const before = loadConfig();
  try {
    assert.equal(DEFAULTS.approvalPopupEnabled, true);
    assert.deepEqual(normalizeRendererConfigPatch({ approvalPopupEnabled: false }), { approvalPopupEnabled: false });
    assert.throws(() => normalizeRendererConfigPatch({ approvalPopupEnabled: 'no' }), /boolean/);
    saveConfig({ approvalPopupEnabled: false });
    assert.equal(loadConfig().approvalPopupEnabled, false);
    saveConfig({ approvalPopupEnabled: true });
    assert.equal(loadConfig().approvalPopupEnabled, true);
  } finally {
    saveConfig(before);
  }
});

test('retired Bots flags are discarded on load and save', () => {
  const before = loadConfig();
  try {
    const saved = saveConfig({ dshbotEnabled: true, dshbotPreset: true });
    assert.equal(Object.hasOwn(saved, 'dshbotEnabled'), false);
    assert.equal(Object.hasOwn(saved, 'dshbotPreset'), false);
    const loaded = loadConfig();
    assert.equal(Object.hasOwn(loaded, 'dshbotEnabled'), false);
    assert.equal(Object.hasOwn(loaded, 'dshbotPreset'), false);
    const stored = JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8'));
    assert.equal(Object.hasOwn(stored, 'dshbotEnabled'), false);
    assert.equal(Object.hasOwn(stored, 'dshbotPreset'), false);
  } finally {
    saveConfig(before);
  }
});

test('Harness recovery defaults are bounded and enabled', () => {
  assert.equal(DEFAULTS.harnessAutoRestart, true);
  assert.equal(DEFAULTS.harnessRestartMaxAttempts, 3);
  assert.equal(DEFAULTS.harnessRestartBaseDelayMs, 1000);
  assert.equal(Object.hasOwn(DEFAULTS, 'dshbotEnabled'), false);
  assert.equal(DEFAULTS.projectEnabled, true);
  assert.deepEqual(normalizeHarnessRecovery({}), {
    harnessAutoRestart: true,
    harnessRestartMaxAttempts: 3,
    harnessRestartBaseDelayMs: 1000,
  });
});

test('invalid recovery settings fall back to safe defaults', () => {
  const invalid = normalizeHarnessRecovery({
    harnessAutoRestart: 'yes',
    harnessRestartMaxAttempts: 0,
    harnessRestartBaseDelayMs: 90_000,
  });
  assert.equal(invalid.harnessAutoRestart, true);
  assert.equal(invalid.harnessRestartMaxAttempts, 3);
  assert.equal(invalid.harnessRestartBaseDelayMs, 1000);

  assert.equal(normalizeHarnessRecovery({ harnessRestartMaxAttempts: 10 }).harnessRestartMaxAttempts, 10);
  assert.equal(normalizeHarnessRecovery({ harnessRestartBaseDelayMs: 500 }).harnessRestartBaseDelayMs, 500);
  assert.equal(normalizeHarnessRecovery({ harnessRestartBaseDelayMs: 30_000 }).harnessRestartBaseDelayMs, 30_000);
});

test('renderer config patch only accepts safe typed fields', () => {
  assert.deepEqual(normalizeRendererConfigPatch({
    closeToTray: false,
    autoStartDesktop: true,
    locale: 'en',
    harnessRestartMaxAttempts: 4,
    githubToken: ' token ',
    projectEnabled: true,
    remoteWorkspaceEnabled: false,
    dshImEnabled: false,
    acpAgentsEnabled: true,
  }), {
    closeToTray: false,
    autoStartDesktop: true,
    locale: 'en',
    harnessRestartMaxAttempts: 4,
    githubToken: 'token',
    projectEnabled: true,
    remoteWorkspaceEnabled: false,
    dshImEnabled: false,
    acpAgentsEnabled: true,
  });
  for (const patch of [
    { dshBin: 'C:\\malware.cmd' },
    { nodeBin: 'C:\\malware.exe' },
    { workspace: 'C:\\' },
    { baseUrl: 'https://attacker.invalid' },
    { closeToTray: 'yes' },
    { dshbotEnabled: true },
    { projectEnabled: 'yes' },
    { remoteWorkspaceEnabled: 'yes' },
    { dshImEnabled: 'yes' },
    { acpAgentsEnabled: 'yes' },
    { harnessRestartMaxAttempts: 99 },
  ]) {
    assert.throws(() => normalizeRendererConfigPatch(patch));
  }
});

test('remote IPC patch only accepts RemotePatch fields', () => {
  assert.deepEqual(normalizeRemotePatch({
    remoteEnabled: true,
    remoteMode: 'relay',
    remotePort: 3180,
    remoteRelayUrl: 'https://relay.example/path',
  }), {
    remoteEnabled: true,
    remoteMode: 'relay',
    remotePort: 3180,
    remoteRelayUrl: 'https://relay.example/path',
    remoteRelayUseTls: true,
  });
  assert.deepEqual(normalizeRemotePatch({ remoteEnabled: false }), { remoteEnabled: false });
  assert.deepEqual(
    normalizeRemotePatch({ remoteBindAddress: '127.0.0.1', remoteLanTls: true }),
    { remoteBindAddress: '127.0.0.1', remoteLanTls: true },
  );
  assert.deepEqual(
    normalizeRemotePatch({ remoteBindAddress: ' 192.168.1.20 ' }),
    { remoteBindAddress: '192.168.1.20' },
  );
  assert.deepEqual(
    normalizeRemotePatch({ remoteRelayToken: 'a'.repeat(32) }),
    { remoteRelayToken: 'a'.repeat(32) },
  );
  assert.deepEqual(normalizeRemotePatch({ remoteRelayToken: '' }), { remoteRelayToken: '' });
  for (const patch of [
    { apiKey: 'sk-stolen' },
    { workspace: 'C:\\' },
    { githubToken: 'ghp_stolen' },
    { quitAfterStart: false },
    { autoStartDesktop: true },
    { askOnUpdate: false },
    { remoteToken: 'pair-me' },
    { closeToTray: false },
    { remoteEnabled: 'yes' },
    { remoteMode: 'https' },
    { remotePort: 80 },
    { remoteBindAddress: 'evil; rm -rf /' },
    { remoteBindAddress: '999.0.0.1' },
    { remoteBindAddress: '::' },
    { remoteBindAddress: 42 },
    { remoteLanTls: 'yes' },
  ]) {
    assert.throws(() => normalizeRemotePatch(patch));
  }
});

test('remote bind address and LAN TLS normalize with safe fallbacks', () => {
  const { normalizeRemoteBindAddress, normalizeRemoteConfig } = require('./config');
  assert.equal(DEFAULTS.remoteBindAddress, '127.0.0.1');
  assert.equal(DEFAULTS.remoteLanTls, false);
  assert.equal(normalizeRemoteBindAddress('127.0.0.1'), '127.0.0.1');
  assert.equal(normalizeRemoteBindAddress('192.168.1.20'), '192.168.1.20');
  assert.equal(normalizeRemoteBindAddress('0.0.0.0'), '0.0.0.0');
  assert.equal(normalizeRemoteBindAddress('300.0.0.1'), '127.0.0.1');
  assert.equal(normalizeRemoteBindAddress('garbage'), '127.0.0.1');
  assert.equal(normalizeRemoteBindAddress(undefined), '127.0.0.1');
  const normalized = normalizeRemoteConfig({
    remoteBindAddress: 'not-an-ip',
    remoteLanTls: 'yes',
  });
  assert.equal(normalized.remoteBindAddress, '127.0.0.1');
  assert.equal(normalized.remoteLanTls, false);
  const saved = saveConfig({ remoteBindAddress: '127.0.0.1', remoteLanTls: true });
  assert.equal(saved.remoteBindAddress, '127.0.0.1');
  assert.equal(saved.remoteLanTls, true);
  const pub = publicConfig(saved);
  assert.equal(pub.remoteBindAddress, '127.0.0.1');
  assert.equal(pub.remoteLanTls, true);
  saveConfig({ remoteBindAddress: '0.0.0.0', remoteLanTls: false });
});

test('remote defaults to server without enabling pairing and preserves an explicit LAN choice', () => {
  const { normalizeRemoteConfig } = require('./config');
  assert.equal(DEFAULTS.remoteMode, 'relay');
  assert.equal(DEFAULTS.remoteEnabled, false);
  assert.equal(normalizeRemoteConfig({}).remoteMode, 'relay');
  assert.equal(normalizeRemoteConfig({ remoteMode: 'invalid' }).remoteMode, 'relay');
  assert.equal(publicConfig({}).remoteMode, 'relay');
  assert.equal(normalizeRemoteConfig({ remoteMode: 'lan' }).remoteMode, 'lan');
});

test('desktop pet defaults and malformed saved state are normalized', () => {
  assert.deepEqual(DEFAULTS.pet, { enabled: true, xRatio: 0.82, yRatio: 0.72, petId: '' });
  assert.deepEqual(normalizePetState({ enabled: 'yes', xRatio: 2, yRatio: -1, petId: 'wargreymon' }), {
    enabled: true,
    xRatio: 1,
    yRatio: 0,
    petId: 'wargreymon',
  });
  assert.equal(normalizePetState({ petId: 7 }).petId, '');
  assert.deepEqual(loadConfig().pet, DEFAULTS.pet);
});

test('remote feature is released: the flag is on and the saved config keeps remote settings', () => {
  assert.equal(REMOTE_FEATURE_ENABLED, true);
  const saved = saveConfig({ remoteEnabled: true, remoteMode: 'relay' });
  assert.equal(saved.remoteEnabled, true);
  assert.equal(saved.remoteMode, 'relay');
  const pub = publicConfig(saved);
  assert.equal(pub.remoteAvailable, true);
  assert.equal(pub.remoteEnabled, true);
  saveConfig({ remoteEnabled: false, remoteMode: 'lan' });
});

test('remote relay endpoint normalizes to host:port for ChisaCode transport', () => {
  const customRelay = saveConfig({
    remoteEnabled: true,
    remoteMode: 'relay',
    remoteRelayUrl: 'http://relay.example:8787/path',
    remoteRelayToken: 'a'.repeat(32),
  });
  assert.equal(customRelay.remoteEnabled, true);
  assert.equal(customRelay.remoteRelayUrl, 'relay.example:8787');
  assert.equal(customRelay.remoteRelayEndpoint, 'relay.example:8787');
  const defaultRelay = saveConfig({
    remoteEnabled: true,
    remoteMode: 'relay',
    remoteRelayUrl: 'http://125.124.85.212:8411/x',
    remoteRelayToken: 'a'.repeat(32),
  });
  assert.equal(defaultRelay.remoteRelayUrl, 'relay.whaleisle.net:443');
  assert.equal(defaultRelay.remoteRelayUseTls, true);
  const blockedRelay = saveConfig({
    remoteEnabled: true,
    remoteMode: 'relay',
    remoteRelayUrl: 'https://app.chisacode.sh/x',
    remoteRelayToken: 'a'.repeat(32),
  });
  assert.equal(blockedRelay.remoteRelayUrl, 'relay.whaleisle.net:443');
  assert.equal(blockedRelay.remoteRelayUseTls, true);
  const httpsRelay = saveConfig({
    remoteEnabled: true,
    remoteMode: 'relay',
    remoteRelayUrl: 'https://relay.example/path',
    remoteRelayToken: 'a'.repeat(32),
  });
  assert.equal(httpsRelay.remoteRelayUrl, 'relay.example:443');
  const lanMode = saveConfig({
    remoteEnabled: true,
    remoteMode: 'lan',
    remoteRelayUrl: '',
    remoteRelayToken: 'a'.repeat(32),
  });
  assert.equal(lanMode.remoteMode, 'lan');
  assert.equal(lanMode.remoteRelayUrl, 'relay.whaleisle.net:443');
  assert.equal(lanMode.remoteRelayUseTls, true);
  const pub = publicConfig(httpsRelay);
  assert.equal(pub.remoteAvailable, true);
  assert.equal(pub.remoteEnabled, true);
  saveConfig({ remoteEnabled: false, remoteMode: 'lan' });
});

test('remoteAppBaseUrl never backfills relay origin as SPA landing', () => {
  const { normalizeRemoteConfig } = require('./config');

  assert.equal(normalizeRemoteConfig({ remoteAppBaseUrl: '' }).remoteAppBaseUrl, '');
  assert.equal(normalizeRemoteConfig({ remoteAppBaseUrl: '  ' }).remoteAppBaseUrl, '');
  assert.equal(normalizeRemoteConfig({ remoteAppBaseUrl: undefined }).remoteAppBaseUrl, '');

  const saved = saveConfig({ remoteAppBaseUrl: '', remoteEnabled: true });
  assert.equal(saved.remoteAppBaseUrl, '');
  assert.notEqual(saved.remoteAppBaseUrl, 'https://whaleisle.net');
  assert.notEqual(saved.remoteAppBaseUrl, 'https://ayase.cn');
});

test('remoteAppBaseUrl override rejects relay port', () => {
  const { normalizeRemoteConfig } = require('./config');
  assert.equal(normalizeRemoteConfig({ remoteAppBaseUrl: 'http://125.124.85.212:8411' }).remoteAppBaseUrl, '');
  assert.equal(normalizeRemoteConfig({ remoteAppBaseUrl: 'http://125.124.85.212/dshd' }).remoteAppBaseUrl, 'http://125.124.85.212/dshd');
  assert.equal(normalizeRemoteConfig({ remoteAppBaseUrl: 'http://125.124.85.212:3389/dshd' }).remoteAppBaseUrl, '');
  assert.equal(normalizeRemoteConfig({ remoteAppBaseUrl: 'https://ayase.cn/dshd' }).remoteAppBaseUrl, '');
  assert.equal(normalizeRemoteConfig({ remoteAppBaseUrl: 'https://whaleisle.net/mobile' }).remoteAppBaseUrl, '');
});

test('remote migration changes only the retired built-in relay', () => {
  const { normalizeRemoteConfig } = require('./config');
  const migrated = normalizeRemoteConfig({
    remoteRelayUrl: '125.124.85.212:8411',
    remoteRelayUseTls: false,
  });
  assert.equal(migrated.remoteRelayUrl, 'relay.whaleisle.net:443');
  assert.equal(migrated.remoteRelayEndpoint, 'relay.whaleisle.net:443');
  assert.equal(migrated.remoteRelayUseTls, true);

  const migratedAyase = normalizeRemoteConfig({
    remoteRelayUrl: 'ayase.cn:443',
    remoteRelayUseTls: false,
  });
  assert.equal(migratedAyase.remoteRelayUrl, 'relay.whaleisle.net:443');
  assert.equal(migratedAyase.remoteRelayEndpoint, 'relay.whaleisle.net:443');
  assert.equal(migratedAyase.remoteRelayUseTls, true);

  const custom = normalizeRemoteConfig({
    remoteRelayUrl: 'relay.example.com:443',
    remoteRelayUseTls: false,
  });
  assert.equal(custom.remoteRelayUrl, 'relay.example.com:443');
  assert.equal(custom.remoteRelayUseTls, false);
});

test('parkRemoteSnapshot forces unavailable shape for IPC park path', () => {
  const parked = parkRemoteSnapshot({
    available: true,
    enabled: true,
    listening: true,
    token: 'secret',
    pairingQr: '<svg>secret</svg>',
    pairingLinkUrl: 'https://example.test/#offer=persistent-secret',
    pairingExpiresAtMs: 12345,
    urls: [{ pairingUrl: 'http://10.0.0.4:3180/#offer=secret' }],
  });
  assert.equal(parked.available, false);
  assert.equal(parked.enabled, false);
  assert.equal(parked.listening, false);
  assert.deepEqual(parked.urls, []);
  assert.equal(parked.token, '');
  assert.equal(parked.pairingQr, '');
  assert.equal(parked.pairingLinkUrl, '');
  assert.equal(parked.pairingExpiresAtMs, null);
});

test('saveConfig persists normalized recovery settings', () => {
  const saved = saveConfig({
    workspace: userData,
    harnessAutoRestart: false,
    harnessRestartMaxAttempts: 5,
    harnessRestartBaseDelayMs: 2000,
  });
  assert.equal(saved.harnessAutoRestart, false);
  assert.equal(saved.harnessRestartMaxAttempts, 5);
  assert.equal(saved.harnessRestartBaseDelayMs, 2000);

  const loaded = loadConfig();
  assert.equal(loaded.harnessAutoRestart, false);
  assert.equal(loaded.harnessRestartMaxAttempts, 5);
  assert.equal(loaded.harnessRestartBaseDelayMs, 2000);
});

test('current-start evidence persists a bounded original plugin recovery tail', () => {
  const before = loadConfig();
  const report = 'web boot: 1 entry did not activate\nuser-pack: import failed (see console for the import error)';
  const lines = Array.from({ length: 85 }, (_, index) => `line-${index}:${'x'.repeat(300)}`);
  const logTail = [null, ...lines, 42, ...report.split('\n')];
  const expected = logTail.filter((line) => typeof line === 'string').slice(-80).map((line) => line.slice(0, 240));
  try {
    saveConfig({ pluginRecovery: { skipUserPlugins: true, reason: report, at: 'failure-at', appVersion: '1.2.3', logTail } });
    const recovery = loadConfig().pluginRecovery;
    assert.equal(recovery.reason, report);
    assert.equal(recovery.logTail.length, 80);
    assert.deepEqual(recovery.logTail, expected);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8')).pluginRecovery.logTail, expected);
    saveConfig({ pluginRecovery: { skipUserPlugins: false } });
    assert.deepEqual(loadConfig().pluginRecovery.logTail, []);
  } finally {
    saveConfig({ pluginRecovery: before.pluginRecovery });
  }
});

test('saveConfig rejects out-of-range recovery values before writing', () => {
  saveConfig({
    harnessRestartMaxAttempts: 11,
    harnessRestartBaseDelayMs: 499,
  });
  const loaded = loadConfig();
  assert.equal(loaded.harnessRestartMaxAttempts, DEFAULTS.harnessRestartMaxAttempts);
  assert.equal(loaded.harnessRestartBaseDelayMs, DEFAULTS.harnessRestartBaseDelayMs);
});

test('publicConfig masks credentials and only reports presence flags', () => {
  const before = loadConfig();
  saveConfig({ apiKey: 'sk-test-secret', githubToken: 'ghp_test_secret', remoteToken: 'rt-test-secret' });
  try {
    const view = publicConfig(loadConfig());
    assert.equal(view.apiKey, '********');
    assert.equal(view.githubToken, '********');
    assert.equal(view.remoteToken, '');
    assert.equal(view.hasApiKey, true);
    assert.equal(view.hasGithubToken, true);
  } finally {
    saveConfig({ apiKey: before.apiKey, githubToken: before.githubToken, remoteToken: before.remoteToken });
  }
});

test('launcher defaults auto-start desktop, ask on update, and quit after a successful start', () => {
  assert.equal(DEFAULTS.quitAfterStart, true);
  assert.equal(DEFAULTS.autoStartDesktop, true);
  assert.equal(DEFAULTS.askOnUpdate, true);
  assert.deepEqual(DEFAULTS.disabledPlugins, []);
});

test('normalizeDisabledPlugins strips desktop built-in dsh-im, usage-panel, and remote aliases', () => {
  const before = loadConfig();
  saveConfig({
    disabledPlugins: ['@xmanrui/dsh-im', 'dsh-im', 'dsh-usage-panel', 'dsh-remote', 'dsh-project', 'user-pack'],
  });
  try {
    const loaded = loadConfig();
    assert.deepEqual(loaded.disabledPlugins, ['dsh-project', 'user-pack']);
  } finally {
    saveConfig({ disabledPlugins: before.disabledPlugins });
  }
});

test('remote workspace is enabled by default and its boolean setting persists to public config', () => {
  const before = loadConfig();
  try {
    assert.equal(DEFAULTS.remoteWorkspaceEnabled, true);
    assert.equal(before.remoteWorkspaceEnabled, true);
    const saved = saveConfig({ remoteWorkspaceEnabled: false });
    assert.equal(saved.remoteWorkspaceEnabled, false);
    assert.equal(loadConfig().remoteWorkspaceEnabled, false);
    assert.equal(publicConfig(saved).remoteWorkspaceEnabled, false);
    assert.deepEqual(normalizeRendererConfigPatch({ remoteWorkspaceEnabled: true }), {
      remoteWorkspaceEnabled: true,
    });
  } finally {
    saveConfig({ remoteWorkspaceEnabled: before.remoteWorkspaceEnabled });
  }
});

test('dsh-im is enabled by default and its boolean setting persists to public config', () => {
  const before = loadConfig();
  try {
    assert.equal(DEFAULTS.dshImEnabled, true);
    assert.equal(before.dshImEnabled, true);
    const saved = saveConfig({ dshImEnabled: false });
    assert.equal(saved.dshImEnabled, false);
    assert.equal(loadConfig().dshImEnabled, false);
    assert.equal(publicConfig(saved).dshImEnabled, false);
    assert.deepEqual(normalizeRendererConfigPatch({ dshImEnabled: true }), {
      dshImEnabled: true,
    });
  } finally {
    saveConfig({ dshImEnabled: before.dshImEnabled });
  }
});

test('external ACP agents toggle is disabled by default and persists to public config', () => {
  const before = loadConfig();
  try {
    assert.equal(DEFAULTS.acpAgentsEnabled, false);
    assert.equal(before.acpAgentsEnabled, false);
    const saved = saveConfig({ acpAgentsEnabled: true });
    assert.equal(saved.acpAgentsEnabled, true);
    assert.equal(loadConfig().acpAgentsEnabled, true);
    assert.equal(publicConfig(saved).acpAgentsEnabled, true);
    assert.deepEqual(normalizeRendererConfigPatch({ acpAgentsEnabled: false }), {
      acpAgentsEnabled: false,
    });
  } finally {
    saveConfig({ acpAgentsEnabled: before.acpAgentsEnabled });
  }
});

test('backgroundDesktopEnabled defaults off, persists, and is renderer-writable', () => {
  const before = loadConfig();
  try {
    assert.equal(DEFAULTS.backgroundDesktopEnabled, false);
    assert.equal(before.backgroundDesktopEnabled, false);
    const saved = saveConfig({ backgroundDesktopEnabled: true });
    assert.equal(saved.backgroundDesktopEnabled, true);
    assert.equal(loadConfig().backgroundDesktopEnabled, true);
    assert.equal(publicConfig(saved).backgroundDesktopEnabled, true);
    assert.deepEqual(normalizeRendererConfigPatch({ backgroundDesktopEnabled: false }), {
      backgroundDesktopEnabled: false,
    });
    assert.throws(() => normalizeRendererConfigPatch({ backgroundDesktopEnabled: 'yes' }), /boolean/);
  } finally {
    saveConfig({ backgroundDesktopEnabled: before.backgroundDesktopEnabled });
  }
});

test('launcher config patch accepts shell booleans plus downloadRoute', () => {
  assert.deepEqual(normalizeLauncherConfigPatch({
    quitAfterStart: false,
    autoStartDesktop: false,
    askOnUpdate: false,
    downloadRoute: 'cnb',
  }), {
    quitAfterStart: false,
    autoStartDesktop: false,
    askOnUpdate: false,
    downloadRoute: 'cnb',
  });
  assert.deepEqual(normalizeLauncherConfigPatch({ downloadRoute: '' }), { downloadRoute: '' });
  assert.throws(() => normalizeLauncherConfigPatch({ downloadRoute: 'gitlab' }));
  assert.throws(() => normalizeLauncherConfigPatch({ quitAfterStart: 'yes' }));
  assert.throws(() => normalizeLauncherConfigPatch({ disabledPlugins: ['evil'] }));
  assert.throws(() => normalizeLauncherConfigPatch({ apiKey: 'sk-stolen' }));
});

test('saved Gitee route migrates to CNB and remains selected after persistence', () => {
  const before = loadConfig();
  try {
    saveConfig({ downloadRoute: 'gitee' });
    assert.equal(loadConfig().downloadRoute, 'cnb');
    assert.equal(publicConfig(loadConfig()).downloadRoute, 'cnb');
    saveConfig({ downloadRoute: 'cnb' });
    assert.equal(loadConfig().downloadRoute, 'cnb');
  } finally {
    saveConfig({ downloadRoute: before.downloadRoute });
  }
});

test('the update proxy is stored in canonical form and a stored invalid value falls back to the system proxy', () => {
  assert.equal(DEFAULTS.updateProxy, '');
  assert.equal(saveConfig({ updateProxy: '127.0.0.1:7890' }).updateProxy, 'http://127.0.0.1:7890');
  assert.equal(loadConfig().updateProxy, 'http://127.0.0.1:7890');
  assert.equal(saveConfig({ updateProxy: 'socks5://127.0.0.1:1080' }).updateProxy, '');
  assert.equal(loadConfig().updateProxy, '');
  assert.equal(saveConfig({ updateProxy: 'http://proxy.lan:8080' }).updateProxy, 'http://proxy.lan:8080');
  assert.equal(saveConfig({ updateProxy: '' }).updateProxy, '');
});

test('packaged defaultWorkspace preserves existing WhaleIsle, Whale Isle, and Deepseek-Harness-Desktop folders before creating Wisle', () => {
  const { defaultWorkspace } = require('./config');
  const appMock = require('electron').app;
  const docsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-docs-test-'));
  const origPackaged = appMock.isPackaged;
  const origGetPath = appMock.getPath;
  appMock.isPackaged = true;
  appMock.getPath = (name) => (name === 'documents' ? docsDir : origGetPath(name));
  try {
    assert.equal(defaultWorkspace(), path.join(docsDir, 'Wisle'));
    fs.mkdirSync(path.join(docsDir, 'Deepseek-Harness-Desktop'));
    assert.equal(defaultWorkspace(), path.join(docsDir, 'Deepseek-Harness-Desktop'));
    fs.mkdirSync(path.join(docsDir, 'Whale Isle'));
    assert.equal(defaultWorkspace(), path.join(docsDir, 'Whale Isle'));
    fs.mkdirSync(path.join(docsDir, 'WhaleIsle'));
    assert.equal(defaultWorkspace(), path.join(docsDir, 'WhaleIsle'));
  } finally {
    appMock.isPackaged = origPackaged;
    appMock.getPath = origGetPath;
    fs.rmSync(docsDir, { recursive: true, force: true });
  }
});

test('starPrompt defaults, normalizes, persists to public config, and is not renderer-writable', () => {
  const before = loadConfig();
  try {
    assert.deepEqual(DEFAULTS.starPrompt, {
      starredAt: '',
      dismissedForever: false,
      snoozedUntil: '',
    });
    assert.deepEqual(loadConfig().starPrompt, DEFAULTS.starPrompt);
    assert.deepEqual(publicConfig({ starPrompt: { starredAt: ' 2026-11-27T00:00:00Z ', dismissedForever: 'yes', snoozedUntil: 123 } }).starPrompt, {
      starredAt: '2026-11-27T00:00:00Z',
      dismissedForever: false,
      snoozedUntil: '',
    });
    const saved = saveConfig({
      starPrompt: {
        starredAt: ' 2026-11-27T01:02:03Z ',
        dismissedForever: true,
        snoozedUntil: ' 2026-12-04T01:02:03Z ',
      },
    });
    assert.deepEqual(saved.starPrompt, {
      starredAt: '2026-11-27T01:02:03Z',
      dismissedForever: true,
      snoozedUntil: '2026-12-04T01:02:03Z',
    });
    const loaded = loadConfig();
    assert.deepEqual(loaded.starPrompt, saved.starPrompt);
    const storedPublic = JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8'));
    assert.deepEqual(storedPublic.starPrompt, saved.starPrompt);
    assert.throws(
      () => normalizeRendererConfigPatch({ starPrompt: { dismissedForever: true } }),
      /not renderer-writable: starPrompt/,
    );
  } finally {
    saveConfig({ starPrompt: before.starPrompt });
  }
});
