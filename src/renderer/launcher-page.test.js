'use strict';

// Characterization for the launcher page split (#440): the production page
// loads its code as several classic scripts sharing one global scope. This
// suite drives the real scripts in page order over a fake DOM parsed from
// launcher.html, pinning tab switching, home status, versions, plugins,
// import and settings behavior so a file split can be checked mechanically.

const test = require('node:test');
const assert = require('node:assert/strict');
const kit = require('./launcher-test-kit.cjs');

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
// Values returned by page scripts carry the vm realm's Object.prototype, so
// strict deep-equal comparisons go through a JSON round-trip first.
const plain = (value) => JSON.parse(JSON.stringify(value));

function status(overrides = {}) {
  return {
    ok: true,
    version: '9.9.9',
    config: {},
    routes: [{ id: 'stable', label: '稳定线路', detail: '主线', verified: true },
      { id: 'beta', label: '候选线路', detail: '预发', verified: true }],
    downloadRoute: 'stable',
    desktop: { state: 'ready' },
    components: { items: [] },
    ...overrides,
  };
}

function apiWith(overrides = {}) {
  return {
    launcherStatus: async () => status(),
    componentsList: async () => ({ components: [] }),
    ...overrides,
  };
}

test('every launcher page script evaluates in one shared scope', () => {
  const { context, window: win } = kit.loadLauncherPage({ api: apiWith() });
  for (const name of ['showTab', 'activateTab', 'refreshStatus', 'refreshImport',
    'refreshReleases', 'refreshPlugins', 'installRuntime', 'installTag', 'installDelta',
    'runDesktopAction', 'checkUpdateNow', 'saveSettings', 'renderReleases',
    'renderPluginBoard', 'renderHomeRecovery', 'syncLauncherState', 'bind']) {
    assert.equal(typeof context[name], 'function', `${name} must reach the shared page scope`);
  }
  for (const name of ['appConfirm', 'appNotice', 'launcherButtonBusy', 'dshdErrText']) {
    assert.equal(typeof win[name], 'function', `${name} stays on window for launcher-components.js`);
  }
  assert.equal(typeof win.shellFeedback.mountProgress, 'function');
  assert.equal(typeof win.__launcherComponents.mount, 'function');
});

test('DOMContentLoaded binds controls, mounts feedback surfaces and paints home status', async () => {
  const calls = [];
  const api = apiWith({
    launcherStatus: async () => { calls.push('launcherStatus'); return status({ config: { quitAfterStart: false, autoStartDesktop: false, askOnUpdate: false } }); },
    componentsList: async () => { calls.push('componentsList'); return { components: [] }; },
  });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  assert.ok(calls.includes('launcherStatus'));
  assert.ok(calls.includes('componentsList'));
  assert.equal(doc.getElementById('home-version').textContent, 'v9.9.9');
  assert.match(doc.getElementById('home-status').textContent, /桌面端已就绪/);
  assert.equal(doc.body.dataset.launcherState, 'running');
  assert.equal(doc.getElementById('btn-start').hidden, true);
  assert.equal(doc.getElementById('btn-stop').hidden, false);
  assert.equal(doc.getElementById('opt-quit').checked, false);
  assert.equal(doc.getElementById('opt-auto').checked, false);
  assert.equal(doc.getElementById('opt-ask').checked, false);
  assert.equal(doc.getElementById('rail-route').textContent, '稳定线路');
  assert.ok(doc.querySelector('.shell-feedback-stack'), 'feedback stack mounted');
  // The window controls and the components module mounted real children.
  assert.ok(doc.querySelector('.window-controls [data-act="close"]'));
  assert.ok(doc.getElementById('tab-components').children.length > 0);
});

test('tab clicks switch the visible panel and kick that pane refresh', async () => {
  const calls = [];
  const api = apiWith({
    launcherStatus: async () => { calls.push('launcherStatus'); return status(); },
    listReleases: async () => { calls.push('listReleases'); return { status: 'ok', releases: [] }; },
    pluginForensics: async () => { calls.push('pluginForensics'); return { plugins: [] }; },
    scanImport: async () => { calls.push('scanImport'); return { sessions: [], skills: [], plugins: [], mcp: [], settings: [], presets: [] }; },
  });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  calls.length = 0;

  doc.querySelector('[data-tab="versions"]').click();
  await flush();
  assert.deepEqual(calls, ['listReleases']);
  assert.equal(doc.getElementById('panel-versions').classList.contains('is-active'), true);
  assert.equal(doc.getElementById('panel-versions').hidden, false);
  assert.equal(doc.getElementById('panel-home').hidden, true);

  doc.querySelector('[data-tab="plugins"]').click();
  await flush();
  assert.deepEqual(calls, ['listReleases', 'pluginForensics']);
  assert.equal(doc.getElementById('panel-plugins').hidden, false);

  // [data-goto] links drive the same activation path as the rail tabs.
  doc.querySelector('[data-goto="home"]').click();
  await flush();
  assert.deepEqual(calls, ['listReleases', 'pluginForensics', 'launcherStatus']);
  assert.equal(doc.getElementById('panel-home').hidden, false);
});

