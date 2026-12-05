const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

function fakeRenderer() {
  return {
    invoke: () => Promise.resolve(),
    send: () => {},
    on: () => {},
    removeListener: () => {},
  };
}

function loadPreload(argv = ['electron'], electronExtras = {}) {
  const electronPath = require.resolve('electron');
  const preloadPath = require.resolve('./index');
  const cachedElectron = require.cache[electronPath];
  const cachedPreload = require.cache[preloadPath];
  const previousArgv = process.argv.slice();
  const previousMainFrame = Object.getOwnPropertyDescriptor(process, 'isMainFrame');
  if (!previousMainFrame) Object.defineProperty(process, 'isMainFrame', { configurable: true, value: true });
  let exposed = null;
  const exposures = {};

  require.cache[electronPath] = {
    id: electronPath,
    filename: electronPath,
    loaded: true,
    exports: {
      contextBridge: {
        exposeInMainWorld(name, api) {
          exposed = { name, api };
          exposures[name] = api;
        },
      },
      ipcRenderer: fakeRenderer(),
      ...electronExtras,
    },
  };
  process.argv.splice(0, process.argv.length, ...argv);
  delete require.cache[preloadPath];

  try {
    return { exports: require('./index'), exposed, exposures };
  } finally {
    process.argv.splice(0, process.argv.length, ...previousArgv);
    if (!previousMainFrame) delete process.isMainFrame;
    if (cachedElectron) require.cache[electronPath] = cachedElectron;
    else delete require.cache[electronPath];
    if (cachedPreload) require.cache[preloadPath] = cachedPreload;
    else delete require.cache[preloadPath];
  }
}

const mainFrameRestorers = new WeakMap();

function withMainFrame(t, value) {
  if (!mainFrameRestorers.has(t)) {
    const previous = Object.getOwnPropertyDescriptor(process, 'isMainFrame');
    mainFrameRestorers.set(t, previous || null);
    t.after(() => {
      const saved = mainFrameRestorers.get(t);
      if (saved) Object.defineProperty(process, 'isMainFrame', saved);
      else delete process.isMainFrame;
    });
  }
  Object.defineProperty(process, 'isMainFrame', { configurable: true, value });
}

const { buildShellApi, shellRole, remoteFeatureEnabled } = loadPreload().exports;

test('targeted plugin recovery forwards names only from the launcher surface', async () => {
  const calls = [];
  const renderer = { ...fakeRenderer(), invoke: async (...args) => { calls.push(args); return { ok: true }; } };
  const launcher = buildShellApi('launcher', renderer);
  assert.equal(typeof launcher.disableSuspectsAndStart, 'function');
  await launcher.disableSuspectsAndStart(['dsh-tavern']);
  assert.deepEqual(calls, [['shell:disable-suspects-and-start', ['dsh-tavern']]]);
  for (const role of ['boot', 'harness', 'pet', 'pet-live2d']) {
    assert.equal(buildShellApi(role, renderer)?.disableSuspectsAndStart, undefined);
  }
});

test('page reload forwards through the protected Harness-only channel', async () => {
  const calls = [];
  const cancelled = { proceeded: false, code: 'cancelled' };
  const renderer = { ...fakeRenderer(), invoke: async (...args) => { calls.push(args); return cancelled; } };
  assert.deepEqual(await buildShellApi('harness', renderer).reloadPage(), cancelled);
  assert.deepEqual(calls, [['shell:reload-page']]);
  for (const role of ['boot', 'launcher', 'pet', 'pet-live2d']) {
    assert.equal(buildShellApi(role, renderer).reloadPage, undefined);
  }
});

test('workspace directory picker forwards options and path/null results only from the Harness role', async (t) => {
  withMainFrame(t, true);
  const calls = [];
  const selected = path.join(__dirname, 'workspace');
  const options = { defaultPath: path.dirname(selected), title: 'Choose a workspace' };
  const failure = new Error('Native picker failed');
  const renderer = { ...fakeRenderer(), invoke: async (...args) => {
    calls.push(args);
    if (calls.length === 3) throw failure;
    return calls.length === 1 ? selected : null;
  } };
  const { exposures } = loadPreload(['electron', '--dshd-shell-role=harness'], { ipcRenderer: renderer });
  assert.equal(await exposures.shell.pickWorkspaceDirectory(options), selected);
  assert.equal(await exposures.shell.pickWorkspaceDirectory(), null);
  await assert.rejects(() => exposures.shell.pickWorkspaceDirectory({}), error => error === failure);
  assert.deepEqual(calls, [
    ['shell:pick-workspace-directory', options],
    ['shell:pick-workspace-directory'],
    ['shell:pick-workspace-directory', {}],
  ]);
  for (const role of ['boot', 'launcher', 'pet', 'pet-live2d']) {
    assert.equal(buildShellApi(role, renderer).pickWorkspaceDirectory, undefined);
  }
});

test('OpenUI shell calls forward unchanged only from the harness role', async () => {
  const calls = [];
  const viewer = '<!doctype html><title>trusted viewer</title>';
  const result = { status: 400, body: { error: { message: 'title is required' } } };
  const renderer = { ...fakeRenderer(), invoke: async (channel, ...args) => {
    calls.push([channel, ...args]);
    return channel === 'shell:openui-viewer' ? viewer : channel === 'shell:openui-bundle' ? 'd2hhbGU=' : result;
  } };
  const api = buildShellApi('harness', renderer);
  const request = { path: '/api/wiki', query: { title: '' } };
  assert.equal(await api.openuiViewer(), viewer);
  assert.deepEqual(await api.openuiApi(request), result);
  assert.equal(await api.openuiBundle({ name: 'mermaid.js' }), 'd2hhbGU=');
  assert.deepEqual(calls, [['shell:openui-viewer'], ['shell:openui-api', request], ['shell:openui-bundle', { name: 'mermaid.js' }]]);
  for (const role of ['boot', 'launcher', 'pet', 'pet-live2d']) {
    const other = buildShellApi(role, renderer);
    assert.equal(other.openuiViewer, undefined);
    assert.equal(other.openuiApi, undefined);
    assert.equal(other.openuiBundle, undefined);
  }
});

test('shellRole accepts only explicit desktop roles', () => {
  assert.equal(shellRole(['electron', '--dshd-shell-role=boot']), 'boot');
  assert.equal(shellRole(['electron', '--dshd-shell-role=harness']), 'harness');
  assert.equal(shellRole(['electron', '--dshd-shell-role=launcher']), 'launcher');
  assert.equal(shellRole(['electron', '--dshd-shell-role=pet']), 'pet');
  assert.equal(shellRole(['electron', '--dshd-shell-role=marketplace']), null);
  assert.equal(shellRole(['electron', '--dshd-shell-role=admin']), null);
  assert.equal(shellRole(['electron']), null);
});

