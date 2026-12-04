'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { withOwnedTempDir } = require('../../shared/fs-safe');
const { readBodyLimited } = require('../../shared/secret');
const { CloudBackedCredentialProvider } = require('./credential-broker');

test('CloudBackedCredentialProvider caches >5min OAuth tokens, strips refreshToken, and forbids upstream revoke on unsync', async () => {
  let fakeNow = 1_800_000_000_000;
  let mintCount = 0;
  let upstreamRevokeCalls = 0;
  /** @type {Array<{ method: string, url: string, body: any }>} */
  const requests = [];
  /** @type {any[]} */
  const serverCredentials = [
    { id: 'cred_oauth_1', scope: 'personal', spaceId: null, provider: 'anthropic', authKind: 'oauth', label: 'My Claude' },
  ];

  const server = http.createServer(async (req, res) => {
    const rawBody = req.method === 'POST' || req.method === 'PUT'
      ? /** @type {string} */ (await readBodyLimited(req, 1024 * 1024, { res }))
      : '';
    const parsedBody = rawBody ? JSON.parse(rawBody) : null;
    requests.push({ method: req.method || 'GET', url: req.url || '/', body: parsedBody });

    const send = (/** @type {number} */ status, /** @type {any} */ data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: status < 400, data }));
    };

    if (req.method === 'POST' && req.url === '/api/v1/credentials/cred_oauth_1/access-token') {
      mintCount += 1;
      return send(200, {
        credentialId: 'cred_oauth_1',
        provider: 'anthropic',
        accessToken: `short-access-${mintCount}`,
        refreshToken: 'should-be-stripped-if-present',
        tokenType: 'Bearer',
        expiresAtMs: fakeNow + 10 * 60 * 1000,
        expiresInSec: 600,
        refreshed: true,
      });
    }
    if (req.method === 'GET' && req.url?.startsWith('/api/v1/credentials')) {
      return send(200, { items: serverCredentials });
    }
    if (req.method === 'DELETE' && req.url?.startsWith('/api/v1/credentials/cred_oauth_1')) {
      if (req.url.includes('revokeUpstream=true')) {
        upstreamRevokeCalls += 1;
      }
      serverCredentials.length = 0;
      return send(200, { deleted: true, revokedUpstream: false });
    }
    if (req.method === 'POST' && req.url === '/api/v1/model-routes/resolve') {
      return send(200, { tier: 'personal', credentialId: 'cred_oauth_1' });
    }
    send(404, {});
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const origin = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  await withOwnedTempDir('wisle-cred-broker-', async (tmpDir) => {
    const broker = new CloudBackedCredentialProvider({
      userDataDir: tmpDir,
      getSession: () => ({ serverOrigin: origin, accessToken: 'user-jwt-1', activeSpaceId: 'sp_1' }),
      fallbackProvider: { getApiKey: async (p) => `local-key-${p}` },
      now: () => fakeNow,
    });

    // First mint yields short-lived accessToken without refreshToken.
    const first = await broker.resolveForInference({ credentialId: 'cred_oauth_1', provider: 'anthropic' });
    assert.equal(first.accessToken, 'short-access-1');
    assert.equal('refreshToken' in first, false);
    assert.equal(mintCount, 1);

    // 4 minutes later (remaining = 6m > 5m): reuses cache, no second mint.
    fakeNow += 4 * 60 * 1000;
    const cached = await broker.getAccessToken('cred_oauth_1');
    assert.equal(cached.accessToken, 'short-access-1');
    assert.equal(mintCount, 1);

    // 2 minutes later (remaining = 4m <= 5m): proactively re-mints so pi-ai 5-min trigger never fires.
    fakeNow += 2 * 60 * 1000;
    const refreshed = await broker.getAccessToken('cred_oauth_1');
    assert.equal(refreshed.accessToken, 'short-access-2');
    assert.equal(mintCount, 2);

    // Fallback works for non-synced local providers.
    const fallback = await broker.resolveForInference({ provider: 'deepseek' });
    assert.equal(fallback.apiKey, 'local-key-deepseek');

    // Model routing persistence & 3-tier resolution.
    const updatedRouting = broker.setModelRouting({
      spaceId: 'sp_1',
      policy: { tierOrder: ['space', 'personal', 'server_default'], blockServerFallback: true },
    });
    assert.equal(updatedRouting.blockServerFallback, true);
    assert.deepEqual(updatedRouting.tierOrder, ['space', 'personal', 'server_default']);
    assert.ok(fsExists(path.join(tmpDir, 'cloud-model-routing.json')));

    const routeRes = await broker.resolveModelRoute({ spaceId: 'sp_1', provider: 'anthropic', model: 'claude-3' });
    assert.equal(routeRes.policy.blockServerFallback, true);

    // Explicitly refuses revokeUpstream=true on unsync.
    await assert.rejects(
      () => broker.setCredentialSync({
        provider: 'anthropic',
        scope: 'personal',
        enabled: false,
        revokeUpstream: /** @type {any} */ (true),
      }),
      { code: 'FORBIDDEN_UPSTREAM_REVOKE' },
    );

    // Disabling sync calls DELETE with revokeUpstream=false only.
    const unsync = await broker.setCredentialSync({
      provider: 'anthropic',
      scope: 'personal',
      enabled: false,
      revokeUpstream: false,
    });
    assert.equal(unsync.enabled, false);
    assert.equal(unsync.revokedUpstream, false);
    assert.deepEqual(unsync.deletedIds, ['cred_oauth_1']);
    assert.equal(upstreamRevokeCalls, 0);
    assert.ok(requests.some((r) => r.method === 'DELETE' && r.url === '/api/v1/credentials/cred_oauth_1?revokeUpstream=false'));
  }).finally(async () => {
    await new Promise((resolve) => server.close(resolve));
  });
});

