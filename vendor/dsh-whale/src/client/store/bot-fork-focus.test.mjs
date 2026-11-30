import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOT_FORK_OWNERS,
  forkBotSessionToFocusDirectory,
  normalizeFocusPath,
  resolveBotFocusTargets,
} from './bot-fork-focus.ts';

const WORKSPACES = [
  { workspaceId: 'ws-alpha', path: 'C:\\AI\\Alpha', sessionIds: ['ord-1'], createdAt: '2026-01-01T00:00:00Z' },
  { workspaceId: 'ws-beta', path: 'C:\\AI\\Beta', sessionIds: ['ord-2'], createdAt: '2026-01-02T00:00:00Z' },
];

const BASE_BOT = {
  id: 'bot-yuyu',
  name: '鱼鱼',
  homePath: 'C:\\Users\\demo\\.wisle\\data\\bots\\yuyu',
  chatSessionId: 'bot-home-1',
  homeSessionId: 'bot-home-1',
};

test('normalizeFocusPath normalizes Windows separators, drive casing, and trailing slashes', () => {
  assert.equal(normalizeFocusPath('C:\\AI\\Alpha\\'), 'c:/ai/alpha');
  assert.equal(normalizeFocusPath('c:/ai/alpha'), 'c:/ai/alpha');
  assert.equal(normalizeFocusPath('/Users/dev/repo/'), '/Users/dev/repo');
  assert.equal(normalizeFocusPath('   '), '');
});

test('resolveBotFocusTargets never selects bot internal home directory and honors 6-tier priority', () => {
  // Tier 1: explicit presentation.workingDirectory wins over session cwd and last-focused workspace.
  const tier1 = resolveBotFocusTargets({
    sessionId: 'bot-home-1',
    session: {
      id: 'bot-home-1',
      cwd: BASE_BOT.homePath,
      presentation: { owner: 'dsh-bots:home', workingDirectory: 'C:\\AI\\Beta' },
    },
    bots: [BASE_BOT],
    chatsByBot: {},
    workspaces: WORKSPACES,
    lastFocusedWorkspaceId: 'ws-alpha',
  });
  assert.equal(tier1[0].kind, 'workspace');
  assert.equal(tier1[0].workspaceId, 'ws-beta');
  assert.equal(tier1[0].source, 'session-working-dir');

  // Tier 2: side chat created in a project cwd (e.g. takeOverWorkspace) wins over bot home / last-focused.
  const tier2 = resolveBotFocusTargets({
    sessionId: 'bot-side-1',
    session: {
      id: 'bot-side-1',
      cwd: 'C:\\AI\\Beta',
      presentation: { owner: 'dsh-bots:chat' },
    },
    bots: [BASE_BOT],
    chatsByBot: { 'bot-yuyu': { chats: [{ chatId: 'bot-side-1', sessionId: 'bot-side-1', origin: 'side' }] } },
    workspaces: WORKSPACES,
    lastFocusedWorkspaceId: 'ws-alpha',
  });
  assert.equal(tier2[0].kind, 'workspace');
  assert.equal(tier2[0].workspaceId, 'ws-beta');
  assert.equal(tier2[0].source, 'session-cwd');

  // Tier 3: tool/call touching a registered workspace up to atSeq (ignores events after atSeq).
  const tier3 = resolveBotFocusTargets({
    sessionId: 'bot-home-1',
    atSeq: 12,
    session: { id: 'bot-home-1', cwd: BASE_BOT.homePath, presentation: { owner: 'dsh-bots:home' } },
    events: [
      { event: { type: 'tool/call', seq: 5, data: { name: 'read', arguments: JSON.stringify({ path: 'C:\\AI\\Beta\\src\\app.ts' }) } } },
      { event: { type: 'tool/call', seq: 18, data: { name: 'read', arguments: JSON.stringify({ path: 'C:\\AI\\Alpha\\README.md' }) } } },
    ],
    bots: [BASE_BOT],
    chatsByBot: {},
    workspaces: WORKSPACES,
    lastFocusedWorkspaceId: 'ws-alpha',
  });
  assert.equal(tier3[0].kind, 'workspace');
  assert.equal(tier3[0].workspaceId, 'ws-beta');
  assert.equal(tier3[0].source, 'tool-call-workspace');

  // Tier 4: bot handedPairedWorkspaces & workers win over generic recent workspace.
  const tier4 = resolveBotFocusTargets({
    sessionId: 'bot-home-1',
    session: { id: 'bot-home-1', cwd: BASE_BOT.homePath, presentation: { owner: 'dsh-bots:home' } },
    bots: [{
      ...BASE_BOT,
      handedPairedWorkspaces: [
        { worktreeId: 'C:\\AI\\Alpha', at: 100 },
        { worktreeId: 'C:\\AI\\Beta', at: 200 },
      ],
    }],
    chatsByBot: {},
    workspaces: WORKSPACES,
    lastFocusedWorkspaceId: 'ws-alpha',
  });
  assert.equal(tier4[0].kind, 'workspace');
  assert.equal(tier4[0].workspaceId, 'ws-beta');
  assert.equal(tier4[0].source, 'bot-handed-workspace');

  // Tier 5: lastFocusedWorkspace wins when bot itself has no directory binding.
  const tier5 = resolveBotFocusTargets({
    sessionId: 'bot-home-1',
    session: { id: 'bot-home-1', cwd: BASE_BOT.homePath, presentation: { owner: 'dsh-bots:home' } },
    sessionsById: {
      'ord-1': { id: 'ord-1', updatedAt: 100 },
      'ord-2': { id: 'ord-2', updatedAt: 900 },
    },
    bots: [BASE_BOT],
    chatsByBot: {},
    workspaces: WORKSPACES,
    lastFocusedWorkspaceId: 'ws-alpha',
  });
  assert.equal(tier5[0].kind, 'workspace');
  assert.equal(tier5[0].workspaceId, 'ws-alpha');
  assert.equal(tier5[0].source, 'last-focused-workspace');

  // Tier 5b: falls back to most recent ordinary workspace when lastFocusedWorkspace is absent.
  const tier5Recent = resolveBotFocusTargets({
    sessionId: 'bot-home-1',
    session: { id: 'bot-home-1', cwd: BASE_BOT.homePath, presentation: { owner: 'dsh-bots:home' } },
    sessionsById: {
      'ord-1': { id: 'ord-1', updatedAt: 100 },
      'ord-2': { id: 'ord-2', updatedAt: 900 },
    },
    bots: [BASE_BOT],
    chatsByBot: {},
    workspaces: WORKSPACES,
  });
  assert.equal(tier5Recent[0].kind, 'workspace');
  assert.equal(tier5Recent[0].workspaceId, 'ws-beta');
  assert.equal(tier5Recent[0].source, 'recent-workspace');

  // Tier 6: falls back to scratchCwd when user has no workspaces and bot has no project dir.
  const tier6 = resolveBotFocusTargets({
    sessionId: 'bot-home-1',
    session: { id: 'bot-home-1', cwd: BASE_BOT.homePath, presentation: { owner: 'dsh-bots:home' } },
    bots: [BASE_BOT],
    chatsByBot: {},
    workspaces: [],
    scratchCwd: 'C:\\Users\\demo\\.wisle\\_no-cwd',
  });
  assert.deepEqual(tier6, [
    { kind: 'no-directory', cwd: 'C:\\Users\\demo\\.wisle\\_no-cwd', source: 'scratch-cwd' },
  ]);
});