test('import scan renders grouped sessions, keeps selections and folds across rescans', async () => {
  const scan = {
    homeDir: 'C:\\home',
    sourceHome: 'C:\\official',
    sourceHasData: true,
    sessions: [
      { rel: 'ws/alpha', title: '会话 A', cwd: 'C:\\home\\ws' },
      { rel: 'ws/beta', title: '会话 B', cwd: 'C:\\home\\ws' },
      { rel: 'other/gamma', unsupported: true },
    ],
    skills: [{ id: 's1', name: 'skill-one', source: 'home' }],
    plugins: [{ name: 'plug', spec: 'v1' }],
    mcp: [{ id: 'm1', name: 'mcp-one', enabled: true }],
    settings: [{ id: 'agents-md' }],
    presets: [{ id: 'p1' }],
  };
  const api = apiWith({ scanImport: async () => scan });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  doc.querySelector('[data-tab="import"]').click();
  await flush();

  assert.match(doc.getElementById('import-source').textContent, /有可导入数据/);
  const sessions = doc.getElementById('import-sessions');
  const clusters = sessions.querySelectorAll('[data-import-cluster]');
  assert.equal(clusters.length, 2, 'two session groups');
  const boxes = sessions.querySelectorAll('input[name="session-rel"]');
  assert.equal(boxes.length, 3);
  assert.equal(boxes.filter((b) => b.disabled).length, 1, 'unsupported session is disabled');
  // The grouped cluster checkbox is checked when all enabled members are.
  assert.equal(clusters[0].checked, true);

  // Uncheck one member, fold the group, then rescan: both choices survive.
  boxes[0].checked = false;
  doc.getElementById('import-board-body').dispatchEvent({ type: 'change', target: boxes[0] });
  await flush();
  assert.match(doc.getElementById('import-sessions-count').textContent, /^1\/3/);
  const fold = sessions.querySelector('[data-import-fold]');
  fold.click();
  await flush();
  assert.equal(fold.getAttribute('aria-expanded'), 'false');
  assert.equal(sessions.querySelector('[data-import-group-item]').hidden, true);

  doc.getElementById('btn-scan').click();
  await flush();
  const boxes2 = doc.getElementById('import-sessions').querySelectorAll('input[name="session-rel"]');
  assert.equal(boxes2[0].checked, false, 'rescan preserves the unchecked choice');
  assert.equal(doc.getElementById('import-sessions').querySelector('[data-import-fold]').getAttribute('aria-expanded'), 'false', 'rescan preserves folds');

  doc.getElementById('btn-import-select-all').click();
  const enabled = doc.getElementById('import-sessions').querySelectorAll('input[name="session-rel"]:not(:disabled)');
  assert.ok(enabled.every((b) => b.checked));
  doc.getElementById('btn-import-select-none').click();
  assert.ok(enabled.every((b) => !b.checked));
});

test('import categories switch panes through click and the summary line follows', async () => {
  const api = apiWith({ scanImport: async () => ({ sessions: [], skills: [{ id: 's1', name: 'x', source: 'home' }], plugins: [], mcp: [], settings: [], presets: [] }) });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  doc.querySelector('[data-tab="import"]').click();
  await flush();
  doc.querySelector('[data-import-cat="skills"]').click();
  assert.equal(doc.querySelector('[data-import-pane="skills"]').hidden, false);
  assert.equal(doc.querySelector('[data-import-pane="sessions"]').hidden, true);
  assert.equal(doc.getElementById('import-board-hint').textContent, '官方 skills、用户技能根与额外目录');
});

test('btn-import posts the checked ids and lands the terminal summary', async () => {
  let payload = null;
  const api = apiWith({
    scanImport: async () => ({
      sessions: [{ rel: 'ws/alpha' }],
      skills: [{ id: 's1', name: 'x', source: 'home' }],
      plugins: [{ name: 'plug', spec: 'v1' }],
      mcp: [{ id: 'm1' }],
      settings: [{ id: 'agents-md' }],
      presets: [{ id: 'p1' }],
    }),
    runImport: async (opts) => { payload = opts; return { ok: true, sessions: [{ rel: 'ws/alpha', status: 'copied' }], plugins: [{ name: 'plug', status: 'installed' }] }; },
  });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  doc.querySelector('[data-tab="import"]').click();
  await flush();
  doc.getElementById('import-overwrite').checked = true;
  doc.getElementById('btn-import').click();
  await flush();
  assert.deepEqual(plain(payload.selectedRels), ['ws/alpha']);
  assert.deepEqual(plain(payload.selectedSkillIds), ['s1']);
  assert.equal(payload.overwrite, true);
  assert.match(payload.opId, /^ui-import-/);
  assert.match(doc.getElementById('import-result').textContent, /会话 已拷 1/);
  assert.equal(doc.getElementById('btn-import').disabled, false);
  assert.equal(doc.getElementById('btn-import-cancel').hidden, true);
});