test('sandbox preload entry is self-contained and exposes the selected role', () => {
  const source = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  assert.doesNotMatch(source, /require\(\s*['"]\.{1,2}[\\/]/);

  const { exposed } = loadPreload(['electron', '--dshd-shell-role=boot']);
  assert.equal(exposed?.name, 'shell');
  assert.equal(typeof exposed?.api.getState, 'function');
  assert.equal(exposed?.api.writeFile, undefined);
});

test('desktop roles expose their native platform, arch, and hostname before the document exists', (t) => {
  const os = require('node:os');
  withMainFrame(t, true);
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  delete globalThis.document;
  try {
    for (const role of ['boot', 'harness', 'launcher']) {
      const { exposures } = loadPreload(['electron', `--dshd-shell-role=${role}`]);
      assert.equal(exposures.shell.platform, process.platform);
      assert.equal(exposures.shell.arch, process.arch);
      assert.equal(exposures.shell.hostname, os.hostname());
    }
    const { exposures: petExposures } = loadPreload(['electron', '--dshd-shell-role=pet']);
    assert.equal(petExposures.shell.platform, undefined);
    assert.equal(petExposures.shell.arch, undefined);
    assert.equal(petExposures.shell.hostname, undefined);
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
  }
});

test('sandboxed preload falls back to process.arch and host env when os module is unavailable', (t) => {
  const Module = require('node:module');
  withMainFrame(t, true);
  const originalLoad = Module._load;
  const previousEnv = {
    COMPUTERNAME: process.env.COMPUTERNAME,
    HOSTNAME: process.env.HOSTNAME,
    HOST: process.env.HOST,
  };
  process.env.COMPUTERNAME = 'SANDBOX-HOST';
  delete process.env.HOSTNAME;
  delete process.env.HOST;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'os') {
      throw new Error('module not found: os');
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const { exposures } = loadPreload(['electron', '--dshd-shell-role=harness']);
    assert.equal(exposures.shell.platform, process.platform);
    assert.equal(exposures.shell.arch, process.arch);
    assert.equal(exposures.shell.hostname, 'SANDBOX-HOST');
  } finally {
    Module._load = originalLoad;
    for (const [key, val] of Object.entries(previousEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
});

test('boot preload exposes recovery but no workspace mutation', () => {
  const api = buildShellApi('boot', fakeRenderer());
  assert.equal(typeof api.restart, 'function');
  assert.equal(typeof api.getState, 'function');
  assert.equal(typeof api.saveBootLog, 'function');
  // The launcher bridge: boot failures jump to the Recovery Board.
  assert.equal(typeof api.openLauncher, 'function');
  assert.equal(api.writeFile, undefined);
  assert.equal(api.installPlugin, undefined);
  assert.equal(api.saveConfig, undefined);
  assert.equal(api.openDshHome, undefined);
});

test('marketplace preload role is not exposed', () => {
  assert.equal(buildShellApi('marketplace', fakeRenderer()), null);

  const { exposed } = loadPreload(['electron', '--dshd-shell-role=marketplace']);
  assert.equal(exposed, null);
});

test('pet preload exposes only state, drag, menu, and theme controls', () => {
  const api = buildShellApi('pet', fakeRenderer());
  assert.equal(typeof api.getState, 'function');
  assert.equal(typeof api.commitDrag, 'function');
  assert.equal(typeof api.openMenu, 'function');
  assert.equal(typeof api.onState, 'function');
  assert.equal(typeof api.onTheme, 'function');
  assert.equal(api.writeFile, undefined);
  assert.equal(api.saveConfig, undefined);
  assert.equal(api.openLauncher, undefined);
  assert.equal(Object.keys(api).sort().join(','), 'commitDrag,getState,onState,onTheme,openMenu');
});

test('preload no longer exposes the removed proactive dispatch bridge on any role', () => {
  const renderer = fakeRenderer();
  for (const role of ['harness', 'boot', 'launcher', 'pet', 'pet-live2d']) {
    assert.equal(buildShellApi(role, renderer).proactive, undefined);
  }
});

test('harness preload keeps work loops and remote controls', () => {
  const api = buildShellApi('harness', fakeRenderer(), true);
  assert.equal(api.visualReplyIsolation, true);
  assert.equal(buildShellApi('boot', fakeRenderer()).visualReplyIsolation, undefined);
  assert.equal(typeof api.writeFile, 'function');
  assert.equal(typeof api.listEditors, 'function');
  assert.equal(typeof api.openInEditor, 'function');
  assert.equal(typeof api.showItemInFolder, 'function');
  assert.equal(typeof api.openDshHome, 'function');
  assert.equal(typeof api.openLauncher, 'function');
  assert.equal(typeof api.openWithSystemDefault, 'function');
  assert.equal(typeof api.ptyCreate, 'function');
  assert.equal(typeof api.previewOpen, 'function');
  assert.equal(typeof api.previewWorkspaceFile, 'function');
  assert.equal(typeof api.previewOpenFileWindow, 'function');
  assert.equal(typeof api.onOpenPreviewUrl, 'function');
  assert.equal(typeof api.gitCommit, 'function');
  assert.equal(typeof api.listWallpaperCatalog, 'function');
  assert.equal(typeof api.downloadWallpaper, 'function');
  assert.equal(typeof api.previewHardReload, 'function');
  assert.equal(typeof api.previewStop, 'function');
  assert.equal(typeof api.previewZoomIn, 'function');
  assert.equal(typeof api.previewZoomOut, 'function');
  assert.equal(typeof api.previewResetZoom, 'function');
  assert.equal(typeof api.previewSetColorScheme, 'function');
  assert.equal(typeof api.previewClearCookies, 'function');
  assert.equal(typeof api.previewClearCache, 'function');
  assert.equal(typeof api.previewCaptureScreenshot, 'function');
  assert.equal(typeof api.previewPickElement, 'function');
  assert.equal(typeof api.previewCancelPick, 'function');
  assert.equal(typeof api.previewSetAnnotationTheme, 'function');
  assert.equal(typeof api.previewOpenPictureInPicture, 'function');
  assert.equal(typeof api.previewClosePictureInPicture, 'function');
  assert.equal(typeof api.previewStartRecording, 'function');
  assert.equal(typeof api.previewStopRecording, 'function');
  assert.equal(typeof api.onPreviewRecordingFrame, 'function');
  assert.equal(typeof api.previewSaveRecording, 'function');
  assert.equal(typeof api.previewRevealArtifact, 'function');
  assert.equal(typeof api.previewCopyArtifactToClipboard, 'function');
  // The preview-automation chain was deleted; no role may expose it.
  for (const key of Object.keys(api)) {
    assert.ok(!key.startsWith('previewAutomation'), `${key} must not be exposed`);
  }
  assert.equal(typeof api.getRemote, 'function');
  assert.equal(typeof api.saveRemote, 'function');
  assert.equal(typeof api.rotateRemoteToken, 'function');
  assert.equal(typeof api.revokeRemotePairingLink, 'function');
  assert.equal(typeof api.unbindRemoteDevice, 'function');
  assert.equal(typeof api.renameRemoteDevice, 'function');
  assert.equal(api.saveBootLog, undefined);
});

test('boot preload omits guest preview IPC', () => {
  const api = buildShellApi('boot', fakeRenderer());
  assert.equal(api.listEditors, undefined);
  assert.equal(api.openInEditor, undefined);
  assert.equal(api.showItemInFolder, undefined);
  assert.equal(api.openWithSystemDefault, undefined);
  assert.equal(api.previewOpen, undefined);
  assert.equal(api.previewHardReload, undefined);
  assert.equal(api.previewStop, undefined);
  assert.equal(api.previewZoomIn, undefined);
  assert.equal(api.previewZoomOut, undefined);
  assert.equal(api.previewResetZoom, undefined);
  assert.equal(api.previewSetColorScheme, undefined);
  assert.equal(api.previewClearCookies, undefined);
  assert.equal(api.previewClearCache, undefined);
  assert.equal(api.previewCaptureScreenshot, undefined);
  assert.equal(api.previewPickElement, undefined);
  assert.equal(api.previewCancelPick, undefined);
  assert.equal(api.previewSetAnnotationTheme, undefined);
  assert.equal(api.previewOpenPictureInPicture, undefined);
  assert.equal(api.previewClosePictureInPicture, undefined);
  assert.equal(api.previewStartRecording, undefined);
  assert.equal(api.previewStopRecording, undefined);
  assert.equal(api.onPreviewRecordingFrame, undefined);
  assert.equal(api.previewSaveRecording, undefined);
  assert.equal(api.previewRevealArtifact, undefined);
  assert.equal(api.previewCopyArtifactToClipboard, undefined);
  assert.equal(api.previewAutomationStatus, undefined);
});

test('remote flag reaches the preload via additionalArguments, not a copy', () => {
  // No hardcoded copy of REMOTE_FEATURE_ENABLED in the preload anymore.
  const preloadSrc = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  assert.doesNotMatch(preloadSrc, /const REMOTE_FEATURE_ENABLED = (true|false);/);

  // Main passes the config.js flag into the harness view argv.
  const windowSrc = fs.readFileSync(path.join(__dirname, '../main/window.js'), 'utf8');
  assert.match(windowSrc, /--dshd-remote-feature=\$\{REMOTE_FEATURE_ENABLED \? '1' : '0'\}/);

  assert.equal(remoteFeatureEnabled(['electron', '--dshd-remote-feature=1']), true);
  assert.equal(remoteFeatureEnabled(['electron', '--dshd-remote-feature=0']), false);
  // Missing argument fails closed: remote methods stay hidden.
  assert.equal(remoteFeatureEnabled(['electron']), false);
});

test('long-lived pairing link revocation forwards only from the Harness bridge', async () => {
  const calls = [];
  const renderer = { ...fakeRenderer(), invoke: async (...args) => { calls.push(args); return { enabled: true }; } };
  const api = buildShellApi('harness', renderer, true);
  assert.deepEqual(await api.revokeRemotePairingLink(), { enabled: true });
  assert.deepEqual(calls, [['shell:revoke-remote-pairing-link']]);
  for (const role of ['boot', 'launcher', 'pet', 'pet-live2d']) {
    assert.equal(buildShellApi(role, renderer, true)?.revokeRemotePairingLink, undefined);
  }
});

test('harness preload omits remote controls when the feature flag is off', () => {
  for (const api of [
    buildShellApi('harness', fakeRenderer(), false),
    loadPreload(['electron', '--dshd-shell-role=harness']).exposed?.api,
  ]) {
    assert.ok(api);
    assert.equal(api.getRemote, undefined);
    assert.equal(api.saveRemote, undefined);
    assert.equal(api.rotateRemoteToken, undefined);
    assert.equal(api.revokeRemotePairingLink, undefined);
    assert.equal(api.unbindRemoteDevice, undefined);
    assert.equal(api.renameRemoteDevice, undefined);
    assert.equal(typeof api.writeFile, 'function');
  }
  const enabled = loadPreload(['electron', '--dshd-shell-role=harness', '--dshd-remote-feature=1']).exposed?.api;
  assert.equal(typeof enabled?.getRemote, 'function');
});

test('harness preload exposes installMarketplacePlugin and omits seed install draft', () => {
  const api = buildShellApi('harness', fakeRenderer());
  assert.equal(typeof api.installMarketplacePlugin, 'function');
  assert.equal(typeof api.checkMarketplaceUpdates, 'function');
  assert.equal(typeof api.updateMarketplacePlugin, 'function');
  assert.equal(typeof api.updateMarketplacePlugins, 'function');
  assert.equal(typeof api.getMarketplaceState, 'function');
  assert.equal(typeof api.getMarketplaceDetails, 'function');
  assert.equal(typeof api.setMarketplaceFavorite, 'function');
  assert.equal(typeof api.installPlugin, 'function');
  assert.equal(api.seedInstallDraft, undefined);
  assert.equal(api.onSeedInstallDraft, undefined);
});

test('launcher preload exposes import, releases, and forensics', () => {
  const api = buildShellApi('launcher', fakeRenderer());
  assert.equal(typeof api.scanImport, 'function');
  assert.equal(typeof api.runImport, 'function');
  assert.equal(typeof api.cancelImport, 'function');
  assert.equal(typeof api.onImportProgress, 'function');
  assert.equal(typeof api.pickImportSource, 'function');
  assert.equal(typeof api.pickSkillDir, 'function');
  assert.equal(typeof api.listReleases, 'function');
  assert.equal(typeof api.installRelease, 'function');
  assert.equal(typeof api.pluginForensics, 'function');
  assert.equal(typeof api.startDesktop, 'function');
  assert.equal(typeof api.skipUserPlugins, 'function');
  assert.equal(typeof api.retryFullPlugins, 'function');
  assert.equal(api.writeFile, undefined);
  assert.equal(api.installPlugin, undefined);
});

test('boot preload cannot import data or install a release', () => {
  const api = buildShellApi('boot', fakeRenderer());
  assert.equal(api.scanImport, undefined);
  assert.equal(api.runImport, undefined);
  assert.equal(api.cancelImport, undefined);
  assert.equal(api.onImportProgress, undefined);
  assert.equal(api.installRelease, undefined);
  assert.equal(api.pluginForensics, undefined);
});

test('harness preload exposes __DSH_HOST_PATHS__ pathFor with safe fallback', () => {
  const { exposures } = loadPreload(
    ['electron', '--dshd-shell-role=harness'],
    { webUtils: { getPathForFile: (f) => (f && f._ok ? '/abs/' + f.name : '') } },
  );
  const bridge = exposures.__DSH_HOST_PATHS__;
  assert.equal(typeof bridge?.pathFor, 'function');
  assert.equal(bridge.pathFor({ name: 'a.ts', _ok: true }), '/abs/a.ts');
  assert.equal(bridge.pathFor(null), '');
});

test('non-harness roles do not expose __DSH_HOST_PATHS__', () => {
  const { exposures } = loadPreload(
    ['electron', '--dshd-shell-role=boot'],
    { webUtils: { getPathForFile: () => '/x' } },
  );
  assert.equal(exposures.__DSH_HOST_PATHS__, undefined);
});

test('harness preload exposes upstream dshDesktop.updates/browser and dshPlatform bridges', () => {
  const { exposures } = loadPreload(
    ['electron', '--dshd-shell-role=harness'],
    { webUtils: { getPathForFile: () => '' } },
  );
  const updates = exposures.dshDesktop?.updates;
  assert.equal(exposures.dshDesktop?.onboarding, false);
  assert.equal(typeof updates?.status, 'function');
  assert.equal(typeof updates?.open, 'function');
  assert.equal(typeof updates?.subscribe, 'function');
  const browser = exposures.dshDesktop?.browser;
  assert.equal(typeof browser?.acquire, 'function');
  assert.equal(typeof browser?.release, 'function');
  assert.equal(typeof browser?.onOpenRequested, 'function');
  const platform = exposures.dshPlatform;
  assert.equal(typeof platform?.open, 'function');
  assert.equal(typeof platform?.setBounds, 'function');
  assert.equal(typeof platform?.close, 'function');
});

test('harness main-frame keeps component management launcher-only after the account entry is retired', (t) => {
  withMainFrame(t, true);
  const { exposures } = loadPreload(['electron', '--dshd-shell-role=harness']);
  assert.equal(exposures.dshDesktop?.whaleBridge, undefined);
  for (const action of ['componentsList', 'componentsInstall', 'componentsStart', 'componentsStop',
    'componentsUpdate', 'componentsRollback', 'componentsUninstall', 'componentsOpen']) {
    assert.equal(exposures.shell[action], undefined, `${action} must remain launcher-only`);
  }
});

test('harness render hints carry the low-power GPU flag from the view arguments', (t) => {
  withMainFrame(t, true);
  assert.deepEqual(loadPreload(['electron', '--dshd-shell-role=harness']).exposures.dshDesktop.renderHints, { lowPowerGpu: false });
  assert.deepEqual(loadPreload(['electron', '--dshd-shell-role=harness', '--dshd-low-power-gpu=1']).exposures.dshDesktop.renderHints,
    { lowPowerGpu: true });
});

test('harness subframes do not expose shell privileges', (t) => {
  withMainFrame(t, false);
  const { exposures } = loadPreload(['electron', '--dshd-shell-role=harness']);
  assert.equal(exposures.dshDesktop, undefined);
  assert.equal(exposures.shell, undefined);
});

test('desktop shell main frames track initial and native fullscreen state in their document', async (t) => {
  withMainFrame(t, true);
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else delete globalThis.window;
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else delete globalThis.document;
  });
  for (const role of ['boot', 'harness', 'launcher']) {
    const attributes = new Set();
    const root = {
      dataset: {},
      hasAttribute: (name) => attributes.has(name),
      toggleAttribute(name, value) { if (value) attributes.add(name); else attributes.delete(name); },
    };
    globalThis.window = { addEventListener() {} };
    globalThis.document = { documentElement: root, readyState: 'complete',
      createElement: () => ({ dataset: {} }), head: { appendChild() {} }, dispatchEvent() {} };
    const listeners = new Map();
    const calls = [];
    loadPreload(['electron', `--dshd-shell-role=${role}`], {
      ipcRenderer: {
        ...fakeRenderer(),
        invoke: async (channel) => { calls.push(channel); return { fullscreen: true }; },
        on: (channel, listener) => { listeners.set(channel, listener); },
      },
    });
    await Promise.resolve();
    assert.equal(root.dataset.platform, process.platform);
    assert.deepEqual(calls, role === 'harness' ? ['shell:window-state'] : ['shell:window-state', 'shell:get-render-mode']);
    assert.equal(attributes.has('data-fullscreen'), true, `${role} must seed the native fullscreen state`);
    listeners.get('shell:window-state')({}, { fullscreen: false });
    assert.equal(attributes.has('data-fullscreen'), false);
    listeners.get('shell:window-state')({}, { fullscreen: true });
    assert.equal(attributes.has('data-fullscreen'), true);
    assert.equal(attributes.has('data-dshd-window-hidden'), false);
    listeners.get('shell:window-state')({}, { fullscreen: true, visible: false });
    assert.equal(attributes.has('data-dshd-window-hidden'), true, `${role} must mark a minimized or hidden window`);
    listeners.get('shell:window-state')({}, { fullscreen: true, visible: true });
    assert.equal(attributes.has('data-dshd-window-hidden'), false);
  }
});

test('desktop window state arriving before DOMContentLoaded is retained for the document root', async (t) => {
  withMainFrame(t, true);
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else delete globalThis.window;
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else delete globalThis.document;
  });
  const events = new Map();
  globalThis.window = { addEventListener: (name, listener) => {
    const previous = events.get(name); events.set(name, (...args) => { previous?.(...args); listener(...args); });
  } };
  globalThis.document = { documentElement: null, readyState: 'loading',
    createElement: () => ({ dataset: {} }), head: { appendChild() {} }, dispatchEvent() {} };
  loadPreload(['electron', '--dshd-shell-role=launcher'], {
    ipcRenderer: { ...fakeRenderer(), invoke: async () => ({ fullscreen: true }) },
  });
  await Promise.resolve();
  const attributes = new Set();
  globalThis.document.documentElement = {
    dataset: {}, hasAttribute: name => attributes.has(name),
    toggleAttribute(name, value) { if (value) attributes.add(name); else attributes.delete(name); },
  };
  events.get('DOMContentLoaded')();
  assert.equal(globalThis.document.documentElement.dataset.platform, process.platform);
  assert.equal(attributes.has('data-fullscreen'), true);
});

test('non-harness roles do not expose updates/browser/platform bridges', () => {
  const { exposures } = loadPreload(
    ['electron', '--dshd-shell-role=boot'],
    { webUtils: { getPathForFile: () => '' } },
  );
  assert.equal(exposures.dshDesktop?.updates, undefined);
  assert.equal(exposures.dshDesktop?.browser, undefined);
  assert.equal(exposures.dshPlatform, undefined);
});

test('harness main frame marks data-window-material-supported and mirrors attribute changes when enabled', (t) => {
  withMainFrame(t, true);
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedObserver = Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver');
  t.after(() => {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else delete globalThis.window;
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else delete globalThis.document;
    if (savedObserver) Object.defineProperty(globalThis, 'MutationObserver', savedObserver);
    else delete globalThis.MutationObserver;
  });

  const attrs = new Map();
  const root = {
    dataset: {},
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    hasAttribute(name) { return attrs.has(name); },
    toggleAttribute(name, value) { if (value) attrs.set(name, ''); else attrs.delete(name); },
  };
  const observers = [];
  globalThis.MutationObserver = class FakeMutationObserver {
    constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this); }
    observe(target, opts) { this.target = target; this.opts = opts; }
    disconnect() { this.disconnected = true; }
  };
  globalThis.window = { addEventListener() {} };
  globalThis.document = { documentElement: root, readyState: 'loading', createElement: () => ({ dataset: {} }), head: { appendChild() {} }, dispatchEvent() {} };

  const sent = [];
  loadPreload(
    ['electron', '--dshd-shell-role=harness', '--dshd-window-material=acrylic'],
    { ipcRenderer: { ...fakeRenderer(), send: (ch, ...args) => sent.push([ch, ...args]) } },
  );

  assert.equal(attrs.has('data-window-material-supported'), true);
  assert.deepEqual(sent.filter(([ch]) => ch === 'shell:window-material'), [['shell:window-material', 'none']]);

  const materialObserver = observers.find((o) => o.target === root && o.opts?.attributeFilter?.includes('data-dsh-window-material'));
  assert.ok(materialObserver);
  attrs.set('data-dsh-window-material', 'acrylic');
  materialObserver.cb();
  materialObserver.cb();
  attrs.delete('data-dsh-window-material');
  materialObserver.cb();
  assert.deepEqual(sent.filter(([ch]) => ch === 'shell:window-material'), [
    ['shell:window-material', 'none'],
    ['shell:window-material', 'acrylic'],
    ['shell:window-material', 'none'],
  ]);
});

