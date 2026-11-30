'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  botsRpc,
  ensureSmokeBotSession,
  isNonFlatImage,
  waitForPaintSurface,
} = require('./macos-chrome');

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return JSON.stringify(payload);
    },
  };
}

test('botsRpc posts method/params with cookie header and unwraps ok envelope', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    return jsonResponse({ ok: true, result: { bots: [] } });
  };
  const result = await botsRpc('http://127.0.0.1:49928/', 'bots.list', { includePaused: false }, fetchImpl, {
    cookie: 'dsh_session=abc',
  });
  assert.deepEqual(result, { bots: [] });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'http://127.0.0.1:49928/dsh-bots/rpc');
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(seen[0].init.headers.Cookie, 'dsh_session=abc');
  assert.deepEqual(JSON.parse(seen[0].init.body), {
    method: 'bots.list',
    params: { includePaused: false },
  });
});

test('botsRpc surfaces server error messages when ok is false', async () => {
  const fetchImpl = async () => jsonResponse({ ok: false, error: { code: 'bots_disabled', message: 'Bots are disabled' } });
  await assert.rejects(
    botsRpc('http://127.0.0.1:49928/', 'bots.list', {}, fetchImpl),
    /bots RPC bots\.list failed: Bots are disabled/,
  );
});

test('ensureSmokeBotSession seeds a silent bot on an empty throwaway profile before calling __dshWhaleOpen', async () => {
  const rpcCalls = [];
  const evalCalls = [];
  let cardHydrated = false;
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    rpcCalls.push(body);
    if (body.method === 'bots.list') {
      return jsonResponse({ ok: true, result: { bots: [] } });
    }
    if (body.method === 'bots.create') {
      cardHydrated = true;
      return jsonResponse({ ok: true, result: { bot: { id: 'bot-1' }, sessionId: 'bot-home-1' } });
    }
    throw new Error(`unexpected method ${body.method}`);
  };
  const wc = {
    async executeJavaScript(code) {
      evalCalls.push(code);
      if (code.includes('.dsh-bots-section')) return true;
      if (code.includes('.dsh-bots-card')) return cardHydrated;
      if (code === 'window.__dshWhaleOpen()') return 'bot-home-1';
      throw new Error(`unexpected eval ${code}`);
    },
  };
  const waitForImpl = async (probe, label) => {
    assert.equal(await probe(), true, `probe failed for ${label}`);
  };

  const opened = await ensureSmokeBotSession(wc, 'http://127.0.0.1:49928', { cookie: 'dsh_session=xyz' }, {
    fetchImpl,
    waitForImpl,
  });

  assert.deepEqual(opened, { sessionId: 'bot-home-1', seededBot: true });
  assert.deepEqual(rpcCalls, [
    { method: 'bots.list', params: {} },
    { method: 'bots.create', params: { name: 'mac-caption-qa', skipKickoff: true } },
  ]);
  assert.equal(evalCalls.at(-1), 'window.__dshWhaleOpen()');
});

test('ensureSmokeBotSession reuses an existing bot without calling bots.create', async () => {
  const rpcCalls = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    rpcCalls.push(body);
    return jsonResponse({ ok: true, result: { bots: [{ id: 'existing-bot' }] } });
  };
  const wc = {
    async executeJavaScript(code) {
      if (code.includes('.dsh-bots-section') || code.includes('.dsh-bots-card')) return true;
      if (code === 'window.__dshWhaleOpen()') return 'existing-session';
      throw new Error(`unexpected eval ${code}`);
    },
  };
  const waitForImpl = async (probe) => {
    assert.equal(await probe(), true);
  };

  const opened = await ensureSmokeBotSession(wc, 'http://127.0.0.1:49928', {}, { fetchImpl, waitForImpl });
  assert.deepEqual(opened, { sessionId: 'existing-session', seededBot: false });
  assert.deepEqual(rpcCalls, [{ method: 'bots.list', params: {} }]);
});

test('ensureSmokeBotSession fails loudly if __dshWhaleOpen returns null', async () => {
  const fetchImpl = async () => jsonResponse({ ok: true, result: { bots: [{ id: 'bot-1' }] } });
  const wc = {
    async executeJavaScript(code) {
      if (code.includes('.dsh-bots-section') || code.includes('.dsh-bots-card')) return true;
      if (code === 'window.__dshWhaleOpen()') return null;
      throw new Error(`unexpected eval ${code}`);
    },
  };
  const waitForImpl = async (probe) => {
    assert.equal(await probe(), true);
  };

  await assert.rejects(
    ensureSmokeBotSession(wc, 'http://127.0.0.1:49928', {}, { fetchImpl, waitForImpl }),
    /the product entry must open a real Session/,
  );
});

function makeBitmapImage({ width = 400, height = 300, fill, gradient = false, empty = false }) {
  const buf = Buffer.alloc(64 * 40);
  if (gradient) {
    for (let i = 0; i < 40; i += 1) {
      const offset = i * 64;
      buf[offset] = 30 + i * 4;
      buf[offset + 1] = 80 + i * 3;
      buf[offset + 2] = 120 + i * 2;
      buf[offset + 3] = 255;
    }
  } else if (fill) {
    for (let offset = 0; offset + 3 < buf.length; offset += 4) {
      buf[offset] = fill[0];
      buf[offset + 1] = fill[1];
      buf[offset + 2] = fill[2];
      buf[offset + 3] = 255;
    }
  }
  return {
    isEmpty: () => empty,
    getSize: () => ({ width, height }),
    toBitmap: () => buf,
  };
}

test('isNonFlatImage rejects empty, tiny, black, and flat white captures and accepts gradients', () => {
  assert.equal(isNonFlatImage(makeBitmapImage({ empty: true, gradient: true })), false);
  assert.equal(isNonFlatImage(makeBitmapImage({ width: 100, height: 300, gradient: true })), false);
  assert.equal(isNonFlatImage(makeBitmapImage({ fill: [0, 0, 0] })), false);
  assert.equal(isNonFlatImage(makeBitmapImage({ fill: [255, 255, 255] })), false);
  assert.equal(isNonFlatImage(makeBitmapImage({ gradient: true })), true);
});

test('waitForPaintSurface invalidates flat frames and resolves once Chromium commits a non-flat frame', async () => {
  const flatWhite = makeBitmapImage({ fill: [255, 255, 255] });
  const painted = makeBitmapImage({ gradient: true });
  const frames = [flatWhite, flatWhite, painted];
  let invalidated = 0;
  let rafWaited = 0;
  const targetWc = {
    async executeJavaScript(code) {
      assert.match(code, /requestAnimationFrame/);
      rafWaited += 1;
    },
    async capturePage() {
      return frames.shift() || painted;
    },
    invalidate() {
      invalidated += 1;
    },
  };
  const waitForImpl = async (probe, label) => {
    for (let i = 0; i < 5; i += 1) {
      if (await probe()) return;
    }
    throw new Error(`${label} did not settle`);
  };

  const result = await waitForPaintSurface(targetWc, 'boot paint surface', Date.now() + 5000, { waitForImpl });
  assert.equal(result, painted);
  assert.equal(rafWaited, 1);
  assert.equal(invalidated, 2);
});

