'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');
const path = require('node:path');

test('status resolves plain forensics with one config/start snapshot and observes the next change', async () => {
  const filename = path.join(__dirname, 'launcher-service.js');
  let config = { downloadRoute: 'github', disabledPlugins: ['@sample/disabled'] };
  let lastStart = { ok: false, error: 'first error', logTail: [] };
  let configReads = 0;
  let startReads = 0;
  let releaseTail;
  const tailGate = new Promise((resolve) => { releaseTail = resolve; });
  const configIO = { loadConfig: () => { configReads += 1; return { ...config }; } };
  const scans = [];
  const scanResult = {
    sourceHome: 'C:/isolated-source', destHome: 'C:/isolated-dest', homeDir: 'C:/isolated-home',
    destEmpty: true, sourceHasData: false, sessions: [], plugins: [], skills: [], mcp: [],
    settings: [], presets: [], skillRoots: [], extraSkillDirs: [], hasAttachments: false,
  };
  const mocks = {
    electron: { app: {}, dialog: {} },
    '../main/window': {},
    '../main/update': { currentVersion: () => '1.0.0' },
    '../main/data-import': { scanImportAsync: async (options) => { scans.push(options); return scanResult; } },
    '../main/marketplace-install': {},
    '../main/plugins': { listInstalledPlugins: () => ({ plugins: [], bundles: [] }), OFFICIAL_TEMPLATE_BUNDLES: new Set() },
    '../main/profile-ops': {},
    '../main/task-protection': {},
    '../main/plugin-forensics': { inspectPlugins: async (input) => {
      await tailGate;
      return { ...input, recovery: input.recovery, summary: { error: input.lastStartError } };
    } },
    '../main/plugin-tree-failure': { isPluginTreeFailure: () => false },
    '../main/launcher-gate': {
      readLastDesktopStart: () => { startReads += 1; return { ...lastStart }; },
      peekParkedUpdateCheck: () => null,
    },
    '../main/config': configIO,
    './release-source': { listRoutes: () => [] },
    './runtime-install': {
      installedInfo: () => null,
      configuredRoute: (deps) => (deps.loadConfig || configIO.loadConfig)().downloadRoute,
    },
    './forensics-log': { bootLogPath: () => 'unused', readBootLogTailAsync: async () => assert.fail('full desktop must use current-start evidence') },
    './product': { isLauncherPackage: () => false, desktopStateDir: () => __dirname },
    '../main/import-guard': {},
  };
  const realLoad = Module._load;
  const cached = require.cache[filename];
  let createLauncherService;
  try {
    Module._load = function(id, parent, isMain) {
      if (parent?.filename === filename && Object.hasOwn(mocks, id)) return mocks[id];
      return realLoad.call(this, id, parent, isMain);
    };
    delete require.cache[filename];
    ({ createLauncherService } = require(filename));
  } finally {
    Module._load = realLoad;
    if (cached) require.cache[filename] = cached;
    else delete require.cache[filename];
  }
  const service = createLauncherService({
    dsh: { logs: ['historical crash line'], currentStartLogs: () => ['latest crash line'], snapshot: () => ({ state: 'ready' }) },
    configPayload: (value) => value,
    taskProtection: {},
    statusContributors: [() => ({ components: [{ id: 'sample', state: 'running' }] })],
  });
  const pending = service.status();
  config = { ...config, downloadRoute: 'cnb' };
  lastStart = { ...lastStart, error: 'second error' };
  releaseTail();
  const first = await pending;
  assert.equal(first.config.downloadRoute, 'github');
  assert.equal(first.downloadRoute, 'github');
  assert.equal(first.lastStart.error, 'first error');
  assert.equal(first.forensics.lastStartError, 'first error');
  assert.ok(first.forensics.logs.includes('latest crash line'));
  assert.ok(!first.forensics.logs.includes('historical crash line'));
  assert.equal(first.components[0].state, 'running');
  assert.deepEqual(JSON.parse(JSON.stringify(first)).forensics, first.forensics);
  assert.equal(configReads, 1);
  assert.equal(startReads, 1);
  const second = await service.status();
  assert.equal(second.downloadRoute, 'cnb');
  assert.equal(second.forensics.lastStartError, 'second error');
  assert.equal(configReads, 2);
  assert.equal(startReads, 2);
  assert.equal(await service.scanImport('C:/isolated-source'), scanResult);
  assert.equal(await service.scanImport({ sourceHome: 'C:/other-source', extraSkillDirs: ['C:/skills'] }), scanResult);
  assert.deepEqual(scans, [{ sourceHome: 'C:/isolated-source' }, {
    sourceHome: 'C:/other-source', extraSkillDirs: ['C:/skills'],
  }]);
});

function loadServiceWithMocks(mocks) {
  const filename = path.join(__dirname, 'launcher-service.js');
  const realLoad = Module._load;
  const cached = require.cache[filename];
  try {
    Module._load = function(id, parent, isMain) {
      if (parent?.filename === filename && Object.hasOwn(mocks, id)) return mocks[id];
      return realLoad.call(this, id, parent, isMain);
    };
    delete require.cache[filename];
    return require(filename).createLauncherService;
  } finally {
    Module._load = realLoad;
    if (cached) require.cache[filename] = cached;
    else delete require.cache[filename];
  }
}