test('window material preload watcher waits for documentElement when preload executes early', (t) => {
  withMainFrame(t, true);
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedObserver = Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver');
  t.after(() => {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else delete globalThis.window;
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else delete globalThis.document;
    if (savedObserver) Object.defineProperty(globalThis, 'MutationObserver', savedObserver);
    else delete globalThis.MutationObserver;
  });

  const attrs = new Map([['data-dsh-window-material', 'acrylic']]);
  const root = {
    dataset: {},
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    hasAttribute(name) { return attrs.has(name); },
    toggleAttribute(name, value) { if (value) attrs.set(name, ''); else attrs.delete(name); },
  };
  const observers = [];
  globalThis.MutationObserver = class FakeMutationObserver {
    constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this); }
    observe(target, opts) { this.target = target; this.opts = opts; }
    disconnect() { this.disconnected = true; }
  };
  const events = new Map();
  globalThis.window = { addEventListener: (name, cb) => { events.set(name, cb); } };
  globalThis.document = { documentElement: null, readyState: 'loading', createElement: () => ({ dataset: {} }), head: { appendChild() {} }, dispatchEvent() {} };

  const sent = [];
  loadPreload(
    ['electron', '--dshd-shell-role=harness', '--dshd-window-material=acrylic'],
    { ipcRenderer: { ...fakeRenderer(), send: (ch, ...args) => sent.push([ch, ...args]) } },
  );

  const docWatcher = observers.find((o) => o.target === globalThis.document && o.opts?.childList);
  assert.ok(docWatcher);
  assert.equal(attrs.has('data-window-material-supported'), false);

  globalThis.document.documentElement = root;
  docWatcher.cb();
  assert.equal(docWatcher.disconnected, true);
  assert.equal(attrs.has('data-window-material-supported'), true);
  assert.deepEqual(sent.filter(([ch]) => ch === 'shell:window-material'), [['shell:window-material', 'acrylic']]);
});

