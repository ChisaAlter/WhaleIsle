const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const css = fs.readFileSync(path.join(__dirname, '../renderer/update-dialog.css'), 'utf8');
const renderer = fs.readFileSync(path.join(__dirname, '../renderer/update-dialog.js'), 'utf8');
const main = fs.readFileSync(path.join(__dirname, 'update-dialog.js'), 'utf8');

test('dialog scrim follows the shell silhouette radius instead of painting square corners', () => {
  // The overlay covers the parent's bounds exactly; a square scrim paints the
  // transparent corner gaps, and over dark wallpaper the rounded edge goes
  // unreadable — the shell looks square on that side.
  assert.match(css, /body::before\s*\{[^}]*border-radius:\s*20px/);
});

test('maximized parents lose the scrim radius entirely', () => {
  assert.match(css, /html\[data-window-maximized\]\s*body::before\s*\{[^}]*border-radius:\s*0/);
});

test('view payload carries the effective maximized state and the renderer applies it', () => {
  assert.match(main, /maximized:\s*isEffectivelyMaximized\(parent\)/);
  assert.match(renderer, /toggleAttribute\('data-window-maximized', Boolean\(state\.maximized\)\)/);
});

test('the maximized flag re-syncs while the dialog stays open on parent geometry changes', () => {
  assert.match(main, /parent\.on\('resize',\s*syncMaximized\)/);
  assert.match(main, /parent\.on\('moved',\s*syncMaximized\)/);
});

test('stale-revision pushes still update the scrim radius', () => {
  assert.match(renderer, /state\.revision <= view\.revision\) \{\s*applyWindowState\(state\); return;/);
});

function dialogFixture() {
  const handlers = new Map();
  const window = new EventEmitter();
  const parent = new EventEmitter();
  parent.isDestroyed = () => false;
  window.isDestroyed = () => false;
  window.destroy = () => {};
  window.loadURL = async () => {};
  window.webContents = new EventEmitter();
  window.webContents.mainFrame = { url: 'file:///update-dialog.html' };
  window.webContents.send = () => {};
  const context = vm.createContext({
    module: { exports: {} }, setTimeout, clearTimeout,
    require: (name) => {
      if (name === 'electron') {
        return { ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), removeHandler: (channel) => handlers.delete(channel) } };
      }
      if (name === './ipc-register') return require('./ipc-register');
      return { currentTheme: () => ({ scheme: 'light' }), isEffectivelyMaximized: () => false };
    },
  });
  vm.runInContext(main, context);
  const { ShellConfirmDialog, UPDATE_DIALOG_IPC } = context.module.exports;
  const dialog = new ShellConfirmDialog('preload', 'file:///update-dialog.html', { create: () => window });
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  return { dialog, parent, respond: (...args) => handlers.get(UPDATE_DIALOG_IPC.respond)(event, ...args) };
}

test('accepted download mode is validated against the main-owned available choices', async () => {
  const f = dialogFixture();
  const answer = f.dialog.show(f.parent, {
    buttons: ['下载并更新', '稍后'], cancelId: 1,
    downloadMethods: [{ id: 'delta', disabledReason: '旧安装器缓存缺失' }, { id: 'full' }],
  });
  assert.throws(() => f.respond(1, 0, 'delta'), /unavailable download method/);
  assert.throws(() => f.respond(1, 0, 'invalid'), /unavailable download method/);
  assert.throws(() => f.respond(1, 0), /unavailable download method/);
  f.respond(1, 0, 'full');
  assert.equal(JSON.stringify(await answer), JSON.stringify({ response: 0, downloadMode: 'full' }));
  f.dialog.dispose();
});

test('only update confirmations carry the complete language-tab content', () => {
  const f = dialogFixture();
  const detailTabs = [
    { id: 'zh-CN', label: '中文', text: '完整中文说明' },
    { id: 'en', label: 'English', text: 'Complete English notes' },
  ];
  void f.dialog.show(f.parent, { kind: 'update', detail: 'Native dialog reading text', detailTabs });
  assert.deepEqual(f.dialog.active.view.detailTabs, detailTabs);
  assert.equal(f.dialog.active.view.detail, 'Native dialog reading text');
  void f.dialog.show(f.parent, { detail: '普通确认', detailTabs });
  assert.equal(f.dialog.active.view.detailTabs.length, 0);
  assert.equal(f.dialog.active.view.detail, '普通确认');
  f.dialog.dispose();
});

