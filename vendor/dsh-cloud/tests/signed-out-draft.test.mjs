import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { translateCloud } from '../client-src/locales.js';

const require = createRequire(import.meta.url);
const { createCloudRuntime } = require('../../../src/main/cloud/cloud-runtime.js');
const { withOwnedTempDir } = require('../../../src/shared/fs-safe.js');
const { createWorkspaceAuthority } = require('../../../src/main/workspace-authority.js');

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
  assert.equal(originInput.props.variant, 'form');
  assert.equal(originInput.props.value, '');
  const emailInput = h.findAll(tree, (n) => n.type === 'input' && n.props['aria-label'] === '邮箱')[0];
  const passwordInput = h.findAll(tree, (n) => n.type === 'input' && n.props['aria-label'] === '密码')[0];
  assert.equal(emailInput?.props.variant, 'form');
  assert.equal(passwordInput?.props.variant, 'form');
  // Clean empty origin hides standalone test-server button
  assert.equal(h.findAll(tree, (n) => n.props['data-cloud-action'] === 'test-server').length, 0);
  originInput.props.onChange({ target: { value: 'http://94.103.170.66:8790' } });

  tree = h.render(AccountSection, { t });
  const connectBtn = h.findAll(tree, (n) => n.props['data-cloud-action'] === 'test-server')[0];
  assert.ok(connectBtn);
  assert.equal(h.textOf(connectBtn), '连接');
  await connectBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    h.calls.some((c) => c[0] === 'setServer' && c[1].mode === 'self-hosted' && c[1].serverOrigin === 'http://94.103.170.66:8790' && c[1].verify === true),
    true,
  );
  tree = h.render(AccountSection, { t });
  assert.ok(h.findAll(tree, (n) => n.props['data-cloud-server-status'] === 'reachable')[0]);
  // After saving matching serverOrigin, inline connect button hides again
  assert.equal(h.findAll(tree, (n) => n.props['data-cloud-action'] === 'test-server').length, 0);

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
  assert.equal(Boolean(cancelBtn.props.disabled), false);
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
  assert.equal(originInput.props.variant, 'form');
  assert.equal(originInput.props.value, '');
  const emailInput = h.findAll(tree, (n) => n.type === 'input' && n.props['aria-label'] === '邮箱')[0];
  const passwordInput = h.findAll(tree, (n) => n.type === 'input' && n.props['aria-label'] === '密码')[0];
  assert.equal(emailInput?.props.variant, 'form');
  assert.equal(passwordInput?.props.variant, 'form');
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

async function waitForCondition(predicate, describe) {
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`Timed out waiting for ${describe()}`);
}

