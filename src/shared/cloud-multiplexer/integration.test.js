'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AsyncQueue, createWisleCloudMultiplexer } = require('./index.js');

/**
 * Full dual-backend integration test double supporting RPC, streams, and binary uploads.
 * @param {string} spaceId
 */
function createIntegrationBackend(spaceId) {
  /** @type {Map<string, Array<{ queue: AsyncQueue<unknown>, payload: unknown, signal: AbortSignal }>>} */
  const streams = new Map();
  /** @type {Map<string, (payload: unknown) => unknown>} */
  const handlers = new Map();
  /** @type {Array<{ endpoint: string, payload: unknown }>} */
  const rpcLog = [];
  /** @type {Array<{ input: string | URL, init?: RequestInit }>} */
  const uploadLog = [];
  let available = true;

  return {
    spaceId,
    streams,
    rpcLog,
    uploadLog,
    setAvailable(/** @type {boolean} */ next) { available = next; },
    isAvailable: () => available,
    onCall(/** @type {string} */ endpoint, /** @type {(payload: unknown) => unknown} */ fn) {
      handlers.set(endpoint, fn);
    },
    fetch: async (/** @type {string | URL} */ input, /** @type {RequestInit | undefined} */ init) => {
      uploadLog.push({ input, init });
      return new Response(JSON.stringify({ ok: true, value: { receiptId: `rcpt-${spaceId}`, file: { attachmentId: 'att-1', name: 'f.bin', bytes: 4 } } }), { status: 200 });
    },
    rpc: {
      async call(_channel, endpoint, payload) {
        rpcLog.push({ endpoint, payload });
        const fn = handlers.get(endpoint);
        if (fn) return /** @type {import('./stream-utils.js').RpcResult} */ (await fn(payload));
        return { ok: true, value: { okFrom: spaceId, endpoint, payload } };
      },
      open(_channel, endpoint, payload, signal) {
        const queue = new AsyncQueue();
        const list = streams.get(endpoint) || [];
        list.push({ queue, payload, signal });
        streams.set(endpoint, list);
        return queue.iterate(signal);
      },
    },
  };
}

function tick(ms = 12) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

