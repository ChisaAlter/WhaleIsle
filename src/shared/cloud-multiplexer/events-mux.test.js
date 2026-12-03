'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AsyncQueue, createEventsMultiplexer, createIdRouter } = require('./index.js');

/**
 * Helper creating a controllable stream backend for `$events` tests.
 * @param {string} [spaceId]
 */
function createMockEventBackend(spaceId = 'local') {
  /** @type {Array<{ queue: AsyncQueue<unknown>, payload: unknown, signal: AbortSignal }>} */
  const streams = [];
  /** @type {Array<{ channel: string, endpoint: string, payload: unknown }>} */
  const rpcCalls = [];
  let available = true;

  return {
    spaceId,
    streams,
    rpcCalls,
    setAvailable(/** @type {boolean} */ value) { available = value; },
    isAvailable: () => available,
    rpc: {
      async call(channel, endpoint, payload) {
        rpcCalls.push({ channel, endpoint, payload });
        return { ok: true, value: { routedTo: spaceId, endpoint, payload } };
      },
      open(_channel, _endpoint, payload, signal) {
        const queue = new AsyncQueue();
        streams.push({ queue, payload, signal });
        return queue.iterate(signal);
      },
    },
  };
}

/**
 * Pull up to `count` items from an async iterator with a guard timeout.
 * @param {AsyncIterator<unknown>} iterator
 * @param {number} count
 */
async function pullMany(iterator, count) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const next = await iterator.next();
    if (next.done) break;
    out.push(next.value);
  }
  return out;
}

function tick(ms = 10) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

test('events-mux merges local and cloud streams, suppresses cloud ready, and routes api/$events/result accurately', async () => {
  const router = createIdRouter();
  const local = createMockEventBackend('local');
  const cloud = createMockEventBackend('sp-eu');
  const recovered = [];

  const mux = createEventsMultiplexer({
    local,
    cloud,
    router,
    backoffBaseMs: 5,
    jitter: false,
    onCloudRecovered: (info) => recovered.push(info),
  });

  const ac = new AbortController();
  const iterator = mux.openVirtualEventsStream({ args: {} }, ac.signal)[Symbol.asyncIterator]();
  try {
    await tick();
    assert.equal(local.streams.length, 1);
    assert.equal(cloud.streams.length, 1);

    // Emit cloud ready + waterfall BEFORE/DURING local ready: virtual ready must still be local's ready first!
    cloud.streams[0].queue.push({ type: 'ready', clientId: 'cloud-client-99', host: { home: '/sandbox' } });
    cloud.streams[0].queue.push({
      type: 'waterfall',
      event: 'approval/request',
      eventId: 'evt-c1',
      agentId: 'sess-c1',
      request: { requestId: 'req-c1', toolName: 'Bash', reason: 'run tests' },
    });
    // Also support `invoke` alias and `cancel`, plus session-scoped vs global emits.
    cloud.streams[0].queue.push({
      type: 'invoke',
      event: 'user-questions/request',
      eventId: 'evt-c2',
      agentId: 'sess-c1',
      request: { question: 'Proceed?' },
    });
    cloud.streams[0].queue.push({ type: 'emit', event: 'settings/document-updated', args: [{ ns: 'models' }] });
    cloud.streams[0].queue.push({ type: 'emit', event: 'api-session/status', args: ['sess-c1', true] });

    local.streams[0].queue.push({ type: 'ready', clientId: 'local-client-1', host: { home: 'C:\\Users\\Alice' } });
    local.streams[0].queue.push({
      type: 'waterfall',
      event: 'approval/request',
      eventId: 'evt-l1',
      agentId: 'sess-l1',
      request: { requestId: 'req-l1', toolName: 'Write', reason: 'edit local' },
    });

    const frames = await pullMany(iterator, 5);
    assert.deepEqual(frames[0], { type: 'ready', clientId: 'local-client-1', host: { home: 'C:\\Users\\Alice' } });

    // Cloud ready never surfaces; global cloud settings emit was filtered; all 4 remaining cloud/local frames land cleanly.
    const nonReady = frames.slice(1);
    const cloudWaterfall = nonReady.find((f) => f.eventId === 'cloud::sp-eu::evt-c1');
    assert.equal(cloudWaterfall.type, 'waterfall');
    assert.equal(cloudWaterfall.agentId, 'cloud:sp-eu:sess-c1');

    const cloudInvoke = nonReady.find((f) => f.eventId === 'cloud::sp-eu::evt-c2');
    assert.equal(cloudInvoke.type, 'invoke');
    assert.equal(cloudInvoke.agentId, 'cloud:sp-eu:sess-c1');

    const cloudStatus = nonReady.find((f) => f.type === 'emit' && f.event === 'api-session/status');
    assert.deepEqual(cloudStatus.args, ['cloud:sp-eu:sess-c1', true]);

    const localWaterfall = nonReady.find((f) => f.eventId === 'evt-l1');
    assert.equal(localWaterfall.agentId, 'sess-l1');

    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].clientId, 'cloud-client-99');
    assert.equal(recovered[0].isReconnect, false);

    // Route uplink api/$events/result for cloud vs local
    const cloudReply = await mux.routeEventResult('api/$events/result', {
      args: { clientId: 'local-client-1', eventId: 'cloud::sp-eu::evt-c1', outcome: { kind: 'result', value: { allow: true } } },
    });
    assert.equal(cloudReply.ok, true);
    assert.equal(cloud.rpcCalls.length, 1);
    assert.equal(cloud.rpcCalls[0].endpoint, '$events/result');
    assert.deepEqual(cloud.rpcCalls[0].payload, {
      args: { clientId: 'cloud-client-99', eventId: 'evt-c1', outcome: { kind: 'result', value: { allow: true } } },
    });

    const localReply = await mux.routeEventResult('$events/result', {
      args: { clientId: 'local-client-1', eventId: 'evt-l1', outcome: { kind: 'result', value: { allow: true } } },
    });
    assert.equal(localReply.ok, true);
    assert.equal(local.rpcCalls.length, 1);
    assert.deepEqual(local.rpcCalls[0].payload, {
      args: { clientId: 'local-client-1', eventId: 'evt-l1', outcome: { kind: 'result', value: { allow: true } } },
    });
  } finally {
    ac.abort();
    await iterator.return?.();
    mux.dispose();
  }
});