test('stopDesktop coordinates importGuard, drains <=3000ms, cleans up, and broadcasts shell:desktop-stopped', async () => {
  const importGuard = require('../main/import-guard');
  const sent = [];
  const cleanupOpts = [];
  const coordOpts = [];
  let dismissed = 0;
  let kernelState = 'ready';
  let slim = false;
  let installed = { version: '0.4.0', registeredInstall: true };

  const createLauncherService = loadServiceWithMocks({
    electron: { app: {}, dialog: {} },
    '../main/window': {
      dismissMainWindow: () => { dismissed += 1; },
      sendToLauncher: (ch, payload) => sent.push({ ch, payload }),
    },
    '../main/update': { currentVersion: () => '0.4.0', listReleases: async () => ({ releases: [] }) },
    '../main/data-import': {},
    '../main/marketplace-install': {},
    '../main/plugins': { listInstalledPlugins: () => ({ plugins: [], bundles: [] }), OFFICIAL_TEMPLATE_BUNDLES: new Set() },
    '../main/profile-ops': { kernelIsRunning: () => kernelState === 'ready' },
    '../main/task-protection': {},
    '../main/plugin-forensics': {},
    '../main/plugin-tree-failure': { isPluginTreeFailure: () => false },
    '../main/launcher-gate': { readLastDesktopStart: () => null, peekParkedUpdateCheck: () => null },
    '../main/config': { loadConfig: () => ({ downloadRoute: 'github' }) },
    './release-source': {
      listFor: async (_route, opts) => ({ releases: [], seenInstalled: opts.installedVersion }),
    },
    './runtime-install': {
      installedInfo: () => installed,
      configuredRoute: () => 'github',
      stopExternalDesktop: async () => ({ ok: true, stopped: true }),
    },
    './forensics-log': {},
    './product': { isLauncherPackage: () => slim, desktopStateDir: () => __dirname },
    '../main/import-guard': importGuard,
  });

  const service = createLauncherService({
    dsh: { logs: [], snapshot: () => ({ state: kernelState }) },
    harness: {
      snapshot: () => ({ state: kernelState }),
      stopDesktop: async () => { kernelState = 'idle'; },
    },
    stopDesktopCleanup: async (opts) => { cleanupOpts.push(opts); },
    configPayload: (v) => v,
    taskProtection: {
      coordinate: async (op, opts) => {
        coordOpts.push({ op, drainTimeoutMs: opts.drainTimeoutMs, preConfirmed: opts.preConfirmed, force: opts.force });
        await opts.commit();
        return { proceeded: true };
      },
    },
  });

  // Refuses cleanly while import owns maintenance slot.
  const importToken = importGuard.acquireMaintenance('import');
  try {
    const refused = await service.stopDesktop();
    assert.deepEqual(refused, { ok: false, error: 'operation-in-progress', owner: 'import' });
  } finally {
    importGuard.releaseMaintenance(importToken);
  }

  // Allows interrupting an active start owner.
  const startToken = importGuard.acquireMaintenance('start');
  try {
    const res = await service.stopDesktop();
    assert.deepEqual(res, { ok: true, stopped: true });
    assert.deepEqual(coordOpts, [{ op: 'stop', drainTimeoutMs: 3000, preConfirmed: true, force: true }]);
    assert.deepEqual(cleanupOpts, [{ desktopStop: true }]);
    assert.equal(dismissed, 1);
    assert.deepEqual(sent, [{ ch: 'shell:desktop-stopped', payload: { state: 'idle' } }]);
  } finally {
    importGuard.releaseMaintenance(startToken);
  }

  // Slim listReleases includes current and Slim stopDesktop broadcasts shell:desktop-stopped.
  slim = true;
  sent.length = 0;
  const rel = await service.listReleases();
  assert.equal(rel.current, '0.4.0');
  const slimStop = await service.stopDesktop();
  assert.deepEqual(slimStop, { ok: true, stopped: true });
  assert.deepEqual(sent, [{ ch: 'shell:desktop-stopped', payload: { state: 'idle' } }]);
});

test('createPluginConfigIO tolerates transient Windows rename locks via shared renameWithRetrySync', () => {
  const { createPluginConfigIO } = require('./launcher-plugin-service');
  let tries = 0;
  let writtenTmp = '';
  const fakeFs = {
    readFileSync: () => JSON.stringify({ theme: 'midnight' }),
    mkdirSync: () => {},
    writeFileSync: (_p, content) => { writtenTmp = content; },
    renameSync: () => {
      tries += 1;
      if (tries < 3) {
        const err = new Error('locked');
        err.code = tries === 1 ? 'EPERM' : 'EBUSY';
        throw err;
      }
    },
  };
  const io = createPluginConfigIO({
    app: {},
    loadConfig: () => ({}),
    saveConfig: () => ({}),
    isLauncherPackage: () => true,
    desktopUserDataDir: () => 'C:/cfg',
    fs: fakeFs,
    path,
  });
  if (process.platform === 'win32') {
    const saved = io.save({ disabledPlugins: ['@sample/a'] });
    assert.deepEqual(saved.disabledPlugins, ['@sample/a']);
    assert.equal(tries, 3);
    assert.match(writtenTmp, /"disabledPlugins"/);
  }
});