test('both available download choices survive confirmation and cancellation never selects a mode', async () => {
  for (const mode of ['delta', 'full']) {
    const f = dialogFixture();
    const answer = f.dialog.show(f.parent, {
      buttons: ['下载并更新', '稍后'], cancelId: 1,
      downloadMethods: [{ id: 'delta' }, { id: 'full' }],
    });
    f.respond(1, 0, mode);
    assert.equal((await answer).downloadMode, mode);
    const cancelled = f.dialog.show(f.parent, {
      buttons: ['下载并更新', '稍后'], cancelId: 1,
      downloadMethods: [{ id: 'delta' }, { id: 'full' }],
    });
    assert.throws(() => f.respond(1, 0, mode), /stale response/);
    f.respond(2, 1, mode);
    assert.equal(JSON.stringify(await cancelled), JSON.stringify({ response: 1 }));
    f.dialog.dispose();
  }
});

test('ShellConfirmDialog forwards sanitized tone, attribution, and requestSection into view', () => {
  const f = dialogFixture();
  void f.dialog.show(f.parent, {
    title: 't',
    message: 'm',
    tone: 'danger',
    attribution: { source: '来自bot_reply的请求', level: '判定等级：破坏性', tone: 'danger' },
    requestSection: { caption: '请求内容', summary: '删除记录', details: 'id=1', hint: '', isSecret: false },
  });
  assert.equal(f.dialog.active.view.tone, 'danger');
  assert.deepEqual(JSON.parse(JSON.stringify(f.dialog.active.view.attribution)), {
    source: '来自bot_reply的请求',
    level: '判定等级：破坏性',
    tone: 'danger',
  });
  assert.deepEqual(JSON.parse(JSON.stringify(f.dialog.active.view.requestSection)), {
    caption: '请求内容',
    summary: '删除记录',
    details: 'id=1',
    hint: '',
    isSecret: false,
  });
  void f.dialog.show(f.parent, {
    title: 'fallback',
    message: 'm',
    type: 'warning',
    tone: 'bogus',
  });
  assert.equal(f.dialog.active.view.tone, 'warning');
  assert.equal(f.dialog.active.view.attribution, null);
  assert.equal(f.dialog.active.view.requestSection, null);
  f.dialog.dispose();
});

test('update-dialog.css follows DSHD design-language token and geometry rules', () => {
  assert.match(css, /border-radius:\s*var\(--dsw-radius-dialog\)/);
  assert.match(css, /border-radius:\s*var\(--dsw-radius-button\)/);
  assert.match(css, /max-height:\s*min\(560px,\s*calc\(100vh - 64px\)\)/);
  assert.match(css, /\.request-details-box\[data-collapsible="true"\] \.request-details\s*\{[^}]*max-height:\s*min\(220px,\s*32vh\)/);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}|rgba?\(/);
  assert.doesNotMatch(css, /data-ds-dark-theme|data-theme|prefers-color-scheme/);
  assert.doesNotMatch(css, /::-webkit-scrollbar/);
});

test('ShellConfirmDialog.showQueued serializes concurrent dialogs without cancelling the active prompt', async () => {
  const f = dialogFixture();
  const first = f.dialog.showQueued(f.parent, { buttons: ['允许', '拒绝'], cancelId: 1, title: 'first' });
  const secondController = new AbortController();
  const second = f.dialog.showQueued(f.parent, { buttons: ['继续', '取消'], cancelId: 1, title: 'second', signal: secondController.signal });
  const third = f.dialog.showQueued(f.parent, { buttons: ['确定', '取消'], cancelId: 1, title: 'third' });

  await new Promise(setImmediate);
  assert.equal(f.dialog.active.view.title, 'first');

  // Aborting a queued second prompt resolves it immediately without disturbing the active first prompt.
  secondController.abort();
  assert.equal(JSON.stringify(await second), JSON.stringify({ response: 1 }));
  assert.equal(f.dialog.active.view.title, 'first');

  f.respond(1, 0);
  assert.equal(JSON.stringify(await first), JSON.stringify({ response: 0 }));
  await new Promise(setImmediate);
  assert.equal(f.dialog.active.view.title, 'third');
  f.respond(2, 1);
  assert.equal(JSON.stringify(await third), JSON.stringify({ response: 1 }));
  f.dialog.dispose();
});