test('window material mark and IPC stay inert without the flag, in subframes, or non-harness roles', (t) => {
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else delete globalThis.window;
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else delete globalThis.document;
  });

  for (const [role, isMainFrame, args] of [
    ['harness', true, ['--dshd-shell-role=harness']],
    ['harness', false, ['--dshd-shell-role=harness', '--dshd-window-material=acrylic']],
    ['boot', true, ['--dshd-shell-role=boot', '--dshd-window-material=acrylic']],
  ]) {
    withMainFrame(t, isMainFrame);
    const attrs = new Map();
    const root = {
      dataset: {},
      setAttribute(name, value) { attrs.set(name, String(value)); },
      getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
      hasAttribute(name) { return attrs.has(name); },
      toggleAttribute(name, value) { if (value) attrs.set(name, ''); else attrs.delete(name); },
    };
    globalThis.window = { addEventListener() {} };
    globalThis.document = { documentElement: root, readyState: 'complete', createElement: () => ({ dataset: {} }), head: { appendChild() {} }, dispatchEvent() {} };
    const sent = [];
    loadPreload(['electron', ...args], {
      ipcRenderer: { ...fakeRenderer(), send: (ch, ...rest) => sent.push([ch, ...rest]) },
    });
    assert.equal(attrs.has('data-window-material-supported'), false, `${role}/${isMainFrame}`);
    assert.deepEqual(sent.filter(([ch]) => ch === 'shell:window-material'), []);
  }
});

