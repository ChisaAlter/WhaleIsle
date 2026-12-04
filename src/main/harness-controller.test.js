const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { HarnessController } = require('./harness-controller');
const { DshManager } = require('./dsh');

class FakeClock {
  constructor() {
    this.time = 10_000;
    this.nextId = 1;
    this.timers = new Map();
  }

  setTimeout = (fn, delay) => {
    const id = this.nextId++;
    this.timers.set(id, { at: this.time + delay, fn });
    return id;
  };

  clearTimeout = (id) => {
    this.timers.delete(id);
  };

  async tick(ms) {
    const end = this.time + ms;
    while (true) {
      const due = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) {
        break;
      }
      const [id, timer] = due;
      this.timers.delete(id);
      this.time = timer.at;
      timer.fn();
      await settle();
    }
    this.time = end;
    await settle();
  }
}

class FakeDsh extends EventEmitter {
  constructor() {
    super();
    this.state = 'idle';
    this.error = '';
    this.failure = null;
    this.baseUrl = '';
    this.port = 3080;
    this.logs = [];
    this.startCalls = 0;
    this.stopCalls = 0;
    this.startResults = [];
    this.startOptions = [];
  }

  snapshot() {
    return {
      state: this.state,
      error: this.error,
      failure: this.failure,
      baseUrl: this.baseUrl,
      logs: [...this.logs],
    };
  }

  setState(state, extra = {}) {
    this.state = state;
    if (Object.prototype.hasOwnProperty.call(extra, 'error')) this.error = extra.error;
    if (Object.prototype.hasOwnProperty.call(extra, 'failure')) this.failure = extra.failure;
    if (Object.prototype.hasOwnProperty.call(extra, 'baseUrl')) this.baseUrl = extra.baseUrl;
    this.emit('state', this.snapshot());
  }

  log(line, source = 'app') {
    const entry = `[${source}] ${line}`;
    this.logs.push(entry);
    this.emit('log', entry);
  }

  async start(options = {}) {
    this.startCalls += 1;
    const project = await options.prepareProjectPlugin?.({});
    if (project?.overlayFile) options = { ...options, patchFiles: [...(options.patchFiles || []), project.overlayFile] };
    this.startOptions.push(options);
    const result = this.startResults.length ? this.startResults.shift() : 'http://127.0.0.1:3080';
    if (result instanceof Error) {
      if (result.pluginTree) this.log('plugin tree failed to load', 'dsh');
      this.setState('error', {
        error: result.message,
        failure: { phase: 'startup', message: result.message },
      });
      throw result;
    }
    this.setState('ready', { baseUrl: result, error: '', failure: null });
    return result;
  }

  async stop() {
    this.stopCalls += 1;
    this.setState('idle', { error: '', failure: null });
  }

  crash(message = 'dsh exited') {
    this.setState('error', {
      error: message,
      failure: {
        phase: 'runtime',
        message,
        code: 1,
        signal: null,
        occurredAt: Date.now(),
      },
    });
  }
}

function settle() {
  return new Promise((resolve) => setImmediate(resolve));
}

function fixture(overrides = {}) {
  const clock = new FakeClock();
  const dsh = new FakeDsh();
  const events = [];
  const window = {
    url: 'file:///boot.html',
    webContents: {
      openDevTools: () => events.push('devtools'),
      getURL: () => window.url,
    },
    loadURL: async (url) => {
      window.url = url;
      events.push(`reload:${url}`);
    },
  };
  let config = {
    workspace: 'C:/workspace',
    harnessAutoRestart: true,
    harnessRestartMaxAttempts: 3,
    harnessRestartBaseDelayMs: 1000,
    openDevTools: false,
    pluginRecovery: { skipUserPlugins: false, reason: '', at: '', appVersion: '' },
  };
  if (overrides.initialConfig) {
    config = { ...config, ...overrides.initialConfig };
  }
  const remote = {
    syncCalls: 0,
    stopCalls: 0,
    async sync() {
      this.syncCalls += 1;
      events.push('remote:sync');
    },
    // Real face is DshdRemote: teardown is stopDaemon(), not stop().
    async stopDaemon() {
      this.stopCalls += 1;
      events.push('remote:stop');
    },
  };
  const controller = new HarnessController({
    dsh,
    remote,
    loadConfig: () => config,
    createMainWindow: () => window,
    getMainWindow: () => window,
    showBoot: async () => {
      window.url = 'file:///boot.html';
      events.push('boot');
    },
    showHarness: async (url) => {
      window.url = url;
      events.push(`harness:${url}`);
    },
    sendToBoot: (channel, payload) => events.push(`${channel}:${payload?.recovery?.status || payload?.state || payload}`),
    isBootLoaded: (win) => win.url.includes('boot.html'),
    resolveLaunchTarget: async () => ({ port: 3080 }),
    stripDroppedPlugins: () => {},
    ensureWorkspace: async () => {},
    saveConfig: (patch) => {
      config = { ...config, ...patch };
    },
    appVersion: '1.2.3',
    setTimer: clock.setTimeout,
    clearTimer: clock.clearTimeout,
    now: () => clock.time,
    stableMs: 60_000,
    ...overrides,
  });
  return {
    clock,
    dsh,
    events,
    window,
    remote,
    controller,
    setConfig(patch) {
      config = { ...config, ...patch };
    },
  };
}

test('optional Project omission and preparation failure keep ordinary Harness startup available', async () => {
  for (const failure of [{ ok: false, overlayFile: '/stale/project.patch.yml', error: 'missing-source:peer' }, new Error('runtime link replaced')]) {
    const f = fixture({ ensureDshProjectPlugin: async () => { if (failure instanceof Error) throw failure; return failure; } });
    await f.controller.start();
    assert.equal(f.dsh.startCalls, 1);
    assert.equal(f.dsh.state, 'ready');
    assert.ok(!f.dsh.startOptions[0].patchFiles?.includes('/stale/project.patch.yml'));
    assert.ok(f.dsh.logs.some(line => line.includes('Project 不可用')));
    await f.controller.shutdown();
  }
});

test('Project enable and recovery flags reach the optional mount without enabling Team', async () => {
  for (const disabled of [false, true]) {
    const calls = [], f = fixture({ initialConfig: { disabledPlugins: disabled ? ['dsh-project'] : [] },
      ensureDshProjectPlugin: async options => { calls.push(options); return { ok: true, disabled: options.skipUserPlugins || !options.enabled,
        ...(options.skipUserPlugins || !options.enabled ? {} : { overlayFile: '/project.patch.yml' }) }; } });
    await f.controller.start();
    assert.equal(calls[0].enabled, !disabled); assert.equal(calls[0].skipUserPlugins, false);
    assert.equal(f.dsh.startOptions[0].patchFiles?.includes('/project.patch.yml') || false, !disabled);
    f.controller.writePluginSkip(new Error('recover'));
    await f.controller.restart('recover');
    assert.equal(calls.at(-1).skipUserPlugins, true);
    assert.ok(!f.dsh.startOptions.at(-1).patchFiles?.includes('/project.patch.yml'));
    await f.controller.shutdown();
  }
});

test('a held-back Project is not mounted even when its plugin is enabled', async () => {
  const calls = [], f = fixture({ projectAvailable: () => false,
    ensureDshProjectPlugin: async options => { calls.push(options); return { ok: true, disabled: !options.enabled }; } });
  await f.controller.start();
  assert.equal(calls[0].enabled, false);
  await f.controller.shutdown();
});

test('the Project switch reaches the mount decision through the start config', async () => {
  const calls = [], seen = [], f = fixture({ initialConfig: { projectEnabled: true },
    projectAvailable: (_env, config) => { seen.push(config.projectEnabled); return config.projectEnabled === true; },
    ensureDshProjectPlugin: async options => { calls.push(options); return { ok: true, disabled: !options.enabled }; } });
  await f.controller.start();
  assert.deepEqual(seen, [true]);
  assert.equal(calls[0].enabled, true);
  await f.controller.shutdown();
});

test('writes the desktop install plugin before launching Harness', async () => {
  const calls = [];
  const f = fixture({
    ensureDesktopInstallPlugin: () => {
      calls.push('ensure');
    },
  });
  await f.controller.start();
  assert.deepEqual(calls, ['ensure']);
});

test('missing selected optional provider uses visible recovery and resumes after installation', async () => {
  let installed = false;
  const provider = '@deepseek-ai/dsh-subagent-claude-code';
  const f = fixture({
    healDanglingBundles: () => ({ ok: true, removed: [], requiresInstall: installed ? [] : [provider] }),
  });
  await f.controller.start();
  assert.equal(f.dsh.startCalls, 1);
  assert.equal(f.dsh.startOptions[0].skipUserPlugins, true);
  assert.match(f.controller.snapshot().pluginRecovery.reason, /已保留所选 Codex\/Claude 插件配置/);
  assert.match(f.controller.snapshot().pluginRecovery.reason, /dsh plugin --profile web add @deepseek-ai\/dsh-subagent-claude-code/);
  installed = true;
  await f.controller.retryFullPlugins();
  assert.equal(f.dsh.startOptions.at(-1).skipUserPlugins, false);
  assert.equal(f.controller.snapshot().pluginRecovery.skipUserPlugins, false);
});

