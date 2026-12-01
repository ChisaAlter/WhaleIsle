import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { apply as applyHost, name as hostName } from '../lib/index.js';
import { translateCloud } from '../client-src/locales.js';
import { createCloudStore } from '../client-src/cloud-store.js';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Minimal deterministic React + UI-primitives mock enabling full execution of
 * both `client-src/*` components and the bundled `client/client.js` output in Node tests.
 */
function createUiHarness(initialState, extraOptions = {}) {
  let state = { ...initialState };
  const apiCalls = [];
  const stateListeners = new Set();

  const cloudApi = {
    async getState() { return { ...state }; },
    async setServer(payload) {
      apiCalls.push(['setServer', payload]);
      state = { ...state, serverMode: payload.mode, serverOrigin: payload.serverOrigin ?? state.serverOrigin };
      return { ...state };
    },
    async signInOAuth(opts) {
      apiCalls.push(['signInOAuth', opts]);
      return { ok: true };
    },
    async signInPassword(payload) {
      apiCalls.push(['signInPassword', payload]);
      return { ok: true };
    },
    async signOut() {
      apiCalls.push(['signOut']);
      state = { ...state, signedIn: false, user: null, activeSpaceId: '', spaces: [], deviceState: 'signed-out', proxyBaseUrl: null };
      for (const fn of [...stateListeners]) fn(state);
      return { ok: true };
    },
    async confirmForeignDevice(payload) {
      apiCalls.push(['confirmForeignDevice', payload]);
      if (payload.action === 'replace') state = { ...state, deviceState: 'active' };
      return { ok: true };
    },
    async listDevices(opts) {
      apiCalls.push(['listDevices', opts]);
      return state.devices || [{ deviceId: 'dev-1', name: 'Workstation', state: state.deviceState || 'active', isCurrent: true }];
    },
    async revokeDevice(payload) {
      apiCalls.push(['revokeDevice', payload]);
      return { ok: true };
    },
    async setTrustMode(payload) {
      apiCalls.push(['setTrustMode', payload]);
      state = { ...state, trustMode: payload.mode };
      return { ok: true };
    },
    async grantStanding(payload) {
      apiCalls.push(['grantStanding', payload]);
      const grant = { grantId: 'g-new', ...payload };
      state = { ...state, standingGrants: [...(state.standingGrants || []), grant] };
      return grant;
    },
    async revokeStanding(payload) {
      apiCalls.push(['revokeStanding', payload]);
      state = { ...state, standingGrants: (state.standingGrants || []).filter((g) => g.grantId !== payload.grantId) };
      return { ok: true };
    },
    async listSyncedCredentials(opts) {
      apiCalls.push(['listSyncedCredentials', opts]);
      return state.syncedCredentials || [];
    },
    async setCredentialSync(payload) {
      apiCalls.push(['setCredentialSync', payload]);
      const next = (state.syncedCredentials || []).filter(
        (c) => !(c.provider === payload.provider && c.scope === payload.scope),
      );
      next.push({ provider: payload.provider, scope: payload.scope, enabled: payload.enabled });
      state = { ...state, syncedCredentials: next };
      return { ok: true };
    },
    async setModelRouting(payload) {
      apiCalls.push(['setModelRouting', payload]);
      return { ok: true };
    },
    async handoffToLocal(payload) {
      apiCalls.push(['handoffToLocal', payload]);
      return { ok: true };
    },
    async handoffToCloud(payload) {
      apiCalls.push(['handoffToCloud', payload]);
      return { ok: true };
    },
    onStateChanged(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
  };

  let activeHookValues = [];
  let activeRefs = [];
  let hookIdx = 0;

  const reactMock = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
      return { type, props: props || {}, children: flat };
    },
    useState(init) {
      const idx = hookIdx++;
      if (!(idx in activeHookValues)) {
        activeHookValues[idx] = typeof init === 'function' ? init() : init;
      }
      const setVal = (next) => {
        activeHookValues[idx] = typeof next === 'function' ? next(activeHookValues[idx]) : next;
      };
      return [activeHookValues[idx], setVal];
    },
    useRef(init) {
      const idx = hookIdx++;
      if (!(idx in activeRefs)) activeRefs[idx] = { current: init };
      return activeRefs[idx];
    },
    useCallback(fn) { return fn; },
    useEffect(fn) {
      if (extraOptions.runEffects) fn();
    },
    useSyncExternalStore(_sub, getSnap) {
      return getSnap();
    },
  };

  const primitivesMock = {
    Button: (p) => reactMock.createElement('button', p, ...(Array.isArray(p.children) ? p.children : [p.children])),
    Input: (p) => reactMock.createElement('input', p),
    StateDot: (p) => reactMock.createElement('span', { 'data-dot': p.state }),
    Tag: (p) => reactMock.createElement('span', { 'data-tag': p.tone }, ...(Array.isArray(p.children) ? p.children : [p.children])),
    Switch: (p) => reactMock.createElement('button', { role: 'switch', 'aria-checked': p.checked, 'aria-label': p.label, onClick: () => p.onChange?.(!p.checked) }),
    SettingsSelect: (p) => reactMock.createElement('select', p),
    Menu: (p) => reactMock.createElement('div', { 'data-menu-open': p.open }, p.anchor, ...(p.open ? (Array.isArray(p.children) ? p.children : [p.children]) : [])),
    Modal: (p) => (p.open ? reactMock.createElement('div', { role: 'dialog', 'aria-label': p.title }, p.children, p.footer) : null),
  };

  function renderTree(Component, props) {
    hookIdx = 0;
    const out = Component(props);
    if (out && typeof out.type === 'function') {
      return renderTree(out.type, { ...(out.props || {}), children: out.children });
    }
    const expand = (node) => {
      if (!node || typeof node !== 'object') return node;
      if (typeof node.type === 'function') {
        const sub = node.type({ ...(node.props || {}), children: node.children });
        return expand(sub);
      }
      return {
        ...node,
        children: Array.isArray(node.children) ? node.children.map(expand) : [],
      };
    };
    return expand(out);
  }

  return {
    cloudApi,
    apiCalls,
    reactMock,
    primitivesMock,
    renderTree,
    resetHooks() {
      activeHookValues = [];
      activeRefs = [];
    },
    setState(patch) {
      state = { ...state, ...patch };
    },
  };
}