test('boot and launcher preload apply data-dsh-minimal without injecting inline style elements', async (t) => {
  withMainFrame(t, true);
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else delete globalThis.window;
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else delete globalThis.document;
  });

  for (const role of ['boot', 'launcher']) {
    const attrs = new Map();
    const appended = [];
    const created = [];
    const root = {
      dataset: {},
      hasAttribute: (name) => attrs.has(name),
      toggleAttribute: (name, value) => {
        if (value) attrs.set(name, '');
        else attrs.delete(name);
      },
    };
    globalThis.window = { addEventListener() {} };
    globalThis.document = {
      documentElement: root,
      readyState: 'complete',
      createElement: (tag) => {
        created.push(tag);
        return { dataset: {} };
      },
      head: { appendChild: (el) => appended.push(el) },
      dispatchEvent() {},
    };
    loadPreload(['electron', `--dshd-shell-role=${role}`, '--dshd-minimal=1'], {
      ipcRenderer: { ...fakeRenderer(), invoke: async (ch) => (ch === 'shell:get-render-mode' ? true : undefined) },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(attrs.has('data-dsh-minimal'), true);
    assert.equal(created.includes('style'), false);
    assert.equal(appended.length, 0);
  }

  for (const page of ['boot.html', 'launcher.html', 'magpie-shell.html', 'update-center.html', 'update-dialog.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', page), 'utf8');
    assert.match(html, /base-uri 'none'/);
    assert.match(html, /form-action 'none'/);
    assert.match(html, /object-src 'none'/);
    if (page === 'boot.html' || page === 'launcher.html') {
      assert.match(html, /href="render-policy\.css"/);
    }
  }
});

