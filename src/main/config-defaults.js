'use strict';

const { DEFAULT_CLOSE_TO_TRAY } = require('./close-behavior');
const petSettings = require('./pet-settings');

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

module.exports = { DEFAULTS };
