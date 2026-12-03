'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const zlib = require('node:zlib');
const { readBodyLimited } = require('../../shared/secret');
const { createCloudProxyServer } = require('./cloud-proxy');

/**
 * Send a raw HTTP/1.1 WebSocket Upgrade probe via `node:http` to inspect exact status & headers.
 * @param {{ port: number, path: string, headers?: Record<string, string> }} opts
 * @returns {Promise<{ statusCode: number, headers: http.IncomingHttpHeaders }>}
 */
function probeUpgrade(opts) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: opts.port,
      path: opts.path,
      method: 'GET',
      agent: false,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
        ...(opts.headers || {}),
      },
    });
    req.once('upgrade', (res, socket) => {
      socket.destroy();
      resolve({ statusCode: 101, headers: res.headers });
    });
    req.once('response', (res) => {
      res.resume();
      resolve({ statusCode: res.statusCode || 0, headers: res.headers });
    });
    req.once('error', reject);
    req.end();
  });
}

test('cloud-proxy injects main-process Bearer JWT, adds CORS for loopback harness, and never leaks tokens back', async () => {
  /** @type {Array<{ method: string, url: string, headers: http.IncomingHttpHeaders, body: string }>} */
  const captured = [];
  const upstream = http.createServer(async (req, res) => {
    const body = req.method === 'POST'
      ? /** @type {string} */ (await readBodyLimited(req, 1024 * 1024, { res }))
      : '';
    captured.push({ method: req.method || 'GET', url: req.url || '/', headers: req.headers, body });
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Set-Cookie': 'upstream_secret=should-not-reach-renderer; HttpOnly',
      Authorization: 'Bearer should-be-stripped',
    });
    res.end(JSON.stringify({ ok: true, data: { proxiedPath: req.url, space: req.headers['x-wisle-space-id'] } }));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upAddr = upstream.address();
  const upstreamOrigin = `http://127.0.0.1:${typeof upAddr === 'object' && upAddr ? upAddr.port : 0}`;

  /** @type {{ serverOrigin: string, accessToken: string } | null} */
  let activeSession = { serverOrigin: upstreamOrigin, accessToken: 'top-secret-user-jwt' };
  const proxy = createCloudProxyServer({
    getSession: () => activeSession,
    getAllowedOrigin: () => 'http://127.0.0.1:4173',
  });

  try {
    const proxyBaseUrl = await proxy.start();
    assert.match(proxyBaseUrl, /^http:\/\/127\.0\.0\.1:\d+\/cloud-proxy$/);

    // Authorized loopback origin gets CORS headers + injected JWT upstream (not in response).
    const postRes = await fetch(`${proxyBaseUrl}/sp_42/api/v1/spaces/sp_42/sessions`, {
      method: 'POST',
      headers: {
        Origin: 'http://127.0.0.1:4173',
        'Content-Type': 'application/json',
        Authorization: 'Bearer renderer-spoof',
        Cookie: 'harness=1',
      },
      body: JSON.stringify({ title: 'hello' }),
    });
    assert.equal(postRes.status, 200);
    assert.equal(postRes.headers.get('access-control-allow-origin'), 'http://127.0.0.1:4173');
    assert.equal(postRes.headers.get('set-cookie'), null);
    assert.equal(postRes.headers.get('authorization'), null);
    const json = await postRes.json();
    assert.equal(json.data.proxiedPath, '/api/v1/spaces/sp_42/sessions');
    assert.equal(json.data.space, 'sp_42');

    assert.equal(captured.length, 1);
    assert.equal(captured[0].headers.authorization, 'Bearer top-secret-user-jwt');
    assert.equal(captured[0].headers['x-wisle-space-id'], 'sp_42');
    assert.equal(captured[0].headers.cookie, undefined);
    assert.equal(captured[0].body, JSON.stringify({ title: 'hello' }));

    // Unauthorized external origin is refused.
    const evilOriginRes = await fetch(`${proxyBaseUrl}/sp_42/api/v1/auth/me`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(evilOriginRes.status, 403);

    // Path traversal blocked even when sent raw over HTTP socket without URL normalization.
    const proxyUrl = new URL(proxyBaseUrl);
    const traversalStatus = await new Promise((resolve, reject) => {
      const req = http.get({
        hostname: proxyUrl.hostname,
        port: Number(proxyUrl.port),
        path: '/cloud-proxy/sp_42/../secret',
      }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.once('error', reject);
    });
    assert.equal(traversalStatus, 404);

    // Also reject normalized missing-subpath URL from fetch.
    const traversalFetchRes = await fetch(`${proxyBaseUrl}/sp_42/%2e%2e/secret`);
    assert.equal(traversalFetchRes.status, 404);

    // Signed-out session returns 401 cleanly.
    activeSession = null;
    const signedOutRes = await fetch(`${proxyBaseUrl}/sp_42/api/v1/auth/me`);
    assert.equal(signedOutRes.status, 401);
  } finally {
    await proxy.stop();
    await new Promise((resolve) => {
      if (typeof upstream.closeAllConnections === 'function') upstream.closeAllConnections();
      upstream.close(resolve);
    });
  }
});

test('cloud-proxy forwards WebSocket upgrades with Bearer JWT, strips sensitive headers, and enforces Origin/traversal/auth', async () => {
  /** @type {Array<{ url: string | undefined, headers: http.IncomingHttpHeaders }>} */
  const upgradeCaptures = [];
  const upstream = http.createServer((_req, res) => {
    res.writeHead(426);
    res.end();
  });
  upstream.on('upgrade', (req, socket) => {
    upgradeCaptures.push({ url: req.url, headers: req.headers });
    const key = String(req.headers['sec-websocket-key'] || '');
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    const rawProto = typeof req.headers['sec-websocket-protocol'] === 'string'
      ? req.headers['sec-websocket-protocol'].split(',')[0].trim()
      : '';
    const extra = rawProto ? `Sec-WebSocket-Protocol: ${rawProto}\r\n` : '';
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n${extra}Set-Cookie: leaked=1\r\nAuthorization: Bearer upstream-leak\r\nWWW-Authenticate: Bearer\r\n\r\n`,
    );
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 2) {
        const opcode = pending[0] & 0x0f;
        const masked = (pending[1] & 0x80) !== 0;
        const len = pending[1] & 0x7f;
        const frameSize = 2 + (masked ? 4 : 0) + len;
        if (len >= 126 || pending.length < frameSize) break;
        const mask = masked ? pending.subarray(2, 6) : null;
        const payload = Buffer.from(pending.subarray(masked ? 6 : 2, frameSize));
        if (mask) {
          for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
        }
        pending = pending.subarray(frameSize);
        if (opcode === 0x08) {
          socket.end(Buffer.from([0x88, 0x00]));
          return;
        }
        if (opcode === 0x01) {
          const reply = Buffer.from(`echo:${payload.toString('utf8')}`, 'utf8');
          socket.write(Buffer.concat([Buffer.from([0x81, reply.length]), reply]));
        }
      }
    });
    socket.once('end', () => {
      if (!socket.destroyed) socket.end();
    });
    socket.once('error', () => {
      if (!socket.destroyed) socket.destroy();
    });
  });

  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upAddr = /** @type {import('node:net').AddressInfo} */ (upstream.address());
  const upstreamOrigin = `http://127.0.0.1:${upAddr.port}`;
  /** @type {{ serverOrigin: string, accessToken: string } | null} */
  let activeSession = { serverOrigin: upstreamOrigin, accessToken: 'top-secret-ws-jwt' };
  const proxy = createCloudProxyServer({
    getSession: () => activeSession,
    getAllowedOrigin: () => 'http://127.0.0.1:4173',
  });

  try {
    const proxyBaseUrl = await proxy.start();
    const proxyPort = Number(new URL(proxyBaseUrl).port);

    // 1. Authorized loopback WebSocket upgrade + header injection/stripping.
    const okProbe = await probeUpgrade({
      port: proxyPort,
      path: '/cloud-proxy/sp_42/api/v1/spaces/sp_42/ws?channel=terminal',
      headers: {
        Origin: 'http://127.0.0.1:4173',
        Cookie: 'session=spoof',
        Authorization: 'Bearer renderer-spoof',
        'Sec-WebSocket-Protocol': 'wisle.v1',
      },
    });
    assert.equal(okProbe.statusCode, 101);
    assert.equal(okProbe.headers['sec-websocket-protocol'], 'wisle.v1');
    assert.equal(okProbe.headers['set-cookie'], undefined);
    assert.equal(okProbe.headers.authorization, undefined);
    assert.equal(okProbe.headers['www-authenticate'], undefined);
    assert.equal(upgradeCaptures.length, 1);
    assert.equal(upgradeCaptures[0].url, '/api/v1/spaces/sp_42/ws?channel=terminal');
    assert.equal(upgradeCaptures[0].headers.authorization, 'Bearer top-secret-ws-jwt');
    assert.equal(upgradeCaptures[0].headers['x-wisle-space-id'], 'sp_42');
    assert.equal(upgradeCaptures[0].headers['sec-websocket-protocol'], 'wisle.v1');
    assert.equal(upgradeCaptures[0].headers.cookie, undefined);
    assert.equal(upgradeCaptures[0].headers.origin, undefined);

    // 2. Full-duplex WebSocket frame exchange via globalThis.WebSocket.
    const wsUrl = proxyBaseUrl.replace(/^http:/, 'ws:') + '/sp_42/api/v1/spaces/sp_42/ws';
    const echoed = await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, 'wisle.v1');
      ws.addEventListener('open', () => ws.send('hello-wisle-ws'));
      ws.addEventListener('message', (evt) => {
        const data = evt.data;
        const proto = ws.protocol;
        ws.close();
        resolve({ data, proto });
      });
      ws.addEventListener('error', (err) => reject(err));
    });
    assert.deepEqual(echoed, { data: 'echo:hello-wisle-ws', proto: 'wisle.v1' });
    assert.equal(upgradeCaptures.length, 2);

    // 3. Reject unauthorized Origin, path traversal, and signed-out upgrade without reaching upstream.
    const evilOriginProbe = await probeUpgrade({
      port: proxyPort,
      path: '/cloud-proxy/sp_42/api/v1/spaces/sp_42/ws',
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(evilOriginProbe.statusCode, 403);

    const traversalRawProbe = await probeUpgrade({
      port: proxyPort,
      path: '/cloud-proxy/sp_42/../secret',
    });
    assert.equal(traversalRawProbe.statusCode, 404);

    const traversalEncodedProbe = await probeUpgrade({
      port: proxyPort,
      path: '/cloud-proxy/sp_42/%2e%2e/secret',
    });
    assert.equal(traversalEncodedProbe.statusCode, 404);

    activeSession = null;
    const signedOutProbe = await probeUpgrade({
      port: proxyPort,
      path: '/cloud-proxy/sp_42/api/v1/spaces/sp_42/ws',
    });
    assert.equal(signedOutProbe.statusCode, 401);
    assert.equal(upgradeCaptures.length, 2);
  } finally {
    await proxy.stop();
    await new Promise((resolve) => {
      if (typeof upstream.closeAllConnections === 'function') upstream.closeAllConnections();
      upstream.close(resolve);
    });
  }
});

test('cloud-proxy strips upstream Content-Encoding and Keep-Alive after fetch decompression', async () => {
  const samplePayload = { ok: true, items: [{ id: 'ses_1', title: 'Gzipped session list' }] };
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(samplePayload), 'utf8'));
  const upstream = http.createServer((_req, res) => {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Encoding': 'gzip',
      'Keep-Alive': 'timeout=99, max=123',
      'Content-Length': String(compressed.byteLength),
    });
    res.end(compressed);
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upAddr = /** @type {import('node:net').AddressInfo} */ (upstream.address());
  const upstreamOrigin = `http://127.0.0.1:${upAddr.port}`;
  const proxy = createCloudProxyServer({
    getSession: () => ({ serverOrigin: upstreamOrigin, accessToken: 'jwt-gzip' }),
  });
  try {
    const proxyBaseUrl = await proxy.start();
    const proxyUrl = new URL(`${proxyBaseUrl}/sp_gzip/spaces/sp_gzip/api/session/list`);
    const rawResp = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: proxyUrl.hostname,
        port: Number(proxyUrl.port),
        path: `${proxyUrl.pathname}${proxyUrl.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Connection: 'close',
        },
      }, (res) => {
        /** @type {Buffer[]} */
        const chunks = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        }));
      });
      req.once('error', reject);
      req.end('{}');
    });
    assert.equal(rawResp.statusCode, 200);
    assert.equal(rawResp.headers['content-encoding'], undefined);
    assert.equal(rawResp.headers['keep-alive'], undefined);
    assert.equal(Number(rawResp.headers['content-length']), rawResp.body.byteLength);
    assert.deepEqual(JSON.parse(rawResp.body.toString('utf8')), samplePayload);
  } finally {
    await proxy.stop();
    await new Promise((resolve) => {
      if (typeof upstream.closeAllConnections === 'function') upstream.closeAllConnections();
      upstream.close(resolve);
    });
  }
});

test('cloud-proxy stop({ drainTimeoutMs }) waits for active WebSocket close before closing server', async () => {
  let upstreamSawCleanClose = false;
  const upstream = http.createServer((_req, res) => {
    res.writeHead(426);
    res.end();
  });
  upstream.on('upgrade', (_req, socket) => {
    const key = String(_req.headers['sec-websocket-key'] || '');
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: wisle.v1\r\n\r\n`,
    );
    socket.on('data', (chunk) => {
      if ((chunk[0] & 0x0f) === 0x08) {
        upstreamSawCleanClose = true;
        socket.end(Buffer.from([0x88, 0x02, 0x03, 0xe8]));
      }
    });
    socket.once('error', () => {
      if (!socket.destroyed) socket.destroy();
    });
  });

  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upAddr = /** @type {import('node:net').AddressInfo} */ (upstream.address());
  const proxy = createCloudProxyServer({
    getSession: () => ({ serverOrigin: `http://127.0.0.1:${upAddr.port}`, accessToken: 'jwt-drain' }),
  });
  try {
    const proxyBaseUrl = await proxy.start();
    const ws = new WebSocket(`${proxyBaseUrl.replace(/^http:/, 'ws:')}/sp_drain/spaces/sp_drain/api/remote.mux`, 'wisle.v1');
    /** @type {unknown[]} */
    const wsErrors = [];
    let closeEvt = null;
    const closed = new Promise((resolve) => {
      ws.addEventListener('error', (err) => wsErrors.push(err));
      ws.addEventListener('close', (evt) => {
        closeEvt = { code: evt.code, wasClean: evt.wasClean };
        resolve(undefined);
      });
    });
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', () => resolve(undefined), { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    const stopPromise = proxy.stop({ drainTimeoutMs: 500 });
    await new Promise((r) => setTimeout(r, 20));
    ws.close(1000, 'client-drain');

    await Promise.all([stopPromise, closed]);
    assert.equal(upstreamSawCleanClose, true);
    assert.equal(wsErrors.length, 0);
    assert.deepEqual(closeEvt, { code: 1000, wasClean: true });
  } finally {
    await proxy.stop();
    await new Promise((resolve) => {
      if (typeof upstream.closeAllConnections === 'function') upstream.closeAllConnections();
      upstream.close(resolve);
    });
  }
});
