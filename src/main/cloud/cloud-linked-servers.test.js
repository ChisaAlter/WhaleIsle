'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createLinkedServersOps,
  normalizeLinkedServerItem,
  validateLinkedServerOrigin,
} = require('./cloud-linked-servers');

function jsonRes(status, dataOrError, ok = status >= 200 && status < 300) {
  const body = ok
    ? { ok: true, data: dataOrError }
    : { ok: false, error: dataOrError };
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('validateLinkedServerOrigin and normalizeLinkedServerItem enforce strict origins and strip secrets', () => {
  assert.equal(validateLinkedServerOrigin('https://vps.example.com/'), 'https://vps.example.com');
  assert.equal(validateLinkedServerOrigin('http://127.0.0.1:8790'), 'http://127.0.0.1:8790');

  for (const bad of [
    '',
    'ftp://vps.example.com',
    'http://public.example.com',
    'ws://127.0.0.1:8787',
    'wss://vps.example.com',
    'https://vps.example.com/subpath',
    'https://vps.example.com/?q=1',
    'https://vps.example.com/#frag',
    'https://user:pass@vps.example.com',
    'http://0.0.0.0:8787',
  ]) {
    assert.throws(() => validateLinkedServerOrigin(bad), /VALIDATION_ERROR|serverOrigin/);
  }

  const normalized = normalizeLinkedServerItem({
    id: 'ls_1',
    name: 'Home VPS',
    serverOrigin: 'https://vps.example.com',
    serverId: 'srv_vps',
    oidcProviderId: 'wisle',
    oidcClientId: 'woc_123',
    oidcClientSecret: 'wos_should_be_stripped',
    oidcClientSecretHash: 'hash_should_be_stripped',
    redirectUri: 'https://vps.example.com/api/v1/auth/external/wisle/callback',
    allowAnyWisleUser: true,
    createdAtMs: 1000,
    updatedAtMs: 2000,
    lastUsedAtMs: null,
  });
  assert.equal('oidcClientSecret' in normalized, false);
  assert.equal('oidcClientSecretHash' in normalized, false);
  assert.equal(normalized.allowAnyWisleUser, true);
});

test('createLinkedServersOps handles CRUD, non-sensitive cache across self-hosted fallback, signOut clear, and one-click switch', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-linked-servers-'));
  try {
    let session = {
      serverOrigin: 'https://cloud.wisle.ai',
      accessToken: 'tok_official_1',
      userId: 'usr_alice',
    };
    const switchCalls = [];
    const requests = [];
    let currentServers = [];
    let failMalformedCreate = false;

    const ops = createLinkedServersOps({
      userDataDir,
      officialOrigin: 'https://cloud.wisle.ai',
      now: () => 1_700_000_000_000,
      getActiveSession: () => session,
      setServer: async (payload) => {
        switchCalls.push(['setServer', payload]);
        return { ok: true };
      },
      signInOAuth: async (opts) => {
        switchCalls.push(['signInOAuth', opts]);
        return { ok: true, signedIn: true };
      },
      signInExternalOAuth: async (payload) => {
        switchCalls.push(['signInExternalOAuth', payload]);
        return { ok: true, signedIn: true };
      },
      fetchImpl: async (url, init) => {
        const parsed = new URL(String(url));
        const method = init?.method || 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        requests.push({ method, origin: parsed.origin, path: parsed.pathname, body });

        if (parsed.origin === 'https://vps.example.com' && parsed.pathname === '/api/v1/linked-servers') {
          return jsonRes(200, { enabled: false, oidcIssuer: 'https://vps.example.com', servers: [] });
        }
        if (parsed.origin === 'https://legacy.example.com' && parsed.pathname === '/api/v1/linked-servers') {
          return jsonRes(404, { code: 'NOT_FOUND', message: 'Not found' }, false);
        }

        if (method === 'GET' && parsed.pathname === '/api/v1/linked-servers') {
          return jsonRes(200, {
            enabled: true,
            oidcIssuer: 'https://cloud.wisle.ai',
            servers: currentServers,
          });
        }
        if (method === 'POST' && parsed.pathname === '/api/v1/linked-servers') {
          if (failMalformedCreate) {
            return jsonRes(201, { server: currentServers[0] });
          }
          const created = {
            id: 'ls_1',
            name: body.name,
            serverOrigin: body.serverOrigin,
            serverId: body.serverId || null,
            oidcProviderId: body.oidcProviderId || 'wisle',
            oidcClientId: 'woc_alpha',
            redirectUri: `${body.serverOrigin}/api/v1/auth/external/${body.oidcProviderId || 'wisle'}/callback`,
            allowAnyWisleUser: Boolean(body.allowAnyWisleUser),
            createdAtMs: 100,
            updatedAtMs: 100,
            lastUsedAtMs: null,
          };
          currentServers = [created];
          return jsonRes(201, {
            server: created,
            oidcClientSecret: 'wos_secret_initial',
            oidcIssuer: 'https://cloud.wisle.ai',
            oidcEnvSnippet: 'OIDC_CLIENT_ID=woc_alpha\nOIDC_CLIENT_SECRET=wos_secret_initial',
          });
        }
        if (method === 'PATCH' && parsed.pathname === '/api/v1/linked-servers/ls_1') {
          const updated = { ...currentServers[0], ...body, updatedAtMs: 200 };
          currentServers = [updated];
          return jsonRes(200, { server: updated });
        }
        if (method === 'POST' && parsed.pathname === '/api/v1/linked-servers/ls_1/rotate-secret') {
          const rotated = { ...currentServers[0], updatedAtMs: 300 };
          currentServers = [rotated];
          return jsonRes(200, {
            server: rotated,
            oidcClientSecret: 'wos_secret_rotated',
            oidcIssuer: 'https://cloud.wisle.ai',
            oidcEnvSnippet: 'OIDC_CLIENT_ID=woc_alpha\nOIDC_CLIENT_SECRET=wos_secret_rotated',
          });
        }
        if (method === 'DELETE' && parsed.pathname === '/api/v1/linked-servers/ls_1') {
          currentServers = [];
          return jsonRes(200, { deleted: true, id: 'ls_1' });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      },
    });

    // 1. Create linked server
    const created = await ops.createLinkedServer({
      name: 'Alice VPS',
      serverOrigin: 'https://vps.example.com/',
      allowAnyWisleUser: false,
    });
    assert.equal(created.ok, true);
    assert.equal(created.oidcClientSecret, 'wos_secret_initial');
    assert.match(created.oidcEnvSnippet, /OIDC_CLIENT_ID=woc_alpha/);

    // Verify disk cache never persists secrets
    const cacheFile = path.join(userDataDir, 'cloud-linked-servers.json');
    const rawCacheText = fs.readFileSync(cacheFile, 'utf8');
    assert.equal(rawCacheText.includes('wos_secret_initial'), false);
    assert.equal(rawCacheText.includes('OIDC_CLIENT_SECRET='), false);
    assert.equal(rawCacheText.includes('https://vps.example.com'), true);

    // 2. List on official server updates cache cleanly
    const listedOfficial = await ops.listLinkedServers();
    assert.equal(listedOfficial.enabled, true);
    assert.equal(listedOfficial.cached, false);
    assert.equal(listedOfficial.servers.length, 1);

    // 3. Switch to self-hosted node triggers setServer + external wisle OIDC login
    await ops.switchLinkedServer({
      serverOrigin: 'https://vps.example.com',
      oidcProviderId: 'wisle',
      spaceId: 'sp_1',
    });
    assert.deepEqual(switchCalls, [
      ['setServer', { mode: 'self-hosted', serverOrigin: 'https://vps.example.com', verify: false }],
      ['signInExternalOAuth', { provider: 'wisle', serverOrigin: 'https://vps.example.com', spaceId: 'sp_1' }],
    ]);

    // 4. Connected to self-hosted node (enabled=false) & legacy 404 still expose cached official directory
    session = { serverOrigin: 'https://vps.example.com', accessToken: 'tok_vps', userId: 'usr_vps' };
    const listedOnVps = await ops.listLinkedServers();
    assert.equal(listedOnVps.enabled, false);
    assert.equal(listedOnVps.cached, true);
    assert.equal(listedOnVps.oidcIssuer, 'https://cloud.wisle.ai');
    assert.equal(listedOnVps.servers.length, 1);

    session = { serverOrigin: 'https://legacy.example.com', accessToken: 'tok_legacy', userId: 'usr_legacy' };
    const listedOnLegacy = await ops.listLinkedServers();
    assert.equal(listedOnLegacy.cached, true);
    assert.equal(listedOnLegacy.servers.length, 1);

    // 5. Switch back to official cloud triggers setServer + signInOAuth
    switchCalls.length = 0;
    await ops.switchLinkedServer({ mode: 'official' });
    assert.deepEqual(switchCalls, [
      ['setServer', { mode: 'official', verify: false }],
      ['signInOAuth', {}],
    ]);

    // 6. Update, rotate secret (without persisting secret to disk), and delete
    session = { serverOrigin: 'https://cloud.wisle.ai', accessToken: 'tok_official_1', userId: 'usr_alice' };
    const updated = await ops.updateLinkedServer({ id: 'ls_1', allowAnyWisleUser: true, name: 'Alice Team VPS' });
    assert.equal(updated.server.allowAnyWisleUser, true);
    assert.equal(updated.server.name, 'Alice Team VPS');

    const rotated = await ops.rotateLinkedServerSecret({ id: 'ls_1' });
    assert.equal(rotated.oidcClientSecret, 'wos_secret_rotated');
    assert.equal(fs.readFileSync(cacheFile, 'utf8').includes('wos_secret_rotated'), false);

    // Malformed receipt fails closed
    failMalformedCreate = true;
    await assert.rejects(
      () => ops.createLinkedServer({ name: 'Broken', serverOrigin: 'https://broken.example.com' }),
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && (err.code === 'INVALID_RESPONSE' || err.code === 'VALIDATION_ERROR')),
    );
    failMalformedCreate = false;

    const deleted = await ops.deleteLinkedServer({ id: 'ls_1' });
    assert.deepEqual(deleted, { ok: true, deleted: true, id: 'ls_1' });
    assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).servers.length, 0);

    // 7. Switching directly to another official user without signOut isolates/clears previous user's cache
    await ops.createLinkedServer({ name: 'User A Node', serverOrigin: 'https://ua.example.com' });
    assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).officialUserId, 'usr_alice');
    session = { serverOrigin: 'https://cloud.wisle.ai', accessToken: 'tok_bob', userId: 'usr_bob' };
    ops.reconcileAccountCache({ serverOrigin: 'https://cloud.wisle.ai', userId: 'usr_bob' });
    assert.equal(fs.existsSync(cacheFile), false);

    // 8. signOut clearCache removes local cache file cleanly
    session = { serverOrigin: 'https://cloud.wisle.ai', accessToken: 'tok_official_1', userId: 'usr_alice' };
    await ops.createLinkedServer({ name: 'Tmp', serverOrigin: 'https://tmp.example.com' });
    assert.equal(fs.existsSync(cacheFile), true);
    ops.clearCache();
    assert.equal(fs.existsSync(cacheFile), false);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('createLinkedServersOps rejects stale responses across active-session changes and signed-out state', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-linked-race-'));
  try {
    let session = {
      serverOrigin: 'https://cloud.wisle.ai',
      accessToken: 'tok_user_a',
      userId: 'usr_a',
    };
    const ops = createLinkedServersOps({
      userDataDir,
      officialOrigin: 'https://cloud.wisle.ai',
      getActiveSession: () => session,
      setServer: async () => ({}),
      signInOAuth: async () => ({}),
      signInExternalOAuth: async () => ({}),
      fetchImpl: async () => {
        session = {
          serverOrigin: 'https://cloud.wisle.ai',
          accessToken: 'tok_user_b',
          userId: 'usr_b',
        };
        return jsonRes(200, {
          enabled: true,
          oidcIssuer: 'https://cloud.wisle.ai',
          servers: [{
            id: 'ls_stale',
            name: 'Stale',
            serverOrigin: 'https://stale.example.com',
            oidcProviderId: 'wisle',
            oidcClientId: 'woc_stale',
            redirectUri: 'https://stale.example.com/api/v1/auth/external/wisle/callback',
            allowAnyWisleUser: false,
            createdAtMs: 1,
            updatedAtMs: 1,
          }],
        });
      },
    });

    await assert.rejects(
      () => ops.listLinkedServers(),
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'CLOUD_SESSION_CHANGED'),
    );
    assert.equal(fs.existsSync(path.join(userDataDir, 'cloud-linked-servers.json')), false);

    session = null;
    const unauthList = await ops.listLinkedServers();
    assert.equal(unauthList.cached, true);
    assert.deepEqual(unauthList.servers, []);
    await assert.rejects(
      () => ops.createLinkedServer({ name: 'X', serverOrigin: 'https://x.example.com' }),
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'CLOUD_NOT_SIGNED_IN'),
    );
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('createLinkedServersOps prevents late listLinkedServers responses from overwriting newer cache writes', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-linked-epoch-'));
  try {
    let session = {
      serverOrigin: 'https://cloud.wisle.ai',
      accessToken: 'tok_user_epoch',
      userId: 'usr_epoch',
    };
    const firstSrv = {
      id: 'first',
      name: 'First',
      serverOrigin: 'https://first.example.com',
      oidcProviderId: 'wisle',
      oidcClientId: 'woc_1',
      redirectUri: 'https://first.example.com/api/v1/auth/external/wisle/callback',
      allowAnyWisleUser: false,
      createdAtMs: 1,
      updatedAtMs: 1,
    };
    const secondSrv = {
      id: 'second',
      name: 'Second',
      serverOrigin: 'https://second.example.com',
      oidcProviderId: 'wisle',
      oidcClientId: 'woc_2',
      redirectUri: 'https://second.example.com/api/v1/auth/external/wisle/callback',
      allowAnyWisleUser: false,
      createdAtMs: 2,
      updatedAtMs: 2,
    };
    let releaseSlowGet;
    let releaseSlowPatch;
    let getMode = 'slow-initial';
    let patchName = 'Patched First';
    const ops = createLinkedServersOps({
      userDataDir,
      officialOrigin: 'https://cloud.wisle.ai',
      getActiveSession: () => session,
      setServer: async () => ({}),
      signInOAuth: async () => ({}),
      signInExternalOAuth: async () => ({}),
      fetchImpl: async (url, init) => {
        const method = init?.method || 'GET';
        if (method === 'POST') {
          return jsonRes(201, {
            server: secondSrv,
            oidcClientSecret: 'wos_second',
            oidcIssuer: 'https://cloud.wisle.ai',
            oidcEnvSnippet: 'OIDC_CLIENT_SECRET=wos_second',
          });
        }
        if (method === 'PATCH') {
          await new Promise((resolve) => { releaseSlowPatch = resolve; });
          return jsonRes(200, { server: { ...firstSrv, name: patchName } });
        }
        if (method === 'DELETE') {
          return jsonRes(200, { deleted: true });
        }
        if (String(url).startsWith('https://second.example.com')) {
          return jsonRes(404, { ok: false, error: 'not linked' });
        }
        if (getMode === 'fast-both') {
          return jsonRes(200, {
            enabled: true,
            oidcIssuer: 'https://cloud.wisle.ai',
            servers: [firstSrv, secondSrv],
          });
        }
        await new Promise((resolve) => { releaseSlowGet = resolve; });
        return jsonRes(200, {
          enabled: true,
          oidcIssuer: 'https://cloud.wisle.ai',
          servers: [firstSrv],
        });
      },
    });

    // 1) Slow GET ([first]) + concurrent POST (second) merges cleanly into ['first', 'second']
    const slowListPromise = ops.listLinkedServers();
    await new Promise((resolve) => setTimeout(resolve, 10));
    await ops.createLinkedServer({ name: 'Second', serverOrigin: 'https://second.example.com' });
    releaseSlowGet();
    const slowRes = await slowListPromise;
    assert.deepEqual(slowRes.servers.map((s) => s.id), ['first', 'second']);

    // 2) Slow GET-1 ([first]) finishing AFTER fast GET-2 ([first, second]) must not roll back cache
    getMode = 'slow-stale';
    const staleGetPromise = ops.listLinkedServers();
    await new Promise((resolve) => setTimeout(resolve, 10));
    getMode = 'fast-both';
    const freshGetRes = await ops.listLinkedServers();
    assert.deepEqual(freshGetRes.servers.map((s) => s.id), ['first', 'second']);
    releaseSlowGet();
    const staleGetRes = await staleGetPromise;
    assert.deepEqual(staleGetRes.servers.map((s) => s.id), ['first', 'second']);

    // 3) Slow PATCH (first) finishing AFTER DELETE (first) must not resurrect first
    const slowPatchPromise = ops.updateLinkedServer({ id: 'first', name: 'Patched First' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    await ops.deleteLinkedServer({ id: 'first' });
    releaseSlowPatch();
    await slowPatchPromise;

    // Switching to self-hosted (reads local cache) must see ['second'] without resurrected 'first'
    session = {
      serverOrigin: 'https://second.example.com',
      accessToken: 'tok_self',
      userId: 'usr_self',
    };
    const fallbackRes = await ops.listLinkedServers();
    assert.equal(fallbackRes.cached, true);
    assert.deepEqual(fallbackRes.servers.map((s) => s.id), ['second']);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
