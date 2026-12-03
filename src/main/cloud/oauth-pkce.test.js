'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { readBodyLimited } = require('../../shared/secret');
const {
  generatePkcePair,
  buildAuthorizationUrl,
  createOAuthPkceManager,
} = require('./oauth-pkce');

test('generates S256 PKCE verifier/challenge matching RFC 7636 and rejects replayed state', async () => {
  const pair = generatePkcePair();
  assert.ok(pair.codeVerifier.length >= 43 && pair.codeVerifier.length <= 128);
  assert.equal(pair.codeChallengeMethod, 'S256');
  const expectedChallenge = crypto.createHash('sha256').update(pair.codeVerifier, 'utf8').digest('base64url');
  assert.equal(pair.codeChallenge, expectedChallenge);

  const authUrl = buildAuthorizationUrl({
    serverOrigin: 'https://cloud.wisle.example',
    clientId: 'wisle-desktop',
    redirectUri: 'wisle://auth/callback',
    state: 'state-xyz',
    codeChallenge: pair.codeChallenge,
    spaceId: 'sp_1',
  });
  const parsedAuth = new URL(authUrl);
  assert.equal(parsedAuth.pathname, '/auth/authorize');
  assert.equal(parsedAuth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(parsedAuth.searchParams.get('code_challenge'), pair.codeChallenge);
  assert.equal(parsedAuth.searchParams.get('space_id'), 'sp_1');

  const manager = createOAuthPkceManager();
  try {
    const flow = await manager.startFlow({
      serverOrigin: 'https://cloud.wisle.example',
      redirectChannel: 'deep-link',
      enableLoopback: false,
    });
    assert.equal(flow.redirectUri, 'wisle://auth/callback');
    assert.equal(flow.codeChallengeMethod, 'S256');

    assert.throws(
      () => manager.consumeDeepLinkCallback(`wisle://auth/callback?code=c1&state=wrong-state`),
      { code: 'OAUTH_STATE_INVALID' },
    );
    assert.equal(manager.pendingCount(), 1);

    const callbackPromise = flow.waitForCallback();
    const accepted = manager.consumeDeepLinkCallback(
      `wisle://auth/callback?code=auth-code-123&state=${encodeURIComponent(flow.state)}`,
    );
    assert.equal(accepted, true);
    const result = await callbackPromise;
    assert.equal(result.code, 'auth-code-123');
    assert.equal(result.channel, 'deep-link');
    assert.equal(result.codeVerifier, flow.codeVerifier);

    // Single-use state replay must be blocked.
    assert.throws(
      () => manager.consumeDeepLinkCallback(
        `wisle://auth/callback?code=auth-code-123&state=${encodeURIComponent(flow.state)}`,
      ),
      { code: 'OAUTH_STATE_REPLAYED' },
    );
  } finally {
    await manager.dispose();
  }
});

test('completes full loopback HTTP OAuth PKCE flow with a real local server and rejects bad endpoint origins', async () => {
  /** @type {any[]} */
  const tokenRequests = [];
  const tokenServer = http.createServer(async (req, res) => {
    const raw = /** @type {string} */ (await readBodyLimited(req, 1024 * 1024, { res }));
    const body = JSON.parse(raw);
    tokenRequests.push(body);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      data: {
        tokenType: 'Bearer',
        accessToken: 'jwt-access-1',
        refreshToken: 'jwt-refresh-1',
        expiresInSec: 3600,
        user: { id: 'u_1', email: 'alice@example.com' },
      },
    }));
  });

  await new Promise((resolve) => tokenServer.listen(0, '127.0.0.1', resolve));
  const address = tokenServer.address();
  const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  const manager = createOAuthPkceManager({
    openExternal: async (url) => {
      const parsed = new URL(url);
      assert.equal(parsed.origin, origin);
      const redirectUri = parsed.searchParams.get('redirect_uri') || '';
      const state = parsed.searchParams.get('state') || '';
      assert.match(redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
      const callbackUrl = new URL(redirectUri);
      callbackUrl.searchParams.set('code', 'loopback-code-9');
      callbackUrl.searchParams.set('state', state);
      const cbRes = await fetch(callbackUrl.toString());
      assert.equal(cbRes.status, 200);
      assert.match(await cbRes.text(), /Wisle 授权已完成/);
      return true;
    },
  });

  try {
    const { tokens, callback } = await manager.authenticateWithBrowser({
      serverOrigin: origin,
      loopbackPath: '/auth/callback',
    });
    assert.equal(callback.channel, 'loopback');
    assert.equal(tokens.accessToken, 'jwt-access-1');
    assert.equal(tokenRequests.length, 1);
    assert.equal(tokenRequests[0].grantType, 'authorization_code');
    assert.equal(tokenRequests[0].code, 'loopback-code-9');
    assert.equal(tokenRequests[0].codeVerifier, callback.codeVerifier);

    await assert.rejects(
      () => manager.exchangeCodeForTokens({
        serverOrigin: origin,
        tokenEndpoint: 'https://evil.example/steal',
        code: 'c',
        codeVerifier: 'v'.repeat(43),
        redirectUri: 'wisle://auth/callback',
      }),
      /must match configured serverOrigin/,
    );
  } finally {
    await manager.dispose();
    await new Promise((resolve) => tokenServer.close(resolve));
  }
});

test('onFlowReady cancellation aborts authenticateWithBrowser before calling openExternal', async () => {
  let openExternalCount = 0;
  const manager = createOAuthPkceManager({
    openExternal: async () => {
      openExternalCount += 1;
      return true;
    },
  });
  try {
    await assert.rejects(
      () => manager.authenticateWithBrowser({
        serverOrigin: 'https://cloud.wisle.example',
        onFlowReady: (flow) => {
          void flow.cancel('cancelled in onFlowReady');
        },
      }),
      (/** @type {any} */ err) => err?.code === 'OAUTH_CANCELLED',
    );
    assert.equal(openExternalCount, 0);
    assert.equal(manager.pendingCount(), 0);
  } finally {
    await manager.dispose();
  }
});
