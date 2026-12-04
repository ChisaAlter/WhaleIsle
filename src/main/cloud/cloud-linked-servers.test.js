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

test('createLinkedServersOps serializes reads and mutations to prevent stale cache overwrites', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-linked-serial-'));
  const cacheFile = path.join(userDataDir, 'cloud-linked-servers.json');
  try {
    let session = {
      serverOrigin: 'https://cloud.wisle.ai',
      accessToken: 'tok_user_serial',
      userId: 'usr_serial',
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
    let serverDb = [firstSrv];
    let releaseDeferred;
    let holdNext = false;
    const events = [];
    const ops = createLinkedServersOps({
      userDataDir,
      officialOrigin: 'https://cloud.wisle.ai',
      getActiveSession: () => session,
      setServer: async () => ({}),
      signInOAuth: async () => ({}),
      signInExternalOAuth: async () => ({}),
      fetchImpl: async (url, init) => {
        const method = init?.method || 'GET';
        events.push(`start:${method}`);
        if (holdNext) {
          holdNext = false;
          await new Promise((resolve) => { releaseDeferred = resolve; });
        }
        if (method === 'POST') {
          serverDb = [...serverDb, secondSrv];
          events.push('end:POST');
          return jsonRes(201, {
            server: secondSrv,
            oidcClientSecret: 'wos_second',
            oidcIssuer: 'https://cloud.wisle.ai',
            oidcEnvSnippet: 'OIDC_CLIENT_SECRET=wos_second',
          });
        }
        if (method === 'PATCH') {
          serverDb = serverDb.map((s) => (s.id === 'first' ? { ...s, name: 'Renamed First' } : s));
          events.push('end:PATCH');
          return jsonRes(200, { server: serverDb.find((s) => s.id === 'first') });
        }
        if (method === 'DELETE') {
          serverDb = serverDb.filter((s) => s.id !== 'first');
          events.push('end:DELETE');
          return jsonRes(200, { deleted: true });
        }
        if (String(url).startsWith('https://second.example.com')) {
          events.push('end:404');
          return jsonRes(404, { ok: false, error: 'not linked' });
        }
        events.push('end:GET');
        return jsonRes(200, {
          enabled: true,
          oidcIssuer: 'https://cloud.wisle.ai',
          servers: serverDb,
        });
      },
    });

    // 1) Coalescing & non-blocking concurrency:
    //    3 concurrent GETs issue only ONE HTTP GET, DELETE completes immediately without waiting behind slow GET,
    //    and slow GET resolving afterward never overwrites cache with deleted item!
    holdNext = true;
    const pGetCoalesced = [ops.listLinkedServers(), ops.listLinkedServers(), ops.listLinkedServers()];
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(events, ['start:GET']);
    await ops.deleteLinkedServer({ id: 'first' });
    assert.equal(events.includes('end:DELETE'), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).servers.map((s) => s.id), []);
    releaseDeferred();
    const coalescedResults = await Promise.all(pGetCoalesced);
    assert.equal(events.filter((e) => e === 'start:GET').length, 1);
    assert.deepEqual(coalescedResults.map((r) => r.servers.length), [0, 0, 0]);
    assert.deepEqual(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).servers.map((s) => s.id), []);

    // Restore serverDb and create 'first' + 'second' for subsequent PATCH / DELETE / cross-session tests
    serverDb = [firstSrv];
    await ops.createLinkedServer({ name: 'Second', serverOrigin: 'https://second.example.com' });
    assert.deepEqual(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).servers.map((s) => s.id), ['second']);
    serverDb = [firstSrv, secondSrv];
    await ops.listLinkedServers();

    // 2) Slow PATCH + concurrent GETs: GETs wait for PATCH to commit, coalesce into 1 GET, and see post-PATCH state
    holdNext = true;
    const pPatch = ops.updateLinkedServer({ id: 'first', name: 'Renamed First' });
    const pGet2a = ops.listLinkedServers();
    const pGet2b = ops.listLinkedServers();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(events.at(-1), 'start:PATCH');
    releaseDeferred();
    const [, get2ResA, get2ResB] = await Promise.all([pPatch, pGet2a, pGet2b]);
    assert.equal(get2ResA.servers.find((s) => s.id === 'first')?.name, 'Renamed First');
    assert.equal(get2ResB.servers.find((s) => s.id === 'first')?.name, 'Renamed First');

    // 3) Slow DELETE + concurrent GET: deleted 'first' is never resurrected
    holdNext = true;
    const pDel = ops.deleteLinkedServer({ id: 'first' });
    const pGet3 = ops.listLinkedServers();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(events.at(-1), 'start:DELETE');
    releaseDeferred();
    const [, get3Res] = await Promise.all([pDel, pGet3]);
    assert.deepEqual(get3Res.servers.map((s) => s.id), ['second']);
    assert.deepEqual(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).servers.map((s) => s.id), ['second']);

    // 4) clearCache() during in-flight GET prevents cleared cache from being re-written
    holdNext = true;
    const pGetCleared = ops.listLinkedServers();
    await new Promise((resolve) => setTimeout(resolve, 10));
    ops.clearCache();
    assert.equal(fs.existsSync(cacheFile), false);
    releaseDeferred();
    await pGetCleared;
    assert.equal(fs.existsSync(cacheFile), false);

    // 5a) Slow GET in session A never blocks session B's concurrent GET / POST
    let releaseSlowA = null;
    session = { serverOrigin: 'https://cloud.wisle.ai', accessToken: 'tok_user_a', userId: 'usr_a' };
    const crossOps = createLinkedServersOps({
      userDataDir,
      officialOrigin: 'https://cloud.wisle.ai',
      getActiveSession: () => session,
      setServer: async () => ({}),
      signInOAuth: async () => ({}),
      signInExternalOAuth: async () => ({}),
      fetchImpl: async (_url, init) => {
        const auth = init?.headers?.Authorization || init?.headers?.authorization || '';
        const method = init?.method || 'GET';
        if (auth === 'Bearer tok_user_a' && method === 'GET') {
          return await new Promise((resolve) => {
            releaseSlowA = () => resolve(jsonRes(200, { enabled: true, oidcIssuer: 'https://cloud.wisle.ai', servers: [firstSrv] }));
          });
        }
        return jsonRes(200, { enabled: true, oidcIssuer: 'https://cloud.wisle.ai', servers: [secondSrv] });
      },
    });
    const pHangA = crossOps.listLinkedServers();
    await new Promise((resolve) => setTimeout(resolve, 10));
    session = { serverOrigin: 'https://cloud.wisle.ai', accessToken: 'tok_user_b', userId: 'usr_b' };
    const bList = await crossOps.listLinkedServers();
    assert.deepEqual(bList.servers.map((s) => s.id), ['second']);
    releaseSlowA();
    await assert.rejects(
      () => pHangA,
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'CLOUD_SESSION_CHANGED'),
    );

    // 5b) Switching session while queued behind slow mutation rejects queued POST without hitting B's server
    session = { serverOrigin: 'https://cloud.wisle.ai', accessToken: 'tok_user_serial', userId: 'usr_serial' };
    holdNext = true;
    const postCountBeforeSwitch = events.filter((e) => e === 'start:POST').length;
    const pPatchBeforeSwitch = ops.updateLinkedServer({ id: 'second', name: 'Will Fail' });
    const pQueuedPost = ops.createLinkedServer({ name: 'CrossUser', serverOrigin: 'https://cross.example.com' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    session = {
      serverOrigin: 'https://cloud.wisle.ai',
      accessToken: 'tok_user_b',
      userId: 'usr_b',
    };
    releaseDeferred();
    await assert.rejects(
      () => pPatchBeforeSwitch,
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'CLOUD_SESSION_CHANGED'),
    );
    await assert.rejects(
      () => pQueuedPost,
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'CLOUD_SESSION_CHANGED'),
    );
    assert.equal(events.filter((e) => e === 'start:POST').length, postCountBeforeSwitch);

    // 6) Validation failures always reject asynchronously as Promises rather than throwing synchronously
    await assert.rejects(
      () => ops.createLinkedServer(/** @type {any} */ (null)),
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'VALIDATION_ERROR'),
    );
    await assert.rejects(
      () => ops.createLinkedServer({ name: '', serverOrigin: 'not-a-url' }),
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'VALIDATION_ERROR'),
    );

    // 7) Signed-out calls validate fields first (VALIDATION_ERROR) before enforcing CLOUD_NOT_SIGNED_IN
    session = null;
    await assert.rejects(
      () => ops.createLinkedServer({ name: '', serverOrigin: 'not-a-url' }),
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'VALIDATION_ERROR'),
    );
    await assert.rejects(
      () => ops.updateLinkedServer({ id: '' }),
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'VALIDATION_ERROR'),
    );
    await assert.rejects(
      () => ops.rotateLinkedServerSecret({ id: '' }),
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'VALIDATION_ERROR'),
    );
    await assert.rejects(
      () => ops.deleteLinkedServer({ id: '' }),
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'VALIDATION_ERROR'),
    );
    await assert.rejects(
      () => ops.createLinkedServer({ name: 'Valid', serverOrigin: 'https://valid.example.com' }),
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'CLOUD_NOT_SIGNED_IN'),
    );
    await assert.rejects(
      () => ops.deleteLinkedServer({ id: 'srv-1' }),
      (err) => Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'CLOUD_NOT_SIGNED_IN'),
    );
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
