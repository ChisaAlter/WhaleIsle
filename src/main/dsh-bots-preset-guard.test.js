'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('../../scripts/lib/harness-peer-hook.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const WHALE_LIB = path.join(REPO_ROOT, 'vendor', 'dsh-whale', 'lib');
const BOTS_LIB = path.join(WHALE_LIB, 'bots');
const HARNESS_PACKAGES_DIR = path.join(REPO_ROOT, 'vendor', 'deepseek-harness', 'packages');

function importWhale(relPath) {
  return import(pathToFileURL(path.join(WHALE_LIB, relPath)).href);
}

function importBots(filename) {
  return import(pathToFileURL(path.join(BOTS_LIB, filename)).href);
}

async function withTempDir(prefix, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `whale-preset-guard-${prefix}-`));
  const closers = [];
  const onClose = (cb) => closers.push(cb);
  try {
    return await fn({ root, onClose });
  } finally {
    for (let i = closers.length - 1; i >= 0; i -= 1) {
      try { await closers[i](); } catch { /* Best-effort teardown. */ }
    }
    fs.rmSync(root, { recursive: true, force: true });
    assert.equal(fs.existsSync(root), false, `Temp root leaked: ${root}`);
  }
}

function collectHarnessPackageNames() {
  const names = new Set();
  for (const category of fs.readdirSync(HARNESS_PACKAGES_DIR, { withFileTypes: true })) {
    if (!category.isDirectory()) continue;
    const catDir = path.join(HARNESS_PACKAGES_DIR, category.name);
    for (const pkgDir of fs.readdirSync(catDir, { withFileTypes: true })) {
      if (!pkgDir.isDirectory()) continue;
      const pkgJsonPath = path.join(catDir, pkgDir.name, 'package.json');
      if (!fs.existsSync(pkgJsonPath)) continue;
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
      if (pkg?.name) names.add(pkg.name);
    }
  }
  return names;
}

function flattenPresetPlugins(plugins) {
  const out = [];
  for (const row of plugins ?? []) {
    out.push(row);
    if (row?.group && Array.isArray(row.config)) {
      out.push(...flattenPresetPlugins(row.config));
    }
  }
  return out;
}

test('dsh-bot and dsh-bot-worker presets reference only real Harness packages and gate shell by platform', async () => {
  const preset = await importWhale('preset.js');
  const harnessPackages = collectHarnessPackageNames();
  assert.ok(harnessPackages.size > 20, 'Expected real vendor/deepseek-harness/packages inventory');

  const fakeHome = path.join(os.tmpdir(), 'fake-dsh-home-preset-check');
  const presets = [
    preset.botPresetDefinition(fakeHome, { platform: 'win32' }),
    preset.botWorkerPresetDefinition(fakeHome, { platform: 'win32' }),
    preset.botPresetDefinition(fakeHome, { platform: 'linux' }),
    preset.botWorkerPresetDefinition(fakeHome, { platform: 'linux' }),
  ];

  for (const def of presets) {
    const rows = flattenPresetPlugins(def.plugins);
    for (const row of rows) {
      if (!String(row.name ?? '').startsWith('@deepseek-ai/')) continue;
      const pkgName = row.name.split('/').slice(0, 2).join('/');
      assert.equal(
        harnessPackages.has(pkgName),
        true,
        `Preset "${def.id}" references non-existent Harness package "${row.name}"`,
      );
    }
    assert.equal(rows.some((r) => r.name === '@deepseek-ai/dsh-tool-shell'), false);
    for (const expected of [
      '@deepseek-ai/dsh-tool-bash',
      '@deepseek-ai/dsh-tool-pwsh',
      '@deepseek-ai/dsh-tool-jobs',
      '@deepseek-ai/dsh-tool-web',
      '@deepseek-ai/dsh-tool-todo',
      '@deepseek-ai/dsh-tool-present',
      '@deepseek-ai/dsh-tool-office',
    ]) {
      assert.equal(
        rows.some((r) => r.name === expected),
        true,
        `Preset "${def.id}" must include ${expected}`,
      );
    }
  }

  for (const factory of [preset.botPresetDefinition, preset.botWorkerPresetDefinition]) {
    const winDef = factory(fakeHome, { platform: 'win32' });
    assert.equal(winDef.plugins.find((p) => p.name === '@deepseek-ai/dsh-tool-pwsh').disabled, false);
    assert.equal(winDef.plugins.find((p) => p.name === '@deepseek-ai/dsh-tool-bash').disabled, true);

    const linuxDef = factory(fakeHome, { platform: 'linux' });
    assert.equal(linuxDef.plugins.find((p) => p.name === '@deepseek-ai/dsh-tool-pwsh').disabled, true);
    assert.equal(linuxDef.plugins.find((p) => p.name === '@deepseek-ai/dsh-tool-bash').disabled, false);
  }
});

