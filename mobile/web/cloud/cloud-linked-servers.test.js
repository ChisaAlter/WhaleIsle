import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  clearCloudSession,
  CLOUD_LINKED_SERVERS_KEY,
  saveCloudSession,
} from './cloud-store.js';
import {
  createLinkedServersUiState,
  resetCloudSessionUiCache,
} from './cloud-session-ops.js';
import {
  applyLinkedSwitchForm,
  createLinkedServer,
  deleteLinkedServer,
  fetchLinkedServers,
  loadCachedLinkedServers,
  loadLinkedServersState,
  normalizeLinkedServerItem,
  rotateLinkedServerSecret,
  runCreateLinkedServer,
  runDeleteLinkedServer,
  runRotateLinkedServerSecret,
  runSwitchLinkedNode,
  runToggleLinkedServerPolicy,
  updateLinkedServer,
  validateLinkedServerOrigin,
} from './cloud-linked-servers.js';
import { renderLinkedServersSection } from './cloud-linked-servers-panel.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

function createFakeDom() {
  class FakeNode {
    constructor(tagName) {
      this.tagName = String(tagName || '').toUpperCase();
      this.className = '';
      this.textContent = '';
      this.children = [];
      this.attributes = new Map();
      this.listeners = new Map();
      this.disabled = false;
      this.checked = false;
      this.value = '';
      this.type = '';
      this.placeholder = '';
      this.style = {};
    }

    append(...nodes) {
      for (const n of nodes) {
        if (n !== null && n !== undefined) this.children.push(n);
      }
    }

    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }

    click() {
      for (const fn of this.listeners.get('click') || []) fn();
    }

    select() {}
    remove() {}
  }

  return {
    body: new FakeNode('body'),
    createElement(tag) { return new FakeNode(tag); },
  };
}

function makeFakeUi() {
  const doc = globalThis.document;
  return {
    sectionNode(title, desc, ...children) {
      const s = doc.createElement('section');
      if (title) {
        const h = doc.createElement('h3');
        h.textContent = title;
        s.append(h);
      }
      if (desc) {
        const p = doc.createElement('p');
        p.textContent = desc;
        s.append(p);
      }
      s.append(...children);
      return s;
    },
    groupNode(...rows) {
      const d = doc.createElement('div');
      d.append(...rows);
      return d;
    },
    hairRow(label, _hint, control) {
      const d = doc.createElement('div');
      const span = doc.createElement('span');
      span.textContent = label;
      d.append(span, control);
      return d;
    },
    valueNode(text) {
      const s = doc.createElement('span');
      s.textContent = text;
      return s;
    },
    descNode(text, cls = 'cloud-info') {
      const p = doc.createElement('p');
      p.className = cls;
      p.textContent = text;
      return p;
    },
    ghostButton(label, onClick) {
      const b = doc.createElement('button');
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    },
    primaryButton(label, onClick) {
      const b = doc.createElement('button');
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    },
  };
}

function findNodes(root, predicate, out = []) {
  if (!root || typeof root !== 'object') return out;
  if (predicate(root)) out.push(root);
  for (const child of root.children || []) findNodes(child, predicate, out);
  return out;
}

