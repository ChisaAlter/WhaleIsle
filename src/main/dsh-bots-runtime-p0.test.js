'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const BOTS_LIB_DIR = path.resolve(__dirname, '../../vendor/dsh-whale/lib/bots');

function importBots(filename) {
  return import(pathToFileURL(path.join(BOTS_LIB_DIR, filename)).href);
}

function makeTinyPngBuffer() {
  // Minimal valid 1x1 PNG bytes with PNG signature + IHDR + IDAT + IEND.
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
    'base64',
  );
}

async function withTempDir(prefix, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `whale-bots-p0-${prefix}-`));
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

function initTempGitRepo(repoDir) {
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@whaleisle.local'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Whale Test'], { cwd: repoDir, stdio: 'ignore' });
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# test repo\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });
}

async function buildBotWorkFixture(root, onClose, { turnBehavior = null, startSideChatOverride = null } = {}) {
  const { openBotsDatabase } = await importBots('db.js');
  const { createItemsStore } = await importBots('items-store.js');
  const { createWorkStore } = await importBots('work-store.js');
  const { createSessionRuntime } = await importBots('session-runtime.js');
  const { createWorktreeRunner } = await importBots('worktree-runner.js');
  const { botMetaDir, botsRootDir } = await importBots('fs-home.js');

  const dshHome = path.join(root, 'dsh-home');
  fs.mkdirSync(dshHome, { recursive: true });
  const dbHandle = openBotsDatabase({ dshHome });
  onClose(() => dbHandle.close());
  const { db, bots: botsStore } = dbHandle;
  const itemsStore = createItemsStore(db);
  const workStore = createWorkStore(db);
  const sessions = new Map();
  const turns = [];
  const toolErrors = [];
  const events = [];
  const eventBus = { emit: (ev) => events.push(ev), close: () => {} };

  const controller = {
    async list() { return [...sessions.values()]; },
    async create(spec) {
      const row = { sessionId: spec.sessionId, id: spec.sessionId, cwd: spec.cwd, agentPreset: spec.agentPreset };
      sessions.set(spec.sessionId, row);
      return row;
    },
    async setPresentation() {},
    async selectModel() { return {}; },
    async prompt() { return { ok: true }; },
    async runTurnForTest(sessionId, promptText) {
      const sess = sessions.get(sessionId);
      turns.push({ sessionId, promptText, cwd: sess?.cwd ?? null });
      if (typeof turnBehavior === 'function') {
        return turnBehavior({ sessionId, promptText, cwd: sess?.cwd ?? null });
      }
      return { ok: true, reply: 'Done' };
    },
  };

  const baseSessionRuntime = createSessionRuntime({
    ctx: null, dshHome, botsStore, itemsStore, workStore, eventBus, getController: () => controller,
  });
  onClose(() => baseSessionRuntime.close());

  const sessionRuntime = startSideChatOverride
    ? { ...baseSessionRuntime, startSideChat: startSideChatOverride }
    : baseSessionRuntime;

  const worktreeRunner = createWorktreeRunner({ metaRoot: botMetaDir(dshHome), workStore });
  onClose(() => worktreeRunner.cleanupAll({ includeRetained: true }));

  const bot = botsStore.insertBot({ id: 'bot-worker-p0', name: 'Builder', folder: 'builder', chatSessionId: 'home-builder' });
  const homeDir = path.join(botsRootDir(dshHome), bot.folder);
  fs.mkdirSync(homeDir, { recursive: true });
  const runtime = { dshHome, botsStore, itemsStore, workStore, sessionRuntime, eventBus };
  const caller = { bot: { ...bot, homePath: homeDir }, sessionId: 'home-builder' };
  const deps = {
    options: {},
    exec: { signal: new AbortController().signal },
    requireConfirm: async () => null,
    resolveWorktreeRunner: () => worktreeRunner,
    resolveItemUid: (_store, uid) => uid,
    botHomeDir: () => homeDir,
    reportToolAsyncError: (_rt, tag, err, meta) => toolErrors.push({ tag, err: String(err?.message ?? err), meta }),
  };
  return { runtime, caller, deps, worktreeRunner, sessions, turns, toolErrors, homeDir };
}