test('bot skills stay isolated per-bot via dynamic provider without static cross-bot leaks or stale collectCache', async () => {
  const preset = await importWhale('preset.js');
  const { createBotsRuntime } = await importBots('runtime.js');
  const { installBotSkillsProvider } = await importBots('bot-skills-provider.js');
  const { registerBotTools, registerWorkerTools } = await importBots('bot-tools-registry.js');

  await withTempDir('skills', async ({ root, onClose }) => {
    const rt = createBotsRuntime({ ctx: null, dshHome: root, enableSchedulers: false });
    onClose(() => rt.close());

    const botA = await rt.botsService.createBot({ name: 'Alpha', skipKickoff: true });
    const botB = await rt.botsService.createBot({ name: 'Beta', skipKickoff: true });

    // 1. Static preset customSkillDirs stays empty so skill-filesystem never leaks Bot A's skills into Bot B
    for (const def of [preset.botPresetDefinition(root), preset.botWorkerPresetDefinition(root)]) {
      const fsSkills = def.plugins.find((p) => p.id === 'skill-filesystem');
      assert.deepEqual(fsSkills.config.customSkillDirs, []);
    }

    // 2. Preset tool plugins must NOT double-register skills providers (single registration lives in mountBotsIntoHost)
    let skillRegCount = 0;
    const dupCheckCtx = {
      tools: { register: () => () => {}, guard: () => () => {} },
      skills: { registerProvider() { skillRegCount += 1; return () => {}; } },
    };
    const offBot = registerBotTools(dupCheckCtx, { getRuntime: () => rt });
    const offWorker = registerWorkerTools(dupCheckCtx, { getRuntime: () => rt });
    onClose(() => offBot());
    onClose(() => offWorker());
    assert.equal(skillRegCount, 0);

    // 3. Dynamic provider returns complete:false before runtime is ready, then refreshes live without stale cache
    let runtimeReady = false;
    let forcedCalls = 0;
    let registeredProvider = null;
    const fakeCtx = {
      skills: {
        registerProvider(factory) {
          registeredProvider = factory({ signal: new AbortController().signal, invalidate() {} });
          return () => { registeredProvider = null; };
        },
      },
    };
    const dispose = installBotSkillsProvider(
      fakeCtx,
      (hint) => {
        if (hint?.forceForBotPreset) forcedCalls += 1;
        return runtimeReady ? rt : null;
      },
      { home: root },
    );
    onClose(() => dispose());
    assert.ok(registeredProvider);

    // Non-bot workspace returns complete:true and never forces lazy bots.db open
    const nonBotRes = await registeredProvider.list({ cwd: path.join(root, 'ordinary-workspace') });
    assert.deepEqual(nonBotRes, { candidates: [], complete: true });
    assert.equal(forcedCalls, 0);

    // Cold lookup inside bot home before runtime is ready returns complete:false (never poisons collectCache with [])
    const coldRes = await registeredProvider.list({ cwd: botA.bot.homePath });
    assert.deepEqual(coldRes, { candidates: [], complete: false });
    assert.equal(forcedCalls, 1);

    // Runtime becomes ready and Bot A authors a skill + links a project skill -> immediately visible, complete:false
    runtimeReady = true;
    const ownSkillDir = path.join(botA.bot.homePath, 'skills', 'deploy-check');
    fs.mkdirSync(ownSkillDir, { recursive: true });
    fs.writeFileSync(
      path.join(ownSkillDir, 'SKILL.md'),
      '---\nname: deploy-check\ndescription: Verify deployment\n---\nRun smoke tests before deploy.\n',
      'utf8',
    );

    const projDir = path.join(root, 'my-project');
    const projSkillDir = path.join(projDir, 'skills', 'repo-lint');
    fs.mkdirSync(projSkillDir, { recursive: true });
    fs.writeFileSync(
      path.join(projSkillDir, 'SKILL.md'),
      '---\nname: repo-lint\ndescription: Run repo linter\n---\nExecute eslint on changed files.\n',
      'utf8',
    );
    await rt.botsService.updateBot(botA.bot.id, { skillProjects: [projDir] });

    const alphaObs = await registeredProvider.list({ cwd: botA.bot.homePath });
    assert.equal(alphaObs.complete, false);
    assert.deepEqual(alphaObs.candidates.map((s) => s.name).sort(), ['deploy-check', 'repo-lint']);
    const loaded = await registeredProvider.get(alphaObs.candidates.find((s) => s.name === 'deploy-check'));
    assert.equal(loaded.content, 'Run smoke tests before deploy.');

    // Newly written skill shows up on next list() without restart
    const secondSkillDir = path.join(botA.bot.homePath, 'skills', 'release-check');
    fs.mkdirSync(secondSkillDir, { recursive: true });
    fs.writeFileSync(path.join(secondSkillDir, 'SKILL.md'), '---\nname: release-check\ndescription: Check release\n---\nVerify tags.\n', 'utf8');
    const alphaObs2 = await registeredProvider.list({ cwd: botA.bot.homePath });
    assert.deepEqual(alphaObs2.candidates.map((s) => s.name).sort(), ['deploy-check', 'release-check', 'repo-lint']);

    // Bot B stays completely isolated from Bot A
    const betaObs = await registeredProvider.list({ cwd: botB.bot.homePath });
    assert.equal(betaObs.complete, false);
    assert.deepEqual(betaObs.candidates, [], 'Bot A skills must not leak into Bot B');
  });
});

