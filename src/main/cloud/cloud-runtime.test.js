'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { withOwnedTempDir } = require('../../shared/fs-safe');
const { readBodyLimited } = require('../../shared/secret');
const { createWorkspaceAuthority } = require('../workspace-authority');
const { DEVICE_STATES } = require('./device-store');
const { createCloudRuntime } = require('./cloud-runtime');

function createFakeSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (/** @type {string} */ s) => Buffer.from(`dpapi:${s}`, 'utf8'),
    decryptString: (/** @type {Buffer} */ buf) => {
      const text = buf.toString('utf8');
      if (!text.startsWith('dpapi:')) throw new Error('Bad seal ciphertext');
      return text.slice('dpapi:'.length);
    },
  };
}

/** @param {string} cwd @param {string[]} args */
function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

test('cloud-runtime coordinates server switch, password sign-in, foreign device confirmation, native trust prompts, and end-to-end git handoff', async () => {
  await withOwnedTempDir('wisle-cloud-rt-', async (tmpDir) => {
    const userDataDir = path.join(tmpDir, 'userdata');
    const sourceRepo = path.join(tmpDir, 'source-repo');
    const targetRepo = path.join(tmpDir, 'target-repo');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(sourceRepo, { recursive: true });
    fs.mkdirSync(targetRepo, { recursive: true });

    git(sourceRepo, ['init']);
    git(sourceRepo, ['config', 'core.autocrlf', 'false']);
    git(sourceRepo, ['config', 'user.email', 'test@example.com']);
    git(sourceRepo, ['config', 'user.name', 'Test User']);
    fs.writeFileSync(path.join(sourceRepo, 'app.js'), 'console.log("base");\n', 'utf8');
    git(sourceRepo, ['add', '.']);
    git(sourceRepo, ['commit', '-m', 'init']);
    const baseSha = git(sourceRepo, ['rev-parse', 'HEAD']);

    // Clone clean targetRepo sharing baseSha before adding dirty/untracked work in sourceRepo.
    execFileSync('git', ['clone', '--quiet', '-c', 'core.autocrlf=false', sourceRepo, targetRepo]);
    git(targetRepo, ['config', 'core.autocrlf', 'false']);
    fs.writeFileSync(path.join(sourceRepo, 'app.js'), 'console.log("handoff-ok");\n', 'utf8');
    fs.writeFileSync(path.join(sourceRepo, 'new-file.txt'), 'untracked-ok', 'utf8');

    /** @type {Map<string, any>} */
    const handoffs = new Map();
    let deviceCounter = 0;

    const cloudServer = http.createServer(async (req, res) => {
      const raw = req.method === 'POST' || req.method === 'PUT'
        ? /** @type {string} */ (await readBodyLimited(req, 8 * 1024 * 1024, { res }))
        : '';
      const body = raw ? JSON.parse(raw) : {};
      const ok = (/** @type {any} */ data, /** @type {number} */ status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data }));
      };

      if (req.url === '/api/v1/server-info') {
        return ok({ serverId: 'srv_test', serverMode: 'self-hosted', displayName: 'Self Hosted Test' });
      }
      if (req.method === 'POST' && req.url === '/api/v1/auth/login') {
        const isSecondUser = body.usernameOrEmail === 'bob@example.com';
        return ok({
          tokenType: 'Bearer',
          accessToken: isSecondUser ? 'jwt-bob' : 'jwt-alice',
          refreshToken: isSecondUser ? 'ref-bob' : 'ref-alice',
          expiresInSec: 3600,
          user: isSecondUser
            ? { id: 'u_bob', email: 'bob@example.com', displayName: 'Bob' }
            : { id: 'u_alice', email: 'alice@example.com', displayName: 'Alice' },
          defaultSpace: { id: 'sp_1', name: 'Main Space', role: 'owner' },
        });
      }
      if (req.method === 'POST' && req.url === '/api/v1/devices/register') {
        deviceCounter += 1;
        return ok({
          deviceId: body.deviceId || `dev_${deviceCounter}`,
          deviceSecret: `dev-secret-${deviceCounter}`,
          serverId: 'srv_test',
        }, 201);
      }
      if (req.method === 'POST' && req.url === '/api/v1/auth/logout') {
        return ok({ loggedOut: true });
      }
      if (req.method === 'POST' && req.url === '/api/v1/spaces/sp_1/standing-grants') {
        return ok({ id: 'grant_remote_1' }, 201);
      }
      if (req.method === 'POST' && req.url === '/api/v1/spaces/sp_1/handoffs') {
        const expectedCanonical = JSON.stringify({
          baseCommitSha: body.baseCommitSha,
          patchPayload: body.patchPayload,
          untrackedFiles: body.untrackedFiles ?? [],
        });
        const computedSha = crypto.createHash('sha256').update(expectedCanonical, 'utf8').digest('hex');
        if (body.bundleSha256 !== computedSha) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Handoff bundleSha256 mismatch' } }));
          return;
        }
        const id = 'hoff_1';
        handoffs.set(id, { handoffId: id, untrackedFiles: [], ...body });
        return ok({ handoffId: id, ...body }, 201);
      }
      if (req.method === 'GET' && req.url === '/api/v1/spaces/sp_1/handoffs/hoff_1') {
        return ok(handoffs.get('hoff_1'));
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: req.url } }));
    });

    await new Promise((resolve) => cloudServer.listen(0, '127.0.0.1', resolve));
    const addr = cloudServer.address();
    const origin = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    /** @type {any[]} */
    const nativePrompts = [];
    let allowNative = false;
    /** @type {any} */
    let activeSocket = null;
    /** @type {any[]} */
    const socketSent = [];
    const authority = createWorkspaceAuthority({ workspace: sourceRepo, extraWorkspaces: [targetRepo] });

    const runtime = createCloudRuntime({
      userDataDir,
      safeStorage: createFakeSafeStorage(),
      clientVersion: '1.0.0',
      workspaceAuthority: authority,
      webSocketFactory: () => {
        const EventEmitter = require('node:events');
        const ws = new EventEmitter();
        activeSocket = ws;
        /** @type {any} */ (ws).readyState = 1;
        /** @type {any} */ (ws).send = (/** @type {string} */ raw) => socketSent.push(JSON.parse(raw));
        /** @type {any} */ (ws).close = () => ws.emit('close', 1000, 'closed');
        setImmediate(() => {
          ws.emit('open');
          ws.emit('message', JSON.stringify({ type: 'device.hello_ack' }));
        });
        return ws;
      },
      presentNativeMessageBox: async (dialogOptions) => {
        nativePrompts.push(dialogOptions);
        return { response: allowNative ? 1 : 0 };
      },
    });

    try {
      const initial = await runtime.start();
      assert.equal(initial.signedIn, false);
      assert.equal(initial.trustMode.effectiveMode, 'enforce');

      await runtime.setServer({ mode: 'self-hosted', serverOrigin: origin });
      const signedIn = await runtime.signInPassword({ email: 'alice@example.com', password: 'pw' });
      assert.equal(signedIn.signedIn, true);
      assert.equal(signedIn.activeSpaceId, 'sp_1');
      assert.equal(signedIn.deviceState.state, DEVICE_STATES.ACTIVE);
      assert.match(String(signedIn.proxyBaseUrl), /^http:\/\/127\.0\.0\.1:\d+\/cloud-proxy$/);

      // Native dialog defaults to Cancel (`defaultId: 0`, `cancelId: 0`); declining refuses downgrade & grant.
      allowNative = false;
      await assert.rejects(
        () => runtime.setTrustMode({ mode: 'observe', reason: 'test-decline' }),
        /TRUST_DOWNGRADE_DENIED|confirmation/i,
      );
      assert.equal(nativePrompts.at(-1).defaultId, 0);
      assert.equal(nativePrompts.at(-1).cancelId, 0);

      // Approving via native dialog grants <=30d standing grant and persists in trust state.
      allowNative = true;
      const grantRes = await runtime.grantStanding({
        scope: 'run',
        workspacePath: sourceRepo,
        ttlDays: 7,
      });
      assert.equal(grantRes.state.standingGrants.length, 1);
      assert.equal(nativePrompts.at(-1).defaultId, 0);
      assert.equal(nativePrompts.at(-1).cancelId, 0);

      // Full handoffToCloud -> handoffToLocal with build verification command (`node -e ...`).
      const toCloud = await runtime.handoffToCloud({
        spaceId: 'sp_1',
        sessionId: 'sess_1',
        sourceRepoPath: sourceRepo,
      });
      assert.equal(toCloud.ok, true);
      assert.equal(toCloud.handoffId, 'hoff_1');

      const toLocal = await runtime.handoffToLocal({
        spaceId: 'sp_1',
        sessionId: 'sess_1',
        snapshotId: 'hoff_1',
        targetRepoPath: targetRepo,
        runBuildCommand: `"${process.execPath}" -e "console.log('build-verified')"`,
      });
      assert.equal(toLocal.applied, true);
      assert.equal(git(targetRepo, ['rev-parse', 'HEAD']), baseSha);
      assert.equal(fs.readFileSync(path.join(targetRepo, 'app.js'), 'utf8'), 'console.log("handoff-ok");\n');
      assert.equal(fs.readFileSync(path.join(targetRepo, 'new-file.txt'), 'utf8'), 'untracked-ok');
      assert.equal(toLocal.buildResult?.exitCode, 0);
      assert.match(toLocal.buildResult?.stdout || '', /build-verified/);

      // Inbound rpc.request with actorUserId='u_alice' (no botId) must hit default grantStanding('space-actor')
      // even when native fallback is declined; explicit wrong botId must remain denied.
      allowNative = false;
      activeSocket.emit('message', JSON.stringify({
        type: 'rpc.request',
        rpcId: 'rpc-sg-ok',
        spaceId: 'sp_1',
        actorUserId: 'u_alice',
        method: 'fs.write',
        params: { workspacePath: targetRepo, targetPath: 'sg-ok.txt', content: 'from-standing-grant' },
      }));
      activeSocket.emit('message', JSON.stringify({
        type: 'rpc.request',
        rpcId: 'rpc-sg-wrong-bot',
        spaceId: 'sp_1',
        actorUserId: 'u_alice',
        botId: 'bot_other',
        method: 'fs.write',
        params: { workspacePath: targetRepo, targetPath: 'sg-nope.txt', content: 'blocked' },
      }));
      await new Promise((resolve) => setTimeout(resolve, 60));
      const sgOkReply = socketSent.find((m) => m.rpcId === 'rpc-sg-ok');
      const sgDeniedReply = socketSent.find((m) => m.rpcId === 'rpc-sg-wrong-bot');
      assert.equal(sgOkReply?.ok, true);
      assert.equal(fs.readFileSync(path.join(targetRepo, 'sg-ok.txt'), 'utf8'), 'from-standing-grant');
      assert.equal(sgDeniedReply?.ok, false);
      assert.equal(sgDeniedReply?.error?.code, 'DEVICE_TRUST_DENIED');

      // Sign out clears proxy + session while keeping slot, then another user triggers `foreign`.
      const signedOut = await runtime.signOut();
      assert.equal(signedOut.signedIn, false);
      assert.equal(signedOut.proxyBaseUrl, null);

      const bobSignedIn = await runtime.signInPassword({ email: 'bob@example.com', password: 'pw2' });
      assert.equal(bobSignedIn.deviceState.state, DEVICE_STATES.FOREIGN);

      const replaced = await runtime.confirmForeignDevice({ spaceId: 'sp_1', action: 'replace' });
      assert.equal(replaced.deviceState.state, DEVICE_STATES.ACTIVE);
    } finally {
      await runtime.stop();
      await new Promise((resolve) => cloudServer.close(resolve));
    }
  }, { rmOptions: { maxRetries: 10, retryDelay: 50 } });
});