test('cleans dshmarket preset residue after the desktop install plugin and before Harness start', async () => {
  const order = [];
  const f = fixture({
    ensureDesktopInstallPlugin: () => {
      order.push('desktop-install');
      return { ok: true };
    },
    removeDshMarketPreset: async () => {
      order.push('dshmarket-cleanup');
      return { ok: true, changed: true, stripped: true };
    },
  });
  const origStart = f.dsh.start.bind(f.dsh);
  f.dsh.start = async (options) => {
    order.push('start');
    return origStart(options);
  };
  await f.controller.start();
  assert.deepEqual(order, ['desktop-install', 'dshmarket-cleanup', 'start']);
  assert.ok(f.dsh.logs.some((line) => /已清理 dshmarket 桌面预置残留/.test(line)));
});

test('logs and continues when the dshmarket residue cleanup fails', async () => {
  const f = fixture({
    removeDshMarketPreset: async () => ({ ok: false, error: 'stuck-link' }),
  });
  await f.controller.start();
  assert.equal(f.dsh.startCalls, 1);
  assert.ok(f.dsh.logs.some((line) => /dshmarket/.test(line) && /stuck-link/.test(line)));
});

test('skip-user-plugins start still cleans dshmarket preset residue', async () => {
  const order = [];
  const f = fixture({
    removeDshMarketPreset: async () => {
      order.push('dshmarket-cleanup');
      return { ok: true, changed: false };
    },
  });
  f.controller.writePluginSkip(new Error('recovery'));
  await f.controller.start();
  assert.deepEqual(order, ['dshmarket-cleanup']);
  assert.equal(f.dsh.startOptions[0].skipUserPlugins, true);
});

test('normal and recovery starts detach retired Bots without mounting it', async () => {
  for (const skip of [false, true]) {
    let cleaned = 0;
    const f = fixture({
      initialConfig: { dshbotEnabled: true, dshbotPreset: true },
      removeLegacyDshbotPreset: async () => {
        cleaned += 1;
        return { ok: true, changed: true };
      },
    });
    if (skip) f.controller.writePluginSkip(new Error('recovery'));
    await f.controller.start();
    assert.equal(cleaned, 1);
    assert.equal(f.dsh.startOptions[0].skipUserPlugins, skip);
    assert.ok(!f.dsh.startOptions[0].patchFiles.some(file => /dshbot/.test(file)));
    assert.ok(f.dsh.logs.some(line => /已清理 dshbot 旧版预置残留/.test(line)));
  }
});

const OPTIONAL_BUILTINS = [
  ['ensureDesktopOfficeRuntime', 'Office 运行时'],
  ['ensureUsagePanelPlugin', '用量统计'],
  ['ensureDshImPlugin', '消息渠道（dsh-im）'],
  ['ensureDesktopMarket', '插件市场'],
  ['ensureDshWhalePlugin', '鲸鱼娘助理（dsh-whale）'],
  ['ensureDshRemotePlugin', '远程工作区（dsh-remote）'],
  ['ensureDshCloudPlugin', '云端工作台（dsh-cloud）'],
  ['ensureDshPadPlugin', '悬浮面板（dsh-pad）'],
];

test('a broken optional built-in is skipped and listed; Harness still starts on full and skip starts', async () => {
  const stale = 'C:/stale/broken.patch.yml';
  for (const [option, label] of OPTIONAL_BUILTINS) {
    for (const failure of [{ ok: false, error: 'missing-source:package.json', overlayFile: stale }, new Error('vendor copy unreadable')]) {
      for (const skipUserPlugins of [false, true]) {
        const f = fixture({ [option]: async () => { if (failure instanceof Error) throw failure; return failure; } });
        if (skipUserPlugins) f.controller.writePluginSkip(new Error('recovery'));
        await f.controller.start();
        const reason = failure instanceof Error ? failure.message : failure.error;
        const where = `${option} ${failure instanceof Error ? 'throw' : 'ok:false'} skip=${skipUserPlugins}`;
        assert.equal(f.dsh.startCalls, 1, where);
        assert.equal(f.dsh.startOptions[0].skipUserPlugins, skipUserPlugins, where);
        assert.ok(!f.dsh.startOptions[0].patchFiles.includes(stale), where);
        assert.notEqual(f.dsh.startOptions[0].defaultPatchFile, stale, where);
        assert.deepEqual(f.controller.skippedBuiltins, [{ label, error: reason }], where);
        assert.deepEqual(f.controller.snapshot().skippedBuiltins, [{ label, error: reason }], where);
        assert.ok(f.dsh.logs.some((line) => line.includes(`${label}不可用`) && line.includes(reason)), where);
        await f.controller.shutdown();
      }
    }
  }
});

test('each start reports only the built-ins it skipped itself', async () => {
  let broken = true;
  const f = fixture({
    ensureDesktopMarket: async () => (broken ? { ok: false, error: 'missing-source:package.json' } : { ok: true }),
  });
  await f.controller.start();
  assert.equal(f.controller.skippedBuiltins.length, 1);
  broken = false;
  await f.controller.restart();
  assert.equal(f.dsh.startCalls, 2);
  assert.deepEqual(f.controller.skippedBuiltins, []);
  await f.controller.shutdown();
});

test('broken task protection still fails the start before spawning Harness', async () => {
  for (const failure of [{ ok: false, error: 'guard-missing' }, new Error('guard-missing')]) {
    const f = fixture({ ensureTaskControlPlugin: async () => { if (failure instanceof Error) throw failure; return failure; } });
    await assert.rejects(f.controller.start(), /桌面内置任务保护失败：guard-missing/);
    assert.equal(f.dsh.startCalls, 0);
    assert.deepEqual(f.controller.skippedBuiltins, []);
  }
});

test('cancellation while preparing an optional built-in still cancels the start', async () => {
  const f = fixture({
    ensureUsagePanelPlugin: async () => { throw Object.assign(new Error('cancelled'), { code: 'DSH_CANCELLED' }); },
  });
  await assert.rejects(f.controller.start(), (error) => ['DSH_CANCELLED', 'HARNESS_OPERATION_CANCELLED'].includes(error.code));
  assert.equal(f.dsh.startCalls, 0);
  assert.deepEqual(f.controller.skippedBuiltins, []);
});

test('skip-user-plugins still wires first-party usage-panel and dsh-im', async () => {
  const order = [];
  const usageOverlay = 'C:/profiles/web/desktop-plugins/dsh-usage-panel/desktop-usage-panel.patch.yml';
  const imOverlay = 'C:/profiles/web/desktop-plugins/dsh-im/desktop-dsh-im.patch.yml';
  const f = fixture({
    ensureUsagePanelPlugin: async () => {
      order.push('usage-panel');
      return { ok: true, added: false, overlayFile: usageOverlay };
    },
    ensureDshImPlugin: async () => {
      order.push('dsh-im');
      return { ok: true, added: false, overlayFile: imOverlay };
    },
  });
  f.controller.writePluginSkip(new Error('recovery'));
  await f.controller.start();
  assert.deepEqual(order, ['usage-panel', 'dsh-im']);
  assert.equal(f.dsh.startOptions[0].skipUserPlugins, true);
  assert.ok(f.dsh.startOptions[0].patchFiles.includes(usageOverlay));
  assert.ok(f.dsh.startOptions[0].patchFiles.includes(imOverlay));
  assert.ok(f.dsh.logs.some((line) => /桌面内置用量统计/.test(line)));
  assert.ok(f.dsh.logs.some((line) => /桌面内置 dsh-im/.test(line)));
});

test('Office overlay rides full and skip-user-plugins starts', async () => {
  const officeOverlay = 'C:/profiles/web/desktop-plugins/office/desktop-office.patch.yml';
  for (const skipUserPlugins of [false, true]) {
    const f = fixture({
      ensureDesktopOfficeRuntime: async () => ({ ok: true, present: true, overlayFile: officeOverlay }),
    });
    if (skipUserPlugins) f.controller.writePluginSkip(new Error('recovery'));
    await f.controller.start();
    assert.equal(f.dsh.startOptions[0].skipUserPlugins, skipUserPlugins);
    assert.ok(f.dsh.startOptions[0].patchFiles.includes(officeOverlay));
    assert.ok(f.dsh.logs.some((line) => /Office/.test(line)));
  }
});

test('an explicitly disabled Office runtime mounts no overlay but still starts', async () => {
  const f = fixture({
    ensureDesktopOfficeRuntime: async () => ({ ok: true, disabled: true, present: false }),
  });
  await f.controller.start();
  assert.equal(f.dsh.startCalls, 1);
  assert.ok(!f.dsh.startOptions[0].patchFiles.some((file) => /office/.test(file)));
  assert.ok(f.dsh.logs.some((line) => /Office.*关闭/.test(line)));
});

test('logs and continues when legacy preset cleanup fails', async () => {
  const f = fixture({
    initialConfig: { dshbotPreset: true },
    removeLegacyDshbotPreset: async () => ({ ok: false, error: 'locked-preset' }),
  });
  await f.controller.start();
  assert.equal(f.dsh.startCalls, 1);
  assert.ok(f.dsh.logs.some((line) => /清理 dshbot 预置残留失败/.test(line) && /locked-preset/.test(line)));
});