test('unified ctx.tools.guard blocks side-effect tools across read-only, Look Around, and non-owner IM turns', async () => {
  const { createBotsRuntime } = await importBots('runtime.js');
  const { registerBotTools, registerWorkerTools } = await importBots('bot-tools-registry.js');
  const { evaluateBotToolGuard } = await importBots('bot-tools-guard.js');

  await withTempDir('tool-guard', async ({ root, onClose }) => {
    const rt = createBotsRuntime({ ctx: null, dshHome: root, enableSchedulers: false });
    onClose(() => rt.close());

    const created = await rt.botsService.createBot({ name: 'GuardBot', permissionMode: 'workspace-write', skipKickoff: true });
    const bot = created.bot;
    const homeSid = 'bot-home-guard-1';
    rt.botsStore.updateBot(bot.id, { chatSessionId: homeSid });
    rt.botsStore.upsertChat({ sessionId: homeSid, botId: bot.id, kind: 'home', origin: 'home', title: 'Home Chat' });
    const lookSid = 'bot-look-guard-1';
    rt.botsStore.upsertChat({ sessionId: lookSid, botId: bot.id, kind: 'look-around', origin: 'automation', title: 'Look Around' });
    const workerSid = 'bot-worker-guard-1';
    rt.botsStore.upsertChat({ sessionId: workerSid, botId: bot.id, kind: 'worker', origin: 'work', title: 'Worker' });

    const botGuards = [];
    const workerGuards = [];
    const offBot = registerBotTools({ tools: { register: () => () => {}, guard: (fn) => { botGuards.push(fn); return () => {}; } } }, { getRuntime: () => rt });
    const offWorker = registerWorkerTools({ tools: { register: () => () => {}, guard: (fn) => { workerGuards.push(fn); return () => {}; } } }, { getRuntime: () => rt });
    onClose(() => offBot());
    onClose(() => offWorker());
    assert.equal(botGuards.length, 1);
    assert.equal(workerGuards.length, 1);

    const runBotGuard = (exec) => botGuards[0](exec);
    const runWorkerGuard = (exec) => workerGuards[0](exec);
    const makeExec = (sid, name, args = {}, events = null, preset = 'dsh-bot') => ({
      name,
      arguments: args,
      agent: {
        id: sid,
        session: {
          id: sid,
          header: { agentPreset: preset },
          ...(events ? { snapshotEvents: () => events } : {}),
        },
      },
    });

    const sideEffectTools = [
      'pwsh', 'bash', 'write', 'edit', 'apply_patch',
      'pad_test_source', 'pad_create', 'pad_update', 'pad_delete',
      'job_kill', 'schedule_create', 'schedule_edit', 'todo_write', 'office_convert',
      'bot_work_start', 'bot_send', 'bot_reply', 'bot_item_add', 'custom_mcp_mutator',
    ];
    const readOnlyTools = ['read', 'read_image', 'glob', 'grep', 'job_list', 'job_output', 'schedule_list', 'skill', 'web_search', 'pad_list', 'bot_list', 'bot_chats', 'bot_item_list'];

    // 1. workspace-write owner turn allows generic tools
    for (const tool of ['pwsh', 'bash', 'write', 'edit', 'apply_patch', 'pad_test_source', 'read', 'glob']) {
      assert.equal(runBotGuard(makeExec(homeSid, tool)), undefined, `workspace-write owner turn should allow ${tool}`);
    }

    // 2. Host-level guard abstains for non-bot standard sessions
    assert.equal(
      evaluateBotToolGuard(rt, makeExec('std-session-1', 'pwsh', {}, null, 'standard'), { presetScoped: false }),
      undefined,
    );

    // 3. permissionMode === 'read-only' blocks all side-effect tools (on both dsh-bot and dsh-bot-worker) and allows read-only tools
    rt.botsStore.updateBot(bot.id, { permissionMode: 'read-only' });
    for (const tool of sideEffectTools) {
      const botDenial = runBotGuard(makeExec(homeSid, tool));
      assert.equal(botDenial?.info?.code, 'BOT_READ_ONLY_BLOCKED', `read-only bot guard must block ${tool}`);
      const workerDenial = runWorkerGuard(makeExec(workerSid, tool, {}, null, 'dsh-bot-worker'));
      assert.equal(workerDenial?.info?.code, 'BOT_READ_ONLY_BLOCKED', `read-only worker guard must block ${tool}`);
    }
    for (const tool of [...readOnlyTools, 'web_fetch', 'ask_user_question', 'bot_memory_search']) {
      assert.equal(runBotGuard(makeExec(homeSid, tool)), undefined, `read-only must allow ${tool}`);
    }
    assert.equal(runBotGuard(makeExec(homeSid, 'bot_tools_manage', { action: 'list' })), undefined);
    assert.equal(runBotGuard(makeExec(homeSid, 'bot_tools_manage', { action: 'add' }))?.info?.code, 'BOT_READ_ONLY_BLOCKED');
    assert.equal(runBotGuard(makeExec(homeSid, 'bot_crew_adopt', { action: 'list' })), undefined);
    assert.equal(runBotGuard(makeExec(homeSid, 'bot_crew_adopt', { action: 'adopt' }))?.info?.code, 'BOT_READ_ONLY_BLOCKED');
    // Look Around bot_suggest stays permitted even when bot is read-only
    assert.equal(runBotGuard(makeExec(lookSid, 'bot_suggest', { title: 't', why: 'w', ask: 'a' })), undefined);

    // 4. Look Around blocks side-effect tools & web_fetch even when bot is full-access, allows read-only + bot_suggest + bot_memory_search
    rt.botsStore.updateBot(bot.id, { permissionMode: 'full-access' });
    for (const tool of [...sideEffectTools, 'web_fetch']) {
      const denial = runBotGuard(makeExec(lookSid, tool));
      assert.equal(denial?.info?.code, 'BOT_LOOK_AROUND_BLOCKED', `Look Around must block ${tool}`);
    }
    for (const tool of ['read', 'read_image', 'glob', 'grep', 'bot_suggest', 'bot_memory_search', 'bot_item_list', 'bot_work_list']) {
      assert.equal(runBotGuard(makeExec(lookSid, tool, { query: 'status' })), undefined, `Look Around must allow ${tool}`);
    }

    // 5. Non-owner IM turn blocks side-effect tools, web_fetch, bot_memory_search, bot_tools_manage(list), even when bot is full-access
    const guestEvents = [
      { seq: 1, type: 'turn/start', data: {} },
      { seq: 2, type: 'user/message', data: { source: { kind: 'dsh-im:inbound', rpcId: 'feishu-guest-private-abc123' } } },
    ];
    for (const tool of [...sideEffectTools, 'web_fetch', 'bot_memory_search', 'bot_tools_manage']) {
      const denial = runBotGuard(makeExec(homeSid, tool, { action: 'list' }, guestEvents));
      assert.equal(denial?.info?.code, 'BOT_NON_OWNER_IM_BLOCKED', `Non-owner IM must block ${tool}`);
    }
    for (const tool of readOnlyTools) {
      assert.equal(runBotGuard(makeExec(homeSid, tool, {}, guestEvents)), undefined, `Non-owner IM must allow ${tool}`);
    }
  });
});

