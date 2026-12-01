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
        state = { ...state, error: 'Self-hosted server URL is required' };
        return { ok: false, error: 'Self-hosted server URL is required' };
      }
      state = { ...state, serverMode: payload.mode, serverOrigin: payload.serverOrigin || '', error: '' };
      return { ...state };
    },
    async listAuthProviders() { return { providers: [] }; },
    async signInPassword(payload) { calls.push(['signInPassword', payload]); return { ok: true }; },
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
    Menu: (p) => reactMock.createElement('div', p),
    Modal: (p) => (p.open ? reactMock.createElement('div', p, p.children, p.footer) : null),
    IconDeviceOutline16: () => null,
    IconSettingsOutlineMedium: () => null,
    IconSettingsOutlineRegular: () => null,
    IconUserOutlineRegular: () => null,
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

test('CloudAccountSignedOut switches cleanly to self-hosted draft without calling setServer or triggering validation error', async () => {
  const h = createHarness({
    signedIn: false,
    serverMode: 'official',
    serverOrigin: 'https://cloud.wisle.dev',
    spaces: [],
    deviceState: { state: 'unpaired', canConnect: false },
  });
  const clientCode = fs.readFileSync(path.join(PLUGIN_ROOT, 'client', 'client.js'), 'utf8');
  let loaded = null;
  const fakeWin = { shell: { cloud: h.cloudApi }, __ModuleLoader__: { load(e) { loaded = e; } } };
  vm.runInNewContext(clientCode, { window: fakeWin, globalThis: fakeWin, URL, TextDecoder, AbortController, Response, setTimeout, clearTimeout, console });
  const mod = loaded.factory((spec) => (spec === 'react' ? h.reactMock : h.primitivesMock));
  const store = mod.createCloudStore({ cloudApi: h.cloudApi });
  await store.start();
  const AccountSection = mod.createCloudAccountSection({ cloudStore: store, useCloudState: () => store.getSnapshot() });
  const t = (k, v) => translateCloud('zh', k, v);

  // 1) Initial render is official
  let tree = h.render(AccountSection, { t });
  const selfBtn = h.findAll(tree, (n) => n.type === 'button' && h.textOf(n) === '自建服务器')[0];
  assert.ok(selfBtn);

  // 2) First click on "自建服务器" keeps draft local, displays URL input & does NOT fire setServer or produce red error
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

  // 3) Explicitly clicking "应用服务器" calls setServer with typed origin
  h.findAll(tree, (n) => n.type === 'button' && h.textOf(n) === '应用服务器')[0].props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    h.calls.some((c) => c[0] === 'setServer' && c[1].mode === 'self-hosted' && c[1].serverOrigin === 'https://self.wisle.dev'),
    true,
  );
  assert.equal(store.getSnapshot().error, '');

  // 4) Switching back to "Wisle 官方云" explicitly calls setServer({ mode: 'official' })
  tree = h.render(AccountSection, { t });
  h.findAll(tree, (n) => n.type === 'button' && h.textOf(n) === 'Wisle 官方云')[0].props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.calls.some((c) => c[0] === 'setServer' && c[1].mode === 'official'), true);

  store.dispose();
});