function findAll(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (predicate(node)) out.push(node);
  for (const child of node.children || []) {
    findAll(child, predicate, out);
  }
  return out;
}

function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  return (node.children || []).map(textOf).join('');
}

test('vendor/dsh-cloud host plugin, package manifest, cordis patch, and browser client bundle load cleanly', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'));
  const patch = fs.readFileSync(path.join(PLUGIN_ROOT, 'cordis.patch.yml'), 'utf8');
  assert.equal(pkg.name, 'dsh-cloud');
  assert.equal(pkg.exports['.'], './lib/index.js');
  assert.equal(pkg.exports['./client'], './client/client.js');
  assert.match(patch, /id:\s*dsh-cloud/);

  const provided = [];
  assert.equal(hostName, 'dsh-cloud');
  applyHost({ provide: (name, value) => provided.push([name, value]) });
  assert.equal(provided[0][0], 'cloudStatus');
  assert.ok(provided[0][1].capabilities.includes('cloud-multiplexer'));

  // Load built browser bundle via mock window.__ModuleLoader__
  const clientCode = fs.readFileSync(path.join(PLUGIN_ROOT, 'client', 'client.js'), 'utf8');
  let loadedEntry = null;
  const h = createUiHarness({ signedIn: false });
  const fakeWindow = {
    __ModuleLoader__: {
      load(entry) {
        loadedEntry = entry;
      },
    },
  };
  vm.runInNewContext(clientCode, { window: fakeWindow, globalThis: fakeWindow, URL, TextDecoder, AbortController, Response, setTimeout, clearTimeout, console });
  assert.equal(loadedEntry.id, 'dsh-cloud');
  const mod = loadedEntry.factory((spec) => {
    if (spec === 'react') return h.reactMock;
    if (spec === '@deepseek-ai/dsh-client-ui-primitives') return h.primitivesMock;
    throw new Error(`Unexpected external require: ${spec}`);
  });
  assert.equal(mod.name, 'dsh-cloud');
  assert.deepEqual([...mod.inject], ['slots', 'locale']);
  assert.equal(typeof mod.apply, 'function');

  // Verify apply() registers every required slot cleanly even when settings.launcher.action was pre-declared
  const specs = new Map([
    ['settings.launcher', { kind: 'single', scope: 'root' }],
    ['settings.launcher.action', { kind: 'list', scope: 'root' }],
    ['settings.notice', { kind: 'single', scope: 'root' }],
    ['settings.section', { kind: 'list', scope: 'root' }],
    ['settings.models.provider-card.extras', { kind: 'list', scope: 'root' }],
    ['sidebar.session.row.badge', { kind: 'list', scope: 'root' }],
    ['conversation.hero.options', { kind: 'list', scope: 'session' }],
    ['conversation.session.header.actions', { kind: 'list', scope: 'session' }],
  ]);
  const registered = [];
  const mockCtx = {
    effect(fn) { return fn(); },
    locale: {
      register: () => () => {},
      bind: (ns) => (k, v) => translateCloud('zh', k, v) || `${ns}:${k}`,
      subscribe: () => () => {},
      current: 'zh-CN',
    },
    slots: {
      specDynamic: (key) => specs.get(key),
      entries: () => [],
      subscribe: () => () => {},
      inject(_name, factory) { return factory(); },
      register(opts, Comp) {
        // Enforce shadow-safe guard: never redeclare an existing child slot!
        if (opts.children) {
          for (const ck of Object.keys(opts.children)) {
            if (specs.has(ck)) throw new Error(`slot "${ck}" already declared`);
          }
        }
        registered.push({ opts, Comp });
        return () => {};
      },
    },
  };
  mod.apply(mockCtx);
  const slotNames = registered.map((r) => r.opts.name);
  assert.deepEqual(slotNames, [
    'settings.launcher',
    'settings.notice',
    'settings.section',
    'settings.models.provider-card.extras',
    'sidebar.session.row.badge',
    'conversation.hero.options',
    'conversation.session.header.actions',
  ]);
  const accountReg = registered.find((r) => r.opts.name === 'settings.section');
  assert.equal(accountReg.opts.id, 'account');
  assert.equal(accountReg.opts.order, -10);
});

