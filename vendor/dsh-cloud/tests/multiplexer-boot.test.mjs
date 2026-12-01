import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudStore } from '../client-src/cloud-store.js';
import { bootstrapCloudMultiplexer, createHttpBackendDescriptor } from '../client-src/multiplexer-boot.js';

function createMockCloudApi(initialState) {
  let state = { ...initialState };
  const listeners = new Set();
  const calls = [];
  return {
    calls,
    emit(next) {
      state = { ...state, ...next };
      for (const fn of [...listeners]) fn(state);
    },
    api: {
      async getState() {
        return { ...state };
      },
      async setServer(payload) {
        calls.push(['setServer', payload]);
        state = { ...state, serverMode: payload.mode, serverOrigin: payload.serverOrigin || state.serverOrigin };
        return { ...state };
      },
      async signInOAuth(opts) {
        calls.push(['signInOAuth', opts]);
        return { ok: true };
      },
      async signInPassword(payload) {
        calls.push(['signInPassword', payload]);
        return { ok: true };
      },
      async signOut() {
        calls.push(['signOut']);
        state = {
          ...state,
          signedIn: false,
          user: null,
          activeSpaceId: '',
          spaces: [],
          deviceState: { state: 'signed-out', canConnect: false, deviceId: null, reason: null },
          activeTunnelTasks: [],
          proxyBaseUrl: null,
        };
        for (const fn of [...listeners]) fn(state);
        return { ok: true };
      },
      async confirmForeignDevice(payload) { calls.push(['confirmForeignDevice', payload]); return { ok: true }; },
      async listDevices(opts) { calls.push(['listDevices', opts]); return { localDevices: [], serverDevices: [] }; },
      async revokeDevice(payload) { calls.push(['revokeDevice', payload]); return { ok: true }; },
      async setTrustMode(payload) { calls.push(['setTrustMode', payload]); return { ok: true }; },
      async grantStanding(payload) { calls.push(['grantStanding', payload]); return { ok: true }; },
      async revokeStanding(payload) { calls.push(['revokeStanding', payload]); return { ok: true }; },
      async listSyncedCredentials(opts) {
        calls.push(['listSyncedCredentials', opts]);
        return { items: [], routingPolicy: { tierOrder: ['personal', 'space', 'server_default'], blockServerFallback: false } };
      },
      async setCredentialSync(payload) { calls.push(['setCredentialSync', payload]); return { ok: true }; },
      async setModelRouting(payload) { calls.push(['setModelRouting', payload]); return { ok: true }; },
      async handoffToLocal(payload) { calls.push(['handoffToLocal', payload]); return { ok: true }; },
      async handoffToCloud(payload) { calls.push(['handoffToCloud', payload]); return { ok: true }; },
      onStateChanged(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
}

function createFakeStreamBackend(spaceId, handler) {
  const rpcCalls = [];
  return {
    spaceId,
    rpcCalls,
    isAvailable: () => true,
    fetch: async (input) => new Response(JSON.stringify({ ok: true, value: { input, spaceId } }), { status: 200 }),
    rpc: {
      async call(_channel, endpoint, payload) {
        rpcCalls.push({ endpoint, payload });
        return handler(endpoint, payload);
      },
      open() {
        return (async function* empty() {
          await Promise.resolve();
        }());
      },
    },
  };
}

test('multiplexer-boot keeps pure local dsh web untouched when window.shell.cloud is missing or signed out', async () => {
  const markerTransport = { rpc: { call: async () => ({ ok: true, value: { localOnly: true } }), open: () => (async function* () {})() } };
  const fakeWin = { __DSH_TRANSPORT__: markerTransport };

  const webBoot = bootstrapCloudMultiplexer({ windowObj: fakeWin });
  assert.equal(webBoot.isActive(), false);
  assert.equal(fakeWin.__DSH_TRANSPORT__, markerTransport);
  assert.equal(Object.hasOwn(fakeWin, '__DSH_FILE_UPLOAD__'), false);
  webBoot.dispose();

  const mock = createMockCloudApi({
    signedIn: false,
    serverMode: 'official',
    serverOrigin: '',
    user: null,
    activeSpaceId: '',
    spaces: [],
    deviceState: { state: 'unpaired', canConnect: false, deviceId: null, reason: null },
    trustMode: { mode: 'enforce', effectiveMode: 'enforce', sealIntact: true, tamperDetected: false, lockedToEnforce: false, canDowngrade: true, canIssueStandingGrant: true, reason: null },
    standingGrants: [],
    tunnelConnected: false,
    activeTunnelTasks: [],
    proxyBaseUrl: null,
  });
  const store = createCloudStore({ cloudApi: mock.api });
  const signedOutBoot = bootstrapCloudMultiplexer({
    cloudApi: mock.api,
    cloudStore: store,
    windowObj: fakeWin,
  });
  await store.start();
  const active = await signedOutBoot.sync();
  assert.equal(active, false);
  assert.equal(signedOutBoot.isActive(), false);
  assert.equal(fakeWin.__DSH_TRANSPORT__, markerTransport);
  signedOutBoot.dispose();
  store.dispose();
});

test('multiplexer-boot consumes object deviceState/trustMode/activeTunnelTasks, enforces tombstone/foreign isolation, and restores globals on sign-out', async () => {
  const originalTransport = { loadBundle: () => {}, rpc: { call: async () => ({ ok: true, value: { orig: true } }), open: () => (async function* () {})() } };
  const fakeWin = { __DSH_TRANSPORT__: originalTransport };
  const localBackend = createFakeStreamBackend(null, (endpoint, payload) => ({
    ok: true,
    value: endpoint === 'session/create' ? { sessionId: 'loc-1', received: payload } : { items: [] },
  }));
  const mock = createMockCloudApi({
    signedIn: false,
    serverMode: 'official',
    serverOrigin: 'https://wisle.example',
    user: null,
    activeSpaceId: '',
    spaces: [],
    deviceState: { state: 'unpaired', canConnect: false, deviceId: null, reason: null },
    trustMode: { mode: 'enforce', effectiveMode: 'enforce', sealIntact: true, tamperDetected: false, lockedToEnforce: false, canDowngrade: true, canIssueStandingGrant: true, reason: null },
    standingGrants: [],
    tunnelConnected: false,
    activeTunnelTasks: [],
    proxyBaseUrl: null,
  });
  const store = createCloudStore({ cloudApi: mock.api });
  await store.start();

  const boot = bootstrapCloudMultiplexer({
    cloudApi: mock.api,
    cloudStore: store,
    windowObj: fakeWin,
    createLocalBackend: () => localBackend,
    createCloudBackend: (spaceId) => createFakeStreamBackend(spaceId, (endpoint, payload) => {
      if (endpoint === 'session/create') {
        return { ok: true, value: { sessionId: `cld-${spaceId}-1`, received: payload } };
      }
      return { ok: true, value: { items: [] } };
    }),
  });

  assert.equal(await boot.sync(), false);
  assert.equal(fakeWin.__DSH_TRANSPORT__, originalTransport);

  mock.emit({
    signedIn: true,
    user: { id: 'u-1', displayName: 'Alice' },
    activeSpaceId: 'sp-alpha',
    spaces: [{ spaceId: 'sp-alpha', name: 'Alpha' }],
    deviceState: { state: 'active', canConnect: true, deviceId: 'dev-local-99', reason: null },
    tunnelConnected: true,
    activeTunnelTasks: [{ id: 't-1' }],
    proxyBaseUrl: 'http://127.0.0.1:43120/cloud-proxy',
  });
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(boot.isActive(), true);
  assert.notEqual(fakeWin.__DSH_TRANSPORT__, originalTransport);

  // 1) local execution target -> routes to local backend
  store.setExecutionTarget('local');
  const locCreate = await fakeWin.__DSH_TRANSPORT__.rpc.call('/api', 'session/create', { args: { request: { cwd: 'C:\\repo' } } });
  assert.equal(locCreate.ok, true);
  assert.equal(locCreate.value.sessionId, 'loc-1');

  // 2) cloud-sandbox -> routes to cloud backend
  store.setExecutionTarget('cloud-sandbox');
  const cloudCreate = await fakeWin.__DSH_TRANSPORT__.rpc.call('/api', 'session/create', { args: { request: {} } });
  assert.equal(cloudCreate.ok, true);
  assert.equal(cloudCreate.value.sessionId, 'cloud:sp-alpha:cld-sp-alpha-1');

  // 3) cloud-local-target -> passes real deviceState.deviceId into executionTarget
  store.setExecutionTarget('cloud-local-target');
  const hybridCreate = await fakeWin.__DSH_TRANSPORT__.rpc.call('/api', 'session/create', { args: { request: {} } });
  assert.equal(hybridCreate.ok, true);
  assert.equal(hybridCreate.value.targetMode, 'local-target');
  assert.deepEqual(hybridCreate.value.received.args.request.executionTarget, {
    kind: 'local-daemon',
    deviceId: 'dev-local-99',
  });

  // 4) deviceState object transitioning to tombstone or foreign immediately detaches cloud transport
  mock.emit({
    deviceState: { state: 'tombstone', canConnect: false, deviceId: 'dev-local-99', reason: 'revoked' },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(boot.isActive(), false);
  assert.equal(fakeWin.__DSH_TRANSPORT__, originalTransport);

  // Recover active, then test foreign block and signOut cleanup
  mock.emit({
    deviceState: { state: 'active', canConnect: true, deviceId: 'dev-local-99', reason: null },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(boot.isActive(), true);

  mock.emit({
    deviceState: { state: 'foreign', canConnect: false, deviceId: 'dev-local-99', reason: 'foreign' },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(boot.isActive(), false);
  assert.equal(fakeWin.__DSH_TRANSPORT__, originalTransport);

  await store.signOut();
  assert.equal(boot.isActive(), false);
  assert.equal(fakeWin.__DSH_TRANSPORT__, originalTransport);
  assert.equal(Object.hasOwn(fakeWin, '__DSH_FILE_UPLOAD__'), false);

  boot.dispose();
  store.dispose();
});

test('createHttpBackendDescriptor omits credentials and sends requests under proxy baseUrl', async () => {
  const requests = [];
  const descriptor = createHttpBackendDescriptor({
    spaceId: 'sp-1',
    baseUrl: 'http://127.0.0.1:45555/spaces/sp-1/',
    isAvailable: () => true,
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return new Response(JSON.stringify({ ok: true, value: { ping: true } }), { status: 200 });
    },
  });

  const rpcRes = await descriptor.rpc.call('/api', 'session/list', { args: {} });
  assert.equal(rpcRes.ok, true);
  assert.equal(requests[0].url, 'http://127.0.0.1:45555/spaces/sp-1/api/session/list');
  assert.equal(requests[0].init.credentials, 'omit');

  await descriptor.fetch('/api/session/uploadFileBinary?sessionId=s1', { method: 'POST' });
  assert.equal(requests[1].url, 'http://127.0.0.1:45555/spaces/sp-1/api/session/uploadFileBinary?sessionId=s1');
  assert.equal(requests[1].init.credentials, 'omit');
});

test('multiplexer-boot triggers connection.reconnect() on mount, Space switch, device block, and signOut restore', async () => {
  const originalTransport = {
    rpc: {
      call: async () => ({ ok: true, value: { localOnly: true } }),
      open: () => (async function* () {})(),
    },
  };
  const fakeWin = { __DSH_TRANSPORT__: originalTransport };
  let reconnectCount = 0;
  let activeConnection = null;

  const mock = createMockCloudApi({
    signedIn: false,
    user: null,
    activeSpaceId: '',
    spaces: [],
    deviceState: { state: 'signed-out', canConnect: false, deviceId: null, reason: null },
    proxyBaseUrl: null,
  });
  const store = createCloudStore({ cloudApi: mock.api });
  const boot = bootstrapCloudMultiplexer({
    cloudStore: store,
    cloudApi: mock.api,
    windowObj: fakeWin,
    getConnection: () => activeConnection,
    createCloudBackend: (spaceId) => createFakeStreamBackend(spaceId, async () => ({ ok: true, value: { spaceId } })),
  });

  // Still signed out: no attach and no reconnect
  activeConnection = {
    reconnect() {
      reconnectCount += 1;
    },
  };
  await boot.sync();
  assert.equal(boot.isActive(), false);
  assert.equal(reconnectCount, 0);

  // Initial mount triggers reconnect once
  mock.emit({
    signedIn: true,
    user: { id: 'usr-1' },
    activeSpaceId: 'sp-alpha',
    spaces: [{ spaceId: 'sp-alpha' }, { spaceId: 'sp-beta' }],
    deviceState: { state: 'active', canConnect: true, deviceId: 'dev-1', reason: null },
    proxyBaseUrl: 'http://127.0.0.1:41000/spaces/sp-alpha',
  });
  assert.equal(boot.isActive(), true);
  assert.equal(reconnectCount, 1);

  // Non-routing state update keeps current multiplexer without redundant reconnect
  mock.emit({
    tunnelConnected: true,
    activeTunnelTasks: [{ id: 'task-1' }],
  });
  assert.equal(reconnectCount, 1);

  // Switching Space triggers hot reconnect
  mock.emit({
    activeSpaceId: 'sp-beta',
    proxyBaseUrl: 'http://127.0.0.1:41000/spaces/sp-beta',
  });
  assert.equal(reconnectCount, 2);

  // Device block restores global transport and triggers reconnect
  mock.emit({
    deviceState: { state: 'tombstone', canConnect: false, deviceId: 'dev-1', reason: 'revoked' },
  });
  assert.equal(boot.isActive(), false);
  assert.equal(fakeWin.__DSH_TRANSPORT__, originalTransport);
  assert.equal(reconnectCount, 3);

  // Recover active -> re-mounts and triggers reconnect
  mock.emit({
    deviceState: { state: 'active', canConnect: true, deviceId: 'dev-1', reason: null },
  });
  assert.equal(boot.isActive(), true);
  assert.equal(reconnectCount, 4);

  // Sign out -> restores original globals and triggers reconnect
  await store.signOut();
  assert.equal(boot.isActive(), false);
  assert.equal(fakeWin.__DSH_TRANSPORT__, originalTransport);
  assert.equal(reconnectCount, 5);

  boot.dispose();
  store.dispose();
});