test('current-start evidence opens before preparation and does not revive an old plugin failure', async (t) => {
  for (const phase of ['preparation', 'window']) {
    await t.test(phase, async (t) => {
      const dsh = new DshManager({ loadConfig: () => ({ workspace: 'C:/workspace' }) });
      const previousError = 'plugin tree failed to load: old-user-pack';
      dsh.log(previousError, 'dsh');
      dsh.setState('error', { error: previousError, failure: { phase: 'startup', message: previousError } });
      let prepares = 0;
      let windows = 0;
      let starts = 0;
      const message = phase === 'window' ? 'window creation failed' : 'invalid workspace path';
      const assertFreshAttempt = () => {
        assert.deepEqual(dsh.currentStartLogs(), []);
        assert.equal(dsh.snapshot().error, '');
        assert.equal(dsh.snapshot().failure, null);
      };
      dsh.start = async () => { starts += 1; return 'http://127.0.0.1:3080'; };
      const f = fixture({
        dsh,
        ...(phase === 'window' ? {
          createMainWindow: () => {
            windows += 1;
            assertFreshAttempt();
            throw new Error(message);
          },
        } : {}),
        resolveLaunchTarget: async () => {
          prepares += 1;
          assertFreshAttempt();
          dsh.log('preparation failed: invalid workspace path');
          throw new Error(message);
        },
      });
      t.after(() => f.controller.shutdown());
      await assert.rejects(f.controller.start(), { message });
      assert.equal(prepares, phase === 'preparation' ? 1 : 0, 'old plugin evidence must not trigger a skip preparation');
      assert.equal(windows, phase === 'window' ? 1 : 0, 'window failure must not trigger a second skip attempt');
      assert.equal(starts, 0);
      assert.equal(f.controller.pluginRecovery.skipUserPlugins, false);
      assert.equal(dsh.snapshot().error, message);
      assert.equal(dsh.snapshot().failure.message, message);
      assert.ok(dsh.currentStartLogs().some((line) => line.includes(message)));
      assert.ok(dsh.logs.some((line) => line.includes('old-user-pack')));
      assert.equal(dsh.currentStartLogs().some((line) => line.includes('old-user-pack')), false);
    });
  }
});

test('current-start evidence retains the failed full boot when skip starts a second log boundary', async (t) => {
  const report = 'web boot: 1 entry did not activate\nuser-pack: import failed (see console for the import error)';
  const dsh = new DshManager({ loadConfig: () => ({ workspace: 'C:/workspace' }) });
  dsh.log('listen EADDRINUSE from an earlier attempt', 'error');
  const starts = [];
  dsh.start = async (options) => {
    starts.push(options.skipUserPlugins);
    if (!options.skipUserPlugins) {
      dsh.log(report, 'error');
      throw new Error(report);
    }
    dsh.log('skip boot is healthy');
    dsh.setState('ready', { baseUrl: 'http://127.0.0.1:3080', error: '', failure: null });
    return 'http://127.0.0.1:3080';
  };
  const f = fixture({ dsh });
  t.after(() => f.controller.shutdown());
  await f.controller.start();
  assert.deepEqual(starts, [false, true]);
  assert.ok(dsh.currentStartLogs().some((line) => line.includes('skip boot is healthy')));
  assert.equal(dsh.currentStartLogs().some((line) => line.includes('user-pack')), false);
  const recovery = f.controller.pluginRecovery;
  assert.equal(recovery.skipUserPlugins, true);
  assert.equal(recovery.reason, report);
  assert.ok(recovery.logTail.includes('web boot: 1 entry did not activate'));
  assert.ok(recovery.logTail.includes('user-pack: import failed (see console for the import error)'));
  assert.equal(recovery.logTail.some((line) => line.includes('EADDRINUSE')), false);
  assert.equal(recovery.logTail.some((line) => line.includes('skip boot is healthy')), false);
});

test('plugin-tree startup failure retries once with the desktop overlay on both rounds', async () => {
  const first = Object.assign(new Error('dsh exited'), { pluginTree: true });
  const installOverlay = 'C:/profiles/web/desktop-plugins/install-dsh-plugin/desktop-install.patch.yml';
  const f = fixture({
    ensureDesktopInstallPlugin: () => ({
      ok: true,
      patchFile: 'C:/profiles/web/cordis.patch.yml',
      overlayFile: installOverlay,
    }),
  });
  f.dsh.startResults.push(first);
  await f.controller.start();

  assert.equal(f.dsh.startCalls, 2);
  assert.equal(f.dsh.startOptions[0].skipUserPlugins, false);
  assert.deepEqual(f.dsh.startOptions[0].patchFiles, [installOverlay]);
  assert.equal(f.dsh.startOptions[1].skipUserPlugins, true);
  // Never the profile's own cordis.patch.yml: --patch overlays still apply
  // under --skip-user-plugins, so that file would resurrect the user layer.
  assert.deepEqual(f.dsh.startOptions[1].patchFiles, [installOverlay]);
  assert.equal(f.controller.snapshot().pluginRecovery.skipUserPlugins, true);
});

test('full start rides the usage overlay after the install overlay; skip start also rides it', async () => {
  const installOverlay = 'C:/profiles/web/desktop-plugins/install-dsh-plugin/desktop-install.patch.yml';
  const usageOverlay = 'C:/profiles/web/desktop-plugins/dsh-usage-panel/desktop-usage-panel.patch.yml';
  const f = fixture({
    ensureDesktopInstallPlugin: () => ({ ok: true, overlayFile: installOverlay }),
    ensureUsagePanelPlugin: async () => ({ ok: true, added: false, overlayFile: usageOverlay }),
  });
  await f.controller.start();
  assert.deepEqual(f.dsh.startOptions[0].patchFiles, [installOverlay, usageOverlay]);

  const skipped = fixture({
    ensureDesktopInstallPlugin: () => ({ ok: true, overlayFile: installOverlay }),
    ensureUsagePanelPlugin: async () => ({ ok: true, added: false, overlayFile: usageOverlay }),
  });
  skipped.controller.writePluginSkip(new Error('recovery'));
  await skipped.controller.start();
  assert.equal(skipped.dsh.startOptions[0].skipUserPlugins, true);
  assert.deepEqual(skipped.dsh.startOptions[0].patchFiles, [installOverlay, usageOverlay]);
});

test('full start rides the session-search overlay; skip start drops it', async () => {
  const installOverlay = 'C:/profiles/web/desktop-plugins/install-dsh-plugin/desktop-install.patch.yml';
  const searchOverlay = 'C:/profiles/web/desktop-plugins/session-search/desktop-session-search.patch.yml';
  const f = fixture({
    ensureDesktopInstallPlugin: () => ({ ok: true, overlayFile: installOverlay }),
    ensureSessionSearchOverlay: async () => ({ ok: true, overlayFile: searchOverlay }),
  });
  await f.controller.start();
  assert.deepEqual(f.dsh.startOptions[0].patchFiles, [installOverlay, searchOverlay]);

  const skipped = fixture({
    ensureDesktopInstallPlugin: () => ({ ok: true, overlayFile: installOverlay }),
    ensureSessionSearchOverlay: async () => ({ ok: true, overlayFile: searchOverlay }),
  });
  skipped.controller.writePluginSkip(new Error('recovery'));
  await skipped.controller.start();
  assert.equal(skipped.dsh.startOptions[0].skipUserPlugins, true);
  assert.deepEqual(skipped.dsh.startOptions[0].patchFiles, [installOverlay]);
});

test('a failed session-search ensure never contributes a stale overlay path', async () => {
  const installOverlay = 'C:/profiles/web/desktop-plugins/install-dsh-plugin/desktop-install.patch.yml';
  const f = fixture({
    ensureDesktopInstallPlugin: () => ({ ok: true, overlayFile: installOverlay }),
    ensureSessionSearchOverlay: async () => ({ ok: false, error: 'missing-home', overlayFile: 'C:/stale.yml' }),
  });
  await f.controller.start();
  assert.deepEqual(f.dsh.startOptions[0].patchFiles, [installOverlay]);
});