test('E2E: mixed sidebar, identical UUID anti-collision, cloud disconnect isolation, reconnect incremental replay, and dual upload dispatch', async () => {
  const sharedUuid = '00000000-0000-4000-8000-000000000001';
  const local = createIntegrationBackend('local');
  const cloudA = createIntegrationBackend('space-a');
  const cloudB = createIntegrationBackend('space-b');

  let cloudACallCount = 0;
  local.onCall('session/list', () => ({
    ok: true,
    value: { items: [{ sessionId: sharedUuid, updatedAt: 100, running: false, blank: false }] },
  }));
  cloudA.onCall('session/list', () => {
    cloudACallCount += 1;
    if (cloudACallCount === 1) {
      return {
        ok: true,
        value: {
          items: [
            { sessionId: sharedUuid, updatedAt: 200, running: true, blank: false },
            { sessionId: 'ephemeral-a', updatedAt: 150, running: false, blank: false },
          ],
        },
      };
    }
    // After reconnect, 'ephemeral-a' was deleted and 'new-after-reconnect' appeared!
    return {
      ok: true,
      value: {
        items: [
          { sessionId: sharedUuid, updatedAt: 250, running: false, blank: false },
          { sessionId: 'new-after-reconnect', updatedAt: 300, running: true, blank: false },
        ],
      },
    };
  });
  cloudB.onCall('session/list', () => ({
    ok: true,
    value: { items: [{ sessionId: sharedUuid, updatedAt: 180, running: false, blank: false }] },
  }));

  const recoveredEvents = [];
  const mux = createWisleCloudMultiplexer({
    local,
    clouds: [cloudA, cloudB],
    backoffBaseMs: 8,
    backoffFactor: 2,
    backoffMaxMs: 32,
    jitter: false,
    onCloudRecovered: (info) => recoveredEvents.push(info),
  });

  // 1) Initial session/list mixes local + cloudA + cloudB with identical raw UUIDs cleanly separated
  const initialList = await mux.transport.rpc.call('/api', 'session/list', { args: {} });
  assert.equal(initialList.ok, true);
  assert.deepEqual(
    initialList.value.items.map((i) => i.sessionId),
    [`cloud:space-a:${sharedUuid}`, `cloud:space-b:${sharedUuid}`, 'cloud:space-a:ephemeral-a', sharedUuid],
  );

  // 2) Upload dispatch for colliding raw UUID routes accurately to local vs space-a vs space-b
  await mux.fileUpload.fetch(`api/session/uploadFileBinary?sessionId=${encodeURIComponent(sharedUuid)}`);
  await mux.fileUpload.fetch(`api/session/uploadFileBinary?sessionId=${encodeURIComponent(`cloud:space-a:${sharedUuid}`)}`);
  await mux.fileUpload.fetch(`api/session/uploadFileBinary?sessionId=${encodeURIComponent(`cloud:space-b:${sharedUuid}`)}`);
  assert.equal(local.uploadLog.length, 1);
  assert.equal(cloudA.uploadLog.length, 1);
  assert.equal(cloudB.uploadLog.length, 1);
  assert.equal(cloudA.uploadLog[0].input, `api/session/uploadFileBinary?sessionId=${sharedUuid}`);
  assert.equal(cloudB.uploadLog[0].input, `api/session/uploadFileBinary?sessionId=${sharedUuid}`);

  // Uint8Array upload path via fileUploads/upload RPC also routes and strips correctly
  await mux.transport.rpc.call('/api', 'fileUploads/upload', {
    args: { agentId: `cloud:space-b:${sharedUuid}`, request: { data: 'AQID', name: 'u.bin' } },
  });
  const bUploadRpc = cloudB.rpcLog.find((c) => c.endpoint === 'fileUploads/upload');
  assert.equal(bUploadRpc.payload.args.agentId, sharedUuid);

  // 3) Open virtual $events stream, handle bidirectional approvals + cloudA crash/reconnect + incremental catch-up
  const ac = new AbortController();
  const eventsIter = mux.transport.rpc.open('/api', '$events', { args: {} }, ac.signal)[Symbol.asyncIterator]();
  try {
    await tick();
    const localEv = local.streams.get('$events')[0].queue;
    const cloudAEv1 = cloudA.streams.get('$events')[0].queue;
    const cloudBEv1 = cloudB.streams.get('$events')[0].queue;

    localEv.push({ type: 'ready', clientId: 'loc-gen-1', host: { home: 'C:\\Users\\dev' } });
    cloudAEv1.push({ type: 'ready', clientId: 'cldA-gen-1', host: { home: '/a' } });
    cloudBEv1.push({ type: 'ready', clientId: 'cldB-gen-1', host: { home: '/b' } });

    const readyFrame = (await eventsIter.next()).value;
    assert.deepEqual(readyFrame, { type: 'ready', clientId: 'loc-gen-1', host: { home: 'C:\\Users\\dev' } });

    // Local & CloudA send concurrent approval waterfalls; CloudB stays quiet
    cloudAEv1.push({ type: 'waterfall', event: 'approval/request', eventId: 'a-ev-1', agentId: sharedUuid, request: { toolName: 'Bash' } });
    localEv.push({ type: 'waterfall', event: 'approval/request', eventId: 'l-ev-1', agentId: sharedUuid, request: { toolName: 'Edit' } });

    const f1 = (await eventsIter.next()).value;
    const f2 = (await eventsIter.next()).value;
    const seenIds = [f1.eventId, f2.eventId].sort();
    assert.deepEqual(seenIds, ['cloud::space-a::a-ev-1', 'l-ev-1']);

    // CloudA crashes before user responds to a-ev-1; local approval MUST still succeed with zero jitter!
    cloudAEv1.fail(new Error('cloud-a network drop'));
    const cancelOrphan = (await eventsIter.next()).value;
    assert.deepEqual(cancelOrphan, { type: 'cancel', eventId: 'cloud::space-a::a-ev-1' });

    const localApprovalResult = await mux.transport.rpc.call('/api', '$events/result', {
      args: { clientId: 'loc-gen-1', eventId: 'l-ev-1', outcome: { kind: 'result', value: { approved: true } } },
    });
    assert.equal(localApprovalResult.ok, true);
    assert.equal(local.rpcLog.find((r) => r.endpoint === '$events/result').payload.args.clientId, 'loc-gen-1');

    // Wait for CloudA backoff reconnect and emit new ready frame
    await tick(30);
    const cloudAStreams = cloudA.streams.get('$events');
    assert.ok(cloudAStreams.length >= 2);
    const cloudAEv2 = cloudAStreams[cloudAStreams.length - 1].queue;
    cloudAEv2.push({ type: 'ready', clientId: 'cldA-gen-2', host: { home: '/a' } });

    // Reconnect triggers incremental session/list diff replay via synthetic api-session/added + api-session/removed frames!
    const catchupFrames = [];
    for (let i = 0; i < 3; i += 1) {
      catchupFrames.push((await eventsIter.next()).value);
    }
    const addedIds = catchupFrames
      .filter((f) => f.event === 'api-session/added')
      .map((f) => f.args[0].sessionId)
      .sort();
    const removedIds = catchupFrames
      .filter((f) => f.event === 'api-session/removed')
      .map((f) => f.args[0]);
    assert.deepEqual(addedIds, [`cloud:space-a:${sharedUuid}`, 'cloud:space-a:new-after-reconnect']);
    assert.deepEqual(removedIds, ['cloud:space-a:ephemeral-a']);

    // New approval on reconnected CloudA uses cldA-gen-2
    cloudAEv2.push({ type: 'waterfall', event: 'approval/request', eventId: 'a-ev-2', agentId: 'new-after-reconnect', request: {} });
    const fNew = (await eventsIter.next()).value;
    assert.equal(fNew.eventId, 'cloud::space-a::a-ev-2');
    assert.equal(fNew.agentId, 'cloud:space-a:new-after-reconnect');

    await mux.transport.rpc.call('/api', 'api/$events/result', {
      args: { clientId: 'loc-gen-1', eventId: 'cloud::space-a::a-ev-2', outcome: { kind: 'result', value: { approved: true } } },
    });
    const cldAResultCall = cloudA.rpcLog.find((r) => r.endpoint === '$events/result');
    assert.equal(cldAResultCall.payload.args.clientId, 'cldA-gen-2');
    assert.equal(cldAResultCall.payload.args.eventId, 'a-ev-2');

    // Verify recovery callback fired for initial + reconnect without any local reset
    assert.ok(recoveredEvents.some((r) => r.spaceId === 'space-a' && r.isReconnect === true));
  } finally {
    ac.abort();
    await eventsIter.return?.();
    mux.dispose();
  }
});