test('BOT_PERMISSION_MODES map to Harness permissionPresets and sync across create, updateBot, and agent/created', async () => {
  const { mapBotPermissionModeToHarnessPreset } = await import(pathToFileURL(path.join(REPO_ROOT, 'vendor', 'dsh-whale', 'src', 'shared', 'index.js')).href);
  const { createBotsRuntime } = await importBots('runtime.js');

  assert.equal(mapBotPermissionModeToHarnessPreset('read-only'), 'read-only');
  assert.equal(mapBotPermissionModeToHarnessPreset('workspace-write'), 'workspace-write');
  assert.equal(mapBotPermissionModeToHarnessPreset('full-access'), 'danger-full-access');
  assert.equal(mapBotPermissionModeToHarnessPreset('auto-review', ['read-only', 'workspace-write', 'danger-full-access']), 'workspace-write');
  assert.equal(mapBotPermissionModeToHarnessPreset('auto-review', ['read-only', 'workspace-write', 'danger-full-access', 'auto']), 'auto');
  assert.equal(mapBotPermissionModeToHarnessPreset('invalid-mode'), null);

  await withTempDir('perm-sync', async ({ root, onClose }) => {
    const createdSpecs = [];
    const presentationCalls = [];
    const appliedPresets = [];
    const liveSessions = new Map();
    const listeners = new Map();

    const permissionPresets = {
      names: ['read-only', 'workspace-write', 'danger-full-access'],
      defaultPreset: 'workspace-write',
      set(session, preset) {
        appliedPresets.push({ sessionId: session.id, preset });
      },
    };
    const controller = {
      async list() { return [...liveSessions.values()]; },
      async create(spec) {
        createdSpecs.push(spec);
        const sess = { id: spec.sessionId, sessionId: spec.sessionId };
        liveSessions.set(spec.sessionId, sess);
        return sess;
      },
      async setPresentation(req) { presentationCalls.push(req); },
      async selectModel() { return {}; },
      async delete({ sessionId }) { liveSessions.delete(sessionId); },
      async prompt() { return { ok: true }; },
    };
    const ctx = {
      on(ev, fn) {
        const set = listeners.get(ev) ?? new Set();
        set.add(fn);
        listeners.set(ev, set);
        return () => set.delete(fn);
      },
      emit(ev, ...args) {
        for (const fn of listeners.get(ev) ?? []) fn(...args);
      },
      get(key) {
        if (key === 'sessionController') return controller;
        if (key === 'permissionPresets') return permissionPresets;
        if (key === 'sessions') return liveSessions;
        return undefined;
      },
    };

    const rt = createBotsRuntime({ ctx, dshHome: root, enableSchedulers: false, getController: () => controller });
    onClose(() => rt.close());

    // 1. Create bot with full-access -> maps to danger-full-access on session creation
    const created = await rt.botsService.createBot({ name: 'PermBot', permissionMode: 'full-access', skipKickoff: true });
    const bot = created.bot;
    const home = await rt.sessionRuntime.openHomeChat(bot.id);
    assert.equal(home.ok, true);
    assert.equal(createdSpecs.at(-1).permissionMode, 'danger-full-access');
    assert.deepEqual(appliedPresets.at(-1), { sessionId: home.sessionId, preset: 'danger-full-access' });

    // Open a side chat and a Look Around chat
    const side = await rt.sessionRuntime.startSideChat(bot.id, { title: 'Side' });
    const look = await rt.sessionRuntime.startSideChat(bot.id, { title: 'Look Around', kind: 'look-around', permissionMode: 'read-only' });
    assert.deepEqual(appliedPresets.at(-1), { sessionId: look.sessionId, preset: 'read-only' });

    // 2. updateBot({ permissionMode: 'read-only' }) syncs Home + Side chats immediately, keeps Look Around untouched
    appliedPresets.length = 0;
    await rt.botsService.updateBot(bot.id, { permissionMode: 'read-only' });
    const updatedSids = new Set(appliedPresets.map((e) => e.sessionId));
    assert.equal(updatedSids.has(home.sessionId), true);
    assert.equal(updatedSids.has(side.sessionId), true);
    assert.equal(updatedSids.has(look.sessionId), false);
    for (const entry of appliedPresets) assert.equal(entry.preset, 'read-only');

    // 3. updateBot({ permissionMode: null }) resets live sessions to Harness defaultPreset
    appliedPresets.length = 0;
    await rt.botsService.updateBot(bot.id, { permissionMode: null });
    assert.ok(appliedPresets.length >= 2);
    for (const entry of appliedPresets) assert.equal(entry.preset, 'workspace-write');

    // 4. updateBot({ name }) syncs Home Chat presentation title via setPresentation
    presentationCalls.length = 0;
    await rt.botsService.updateBot(bot.id, { name: 'RenamedPermBot' });
    assert.deepEqual(presentationCalls.at(-1), {
      sessionId: home.sessionId,
      presentation: { owner: 'dsh-bots:home', title: 'RenamedPermBot' },
    });

    // 5. Lazy restore via `agent/created` re-applies bot permissionMode (and keeps look-around pinned read-only)
    await rt.botsService.updateBot(bot.id, { permissionMode: 'full-access' });
    appliedPresets.length = 0;
    ctx.emit('agent/created', { agent: { id: home.sessionId, session: liveSessions.get(home.sessionId) } });
    ctx.emit('agent/created', { agent: { id: look.sessionId, session: liveSessions.get(look.sessionId) } });
    assert.deepEqual(appliedPresets, [
      { sessionId: home.sessionId, preset: 'danger-full-access' },
      { sessionId: look.sessionId, preset: 'read-only' },
    ]);

    // 6. When an unloaded session's bot was reset back to permissionMode:null ("same as normal chat"),
    // restoring it via agent/created resets Harness back to defaultPreset instead of sticking on old read-only
    await rt.botsService.updateBot(bot.id, { permissionMode: 'read-only' });
    liveSessions.delete(home.sessionId);
    await rt.botsService.updateBot(bot.id, { permissionMode: null });
    appliedPresets.length = 0;
    const restoredSession = { id: home.sessionId, header: { agentPreset: 'dsh-bot', cwd: bot.homePath } };
    ctx.emit('agent/created', { agent: { id: home.sessionId, session: restoredSession } });
    assert.deepEqual(appliedPresets, [{ sessionId: home.sessionId, preset: 'workspace-write' }]);
  });
});