test('[P0 #9] bot_work_start retains isolated worktree with uncommitted edits or new commits by default, reclaims clean or explicitly discarded worktrees', async () => {
  const { executeWorkStart } = await importBots('bot-tools-work.js');

  await withTempDir('p0-worktree-retention', async ({ root, onClose }) => {
    const repoDir = path.join(root, 'repo');
    initTempGitRepo(repoDir);

    let mode = 'dirty';
    const fx = await buildBotWorkFixture(root, onClose, {
      turnBehavior: async ({ cwd }) => {
        if (mode === 'dirty') {
          fs.writeFileSync(path.join(cwd, 'feature.js'), 'export const answer = 42;\n', 'utf8');
          fs.appendFileSync(path.join(cwd, 'README.md'), 'updated by worker\n', 'utf8');
        } else if (mode === 'commit') {
          fs.writeFileSync(path.join(cwd, 'committed.js'), 'export const committed = true;\n', 'utf8');
          execFileSync('git', ['add', 'committed.js'], { cwd, stdio: 'ignore' });
          execFileSync('git', ['commit', '-m', 'worker feature commit'], { cwd, stdio: 'ignore' });
        }
        return { ok: true, reply: `finished ${mode}` };
      },
    });

    // 1. Default keepWorktree (omitted) + uncommitted edits -> worktree MUST be retained with change summary
    const dirtyItem = fx.runtime.itemsStore.add({
      ownerBotId: fx.caller.bot.id, chatId: fx.caller.sessionId,
      source: { kind: 'home', title: null }, title: 'Add feature.js', status: 'planned',
    }, { kind: 'bot', botId: fx.caller.bot.id, chatId: fx.caller.sessionId }).item;

    mode = 'dirty';
    const dirtyRes = await executeWorkStart(fx.runtime, fx.caller, {
      cwd: repoDir,
      prompt: 'Write feature.js',
      itemUid: dirtyItem.uid,
      awaitCompletion: true,
    }, fx.deps);
    assert.equal(dirtyRes.ok, true);
    const dirtyPayload = JSON.parse(dirtyRes.detail);
    assert.equal(dirtyPayload.isolatedWorktree, true);
    assert.equal(dirtyPayload.passed, true);
    assert.equal(fs.existsSync(dirtyPayload.cwd), true, 'Worktree with uncommitted edits must NOT be destroyed');
    assert.equal(fs.readFileSync(path.join(dirtyPayload.cwd, 'feature.js'), 'utf8'), 'export const answer = 42;\n');
    assert.equal(dirtyPayload.worktree?.retained, true);
    assert.equal(dirtyPayload.worktree?.reason, 'unmerged_changes');
    assert.equal(dirtyPayload.worktree?.hasUncommittedChanges, true);
    assert.ok(dirtyPayload.worktree?.dirtyFiles?.some((line) => line.includes('feature.js')));
    assert.equal(dirtyPayload.worktreePath, dirtyPayload.cwd);
    const dirtyEvents = fx.runtime.itemsStore.events(dirtyItem.uid).events;
    assert.ok(
      dirtyEvents.some((ev) => ev.kind === 'commented' && String(ev.data?.text ?? '').includes(dirtyPayload.cwd)),
      'Linked work item comment should record retained worktree path',
    );

    // 2. Default keepWorktree (omitted) + worker committed changes -> worktree MUST be retained even though git status is clean
    mode = 'commit';
    const commitRes = await executeWorkStart(fx.runtime, fx.caller, {
      cwd: repoDir,
      prompt: 'Commit committed.js',
      awaitCompletion: true,
    }, fx.deps);
    assert.equal(commitRes.ok, true);
    const commitPayload = JSON.parse(commitRes.detail);
    assert.equal(fs.existsSync(commitPayload.cwd), true, 'Worktree with new commits must NOT be destroyed');
    assert.equal(commitPayload.worktree?.retained, true);
    assert.equal(commitPayload.worktree?.hasNewCommits, true);
    assert.equal(commitPayload.worktree?.commitCount, 1);
    assert.notEqual(commitPayload.worktree?.headSha, commitPayload.worktree?.baseSha);
    assert.equal(fs.existsSync(path.join(commitPayload.cwd, 'committed.js')), true);

    // 3. Default keepWorktree (omitted) + clean no-op run -> ephemeral worktree is cleanly reclaimed
    mode = 'clean';
    const cleanRes = await executeWorkStart(fx.runtime, fx.caller, {
      cwd: repoDir,
      prompt: 'Read-only inspection',
      awaitCompletion: true,
    }, fx.deps);
    assert.equal(cleanRes.ok, true);
    const cleanPayload = JSON.parse(cleanRes.detail);
    assert.equal(fs.existsSync(cleanPayload.cwd), false, 'Clean worktree with no changes should be reclaimed');
    assert.equal(cleanPayload.worktree?.retained, false);
    assert.equal(cleanPayload.worktree?.cleaned, true);
    assert.equal(cleanPayload.worktree?.reason, 'clean_worktree');

    // 4. Explicit keepWorktree: false on dirty worktree -> explicitly discarded
    mode = 'dirty';
    const discardRes = await executeWorkStart(fx.runtime, fx.caller, {
      cwd: repoDir,
      prompt: 'Scratch experiment',
      keepWorktree: false,
      awaitCompletion: true,
    }, fx.deps);
    assert.equal(discardRes.ok, true);
    const discardPayload = JSON.parse(discardRes.detail);
    assert.equal(fs.existsSync(discardPayload.cwd), false, 'Explicit keepWorktree: false should discard worktree');
    assert.equal(discardPayload.worktree?.retained, false);
    assert.equal(discardPayload.worktree?.reason, 'explicit_discard');

    // 5. Default cleanupAll() on runtime shutdown MUST preserve retained worktrees,
    // while cleaning up unretained active ones; explicit includeRetained: true reclaims them.
    const unretained = await fx.worktreeRunner.prepareWorkerCwd({
      botId: fx.caller.bot.id, cwd: repoDir, dispatchId: 'disp-unretained-1', useWorktree: true,
    });
    assert.equal(fs.existsSync(unretained.cwd), true);
    await fx.worktreeRunner.cleanupAll();
    assert.equal(fs.existsSync(unretained.cwd), false, 'Unretained active worktree should be cleaned on shutdown');
    assert.equal(fs.existsSync(dirtyPayload.cwd), true, 'cleanupAll() must NOT destroy retained dirty worktree');
    assert.equal(fs.existsSync(commitPayload.cwd), true, 'cleanupAll() must NOT destroy retained committed worktree');
  });
});