test('forkBotSessionToFocusDirectory registers unregistered focus dir, falls back on stale dir, and forks with agentPreset: null', async () => {
  assert.ok(BOT_FORK_OWNERS.includes('dsh-bots:home'));
  assert.ok(BOT_FORK_OWNERS.includes('dsh-whale:assistant'));

  // Auto-registers an unregistered project directory into Workspaces so the new conversation appears in the sidebar.
  const createdWorkspaces = [];
  const forkCalls = [];
  let panelCleared = 0;
  const child1 = await forkBotSessionToFocusDirectory(
    {
      sessionId: 'bot-home-1',
      atSeq: 9,
      session: { id: 'bot-home-1', cwd: BASE_BOT.homePath, presentation: { owner: 'dsh-bots:home' } },
      events: [
        { event: { type: 'tool/call', seq: 7, data: { name: 'pwsh', arguments: JSON.stringify({ cwd: 'C:\\AI\\BrandNewRepo' }) } } },
      ],
      bots: [BASE_BOT],
      chatsByBot: {},
      workspaces: WORKSPACES,
    },
    { atSeq: 9, increaseTitle: true },
    {
      createWorkspace: async (input) => {
        createdWorkspaces.push(input.path);
        return { workspaceId: 'ws-new', path: input.path };
      },
      forkSession: async (opts) => {
        forkCalls.push(opts);
        return 'ordinary-child-1';
      },
      clearPanel: () => { panelCleared += 1; },
    },
  );
  assert.equal(child1, 'ordinary-child-1');
  assert.deepEqual(createdWorkspaces, ['C:\\AI\\BrandNewRepo']);
  assert.deepEqual(forkCalls, [{
    sessionId: 'bot-home-1',
    atSeq: 9,
    increaseTitle: true,
    workspaceId: 'ws-new',
    agentPreset: null,
  }]);
  assert.equal(panelCleared, 1);

  // If registering a stale unregistered directory fails, cleanly advances to the next valid workspace candidate.
  const fallbackForkCalls = [];
  const child2 = await forkBotSessionToFocusDirectory(
    {
      sessionId: 'bot-home-1',
      session: { id: 'bot-home-1', cwd: BASE_BOT.homePath, presentation: { owner: 'dsh-bots:home' } },
      events: [
        { event: { type: 'tool/call', seq: 7, data: { name: 'pwsh', arguments: JSON.stringify({ cwd: 'C:\\AI\\DeletedRepo' }) } } },
      ],
      bots: [BASE_BOT],
      chatsByBot: {},
      workspaces: WORKSPACES,
      lastFocusedWorkspaceId: 'ws-alpha',
    },
    { increaseTitle: true },
    {
      createWorkspace: async () => { throw new Error('ENOENT'); },
      forkSession: async (opts) => {
        fallbackForkCalls.push(opts);
        return 'ordinary-child-2';
      },
    },
  );
  assert.equal(child2, 'ordinary-child-2');
  assert.deepEqual(fallbackForkCalls, [{
    sessionId: 'bot-home-1',
    increaseTitle: true,
    workspaceId: 'ws-alpha',
    agentPreset: null,
  }]);
});