test('dsh-im, usage-panel, market, and remote overlays ride --patch on full and skip starts', async () => {
  const installOverlay = 'C:/profiles/web/desktop-plugins/install-dsh-plugin/desktop-install.patch.yml';
  const usageOverlay = 'C:/profiles/web/desktop-plugins/dsh-usage-panel/desktop-usage-panel.patch.yml';
  const imOverlay = 'C:/profiles/web/desktop-plugins/dsh-im/desktop-dsh-im.patch.yml';
  const marketOverlay = 'C:/profiles/web/desktop-plugins/dsh-market/desktop-dsh-market.patch.yml';
  const remoteOverlay = 'C:/profiles/web/desktop-plugins/dsh-remote/desktop-dsh-remote.patch.yml';
  const f = fixture({
    ensureDesktopInstallPlugin: () => ({ ok: true, overlayFile: installOverlay }),
    ensureUsagePanelPlugin: async () => ({ ok: true, added: false, overlayFile: usageOverlay }),
    ensureDshImPlugin: async (options) => {
      assert.deepEqual(options, { enabled: true });
      return { ok: true, added: false, overlayFile: imOverlay };
    },
    ensureDesktopMarket: async () => ({ ok: true, added: false, overlayFile: marketOverlay }),
    ensureDshRemotePlugin: async (options) => {
      assert.deepEqual(options, { enabled: true });
      return { ok: true, added: false, overlayFile: remoteOverlay };
    },
  });
  await f.controller.start();
  assert.deepEqual(f.dsh.startOptions[0].patchFiles, [installOverlay, usageOverlay, imOverlay, marketOverlay, remoteOverlay]);

  const skipped = fixture({
    ensureDesktopInstallPlugin: () => ({ ok: true, overlayFile: installOverlay }),
    ensureUsagePanelPlugin: async () => ({ ok: true, added: false, overlayFile: usageOverlay }),
    ensureDshImPlugin: async (options) => {
      assert.deepEqual(options, { enabled: true });
      return { ok: true, added: false, overlayFile: imOverlay };
    },
    ensureDesktopMarket: async () => ({ ok: true, added: false, overlayFile: marketOverlay }),
    ensureDshRemotePlugin: async (options) => {
      assert.deepEqual(options, { enabled: true });
      return { ok: true, added: false, overlayFile: remoteOverlay };
    },
  });
  skipped.controller.writePluginSkip(new Error('recovery'));
  await skipped.controller.start();
  assert.equal(skipped.dsh.startOptions[0].skipUserPlugins, true);
  assert.deepEqual(skipped.dsh.startOptions[0].patchFiles, [installOverlay, usageOverlay, imOverlay, marketOverlay, remoteOverlay]);
});

test('dsh-im can be disabled through the built-in feature toggle', async () => {
  const imOverlay = 'C:/profiles/web/desktop-plugins/dsh-im/desktop-dsh-im.patch.yml';
  let args;
  const f = fixture({
    initialConfig: { dshImEnabled: false },
    ensureDshImPlugin: async (options) => {
      args = options;
      return { ok: true, added: false, disabled: true };
    },
  });
  await f.controller.start();
  assert.deepEqual(args, { enabled: false });
  assert.equal(f.dsh.startCalls, 1);
  assert.ok(!f.dsh.startOptions[0].patchFiles.includes(imOverlay));
  assert.ok(f.dsh.logs.some((line) => /dsh-im 已按设置关闭/.test(line)));
});

test('a skip-user-plugins start drops dsh-im when the failure evidence names it', async () => {
  const imOverlay = 'C:/profiles/web/desktop-plugins/dsh-im/desktop-dsh-im.patch.yml';
  let args;
  const f = fixture({
    ensureDshImPlugin: async (options) => {
      args = options;
      return { ok: true, added: false, disabled: true };
    },
  });
  f.controller.writePluginSkip(new Error('failed to apply loader entry xmanrui-dsh-im (@xmanrui/dsh-im)'));
  await f.controller.start();
  assert.equal(f.dsh.startOptions[0].skipUserPlugins, true);
  assert.deepEqual(args, { enabled: false });
  assert.ok(!f.dsh.startOptions[0].patchFiles.includes(imOverlay));
  assert.deepEqual(f.controller.skippedBuiltins, [
    { label: '消息渠道（dsh-im）', error: '启动失败证据指向 dsh-im' },
  ]);
});

test('a skip-user-plugins start keeps dsh-im when the failure names a user plugin', async () => {
  const imOverlay = 'C:/profiles/web/desktop-plugins/dsh-im/desktop-dsh-im.patch.yml';
  let args;
  const f = fixture({
    ensureDshImPlugin: async (options) => {
      args = options;
      return { ok: true, added: false, overlayFile: imOverlay };
    },
  });
  f.controller.writePluginSkip(new Error("cannot find package 'some-user-plugin'"));
  await f.controller.start();
  assert.equal(f.dsh.startOptions[0].skipUserPlugins, true);
  assert.deepEqual(args, { enabled: true });
  assert.ok(f.dsh.startOptions[0].patchFiles.includes(imOverlay));
  assert.equal(f.controller.skippedBuiltins.length, 0);
});

test('pad overlay loads by default on both normal and recovery starts', async () => {
  for (const skip of [false, true]) {
    const overlayFile = 'C:/profiles/web/desktop-plugins/dsh-pad/desktop-dsh-pad.patch.yml';
    const f = fixture({ ensureDshPadPlugin: async () => ({ ok: true, overlayFile }) });
    if (skip) f.controller.writePluginSkip(new Error('recovery'));
    await f.controller.start();
    assert.equal(f.dsh.startOptions[0].skipUserPlugins, skip);
    assert.equal(f.dsh.startOptions[0].defaultPatchFile, overlayFile);
    assert.equal(f.dsh.startOptions[0].patchFiles.includes(overlayFile), false);
  }
});

test('remote workspace can be disabled without mounting its overlay', async () => {
  const remoteOverlay = 'C:/profiles/web/desktop-plugins/dsh-remote/desktop-dsh-remote.patch.yml';
  let args;
  const f = fixture({
    initialConfig: { remoteWorkspaceEnabled: false },
    ensureDshRemotePlugin: async (options) => {
      args = options;
      return { ok: true, added: false, disabled: true };
    },
  });
  await f.controller.start();
  assert.deepEqual(args, { enabled: false });
  assert.equal(f.dsh.startCalls, 1);
  assert.ok(!f.dsh.startOptions[0].patchFiles.includes(remoteOverlay));
  assert.ok(f.dsh.logs.some((line) => /dsh-remote 已按设置关闭/.test(line)));
});

test('external ACP agents overlay stays off by default and mounts when acpAgentsEnabled is true', async () => {
  const acpOverlay = 'C:/profiles/web/desktop-plugins/dsh-acp-agents/desktop-dsh-acp-agents.patch.yml';
  const calls = [];
  const offFixture = fixture({
    ensureDesktopAcpAgents: (options) => {
      calls.push(options);
      return options?.enabled ? { ok: true, added: true, overlayFile: acpOverlay } : { ok: true, added: false, disabled: true };
    },
  });
  await offFixture.controller.start();
  assert.deepEqual(calls, [{ enabled: false }]);
  assert.ok(!offFixture.dsh.startOptions[0].patchFiles.includes(acpOverlay));
  assert.ok(offFixture.dsh.logs.some((line) => /外部 ACP 智能体插件已按设置关闭/.test(line)));

  calls.length = 0;
  const onFixture = fixture({
    initialConfig: { acpAgentsEnabled: true },
    ensureDesktopAcpAgents: (options) => {
      calls.push(options);
      return options?.enabled ? { ok: true, added: true, overlayFile: acpOverlay } : { ok: true, added: false, disabled: true };
    },
  });
  await onFixture.controller.start();
  assert.deepEqual(calls, [{ enabled: true }]);
  assert.ok(onFixture.dsh.startOptions[0].patchFiles.includes(acpOverlay));
  assert.ok(onFixture.dsh.logs.some((line) => /已接入外部 ACP 智能体插件/.test(line)));
});

test('remote workspace is ensured before disabled bundles and Harness spawn', async () => {
  const events = [];
  const remoteOverlay = 'C:/profiles/web/desktop-plugins/dsh-remote/desktop-dsh-remote.patch.yml';
  const f = fixture({
    ensureDshRemotePlugin: async () => {
      events.push('remote');
      return { ok: true, overlayFile: remoteOverlay };
    },
    applyDisabledBundles: () => {
      events.push('disabled-bundles');
      return { ok: true, changed: false };
    },
  });
  const start = f.dsh.start.bind(f.dsh);
  f.dsh.start = async (options) => {
    events.push('start');
    return start(options);
  };
  await f.controller.start();
  assert.ok(events.indexOf('remote') >= 0);
  assert.ok(events.indexOf('remote') < events.indexOf('disabled-bundles'));
  assert.ok(events.indexOf('disabled-bundles') < events.indexOf('start'));
  assert.ok(f.dsh.startOptions[0].patchFiles.includes(remoteOverlay));
});

test('desktop cloud plugin (dsh-cloud) overlay rides --patch on full and skip starts before disabled bundles', async () => {
  const events = [];
  const cloudOverlay = 'C:/profiles/web/desktop-plugins/dsh-cloud/desktop-dsh-cloud.patch.yml';
  for (const skipUserPlugins of [false, true]) {
    events.length = 0;
    const seenOpts = [];
    const f = fixture({
      ensureDshCloudPlugin: async (opts) => {
        events.push('cloud');
        seenOpts.push(opts);
        return { ok: true, added: true, overlayFile: cloudOverlay };
      },
      applyDisabledBundles: () => {
        events.push('disabled-bundles');
        return { ok: true, changed: false };
      },
    });
    if (skipUserPlugins) f.controller.writePluginSkip(new Error('recovery'));
    await f.controller.start();
    assert.ok(events.indexOf('cloud') >= 0);
    assert.ok(events.indexOf('cloud') < events.indexOf('disabled-bundles'));
    assert.equal(seenOpts[0].skipUserPlugins, skipUserPlugins);
    assert.ok(f.dsh.startOptions[0].patchFiles.includes(cloudOverlay));
  }
});

