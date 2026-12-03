import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { translateCloud } from '../client-src/locales.js';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(TESTS_DIR, '..');

function createHarness(initialState) {
  let state = { ...initialState, error: '', notice: '', busy: false };
  const calls = [];
  let hooks = [];
  let refs = [];
  let hookIdx = 0;

  const cloudApi = {
    async getState() { return { ...state }; },
    async setServer(payload) {
      calls.push(['setServer', payload]);
      if (payload.mode === 'self-hosted' && !payload.serverOrigin) {
        state = { ...state, error: 'SERVER_ORIGIN_REQUIRED: 请填写服务器地址' };
        return { ok: false, error: 'SERVER_ORIGIN_REQUIRED: 请填写服务器地址' };
      }
      state = {
        ...state,
        serverMode: payload.mode,
        serverOrigin: payload.serverOrigin || '',
        serverInfo: { serverName: 'My Wisle Node', serverId: 'srv-1' },
        error: '',
      };
      return { ...state };
    },
    async listAuthProviders() { return { providers: [] }; },
    async signInPassword(payload) { calls.push(['signInPassword', payload]); return { ok: true }; },
    async cancelSignIn() {
      calls.push(['cancelSignIn']);
      state = { ...state, signInPending: false };
      return { ok: true };
    },
    onStateChanged: () => () => undefined,
  };

  const reactMock = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
      return { type, props: props || {}, children: flat };
    },
    useState(init) {
      const idx = hookIdx++;
      if (!(idx in hooks)) hooks[idx] = typeof init === 'function' ? init() : init;
      return [hooks[idx], (v) => { hooks[idx] = typeof v === 'function' ? v(hooks[idx]) : v; }];
    },
    useRef(init) {
      const idx = hookIdx++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx];
    },
    useEffect(fn) {
      fn();
    },
    useSyncExternalStore(_s, getSnap) {
      return getSnap();
    },
  };

  const primitivesMock = {
    Button: (p) => reactMock.createElement('button', p, ...(Array.isArray(p.children) ? p.children : [p.children])),
    Input: (p) => reactMock.createElement('input', p),
    StateDot: () => reactMock.createElement('span', {}),
    Tag: (p) => reactMock.createElement('span', p, ...(Array.isArray(p.children) ? p.children : [p.children])),
    Switch: (p) => reactMock.createElement('button', p),
    SettingsSelect: (p) => reactMock.createElement('select', p),
    SegmentedControl: (p) => reactMock.createElement(
      'div',
      { role: 'tablist', 'aria-label': p.label, id: p.id },
      ...(p.options || []).map((opt) => reactMock.createElement(
        'button',
        {
          key: opt.value,
          type: 'button',
          role: 'tab',
          'aria-selected': p.value === opt.value,
          onClick: () => p.onChange?.(opt.value),
        },
        opt.label,
      )),
    ),
    DisclosureRow: (p) => reactMock.createElement(
      'div',
      { 'data-disclosure-open': p.open },
      reactMock.createElement('button', { type: 'button', role: 'button', 'aria-expanded': p.open, onClick: p.onToggle }, p.title),
      p.open ? p.children : null,
    ),
    Toast: (p) => reactMock.createElement('div', { role: p.tone === 'error' ? 'alert' : 'status', 'data-toast-tone': p.tone }, p.text),
    FishLogo: () => null,
    Menu: (p) => reactMock.createElement('div', p),
    Modal: (p) => (p.open ? reactMock.createElement('div', p, p.children, p.footer) : null),
    IconDeviceOutline16: () => null,
    IconSettingsOutlineMedium: () => null,
    IconSettingsOutlineRegular: () => null,
    IconUserOutlineRegular: () => null,
    IconUserOutlineMedium: () => null,
    IconGlobeOutlineRegular: () => null,
  };

  function render(Comp, props) {
    hookIdx = 0;
    const out = Comp(props);
    const expand = (node) => {
      if (!node || typeof node !== 'object') return node;
      if (typeof node.type === 'function') return expand(node.type({ ...(node.props || {}), children: node.children }));
      return { ...node, children: Array.isArray(node.children) ? node.children.map(expand) : [] };
    };
    return expand(out);
  }

  function findAll(node, pred, out = []) {
    if (!node || typeof node !== 'object') return out;
    if (pred(node)) out.push(node);
    for (const c of node.children || []) findAll(c, pred, out);
    return out;
  }

  function textOf(node) {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    return (node.children || []).map(textOf).join('');
  }

  return { cloudApi, calls, reactMock, primitivesMock, render, findAll, textOf, getState: () => state, reset() { hooks = []; refs = []; } };
}

async function loadClient(h) {
  const clientCode = fs.readFileSync(path.join(PLUGIN_ROOT, 'client', 'client.js'), 'utf8');
  let loaded = null;
  const fakeWin = { shell: { cloud: h.cloudApi }, __ModuleLoader__: { load(e) { loaded = e; } } };
  vm.runInNewContext(clientCode, { window: fakeWin, globalThis: fakeWin, URL, TextDecoder, AbortController, Response, setTimeout, clearTimeout, console });
  return loaded.factory((spec) => (spec === 'react' ? h.reactMock : h.primitivesMock));
}