test('CloudAccountSection keeps cancel-oauth enabled while real cloud-runtime waits for browser OAuth and supports retry + external OAuth', async () => {
  await withOwnedTempDir('wisle-dsh-cloud-oauth-cancel-', async (tmpDir) => {
    const server = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const ok = (data) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data }));
      };
      if (req.method === 'GET' && parsed.pathname === '/api/v1/server-info') {
        return ok({ serverId: 'srv-oauth', serverMode: 'official', displayName: 'OAuth Test', oauth: { enabled: true } });
      }
      if (req.method === 'GET' && parsed.pathname === '/api/v1/auth/providers') {
        return ok({ providers: [{ id: 'github', name: 'GitHub' }] });
      }
      res.writeHead(404).end();
    });
    const serverB = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'GET' && parsed.pathname === '/api/v1/server-info') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data: { serverId: 'srv-b', serverMode: 'self-hosted', displayName: 'Server B', oauth: { enabled: true } } }));
        return;
      }
      if (req.method === 'GET' && parsed.pathname === '/api/v1/auth/providers') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data: { providers: [] } }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    await new Promise((resolve) => serverB.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const serverOrigin = `http://127.0.0.1:${port}`;
    const serverOriginB = `http://127.0.0.1:${serverB.address().port}`;

    const runtime = createCloudRuntime({
      userDataDir: tmpDir,
      officialServerOrigin: serverOrigin,
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (s) => Buffer.from(`dpapi:${s}`, 'utf8'),
        decryptString: (buf) => buf.toString('utf8').replace(/^dpapi:/, ''),
      },
      workspaceAuthority: createWorkspaceAuthority({ userDataDir: tmpDir }),
      openExternal: async () => true,
    });
    await runtime.start();

    const signInPromises = [];
    const h = createHarness({});
    h.cloudApi = {
      getState: () => Promise.resolve(runtime.getState()),
      setServer: (payload) => runtime.setServer(payload),
      listAuthProviders: (opts) => runtime.listAuthProviders(opts),
      signInOAuth: (opts) => {
        const p = runtime.signInOAuth(opts);
        signInPromises.push(p);
        return p;
      },
      signInExternalOAuth: (payload) => runtime.signInExternalOAuth(payload),
      cancelSignIn: () => runtime.cancelSignIn(),
      onStateChanged: (fn) => runtime.onStateChanged(fn),
    };
    const mod = await loadClient(h);
    const store = mod.createCloudStore({ cloudApi: h.cloudApi });
    await store.start();
    const AccountSection = mod.createCloudAccountSection({ cloudStore: store, useCloudState: () => store.getSnapshot() });
    const t = (k, v) => translateCloud('zh', k, v);

    try {
      let tree = h.render(AccountSection, { t });
      const signInBtn = h.findAll(tree, (n) => n.props['data-wisle-action'] === 'signin')[0];
      assert.ok(signInBtn);
      signInBtn.props.onClick();

      await waitForCondition(
        () => store.getSnapshot().signInPending === true && Boolean(store.getSnapshot().authorizeUrl),
        () => `signInPending=true (${JSON.stringify(store.getSnapshot())})`,
      );

      tree = h.render(AccountSection, { t });
      const cancelBtn = h.findAll(tree, (n) => n.props['data-cloud-action'] === 'cancel-oauth')[0];
      const openAuthBtn = h.findAll(tree, (n) => n.props['data-wisle-action'] === 'open-auth')[0];
      assert.ok(cancelBtn);
      assert.equal(Boolean(cancelBtn.props.disabled), false);
      assert.ok(openAuthBtn);
      assert.equal(Boolean(openAuthBtn.props.disabled), false);

      h.findAll(tree, (n) => n.props['data-cloud-action'] === 'open-server-modal')[0].props.onClick();
      tree = h.render(AccountSection, { t });
      h.findAll(tree, (n) => n.type === 'button' && h.textOf(n) === t('launcher.selfHosted'))[0].props.onClick();
      tree = h.render(AccountSection, { t });
      h.findAll(tree, (n) => n.type === 'input' && n.props['aria-label'] === t('account.serverOrigin'))[0]
        .props.onChange({ target: { value: serverOrigin } });
      tree = h.render(AccountSection, { t });
      const modalOAuthBtn = h.findAll(tree, (n) => n.type === 'button' && h.textOf(n) === t('account.oauthSignIn'))[0];
      assert.ok(modalOAuthBtn);
      assert.equal(Boolean(modalOAuthBtn.props.disabled), true);
      h.findAll(tree, (n) => n.type === 'button' && h.textOf(n) === t('common.close'))[0].props.onClick();
      tree = h.render(AccountSection, { t });

      await cancelBtn.props.onClick();
      await waitForCondition(
        () => store.getSnapshot().signInPending === false && store.getSnapshot().busy === false && runtime.getState().signInPending === false,
        () => `cancel convergence (${JSON.stringify(store.getSnapshot())})`,
      );
      assert.equal(store.getSnapshot().error, '');

      tree = h.render(AccountSection, { t });
      const retrySignInBtn = h.findAll(tree, (n) => n.props['data-wisle-action'] === 'signin')[0];
      assert.ok(retrySignInBtn);
      assert.equal(Boolean(retrySignInBtn.props.disabled), false);

      retrySignInBtn.props.onClick();
      await waitForCondition(
        () => store.getSnapshot().signInPending === true && Boolean(store.getSnapshot().authorizeUrl),
        () => `retry signInPending=true (${JSON.stringify(store.getSnapshot())})`,
      );
      await assert.rejects(() => signInPromises[0], (err) => err?.code === 'OAUTH_CANCELLED');
      assert.equal(store.getSnapshot().signInPending, true);
      assert.equal(store.getSnapshot().busy, false);
      assert.equal(store.getSnapshot().error, '');
      tree = h.render(AccountSection, { t });
      const retryCancelBtn = h.findAll(tree, (n) => n.props['data-cloud-action'] === 'cancel-oauth')[0];
      assert.ok(retryCancelBtn);
      assert.equal(Boolean(retryCancelBtn.props.disabled), false);
      await retryCancelBtn.props.onClick();
      await waitForCondition(
        () => store.getSnapshot().signInPending === false && store.getSnapshot().busy === false,
        () => `retry cancel (${JSON.stringify(store.getSnapshot())})`,
      );

      // Switching server while OAuth waits disposes pending OAuth cleanly without surfacing a spurious error toast.
      void store.signInOAuth({ serverOrigin });
      await waitForCondition(
        () => store.getSnapshot().signInPending === true && Boolean(store.getSnapshot().authorizeUrl),
        () => `before setServer (${JSON.stringify(store.getSnapshot())})`,
      );
      const switchRes = await store.setServer({ mode: 'self-hosted', serverOrigin: serverOriginB, verify: true });
      assert.equal(switchRes.ok, true);
      assert.equal(store.getSnapshot().signInPending, false);
      assert.equal(store.getSnapshot().busy, false);
      assert.equal(store.getSnapshot().error, '');

      void store.signInExternalOAuth({ provider: 'github' });
      await waitForCondition(
        () => store.getSnapshot().signInPending === true && Boolean(store.getSnapshot().authorizeUrl),
        () => `external OAuth signInPending=true (${JSON.stringify(store.getSnapshot())})`,
      );
      tree = h.render(AccountSection, { t });
      const extCancelBtn = h.findAll(tree, (n) => n.props['data-cloud-action'] === 'cancel-oauth')[0];
      assert.ok(extCancelBtn);
      assert.equal(Boolean(extCancelBtn.props.disabled), false);
      await extCancelBtn.props.onClick();
      await waitForCondition(
        () => store.getSnapshot().signInPending === false && store.getSnapshot().busy === false && runtime.getState().signInPending === false,
        () => `external cancel (${JSON.stringify(store.getSnapshot())})`,
      );
      assert.equal(store.getSnapshot().error, '');
    } finally {
      store.dispose();
      await runtime.stop();
      server.closeAllConnections?.();
      serverB.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      await new Promise((resolve) => serverB.close(resolve));
    }
  }, { rmOptions: { maxRetries: 10, retryDelay: 50 } });
});