test('starPrompt API is exposed only on the harness surface and routes to expected channels', async () => {
  const invokes = [];
  const sends = [];
  const subscriptions = [];
  const view = {
    visible: true,
    phase: 'visible',
    mode: 'direct',
    locale: 'zh',
    errorCode: '',
  };
  const renderer = {
    invoke: async (channel, ...args) => {
      invokes.push([channel, ...args]);
      return view;
    },
    send: (channel, ...args) => {
      sends.push([channel, ...args]);
    },
    on: (channel, listener) => {
      subscriptions.push([channel, listener]);
    },
    removeListener: () => {},
  };

  const harness = buildShellApi('harness', renderer);
  assert.equal(typeof harness.reportStarPromptActivity, 'function');
  assert.equal(typeof harness.getStarPromptState, 'function');
  assert.equal(typeof harness.starPromptAction, 'function');
  assert.equal(typeof harness.onStarPromptChanged, 'function');

  harness.reportStarPromptActivity();
  assert.deepEqual(sends, [['shell:star-prompt-activity']]);
  assert.deepEqual(await harness.getStarPromptState(), view);
  assert.deepEqual(await harness.starPromptAction({ type: 'snooze' }), view);
  assert.deepEqual(invokes, [
    ['shell:star-prompt-state'],
    ['shell:star-prompt-action', { type: 'snooze' }],
  ]);

  const unsub = harness.onStarPromptChanged(() => {});
  assert.equal(typeof unsub, 'function');
  assert.equal(subscriptions.length, 1);
  assert.equal(subscriptions[0][0], 'shell:star-prompt-changed');
  unsub();

  for (const role of ['boot', 'launcher', 'pet', 'pet-live2d']) {
    const other = buildShellApi(role, renderer);
    assert.equal(other.reportStarPromptActivity, undefined);
    assert.equal(other.getStarPromptState, undefined);
    assert.equal(other.starPromptAction, undefined);
    assert.equal(other.onStarPromptChanged, undefined);
  }
});

test('window.shell.cloud exposes all frozen cloud API methods only on the harness surface', async () => {
  const invokes = [];
  const subscriptions = [];
  const renderer = {
    invoke: async (channel, ...args) => {
      invokes.push([channel, ...args]);
      return { channel };
    },
    send: () => {},
    on: (channel, listener) => {
      subscriptions.push([channel, listener]);
    },
    removeListener: () => {},
  };

  const harness = buildShellApi('harness', renderer);
  assert.equal(typeof harness.cloud, 'object');
  const expected = [
    ['getState', 'shell:cloud-get-state', []],
    ['setServer', 'shell:cloud-set-server', [{ mode: 'official' }]],
    ['signInOAuth', 'shell:cloud-sign-in-oauth', [{ spaceId: 'sp1' }]],
    ['signInPassword', 'shell:cloud-sign-in-password', [{ email: 'a@b.c', password: 'pw' }]],
    ['signOut', 'shell:cloud-sign-out', []],
    ['confirmForeignDevice', 'shell:cloud-confirm-foreign-device', [{ spaceId: 'sp1', action: 'replace' }]],
    ['listDevices', 'shell:cloud-list-devices', [{ spaceId: 'sp1' }]],
    ['revokeDevice', 'shell:cloud-revoke-device', [{ deviceId: 'dev1' }]],
    ['setTrustMode', 'shell:cloud-set-trust-mode', [{ mode: 'observe' }]],
    ['grantStanding', 'shell:cloud-grant-standing', [{ scope: 'run', ttlDays: 7 }]],
    ['revokeStanding', 'shell:cloud-revoke-standing', [{ grantId: 'g1' }]],
    ['listSyncedCredentials', 'shell:cloud-credential-sync-list', [{ spaceId: 'sp1' }]],
    ['setCredentialSync', 'shell:cloud-credential-sync-set', [{ provider: 'anthropic', scope: 'personal', enabled: false }]],
    ['setModelRouting', 'shell:cloud-credential-routing-set', [{ policy: { blockServerFallback: true } }]],
    ['handoffToLocal', 'shell:cloud-handoff-to-local', [{ spaceId: 's', sessionId: 'c', snapshotId: 'h', targetRepoPath: 'r' }]],
    ['handoffToCloud', 'shell:cloud-handoff-to-cloud', [{ spaceId: 's', sessionId: 'c', sourceRepoPath: 'r' }]],
    ['listAuthProviders', 'shell:cloud-auth-providers', [{ serverOrigin: 'https://cloud.example' }]],
    ['signInExternalOAuth', 'shell:cloud-sign-in-external', [{ provider: 'github', serverOrigin: 'https://cloud.example' }]],
    ['getBillingSummary', 'shell:cloud-billing-summary', [{ spaceId: 'sp1' }]],
    ['redeemSubscriptionCode', 'shell:cloud-subscription-redeem', [{ code: 'WISLE-PRO-1234', spaceId: 'sp1' }]],
    ['setSpaceSandboxConfig', 'shell:cloud-space-sandbox-config', [{ spaceId: 'sp1', machineSize: 'm_2c4g' }]],
    ['exportSessionToCloud', 'shell:cloud-session-export', [{ sessionId: 'ses1', spaceId: 'sp1' }]],
    ['importSessionFromCloud', 'shell:cloud-session-import', [{ sessionId: 'ses1', spaceId: 'sp1' }]],
    ['listLinkedServers', 'shell:cloud-linked-servers-list', [{}]],
    ['createLinkedServer', 'shell:cloud-linked-server-create', [{ name: 'Home VPS', serverOrigin: 'https://vps.example' }]],
    ['updateLinkedServer', 'shell:cloud-linked-server-update', [{ id: 'ls_1', allowAnyWisleUser: true }]],
    ['rotateLinkedServerSecret', 'shell:cloud-linked-server-rotate-secret', [{ id: 'ls_1' }]],
    ['deleteLinkedServer', 'shell:cloud-linked-server-delete', [{ id: 'ls_1' }]],
    ['switchLinkedServer', 'shell:cloud-linked-server-switch', [{ serverOrigin: 'https://vps.example', oidcProviderId: 'wisle' }]],
  ];
  for (const [method, channel, args] of expected) {
    assert.equal(typeof harness.cloud[method], 'function');
    const res = await harness.cloud[method](...args);
    assert.deepEqual(res, { channel });
  }
  assert.deepEqual(invokes, expected.map(([, channel, args]) => [channel, ...args]));

  const unsub = harness.cloud.onStateChanged(() => {});
  assert.equal(typeof unsub, 'function');
  assert.equal(subscriptions.length, 1);
  assert.equal(subscriptions[0][0], 'shell:cloud-state-changed');
  unsub();

  for (const role of ['boot', 'launcher', 'pet', 'pet-live2d']) {
    const other = buildShellApi(role, renderer);
    assert.equal(other.cloud, undefined);
  }
});