test('apply(ctx) declares settings.launcher.action child slot when undeclared and preserves account-settings-entry.md invariants', async () => {
  const h = createUiHarness({ signedIn: false });
  const specs = new Map();
  const slotEntries = new Map([
    ['settings.launcher.action', [{ options: { id: 'remote', order: 50, label: () => '远程' } }]],
  ]);
  const slotRecords = [];
  const ctx = {
    effect(fn) { return fn(); },
    locale: {
      register: () => () => {},
      bind: () => (k, v) => translateCloud('zh', k, v),
      subscribe: () => () => {},
      current: 'zh-CN',
    },
    slots: {
      specDynamic: (k) => specs.get(k),
      entries: (k) => slotEntries.get(k) || [],
      subscribe: () => () => {},
      inject: (_k, fn) => fn(),
      register(opts, Comp) {
        if (opts.children) {
          for (const [k, v] of Object.entries(opts.children)) specs.set(k, v);
        }
        slotRecords.push({ opts, Comp });
        return () => {};
      },
    },
  };

  // Validate real bundled apply(ctx) declares settings.launcher.action child slot when undeclared
  const loaded = await loadClientWithMocks(h, ctx);
  assert.equal(typeof loaded.apply, 'function');
  loaded.apply(ctx);
  assert.deepEqual({ ...specs.get('settings.launcher.action') }, { kind: 'list', scope: 'root' });
  const launcherReg = slotRecords.find((r) => r.opts.name === 'settings.launcher');
  assert.equal(launcherReg.opts.priority, -10);

  const store = createCloudStore({ cloudApi: h.cloudApi });
  await store.start();
  const CloudLauncher = createCloudLauncherWithMock(loaded, h, store, ctx.slots, ctx.locale);

  let openedSettingsArgs = null;
  let capturedActionOwner = null;
  const t = (k, v) => translateCloud('zh', k, v);
  const renderSlot = (key, owner) => {
    if (key === 'settings.launcher.action') {
      capturedActionOwner = owner;
      return h.reactMock.createElement('div', { 'data-testid': 'remote-popup' });
    }
    return null;
  };

  let tree = h.renderTree(CloudLauncher, { wide: true, settingsOpen: false, openSettings: (id) => { openedSettingsArgs = id; }, renderSlot, t });
  const triggerBtn = findAll(tree, (n) => n.type === 'button' && n.props['aria-haspopup'] === 'menu')[0];
  assert.ok(triggerBtn);
  let focusRestored = 0;
  if (typeof triggerBtn.props.ref === 'function') triggerBtn.props.ref({ focus: () => { focusRestored += 1; } });
  else if (triggerBtn.props.ref) triggerBtn.props.ref.current = { focus: () => { focusRestored += 1; } };

  // Open menu -> shows single 设置 + contributed 远程
  triggerBtn.props.onClick();
  tree = h.renderTree(CloudLauncher, { wide: true, settingsOpen: false, openSettings: (id) => { openedSettingsArgs = id; }, renderSlot, t });
  const menuItems = findAll(tree, (n) => n.type === 'button' && n.props.role === 'menuitem');
  const labels = menuItems.map((m) => textOf(m));
  assert.ok(labels.includes('设置'));
  assert.ok(labels.includes('远程'));
  assert.equal(labels.filter((l) => l === '设置').length, 1);

  // Click Settings item -> openSettings() called cleanly
  menuItems.find((m) => textOf(m) === '设置').props.onClick();
  assert.equal(openedSettingsArgs, undefined);

  // Open menu again and pick '远程' -> renders popup and close() restores focus to trigger button
  triggerBtn.props.onClick();
  tree = h.renderTree(CloudLauncher, { wide: true, settingsOpen: false, openSettings: () => {}, renderSlot, t });
  const remoteItem = findAll(tree, (n) => n.type === 'button' && n.props.role === 'menuitem').find((m) => textOf(m) === '远程');
  remoteItem.props.onClick();
  tree = h.renderTree(CloudLauncher, { wide: true, settingsOpen: false, openSettings: () => {}, renderSlot, t });
  assert.ok(capturedActionOwner);
  assert.equal(typeof capturedActionOwner.close, 'function');
  capturedActionOwner.close();
  assert.equal(focusRestored, 1);

  store.dispose();
});