test('cloud-store surfaces cancelSignIn failures and keeps original OAuth timeout feedback alive', async () => {
  let state = { signInPending: true, authorizeUrl: 'https://whaleisle.net/auth?s=1' };
  /** @type {((s: any) => void) | null} */
  let onChange = null;
  const loginDeferred = Promise.withResolvers();
  const h = createHarness({});
  const mod = await loadClient(h);
  const store = mod.createCloudStore({
    cloudApi: {
      getState: async () => ({ ...state }),
      onStateChanged: (fn) => {
        onChange = fn;
        return () => { onChange = null; };
      },
      signInOAuth: () => loginDeferred.promise,
      cancelSignIn: async () => {
        throw new Error('bridge cancel failed');
      },
    },
  });
  await store.start();
  try {
    const signInPromise = store.signInOAuth();
    onChange?.({ ...state });

    const cancelRes = await store.cancelSignIn();
    assert.equal(cancelRes.ok, false);
    assert.match(cancelRes.error, /bridge cancel failed/);
    assert.match(store.getSnapshot().error, /bridge cancel failed/);
    assert.equal(store.getSnapshot().signInPending, true);
    assert.equal(store.getSnapshot().busy, false);

    state = { signInPending: false, authorizeUrl: null };
    onChange?.({ ...state });
    loginDeferred.reject(new Error('OAUTH_TIMEOUT'));
    const signInRes = await signInPromise;
    assert.equal(signInRes.ok, false);
    assert.equal(store.getSnapshot().signInPending, false);
    assert.equal(store.getSnapshot().busy, false);
    assert.equal(store.getSnapshot().error, '浏览器授权超时，请重新发起登录');
  } finally {
    store.dispose();
  }
});