test('mountBotsIntoHost eagerly hooks cold-start agent/created permission sync and registers skills provider once', async () => {
  const { createBotsRuntime, mountBotsIntoHost } = await importBots('runtime.js');

  await withTempDir('cold-boot-mount', async ({ root, onClose }) => {
    // Seed a bot with permissionMode='read-only' and close the runtime to simulate an app restart
    const seedRt = createBotsRuntime({ ctx: null, dshHome: root, enableSchedulers: false });
    const created = await seedRt.botsService.createBot({ name: 'ColdBot', permissionMode: 'read-only', skipKickoff: true });
    const homeSid = 'bot-home-cold-1';
    seedRt.botsStore.updateBot(created.bot.id, { chatSessionId: homeSid });
    seedRt.botsStore.upsertChat({ sessionId: homeSid, botId: created.bot.id, kind: 'home', origin: 'home', title: 'Home Chat' });
    seedRt.close();

    // Fresh host mount (lazy runtime: mounted.instance === null before any /dsh-bots/* RPC)
    const listeners = new Map();
    const appliedPresets = [];
    const skillProviders = [];
    const permissionPresets = {
      names: ['read-only', 'workspace-write', 'danger-full-access'],
      defaultPreset: 'workspace-write',
      set(session, preset) { appliedPresets.push({ sessionId: session.id, preset }); },
    };
    const hostCtx = {
      on(ev, fn) {
        const set = listeners.get(ev) ?? new Set();
        set.add(fn);
        listeners.set(ev, set);
        return () => set.delete(fn);
      },
      emit(ev, ...args) {
        for (const fn of listeners.get(ev) ?? []) fn(...args);
      },
      effect() { return () => {}; },
      webServer: { register() { return () => {}; } },
      systemPrompt: { section() {} },
      inject(deps, cb) {
        if (deps.includes('skills')) cb({ skills: { registerProvider(f) { skillProviders.push(f({})); return () => {}; } } });
        if (deps.includes('tools')) cb({ tools: { guard() { return () => {}; } } });
      },
      get(key) {
        if (key === 'permissionPresets') return permissionPresets;
        return undefined;
      },
    };

    const mounted = mountBotsIntoHost(hostCtx, { home: root, allowLegacyMigration: false });
    onClose(() => mounted.close());
    assert.equal(mounted.instance, null, 'bots.db must stay lazily closed at mount time');
    assert.equal(skillProviders.length, 1, 'dsh-whale-bot-skills must be registered exactly once');

    // Harness restores the Bot session directly before any /dsh-bots/* request -> eager agent/created hook syncs read-only!
    const restoredSession = { id: homeSid, header: { agentPreset: 'dsh-bot', cwd: created.bot.homePath } };
    hostCtx.emit('agent/created', { agent: { id: homeSid, session: restoredSession } });
    assert.deepEqual(appliedPresets, [{ sessionId: homeSid, preset: 'read-only' }]);
  });
});