test('cloud-runtime Phase 2 supports listAuthProviders, external OAuth PKCE, billing summary, and bundle export/import', async () => {
  await withOwnedTempDir('wisle-cloud-p2-', async (tmpDir) => {
    const userDataDir = path.join(tmpDir, 'userdata');
    const dshHome = path.join(tmpDir, 'dsh-home');
    const importHome = path.join(tmpDir, 'import-dsh-home');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(dshHome, { recursive: true });
    fs.mkdirSync(importHome, { recursive: true });

    const { encodeSegment, encodeSessionLogZstd } = require('./portable-bundle');
    const sesDir = path.join(dshHome, 'sessions', '_no-cwd', encodeSegment('ses_local_p2'));
    fs.mkdirSync(sesDir, { recursive: true });
    fs.writeFileSync(
      path.join(sesDir, 'session.v4.jsonl.zstd'),
      encodeSessionLogZstd(
        JSON.stringify({ type: 'session', version: 4, id: 'ses_local_p2', createdAt: 1700000100000, isSeeded: false, delegationDepth: 0 }),
        `${JSON.stringify({ type: 'session/title', seq: 0, time: 1700000101000, data: { title: 'Phase 2 Cloud Sync' } })}\n`,
      ),
    );

    /** @type {any} */
    let uploadedBundle = null;
    /** @type {string[]} */
    const openedUrls = [];

    const cloudServer = http.createServer(async (req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const raw = req.method === 'POST'
        ? /** @type {string} */ (await readBodyLimited(req, 8 * 1024 * 1024, { res }))
        : '';
      const body = raw ? JSON.parse(raw) : {};
      const ok = (/** @type {any} */ data, /** @type {number} */ status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data }));
      };

      if (parsed.pathname === '/api/v1/server-info') {
        return ok({ serverId: 'srv_p2', serverMode: 'official', oauth: { tokenEndpoint: '/oauth/token' } });
      }
      if (req.method === 'GET' && parsed.pathname === '/api/v1/auth/providers') {
        return ok({ providers: [{ id: 'github', name: 'GitHub', kind: 'github', startUrl: '/api/v1/auth/external/github/start' }] });
      }
      if (req.method === 'POST' && parsed.pathname === '/oauth/token') {
        return ok({
          tokenType: 'Bearer',
          accessToken: 'jwt-github-user',
          refreshToken: 'ref-github-user',
          expiresInSec: 3600,
          user: { id: 'u_gh', email: 'gh@example.com', displayName: 'GH User' },
          defaultSpace: { id: 'sp_p2', name: 'GH Space', role: 'owner' },
        });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/devices/register') {
        return ok({ deviceId: body.deviceId || 'dev_p2', deviceSecret: 'sec_p2', serverId: 'srv_p2' }, 201);
      }
      if (req.method === 'GET' && parsed.pathname === '/api/v1/billing/account') {
        return ok({ accountId: 'acc_1', balanceCents: 4200, currency: 'USD', quotaLimitCents: 10000, usedThisPeriodCents: 800, status: 'active' });
      }
      if (req.method === 'GET' && parsed.pathname === '/api/v1/billing/ledger') {
        return ok({ items: [{ id: 'led_1', kind: 'topup', amountCents: 5000, balanceAfterCents: 5000 }], total: 1, limit: 20, offset: 0 });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/spaces/sp_p2/sessions/import') {
        uploadedBundle = body;
        return ok({ sessionId: 'ses_cloud_p2', bundleId: 'bnd_1', importedEventCount: 1, importedAttachmentCount: 0 }, 201);
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/spaces/sp_p2/sessions/ses_cloud_p2/export') {
        return ok({
          bundleId: 'bnd_1',
          bundleVersion: '1.0',
          spaceId: 'sp_p2',
          sessionId: 'ses_cloud_p2',
          bundleSha256: uploadedBundle.bundleSha256,
          manifest: uploadedBundle.manifest,
          eventsCodec: 'gzip',
          eventsGzipBase64: uploadedBundle.eventsGzipBase64,
          blobs: uploadedBundle.blobs,
        });
      }
      res.writeHead(404);
      res.end(JSON.stringify({ ok: false }));
    });

    await new Promise((resolve) => cloudServer.listen(0, '127.0.0.1', resolve));
    const port = /** @type {import('node:net').AddressInfo} */ (cloudServer.address()).port;
    const serverOrigin = `http://127.0.0.1:${port}`;

    const runtime = createCloudRuntime({
      userDataDir,
      dshHome,
      officialServerOrigin: serverOrigin,
      safeStorage: createFakeSafeStorage(),
      workspaceAuthority: createWorkspaceAuthority({ userDataDir }),
      openExternal: async (url) => {
        openedUrls.push(url);
        const parsed = new URL(url);
        const redirectUri = parsed.searchParams.get('redirect_uri');
        const state = parsed.searchParams.get('state');
        assert.ok(parsed.pathname.endsWith('/api/v1/auth/external/github/start'));
        assert.equal(parsed.searchParams.get('redirect'), 'true');
        const cb = await fetch(`${redirectUri}?code=gh-one-time-code&state=${encodeURIComponent(state || '')}`);
        assert.equal(cb.status, 200);
        return true;
      },
      socketFactory: () => {
        const sock = new (require('node:events'))();
        /** @type {any} */ (sock).send = () => {};
        /** @type {any} */ (sock).close = () => {};
        setTimeout(() => sock.emit('open'), 1);
        return sock;
      },
    });

    try {
      await runtime.start();

      const providers = await runtime.listAuthProviders({ serverOrigin });
      assert.equal(providers.providers.length, 1);
      assert.equal(providers.providers[0].id, 'github');

      const signedIn = await runtime.signInExternalOAuth({ provider: 'github', serverOrigin });
      assert.equal(signedIn.signedIn, true);
      assert.equal(signedIn.user?.email, 'gh@example.com');
      assert.equal(openedUrls.length, 1);

      const billing = await runtime.getBillingSummary({ spaceId: 'sp_p2' });
      assert.equal(billing.balanceCents, 4200);
      assert.equal(billing.usedThisPeriodCents, 800);
      assert.equal(billing.items.length, 1);

      const exported = await runtime.exportSessionToCloud({ sessionId: 'ses_local_p2', spaceId: 'sp_p2' });
      assert.equal(exported.ok, true);
      assert.equal(exported.sessionId, 'ses_cloud_p2');
      assert.ok(uploadedBundle);

      const imported = await runtime.importSessionFromCloud({
        spaceId: 'sp_p2',
        sessionId: 'ses_cloud_p2',
        dshHome: importHome,
      });
      assert.equal(imported.ok, true);
      assert.equal(imported.eventCount, 1);
      assert.ok(fs.existsSync(imported.sessionPath));
    } finally {
      await runtime.stop();
      await new Promise((resolve) => cloudServer.close(resolve));
    }
  }, { rmOptions: { maxRetries: 10, retryDelay: 50 } });
});