test('skip start without a desktop-owned overlay passes no patch files', async () => {
  const f = fixture({
    ensureDesktopInstallPlugin: () => ({ ok: true, patchFile: 'C:/profiles/web/cordis.patch.yml' }),
  });
  f.controller.writePluginSkip(new Error('recovery'));
  await f.controller.start();
  assert.equal(f.dsh.startOptions[0].skipUserPlugins, true);
  assert.deepEqual(f.dsh.startOptions[0].patchFiles, []);
});

test('sticky plugin recovery retains skip mode on restart and clears it only after full retry stops the old Harness', async () => {
  const f2 = fixture({
    appVersion: '1.2.3',
    initialConfig: {
      pluginRecovery: {
        skipUserPlugins: true,
        reason: 'plugin tree failed',
        at: '2026-08-18T00:00:00.000Z',
        appVersion: '1.2.3',
      },
    },
  });
  await f2.controller.start();
  assert.equal(f2.dsh.startOptions[0].skipUserPlugins, true);
  await f2.controller.restart();
  assert.equal(f2.dsh.startOptions.at(-1).skipUserPlugins, true);
  const marker = f2.controller.snapshot().pluginRecovery;
  let releaseStop;
  const stopped = new Promise((resolve) => { releaseStop = resolve; });
  f2.dsh.stop = async () => { await stopped; f2.dsh.setState('idle'); };
  const retry = f2.controller.retryFullPlugins();
  await settle();
  assert.deepEqual(f2.controller.snapshot().pluginRecovery, marker);
  assert.deepEqual(f2.controller.loadConfig().pluginRecovery, marker);
  assert.equal(f2.dsh.startCalls, 2);
  releaseStop();
  await retry;
  assert.deepEqual(f2.dsh.startOptions.map(options => options.skipUserPlugins), [true, true, false]);
  assert.equal(f2.dsh.startOptions.at(-1).skipUserPlugins, false);
  assert.equal(f2.controller.snapshot().pluginRecovery.skipUserPlugins, false);
  assert.equal(f2.controller.loadConfig().pluginRecovery.skipUserPlugins, false);
});

test('sticky plugin recovery survives full retry when the old Harness stop fails', async () => {
  const f = fixture();
  f.controller.writePluginSkip(new Error('plugin import failed'));
  await f.controller.start();
  const marker = f.controller.snapshot().pluginRecovery;
  f.dsh.stop = async () => { throw new Error('old Harness stop failed'); };

  await assert.rejects(f.controller.retryFullPlugins(), { message: 'old Harness stop failed' });

  assert.deepEqual(f.controller.snapshot().pluginRecovery, marker);
  assert.deepEqual(f.controller.loadConfig().pluginRecovery, marker);
  assert.equal(f.dsh.startCalls, 1);
  assert.equal(f.dsh.startOptions[0].skipUserPlugins, true);
});

test('sticky plugin recovery survives full retry cancelled while the old Harness stops', async () => {
  const f = fixture();
  f.controller.writePluginSkip(new Error('plugin import failed'));
  await f.controller.start();
  const marker = f.controller.snapshot().pluginRecovery;
  let releaseStop;
  const stopped = new Promise((resolve) => { releaseStop = resolve; });
  f.dsh.stop = async () => { await stopped; f.dsh.setState('idle'); };
  const retry = f.controller.retryFullPlugins();
  const rejected = assert.rejects(retry, { code: 'HARNESS_OPERATION_CANCELLED' });
  await settle();
  const cancel = f.controller.stopDesktop();
  releaseStop();
  await Promise.all([rejected, cancel]);

  assert.deepEqual(f.controller.snapshot().pluginRecovery, marker);
  assert.deepEqual(f.controller.loadConfig().pluginRecovery, marker);
  assert.equal(f.dsh.startCalls, 1);
  assert.equal(f.dsh.startOptions[0].skipUserPlugins, true);
});

test('runtime crash returns to boot, disconnects Remote, and schedules one restart', async () => {
  const f = fixture();
  await f.controller.start();
  f.events.length = 0;
  f.dsh.crash();
  await settle();

  assert.equal(f.window.url, 'file:///boot.html');
  assert.equal(f.remote.syncCalls, 2);
  assert.equal(f.controller.snapshot().recovery.status, 'scheduled');
  assert.equal(f.controller.snapshot().recovery.attempt, 1);
  assert.equal(f.controller.snapshot().recovery.nextRetryAt, f.clock.time + 1000);
  assert.equal(f.clock.timers.size, 1);
  assert.ok(f.events.indexOf('remote:sync') >= 0);
  assert.ok(f.events.indexOf('boot') >= 0);
});

test('runtime crash during aborted Harness navigation preserves the runtime failure', async () => {
  let rejectNavigation;
  const aborted = Object.assign(new Error('net::ERR_ABORTED'), { code: 'ERR_ABORTED' });
  const f = fixture({
    showHarness: async () => new Promise((_resolve, reject) => {
      rejectNavigation = reject;
    }),
  });
  const start = f.controller.start();
  await settle();
  f.dsh.crash('crashed while loading');
  rejectNavigation(aborted);
  await assert.rejects(start, { code: 'HARNESS_OPERATION_CANCELLED' });
  await settle();

  assert.equal(f.controller.snapshot().failure.phase, 'runtime');
  assert.equal(f.controller.snapshot().failure.message, 'crashed while loading');
  assert.equal(f.controller.snapshot().recovery.status, 'scheduled');
  assert.equal(f.window.url, 'file:///boot.html');
});

test('automatic recovery uses exponential delays and exhausts the configured budget', async () => {
  const f = fixture();
  await f.controller.start();
  f.dsh.startResults.push(new Error('first failed'), new Error('second failed'), new Error('third failed'));
  f.dsh.crash();
  await settle();

  assert.equal(f.controller.snapshot().recovery.nextRetryAt - f.clock.time, 1000);
  await f.clock.tick(1000);
  assert.equal(f.controller.snapshot().recovery.status, 'scheduled');
  assert.equal(f.controller.snapshot().recovery.attempt, 2);
  assert.equal(f.controller.snapshot().recovery.nextRetryAt - f.clock.time, 2000);

  await f.clock.tick(2000);
  assert.equal(f.controller.snapshot().recovery.attempt, 3);
  assert.equal(f.controller.snapshot().recovery.nextRetryAt - f.clock.time, 4000);

  await f.clock.tick(4000);
  assert.equal(f.controller.snapshot().recovery.status, 'exhausted');
  assert.equal(f.controller.snapshot().recovery.attempt, 3);
  assert.equal(f.clock.timers.size, 0);
});

test('successful recovery retains the crash budget until the stable window completes', async () => {
  const f = fixture();
  await f.controller.start();
  f.dsh.crash();
  await settle();
  await f.clock.tick(1000);

  assert.equal(f.controller.snapshot().recovery.status, 'monitoring');
  assert.equal(f.controller.snapshot().recovery.attempt, 1);
  assert.equal(f.dsh.state, 'ready');
  await f.clock.tick(59_999);
  assert.equal(f.controller.snapshot().recovery.status, 'monitoring');
  await f.clock.tick(1);
  assert.equal(f.controller.snapshot().recovery.status, 'inactive');
  assert.equal(f.controller.snapshot().recovery.attempt, 0);
});

test('a second crash during monitoring consumes the next attempt', async () => {
  const f = fixture();
  await f.controller.start();
  f.dsh.crash();
  await settle();
  await f.clock.tick(1000);
  f.dsh.crash('again');
  await settle();

  assert.equal(f.controller.snapshot().recovery.status, 'scheduled');
  assert.equal(f.controller.snapshot().recovery.attempt, 2);
  assert.equal(f.controller.snapshot().recovery.nextRetryAt - f.clock.time, 2000);
  assert.equal(f.clock.timers.size, 1);
});

test('cancel and manual restart prevent the scheduled timer from starting another process', async () => {
  const f = fixture();
  await f.controller.start();
  f.dsh.crash();
  await settle();
  const startsBefore = f.dsh.startCalls;
  f.controller.cancelRecovery();
  await f.clock.tick(5000);
  assert.equal(f.dsh.startCalls, startsBefore);
  assert.equal(f.controller.snapshot().recovery.status, 'cancelled');

  await f.controller.restart();
  assert.equal(f.dsh.startCalls, startsBefore + 1);
  assert.equal(f.controller.snapshot().recovery.status, 'inactive');
});

test('restart shows recovery before waiting for the old Harness to stop', async () => {
  const f = fixture();
  await f.controller.start();
  let releaseStop;
  const stopped = new Promise((resolve) => { releaseStop = resolve; });
  f.dsh.stop = async () => { await stopped; f.dsh.setState('idle'); };
  const restart = f.controller.restart();
  await settle();
  const visibleWhileStopping = f.window.url;
  releaseStop();
  await restart;
  assert.equal(visibleWhileStopping, 'file:///boot.html', 'settings must not remain stranded while the backend stops');
});

test('stopDesktop cancels scheduled recovery and stops the kernel', async () => {
  const f = fixture();
  await f.controller.start();
  f.dsh.crash();
  await settle();
  const startsBefore = f.dsh.startCalls;
  await f.controller.stopDesktop();
  await f.clock.tick(5000);
  assert.equal(f.dsh.startCalls, startsBefore);
  assert.equal(f.dsh.stopCalls, 1);
  assert.equal(f.dsh.state, 'idle');
  assert.equal(f.controller.snapshot().recovery.status, 'cancelled');
  assert.equal(f.controller.snapshot().recovery.reason, 'user-stop');
});