function rendererDomFixture() {
  const elements = new Map();
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (name) => set.add(name),
      remove: (name) => set.delete(name),
      toggle: (name, force) => {
        if (force === undefined) {
          if (set.has(name)) set.delete(name); else set.add(name);
        } else if (force) set.add(name);
        else set.delete(name);
      },
      contains: (name) => set.has(name),
    };
  };
  const makeElement = (tag, id = '') => {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      hidden: false,
      disabled: false,
      tabIndex: 0,
      scrollTop: 0,
      textContent: '',
      className: '',
      lang: '',
      type: '',
      open: false,
      dataset: {},
      style: {},
      children: [],
      classList: makeClassList(),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      removeAttribute: (k) => attrs.delete(k),
      toggleAttribute: (k, force) => {
        const next = force === undefined ? !attrs.has(k) : Boolean(force);
        if (next) attrs.set(k, ''); else attrs.delete(k);
        return next;
      },
      hasAttribute: (k) => attrs.has(k),
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      click: () => {
        for (const fn of listeners.get('click') || []) fn({ preventDefault() {} });
      },
      focus() {},
      closest: () => null,
      replaceChildren(...nodes) { this.children = nodes; },
      append(...nodes) { this.children.push(...nodes); },
    };
    if (id) elements.set(id, el);
    return el;
  };

  for (const [tag, id] of [
    ['main', 'dialog'],
    ['span', 'tone-icon'],
    ['h1', 'title'],
    ['button', 'close'],
    ['div', 'context'],
    ['fieldset', 'download-methods'],
    ['div', 'download-method-options'],
    ['div', 'notes-tabs'],
    ['div', 'content'],
    ['p', 'detail'],
    ['section', 'request-card'],
    ['div', 'request-caption'],
    ['p', 'request-summary'],
    ['pre', 'request-secret'],
    ['div', 'request-meta'],
    ['div', 'request-details-box'],
    ['button', 'request-details-toggle'],
    ['span', 'request-details-toggle-label'],
    ['div', 'request-details'],
    ['p', 'request-hint'],
    ['details', 'technical-details'],
    ['summary', 'technical-details-label'],
    ['pre', 'technical-details-content'],
    ['div', 'actions'],
  ]) {
    makeElement(tag, id);
  }
  const mainEl = elements.get('dialog');
  const docListeners = new Map();
  const doc = {
    documentElement: makeElement('html'),
    body: makeElement('body'),
    activeElement: null,
    getElementById: (id) => elements.get(id) || null,
    querySelector: (sel) => (sel === 'main' ? mainEl : null),
    querySelectorAll: () => [],
    createElement: (tag) => makeElement(tag),
    createElementNS: (_ns, tag) => makeElement(tag),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };

  let onChange;
  const win = {
    dshUpdateDialog: {
      subscribe: (fn) => { onChange = fn; return () => {}; },
      status: async () => null,
      respond: async () => {},
      onTheme: () => {},
    },
    addEventListener() {},
  };

  vm.runInNewContext(renderer, { window: win, document: doc, console });
  return {
    elements,
    pushState(state) { onChange(state); },
  };
}