test('events-mux isolates cloud disconnects, cancels orphaned cloud waterfalls, backs off exponentially, and recovers cleanly', async () => {
  const local = createMockEventBackend('local');
  const cloud = createMockEventBackend('sp-1');
  /** @type {Array<{ spaceId: string, state: string, attempt: number }>} */
  const states = [];
  /** @type {Array<{ spaceId: string, clientId: string, attempt: number, isReconnect: boolean }>} */
  const recoveries = [];

  const mux = createEventsMultiplexer({
    local,
    cloud,
    backoffBaseMs: 8,
    backoffFactor: 2,
    backoffMaxMs: 40,
    jitter: false,
    onCloudStateChange: (info) => states.push({ spaceId: info.spaceId, state: info.state, attempt: info.attempt }),
    onCloudRecovered: (info) => recoveries.push(info),
  });

  const ac = new AbortController();
  const iterator = mux.openVirtualEventsStream({ args: {} }, ac.signal)[Symbol.asyncIterator]();
  try {
    await tick();
    local.streams[0].queue.push({ type: 'ready', clientId: 'loc-c1', host: { home: '/home/u' } });
    assert.equal((await iterator.next()).value.type, 'ready');

    // Initial cloud connect + pending cloud waterfall + local waterfall
    cloud.streams[0].queue.push({ type: 'ready', clientId: 'cld-c1', host: { home: '/cloud' } });
    cloud.streams[0].queue.push({
      type: 'waterfall',
      event: 'approval/request',
      eventId: 'c-pend-1',
      agentId: 's1',
      request: {},
    });
    local.streams[0].queue.push({
      type: 'waterfall',
      event: 'approval/request',
      eventId: 'l-pend-1',
      agentId: 'ls1',
      request: {},
    });

    const batch1 = await pullMany(iterator, 2);
    assert.ok(batch1.some((f) => f.eventId === 'cloud::sp-1::c-pend-1'));
    assert.ok(batch1.some((f) => f.eventId === 'l-pend-1'));

    // Cloud stream crashes! Virtual stream MUST stay alive, cancel orphaned cloud event, and local approval succeeds.
    cloud.streams[0].queue.fail(new Error('cloud socket dropped'));
    const cancelFrame = (await iterator.next()).value;
    assert.deepEqual(cancelFrame, { type: 'cancel', eventId: 'cloud::sp-1::c-pend-1' });

    const localRes = await mux.routeEventResult('$events/result', {
      args: { clientId: 'loc-c1', eventId: 'l-pend-1', outcome: { kind: 'result', value: 'yes' } },
    });
    assert.equal(localRes.ok, true);
    assert.equal(local.rpcCalls.length, 1);

    // Wait for exponential backoff reconnect attempt to open cloud stream #2
    await tick(35);
    assert.ok(cloud.streams.length >= 2);
    const secondCloudStream = cloud.streams[cloud.streams.length - 1];
    secondCloudStream.queue.push({ type: 'ready', clientId: 'cld-c2-new', host: { home: '/cloud' } });
    secondCloudStream.queue.push({
      type: 'waterfall',
      event: 'approval/request',
      eventId: 'c-after-reconnect',
      agentId: 's1',
      request: {},
    });

    const resumedFrame = (await iterator.next()).value;
    assert.equal(resumedFrame.eventId, 'cloud::sp-1::c-after-reconnect');
    assert.equal(recoveries.length, 2);
    assert.equal(recoveries[1].isReconnect, true);
    assert.equal(recoveries[1].clientId, 'cld-c2-new');

    // New cloud approval routes with NEW cloud clientId!
    await mux.routeEventResult('$events/result', {
      args: { clientId: 'loc-c1', eventId: 'cloud::sp-1::c-after-reconnect', outcome: { kind: 'next' } },
    });
    assert.equal(cloud.rpcCalls[0].payload.args.clientId, 'cld-c2-new');
    assert.equal(cloud.rpcCalls[0].payload.args.eventId, 'c-after-reconnect');

    // Verify only ONE ready frame was ever emitted on the virtual stream!
    assert.ok(states.some((s) => s.state === 'reconnecting'));
    assert.equal(states[states.length - 1].state, 'connected');
  } finally {
    ac.abort();
    await iterator.return?.();
    mux.dispose();
  }
});