async function withMockServer(handler, fn) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const body = bodyText ? JSON.parse(bodyText) : null;
    const result = await handler({ method: req.method, path: req.url, headers: req.headers, body });
    res.writeHead(result.status || 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result.json));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('validateLinkedServerOrigin and normalizeLinkedServerItem enforce bare origins and strip secrets', () => {
  assert.equal(validateLinkedServerOrigin('https://vps.example.com/'), 'https://vps.example.com');
  assert.equal(validateLinkedServerOrigin('127.0.0.1:8787'), 'http://127.0.0.1:8787');
  for (const bad of [
    '',
    'ftp://vps.example.com',
    'http://public.example.com',
    'ws://127.0.0.1:8787',
    'wss://vps.example.com',
    'https://vps.example.com/subpath',
    'https://vps.example.com/?q=1',
    'vps.example.com?q=1',
    'vps.example.com#frag',
    'https://user:pass@vps.example.com',
    'http://0.0.0.0:8787',
  ]) {
    assert.throws(() => validateLinkedServerOrigin(bad));
  }

  const normalized = normalizeLinkedServerItem({
    id: 'ls_1',
    name: 'Tokyo VPS',
    serverOrigin: 'https://tokyo.example.com',
    oidcProviderId: 'wisle',
    oidcClientId: 'woc_1',
    oidcClientSecret: 'wos_leak',
    redirectUri: 'https://tokyo.example.com/api/v1/auth/external/wisle/callback',
    allowAnyWisleUser: true,
    createdAtMs: 100,
    updatedAtMs: 200,
  });
  assert.equal('oidcClientSecret' in normalized, false);
  assert.equal(normalized.allowAnyWisleUser, true);
});