test('CloudAccountSection opens Private Server modal for self-hosted URL & connection test', async () => {
  const h = createHarness({
    signedIn: false,
    officialAvailable: false,
    serverMode: 'self-hosted',
    serverOrigin: '',
    spaces: [],
    deviceState: { state: 'unpaired', canConnect: false },
  });
  const mod = await loadClient(h);
  const store = mod.createCloudStore({ cloudApi: h.cloudApi });
  await store.start();
  const AccountSection = mod.createCloudAccountSection({ cloudStore: store, useCloudState: () => store.getSnapshot() });
  const t = (k, v) => translateCloud('zh', k, v);

  let tree = h.render(AccountSection, { t });
  assert.equal(h.textOf(tree).includes('cloud.wisle.ai'), false);
  // Main card keeps clean without inline server input until Private Server modal is opened
  assert.equal(h.findAll(tree, (n) => n.type === 'input').length, 0);

  h.findAll(tree, (n) => n.props['data-cloud-action'] === 'open-server-modal')[0].props.onClick();
  tree = h.render(AccountSection, { t });
  assert.equal(h.findAll(tree, (n) => n.type === 'button' && h.textOf(n) === '官方云').length, 0);

  const originInput = h.findAll(tree, (n) => n.type === 'input' && n.props['aria-label'] === '服务器地址')[0];
  assert.ok(originInput);
  assert.equal(originInput.props.value, '');
  originInput.props.onChange({ target: { value: 'http://94.103.170.66:8790' } });

  tree = h.render(AccountSection, { t });
  await h.findAll(tree, (n) => n.props['data-cloud-action'] === 'test-server')[0].props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    h.calls.some((c) => c[0] === 'setServer' && c[1].mode === 'self-hosted' && c[1].serverOrigin === 'http://94.103.170.66:8790' && c[1].verify === true),
    true,
  );
  tree = h.render(AccountSection, { t });
  assert.ok(h.findAll(tree, (n) => n.props['data-cloud-server-status'] === 'reachable')[0]);

  store.dispose();
});

test('CloudAccountSection renders waiting OAuth open-auth/cancel controls and switches cleanly to self-hosted draft in modal', async () => {
  const h = createHarness({
    signedIn: false,
    officialAvailable: true,
    signInPending: true,
    authorizeUrl: 'https://whaleisle.net/login?state=test',
    serverMode: 'official',
    serverOrigin: 'https://whaleisle.net',
    spaces: [],
    deviceState: { state: 'unpaired', canConnect: false },
  });
  const mod = await loadClient(h);
  const store = mod.createCloudStore({ cloudApi: h.cloudApi });
  await store.start();
  const AccountSection = mod.createCloudAccountSection({ cloudStore: store, useCloudState: () => store.getSnapshot() });
  const t = (k, v) => translateCloud('zh', k, v);

  // 1) Initial render shows symmetrical waiting state (open-auth + cancel-oauth)
  let tree = h.render(AccountSection, { t });
  assert.ok(h.findAll(tree, (n) => n.props['data-wisle-action'] === 'open-auth')[0]);
  const cancelBtn = h.findAll(tree, (n) => n.props['data-cloud-action'] === 'cancel-oauth')[0];
  assert.ok(cancelBtn);
  await cancelBtn.props.onClick();
  assert.equal(h.calls.some((c) => c[0] === 'cancelSignIn'), true);

  // Open Private Server modal to configure self-hosted server draft
  tree = h.render(AccountSection, { t });
  h.findAll(tree, (n) => n.props['data-cloud-action'] === 'open-server-modal')[0].props.onClick();
  tree = h.render(AccountSection, { t });
  const selfBtn = h.findAll(tree, (n) => n.type === 'button' && h.textOf(n) === '自建服务器')[0];
  assert.ok(selfBtn);

  // 2) Clicking "自建服务器" keeps draft local without calling setServer or producing red error
  selfBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.calls.some((c) => c[0] === 'setServer'), false);
  assert.equal(store.getSnapshot().error, '');

  // Unchanged external state re-render must NOT revert user draft back to official or wipe typed origin
  tree = h.render(AccountSection, { t });
  const originInput = h.findAll(tree, (n) => n.type === 'input' && n.props['aria-label'] === '服务器地址')[0];
  assert.ok(originInput);
  assert.equal(originInput.props.value, '');
  originInput.props.onChange({ target: { value: 'https://self.wisle.dev' } });

  tree = h.render(AccountSection, { t });
  const originInputAfter = h.findAll(tree, (n) => n.type === 'input' && n.props['aria-label'] === '服务器地址')[0];
  assert.equal(originInputAfter.props.value, 'https://self.wisle.dev');

  // 3) Clicking "连接测试" calls setServer with typed origin + verify:true
  await h.findAll(tree, (n) => n.props['data-cloud-action'] === 'test-server')[0].props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    h.calls.some((c) => c[0] === 'setServer' && c[1].mode === 'self-hosted' && c[1].serverOrigin === 'https://self.wisle.dev' && c[1].verify === true),
    true,
  );
  assert.equal(store.getSnapshot().error, '');

  // 4) Switching back to "官方云" explicitly calls setServer({ mode: 'official' })
  tree = h.render(AccountSection, { t });
  h.findAll(tree, (n) => n.type === 'button' && h.textOf(n) === '官方云')[0].props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.calls.some((c) => c[0] === 'setServer' && c[1].mode === 'official'), true);

  store.dispose();
});