test('Audit #7 fixes: Look Around try/finally session cleanup, bot_new_chat failure guard, images passthrough, and call-origin interactive split', async () => {
  const { createBotsRuntime } = await importBots('runtime.js');
  const { buildBotToolDefinitions } = await importBots('bot-tools-registry.js');
  const { createLookAroundService } = await importBots('look-around-service.js');
  const { classifyCallOrigin, isUnattendedPulseTurn, isNonOwnerImTurn } = await importWhale('call-origin.js');

  // 1. call-origin distinguishes interactive bot turns from unattended pulse turns
  const wrapOrigin = (source) => ({
    agent: {
      id: 'bot-sess-1',
      session: {
        snapshotEvents: () => [
          { seq: 1, type: 'turn/start', data: {} },
          { seq: 2, type: 'user/message', data: { source } },
        ],
      },
    },
  });
  for (const interactiveSrc of [
    { kind: 'dsh-bots:group', groupId: 'g-1' },
    { kind: 'dsh-bots:bot-send', fromBotId: 'b-1' },
    { kind: 'dsh-bots:worker', dispatchId: 'd-1' },
    { kind: 'dsh-bots:look-around', phase: 'start-suggestion', suggestionId: 's-1' },
  ]) {
    const res = classifyCallOrigin(wrapOrigin(interactiveSrc));
    assert.equal(res.kind, 'bot-interactive', `Expected bot-interactive for ${JSON.stringify(interactiveSrc)}`);
    assert.equal(isUnattendedPulseTurn(wrapOrigin(interactiveSrc)), false);
  }
  for (const pulseSrc of [
    { kind: 'dsh-bots:automation', automationId: 'a-1' },
    { kind: 'dsh-bots:webhook', webhookId: 'w-1' },
    { kind: 'dsh-bots:folder' },
    { kind: 'dsh-bots:look-around', phase: 'sweep' },
    { kind: 'dsh-bots:mail' },
    { kind: 'schedule' },
  ]) {
    assert.equal(isUnattendedPulseTurn(wrapOrigin(pulseSrc)), true, `Expected pulse for ${JSON.stringify(pulseSrc)}`);
  }
  assert.equal(
    isNonOwnerImTurn(wrapOrigin({ kind: 'dsh-bots:group', speaker: { role: 'guest', chat: 'group' } })),
    true,
    'Tainted speaker must still classify as im-non-owner',
  );

  await withTempDir('audit7', async ({ root, onClose }) => {
    const deletedSessions = [];
    const createdSideSpecs = [];
    const rt = createBotsRuntime({ ctx: null, dshHome: root, enableSchedulers: false });
    onClose(() => rt.close());

    const created = await rt.botsService.createBot({ name: 'SweepBot', skipKickoff: true });
    const bot = created.bot;
    const homeSid = 'home-audit7';
    rt.botsStore.updateBot(bot.id, { chatSessionId: homeSid });
    rt.botsStore.upsertChat({ sessionId: homeSid, botId: bot.id, kind: 'home', origin: 'home', title: 'Home Chat' });

    // 2. Look Around executeSweepTurn passes permissionMode:'read-only' and deletes ephemeral session in finally even when runSingleTurn throws
    let shouldThrow = false;
    const fakeSessionRuntime = {
      async startSideChat(botId, opts) {
        createdSideSpecs.push(opts);
        const sid = `look-ephemeral-${createdSideSpecs.length}`;
        rt.botsStore.upsertChat({ sessionId: sid, botId, kind: opts.kind, origin: opts.origin, title: opts.title });
        return { ok: true, botId, sessionId: sid };
      },
      async runSingleTurn() {
        if (shouldThrow) throw new Error('boom');
        return { ok: true, reply: 'NO_REPLY' };
      },
      async deleteChat(_botId, sid) {
        deletedSessions.push(sid);
        rt.botsStore.deleteChat(sid);
        return { ok: true, deleted: true };
      },
    };
    const la = createLookAroundService({
      dshHome: root,
      botsStore: rt.botsStore,
      sessionRuntime: fakeSessionRuntime,
      eventBus: rt.eventBus,
      enableScheduler: false,
      onError: () => {},
    });
    onClose(() => la.close());

    await la.lookNow(bot.id);
    shouldThrow = true;
    await la.lookNow(bot.id);
    assert.deepEqual(createdSideSpecs.map((s) => s.permissionMode), ['read-only', 'read-only']);
    assert.deepEqual(deletedSessions, ['look-ephemeral-1', 'look-ephemeral-2']);

    // 3. bot_new_chat validates started.ok and returns error when startSideChat fails
    let turnCalled = false;
    rt.sessionRuntime.startSideChat = async () => ({ ok: false, sessionId: null, error: 'budget_exceeded' });
    rt.sessionRuntime.runSingleTurn = async () => { turnCalled = true; return { ok: true }; };
    const defs = buildBotToolDefinitions(() => rt);
    const newChatTool = defs.find((d) => d.name === 'bot_new_chat');
    const failedRes = await newChatTool.execute(
      { title: 'Blocked', prompt: 'Hi' },
      { agent: { id: homeSid, session: { id: homeSid } } },
    );
    assert.equal(failedRes.ok, false);
    assert.match(failedRes.detail, /budget_exceeded/);
    assert.equal(turnCalled, false);

    // 4. session-runtime.js runSingleTurn destructures and forwards `images` to executeControllerTurn
    const sessionRuntimeSrc = fs.readFileSync(path.join(BOTS_LIB, 'session-runtime.js'), 'utf8');
    assert.match(sessionRuntimeSrc, /function runSingleTurn\([^)]*images\s*=\s*undefined/);
    assert.match(sessionRuntimeSrc, /executeControllerTurn\(\{[^}]*\bimages\b/);
  });
});