test('CloudServerModal groups footer buttons on the right, unifies cancel labels, and styles disabled/waiting primary buttons', async () => {
  const h = createHarness({
    signedIn: false,
    officialAvailable: true,
    serverMode: 'self-hosted',
    serverOrigin: 'https://self.wisle.dev',
    spaces: [],
    deviceState: { state: 'unpaired', canConnect: false },
  });
  const mod = await loadClient(h);
  const store = mod.createCloudStore({ cloudApi: h.cloudApi });
  await store.start();
  const AccountSection = mod.createCloudAccountSection({ cloudStore: store, useCloudState: () => store.getSnapshot() });
  const tZh = (k, v) => translateCloud('zh', k, v);
  const tEn = (k, v) => translateCloud('en', k, v);

  // Unified cancel label across Wisle and DeepSeek sign-in flows
  assert.equal(tZh('account.oauthCancel'), '取消');
  assert.equal(tZh('deepseek.cancel'), '取消');
  assert.equal(tEn('account.oauthCancel'), 'Cancel');
  assert.equal(tEn('deepseek.cancel'), 'Cancel');

  // Signed-out Wisle sign-in button carries high-contrast primary class; styles cover waiting + disabled states via tokens
  let tree = h.render(AccountSection, { t: tZh });
  const wisleSignInBtn = h.findAll(tree, (n) => n.props['data-wisle-action'] === 'signin')[0];
  assert.ok(wisleSignInBtn);
  assert.match(String(wisleSignInBtn.props.className || ''), /\bdshc-btnPrimary\b/);

  const stylesSource = fs.readFileSync(path.join(PLUGIN_ROOT, 'client-src', 'styles.js'), 'utf8');
  assert.match(stylesSource, /\.dshc-btnPrimary\[aria-busy='true'\]:disabled/);
  assert.match(stylesSource, /\.dshc-btnPrimary:disabled:not\(\[aria-busy='true'\]\)/);

  // Open Private Server modal and verify [关闭] + [登录鲸屿账号] live together in modal footer (not inside <form>)
  h.findAll(tree, (n) => n.props['data-cloud-action'] === 'open-server-modal')[0].props.onClick();
  tree = h.render(AccountSection, { t: tZh });

  const modalNode = h.findAll(tree, (n) => n.props.className === 'dshc-serverModal')[0];
  assert.ok(modalNode);
  const formNode = h.findAll(modalNode, (n) => n.type === 'form' && n.props.id === 'dshc-server-auth-form')[0];
  assert.ok(formNode);
  assert.equal(h.findAll(formNode, (n) => n.type === 'button' && n.props.type === 'submit').length, 0);

  const footerTree = h.render(() => modalNode.props.footer, {});
  const footerButtons = h.findAll(footerTree, (n) => n.type === 'button');
  assert.deepEqual(
    footerButtons.map((b) => h.textOf(b)),
    ['关闭', '登录鲸屿账号'],
  );
  const submitBtn = footerButtons[1];
  assert.equal(submitBtn.props.form, 'dshc-server-auth-form');
  assert.equal(submitBtn.props.disabled, true);
  assert.match(String(submitBtn.props.className || ''), /\bdshc-btnPrimary\b/);

  // Filling credentials enables the footer submit button and triggers signInPassword
  h.findAll(modalNode, (n) => n.type === 'input' && n.props['aria-label'] === '邮箱')[0]
    .props.onChange({ target: { value: 'user@self.dev' } });
  h.findAll(modalNode, (n) => n.type === 'input' && n.props['aria-label'] === '密码')[0]
    .props.onChange({ target: { value: 'pw123' } });
  tree = h.render(AccountSection, { t: tZh });
  const refreshedModal = h.findAll(tree, (n) => n.props.className === 'dshc-serverModal')[0];
  const refreshedFooter = h.render(() => refreshedModal.props.footer, {});
  const enabledSubmit = h.findAll(refreshedFooter, (n) => n.type === 'button' && n.props.type === 'submit')[0];
  assert.equal(enabledSubmit.props.disabled, false);
  await enabledSubmit.props.onClick();
  assert.equal(
    h.calls.some((c) => c[0] === 'signInPassword' && c[1].email === 'user@self.dev' && c[1].serverOrigin === 'https://self.wisle.dev'),
    true,
  );

  store.dispose();
});