test('confirmation dialog splits metadata, collapses long details by default, toggles, resets on next revision, and preserves short/secret behavior', () => {
  const f = rendererDomFixture();
  const baseState = {
    locale: 'zh-CN',
    title: '助理请求运行代码',
    message: '助理请求运行代码',
    kind: 'confirmation',
    tone: 'warning',
    context: '来自acp_delegate / delegate的请求 · 判定等级：代码执行',
    attribution: { source: '来自acp_delegate / delegate的请求', level: '判定等级：代码执行', tone: 'warning' },
    detail: '',
    technicalDetails: '',
    technicalDetailsLabel: '技术细节',
    buttons: ['拒绝', '允许一次'],
    cancelId: 0,
    closeLabel: '关闭',
    dangerIds: [1],
    scheme: 'light',
    maximized: false,
  };

  // 1. acp_delegate-style request: metadata visible, long prompt collapsed by default
  const longPrompt = 'P'.repeat(500);
  f.pushState({
    ...baseState,
    revision: 1,
    requestSection: {
      caption: '请求内容',
      summary: '在已配置代理 codex 上启动一个可以执行命令的子任务',
      details: `目标目录：/repo\n模型：gpt-6.1-sol | 隔离：shared\n\n${longPrompt}`,
      hint: '',
      isSecret: false,
    },
  });
  const metaEl = f.elements.get('request-meta');
  const detailsBox = f.elements.get('request-details-box');
  const toggleEl = f.elements.get('request-details-toggle');
  const toggleLabelEl = f.elements.get('request-details-toggle-label');
  const detailsEl = f.elements.get('request-details');
  assert.equal(metaEl.hidden, false);
  assert.equal(metaEl.textContent, '目标目录：/repo\n模型：gpt-6.1-sol | 隔离：shared');
  assert.equal(detailsBox.hidden, false);
  assert.equal(detailsBox.dataset.collapsible, 'true');
  assert.equal(toggleEl.hidden, false);
  assert.equal(toggleEl.getAttribute('aria-expanded'), 'false');
  assert.match(toggleLabelEl.textContent, /展开详细内容（共 500 字）/);
  assert.equal(detailsEl.hidden, true);
  assert.equal(detailsEl.textContent, longPrompt);

  toggleEl.click();
  assert.equal(toggleEl.getAttribute('aria-expanded'), 'true');
  assert.equal(toggleLabelEl.textContent, '收起详细内容');
  assert.equal(detailsEl.hidden, false);
  assert.equal(detailsEl.tabIndex, 0);

  // 2. Single long unsplit block (e.g. 300-char JSON): no meta box, collapsed by default
  const longJson = 'J'.repeat(300);
  f.pushState({
    ...baseState,
    revision: 2,
    requestSection: {
      caption: '请求内容',
      summary: '修改配置',
      details: longJson,
      hint: '',
      isSecret: false,
    },
  });
  assert.equal(metaEl.hidden, true);
  assert.equal(detailsBox.hidden, false);
  assert.equal(detailsBox.dataset.collapsible, 'true');
  assert.equal(toggleEl.hidden, false);
  assert.equal(toggleEl.getAttribute('aria-expanded'), 'false');
  assert.equal(detailsEl.hidden, true);
  toggleEl.click();
  assert.equal(detailsEl.hidden, false);
  assert.equal(detailsEl.textContent, longJson);

  // 3. Short details: shown directly without toggle button
  f.pushState({
    ...baseState,
    revision: 3,
    requestSection: {
      caption: '请求内容',
      summary: '删除记录',
      details: 'id=1',
      hint: '',
      isSecret: false,
    },
  });
  assert.equal(metaEl.hidden, true);
  assert.equal(detailsBox.hidden, false);
  assert.equal(detailsBox.dataset.collapsible, 'false');
  assert.equal(toggleEl.hidden, true);
  assert.equal(detailsEl.hidden, false);
  assert.equal(detailsEl.textContent, 'id=1');

  // 4. Secret dialog: uses #request-secret only, hides meta and details box
  const secretEl = f.elements.get('request-secret');
  f.pushState({
    ...baseState,
    revision: 4,
    requestSection: {
      caption: '请求内容',
      summary: '授权码',
      details: 'tok-999',
      hint: '仅显示一次',
      isSecret: true,
    },
  });
  assert.equal(secretEl.hidden, false);
  assert.equal(secretEl.textContent, 'tok-999');
  assert.equal(metaEl.hidden, true);
  assert.equal(detailsBox.hidden, true);
});