async function loadClientWithMocks(h, ctx) {
  const clientCode = fs.readFileSync(path.join(PLUGIN_ROOT, 'client', 'client.js'), 'utf8');
  let loaded = null;
  const fakeWin = {
    shell: { cloud: h.cloudApi },
    __ModuleLoader__: { load(e) { loaded = e; } },
  };
  vm.runInNewContext(clientCode, { window: fakeWin, globalThis: fakeWin, URL, TextDecoder, AbortController, Response, setTimeout, clearTimeout, console });
  return loaded.factory((spec) => {
    if (spec === 'react') return h.reactMock;
    if (spec === '@deepseek-ai/dsh-client-ui-primitives') return h.primitivesMock;
    throw new Error(`Unexpected require ${spec}`);
  });
}

function createCloudLauncherWithMock(loaded, h, store, slots, localeService) {
  return loaded.createCloudLauncher({
    slots,
    locale: localeService,
    cloudStore: store,
    useCloudState: () => store.getSnapshot(),
  });
}

test('CloudAccountSection, ModelSyncExtras, HybridExecutionUi, and CloudNotices cover all frozen window.shell.cloud contracts', async () => {
  const h = createUiHarness({
    signedIn: false,
    serverMode: 'official',
    serverOrigin: 'https://cloud.wisle.dev',
    user: null,
    activeSpaceId: '',
    spaces: [],
    deviceState: 'unpaired',
    trustMode: 'enforce',
    standingGrants: [],
    tunnelConnected: false,
    activeTunnelTasks: 0,
    proxyBaseUrl: null,
  });
  const loaded = await loadClientWithMocks(h, {});
  const store = createCloudStore({ cloudApi: h.cloudApi });
  await store.start();
  const useCloudState = () => store.getSnapshot();
  const t = (k, v) => translateCloud('zh', k, v);

  const AccountSection = loaded.createCloudAccountSection({ cloudStore: store, useCloudState });
  const Notices = loaded.createCloudNotices({ useCloudState });
  const ModelExtras = loaded.createModelSyncExtras({ cloudStore: store, useCloudState });
  const Badge = loaded.createSessionRowBadge({ useCloudState });
  const HeroTarget = loaded.createHeroTargetSelector({ cloudStore: store, useCloudState });
  const HandoffActions = loaded.createSessionHandoffActions({ cloudStore: store, useCloudState });

  // Signed-out account section: official OAuth + switch to self-hosted password/register
  let accTree = h.renderTree(AccountSection, { t });
  const officialBtn = findAll(accTree, (n) => n.type === 'button' && textOf(n).includes('OAuth2'))[0];
  officialBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.apiCalls.some((c) => c[0] === 'signInOAuth'), true);

  const selfHostedBtn = findAll(accTree, (n) => n.type === 'button' && textOf(n) === '自建服务器')[0];
  selfHostedBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.apiCalls.some((c) => c[0] === 'setServer' && c[1].mode === 'self-hosted'), true);

  accTree = h.renderTree(AccountSection, { t });
  const emailInput = findAll(accTree, (n) => n.type === 'input' && n.props['aria-label'] === '邮箱')[0];
  const passInput = findAll(accTree, (n) => n.type === 'input' && n.props.type === 'password')[0];
  emailInput.props.onChange({ target: { value: 'dev@wisle.test' } });
  passInput.props.onChange({ target: { value: 'pw-value' } });
  accTree = h.renderTree(AccountSection, { t });
  const formNode = findAll(accTree, (n) => n.type === 'form')[0];
  formNode.props.onSubmit({ preventDefault: () => {} });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.apiCalls.some((c) => c[0] === 'signInPassword' && c[1].email === 'dev@wisle.test'), true);

  // Signed-out notice, model extras, hero selector must stay hidden (zero side effects)
  assert.equal(h.renderTree(Notices, { openSettings: () => {}, t }), null);
  assert.equal(h.renderTree(ModelExtras, { provider: { provider: 'openai' }, t }), null);
  assert.equal(h.renderTree(HeroTarget, { t }), null);
  assert.equal(h.renderTree(Badge, { sessionId: 'loc-1', t }), null);

  // Transition to signedIn with foreign device state
  h.resetHooks();
  h.setState({
    signedIn: true,
    user: { userId: 'u-1', displayName: 'Bob', email: 'bob@wisle.test' },
    activeSpaceId: 'sp-1',
    spaces: [{ spaceId: 'sp-1', name: 'Workspace One' }],
    deviceState: 'foreign',
    trustMode: 'enforce',
    standingGrants: [{ grantId: 'g-1', scope: 'workspace', workspacePath: 'D:\\repo', label: 'repo' }],
    tunnelConnected: true,
    activeTunnelTasks: 2,
    proxyBaseUrl: 'http://127.0.0.1:41000',
  });
  await store.refreshDetails();

  // Notice appears for foreign device conflict
  const noticeNode = h.renderTree(Notices, { openSettings: () => {}, t });
  assert.equal(noticeNode.props['data-cloud-notice'], 'foreign');

  // Foreign confirm replace + trust mode + revoke device + grant/revoke standing
  accTree = h.renderTree(AccountSection, { t });
  const replaceBtn = findAll(accTree, (n) => n.type === 'button' && textOf(n) === '替换当前绑定')[0];
  replaceBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.apiCalls.some((c) => c[0] === 'confirmForeignDevice' && c[1].action === 'replace'), true);

  const observeBtn = findAll(accTree, (n) => n.type === 'button' && textOf(n).includes('observe'))[0];
  observeBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.apiCalls.some((c) => c[0] === 'setTrustMode' && c[1].mode === 'observe'), true);

  const revokeDevBtn = findAll(accTree, (n) => n.type === 'button' && textOf(n) === '吊销设备')[0];
  revokeDevBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.apiCalls.some((c) => c[0] === 'revokeDevice' && c[1].deviceId === 'dev-1'), true);

  const revokeGrantBtn = findAll(accTree, (n) => n.type === 'button' && textOf(n) === '撤销授权')[0];
  revokeGrantBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.apiCalls.some((c) => c[0] === 'revokeStanding' && c[1].grantId === 'g-1'), true);

  // ModelSyncExtras: default OFF switch, revokeUpstream:false, 3-tier routing
  h.resetHooks();
  let extrasTree = h.renderTree(ModelExtras, { provider: { provider: 'deepseek-official' }, t });
  const syncSwitch = findAll(extrasTree, (n) => n.props.role === 'switch')[0];
  assert.equal(syncSwitch.props['aria-checked'], false);
  syncSwitch.props.onClick(); // enable
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.apiCalls.some((c) => c[0] === 'setCredentialSync' && c[1].enabled === true && c[1].revokeUpstream === false), true);
  extrasTree = h.renderTree(ModelExtras, { provider: { provider: 'deepseek-official' }, t });
  findAll(extrasTree, (n) => n.props.role === 'switch')[0].props.onClick(); // disable
  await new Promise((r) => setTimeout(r, 5));
  extrasTree = h.renderTree(ModelExtras, { provider: { provider: 'deepseek-official' }, t });
  assert.equal(h.apiCalls.some((c) => c[0] === 'setCredentialSync' && c[1].enabled === false && c[1].revokeUpstream === false), true);
  assert.match(textOf(extrasTree), /仅清除云端密文|不吊销/);

  const routingSelect = findAll(extrasTree, (n) => n.type === 'select' && n.props['aria-label'] === '路由策略')[0];
  routingSelect.props.onChange('space-first');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.apiCalls.some((c) => c[0] === 'setModelRouting' && c[1].policy.preset === 'space-first'), true);

  // Badges: cloud sandbox vs cloud·local vs local
  store.recordSessionTarget('cloud:sp-1:s-hybrid', 'cloud-local-target');
  assert.equal(textOf(h.renderTree(Badge, { sessionId: 'cloud:sp-1:s-box', t })), '云端沙箱');
  assert.equal(textOf(h.renderTree(Badge, { sessionId: 'cloud:sp-1:s-hybrid', t })), '云端·本机运行');
  assert.equal(textOf(h.renderTree(Badge, { sessionId: 'loc-1', t })), '本地');

  // Hero target selector
  h.resetHooks();
  const heroTree = h.renderTree(HeroTarget, { t });
  const targetSelect = findAll(heroTree, (n) => n.type === 'select')[0];
  targetSelect.props.onChange('cloud-local-target');
  assert.equal(store.getSnapshot().executionTarget, 'cloud-local-target');

  // Handoff action bar: cloud session -> handoffToLocal; local session -> handoffToCloud
  h.resetHooks();
  let handoffTree = h.renderTree(HandoffActions, { sessionId: 'cloud:sp-1:s-box', useSessions: (sel) => sel({ byId: {} }), t });
  findAll(handoffTree, (n) => n.props['data-cloud-handoff'] === 'to-local')[0].props.onClick();
  handoffTree = h.renderTree(HandoffActions, { sessionId: 'cloud:sp-1:s-box', useSessions: (sel) => sel({ byId: {} }), t });
  findAll(handoffTree, (n) => n.type === 'input' && n.props['aria-label'] === '本地仓库路径')[0].props.onChange({ target: { value: 'D:\\repo' } });
  handoffTree = h.renderTree(HandoffActions, { sessionId: 'cloud:sp-1:s-box', useSessions: (sel) => sel({ byId: {} }), t });
  await findAll(handoffTree, (n) => n.type === 'button' && textOf(n) === '开始接力')[0].props.onClick();
  assert.equal(h.apiCalls.some((c) => c[0] === 'handoffToLocal' && c[1].targetRepoPath === 'D:\\repo' && c[1].sessionId === 's-box'), true);

  h.resetHooks();
  let localHandoff = h.renderTree(HandoffActions, { sessionId: 'loc-1', useSessions: (sel) => sel({ byId: { 'loc-1': { cwd: 'D:\\local' } } }), t });
  findAll(localHandoff, (n) => n.props['data-cloud-handoff'] === 'to-cloud')[0].props.onClick();
  localHandoff = h.renderTree(HandoffActions, { sessionId: 'loc-1', useSessions: (sel) => sel({ byId: { 'loc-1': { cwd: 'D:\\local' } } }), t });
  await findAll(localHandoff, (n) => n.type === 'button' && textOf(n) === '开始接力')[0].props.onClick();
  assert.equal(h.apiCalls.some((c) => c[0] === 'handoffToCloud' && c[1].sourceRepoPath === 'D:\\local' && c[1].sessionId === 'loc-1'), true);

  store.dispose();
  assert.ok(loaded);
});
