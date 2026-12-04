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
      async listDevices(opts) {
        calls.push(['listDevices', opts]);
        return {
          localDevices: Array.isArray(state.localDevices) ? state.localDevices : [],
          serverDevices: Array.isArray(state.serverDevices)
            ? state.serverDevices
            : (Array.isArray(state.devices) ? state.devices : []),
        };
      },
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

function createMockMuxWebSocket(url, protocols, socketsOut) {
  const listeners = new Map();
  const sentFrames = [];
  const socket = {
    url,
    protocols,
    sentFrames,
    readyState: 0,
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      listeners.set(type, list.filter((f) => f !== fn));
    },
    send(raw) {
      sentFrames.push(JSON.parse(raw));
    },
    close() {
      socket.readyState = 3;
      for (const fn of [...(listeners.get('close') || [])]) fn({});
    },
    emitOpen() {
      socket.readyState = 1;
      for (const fn of [...(listeners.get('open') || [])]) fn({});
    },
    emitMessage(obj) {
      for (const fn of [...(listeners.get('message') || [])]) fn({ data: JSON.stringify(obj) });
    },
  };
  socketsOut.push(socket);
  queueMicrotask(() => socket.emitOpen());
  return socket;
}

test('multiplexer-boot uses credentials:include + Harness envelopes + shared /api/remote.mux WS locally and /{space}/spaces/{space} + wisle.v1 in cloud', async () => {
  const httpRequests = [];
  const sockets = [];
  const fakeWin = {
    location: { protocol: 'http:', host: '127.0.0.1:41901' },
  };
  const mock = createMockCloudApi({
    signedIn: true,
    user: { id: 'usr-live' },
    activeSpaceId: 'sp-alpha',
    spaces: [{ spaceId: 'sp-alpha', name: 'Alpha' }],
    deviceState: { state: 'active', canConnect: true, deviceId: 'dev-1', reason: null },
    proxyBaseUrl: 'http://127.0.0.1:41900/cloud-proxy',
  });
  const store = createCloudStore({ cloudApi: mock.api });
  const boot = bootstrapCloudMultiplexer({
    cloudStore: store,
    cloudApi: mock.api,
    windowObj: fakeWin,
    fetchImpl: async (url, init = {}) => {
      const parsedBody = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
      httpRequests.push({ url, credentials: init.credentials, body: parsedBody });
      if (String(url).startsWith('http://127.0.0.1:41900/cloud-proxy/sp-alpha/spaces/sp-alpha/api/session/list')) {
        return new Response(JSON.stringify({
          type: 'server-response',
          rpcId: parsedBody.rpcId,
          result: { ok: true, value: { items: [{ sessionId: 'c-1', updatedAt: 200, running: false, blank: false }] } },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (String(url) === '/api/session/list') {
        return new Response(JSON.stringify({
          type: 'server-response',
          rpcId: parsedBody.rpcId,
          result: { ok: true, value: { items: [{ sessionId: 'l-1', updatedAt: 100, running: false, blank: false }] } },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: true, value: { ok: true } }), { status: 200 });
    },
    wsFactory: (url, protocols) => createMockMuxWebSocket(url, protocols, sockets),
  });

  await store.start();
  await boot.sync();
  assert.equal(boot.isActive(), true);

  // 1) Unary session/list routes BOTH local (credentials:'include') and cloud (/sp-alpha/spaces/sp-alpha, credentials:'omit')
  const listRes = await fakeWin.__DSH_TRANSPORT__.rpc.call('/api', 'session/list', { args: {} });
  assert.equal(listRes.ok, true);
  assert.deepEqual(listRes.value.items.map((i) => i.sessionId), ['cloud:sp-alpha:c-1', 'l-1']);

  const localHttp = httpRequests.find((r) => r.url === '/api/session/list');
  const cloudHttp = httpRequests.find((r) => r.url === 'http://127.0.0.1:41900/cloud-proxy/sp-alpha/spaces/sp-alpha/api/session/list');
  assert.equal(localHttp.credentials, 'include');
  assert.equal(localHttp.body.type, 'client-request');
  assert.equal(localHttp.body.method, 'session/list');
  assert.equal(cloudHttp.credentials, 'omit');
  assert.equal(cloudHttp.body.type, 'client-request');
  assert.equal(cloudHttp.body.method, 'session/list');

  // 2) Streaming $events uses shared WebSocket /api/remote.mux locally and /cloud-proxy/<sp>/spaces/<sp>/api/remote.mux with wisle.v1 in cloud
  const ac = new AbortController();
  const eventsIter = fakeWin.__DSH_TRANSPORT__.rpc.open('/api', '$events', { args: {} }, ac.signal)[Symbol.asyncIterator]();
  const followIter = fakeWin.__DSH_TRANSPORT__.rpc.open('/api', 'sessionStatus/follow', { args: {} }, ac.signal)[Symbol.asyncIterator]();
  await new Promise((r) => setTimeout(r, 15));

  // Verify NEVER sent HTTP POST /api/$events
  assert.equal(httpRequests.some((r) => String(r.url).includes('$events')), false);

  const localWs = sockets.find((s) => s.url === 'ws://127.0.0.1:41901/api/remote.mux');
  const cloudWs = sockets.find((s) => s.url === 'ws://127.0.0.1:41900/cloud-proxy/sp-alpha/spaces/sp-alpha/api/remote.mux');
  assert.ok(localWs);
  assert.ok(cloudWs);
  assert.equal(localWs.protocols, undefined);
  assert.deepEqual(cloudWs.protocols, ['wisle.v1']);

  // Multiple local logical streams reuse the single /api/remote.mux WebSocket (Token 1-socket limit)
  assert.equal(sockets.filter((s) => s.url === 'ws://127.0.0.1:41901/api/remote.mux').length, 1);
  assert.equal(localWs.sentFrames.some((f) => f.type === 'open' && f.endpoint === '$events'), true);
  assert.equal(localWs.sentFrames.some((f) => f.type === 'open' && f.endpoint === 'sessionStatus/follow'), true);
  const localEvOpen = localWs.sentFrames.find((f) => f.endpoint === '$events');
  const cloudEvOpen = cloudWs.sentFrames.find((f) => f.endpoint === '$events');
  assert.ok(localEvOpen && cloudEvOpen);

  localWs.emitMessage({ type: 'item', streamId: localEvOpen.streamId, value: { type: 'ready', clientId: 'loc-1', host: { home: 'C:\\' } } });
  cloudWs.emitMessage({ type: 'item', streamId: cloudEvOpen.streamId, value: { type: 'ready', clientId: 'cld-1', host: { home: '/s' } } });
  const readyFrame = (await eventsIter.next()).value;
  assert.equal(readyFrame.type, 'ready');
  assert.equal(readyFrame.clientId, 'loc-1');

  ac.abort();
  await eventsIter.return?.();
  await followIter.return?.();
  boot.dispose();
  store.dispose();
});

test('multiplexer-boot routes cloud-local-target to explicit targetDeviceId when selected', async () => {
  const mock = createMockCloudApi({
    signedIn: true,
    serverMode: 'official',
    serverOrigin: 'https://wisle.example',
    user: { id: 'u-1' },
    activeSpaceId: 'sp-alpha',
    spaces: [{ spaceId: 'sp-alpha', name: 'Alpha' }],
    deviceState: { state: 'active', canConnect: true, deviceId: 'dev-local-99', reason: null },
    devices: [
      { deviceId: 'dev-local-99', isCurrent: true, online: true },
      { deviceId: 'dev-remote-42', isCurrent: false, online: true },
    ],
    trustMode: { mode: 'enforce', effectiveMode: 'enforce', sealIntact: true, tamperDetected: false, lockedToEnforce: false, canDowngrade: true, canIssueStandingGrant: true, reason: null },
    standingGrants: [],
    tunnelConnected: true,
    activeTunnelTasks: [],
    proxyBaseUrl: 'http://127.0.0.1:41900',
  });
  const store = createCloudStore({ cloudApi: mock.api });
  await store.start();
  let capturedPayload = null;
  const fakeWin = { __DSH_TRANSPORT__: { loadBundle: () => {}, rpc: { call: async () => ({ ok: true }), open: () => (async function* () {})() } } };
  const boot = bootstrapCloudMultiplexer({
    cloudApi: mock.api,
    cloudStore: store,
    windowObj: fakeWin,
    createLocalBackend: () => createFakeStreamBackend(null, () => ({ ok: true })),
    createCloudBackend: (spaceId) => createFakeStreamBackend(spaceId, (_ep, payload) => {
      capturedPayload = payload;
      return { ok: true, value: { sessionId: 'cld-dev-1' } };
    }),
  });
  await boot.sync();

  store.setExecutionTarget('cloud-local-target', { targetDeviceId: 'dev-remote-42' });
  await fakeWin.__DSH_TRANSPORT__.rpc.call('/api', 'session/create', { args: {} });
  assert.deepEqual(capturedPayload.args.executionTarget, { kind: 'local-daemon', deviceId: 'dev-remote-42' });

  store.setExecutionTarget('local');
  assert.equal(store.getSnapshot().targetDeviceId, '');

  boot.dispose();
  store.dispose();
});

test('multiplexer-boot clears stale targetDeviceId and reverts to local across node, account, and Space switches', async () => {
  const sentPayloads = [];
  const mock = createMockCloudApi({
    signedIn: true,
    serverMode: 'official',
    serverOrigin: 'https://official.example',
    user: { id: 'u-1' },
    activeSpaceId: 'sp-alpha',
    spaces: [{ spaceId: 'sp-alpha', name: 'Alpha' }, { spaceId: 'sp-beta', name: 'Beta' }],
    deviceState: { state: 'active', canConnect: true, deviceId: 'dev-local-1', reason: null },
    devices: [
      { deviceId: 'dev-local-1', isCurrent: true, online: true },
      { deviceId: 'dev-from-official', isCurrent: false, online: true },
    ],
    trustMode: { mode: 'enforce', effectiveMode: 'enforce', sealIntact: true, tamperDetected: false, lockedToEnforce: false, canDowngrade: true, canIssueStandingGrant: true, reason: null },
    standingGrants: [],
    tunnelConnected: true,
    activeTunnelTasks: [],
    proxyBaseUrl: 'http://127.0.0.1:41901/spaces/sp-alpha',
  });
  const store = createCloudStore({ cloudApi: mock.api });
  await store.start();
  const fakeWin = { __DSH_TRANSPORT__: { loadBundle: () => {}, rpc: { call: async () => ({ ok: true }), open: () => (async function* () {})() } } };
  const boot = bootstrapCloudMultiplexer({
    cloudApi: mock.api,
    cloudStore: store,
    windowObj: fakeWin,
    createLocalBackend: () => createFakeStreamBackend(null, (_ep, payload) => {
      sentPayloads.push({ backend: 'local', payload });
      return { ok: true, value: { sessionId: 'loc-s1' } };
    }),
    createCloudBackend: (spaceId) => createFakeStreamBackend(spaceId, (_ep, payload) => {
      sentPayloads.push({ backend: 'cloud', spaceId, payload });
      return { ok: true, value: { sessionId: 'cld-s1' } };
    }),
  });
  await boot.sync();

  store.setExecutionTarget('cloud-local-target', { targetDeviceId: 'dev-from-official' });
  assert.equal(store.getSnapshot().targetDeviceId, 'dev-from-official');

  // Switch federated node origin -> must clear executionTarget & targetDeviceId immediately
  mock.emit({
    serverMode: 'self-hosted',
    serverOrigin: 'https://node-two.example',
    activeSpaceId: 'sp-node2',
    proxyBaseUrl: 'http://127.0.0.1:41902/spaces/sp-node2',
  });
  assert.equal(store.getSnapshot().executionTarget, 'local');
  assert.equal(store.getSnapshot().targetDeviceId, '');
  await fakeWin.__DSH_TRANSPORT__.rpc.call('/api', 'session/create', { args: {} });
  assert.equal(sentPayloads[sentPayloads.length - 1].backend, 'local');
  assert.equal(sentPayloads[sentPayloads.length - 1].payload?.args?.executionTarget, undefined);

  // Switch Space -> must clear previous Space's targetDeviceId as well
  mock.emit({
    serverDevices: [
      { deviceId: 'dev-local-1', isCurrent: true, online: true },
      { deviceId: 'dev-node2-peer', isCurrent: false, online: true },
    ],
  });
  await store.refreshDetails();
  store.setExecutionTarget('cloud-local-target', { targetDeviceId: 'dev-node2-peer' });
  assert.equal(store.getSnapshot().targetDeviceId, 'dev-node2-peer');
  mock.emit({
    activeSpaceId: 'sp-node2-other',
    proxyBaseUrl: 'http://127.0.0.1:41902/spaces/sp-node2-other',
  });
  assert.equal(store.getSnapshot().executionTarget, 'local');
  assert.equal(store.getSnapshot().targetDeviceId, '');

  // Empty serverDevices with historical localDevices must NEVER allow cloud-local-target to Space A device
  mock.emit({
    localDevices: [{ deviceId: 'dev-from-official', isCurrent: false, online: true }],
    serverDevices: [],
  });
  await store.refreshDetails();
  store.setExecutionTarget('cloud-local-target', { targetDeviceId: 'dev-from-official' });
  assert.equal(store.getSnapshot().executionTarget, 'local');
  assert.equal(store.getSnapshot().targetDeviceId, '');
  await fakeWin.__DSH_TRANSPORT__.rpc.call('/api', 'session/create', { args: {} });
  assert.equal(sentPayloads[sentPayloads.length - 1].backend, 'local');

  // Refreshing device list without previously selected remote clears stale targetDeviceId
  mock.emit({
    serverDevices: [
      { deviceId: 'dev-local-1', isCurrent: true, online: true },
      { deviceId: 'dev-ghost', isCurrent: false, online: true },
    ],
  });
  await store.refreshDetails();
  store.setExecutionTarget('cloud-local-target', { targetDeviceId: 'dev-ghost' });
  assert.equal(store.getSnapshot().executionTarget, 'cloud-local-target');
  assert.equal(store.getSnapshot().targetDeviceId, 'dev-ghost');
  mock.emit({
    serverDevices: [{ deviceId: 'dev-local-1', isCurrent: true, online: true }],
  });
  await store.refreshDetails();
  assert.equal(store.getSnapshot().executionTarget, 'local');
  assert.equal(store.getSnapshot().targetDeviceId, '');

  boot.dispose();
  store.dispose();
});

test('multiplexer-boot honors per-call local workspace override and inferred local backend without mutating global executionTarget', async () => {
  const calls = [];
  const state = {
    signedIn: true,
    serverMode: 'official',
    serverOrigin: 'https://wisle.test',
    user: { id: 'u-boot' },
    activeSpaceId: 'sp-alpha',
    spaces: [{ spaceId: 'sp-alpha', name: 'Alpha' }],
    deviceState: { state: 'active', canConnect: true, deviceId: 'dev-local', reason: null },
    serverDevices: [{ deviceId: 'dev-local', isCurrent: true }, { deviceId: 'dev-remote', isCurrent: false, online: true }],
    proxyBaseUrl: 'http://127.0.0.1:43120/cloud-proxy',
  };
  const mock = createMockCloudApi(state);
  const store = createCloudStore({ cloudApi: mock.api });
  await store.start();
  const fakeWin = { __DSH_TRANSPORT__: { loadBundle: () => {}, rpc: { call: async () => ({ ok: true }), open: () => (async function* () {})() } } };
  const boot = bootstrapCloudMultiplexer({
    cloudApi: mock.api,
    cloudStore: store,
    windowObj: fakeWin,
    createLocalBackend: () => createFakeStreamBackend(null, (ep) => {
      calls.push(['local', ep]);
      if (ep === 'workspace/create') return { ok: true, value: { workspace: { workspaceId: 'lw-local', path: 'D:\\app' } } };
      return { ok: true, value: { sessionId: 'loc-session' } };
    }),
    createCloudBackend: (spaceId) => createFakeStreamBackend(spaceId, (ep) => {
      calls.push(['cloud', ep]);
      if (ep === 'workspace/create') return { ok: true, value: { workspace: { workspaceId: 'cw-cloud', path: '/app' } } };
      return { ok: true, value: { sessionId: 'cld-session', executionTarget: { kind: 'local-daemon', deviceId: 'dev-remote' }, targetMode: 'local-target' } };
    }),
  });
  await boot.sync();

  store.setExecutionTarget('cloud-sandbox');
  // 1) Explicit scoped override forces workspace/create to local while global executionTarget remains cloud-sandbox.
  const wsRes = await store.runWithCreateTarget(
    { backend: 'local', mode: 'local', endpoint: 'workspace/create', path: 'D:\\app' },
    () => fakeWin.__DSH_TRANSPORT__.rpc.call('/api', 'workspace/create', { args: { request: { path: 'D:\\app' } } }),
  );
  assert.equal(wsRes.ok, true);
  assert.equal(wsRes.value.workspace.workspaceId, 'lw-local');
  assert.equal(store.getSnapshot().executionTarget, 'cloud-sandbox');

  // 2) Creating a session inside a registered local workspace routes locally even while global executionTarget is cloud-sandbox.
  const localSes = await fakeWin.__DSH_TRANSPORT__.rpc.call('/api', 'session/create', { args: { request: { workspaceId: 'lw-local' } } });
  assert.equal(localSes.ok, true);
  assert.equal(localSes.value.sessionId, 'loc-session');

  // 3) Wrapped rpc records targetDeviceId in sessionTargetMeta for cloud-local-target responses.
  store.setExecutionTarget('cloud-local-target', { targetDeviceId: 'dev-remote' });
  const cldSes = await fakeWin.__DSH_TRANSPORT__.rpc.call('/api', 'session/create', { args: { request: {} } });
  assert.equal(cldSes.value.sessionId, 'cloud:sp-alpha:cld-session');
  assert.equal(store.getSnapshot().sessionTargets['cloud:sp-alpha:cld-session'], 'cloud-local-target');
  assert.equal(store.getSnapshot().sessionTargetMeta['cloud:sp-alpha:cld-session']?.deviceId, 'dev-remote');

  boot.dispose();
  store.dispose();
});