test('bgDesktop API is exposed only on the harness surface and routes to expected channels', async () => {
  const invokes = [];
  const subscriptions = [];
  const snapshot = { supported: true, phase: 'idle' };
  const renderer = {
    invoke: async (channel, ...args) => {
      invokes.push([channel, ...args]);
      return snapshot;
    },
    send: () => {},
    on: (channel, listener) => {
      subscriptions.push([channel, listener]);
    },
    removeListener: () => {},
  };

  const harness = buildShellApi('harness', renderer);
  assert.equal(typeof harness.bgDesktop?.status, 'function');
  assert.equal(typeof harness.bgDesktop?.openPanel, 'function');
  assert.equal(typeof harness.bgDesktop?.command, 'function');
  assert.equal(typeof harness.bgDesktop?.onState, 'function');

  assert.deepEqual(await harness.bgDesktop.status(), snapshot);
  assert.deepEqual(await harness.bgDesktop.openPanel(), snapshot);
  assert.deepEqual(await harness.bgDesktop.command({ action: 'precheck' }), snapshot);
  assert.deepEqual(invokes, [
    ['shell:bg-desktop-status'],
    ['shell:bg-desktop-open-panel'],
    ['shell:bg-desktop-command', { action: 'precheck' }],
  ]);

  const unsub = harness.bgDesktop.onState(() => {});
  assert.equal(subscriptions.length, 1);
  assert.equal(subscriptions[0][0], 'shell:bg-desktop-state');
  unsub();

  for (const role of ['boot', 'launcher', 'pet', 'pet-live2d']) {
    const other = buildShellApi(role, renderer);
    assert.equal(other.bgDesktop, undefined);
  }
});