test('CloudBackedCredentialProvider Mode A desktop control resolves synced refs/OAuth and strips refresh tokens', async () => {
  const fakeNow = 1_800_000_000_000;
  let activeSession = /** @type {any} */ ({
    serverOrigin: 'http://127.0.0.1:0',
    accessToken: 'wisle_sess',
    activeSpaceId: 'sp_1',
  });
  const serverCredentials = [
    {
      id: 'cred_oauth_openai',
      scope: 'personal',
      spaceId: null,
      provider: 'openai-codex',
      authKind: 'oauth',
      status: 'active',
      maskedPreview: 'oa-***9999',
    },
    {
      id: 'cred_api_deepseek',
      scope: 'space',
      spaceId: 'sp_1',
      provider: 'deepseek',
      authKind: 'api_key',
      status: 'active',
      maskedPreview: 'sk-***1234',
    },
  ];

  const server = http.createServer(async (req, res) => {
    const rawBody = req.method === 'POST'
      ? /** @type {string} */ (await readBodyLimited(req, 1024 * 1024, { res }))
      : '';
    const parsedBody = rawBody ? JSON.parse(rawBody) : null;
    const send = (/** @type {number} */ status, /** @type {any} */ data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: status < 400, data }));
    };
    if (req.method === 'GET' && req.url?.startsWith('/api/v1/credentials')) {
      return send(200, { items: serverCredentials });
    }
    if (req.method === 'POST' && req.url === '/api/v1/credentials') {
      const id = 'cred_api_deepseek';
      return send(201, {
        id,
        scope: parsedBody.scope,
        spaceId: parsedBody.spaceId ?? null,
        provider: parsedBody.provider,
        authKind: parsedBody.authKind,
        status: 'active',
        maskedPreview: 'sk-***1234',
      });
    }
    if (req.method === 'POST' && req.url === '/api/v1/credentials/cred_oauth_openai/access-token') {
      return send(200, {
        credentialId: 'cred_oauth_openai',
        provider: 'openai-codex',
        accessToken: 'minted-oauth-token',
        refreshToken: 'secret-refresh-never-exposed',
        tokenType: 'Bearer',
        expiresAtMs: fakeNow + 12 * 60 * 1000,
        expiresInSec: 720,
        refreshed: false,
      });
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = /** @type {import('node:net').AddressInfo} */ (server.address());
  activeSession.serverOrigin = `http://127.0.0.1:${addr.port}`;

  try {
    const broker = new CloudBackedCredentialProvider({
      getSession: () => activeSession,
      now: () => fakeNow,
    });

    await broker.setCredentialSync({
      provider: 'deepseek',
      scope: 'space',
      spaceId: 'sp_1',
      enabled: true,
      secret: { apiKey: 'sk-live-deepseek-value' },
    });

    const refRes = await broker.handleDesktopControlRequest({ action: 'resolve-ref', ref: 'DEEPSEEK_API_KEY' });
    assert.deepEqual(refRes, { ok: true, hit: true, value: 'sk-live-deepseek-value', source: 'cloud-sync' });

    const descRes = await broker.handleDesktopControlRequest({ action: 'describe-ref', ref: 'DEEPSEEK_API_KEY' });
    assert.deepEqual(descRes, { ok: true, hit: true, configured: true, source: 'cloud-sync', writable: false, masked: 'sk-***1234' });

    const recOauth = await broker.handleDesktopControlRequest({ action: 'read-record', key: 'llm-pi-ai/openai-codex' });
    assert.equal(recOauth.ok, true);
    assert.equal(recOauth.hit, true);
    assert.deepEqual(recOauth.record, {
      kind: 'grant',
      payload: { type: 'oauth', access: 'minted-oauth-token', expires: fakeNow + 12 * 60 * 1000 },
    });
    assert.equal('refresh' in recOauth.record.payload, false);
    assert.equal('refreshToken' in recOauth.record.payload, false);

    const listRes = await broker.handleDesktopControlRequest({ action: 'list-records' });
    assert.equal(listRes.ok, true);
    assert.equal(listRes.hit, true);
    assert.deepEqual(listRes.records, [
      { key: 'llm-pi-ai/openai-codex', kind: 'grant', source: 'cloud-sync' },
      { key: 'llm-pi-ai/deepseek', kind: 'api-key', source: 'cloud-sync' },
    ]);

    activeSession = null;
    broker.clearCache();
    assert.deepEqual(await broker.handleDesktopControlRequest({ action: 'resolve-ref', ref: 'DEEPSEEK_API_KEY' }), { ok: true, hit: false });
    assert.deepEqual(await broker.handleDesktopControlRequest({ action: 'read-record', key: 'llm-pi-ai/openai-codex' }), { ok: true, hit: false });
    assert.deepEqual(await broker.handleDesktopControlRequest({ action: 'list-records' }), { ok: true, hit: false, records: [] });

    // Uploading a Space-scoped credential without explicit spaceId rejects even if session.activeSpaceId is set.
    activeSession = { serverOrigin: `http://127.0.0.1:${addr.port}`, accessToken: 'wisle_sess', activeSpaceId: 'sp_1' };
    await assert.rejects(
      () => broker.setCredentialSync({
        provider: 'deepseek',
        scope: 'space',
        enabled: true,
        secret: { apiKey: 'sk-missing-space' },
      }),
      { code: 'VALIDATION_ERROR' },
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

/** @param {string} filePath */
function fsExists(filePath) {
  return require('node:fs').existsSync(filePath);
}