test('[P0 #10] startSideChat/openHomeChat returning { ok: false, sessionId: null } rolls back worktree, avoids null memberSessionIds, and fails bot_send cleanly', async () => {
  const { executeWorkStart } = await importBots('bot-tools-work.js');
  const { executeBotSend } = await importBots('bot-tools-reply.js');
  const { createGroupsService } = await importBots('groups-service.js');
  const { openBotsDatabase } = await importBots('db.js');
  const { createGroupsStore } = await importBots('groups-store.js');
  const { createWorkStore } = await importBots('work-store.js');

  await withTempDir('p0-session-open-guards', async ({ root, onClose }) => {
    // 1. bot-tools-work.js: startSideChat returns { ok: false, sessionId: null } -> rollback worktree & no work row
    const repoDir = path.join(root, 'repo');
    initTempGitRepo(repoDir);
    const fx = await buildBotWorkFixture(root, onClose, {
      startSideChatOverride: async () => ({
        ok: false,
        sessionId: null,
        error: 'session-controller-unavailable',
        refusal: { code: 'session-controller-unavailable', reason: 'Host controller starting' },
      }),
    });
    const workRes = await executeWorkStart(fx.runtime, fx.caller, {
      cwd: repoDir,
      prompt: 'Edit code when controller down',
      awaitCompletion: true,
    }, fx.deps);
    assert.equal(workRes.ok, false, 'executeWorkStart must fail when startSideChat returns ok: false');
    assert.match(workRes.detail, /Host controller starting|session-controller-unavailable/);
    assert.equal(fx.worktreeRunner.listActiveWorktrees().length, 0, 'Created worktree must be rolled back');
    const worktreesDir = path.join(fx.runtime.dshHome, 'data', 'bots', '_meta', 'worktrees');
    const leftoverEntries = fs.existsSync(worktreesDir) ? fs.readdirSync(worktreesDir) : [];
    assert.equal(leftoverEntries.length, 0, 'No leaked worktree directory on disk after rollback');
    assert.equal(fx.runtime.workStore.listWork({ botId: fx.caller.bot.id }).length, 0, 'No bogus work row created');
    assert.equal(fx.turns.length, 0, 'runSingleTurn must not be invoked with null sessionId');

    // 2. groups-service.js: ensureMemberSession rejects and never writes null into memberSessionIds
    const dbHandle = openBotsDatabase({ dshHome: path.join(root, 'grp-home') });
    onClose(() => dbHandle.close());
    const groupsStore = createGroupsStore(dbHandle.db);
    const workStore = createWorkStore(dbHandle.db);
    const eventBus = { emit: () => {}, close: () => {} };
    const botA = dbHandle.bots.insertBot({ id: 'g-bot-a', name: 'Alpha', folder: 'alpha' });
    const botB = dbHandle.bots.insertBot({ id: 'g-bot-b', name: 'Beta', folder: 'beta' });

    const groupTurnCalls = [];
    const groupsService = createGroupsService({
      botsStore: dbHandle.bots,
      groupsStore,
      eventBus,
      sessionRuntime: {
        async startSideChat() {
          return { ok: false, sessionId: null, error: 'budget_exceeded', blocked: true, code: 'budget_exceeded' };
        },
        async runSingleTurn(sid, prompt) {
          groupTurnCalls.push({ sid, prompt });
          return { ok: true, reply: 'should never run' };
        },
      },
    });
    const grp = groupsService.create({ name: 'Ops Room', botIds: [botA.id, botB.id] });
    await assert.rejects(
      () => groupsService.send({ groupId: grp.id, text: '@Alpha check status', waitForReplies: true }),
      (err) => err && (err.code === 'budget_exceeded' || /budget_exceeded/.test(err.message)),
    );
    const persistedGroup = groupsStore.getGroup(grp.id);
    assert.equal(
      Object.values(persistedGroup.memberSessionIds ?? {}).some((v) => v === null || v === ''),
      false,
      'memberSessionIds must NEVER be polluted with null',
    );
    assert.equal(groupTurnCalls.length, 0, 'runSingleTurn must not be called when startSideChat fails');

    // 3. bot-tools-reply.js: executeBotSend checks openHomeChat ok/sessionId and marks request failed
    const sendTurnCalls = [];
    const sendErrors = [];
    const sendRuntime = {
      botsStore: dbHandle.bots,
      workStore,
      sessionRuntime: {
        async openHomeChat() {
          return {
            ok: false,
            sessionId: null,
            error: 'session-controller-unavailable',
            refusal: { code: 'session-controller-unavailable', reason: 'Desktop host not ready' },
          };
        },
        async runSingleTurn(sid, text) {
          sendTurnCalls.push({ sid, text });
          return { ok: true, reply: 'unexpected' };
        },
      },
    };
    const sendRes = await executeBotSend(
      sendRuntime,
      { bot: botA, sessionId: 'home-a' },
      { toBotId: botB.id, purpose: 'question', text: 'Are you online?', awaitReply: true },
      () => false,
      (_rt, tag, err, meta) => sendErrors.push({ tag, err, meta }),
    );
    assert.equal(sendRes.ok, false, 'executeBotSend must return ok: false when openHomeChat fails');
    assert.match(sendRes.detail, /Desktop host not ready|session-controller-unavailable/);
    assert.equal(sendTurnCalls.length, 0, 'runSingleTurn must not be called with null sessionId');
    assert.equal(sendErrors.length, 1);
    const reqMeta = sendErrors[0].meta;
    assert.equal(workStore.getRequestOutcome(reqMeta.messageId)?.outcome, 'failed');
  });
});

