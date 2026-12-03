'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { PHASE } = require('./state');

function withElectronStub(fn) {
  const electronPath = require.resolve('electron');
  const previous = require.cache[electronPath];
  const handlers = new Map();
  require.cache[electronPath] = {
    id: electronPath,
    filename: electronPath,
    loaded: true,
    exports: {
      ipcMain: {
        handle(ch, cb) { handlers.set(`invoke:${ch}`, cb); },
        on(ch, cb) { handlers.set(`send:${ch}`, cb); },
        removeHandler() {},
      },
      BrowserWindow: class {},
      nativeTheme: { on() {}, removeListener() {}, themeSource: 'system', shouldUseDarkColors: false },
      app: { getPath: () => '.', isPackaged: false },
    },
  };
  try {
    return fn(handlers);
  } finally {
    if (previous) require.cache[electronPath] = previous;
    else delete require.cache[electronPath];
  }
}

test('createBackgroundDesktopManager orchestrates precheck, enable, serve events, visibility, and dispose', async () => {
  await withElectronStub(async () => {
    const { createBackgroundDesktopManager } = require('./index');

    const sentSidecarCmds = [];
    let stopCalls = 0;
    /** @type {any} */
    let activeCallbacks = null;
    const panelSyncs = [];
    const harnessSends = [];

    const fakeSidecar = {
      isAvailable: () => true,
      async precheck() {
        return {
          ok: true,
          exitCode: 0,
          data: {
            os_version: '10.0.26200',
            os_build: 26200,
            product_type_name: 'PRODUCT_PROFESSIONAL',
            sl_child_max_sessions: 1,
            wts_child_sessions_enabled: false,
            term_service: { state_name: 'STOPPED', start_type_name: 'DEMAND_START' },
            logon: { auth_package: 'CloudAP', sam_name: 'AYASE\\48818' },
            registry: { DevicePasswordLessBuildVersion: 2 },
            password_likely_required_reasons: ['DevicePasswordLessBuildVersion=2'],
          },
        };
      },
      async enable(opts) {
        assert.equal(opts.suppressMinimized, true);
        fakeSidecar.precheck = async () => ({
          ok: true,
          exitCode: 0,
          data: {
            os_version: '10.0.26200',
            os_build: 26200,
            product_type_name: 'PRODUCT_PROFESSIONAL',
            sl_child_max_sessions: 1,
            wts_child_sessions_enabled: true,
            term_service: { state_name: 'RUNNING', start_type_name: 'DEMAND_START' },
            logon: { auth_package: 'CloudAP', sam_name: 'AYASE\\48818' },
            registry: { DevicePasswordLessBuildVersion: 2 },
            password_likely_required_reasons: ['DevicePasswordLessBuildVersion=2'],
          },
        });
        return { ok: true, exitCode: 0, data: { ok: true, action: 'enable' } };
      },
      async restore() {
        return { ok: true, exitCode: 0, data: { ok: true, action: 'restore' } };
      },
      spawnServe(spec) {
        activeCallbacks = spec;
        return {
          pid: 4242,
          send(cmd) {
            sentSidecarCmds.push(cmd);
            if (cmd.cmd === 'set_visibility') {
              spec.onEvent({ event: 'visibility_changed', mode: cmd.mode });
            }
            return true;
          },
          async stop() {
            stopCalls += 1;
            spec.onEvent({ event: 'disconnected', disc_reason: 2, extended_reason: 0, description: '' });
            spec.onExit(0, null);
            return true;
          },
        };
      },
    };

    const fakePanel = {
      opened: 0,
      disposed: false,
      open(snap) { this.opened += 1; panelSyncs.push(snap); },
      close() {},
      sync(snap) { panelSyncs.push(snap); },
      ownsEvent: () => true,
      dispose() { this.disposed = true; },
    };

    const fakeHarnessWc = {
      isDestroyed: () => false,
      send(channel, payload) { harnessSends.push([channel, payload]); },
    };

    const mgr = createBackgroundDesktopManager({
      platform: 'win32',
      sidecarImpl: fakeSidecar,
      panelImpl: fakePanel,
      getHarnessWebContents: () => fakeHarnessWc,
      registerPanelIpc: false,
    });

    // Cannot start while child sessions are disabled.
    const pre = await mgr.executeCommand({ action: 'precheck' });
    assert.equal(pre.snapshot.precheck?.childSessionsEnabled, false);
    const blocked = await mgr.executeCommand({ action: 'start' });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error || '', /启用/);

    // Enable environment, then start session.
    const en = await mgr.executeCommand({ action: 'enable', suppressMinimized: true });
    assert.equal(en.ok, true);
    assert.equal(en.snapshot.precheck?.childSessionsEnabled, true);

    const started = await mgr.executeCommand({ action: 'start', authMode: 'credui', windowMode: 'pip' });
    assert.equal(started.ok, true);
    assert.equal(mgr.hasActiveSession(), true);

    activeCallbacks.onEvent({ event: 'connecting' });
    activeCallbacks.onEvent({ event: 'login_complete', child_session_id: 4 });
    assert.equal(mgr.snapshot().phase, PHASE.READY);
    assert.equal(mgr.snapshot().childSessionId, 4);

    const vis = await mgr.executeCommand({ action: 'set_visibility', windowMode: 'hidden' });
    assert.equal(vis.ok, true);
    assert.deepEqual(sentSidecarCmds, [{ cmd: 'set_visibility', mode: 'hidden' }]);
    assert.equal(mgr.snapshot().windowMode, 'hidden');

    await mgr.dispose();
    assert.equal(stopCalls, 1);
    assert.equal(fakePanel.disposed, true);
    assert.equal(mgr.hasActiveSession(), false);
    assert.ok(harnessSends.length > 0);
  });
});

test('createBackgroundDesktopManager handles UAC cancellation gracefully without entering error phase', async () => {
  await withElectronStub(async () => {
    const { createBackgroundDesktopManager } = require('./index');
    const mgr = createBackgroundDesktopManager({
      platform: 'win32',
      sidecarImpl: {
        isAvailable: () => true,
        precheck: async () => ({ ok: true, exitCode: 0, data: { sl_child_max_sessions: 1 } }),
        enable: async () => ({ ok: false, exitCode: 1, data: { ok: false, cancelled: true } }),
        restore: async () => ({ ok: true, exitCode: 0, data: { ok: true } }),
        spawnServe: () => ({ pid: 1, send: () => false, stop: async () => true }),
      },
      panelImpl: { open() {}, close() {}, sync() {}, ownsEvent: () => true, dispose() {} },
      registerPanelIpc: false,
    });

    const res = await mgr.executeCommand({ action: 'enable' });
    assert.equal(res.ok, false);
    assert.equal(res.snapshot.phase, PHASE.IDLE);
    assert.equal(res.snapshot.lastError, '');
  });
});