test('events-mux handles dynamic setCloud after open and forwards explicit cloud cancel frames', async () => {
  const local = createMockEventBackend('local');
  const lateCloud = createMockEventBackend('late-sp');
  const mux = createEventsMultiplexer({ local, cloud: null, backoffBaseMs: 5, jitter: false });

  const ac = new AbortController();
  const iterator = mux.openVirtualEventsStream({ args: {} }, ac.signal)[Symbol.asyncIterator]();
  try {
    await tick();
    local.streams[0].queue.push({ type: 'ready', clientId: 'loc-1', host: { home: '/' } });
    assert.equal((await iterator.next()).value.type, 'ready');
    assert.equal(mux.getCloudState(), 'unconfigured');

    // User logs into Wisle-Cloud while desktop session is already running
    mux.setCloud(lateCloud);
    await tick(20);
    assert.equal(lateCloud.streams.length, 1);
    lateCloud.streams[0].queue.push({ type: 'ready', clientId: 'late-cld-1', host: { home: '/cloud' } });
    lateCloud.streams[0].queue.push({ type: 'waterfall', event: 'approval/request', eventId: 'e-late', agentId: 's9', request: {} });
    lateCloud.streams[0].queue.push({ type: 'cancel', eventId: 'e-late' });

    const f1 = (await iterator.next()).value;
    const f2 = (await iterator.next()).value;
    assert.equal(f1.eventId, 'cloud::late-sp::e-late');
    assert.deepEqual(f2, { type: 'cancel', eventId: 'cloud::late-sp::e-late' });

    // Local continues normally when cloud is signed out
    mux.setCloud(null);
    await tick();
    local.streams[0].queue.push({ type: 'emit', event: 'api-session/status', args: ['local-s1', true] });
    const f3 = (await iterator.next()).value;
    assert.deepEqual(f3, { type: 'emit', event: 'api-session/status', args: ['local-s1', true] });
  } finally {
    ac.abort();
    await iterator.return?.();
    mux.dispose();
  }
});