test('launcher exposes onDesktopStopped and guards rejected shell:get-render-mode at startup', async (t) => {
  const subscribed = [];
  const renderer = {
    invoke: async () => {},
    send: () => {},
    on: (ch, fn) => subscribed.push([ch, fn]),
    removeListener: () => {},
  };
  const launcher = buildShellApi('launcher', renderer);
  const unsub = launcher.onDesktopStopped(() => {});
  assert.equal(subscribed[0][0], 'shell:desktop-stopped');
  unsub();
  assert.equal(buildShellApi('harness', renderer).onDesktopStopped, undefined);

  withMainFrame(t, true);
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else delete globalThis.window;
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else delete globalThis.document;
  });

  const attrs = new Map();
  const root = {
    dataset: {},
    hasAttribute: (name) => attrs.has(name),
    toggleAttribute: (name, value) => {
      if (value) attrs.set(name, '');
      else attrs.delete(name);
    },
  };
  globalThis.window = { addEventListener() {} };
  globalThis.document = {
    documentElement: root,
    readyState: 'complete',
    dispatchEvent() {},
  };
  loadPreload(['electron', '--dshd-shell-role=launcher'], {
    ipcRenderer: {
      ...fakeRenderer(),
      invoke: async (ch) => {
        if (ch === 'shell:get-render-mode') throw new Error('No handler registered');
        return undefined;
      },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(attrs.has('data-dsh-minimal'), false);
});

test('slim main-launcher openLauncher re-attaches close and show listeners on recreated window', async () => {
  const mainLauncherSrc = require('node:fs').readFileSync(path.join(__dirname, '..', 'main-launcher', 'index.js'), 'utf8');
  const EventEmitter = require('node:events');
  const vm = require('node:vm');
  class FakeWin extends EventEmitter {
    constructor() { super(); this.hidden = false; }
    isDestroyed() { return false; }
    hide() { this.hidden = true; }
  }
  const boundClose = [];
  const drains = [];
  let currentWin = new FakeWin();
  const sliceStart = mainLauncherSrc.indexOf('const boundLauncherWindows = new WeakSet();');
  const sliceEnd = mainLauncherSrc.indexOf('const drainParkedUpdateCheck =', sliceStart);
  assert.ok(sliceStart >= 0 && sliceEnd > sliceStart);
  const api = vm.runInNewContext(`${mainLauncherSrc.slice(sliceStart, sliceEnd)}\n({ openLauncher, attachLauncherWindowListeners })`, {
    WeakSet,
    bindLauncherClose: (w) => {
      boundClose.push(w);
      w.on('close', () => w.hide());
    },
    prepareLauncher: async () => currentWin,
    showLauncher: async () => {
      currentWin.emit('show');
      return currentWin;
    },
    drainParkedUpdateCheck: { drain: (arg) => drains.push(arg) },
  });

  const first = await api.openLauncher();
  assert.equal(boundClose.length, 1);
  assert.equal(drains.length, 2); // once on show event, once from openLauncher
  first.emit('close');
  assert.equal(first.hidden, true);

  // Recreate a new window instance after close/destroy: listeners must re-attach before show.
  currentWin = new FakeWin();
  const second = await api.openLauncher();
  assert.equal(boundClose.length, 2);
  assert.equal(drains.length, 4);
  second.emit('close');
  assert.equal(second.hidden, true);
});

test('slim ipc registers shell:get-render-mode and window factory honors minimalRender + launcher theme', async () => {
  const registered = new Map();
  const slimIpcPath = path.join(__dirname, '..', 'main-launcher', 'ipc.js');
  const Module = require('node:module');
  const realLoad = Module._load;
  const cached = require.cache[slimIpcPath];
  try {
    let minimalConfig = true;
    const mocks = {
      '../launcher/launcher-service': { createLauncherService: () => ({}) },
      '../main/ipc-launcher': {
        configPayload: (v) => v,
        registerLauncherChannels: ({ extraChannels = [] }) => {
          for (const mod of extraChannels) {
            mod?.register?.({ handle: (ch, fn) => registered.set(ch, fn) });
          }
        },
      },
      '../main/config': { loadConfig: () => ({ minimalRender: minimalConfig }) },
      '../main/render-mode': { getMinimalMode: () => false },
      '../main/ipc-components': {},
      '../main/ipc-delta': {},
      '../launcher/runtime-install': {},
    };
    Module._load = function(id, parent, isMain) {
      if (parent?.filename === slimIpcPath && Object.hasOwn(mocks, id)) return mocks[id];
      return realLoad.call(this, id, parent, isMain);
    };
    delete require.cache[slimIpcPath];
    require(slimIpcPath).registerSlimIpc({});
    assert.equal(typeof registered.get('shell:get-render-mode'), 'function');
    assert.equal(registered.get('shell:get-render-mode')(), true);
    minimalConfig = false;
    assert.equal(registered.get('shell:get-render-mode')(), false);
  } finally {
    Module._load = realLoad;
    if (cached) require.cache[slimIpcPath] = cached;
    else delete require.cache[slimIpcPath];
  }

  // Verify createLauncherWindow preserves transparent shellWindowChrome (20px alpha corners),
  // passes --dshd-minimal=1, deduplicates desktop-stopped, and showLauncher passes dark/light query hints.
  const winSrc = require('node:fs').readFileSync(path.join(__dirname, '..', 'main', 'window.js'), 'utf8');
  const EventEmitter = require('node:events');
  const vm = require('node:vm');
  class FakeWin extends EventEmitter {
    constructor(opts) { super(); this.options = opts; this.loaded = null; this.webContents = { isDestroyed: () => false, send() {}, getURL: () => '' }; }
    isDestroyed() { return false; }
    isMinimized() { return false; }
    restore() {}
    loadFile(file, opts) { this.loaded = { file, opts }; return Promise.resolve(); }
    show() {}
    showInactive() {}
    focus() {}
  }
  const factorySrc = winSrc.slice(winSrc.indexOf('function createLauncherWindow'), winSrc.indexOf('/** Create or reuse the launcher'));
  const showSrc = winSrc.slice(winSrc.indexOf('function showLauncher'), winSrc.indexOf('/** Create or reuse the launcher'));
  const sendSrc = winSrc.slice(winSrc.indexOf('function sendToLauncher'), winSrc.indexOf('function closeLauncherWindow'));
  let scheme = 'dark';
  let bg = '#151517';
  const api = vm.runInNewContext(`let launcherWindow = null;\nfunction getLauncherWindow() { return launcherWindow; }\n${factorySrc}\n${showSrc}\n${sendSrc}\n({ createLauncherWindow, showLauncher, sendToLauncher, reset: () => { launcherWindow = null; } })`, {
    BrowserWindow: FakeWin,
    shellWindowChrome: (o) => ({ ...o, transparent: true, backgroundColor: '#00000000' }),
    iconImage: () => null,
    preloadFile: () => 'preload.js',
    rendererFile: (f) => f,
    attachWindowsAppDetails() {},
    markWindowTransparent() {},
    attachIntegratedChrome() {},
    hideNativeMenu() {},
    attachPrivilegedNavigationGuards() {},
    attachRendererRecovery() {},
    isLauncherNavigationUrl: () => false,
    isLauncherLoaded: () => false,
    currentTheme: () => ({ scheme, bg }),
    getMinimalMode: () => true,
  });
  const darkWin = api.createLauncherWindow();
  assert.equal(darkWin.options.transparent, true);
  assert.equal(darkWin.options.backgroundColor, '#00000000');
  assert.ok(darkWin.options.webPreferences.additionalArguments.includes('--dshd-minimal=1'));
  api.sendToLauncher('shell:desktop-stopped', { state: 'idle' });
  api.sendToLauncher('shell:desktop-stopped', { state: 'ready' });
  assert.equal(darkWin._dshPendingMessages.filter((m) => m.channel === 'shell:desktop-stopped').length, 1);
  await api.showLauncher({ activate: false });
  assert.equal(darkWin.loaded?.file, 'launcher.html');
  assert.equal(darkWin.loaded?.opts?.query?.dark, '1');

  api.reset();
  scheme = 'light';
  bg = '#ffffff';
  const lightWin = await api.showLauncher({ activate: false });
  assert.equal(lightWin.options.transparent, true);
  assert.equal(lightWin.options.backgroundColor, '#00000000');
  assert.equal(lightWin.loaded?.file, 'launcher.html');
  assert.equal(lightWin.loaded?.opts?.query?.dark, '0');
});

test('top-level preload exposure is strictly fail-closed when isMainFrame is false or undefined', (t) => {
  for (const frameFlag of [false, undefined]) {
    t.test(`isMainFrame=${String(frameFlag)}`, (sub) => {
      withMainFrame(sub, frameFlag);
      for (const role of ['boot', 'harness', 'launcher', 'pet', 'pet-live2d']) {
        const { exposures } = loadPreload(['electron', `--dshd-shell-role=${role}`]);
        assert.equal(exposures.shell, undefined, `unexpected exposure for role=${role} isMainFrame=${String(frameFlag)}`);
      }
    });
  }
});

test('buildShellApi shape does not depend on process.isMainFrame across roles', () => {
  const roles = ['boot', 'harness', 'launcher', 'pet', 'pet-live2d'];
  const baseline = new Map();
  const prevDescriptor = Object.getOwnPropertyDescriptor(process, 'isMainFrame');
  try {
    for (const frameFlag of [true, false, undefined]) {
      Object.defineProperty(process, 'isMainFrame', { configurable: true, value: frameFlag });
      for (const role of roles) {
        const api = buildShellApi(role, fakeRenderer());
        assert.ok(api && typeof api === 'object', `missing api for role=${role}`);
        const keys = Object.keys(api).sort();
        if (!baseline.has(role)) baseline.set(role, keys);
        else assert.deepEqual(keys, baseline.get(role), `role=${role} keys changed under isMainFrame=${String(frameFlag)}`);
      }
    }
  } finally {
    if (prevDescriptor) Object.defineProperty(process, 'isMainFrame', prevDescriptor);
    else delete process.isMainFrame;
  }
});