test('manual restart invalidates a recovery task that is still waiting for boot navigation', async () => {
  let releaseOldNavigation;
  let bootCalls = 0;
  const f = fixture({
    showBoot: async () => {
      bootCalls += 1;
      if (bootCalls === 1) {
        await new Promise((resolve) => {
          releaseOldNavigation = resolve;
        });
      }
    },
  });
  f.window.url = 'http://127.0.0.1:3080';
  f.dsh.state = 'ready';
  f.dsh.baseUrl = f.window.url;
  f.dsh.crash();
  await settle();

  const restart = f.controller.restart();
  releaseOldNavigation();
  await restart;
  await settle();

  assert.equal(f.controller.snapshot().recovery.status, 'inactive');
  assert.equal(f.clock.timers.size, 0);
  assert.equal(f.dsh.state, 'ready');
});

test('manual restart waits for an already-pending boot navigation before revealing Harness', async () => {
  const order = [];
  let bootCalls = 0;
  let markFirstBootStarted;
  let releaseFirstBoot;
  const firstBootStarted = new Promise((resolve) => {
    markFirstBootStarted = resolve;
  });
  const firstBoot = new Promise((resolve) => {
    releaseFirstBoot = resolve;
  });
  let f;
  f = fixture({
    showBoot: async () => {
      const call = ++bootCalls;
      order.push(`boot:${call}:start`);
      if (call === 1) {
        markFirstBootStarted();
        await firstBoot;
      }
      order.push(`boot:${call}:done`);
    },
    showHarness: async (url) => {
      f.window.url = url;
      order.push('harness');
    },
  });
  f.window.url = 'http://127.0.0.1:3080';
  f.dsh.state = 'ready';
  f.dsh.baseUrl = f.window.url;
  f.dsh.crash('runtime before manual restart');
  await firstBootStarted;
  await settle();

  const oldRecovery = f.controller.recoveryTask;
  assert.ok(oldRecovery, 'runtime recovery should be waiting on the deferred boot navigation');
  let restartSettled = false;
  const restart = f.controller.restart().then(() => {
    restartSettled = true;
  });
  await settle();
  const blockedBeforeRelease = !restartSettled && !order.includes('harness');

  releaseFirstBoot();
  await restart;
  await oldRecovery;

  assert.equal(blockedBeforeRelease, true, `restart ordering before release: ${JSON.stringify(order)}`);
  const bootDone = order.indexOf('boot:1:done');
  const harness = order.indexOf('harness');
  assert.ok(bootDone >= 0 && harness > bootDone, `unexpected restart ordering: ${JSON.stringify(order)}`);
  assert.equal(f.controller.snapshot().recovery.status, 'inactive');
  assert.equal(f.clock.timers.size, 0, 'the stale recovery generation must not schedule a new failure');
  assert.equal(f.dsh.failure, null);
  assert.equal(f.dsh.state, 'ready');
});

test('restart during startup cancels the old operation and starts a fresh generation', async () => {
  let releaseStart;
  const f = fixture();
  const originalStart = f.dsh.start.bind(f.dsh);
  let first = true;
  f.dsh.start = async () => {
    if (first) {
      first = false;
      f.dsh.startCalls += 1;
      await new Promise((resolve) => {
        releaseStart = resolve;
      });
      const error = new Error('cancelled');
      error.code = 'DSH_CANCELLED';
      throw error;
    }
    return originalStart();
  };

  const initial = f.controller.start();
  await settle();
  const restart = f.controller.restart();
  releaseStart();
  await assert.rejects(initial, { code: 'DSH_CANCELLED' });
  await restart;

  assert.equal(f.dsh.startCalls, 2);
  assert.equal(f.dsh.state, 'ready');
  assert.equal(f.window.url, 'http://127.0.0.1:3080');
});

test('concurrent manual restarts await then start a fresh operation', async () => {
  const f = fixture();
  await f.controller.start();
  const first = f.controller.restart();
  const second = f.controller.restart();
  assert.notEqual(first, second);
  await Promise.all([first, second]);
  // initial start + first restart + second restart after awaiting the first
  assert.equal(f.dsh.startCalls, 3);
  assert.equal(f.dsh.stopCalls, 2);
});

test('second restart after in-flight restart re-reads skipUserPlugins', async () => {
  let releaseFirstStart;
  const f = fixture();
  await f.controller.start();

  const originalStart = f.dsh.start.bind(f.dsh);
  let gateNext = false;
  f.dsh.start = async (options) => {
    f.dsh.startOptions.push(options);
    if (gateNext) {
      gateNext = false;
      f.dsh.startCalls += 1;
      await new Promise((resolve) => {
        releaseFirstStart = resolve;
      });
      f.dsh.setState('ready', { baseUrl: 'http://127.0.0.1:3080', error: '', failure: null });
      return 'http://127.0.0.1:3080';
    }
    return originalStart(options);
  };

  f.dsh.startOptions.length = 0;
  f.dsh.startCalls = 0;
  gateNext = true;

  const first = f.controller.restart();
  await settle();
  f.controller.writePluginSkip(new Error('mid-restart-skip'));
  const second = f.controller.restart();
  releaseFirstStart();
  await Promise.all([first, second]);

  assert.equal(f.dsh.startCalls, 2);
  assert.equal(f.dsh.startOptions[0].skipUserPlugins, false);
  assert.equal(f.dsh.startOptions[1].skipUserPlugins, true);
});

test('reload reopens the ready Web UI through showHarness', async () => {
  const f = fixture();
  await f.controller.start();
  f.events.length = 0;
  await f.controller.reload();
  assert.deepEqual(f.events.filter((event) => event.startsWith('harness:') || event.startsWith('reload:')), [
    'harness:http://127.0.0.1:3080',
  ]);
});

test('remote sync failure during start is logged, not fatal', async () => {
  const f = fixture();
  f.remote.sync = async () => { throw new Error('EADDRINUSE :3180'); };
  await f.controller.start();
  assert.ok(f.dsh.logs.some((line) => /手机 Remote 同步失败/.test(line) && /EADDRINUSE/.test(line)));
});

test('shutdown cancels recovery and does not navigate or restart afterward', async () => {
  const f = fixture();
  await f.controller.start();
  f.dsh.crash();
  await settle();
  const startsBefore = f.dsh.startCalls;
  await f.controller.shutdown();
  await f.clock.tick(10_000);

  assert.equal(f.dsh.startCalls, startsBefore);
  assert.equal(f.remote.stopCalls, 1);
  assert.equal(f.clock.timers.size, 0);
});

test('overlapping shutdown calls share the exact completion promise and wait for both stop results', async () => {
  const f = fixture();
  let releaseDsh;
  let releaseRemote;
  const dshStopped = new Promise((resolve) => { releaseDsh = resolve; });
  const remoteStopped = new Promise((resolve) => { releaseRemote = resolve; });
  f.dsh.stop = () => { f.dsh.stopCalls += 1; return dshStopped; };
  f.remote.stopDaemon = () => { f.remote.stopCalls += 1; return remoteStopped; };
  const first = f.controller.shutdown();
  const second = f.controller.shutdown();
  assert.equal(first, second);
  let finished = false;
  first.then(() => { finished = true; });
  await settle();
  assert.equal(f.dsh.stopCalls, 1);
  assert.equal(f.remote.stopCalls, 1);
  releaseDsh();
  await settle();
  assert.equal(finished, false, 'remote stop still owns a live shutdown result');
  releaseRemote();
  await first;
  assert.equal(f.controller.shutdown(), first);
  assert.equal(finished, true);
});

test('shutdown failures propagate to every caller and leave shutdown retry available', async () => {
  const f = fixture();
  const failure = new Error('owned process refused to stop');
  f.dsh.stop = async () => { f.dsh.stopCalls += 1; throw failure; };
  const first = f.controller.shutdown();
  const second = f.controller.shutdown();
  assert.equal(first, second);
  await assert.rejects(first, (error) => error instanceof AggregateError && error.errors.includes(failure));
  await assert.rejects(second, /owned process refused to stop/);
  assert.equal(f.remote.stopCalls, 1, 'one stop failure must not prevent the other backend stopping');
  assert.equal(f.controller.shuttingDown, false);
  f.dsh.stop = async () => { f.dsh.stopCalls += 1; f.dsh.setState('idle'); };
  const retry = f.controller.shutdown();
  assert.notEqual(retry, first);
  await retry;
  assert.equal(f.dsh.stopCalls, 2);
  assert.equal(f.remote.stopCalls, 2);
});

