'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { readBodyLimited } = require('../../shared/secret');
const { createCloudProxyServer } = require('./cloud-proxy');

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
    await new Promise((resolve) => upstream.close(resolve));
  }
});