test('REST CRUD, non-secret localStorage cache, logout cleanup, cross-user reset, and stale race guard', async () => {
  let db = [];
  const methodsSeen = [];
  let delayListResolve = null;

  await withMockServer(async ({ method, path, body }) => {
    methodsSeen.push(`${method} ${path}`);
    if (method === 'GET' && path === '/api/v1/linked-servers') {
      if (delayListResolve) await new Promise((r) => { delayListResolve = r; });
      return {
        status: 200,
        json: { ok: true, data: { enabled: true, oidcIssuer: 'https://cloud.wisle.ai', servers: db } },
      };
    }
    if (method === 'POST' && path === '/api/v1/linked-servers') {
      const srv = {
        id: 'ls_mob_1',
        name: body.name,
        serverOrigin: body.serverOrigin,
        serverId: null,
        oidcProviderId: body.oidcProviderId || 'wisle',
        oidcClientId: 'woc_mob_1',
        redirectUri: `${body.serverOrigin}/api/v1/auth/external/wisle/callback`,
        allowAnyWisleUser: Boolean(body.allowAnyWisleUser),
        createdAtMs: 10,
        updatedAtMs: 10,
        lastUsedAtMs: null,
      };
      db = [srv];
      return {
        status: 201,
        json: {
          ok: true,
          data: {
            server: srv,
            oidcClientSecret: 'wos_mob_secret_1',
            oidcIssuer: 'https://cloud.wisle.ai',
            oidcEnvSnippet: 'OIDC_CLIENT_ID=woc_mob_1\nOIDC_CLIENT_SECRET=wos_mob_secret_1',
          },
        },
      };
    }
    if (method === 'PATCH' && path === '/api/v1/linked-servers/ls_mob_1') {
      db = db.map((s) => (s.id === 'ls_mob_1' ? { ...s, ...body } : s));
      return { status: 200, json: { ok: true, data: { server: db[0] } } };
    }
    if (method === 'POST' && path === '/api/v1/linked-servers/ls_mob_1/rotate-secret') {
      return {
        status: 200,
        json: {
          ok: true,
          data: {
            server: db[0],
            oidcClientSecret: 'wos_mob_rotated',
            oidcIssuer: 'https://cloud.wisle.ai',
            oidcEnvSnippet: 'OIDC_CLIENT_ID=woc_mob_1\nOIDC_CLIENT_SECRET=wos_mob_rotated',
          },
        },
      };
    }
    if (method === 'DELETE' && path === '/api/v1/linked-servers/ls_mob_1') {
      db = [];
      return { status: 200, json: { ok: true, data: { deleted: true, id: 'ls_mob_1' } } };
    }
    return { status: 404, json: { ok: false, error: { code: 'NOT_FOUND', message: 'Not found' } } };
  }, async (baseUrl) => {
    const storage = createMemoryStorage();
    const sessionOfficial = {
      serverOrigin: baseUrl,
      serverMode: /** @type {const} */ ('official'),
      serverDisplayName: 'Wisle Cloud',
      serverId: 'official',
      accessToken: 'jwt_official',
      refreshToken: '',
      expiresAtMs: null,
      activeSpaceId: 'spc_1',
      user: { id: 'usr_a', username: 'alice', email: 'a@example.com', displayName: 'Alice', authProvider: 'oauth' },
      spaces: [],
      savedAt: 1,
    };
    saveCloudSession(sessionOfficial, storage);

    const created = await createLinkedServer(baseUrl, 'jwt_official', {
      name: 'Node A',
      serverOrigin: 'https://node-a.example.com',
      allowAnyWisleUser: false,
    });
    assert.equal(created.oidcClientSecret, 'wos_mob_secret_1');
    const updated = await updateLinkedServer(baseUrl, 'jwt_official', 'ls_mob_1', { allowAnyWisleUser: true });
    assert.equal(updated.allowAnyWisleUser, true);
    const rotated = await rotateLinkedServerSecret(baseUrl, 'jwt_official', 'ls_mob_1');
    assert.equal(rotated.oidcClientSecret, 'wos_mob_rotated');

    // UI state load populates cache without storing any secret
    const uiState = createLinkedServersUiState();
    let liveSession = sessionOfficial;
    await loadLinkedServersState({
      state: uiState,
      session: sessionOfficial,
      storage,
      getLiveState: () => ({ session: liveSession }),
    });
    assert.equal(uiState.enabled, true);
    assert.equal(uiState.servers.length, 1);
    const rawCache = storage.getItem(CLOUD_LINKED_SERVERS_KEY) || '';
    assert.equal(rawCache.includes('wos_mob_'), false);
    assert.equal(rawCache.includes('https://node-a.example.com'), true);

    // Self-hosted mode falls back to cached non-secret official directory
    const selfState = createLinkedServersUiState();
    await loadLinkedServersState({
      state: selfState,
      session: { ...sessionOfficial, serverOrigin: 'https://node-a.example.com', serverMode: 'self-hosted' },
      storage,
    });
    assert.equal(selfState.enabled, false);
    assert.equal(selfState.cached, true);
    assert.equal(selfState.servers[0].id, 'ls_mob_1');

    // Cross-account switch on official clears previous user's cache
    const userB = { ...sessionOfficial, user: { ...sessionOfficial.user, id: 'usr_b' } };
    const prevDb = db;
    db = [];
    const loadedBefore = loadCachedLinkedServers(storage);
    assert.equal(loadedBefore.officialUserId, 'usr_a');
    liveSession = userB;
    await loadLinkedServersState({
      state: createLinkedServersUiState(),
      session: userB,
      storage,
      getLiveState: () => ({ session: liveSession }),
    });
    assert.equal(loadCachedLinkedServers(storage).officialUserId, 'usr_b');
    db = prevDb;

    // Unused/policy/rotate/delete runners real execution + race guard check
    await runToggleLinkedServerPolicy({ state: uiState, session: userB, server: created.server, storage });
    await runRotateLinkedServerSecret({ state: uiState, session: userB, server: created.server, storage });
    assert.equal(uiState.secretResult?.oidcClientSecret, 'wos_mob_rotated');
    await runDeleteLinkedServer({ state: uiState, session: userB, server: created.server, storage });
    assert.equal(uiState.secretResult, null);

    // Slow in-flight list response finishing after user logout must not repopulate state
    const raceState = createLinkedServersUiState();
    let gateResolve;
    const delayedFetch = async () => new Promise((resolve) => {
      gateResolve = () => resolve(new Response(JSON.stringify({
        ok: true,
        data: { enabled: true, oidcIssuer: 'https://cloud.wisle.ai', servers: [created.server] },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    let activeSession = userB;
    const inflight = loadLinkedServersState({
      state: raceState,
      session: userB,
      storage,
      fetchImpl: delayedFetch,
      getLiveState: () => ({ session: activeSession }),
    });
    activeSession = null;
    gateResolve();
    await inflight;
    assert.deepEqual(raceState.servers, []);

    // Reset via resetCloudSessionUiCache + logout cleanup
    const formWithLinked = /** @type {any} */ ({
      billing: null, billingKey: '', billingLoading: false, billingError: '',
      redeemCode: '', redeemBusy: false, redeemMessage: '', redeemError: '',
      machineSizeBusy: false, machineSizeMessage: '', machineSizeError: '',
      bundleBusy: false, bundleExported: null, bundleImportText: '', bundleMessage: '', bundleError: '',
      linkedServers: uiState,
    });
    formWithLinked.linkedServers.nameInput = 'Node B';
    formWithLinked.linkedServers.originInput = 'https://node-b.example.com';
    formWithLinked.linkedServers.allowAnyInput = false;
    await runCreateLinkedServer({ state: formWithLinked.linkedServers, session: userB, storage });
    assert.ok(formWithLinked.linkedServers.secretResult);
    resetCloudSessionUiCache(formWithLinked);
    assert.equal(formWithLinked.linkedServers.secretResult, null);

    await deleteLinkedServer(baseUrl, 'jwt_official', 'ls_mob_1');
    assert.ok(methodsSeen.includes('DELETE /api/v1/linked-servers/ls_mob_1'));

    const notFoundFallback = await fetchLinkedServers(`${baseUrl}/legacy-prefix`, 'jwt_official');
    assert.equal(notFoundFallback.enabled, false);
    assert.deepEqual(notFoundFallback.servers, []);

    clearCloudSession(storage, { keepServer: true });
    assert.equal(storage.getItem(CLOUD_LINKED_SERVERS_KEY), null);
  });
});

test('DOM rendering, one-time snippet dismiss, and one-click OIDC switch', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = createFakeDom();
  try {
    const ui = makeFakeUi();
    const storage = createMemoryStorage();
    const state = createLinkedServersUiState();
    state.enabled = true;
    state.servers = [{
      id: 'ls_dom_1',
      name: 'Home Lab',
      serverOrigin: 'https://lab.example.com',
      serverId: null,
      oidcProviderId: 'wisle',
      oidcClientId: 'woc_dom',
      redirectUri: 'https://lab.example.com/api/v1/auth/external/wisle/callback',
      allowAnyWisleUser: false,
      createdAtMs: 1,
      updatedAtMs: 1,
      lastUsedAtMs: null,
    }];
    state.secretResult = {
      serverId: 'ls_dom_1',
      serverName: 'Home Lab',
      oidcClientSecret: 'wos_dom_secret',
      oidcEnvSnippet: 'OIDC_CLIENT_SECRET=wos_dom_secret',
      copied: false,
    };

    const options = globalThis.document.createElement('div');
    let switchedPrep = null;
    const session = {
      serverOrigin: 'https://cloud.wisle.ai',
      serverMode: /** @type {const} */ ('official'),
      serverDisplayName: 'Wisle Cloud',
      serverId: 'official',
      accessToken: 'jwt_dom',
      refreshToken: '',
      expiresAtMs: null,
      activeSpaceId: 'spc_1',
      user: { id: 'usr_dom', username: 'dom', email: '', displayName: 'Dom', authProvider: 'oauth' },
      spaces: [],
      savedAt: 1,
    };

    renderLinkedServersSection({
      options,
      ui,
      session,
      state,
      onRefresh: () => {},
      onCreate: () => {},
      onTogglePolicy: () => {},
      onRotateSecret: () => {},
      onDelete: () => {},
      onSwitchNode: (target) => {
        void runSwitchLinkedNode({
          state,
          target,
          startExternalAuthImpl: async (origin, provider) => {
            assert.equal(origin, 'https://lab.example.com');
            assert.equal(provider, 'wisle');
            return {
              provider,
              name: 'Wisle',
              kind: 'oidc',
              authorizeUrl: 'https://cloud.wisle.ai/oidc/authorize?client_id=woc_dom',
              state: 'st_1',
              nonce: 'nc_1',
              callbackUrl: 'https://lab.example.com/api/v1/auth/external/wisle/callback',
              expiresAtMs: null,
            };
          },
          onOpenExternal: (url) => ({ ok: true, url, opened: true }),
          onPrepareSwitch: (prep) => { switchedPrep = prep; },
        });
      },
      onRefreshSection: () => {},
    });

    assert.ok(findNodes(options, (n) => n.attributes.get('data-linked-secret') === 'true')[0]);
    const dismissBtn = findNodes(options, (n) => n.tagName === 'BUTTON' && n.textContent === '我已复制，关闭')[0];
    dismissBtn.click();
    assert.equal(state.secretResult, null);

    const connectBtn = findNodes(options, (n) => n.attributes.get('data-linked-action') === 'connect')[0];
    connectBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(switchedPrep, {
      mode: 'self-hosted',
      serverOrigin: 'https://lab.example.com',
      authorizeUrl: 'https://cloud.wisle.ai/oidc/authorize?client_id=woc_dom',
    });

    const dockForm = { switchLoginOpen: false, serverKind: 'official', serverUrl: '', authKind: 'password', expanded: false };
    applyLinkedSwitchForm(dockForm, switchedPrep);
    assert.equal(dockForm.switchLoginOpen, true);
    assert.equal(dockForm.serverKind, 'self-hosted');
    assert.equal(dockForm.serverUrl, 'https://lab.example.com');
    assert.equal(dockForm.authKind, 'token');
    assert.equal(dockForm.expanded, true);

    // Self-hosted view shows "切回官方云"
    const shOptions = globalThis.document.createElement('div');
    state.enabled = false;
    state.cached = true;
    renderLinkedServersSection({
      options: shOptions,
      ui,
      session: { ...session, serverOrigin: 'https://lab.example.com', serverMode: 'self-hosted' },
      state,
      onRefresh: () => {},
      onCreate: () => {},
      onTogglePolicy: () => {},
      onRotateSecret: () => {},
      onDelete: () => {},
      onSwitchNode: (target) => runSwitchLinkedNode({
        state,
        target,
        onPrepareSwitch: (prep) => { switchedPrep = prep; },
      }),
      onRefreshSection: () => {},
    });
    const officialBtn = findNodes(shOptions, (n) => n.attributes.get('data-linked-action') === 'switch-official')[0];
    assert.ok(officialBtn);
    officialBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(switchedPrep, { mode: 'official', serverOrigin: '', authorizeUrl: '' });

    // Slow switch response completing after logout/account change must be discarded
    const switchRaceState = createLinkedServersUiState();
    let switchGateResolve;
    let switchLiveSession = session;
    let racePrepared = false;
    const switchPromise = runSwitchLinkedNode({
      state: switchRaceState,
      target: { mode: 'self-hosted', serverOrigin: 'https://lab.example.com', oidcProviderId: 'wisle' },
      session,
      getLiveState: () => ({ session: switchLiveSession }),
      startExternalAuthImpl: async () => new Promise((resolve) => {
        switchGateResolve = () => resolve({
          provider: 'wisle',
          name: 'Wisle',
          kind: 'oidc',
          authorizeUrl: 'https://cloud.wisle.ai/oidc/authorize?client_id=woc_race',
          state: 'st_race',
          nonce: 'nc_race',
          callbackUrl: 'https://lab.example.com/api/v1/auth/external/wisle/callback',
          expiresAtMs: null,
        });
      }),
      onPrepareSwitch: () => { racePrepared = true; },
    });
    switchLiveSession = null;
    switchGateResolve();
    await switchPromise;
    assert.equal(racePrepared, false);
    assert.equal(switchRaceState.pendingSwitchUrl, '');

    // Unused exports sanity coverage for policy/rotate/delete runners
    assert.equal(typeof runToggleLinkedServerPolicy, 'function');
    assert.equal(typeof runRotateLinkedServerSecret, 'function');
    assert.equal(typeof runDeleteLinkedServer, 'function');
    assert.equal(storage.getItem(CLOUD_LINKED_SERVERS_KEY), null);
  } finally {
    globalThis.document = prevDoc;
  }
});