test('shutdown stops backends before unfinished preparation and cancelled preparation never starts late', async (t) => {
  let releaseTarget;
  const target = new Promise((resolve) => { releaseTarget = resolve; });
  const f = fixture({ resolveLaunchTarget: () => target });
  t.after(() => releaseTarget({ port: 3080 }));
  const startup = f.controller.start();
  const cancelled = assert.rejects(startup, { code: 'HARNESS_OPERATION_CANCELLED' });
  await settle();
  assert.equal(f.dsh.startCalls, 0);
  let stopped = false;
  const shutdown = f.controller.shutdown().then(() => { stopped = true; });
  await settle();
  assert.equal(stopped, true, 'pending preparation must not block completed backend cleanup');
  assert.equal(f.dsh.stopCalls, 1);
  assert.equal(f.remote.stopCalls, 1);
  releaseTarget({ port: 3080 });
  await Promise.all([shutdown, cancelled]);
  assert.equal(f.dsh.startCalls, 0);
  assert.equal(f.remote.syncCalls, 0);
  assert.equal(f.events.some((event) => event.startsWith('harness:')), false);
});

test('a cancelled old operation stays invalid after failed quit reopens admission for a new start', async (t) => {
  let releaseTarget;
  const oldTarget = new Promise((resolve) => { releaseTarget = resolve; });
  let targetCalls = 0;
  const f = fixture({ resolveLaunchTarget: () => ++targetCalls === 1 ? oldTarget : Promise.resolve({ port: 3080 }) });
  t.after(() => releaseTarget({ port: 3080 }));
  const oldStart = f.controller.start();
  const cancelled = assert.rejects(oldStart, { code: 'HARNESS_OPERATION_CANCELLED' });
  await settle();
  f.dsh.stop = async () => { f.dsh.stopCalls += 1; throw new Error('stop refused'); };
  await assert.rejects(f.controller.shutdown(), /stop refused/);
  assert.equal(f.controller.shuttingDown, false);
  const freshStart = f.controller.start();
  releaseTarget({ port: 3080 });
  await Promise.all([freshStart, cancelled]);
  assert.equal(f.dsh.startCalls, 1, 'only the new admitted operation may start a backend');
  assert.equal(f.remote.syncCalls, 1);
  assert.equal(f.events.filter((event) => event.startsWith('harness:')).length, 1);
});

test('a restart queued before failed shutdown cannot become a fresh operation afterward', async (t) => {
  let releaseTarget;
  const oldTarget = new Promise((resolve) => { releaseTarget = resolve; });
  let targetCalls = 0;
  const f = fixture({ resolveLaunchTarget: () => ++targetCalls === 2 ? oldTarget : Promise.resolve({ port: 3080 }) });
  t.after(() => releaseTarget({ port: 3080 }));
  await f.controller.start();
  const first = f.controller.restart();
  const firstCancelled = assert.rejects(first, { code: 'HARNESS_OPERATION_CANCELLED' });
  await settle();
  assert.equal(targetCalls, 2, 'the first restart must be waiting in actual preparation');
  const queued = f.controller.restart();
  const queuedCancelled = assert.rejects(queued, { code: 'HARNESS_OPERATION_CANCELLED' });
  f.dsh.stop = async () => { f.dsh.stopCalls += 1; throw new Error('stop refused'); };
  await assert.rejects(f.controller.shutdown(), /stop refused/);
  assert.equal(f.controller.shuttingDown, false);
  releaseTarget({ port: 3080 });
  await Promise.all([firstCancelled, queuedCancelled]);
  assert.equal(f.dsh.startCalls, 1, 'neither old restart may launch after quit was cancelled');
  assert.equal(f.remote.syncCalls, 1);
});

test('cancelling quit after a completed backend stop permits an explicit new start', async () => {
  const f = fixture();
  await f.controller.start();
  await f.controller.shutdown();
  f.controller.cancelShutdown();
  await f.controller.start();
  assert.equal(f.dsh.startCalls, 2);
  assert.equal(f.dsh.state, 'ready');
  assert.equal(f.controller.shuttingDown, false);
});

test('a shutdown completing after quit cancellation keeps the shell able to start again', async () => {
  const f = fixture();
  await f.controller.start();
  let finishStop;
  f.dsh.stop = () => new Promise(resolve => { finishStop = () => { f.dsh.setState('idle'); resolve(); }; });
  const old = f.controller.shutdown();
  await settle();
  f.controller.cancelShutdown();
  finishStop();
  await old;
  await f.controller.start();
  assert.equal(f.dsh.startCalls, 2);
  assert.equal(f.dsh.state, 'ready');
  assert.equal(f.controller.snapshot().state, 'ready');
});

test('an old cancelled shutdown rejection cannot reopen a newer shutdown', async () => {
  const f = fixture();
  const stops = [];
  f.dsh.stop = () => new Promise((resolve, reject) => { stops.push({ resolve, reject }); });
  const old = f.controller.shutdown();
  const oldRejected = assert.rejects(old, /old stop refused/);
  await settle();
  f.controller.cancelShutdown();
  const current = f.controller.shutdown();
  await settle();
  stops[0].reject(new Error('old stop refused'));
  await oldRejected;
  assert.equal(f.controller.shuttingDown, true);
  assert.equal(f.controller.shutdown(), current);
  stops[1].resolve();
  await current;
});

test('disabling auto restart cancels a pending recovery immediately', async () => {
  const f = fixture();
  await f.controller.start();
  f.dsh.crash();
  await settle();
  f.setConfig({ harnessAutoRestart: false });
  f.controller.refreshPolicy();

  assert.equal(f.controller.snapshot().recovery.status, 'cancelled');
  assert.equal(f.controller.snapshot().recovery.reason, 'disabled');
  assert.equal(f.clock.timers.size, 0);
});

test('dsh log lines are batched into one shell:log send per flush window', async () => {
  const sends = [];
  const flushTimers = new Map();
  let nextTimerId = 1;
  const pendingFlush = [];
  const f = fixture({
    sendToBoot: (channel, payload) => sends.push({ channel, payload }),
    setLogTimer: (fn) => {
      const id = nextTimerId++;
      flushTimers.set(id, fn);
      pendingFlush.push(fn);
      return id;
    },
    clearLogTimer: (id) => {
      flushTimers.delete(id);
    },
  });
  const flush = () => pendingFlush.splice(0).forEach((fn) => fn());
  f.dsh.log('one');
  f.dsh.log('two');
  f.dsh.log('three');
  assert.equal(sends.filter((row) => row.channel === 'shell:log').length, 0);
  flush();
  const logs = sends.filter((row) => row.channel === 'shell:log');
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0].payload, ['[app] one', '[app] two', '[app] three']);
  f.dsh.log('late');
  flush();
  assert.deepEqual(sends.filter((row) => row.channel === 'shell:log').map((row) => row.payload).flat(),
    ['[app] one', '[app] two', '[app] three', '[app] late']);
});

test('a start reads one config snapshot for port, toggles, and dsh options', async () => {
  const revisions = [];
  let configRevision = 7;
  let currentConfig = {
    workspace: 'C:/workspace',
    harnessAutoRestart: true,
    harnessRestartMaxAttempts: 3,
    harnessRestartBaseDelayMs: 1000,
    openDevTools: false,
    whaleAssistantEnabled: true,
    disabledPlugins: ['a'],
  };
  const f = fixture({
    loadConfig: () => currentConfig,
    readConfigSnapshot: () => {
      revisions.push(configRevision);
      return { config: { ...currentConfig }, revision: configRevision };
    },
    currentConfigRevision: () => configRevision,
    resolveLaunchTarget: async (snapshot) => ({ port: 3100, configRevision: snapshot.revision }),
    ensureDshWhalePlugin: async (options) => {
      // The built-in toggle must come from the snapshot, not a fresh config read.
      assert.equal(options.enabled, true);
      return { ok: true, overlayFile: 'C:/overlay/whale.yml' };
    },
    applyDisabledBundles: (disabled) => {
      assert.deepEqual(disabled, ['a']);
      return { ok: true, changed: false };
    },
  });
  await f.controller.start();
  assert.equal(revisions.length, 1, 'one snapshot read when nothing changes mid-start');
  assert.equal(f.dsh.startOptions[0].port, 3100);
  assert.equal(f.dsh.startOptions[0].configSnapshot.whaleAssistantEnabled, true);
});

test('a config save during port resolution re-reads instead of mixing two versions', async () => {
  let configRevision = 1;
  let currentConfig = {
    workspace: 'C:/workspace',
    harnessAutoRestart: true,
    harnessRestartMaxAttempts: 3,
    harnessRestartBaseDelayMs: 1000,
    openDevTools: false,
    whaleAssistantEnabled: false,
  };
  const f = fixture({
    loadConfig: () => currentConfig,
    readConfigSnapshot: () => ({ config: { ...currentConfig }, revision: configRevision }),
    currentConfigRevision: () => configRevision,
    resolveLaunchTarget: async (snapshot) => {
      if (snapshot.revision === 1) {
        // A Settings save lands while the port is being resolved.
        configRevision = 2;
        currentConfig = { ...currentConfig, whaleAssistantEnabled: true };
      }
      return { port: 3080, configRevision: snapshot.revision };
    },
  });
  await f.controller.start();
  // The start must use the post-save snapshot, never a mix of the two.
  assert.equal(f.dsh.startOptions[0].configSnapshot.whaleAssistantEnabled, true);
});