test('settings toggles post the whole options patch', async () => {
  const saved = [];
  const api = apiWith({ saveLauncherConfig: async (patch) => { saved.push(patch); return { ok: true }; } });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  const auto = doc.getElementById('opt-auto');
  auto.checked = false;
  auto.dispatchEvent({ type: 'change', target: auto });
  await flush();
  assert.deepEqual(plain(saved.at(-1)), { quitAfterStart: true, autoStartDesktop: false, askOnUpdate: true });
});

test('an up-to-date check answers on its own buttons; a failure lands under them', async () => {
  const api = apiWith({
    checkUpdate: async () => ({ status: 'current', currentVersion: '9.9.9' }),
  });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  const btn = doc.getElementById('btn-check-update');
  btn.click();
  await flush();
  assert.equal(btn.dataset.buttonLabel, 'done');
  assert.match(btn.textContent, /已是最新/);
  assert.deepEqual([...doc.querySelectorAll('[data-update-fail]')].map((n) => n.textContent), ['', '']);

  const apiFail = apiWith({ checkUpdate: async () => ({ status: 'error', hint: '连接超时' }) });
  const second = kit.loadLauncherPage({ api: apiFail });
  second.fireDOMContentLoaded();
  await flush();
  second.document.getElementById('btn-check-update-versions').click();
  await flush();
  const failLines = [...second.document.querySelectorAll('[data-update-fail]')].map((n) => n.textContent);
  assert.deepEqual(failLines, ['更新检查失败：连接超时', '更新检查失败：连接超时']);
});

test('route radio picks persist through the shared save flow', async () => {
  const saved = [];
  const api = apiWith({
    saveLauncherConfig: async (patch) => { saved.push(patch); return { ok: true }; },
  });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  const radios = doc.getElementById('route-picker').querySelectorAll('[data-route-pick]');
  assert.equal(radios.length, 2);
  radios[1].click();
  await flush();
  assert.deepEqual(plain(saved), [{ downloadRoute: 'beta' }]);
});

test('the versions route chip opens a listbox and a pick saves the route', async () => {
  const saved = [];
  const api = apiWith({
    saveLauncherConfig: async (patch) => { saved.push(patch); return { ok: true }; },
    listReleases: async () => ({ status: 'ok', releases: [] }),
  });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  const chip = doc.getElementById('rail-route-btn');
  const pop = doc.getElementById('rail-route-pop');
  chip.click();
  await flush();
  assert.equal(pop.hidden, false);
  assert.equal(chip.getAttribute('aria-expanded'), 'true');
  const options = pop.querySelectorAll('[role="option"]');
  assert.equal(options.length, 2);
  options[1].click();
  await flush();
  assert.deepEqual(plain(saved), [{ downloadRoute: 'beta' }]);
  assert.equal(pop.hidden, true);
});

test('plugin forensics render rows whose buttons call the bridge', async () => {
  const calls = [];
  const forensics = { plugins: [{ name: 'dsh-a' }, { name: 'dsh-b', suspect: true }], suspects: [{ name: 'dsh-b' }], evidence: [{ name: 'dsh-b', line: 'boom at dsh-b' }] };
  const api = apiWith({
    pluginForensics: async () => forensics,
    disablePlugin: async (name) => { calls.push(['disablePlugin', name]); return { ok: true, forensics }; },
  });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  doc.querySelector('[data-tab="plugins"]').click();
  await flush();
  const rows = doc.getElementById('plugin-list').querySelectorAll('li');
  assert.equal(rows.length, 2);
  assert.match(doc.getElementById('forensics-summary').textContent, /dsh-b/);
  const disable = doc.getElementById('plugin-list').querySelector('[data-disable="dsh-b"]');
  assert.ok(disable, 'suspect row keeps its disable action');
  disable.click();
  await flush();
  assert.deepEqual(calls, [['disablePlugin', 'dsh-b']]);
});

test('summarizeImport and importProgressText keep their user-facing shapes', () => {
  const { context } = kit.loadLauncherPage({ api: apiWith() });
  const summary = context.summarizeImport({
    ok: true,
    sessions: [{ status: 'copied' }, { status: 'skipped' }],
    skills: [], plugins: [{ status: 'failed', name: 'p', error: 'denied' }],
    mcp: [], settings: [], credentials: [], presets: [],
  });
  assert.match(summary, /会话 已拷 1 · 跳过 1/);
  assert.match(summary, /共 1 项失败/);
  assert.match(summary, /p：denied/);
  assert.equal(context.importProgressText({ phase: 'sessions', done: 2, total: 5, rel: 'a/b' }), '正在导入会话 2/5：a/b');
  assert.equal(context.importProgressText({ phase: 'done' }), '导入完成。');
});