test('[P0 #11] session-work executeControllerTurn and groups-service convert and deliver image content blocks across prompt, liveAgent+attachments, and runTurnForTest paths', async () => {
  const { executeControllerTurn } = await importBots('session-work.js');
  const { createGroupsService } = await importBots('groups-service.js');
  const { openBotsDatabase } = await importBots('db.js');
  const { createGroupsStore } = await importBots('groups-store.js');

  await withTempDir('p0-group-images', async ({ root, onClose }) => {
    const pngBuf = makeTinyPngBuffer();
    const pngBase64 = pngBuf.toString('base64');
    const dataUrl = `data:image/png;base64,${pngBase64}`;
    const localPngPath = path.join(root, 'diagram.png');
    fs.writeFileSync(localPngPath, pngBuf);

    // Helper to build a minimal event bus matching session-work.js's session/event protocol
    function createMiniCtx(extra = {}) {
      const listeners = new Map();
      return {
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
          return extra[key];
        },
      };
    }

    // 1. controller.prompt path receives text + encoded image PromptContentPart blocks
    const promptedPayloads = [];
    const ctxPrompt = createMiniCtx();
    const promptController = {
      async prompt(req) {
        promptedPayloads.push(req);
        queueMicrotask(() => {
          ctxPrompt.emit('session/event', req.sessionId, { type: 'user/message', data: { source: req.source } });
          ctxPrompt.emit('session/event', req.sessionId, { type: 'assistant/message', data: { content: [{ type: 'text', text: 'Saw your PNG!' }] } });
          ctxPrompt.emit('session/event', req.sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
        });
        return { accepted: true };
      },
    };
    const promptRes = await executeControllerTurn({
      ctx: ctxPrompt,
      controller: promptController,
      sessionId: 'sess-img-prompt',
      promptText: 'Inspect this screenshot',
      images: [
        { name: 'shot.png', mimeType: 'image/png', dataUrl },
        { name: 'diagram.png', path: localPngPath },
      ],
      timeoutMs: 5000,
      requestId: 'req-img-1',
      effectiveSource: { kind: 'dsh-bots:group', rpcId: 'req-img-1' },
      registerInFlight: () => () => {},
      eventText: (ev) => ev.data.content.map((b) => b.text || '').join(''),
    });
    assert.equal(promptRes.ok, true);
    assert.equal(promptRes.reply, 'Saw your PNG!');
    assert.equal(promptedPayloads.length, 1);
    const sentContent = promptedPayloads[0].content;
    assert.equal(sentContent[0].type, 'text');
    assert.equal(sentContent[0].text, 'Inspect this screenshot');
    const sentImages = sentContent.filter((b) => b.type === 'image');
    assert.equal(sentImages.length, 2, 'Both dataUrl and local-path images must become Harness image blocks');
    assert.equal(sentImages[0].mediaType, 'image/png');
    assert.equal(sentImages[0].data, pngBase64);
    assert.equal(sentImages[0].name, 'shot.png');
    assert.equal(sentImages[1].mediaType, 'image/png');
    assert.equal(sentImages[1].data, pngBase64);
    assert.equal(sentImages[1].name, 'diagram.png');

    // 2. liveAgent.followup path admits encoded images through ctx.get('attachments').admitPromptContent
    const followupMsgs = [];
    const admittedBatches = [];
    const liveAgent = {
      async followup(msg) {
        followupMsgs.push(msg);
        queueMicrotask(() => {
          ctxAgent.emit('session/event', 'sess-img-agent', { type: 'user/message', data: { source: msg.source } });
          ctxAgent.emit('session/event', 'sess-img-agent', { type: 'assistant/message', data: { content: [{ type: 'text', text: 'Admitted image received' }] } });
          ctxAgent.emit('session/event', 'sess-img-agent', { type: 'turn/end', data: { reason: { kind: 'completed' } } });
        });
      },
    };
    const ctxAgent = createMiniCtx({
      agents: new Map([['sess-img-agent', liveAgent]]),
      attachments: {
        async admitPromptContent(parts) {
          admittedBatches.push(parts);
          return parts.map((p, idx) => (
            p.type === 'image' && 'data' in p
              ? {
                type: 'image',
                attachment: {
                  attachmentId: `sha256:mock-${idx}`,
                  mediaType: p.mediaType,
                  bytes: Buffer.byteLength(p.data, 'base64'),
                  width: 1,
                  height: 1,
                  name: p.name,
                },
              }
              : p
          ));
        },
      },
    });
    const agentRes = await executeControllerTurn({
      ctx: ctxAgent,
      controller: {},
      sessionId: 'sess-img-agent',
      promptText: 'Check live agent image',
      images: [{ name: 'live.png', mimeType: 'image/png', dataUrl }],
      timeoutMs: 5000,
      requestId: 'req-img-2',
      effectiveSource: { kind: 'dsh-bots:group', rpcId: 'req-img-2' },
      registerInFlight: () => () => {},
      eventText: (ev) => ev.data.content.map((b) => b.text || '').join(''),
    });
    assert.equal(agentRes.ok, true);
    assert.equal(admittedBatches.length, 1);
    assert.equal(followupMsgs.length, 1);
    const agentImageBlock = followupMsgs[0].content.find((b) => b.type === 'image');
    assert.ok(agentImageBlock, 'liveAgent.followup message must include image block');
    assert.equal(agentImageBlock.attachment.attachmentId, 'sha256:mock-1');
    assert.equal(agentImageBlock.attachment.mediaType, 'image/png');

    // 2a-1. liveAgent without ctx.attachments falls back to controller.prompt (never leaks raw base64 to followup)
    const fallbackFollowups = [];
    const fallbackPrompts = [];
    const ctxFallback = createMiniCtx({
      agents: new Map([['sess-img-fb', { async followup(m) { fallbackFollowups.push(m); } }]]),
    });
    const fbRes = await executeControllerTurn({
      ctx: ctxFallback,
      controller: {
        async prompt(req) {
          fallbackPrompts.push(req);
          queueMicrotask(() => {
            ctxFallback.emit('session/event', req.sessionId, { type: 'user/message', data: { source: req.source } });
            ctxFallback.emit('session/event', req.sessionId, { type: 'assistant/message', data: { content: [{ type: 'text', text: 'via prompt' }] } });
            ctxFallback.emit('session/event', req.sessionId, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
          });
        },
      },
      sessionId: 'sess-img-fb',
      promptText: 'Fallback to prompt',
      images: [{ name: 'fb.png', mimeType: 'image/png', dataUrl }],
      timeoutMs: 5000,
      requestId: 'req-img-fb',
      effectiveSource: { kind: 'dsh-bots:group', rpcId: 'req-img-fb' },
      registerInFlight: () => () => {},
      eventText: (ev) => ev.data.content.map((b) => b.text || '').join(''),
    });
    assert.equal(fbRes.ok, true);
    assert.equal(fallbackFollowups.length, 0, 'Must NEVER pass unadmitted base64 image directly to liveAgent.followup');
    assert.equal(fallbackPrompts.length, 1, 'Must fall back to controller.prompt for admission');
    assert.equal(fallbackPrompts[0].content.filter((b) => b.type === 'image').length, 1);

    // 2a-2. liveAgent without ctx.attachments AND without controller.prompt fails cleanly instead of leaking base64
    const noAdmitFollowups = [];
    const ctxNoAdmit = createMiniCtx({
      agents: new Map([['sess-img-fail', { async followup(m) { noAdmitFollowups.push(m); } }]]),
    });
    const failAdmitRes = await executeControllerTurn({
      ctx: ctxNoAdmit,
      controller: {},
      sessionId: 'sess-img-fail',
      promptText: 'No admission path',
      images: [{ name: 'bad.png', mimeType: 'image/png', dataUrl }],
      timeoutMs: 5000,
      requestId: 'req-img-fail',
      effectiveSource: { kind: 'dsh-bots:group', rpcId: 'req-img-fail' },
      registerInFlight: () => () => {},
      eventText: () => '',
    });
    assert.equal(failAdmitRes.ok, false, 'Must fail cleanly when no image admission service is available');
    assert.equal(noAdmitFollowups.length, 0, 'Must NEVER call liveAgent.followup with raw base64 image');

    // 2b. Stored image carries finite encodedBytes into admitPromptContent, and clean ImageBlock into liveAgent.followup
    const storedRef = { attachmentId: 'sha256:existing', mediaType: 'image/png', bytes: 256, width: 1, height: 1, name: 'stored.png' };
    const mixedBatches = [];
    const storedOnlyFollowups = [];
    const ctxMixed = createMiniCtx({
      agents: new Map([['sess-img-mixed', {
        async followup(msg) {
          storedOnlyFollowups.push(msg);
          queueMicrotask(() => {
            ctxMixed.emit('session/event', 'sess-img-mixed', { type: 'user/message', data: { source: msg.source } });
            ctxMixed.emit('session/event', 'sess-img-mixed', { type: 'turn/end', data: { reason: { kind: 'completed' } } });
          });
        },
      }]]),
      attachments: {
        async admitPromptContent(parts) {
          mixedBatches.push(parts);
          return parts.map((p) => (p.type === 'image' && p.attachment ? { type: 'image', attachment: p.attachment } : (
            p.type === 'image' ? { type: 'image', attachment: { ...storedRef, attachmentId: 'sha256:new' } } : p
          )));
        },
      },
    });
    await executeControllerTurn({
      ctx: ctxMixed,
      controller: {},
      sessionId: 'sess-img-mixed',
      promptText: 'Mixed stored + encoded',
      images: [{ attachment: storedRef }, { name: 'new.png', mimeType: 'image/png', dataUrl }],
      timeoutMs: 5000,
      requestId: 'req-img-mixed',
      effectiveSource: { kind: 'dsh-bots:group', rpcId: 'req-img-mixed' },
      registerInFlight: () => () => {},
      eventText: () => '',
    });
    assert.equal(mixedBatches.length, 1);
    const storedInBatch = mixedBatches[0].find((p) => p.type === 'image' && p.attachment);
    assert.equal(storedInBatch.encodedBytes, 256, 'Stored image passed to admitPromptContent must include numeric encodedBytes');

    // Pure stored image without attachments service arrives as clean { type: 'image', attachment } without encodedBytes
    const pureStoredFollowups = [];
    const ctxPureStored = createMiniCtx({
      agents: new Map([['sess-img-stored', {
        async followup(msg) {
          pureStoredFollowups.push(msg);
          queueMicrotask(() => {
            ctxPureStored.emit('session/event', 'sess-img-stored', { type: 'user/message', data: { source: msg.source } });
            ctxPureStored.emit('session/event', 'sess-img-stored', { type: 'turn/end', data: { reason: { kind: 'completed' } } });
          });
        },
      }]]),
    });
    await executeControllerTurn({
      ctx: ctxPureStored,
      controller: {},
      sessionId: 'sess-img-stored',
      promptText: 'Pure stored ref',
      images: [{ attachment: storedRef }],
      timeoutMs: 5000,
      requestId: 'req-img-stored',
      effectiveSource: { kind: 'dsh-bots:group', rpcId: 'req-img-stored' },
      registerInFlight: () => () => {},
      eventText: () => '',
    });
    assert.equal(pureStoredFollowups.length, 1);
    const pureBlock = pureStoredFollowups[0].content.find((b) => b.type === 'image');
    assert.deepEqual(pureBlock, { type: 'image', attachment: storedRef });

    // 3. groups-service preserves both dataUrl and raw { data, mediaType } images and forwards them to executeControllerTurn
    const dbHandle = openBotsDatabase({ dshHome: path.join(root, 'grp-img-home') });
    onClose(() => dbHandle.close());
    const groupsStore = createGroupsStore(dbHandle.db);
    const bot1 = dbHandle.bots.insertBot({ id: 'gi-1', name: 'VisionOne', folder: 'v1' });
    const bot2 = dbHandle.bots.insertBot({ id: 'gi-2', name: 'VisionTwo', folder: 'v2' });

    const testTurnCalls = [];
    const groupsService = createGroupsService({
      botsStore: dbHandle.bots,
      groupsStore,
      eventBus: { emit: () => {}, close: () => {} },
      sessionRuntime: {
        async startSideChat(_botId, opts) { return { ok: true, sessionId: opts.sessionId }; },
        async runSingleTurn(sessionId, promptText, opts = {}) {
          return executeControllerTurn({
            ctx: null,
            controller: {
              async runTurnForTest(sid, text, _sig, meta) {
                testTurnCalls.push({ sid, text, meta });
                return { ok: true, reply: 'vision ok' };
              },
            },
            sessionId,
            promptText,
            images: opts.images ?? [],
            timeoutMs: 5000,
            requestId: 'req-grp-img',
            effectiveSource: { kind: 'dsh-bots:group', rpcId: 'req-grp-img' },
            registerInFlight: () => () => {},
            eventText: () => '',
          });
        },
      },
    });
    const grp = groupsService.create({ name: 'Vision Room', botIds: [bot1.id, bot2.id] });
    const sent = await groupsService.send({
      groupId: grp.id,
      text: '@VisionOne compare these two',
      images: [
        { name: 'a.png', mimeType: 'image/png', dataUrl },
        { name: 'b.png', mediaType: 'image/png', data: pngBase64 },
      ],
      waitForReplies: true,
    });
    assert.equal(sent.message.images.length, 2);
    assert.equal(testTurnCalls.length, 1);
    const metaBlocks = testTurnCalls[0].meta?.content?.filter((b) => b.type === 'image') ?? [];
    assert.equal(metaBlocks.length, 2, 'Group turn must deliver both images as Harness image blocks');
    assert.deepEqual(metaBlocks.map((b) => b.name), ['a.png', 'b.png']);
  });
});

test('[P0 #12] automations-service delivers resultsTo pet, item, im, and home when runsIn === "new"', async () => {
  const { openBotsDatabase } = await importBots('db.js');
  const { createItemsStore } = await importBots('items-store.js');
  const { createWorkStore } = await importBots('work-store.js');
  const { createAutomationsService } = await importBots('automations-service.js');

  await withTempDir('p0-auto-runs-in-new', async ({ root, onClose }) => {
    const dbHandle = openBotsDatabase({ dshHome: root });
    onClose(() => dbHandle.close());
    const itemsStore = createItemsStore(dbHandle.db);
    const workStore = createWorkStore(dbHandle.db);
    const bot = dbHandle.bots.insertBot({ id: 'auto-bot', name: 'AutoOps', folder: 'auto-ops', chatSessionId: 'home-auto-1' });

    const petNotes = [];
    const imSent = [];
    const homeDeliveries = [];
    let sideCount = 0;

    const svc = createAutomationsService({
      botsStore: dbHandle.bots,
      workStore,
      itemsStore,
      eventBus: { emit: () => {}, close: () => {} },
      enableScheduler: false,
      enableFolderWatcher: false,
      notifyPet: (kind, text) => petNotes.push({ kind, text }),
      imOutboundBridge: {
        async sendText(payload) {
          imSent.push(payload);
          return { ok: true, delivered: true, channel: payload.channel, messageId: `im-${imSent.length}` };
        },
      },
      sessionRuntime: {
        async openHomeChat(botId) { return { ok: true, botId, sessionId: 'home-auto-1' }; },
        async startSideChat(botId, opts) {
          sideCount += 1;
          return { ok: true, botId, sessionId: `side-auto-${sideCount}`, title: opts.title };
        },
        async deliverAutomationResult(sessionId, prompt, meta) {
          homeDeliveries.push({ sessionId, prompt, meta });
        },
        async runSingleTurn(_sessionId, prompt) {
          if (prompt.includes('BE_QUIET')) return { ok: true, reply: 'NO_REPLY' };
          return { ok: true, reply: `Report for: ${prompt.split('\n').at(-1)}` };
        },
      },
    });
    onClose(() => svc.close());

    // 1. runsIn: 'new' + resultsTo: 'pet'
    const petAuto = svc.create({
      botId: bot.id, name: 'Pet Ping', prompt: 'Check pet alert', runsIn: 'new', resultsTo: 'pet', intervalMinutes: 60,
    });
    const petRes = await svc.runNow(petAuto.id);
    assert.equal(petRes.ok, true);
    assert.equal(petRes.routed.routed, true);
    assert.equal(petRes.routed.kind, 'pet');
    assert.equal(petRes.delivered, true);
    assert.equal(petRes.deliveredTo?.kind, 'pet');
    assert.equal(petNotes.length, 1);
    assert.match(petNotes[0].text, /Check pet alert/);

    // 2. runsIn: 'new' + resultsTo: 'item'
    const itemAuto = svc.create({
      botId: bot.id, name: 'Item Digest', prompt: 'Collect nightly failures', runsIn: 'new', resultsTo: 'item', intervalMinutes: 60,
    });
    const itemRes = await svc.runNow(itemAuto.id);
    assert.equal(itemRes.ok, true);
    assert.equal(itemRes.routed.routed, true);
    assert.equal(itemRes.routed.kind, 'item');
    assert.ok(itemRes.routed.itemUid);
    assert.equal(itemRes.delivered, true);
    assert.equal(itemRes.deliveredTo?.kind, 'item');
    const createdItem = itemsStore.get(itemRes.routed.itemUid);
    assert.ok(createdItem);
    assert.match(createdItem.description, /Collect nightly failures/);

    // 3. runsIn: 'new' + resultsTo: object IM, 'im:telegram', and plain 'im'
    const imObjAuto = svc.create({
      botId: bot.id, name: 'IM Obj', prompt: 'Send feishu report', runsIn: 'new',
      resultsTo: { kind: 'im', channel: 'feishu', chatId: 'oc_888' }, intervalMinutes: 60,
    });
    const imObjRes = await svc.runNow(imObjAuto.id);
    assert.equal(imObjRes.ok, true);
    assert.equal(imObjRes.routed.routed, true);
    assert.equal(imObjRes.routed.kind, 'im');
    assert.equal(imObjRes.delivered, true);
    assert.equal(imSent.length, 1);
    assert.equal(imSent[0].channel, 'feishu');
    assert.equal(imSent[0].chatId, 'oc_888');

    const imStrAuto = svc.create({
      botId: bot.id, name: 'IM Str', prompt: 'Send tg report', runsIn: 'new', resultsTo: 'im:telegram', intervalMinutes: 60,
    });
    const imStrRes = await svc.runNow(imStrAuto.id);
    assert.equal(imStrRes.ok, true);
    assert.equal(imStrRes.routed.routed, true);
    assert.equal(imStrRes.delivered, true);
    assert.equal(imSent.length, 2);
    assert.equal(imSent[1].channel, 'telegram');

    const imPlainAuto = svc.create({
      botId: bot.id, name: 'IM Plain', prompt: 'Send default im', runsIn: 'new', resultsTo: 'im', intervalMinutes: 60,
    });
    const imPlainRes = await svc.runNow(imPlainAuto.id);
    assert.equal(imPlainRes.ok, true);
    assert.equal(imPlainRes.routed.routed, true);
    assert.equal(imPlainRes.routed.kind, 'im');
    assert.equal(imSent.length, 3);

    // 4. runsIn: 'new' + resultsTo: 'home' delivers to Home Chat
    const homeAuto = svc.create({
      botId: bot.id, name: 'Home Summary', prompt: 'Summarize for home', runsIn: 'new', resultsTo: 'home', intervalMinutes: 60,
    });
    const homeRes = await svc.runNow(homeAuto.id);
    assert.equal(homeRes.ok, true);
    assert.equal(homeRes.delivered, true);
    assert.equal(homeDeliveries.length, 1);
    assert.equal(homeDeliveries[0].sessionId, 'home-auto-1');

    // 5. NO_REPLY still suppresses delivery for runsIn: 'new' + resultsTo: 'pet'
    const quietAuto = svc.create({
      botId: bot.id, name: 'Quiet Pet', prompt: 'BE_QUIET', runsIn: 'new', resultsTo: 'pet', intervalMinutes: 60,
    });
    const quietRes = await svc.runNow(quietAuto.id);
    assert.equal(quietRes.ok, true);
    assert.equal(quietRes.quiet, true);
    assert.equal(quietRes.delivered, false);
    assert.equal(petNotes.length, 1, 'NO_REPLY must not trigger pet notification');
  });
});