test('workspace registration uses the start config snapshot, not a mid-start save', async () => {
  const registered = [];
  let currentConfig = {
    workspace: 'C:/workspace',
    harnessAutoRestart: true,
    harnessRestartMaxAttempts: 3,
    harnessRestartBaseDelayMs: 1000,
    openDevTools: false,
  };
  const f = fixture({
    loadConfig: () => currentConfig,
    ensureWorkspace: async (_url, workspace) => { registered.push(workspace); },
    ensureTaskControlPlugin: async () => {
      // A Settings save lands after the snapshot was taken but before the
      // spawned harness comes up and the workspace is registered.
      currentConfig = { ...currentConfig, workspace: 'C:/other-workspace' };
      return { ok: true };
    },
  });
  await f.controller.start();
  assert.deepEqual(registered, ['C:/workspace']);
  await f.controller.shutdown();
});

test('an IM loader failure automatically recovers without its overlay and restores it on a full retry', async () => {
  const overlayFile = '/profile/desktop-plugins/dsh-im/desktop-dsh-im.patch.yml';
  const calls = [];
  const f = fixture({
    ensureDshImPlugin: async ({ enabled }) => {
      calls.push(enabled);
      return enabled ? { ok: true, overlayFile } : { ok: true, disabled: true };
    },
  });
  f.dsh.startResults.push(new Error('failed to apply loader entry xmanrui-dsh-im (@xmanrui/dsh-im)'));
  await f.controller.start();
  assert.deepEqual(calls, [true, false]);
  assert.ok(f.dsh.startOptions[0].patchFiles.includes(overlayFile));
  assert.ok(!f.dsh.startOptions[1].patchFiles.includes(overlayFile));
  assert.equal(f.dsh.startOptions[1].skipUserPlugins, true);
  assert.equal(f.controller.skippedBuiltins[0].label, '消息渠道（dsh-im）');
  await f.controller.retryFullPlugins();
  assert.deepEqual(calls, [true, false, true]);
  assert.ok(f.dsh.startOptions[2].patchFiles.includes(overlayFile));
});

test('prepareWhalePlugin skips duplicate staging when peersHarnessRoot already matches harnessRoot', async () => {
  const path = require('node:path');
  const fs = require('node:fs');
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-whale-peer-'));
  try {
    const canonical = fs.realpathSync.native(dir);
    const whaleCalls = [];
    const f = fixture({
      ensureDshWhalePlugin: async (opts) => {
        whaleCalls.push(opts);
        return { ok: true, overlayFile: path.join(dir, 'whale.yml'), peersHarnessRoot: canonical };
      },
    });
    await f.controller.start();
    assert.equal(whaleCalls.length, 1);
    const reused = await f.dsh.startOptions[0].prepareWhalePlugin({ harnessRoot: dir });
    assert.equal(whaleCalls.length, 1, 'matching harnessRoot must not restage dsh-whale');
    assert.equal(reused.peersHarnessRoot, canonical);

    const otherDir = path.join(dir, 'other-harness');
    await f.dsh.startOptions[0].prepareWhalePlugin({ harnessRoot: otherDir });
    assert.equal(whaleCalls.length, 2, 'different harnessRoot must restage with explicit harnessRoot');
    assert.equal(whaleCalls[1].harnessRoot, otherDir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('showHarness starts concurrently with ensureWorkspace and start still awaits workspace registration', async () => {
  let releaseWorkspace;
  const workspaceGate = new Promise((resolve) => { releaseWorkspace = resolve; });
  const events = [];
  const f = fixture({
    ensureWorkspace: async () => {
      events.push('workspace:start');
      await workspaceGate;
      events.push('workspace:done');
    },
    showHarness: async (url) => {
      events.push(`harness:${url}`);
      f.window.url = url;
    },
  });
  let settled = false;
  const starting = f.controller.start().then(() => { settled = true; });
  await settle();
  await settle();
  assert.deepEqual(events, ['workspace:start', 'harness:http://127.0.0.1:3080']);
  assert.equal(settled, false, 'start must still await workspace registration before settling');
  releaseWorkspace();
  await starting;
  assert.equal(settled, true);
  assert.deepEqual(events, ['workspace:start', 'harness:http://127.0.0.1:3080', 'workspace:done']);
  await f.controller.shutdown();
});

test('prepareProjectPlugin overlaps staging and skips duplicate staging when peersHarnessRoot matches harnessRoot', async () => {
  const path = require('node:path');
  const fs = require('node:fs');
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-project-peer-'));
  try {
    const canonical = fs.realpathSync.native(dir);
    const projectCalls = [];
    const f = fixture({
      ensureDshProjectPlugin: async (opts) => {
        projectCalls.push(opts);
        return { ok: true, overlayFile: path.join(dir, 'project.yml'), peersHarnessRoot: canonical };
      },
    });
    await f.controller.start();
    assert.equal(projectCalls.length, 1);
    const reused = await f.dsh.startOptions[0].prepareProjectPlugin({ harnessRoot: dir });
    assert.equal(projectCalls.length, 1, 'matching harnessRoot must not restage dsh-project');
    assert.equal(reused.peersHarnessRoot, canonical);

    const otherDir = path.join(dir, 'other-harness');
    await f.dsh.startOptions[0].prepareProjectPlugin({ harnessRoot: otherDir });
    assert.equal(projectCalls.length, 2, 'different harnessRoot must restage with explicit harnessRoot');
    assert.equal(projectCalls[1].harnessRoot, otherDir);
    await f.controller.shutdown();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('clearPluginRecovery skips redundant saveConfig when recovery is already empty', async () => {
  let saves = 0;
  const f = fixture({
    saveConfig: () => { saves += 1; },
  });
  f.controller.clearPluginRecovery();
  assert.equal(saves, 0);

  f.controller.writePluginSkip(new Error('plugin-boom'));
  assert.equal(saves, 1);
  f.controller.clearPluginRecovery();
  assert.equal(saves, 2);
  f.controller.clearPluginRecovery();
  assert.equal(saves, 2);
  await f.controller.shutdown();
});

test('cancellation during runYieldedPrepBatch drains in-flight project and whale staging before rejecting', async () => {
  let releaseProject;
  let releaseWhale;
  let markProjectStarted;
  let markWhaleStarted;
  let markMarketEntered;
  const projectGate = new Promise((resolve) => { releaseProject = resolve; });
  const whaleGate = new Promise((resolve) => { releaseWhale = resolve; });
  const projectStarted = new Promise((resolve) => { markProjectStarted = resolve; });
  const whaleStarted = new Promise((resolve) => { markWhaleStarted = resolve; });
  const marketEntered = new Promise((resolve) => { markMarketEntered = resolve; });

  let projectDone = false;
  let whaleDone = false;
  let cancelPromise = null;

  const f = fixture({
    ensureDshProjectPlugin: async () => {
      markProjectStarted();
      await projectGate;
      projectDone = true;
      return { ok: true, overlayFile: 'C:/project.yml' };
    },
    ensureDshWhalePlugin: async () => {
      markWhaleStarted();
      await whaleGate;
      whaleDone = true;
      return { ok: true, overlayFile: 'C:/whale.yml' };
    },
    ensureDesktopMarket: async () => {
      await Promise.all([projectStarted, whaleStarted]);
      markMarketEntered();
      cancelPromise = f.controller.stopDesktop();
      return { ok: true };
    },
  });

  let startSettled = false;
  let startError = null;
  const starting = f.controller.start().then(
    () => { startSettled = true; },
    (error) => { startError = error; startSettled = true; },
  );

  await marketEntered;
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(startSettled, false, 'cancelled start must not reject while project and whale staging are still in flight');
  assert.equal(projectDone, false);
  assert.equal(whaleDone, false);

  releaseProject();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(projectDone, true);
  assert.equal(startSettled, false, 'cancelled start must still wait for whale staging to settle');

  releaseWhale();
  await starting;
  await cancelPromise;
  assert.equal(whaleDone, true);
  assert.equal(startSettled, true);
  assert.equal(startError?.code, 'HARNESS_OPERATION_CANCELLED');
  await f.controller.shutdown();
});

test('stopDesktop breaks reverse deadlock by calling dsh.stop and remote.stopDaemon immediately with bounded drain', async () => {
  const order = [];
  let releaseStall;
  const f = fixture({
    ensureDesktopMarket: () => new Promise((resolve) => {
      releaseStall = resolve;
    }),
  });
  f.dsh.stop = async () => {
    order.push('dsh.stop');
    f.dsh.setState('idle');
  };
  f.controller.remote = {
    sync: async () => {},
    stopDaemon: async () => { order.push('remote.stopDaemon'); },
  };
  try {
    const started = f.controller.start();
    const startRejected = assert.rejects(started, { code: 'HARNESS_OPERATION_CANCELLED' });
    await settle();
    assert.ok(f.controller.operation, 'start operation is stalled in flight');

    const t0 = Date.now();
    const stopPromise = f.controller.stopDesktop();
    // Both daemon stops fire on the immediate turn before the stalled operation finishes.
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(order, ['dsh.stop', 'remote.stopDaemon']);
    releaseStall();
    await Promise.all([stopPromise, startRejected]);
    assert.ok(Date.now() - t0 < 2000);
    assert.equal(f.controller.operation, null);
    assert.equal(f.controller.restartOperation, null);
  } finally {
    releaseStall?.();
    await f.controller.shutdown();
  }
});