test('component manage dropdown toggles cleanly, closes on outside/Esc, enforces sibling exclusivity, and binds once', async () => {
  const components = [
    {
      id: 'magpie', name: 'Magpie', version: '1.0.2', installedVersion: '1.0.2',
      previousVersion: '1.0.1', state: 'running', kind: 'service', source: 'official',
      capabilities: { canStop: true, canOpen: true, canRollback: true, canUninstall: true },
    },
    {
      id: 'helper', name: 'Helper', version: '2.0.0', installedVersion: '2.0.0',
      state: 'stopped', kind: 'tool',
      capabilities: { canStart: true, canUninstall: true },
    },
  ];
  const api = apiWith({
    componentsList: async () => ({ components }),
  });
  const { document: doc, window: win, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();

  doc.querySelector('[data-tab="components"]').click();
  await flush();

  const tabEl = doc.getElementById('tab-components');
  assert.equal(tabEl.hidden, false);

  const getWraps = () => [...tabEl.querySelectorAll('.comp-manage-wrap')];
  assert.equal(getWraps().length, 2, 'two component rows render manage popovers');
  const [wrapA, wrapB] = getWraps();
  const triggerA = wrapA.querySelector('[data-comp-manage-btn]');
  const triggerB = wrapB.querySelector('[data-comp-manage-btn]');
  const menuA = wrapA.querySelector('.comp-manage-menu');
  const menuB = wrapB.querySelector('.comp-manage-menu');
  const svgA = triggerA.querySelector('svg');
  const isOpen = (wrap) => {
    const trig = wrap.querySelector('[data-comp-manage-btn]');
    const menu = wrap.querySelector('.comp-manage-menu');
    return Boolean(trig && menu && !menu.hidden && trig.getAttribute('aria-expanded') === 'true');
  };

  // Replicate real pointer activation: pointerdown bubbles first, then click toggles menu.
  const activateTrigger = (target) => {
    target.dispatchEvent({ type: 'pointerdown', button: 0 });
    target.dispatchEvent({ type: 'click', button: 0 });
  };

  // 1. Click trigger to open; pointerdown on same trigger (or child svg) must not pre-close it
  //    before click toggles it shut (no close-then-reopen race).
  activateTrigger(triggerA);
  assert.equal(isOpen(wrapA), true);
  assert.equal(isOpen(wrapB), false);

  svgA.dispatchEvent({ type: 'pointerdown', button: 0 });
  assert.equal(isOpen(wrapA), true, 'pointerdown on the open trigger (or child svg) does not pre-close it');
  svgA.dispatchEvent({ type: 'click', button: 0 });
  assert.equal(isOpen(wrapA), false, 'clicking the same trigger again closes the menu');

  // 2. Opening sibling B closes A cleanly.
  activateTrigger(triggerA);
  assert.equal(isOpen(wrapA), true);
  activateTrigger(triggerB);
  assert.equal(isOpen(wrapA), false, 'opening another component manage menu closes the previous one');
  assert.equal(isOpen(wrapB), true);

  // Switch back to A via trigger click.
  activateTrigger(triggerA);
  assert.equal(isOpen(wrapA), true);
  assert.equal(isOpen(wrapB), false, 're-opening A closes sibling B');

  // 3. Clicking inside the open menu container keeps it open; ArrowDown enters menu items.
  menuA.dispatchEvent({ type: 'pointerdown', button: 0 });
  menuA.dispatchEvent({ type: 'click', button: 0 });
  assert.equal(isOpen(wrapA), true, 'clicking inside the manage menu keeps it open');
  triggerA.focus();
  triggerA.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
  assert.ok(doc.activeElement === menuA.querySelector('[role="menuitem"]'), 'ArrowDown moves focus into menuitem');

  // 4. Clicking outside (pointerdown or click, including controls that stop click propagation) closes it.
  doc.getElementById('rail-route-btn').dispatchEvent({ type: 'pointerdown', button: 0 });
  assert.equal(isOpen(wrapA), false, 'outside pointerdown closes the manage menu');

  activateTrigger(triggerA);
  assert.equal(isOpen(wrapA), true);
  tabEl.querySelector('[data-comp-refresh]').dispatchEvent({ type: 'click', button: 0 });
  assert.equal(isOpen(wrapA), false, 'outside click closes the manage menu');

  // 5. Pressing Escape closes the open menu and restores focus to its trigger.
  activateTrigger(triggerA);
  const uninstallBtn = menuA.querySelector('[data-comp-action="uninstall"]');
  uninstallBtn.focus();
  assert.equal(doc.activeElement, uninstallBtn);
  const escEvent = { type: 'keydown', key: 'Escape' };
  doc.dispatchEvent(escEvent);
  assert.equal(isOpen(wrapA), false, 'Escape closes the manage menu');
  assert.equal(escEvent.defaultPrevented, true);
  assert.ok(doc.activeElement === triggerA, 'Escape restores focus to the manage trigger');

  // 6. When app-confirm modal is visible, Escape is left to the modal instead of stealing focus.
  activateTrigger(triggerA);
  const confirmEl = doc.getElementById('app-confirm');
  confirmEl.hidden = false;
  const modalEsc = { type: 'keydown', key: 'Escape' };
  doc.dispatchEvent(modalEsc);
  assert.equal(isOpen(wrapA), true, 'active confirm modal keeps Escape handling');
  confirmEl.hidden = true;
  doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(isOpen(wrapA), false);

  // 7. Re-mounting and refreshing do not leak document-level listeners.
  const listenerCountBefore = doc._listeners.length;
  win.__launcherComponents.mount(tabEl, api);
  await win.__launcherComponents.refresh();
  const otherHost = doc.createElement('section');
  doc.body.appendChild(otherHost);
  win.__launcherComponents.mount(otherHost, api);
  await flush();
  assert.equal(doc._listeners.length, listenerCountBefore, 'repeated mounts/refreshes do not duplicate document listeners');
});

test('components refresh coalesces in-flight requests, keeps post-action callbacks on the queued round, and handles confirm errors/cancel/focus/notices cleanly', async () => {
  let listCalls = [];
  let pendingListResolvers = [];
  let rowState = 'stopped';
  let rowPrevious = '1.0.0';
  let uninstallInfoShouldFail = false;
  const notices = [];
  let progressHandler = null;

  const makeRow = () => ({
    id: 'magpie', name: 'Magpie', version: '1.0.2', installedVersion: '1.0.2',
    previousVersion: rowPrevious, state: rowState, kind: 'service', source: 'official',
    capabilities: { canStart: rowState !== 'running', canStop: rowState === 'running', canOpen: rowState === 'running', canRollback: Boolean(rowPrevious), canUninstall: true },
  });

  let holdStart = false;
  let resolveStart = null;
  const api = apiWith({
    onComponentsProgress: (fn) => { progressHandler = fn; return () => {}; },
    componentsList: (opts) => {
      listCalls.push(opts || null);
      return new Promise((resolve, reject) => {
        pendingListResolvers.push({ resolve, reject });
      });
    },
    componentsStart: async () => {
      if (holdStart) {
        await new Promise((resolve) => { resolveStart = resolve; });
      }
      rowState = 'running';
      return { ok: true };
    },
    componentsStop: async () => {
      await new Promise((resolve) => { resolveStart = resolve; });
      rowState = 'stopped';
      return { ok: true };
    },
    componentsRollback: async () => {
      rowState = 'stopped';
      rowPrevious = '1.0.2';
      return { ok: true };
    },
    componentsUninstallInfo: async () => {
      if (uninstallInfoShouldFail) throw new Error('无法读取卸载详情');
      return { defaultModel: false, sharedConfig: false };
    },
    componentsUninstall: async () => ({ ok: true }),
  });

  const { document: doc, window: win, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  const origNotice = win.appNotice;
  win.appNotice = async (opts) => { notices.push(opts); return origNotice(opts); };

  fireDOMContentLoaded();
  await flush();
  // Resolve initial mount list
  pendingListResolvers.shift().resolve({ components: [makeRow()] });
  await flush();

  doc.querySelector('[data-tab="components"]').click();
  await flush();
  // Resolve tab-activation refresh (if triggered) or start a background refresh(false)
  while (pendingListResolvers.length) {
    pendingListResolvers.shift().resolve({ components: [makeRow()] });
    await flush();
  }

  listCalls = [];
  // 1. In-flight refresh(false) while componentsStart completes -> queued second refresh renders 'running', and releasePending runs only on the queued round
  const staleRefresh = win.__launcherComponents.refresh(false);
  const startBtn = doc.querySelector('#tab-components [data-comp-action="start"]');
  startBtn.focus();
  startBtn.click();
  await flush();
  assert.equal(listCalls.length, 1);
  // Old refresh resolves with stale 'stopped' snapshot while action already mutated rowState to 'running'
  pendingListResolvers.shift().resolve({
    components: [{
      id: 'magpie', name: 'Magpie', version: '1.0.2', installedVersion: '1.0.2',
      previousVersion: '1.0.0', state: 'stopped', kind: 'service', source: 'official',
      capabilities: { canStart: true, canRollback: true, canUninstall: true },
    }],
  });
  await flush();
  // Must have issued a second componentsList for the queued post-action refresh before staleRefresh settles
  assert.equal(listCalls.length, 2);
  pendingListResolvers.shift().resolve({ components: [makeRow()] });
  await staleRefresh;
  await flush();
  assert.ok(doc.querySelector('#tab-components [data-comp-action="stop"]'), 'queued refresh renders updated running state');

  // 2. In-flight refresh(false) + manual refresh(true) -> second round issues { refresh: true }
  listCalls = [];
  const bg = win.__launcherComponents.refresh(false);
  const manual = win.__launcherComponents.refresh(true);
  assert.equal(listCalls.length, 1);
  pendingListResolvers.shift().resolve({ components: [makeRow()] });
  await flush();
  assert.equal(listCalls.length, 2);
  assert.deepEqual(plain(listCalls[1]), { refresh: true });
  // Manual refresh failure when rows already exist triggers appNotice
  pendingListResolvers.shift().reject(new Error('network down'));
  await Promise.all([bg, manual]);
  await flush();
  assert.ok(notices.some((n) => n.title === '刷新组件失败' && n.tone === 'error'));

  // 3. promptUninstall rejection is caught in runAction (no unhandledRejection) and recorded on the row
  uninstallInfoShouldFail = true;
  const uninstallBtn = doc.querySelector('#tab-components [data-comp-action="uninstall"]');
  uninstallBtn.click();
  await flush();
  assert.equal(listCalls.length, 3);
  pendingListResolvers.shift().resolve({ components: [makeRow()] });
  await flush();
  assert.match(doc.querySelector('#tab-components [data-comp-failure]').textContent, /无法读取卸载详情/);

  // 4. Cancelling rollback keeps existing failure line and issues NO backend refresh()
  const listCountBeforeCancel = listCalls.length;
  const rollbackBtn = doc.querySelector('#tab-components [data-comp-action="rollback"]');
  rollbackBtn.click();
  await flush();
  doc.getElementById('app-confirm-cancel').click();
  await flush();
  assert.equal(listCalls.length, listCountBeforeCancel, 'cancelling confirm must not call componentsList');
  assert.match(doc.querySelector('#tab-components [data-comp-failure]').textContent, /无法读取卸载详情/, 'cancelling confirm preserves prior failure');

  // 5. Confirming rollback rebuilds DOM with closed manage menu and restores focus to [data-comp-manage-btn]
  doc.querySelector('#tab-components [data-comp-manage-btn]').click();
  rollbackBtn.focus();
  rollbackBtn.click();
  await flush();
  doc.getElementById('app-confirm-ok').click();
  await flush();
  pendingListResolvers.shift().resolve({ components: [makeRow()] });
  await flush();
  assert.equal(doc.querySelector('#tab-components .comp-manage-menu').hidden, true);
  assert.ok(doc.activeElement === doc.querySelector('#tab-components [data-comp-manage-btn]'));

  // 6. buttonLabel omits trailing ellipsis for terminal 'done'/'error' progress phases
  holdStart = true;
  const startAgainBtn = doc.querySelector('#tab-components [data-comp-action="start"]');
  startAgainBtn.click();
  await flush();
  progressHandler?.({ id: 'magpie', phase: 'done' });
  assert.equal(startAgainBtn.querySelector('.shell-button-label-text')?.textContent, '完成');
  progressHandler?.({ id: 'magpie', phase: 'error' });
  assert.equal(startAgainBtn.querySelector('.shell-button-label-text')?.textContent, '失败');
  resolveStart?.();
  await flush();
  while (pendingListResolvers.length) {
    pendingListResolvers.shift().resolve({ components: [makeRow()] });
    await flush();
  }
});

test('onDesktopStopped, onDesktopReady, and foreground focus/visibility events sync status and components (throttled)', async () => {
  let fakeNow = 10_000;
  const winListeners = new Map();
  const win = {
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener: () => {},
  };
  let stoppedCb = null;
  let readyCb = null;
  let statusCalls = 0;
  let compCalls = 0;
  let desktopState = 'ready';
  const api = apiWith({
    launcherStatus: async () => {
      statusCalls += 1;
      return status({ desktop: { state: desktopState } });
    },
    componentsList: async () => {
      compCalls += 1;
      return { components: [] };
    },
    onDesktopStopped: (cb) => { stoppedCb = cb; return () => {}; },
    onDesktopReady: (cb) => { readyCb = cb; return () => {}; },
  });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({
    api,
    window: win,
    sandbox: { Date: Object.assign(function (...a) { return new Date(...a); }, Date, { now: () => fakeNow }) },
  });
  doc.visibilityState = 'visible';
  fireDOMContentLoaded();
  await flush();
  const initStatus = statusCalls;
  const initComp = compCalls;

  desktopState = 'stopped';
  stoppedCb();
  await flush();
  assert.equal(statusCalls, initStatus + 1);
  assert.equal(compCalls, initComp + 1);
  assert.equal(doc.body.dataset.launcherState, 'installed');
  assert.equal(doc.getElementById('btn-start').hidden, false);
  assert.equal(doc.getElementById('btn-stop').hidden, true);

  desktopState = 'ready';
  readyCb();
  await flush();
  assert.equal(statusCalls, initStatus + 2);
  assert.equal(compCalls, initComp + 2);

  // Foreground focus refreshes once, then throttles within 1500ms, then resumes after throttle window.
  for (const fn of winListeners.get('focus') || []) fn();
  await flush();
  assert.equal(statusCalls, initStatus + 3);
  assert.equal(compCalls, initComp + 3);

  fakeNow += 500;
  kit.dispatch(doc, { type: 'visibilitychange' });
  await flush();
  assert.equal(statusCalls, initStatus + 3, 'throttled within 1500ms');

  fakeNow += 2000;
  kit.dispatch(doc, { type: 'visibilitychange' });
  await flush();
  assert.equal(statusCalls, initStatus + 4);
  assert.equal(compCalls, initComp + 4);
});

test('adoptUpdateCenter defers listReleases off the Versions tab until activating versions', async () => {
  let releasesCalls = 0;
  const updateState = { phase: 'available', latest: 'v0.9.9', releaseNotes: 'notes' };
  const api = apiWith({
    listReleases: async () => {
      releasesCalls += 1;
      return { status: 'ok', releases: [] };
    },
    updateCenter: {
      state: async () => updateState,
      onState: () => () => {},
    },
  });
  const { context, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  assert.equal(releasesCalls, 0, 'cold Home init does not eagerly fetch all releases');

  context.activateTab('versions');
  await flush();
  assert.equal(releasesCalls, 1, 'entering Versions tab fetches release list');
});

test('Slim mode hides #opt-quit, updates #opt-auto copy, and omits quitAfterStart from saveLauncherConfig', async () => {
  const saved = [];
  const api = apiWith({
    launcherStatus: async () => status({
      launcherPackage: true,
      config: { quitAfterStart: false, autoStartDesktop: true, askOnUpdate: true, closeToTray: true },
    }),
    saveLauncherConfig: async (patch) => { saved.push(patch); return { ok: true }; },
  });
  const { document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();
  const quitRow = doc.getElementById('opt-quit').closest('.switch-row');
  const autoDesc = doc.getElementById('opt-auto').closest('.switch-row').querySelector('.switch-desc');
  assert.equal(quitRow.hidden, true);
  assert.match(autoDesc.textContent, /独立保存于启动器配置/);
  assert.equal(doc.getElementById('row-opt-tray').hidden, false);

  doc.getElementById('opt-auto').checked = false;
  doc.getElementById('opt-auto').dispatchEvent({ type: 'change', currentTarget: doc.getElementById('opt-auto') });
  await flush();
  assert.equal(saved.length, 1);
  assert.equal('quitAfterStart' in saved[0], false);
  assert.equal(saved[0].autoStartDesktop, false);
  assert.equal(saved[0].closeToTray, true);
});

test('Slim import marks #import-slim-note and disables categories; Full import handles pick-source reset, extra skill dir removal, and busy toolbar', async () => {
  const scanPayload = {
    sourceHome: 'C:\\official-home',
    hasAttachments: true,
    sessions: [{ rel: 'ws/s1.jsonl', id: 's1', title: '会话一' }],
    skills: [{ id: 'sk1', name: 'sk1', source: 'home' }],
    plugins: [{ name: 'pl1', spec: 'pl1@1.0.0' }],
    mcp: [{ id: 'm1', name: 'M1', endpoint: 'http://localhost' }],
    settings: [{ id: 'ui-theme' }],
    presets: [{ id: 'pr1' }],
  };
  const slimKit = kit.loadLauncherPage({
    api: apiWith({
      launcherStatus: async () => status({ launcherPackage: true }),
      scanImport: async () => scanPayload,
    }),
  });
  slimKit.fireDOMContentLoaded();
  await flush();
  slimKit.context.activateTab('import');
  await flush();
  const sDoc = slimKit.document;
  assert.equal(sDoc.getElementById('import-slim-note').hidden, false);
  assert.equal(sDoc.getElementById('btn-import').disabled, true);
  for (const name of ['session-rel', 'skill-id', 'plugin-name', 'mcp-id', 'setting-id', 'preset-id']) {
    const boxes = [...sDoc.querySelectorAll(`input[name="${name}"]`)];
    assert.ok(boxes.length > 0 && boxes.every((box) => box.disabled), `${name} disabled in Slim`);
  }

  let pickSourceCount = 0;
  let resolveRun = null;
  const fullCalls = [];
  const fullKit = kit.loadLauncherPage({
    api: apiWith({
      launcherStatus: async () => status({ launcherPackage: false }),
      pickImportSource: async () => `C:\\picked-${++pickSourceCount}`,
      pickSkillDir: async () => 'C:\\extra-skills',
      scanImport: async (opts) => { fullCalls.push(opts); return scanPayload; },
      runImport: () => new Promise((r) => { resolveRun = r; }),
    }),
  });
  fullKit.fireDOMContentLoaded();
  await flush();
  fullKit.context.activateTab('import');
  await flush();
  const fDoc = fullKit.document;

  // Uncheck skill-id, then change import source: reset importListRendered should re-select default items.
  fDoc.querySelector('input[name="skill-id"]').checked = false;
  fDoc.getElementById('btn-pick-source').click();
  await flush();
  assert.equal(fDoc.querySelector('input[name="skill-id"]').checked, true, 'pick-source resets default selection');

  // Add extra skill directory, inspect removable row, then remove it and confirm rescan omits it.
  fDoc.getElementById('btn-pick-skill').click();
  await flush();
  assert.equal(fDoc.getElementById('import-extra-skill-dirs').hidden, false);
  const removeBtn = fDoc.querySelector('[data-remove-skill-dir="C:\\\\extra-skills"]')
    || fDoc.querySelector('[data-remove-skill-dir]');
  assert.ok(removeBtn, 'extra skill dir row has remove button');
  assert.ok(fullCalls.at(-1).extraSkillDirs.includes('C:\\extra-skills'));

  removeBtn.click();
  await flush();
  assert.equal(fDoc.getElementById('import-extra-skill-dirs').hidden, true);
  assert.equal(fullCalls.at(-1).extraSkillDirs.length, 0);

  // Starting import disables toolbar buttons and re-enables them when run settles.
  fDoc.getElementById('btn-import').click();
  await flush();
  assert.equal(fDoc.getElementById('btn-pick-source').disabled, true);
  assert.equal(fDoc.getElementById('btn-scan').disabled, true);
  assert.equal(fDoc.getElementById('btn-pick-skill').disabled, true);
  resolveRun({ ok: true, sessions: [], skills: [], plugins: [], mcp: [], settings: [], presets: [] });
  await flush();
  assert.equal(fDoc.getElementById('btn-pick-source').disabled, false);
  assert.equal(fDoc.getElementById('btn-scan').disabled, false);
  assert.equal(fDoc.getElementById('btn-pick-skill').disabled, false);
});

test('explicit desktop failure opens #home-recovery and keeps #home-status.title; cancel button wires during installTag', async () => {
  let resolveInstall = null;
  let cancelCount = 0;
  let routeCompRefreshes = 0;
  const api = apiWith({
    launcherStatus: async () => status({ desktop: { state: 'stopped' } }),
    componentsList: async () => { routeCompRefreshes += 1; return { components: [] }; },
    saveLauncherConfig: async () => ({ ok: true }),
    startDesktop: async () => ({ ok: false, error: 'runtime-spawn-failed' }),
    installRelease: () => new Promise((r) => { resolveInstall = r; }),
    cancelRuntimeInstall: async () => { cancelCount += 1; return { ok: true }; },
  });
  const { context, document: doc, fireDOMContentLoaded } = kit.loadLauncherPage({ api });
  fireDOMContentLoaded();
  await flush();

  await context.runDesktopAction('startDesktop');
  await flush();
  assert.equal(doc.getElementById('home-recovery').open, true);
  assert.equal(doc.getElementById('home-status').title, doc.getElementById('home-status').textContent);

  // Opening both route-pop and app-confirm: Escape closes ONLY confirm, leaving route-pop open.
  const chip = doc.getElementById('rail-route-btn');
  const pop = doc.getElementById('rail-route-pop');
  chip.click();
  assert.equal(pop.hidden, false);
  const confirmPromise = context.appConfirm({ title: '确认', body: 'test' });
  doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(await confirmPromise, false);
  assert.equal(doc.getElementById('app-confirm').hidden, true);
  assert.equal(pop.hidden, false, 'Escape while confirm open does not dismiss underlying route-pop');

  // Switching download route triggers components refresh.
  const beforeCompRefreshes = routeCompRefreshes;
  await context.issueRouteSave(api, 'beta', context.refreshStatus, context.setHint, context.errText);
  await flush();
  assert.ok(routeCompRefreshes > beforeCompRefreshes, 'switching download route refreshes components');

  // Version install wires #btn-version-install-cancel visibility and cancel IPC.
  const cancelBtn = doc.getElementById('btn-version-install-cancel');
  assert.equal(cancelBtn.hidden, true);
  const triggerBtn = doc.createElement('button');
  const installDone = context.installTag('v1.2.3', 'update', triggerBtn);
  await flush();
  assert.equal(cancelBtn.hidden, false);
  cancelBtn.click();
  await flush();
  assert.equal(cancelCount, 1);
  resolveInstall({ ok: true });
  await installDone;
  assert.equal(cancelBtn.hidden, true);
});