test('cloud-runtime defaults to https://whaleisle.net, migrates stale prefs, supports officialServerOrigin override, fails fast on unreachable OAuth, cancels pending flow, and sanitizes Chinese registration username', async () => {
  await withOwnedTempDir('wisle-cloud-ux-', async (tmpDir) => {
    const staleDir = path.join(tmpDir, 'stale-pref');
    fs.mkdirSync(staleDir, { recursive: true });
    fs.writeFileSync(
      path.join(staleDir, 'cloud-server.json'),
      JSON.stringify({ mode: 'official', serverOrigin: 'https://cloud.wisle.ai' }),
      'utf8',
    );

    let openExternalCount = 0;
    const staleRuntime = createCloudRuntime({
      userDataDir: staleDir,
      safeStorage: createFakeSafeStorage(),
      workspaceAuthority: createWorkspaceAuthority({ userDataDir: staleDir }),
      openExternal: async () => { openExternalCount += 1; return true; },
    });
    await staleRuntime.start();
    const migrated = staleRuntime.getState();
    assert.equal(migrated.serverMode, 'official');
    assert.equal(migrated.serverOrigin, 'https://whaleisle.net');
    assert.equal(migrated.officialAvailable, true);
    assert.equal(migrated.signInPending, false);
    await staleRuntime.stop();

    const emptySelfDir = path.join(tmpDir, 'empty-self-pref');
    fs.mkdirSync(emptySelfDir, { recursive: true });
    fs.writeFileSync(
      path.join(emptySelfDir, 'cloud-server.json'),
      JSON.stringify({ mode: 'self-hosted', serverOrigin: '' }),
      'utf8',
    );
    const emptySelfRuntime = createCloudRuntime({
      userDataDir: emptySelfDir,
      safeStorage: createFakeSafeStorage(),
      workspaceAuthority: createWorkspaceAuthority({ userDataDir: emptySelfDir }),
      openExternal: async () => true,
    });
    await emptySelfRuntime.start();
    assert.equal(emptySelfRuntime.getState().serverMode, 'official');
    assert.equal(emptySelfRuntime.getState().serverOrigin, 'https://whaleisle.net');
    await emptySelfRuntime.stop();

    const freshDir = path.join(tmpDir, 'fresh');
    fs.mkdirSync(freshDir, { recursive: true });
    /** @type {any} */
    let registeredBody = null;
    const probeServer = http.createServer(async (req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const raw = req.method === 'POST'
        ? /** @type {string} */ (await readBodyLimited(req, 1024 * 1024, { res }))
        : '';
      const body = raw ? JSON.parse(raw) : {};
      const ok = (/** @type {any} */ data, /** @type {number} */ status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data }));
      };
      if (parsed.pathname === '/api/v1/server-info') {
        return ok({ serverId: 'srv_ux', serverMode: 'self-hosted', serverName: 'UX Test Node', oauth: { enabled: false } });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/auth/register') {
        registeredBody = body;
        return ok({
          tokenType: 'Bearer',
          accessToken: 'jwt-cn-user',
          refreshToken: 'ref-cn-user',
          expiresInSec: 3600,
          user: { id: 'u_cn', email: body.email, username: body.username, displayName: body.displayName },
          defaultSpace: { id: 'sp_cn', name: 'Personal', role: 'owner' },
        }, 201);
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/devices/register') {
        return ok({ deviceId: body.deviceId || 'dev_cn', deviceSecret: 'sec_cn', serverId: 'srv_ux' }, 201);
      }
      res.writeHead(404).end();
    });
    await new Promise((resolve) => probeServer.listen(0, '127.0.0.1', resolve));
    const port = /** @type {import('node:net').AddressInfo} */ (probeServer.address()).port;
    const serverOrigin = `http://127.0.0.1:${port}`;

    // Find a closed port to test fast-fail unreachable probe
    const closedProbe = http.createServer();
    await new Promise((resolve) => closedProbe.listen(0, '127.0.0.1', resolve));
    const deadPort = /** @type {import('node:net').AddressInfo} */ (closedProbe.address()).port;
    await new Promise((resolve) => closedProbe.close(resolve));
    const deadOrigin = `http://127.0.0.1:${deadPort}`;

    const runtime = createCloudRuntime({
      userDataDir: freshDir,
      officialServerOrigin: '',
      safeStorage: createFakeSafeStorage(),
      workspaceAuthority: createWorkspaceAuthority({ userDataDir: freshDir }),
      openExternal: async () => { openExternalCount += 1; return true; },
      socketFactory: () => {
        const sock = new (require('node:events'))();
        /** @type {any} */ (sock).send = () => {};
        /** @type {any} */ (sock).close = () => {};
        setTimeout(() => sock.emit('open'), 1);
        return sock;
      },
    });
    await runtime.start();
    try {
      // Blank origin fails fast without calling openExternal
      await assert.rejects(() => runtime.signInOAuth({}), (/** @type {any} */ err) => err?.code === 'SERVER_ORIGIN_REQUIRED');
      assert.equal(openExternalCount, 0);

      // setServer({ verify: true }) fails fast on dead port
      await assert.rejects(
        () => runtime.setServer({ mode: 'self-hosted', serverOrigin: deadOrigin, verify: true }),
        (/** @type {any} */ err) => err?.code === 'SERVER_UNREACHABLE',
      );

      // signInOAuth fails fast before opening browser on unreachable server
      await assert.rejects(() => runtime.signInOAuth({ serverOrigin: deadOrigin }), (/** @type {any} */ err) => err?.code === 'SERVER_UNREACHABLE');
      assert.equal(openExternalCount, 0);

      // Verify reachable server & cancelSignIn works cleanly
      const verified = await runtime.setServer({ mode: 'self-hosted', serverOrigin, verify: true });
      assert.equal(verified.serverInfo?.serverName, 'UX Test Node');
      const cancelled = await runtime.cancelSignIn();
      assert.equal(cancelled.signInPending, false);
      assert.equal(runtime.getState().signInPending, false);

      // Chinese displayName registration produces valid ASCII username and keeps raw Chinese displayName
      const regRes = await runtime.signInPassword({
        email: '中文名@example.com',
        password: 'Password123!',
        displayName: '鲸屿用户',
        register: true,
        serverOrigin,
      });
      assert.equal(regRes.signedIn, true);
      assert.equal(regRes.user?.displayName, '鲸屿用户');
      assert.match(String(registeredBody?.username || ''), /^[a-zA-Z0-9._-]+$/);
      assert.equal(registeredBody?.displayName, '鲸屿用户');
    } finally {
      await runtime.stop();
      await new Promise((resolve) => probeServer.close(resolve));
    }
  }, { rmOptions: { maxRetries: 10, retryDelay: 50 } });
});
