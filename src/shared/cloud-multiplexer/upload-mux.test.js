'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDualFileUpload, createIdRouter } = require('./index.js');

test('upload-mux routes local session uploads untouched and strips cloud prefix for cloud uploads', async () => {
  const router = createIdRouter();
  router.registerLocal('session', 'local-s1');
  const cloudSessionId = router.registerCloud('session', 'space-9', 'raw-cloud-s1').virtualId;

  /** @type {Array<{ input: string | URL, init: unknown }>} */
  const localCalls = [];
  /** @type {Array<{ input: string | URL, init: unknown }>} */
  const cloudCalls = [];

  const uploader = createDualFileUpload({
    router,
    local: {
      async fetch(input, init) {
        localCalls.push({ input, init });
        return new Response(JSON.stringify({ ok: true, value: { receiptId: 'r-loc' } }), { status: 200 });
      },
    },
    cloud: {
      spaceId: 'space-9',
      async fetch(input, init) {
        cloudCalls.push({ input, init });
        return new Response(JSON.stringify({ ok: true, value: { receiptId: 'r-cld' } }), { status: 200 });
      },
    },
  });

  const localRes = await uploader.fetch('api/session/uploadFileBinary?sessionId=local-s1&name=a.txt', {
    method: 'POST',
    body: new Uint8Array([1, 2, 3]),
  });
  assert.equal(localRes.status, 200);
  assert.equal(localCalls.length, 1);
  assert.equal(localCalls[0].input, 'api/session/uploadFileBinary?sessionId=local-s1&name=a.txt');

  const cloudPath = `api/session/uploadFileBinary?sessionId=${encodeURIComponent(cloudSessionId)}&mediaType=image%2Fpng`;
  const cloudRes = await uploader.fetch(cloudPath, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
  });
  assert.equal(cloudRes.status, 200);
  assert.equal(cloudCalls.length, 1);
  assert.equal(cloudCalls[0].input, 'api/session/uploadFileBinary?sessionId=raw-cloud-s1&mediaType=image%2Fpng');

  // Also preserves leading slash and URL instances.
  const absUrl = new URL(`https://desktop.local/api/session/uploadFileBinary?sessionId=${encodeURIComponent(cloudSessionId)}`);
  await uploader.fetch(absUrl, { method: 'POST' });
  assert.equal(cloudCalls[1].input instanceof URL, true);
  assert.equal(/** @type {URL} */ (cloudCalls[1].input).searchParams.get('sessionId'), 'raw-cloud-s1');
});

test('upload-mux rejects missing sessionId and unavailable cloud space without falling back to local', async () => {
  let localCalled = false;
  const uploader = createDualFileUpload({
    local: {
      async fetch() {
        localCalled = true;
        return new Response('{}', { status: 200 });
      },
    },
    cloud: {
      spaceId: 'sp-offline',
      connected: false,
      async fetch() {
        return new Response('{}', { status: 200 });
      },
    },
  });

  await assert.rejects(() => uploader.fetch('api/session/uploadFileBinary?name=no-session.txt'), /missing sessionId/);
  await assert.rejects(
    () => uploader.fetch('api/session/uploadFileBinary?sessionId=cloud%3Asp-offline%3As1'),
    /unavailable/,
  );
  await assert.rejects(
    () => uploader.fetch('api/session/uploadFileBinary?sessionId=cloud%3Aunknown-space%3As1'),
    /unavailable/,
  );
  assert.equal(localCalled, false);
});
