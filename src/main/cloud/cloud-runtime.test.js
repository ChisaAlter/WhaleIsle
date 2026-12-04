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
    /** @type {Set<() => void>} */
    const socketWaiters = new Set();
    /**
     * @param {string} rpcId
     * @param {number} [timeoutMs]
     * @returns {Promise<any>}
     */
    const waitForRpcReply = (rpcId, timeoutMs = 3000) => {
      const existing = socketSent.find((m) => m.rpcId === rpcId);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          socketWaiters.delete(check);
          reject(new Error(`Timed out waiting for RPC reply: ${rpcId}`));
        }, timeoutMs);
        const check = () => {
          const found = socketSent.find((m) => m.rpcId === rpcId);
          if (!found) return;
          clearTimeout(timer);
          socketWaiters.delete(check);
          resolve(found);
        };
        socketWaiters.add(check);
      });
    };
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
        /** @type {any} */ (ws).send = (/** @type {string} */ raw) => {
          socketSent.push(JSON.parse(raw));
          for (const notify of socketWaiters) notify();
        };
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
      const [sgOkReply, sgDeniedReply] = await Promise.all([
        waitForRpcReply('rpc-sg-ok'),
        waitForRpcReply('rpc-sg-wrong-bot'),
      ]);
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
      assert.equal(billing.subscription, null);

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

test('cloud-runtime signOut emits signed-out state and drains proxy WebSocket before remote logout teardown', async () => {
  await withOwnedTempDir('wisle-cloud-signout-drain-', async (freshDir) => {
    /** @type {string[]} */
    const sequence = [];
    const server = http.createServer(async (req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const ok = (/** @type {any} */ data, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data }));
      };
      if (req.method === 'GET' && parsed.pathname === '/api/v1/server-info') {
        return ok({ serverId: 'srv_so', serverMode: 'self-hosted', displayName: 'SignOut Drain Node' });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/auth/login') {
        return ok({
          tokenType: 'Bearer',
          accessToken: 'jwt-so-user',
          refreshToken: 'ref-so-user',
          expiresInSec: 3600,
          user: { id: 'u_so', email: 'so@example.com', displayName: 'SignOut User' },
          defaultSpace: { id: 'sp_so', name: 'SO Space', role: 'owner' },
        });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/devices/register') {
        return ok({ deviceId: 'dev_so', deviceSecret: 'sec_so', serverId: 'srv_so' }, 201);
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/auth/logout') {
        sequence.push('http:logout');
        return ok({ loggedOut: true });
      }
      res.writeHead(404).end();
    });

    server.on('upgrade', (req, socket) => {
      if (!String(req.url || '').startsWith('/spaces/sp_so/api/remote.mux')) {
        socket.destroy();
        return;
      }
      const key = String(req.headers['sec-websocket-key'] || '');
      const accept = crypto
        .createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: wisle.v1\r\n\r\n`,
      );
      socket.on('data', (chunk) => {
        if ((chunk[0] & 0x0f) === 0x08) {
          socket.end(Buffer.from([0x88, 0x02, 0x03, 0xe8]));
        }
      });
      socket.once('error', () => {
        if (!socket.destroyed) socket.destroy();
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
    const serverOrigin = `http://127.0.0.1:${port}`;

    const runtime = createCloudRuntime({
      userDataDir: freshDir,
      officialServerOrigin: '',
      safeStorage: createFakeSafeStorage(),
      workspaceAuthority: createWorkspaceAuthority({ userDataDir: freshDir }),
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
      const signedIn = await runtime.signInPassword({
        email: 'so@example.com',
        password: 'Password123!',
        serverOrigin,
      });
      assert.equal(signedIn.signedIn, true);
      assert.ok(signedIn.proxyBaseUrl);

      const wsUrl = `${signedIn.proxyBaseUrl.replace(/^http:/, 'ws:')}/sp_so/spaces/sp_so/api/remote.mux`;
      /** @type {unknown[]} */
      const wsErrors = [];
      let wsCloseInfo = null;
      const ws = new WebSocket(wsUrl, ['wisle.v1']);
      const wsClosedPromise = new Promise((resolve) => {
        ws.addEventListener('error', (err) => wsErrors.push(err));
        ws.addEventListener('close', (evt) => {
          wsCloseInfo = { code: evt.code, wasClean: evt.wasClean };
          sequence.push(`ws:closed:${evt.code}:${evt.wasClean}`);
          resolve(undefined);
        });
      });
      await new Promise((resolve, reject) => {
        ws.addEventListener('open', () => resolve(undefined), { once: true });
        ws.addEventListener('error', reject, { once: true });
      });

      const unsub = runtime.onStateChanged((st) => {
        if (!st.signedIn) {
          sequence.push(`state:signedOut:${st.proxyBaseUrl === null}`);
          if (ws.readyState === WebSocket.OPEN) {
            ws.close(1000, 'detachMux');
          }
        }
      });

      const signedOut = await runtime.signOut();
      unsub();
      await wsClosedPromise;

      assert.equal(signedOut.signedIn, false);
      assert.equal(signedOut.proxyBaseUrl, null);
      assert.equal(wsErrors.length, 0);
      assert.deepEqual(wsCloseInfo, { code: 1000, wasClean: true });
      const idxState = sequence.indexOf('state:signedOut:true');
      const idxWs = sequence.indexOf('ws:closed:1000:true');
      const idxLogout = sequence.indexOf('http:logout');
      assert.ok(idxState >= 0, `Expected signedOut event, got ${JSON.stringify(sequence)}`);
      assert.ok(idxWs > idxState, `Expected ws close after signedOut event, got ${JSON.stringify(sequence)}`);
      assert.ok(idxLogout > idxWs, `Expected remote logout after ws drain, got ${JSON.stringify(sequence)}`);
    } finally {
      await runtime.stop();
      await new Promise((resolve) => server.close(resolve));
    }
  }, { rmOptions: { maxRetries: 10, retryDelay: 50 } });
});

test('cloud-runtime subscription system normalizes billing subscription, redeems codes, and updates space sandboxMachineSize', async () => {
  await withOwnedTempDir('wisle-cloud-sub-', async (tmpDir) => {
    let activeSubscription = {
      subscriptionId: 'sub_free',
      ownerUserId: 'u_sub',
      planId: 'free',
      planName: 'Free',
      status: 'active',
      billingCycle: 'monthly',
      source: 'default',
      includedComputeMinutes: 0,
      usedComputeMinutes: 0,
      remainingComputeMinutes: 0,
      currentPeriodStartMs: null,
      currentPeriodEndMs: null,
      activeSandboxes: 0,
      maxConcurrentSandboxes: 0,
      allowedMachineSizes: [],
      defaultMachineSize: null,
      sandboxDiskGb: 0,
      bundleStorageGb: 0,
      allowCloudSandbox: false,
      allowHandoff: false,
      allowBundleSync: false,
      maxSyncedCredentials: 10,
      enforcementEnabled: true,
    };
    let spaces = [
      {
        id: 'sp_sub',
        name: 'Sub Workspace',
        ownerUserId: 'u_sub',
        role: 'owner',
        sandboxMachineSize: 's_1c2g',
        sandboxMachineSizeExplicit: false,
        sandboxConfigAllowed: false,
      },
      { id: 'sp_legacy', name: 'Legacy Space', role: 'member' },
    ];
    /** @type {any[]} */
    const apiRequests = [];
    /** @type {(() => void) | null} */
    let releaseDelayedSandboxPatch = null;
    /** @type {'arm' | (() => void) | null} */
    let holdNextAuthMe = null;
    /** @type {any[] | null} */
    let holdNextAuthMeSpaces = null;
    let failNextDevices = false;

    const cloudServer = http.createServer(async (req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const raw = req.method === 'POST' || req.method === 'PATCH'
        ? /** @type {string} */ (await readBodyLimited(req, 1024 * 1024, { res }))
        : '';
      const body = raw ? JSON.parse(raw) : {};
      apiRequests.push({ method: req.method, path: parsed.pathname, body });
      const ok = (/** @type {any} */ data, /** @type {number} */ status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data }));
      };

      if (req.method === 'GET' && parsed.pathname === '/api/v1/server-info') {
        return ok({ serverId: 'srv_sub', serverMode: 'official' });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/auth/login') {
        return ok({
          tokenType: 'Bearer',
          accessToken: 'jwt-sub',
          refreshToken: 'ref-sub',
          expiresInSec: 3600,
          user: { id: 'u_sub', email: 'sub@example.com', displayName: 'Sub User' },
          spaces,
          defaultSpace: spaces[0],
        });
      }
      if (req.method === 'GET' && parsed.pathname === '/api/v1/auth/me') {
        if (holdNextAuthMe === 'arm') {
          const overrideSpaces = holdNextAuthMeSpaces;
          holdNextAuthMeSpaces = null;
          await new Promise((resolve) => {
            holdNextAuthMe = resolve;
          });
          if (overrideSpaces) {
            return ok({
              user: { id: 'u_sub', email: 'sub@example.com', displayName: 'Sub User' },
              spaces: overrideSpaces,
              activeSpace: overrideSpaces[0],
            });
          }
        }
        return ok({
          user: { id: 'u_sub', email: 'sub@example.com', displayName: 'Sub User' },
          spaces,
          activeSpace: spaces[0],
        });
      }
      if (req.method === 'GET' && parsed.pathname === '/api/v1/devices') {
        if (failNextDevices) {
          failNextDevices = false;
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: { code: 'DEVICES_DOWN', message: 'Devices temporarily unavailable' } }));
          return;
        }
        return ok({ items: [] });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/devices/register') {
        return ok({ deviceId: body.deviceId || 'dev_sub', deviceSecret: 'sec_sub', serverId: 'srv_sub' }, 201);
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/auth/logout') {
        return ok({ loggedOut: true });
      }
      if (req.method === 'GET' && parsed.pathname === '/api/v1/billing/account') {
        return ok({
          accountId: 'acc_sub',
          balanceCents: 990,
          currency: 'USD',
          quotaLimitCents: null,
          usedThisPeriodCents: 0,
          status: 'active',
          subscription: activeSubscription,
        });
      }
      if (req.method === 'GET' && parsed.pathname === '/api/v1/billing/ledger') {
        return ok({ items: [], total: 0, limit: 20, offset: 0 });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/billing/redeem') {
        if (body.code === 'BAD-CODE') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: { code: 'REDEMPTION_CODE_INVALID', message: 'Invalid redemption code' } }));
          return;
        }
        if (body.code === 'EMPTY-200') {
          return ok({});
        }
        if (body.code === 'MISSING-REDEMPTION') {
          return ok({ subscription: { subscriptionId: 'sub_1', planId: 'pro' } });
        }
        if (body.code === 'MISSING-SUBSCRIPTION-ID') {
          return ok({ subscription: { planId: 'pro' }, redemption: { id: 'red_1', planId: 'pro' } });
        }
        if (body.code === 'MISSING-REDEMPTION-ID') {
          return ok({ subscription: { subscriptionId: 'sub_1', planId: 'pro' }, redemption: { planId: 'pro' } });
        }
        if (body.code === 'INVALID-RED-PLAN') {
          return ok({ subscription: { subscriptionId: 'sub_1', planId: 'pro' }, redemption: { id: 'red_1', planId: 'free', action: 'activate' } });
        }
        if (body.code === 'MISMATCHED-PLAN') {
          return ok({ subscription: { subscriptionId: 'sub_1', planId: 'free' }, redemption: { id: 'red_1', planId: 'max', action: 'upgrade' } });
        }
        if (body.code === 'INVALID-ACTION') {
          return ok({ subscription: { subscriptionId: 'sub_1', planId: 'pro' }, redemption: { id: 'red_1', planId: 'pro', action: 'grant' } });
        }
        if (body.code === 'STRING-BOOL-FLAG') {
          return ok({ subscription: { subscriptionId: 'sub_1', planId: 'pro', allowCloudSandbox: 'true' }, redemption: { id: 'red_1', planId: 'pro', action: 'activate' } });
        }
        if (body.code === 'NEGATIVE-MINUTES') {
          return ok({ subscription: { subscriptionId: 'sub_1', planId: 'pro', remainingComputeMinutes: -5 }, redemption: { id: 'red_1', planId: 'pro', action: 'activate' } });
        }
        if (body.code === 'STRING-MINUTES') {
          return ok({ subscription: { subscriptionId: 'sub_1', planId: 'pro', includedComputeMinutes: '18000' }, redemption: { id: 'red_1', planId: 'pro', action: 'activate', grantedMinutes: 18000, durationDays: 30 } });
        }
        if (body.code === 'TRIMMED-PLAN') {
          return ok({
            subscription: { ...activeSubscription, planId: ' PRO ' },
            redemption: { id: 'red_1', planId: ' PRO ', action: 'activate', grantedMinutes: 18000, durationDays: 30 },
          });
        }
        if (body.code === 'MIXED-CASE-ACTION') {
          return ok({
            subscription: { ...activeSubscription, planId: 'pro' },
            redemption: { id: 'red_1', planId: 'pro', action: 'Activate', grantedMinutes: 18000, durationDays: 30 },
          });
        }
        if (body.code === 'STRING-GRANTED-MINUTES') {
          return ok({
            subscription: { ...activeSubscription, planId: 'pro' },
            redemption: { id: 'red_1', planId: 'pro', action: 'activate', grantedMinutes: '18000', durationDays: 30 },
          });
        }
        if (body.code === 'ZERO-DURATION-DAYS') {
          return ok({
            subscription: { ...activeSubscription, planId: 'pro' },
            redemption: { id: 'red_1', planId: 'pro', action: 'activate', grantedMinutes: 18000, durationDays: 0 },
          });
        }
        if (body.code === 'MISSING-ENFORCEMENT-BOOL') {
          const { enforcementEnabled: _omit, ...withoutBool } = activeSubscription;
          return ok({
            subscription: { ...withoutBool, planId: 'pro' },
            redemption: { id: 'red_1', planId: 'pro', action: 'activate', grantedMinutes: 18000, durationDays: 30 },
          });
        }
        if (body.code === 'MISSING-USED-MINUTES') {
          const { usedComputeMinutes: _omit, ...withoutMin } = activeSubscription;
          return ok({
            subscription: { ...withoutMin, planId: 'pro' },
            redemption: { id: 'red_1', planId: 'pro', action: 'activate', grantedMinutes: 18000, durationDays: 30 },
          });
        }
        if (body.code === 'WHITESPACE-SUB-ID') {
          return ok({
            subscription: { ...activeSubscription, subscriptionId: ' sub_1 ', planId: 'pro' },
            redemption: { id: 'red_1', planId: 'pro', action: 'activate', grantedMinutes: 18000, durationDays: 30 },
          });
        }
        if (body.code === 'WHITESPACE-RED-ID') {
          return ok({
            subscription: { ...activeSubscription, planId: 'pro' },
            redemption: { id: ' red_1 ', planId: 'pro', action: 'activate', grantedMinutes: 18000, durationDays: 30 },
          });
        }
        spaces = spaces.map((sp) => (sp.id === 'sp_sub' ? { ...sp, sandboxConfigAllowed: true } : sp));
        activeSubscription = {
          ...activeSubscription,
          subscriptionId: 'sub_pro',
          planId: 'pro',
          planName: 'Pro',
          source: 'redemption',
          includedComputeMinutes: 18000,
          usedComputeMinutes: 0,
          remainingComputeMinutes: 18000,
          currentPeriodStartMs: 1700000000000,
          currentPeriodEndMs: 1702592000000,
          maxConcurrentSandboxes: 1,
          allowedMachineSizes: ['s_1c2g', 'm_2c4g'],
          defaultMachineSize: 's_1c2g',
          sandboxDiskGb: 20,
          bundleStorageGb: 5,
          allowCloudSandbox: true,
          allowHandoff: true,
          allowBundleSync: true,
          maxSyncedCredentials: 100,
        };
        return ok({
          subscription: activeSubscription,
          redemption: {
            id: 'red_1',
            code: body.code,
            planId: 'pro',
            action: 'activate',
            grantedMinutes: 18000,
            durationDays: 30,
          },
        });
      }
      if (req.method === 'PATCH' && parsed.pathname === '/api/v1/spaces/sp_sub/sandbox-config') {
        if (req.headers['x-test-empty'] === '1') {
          return ok({});
        }
        if (spaces[0].sandboxMachineSize === 'trigger-invalid-200') {
          return ok({});
        }
        if (spaces[0].sandboxMachineSize === 'trigger-wrong-id') {
          return ok({ id: 'sp_other', sandboxMachineSize: body.machineSize, sandboxMachineSizeExplicit: true, sandboxConfigAllowed: true, ownerUserId: 'u_sub' });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-array-size') {
          return ok({ id: 'sp_sub', sandboxMachineSize: [body.machineSize], sandboxMachineSizeExplicit: true, sandboxConfigAllowed: true, ownerUserId: 'u_sub' });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-whitespace-size') {
          return ok({ id: 'sp_sub', sandboxMachineSize: ` ${body.machineSize} `, sandboxMachineSizeExplicit: true, sandboxConfigAllowed: true, ownerUserId: 'u_sub' });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-string-allowed') {
          return ok({ id: 'sp_sub', sandboxMachineSize: body.machineSize, sandboxMachineSizeExplicit: true, sandboxConfigAllowed: 'true', ownerUserId: 'u_sub' });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-string-explicit') {
          return ok({ id: 'sp_sub', sandboxMachineSize: body.machineSize, sandboxMachineSizeExplicit: 'false', sandboxConfigAllowed: true, ownerUserId: 'u_sub' });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-bad-owner') {
          return ok({ id: 'sp_sub', sandboxMachineSize: body.machineSize, sandboxMachineSizeExplicit: true, sandboxConfigAllowed: true, ownerUserId: 123 });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-missing-explicit') {
          return ok({ id: 'sp_sub', sandboxMachineSize: body.machineSize, sandboxConfigAllowed: true, ownerUserId: 'u_sub' });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-missing-allowed') {
          return ok({ id: 'sp_sub', sandboxMachineSize: body.machineSize, sandboxMachineSizeExplicit: true, ownerUserId: 'u_sub' });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-missing-owner') {
          return ok({ id: 'sp_sub', sandboxMachineSize: body.machineSize, sandboxMachineSizeExplicit: true, sandboxConfigAllowed: true });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-null-allowed') {
          return ok({ id: 'sp_sub', sandboxMachineSize: body.machineSize, sandboxMachineSizeExplicit: true, sandboxConfigAllowed: null, ownerUserId: null });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-malformed-space-wrap') {
          return ok({ id: 'sp_sub', sandboxMachineSize: body.machineSize, sandboxMachineSizeExplicit: true, sandboxConfigAllowed: true, ownerUserId: 'u_sub', space: 'bad' });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-whitespace-owner') {
          return ok({ id: 'sp_sub', sandboxMachineSize: body.machineSize, sandboxMachineSizeExplicit: true, sandboxConfigAllowed: true, ownerUserId: ' usr_a ' });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-null-owner-ok') {
          return ok({ id: 'sp_sub', sandboxMachineSize: body.machineSize, sandboxMachineSizeExplicit: true, sandboxConfigAllowed: true, ownerUserId: null });
        }
        if (spaces[0].sandboxMachineSize === 'trigger-delay') {
          await new Promise((resolve) => { releaseDelayedSandboxPatch = resolve; });
        }
        spaces = spaces.map((sp) => (sp.id === 'sp_sub'
          ? { ...sp, sandboxMachineSize: body.machineSize, sandboxMachineSizeExplicit: true }
          : sp));
        return ok(spaces[0]);
      }
      res.writeHead(404).end();
    });

    await new Promise((resolve) => cloudServer.listen(0, '127.0.0.1', resolve));
    const port = /** @type {import('node:net').AddressInfo} */ (cloudServer.address()).port;
    const serverOrigin = `http://127.0.0.1:${port}`;

    const runtime = createCloudRuntime({
      userDataDir: tmpDir,
      officialServerOrigin: serverOrigin,
      safeStorage: createFakeSafeStorage(),
      workspaceAuthority: createWorkspaceAuthority({ userDataDir: tmpDir }),
    });
    /** @type {any[]} */
    const stateEvents = [];
    const unsub = runtime.onStateChanged((snap) => stateEvents.push(snap));

    try {
      await runtime.start();
      const signedIn = await runtime.signInPassword({ email: 'sub@example.com', password: 'pw', serverOrigin });
      assert.equal(signedIn.spaces.length, 2);
      assert.equal(signedIn.spaces[0].sandboxMachineSize, 's_1c2g');
      assert.equal(signedIn.spaces[0].sandboxConfigAllowed, false);
      assert.equal(signedIn.spaces[1].sandboxMachineSize, 's_1c2g');
      assert.equal(signedIn.spaces[1].sandboxConfigAllowed, null);

      const initialBill = await runtime.getBillingSummary({ spaceId: 'sp_sub' });
      assert.equal(initialBill.subscription?.planId, 'free');
      assert.equal(initialBill.subscription?.enforcementEnabled, true);
      assert.equal(initialBill.subscription?.includedComputeMinutes, 0);

      await assert.rejects(
        () => runtime.redeemSubscriptionCode({ code: 'bad-code', spaceId: 'sp_sub' }),
        (/** @type {any} */ err) => err?.code === 'REDEMPTION_CODE_INVALID',
      );
      assert.equal(apiRequests.at(-1)?.body.code, 'BAD-CODE');

      // P2-5: HTTP 200 missing/empty/partial/type-invalid receipt must throw INVALID_RESPONSE
      for (const badCode of [
        'empty-200',
        'missing-redemption',
        'missing-subscription-id',
        'missing-redemption-id',
        'invalid-red-plan',
        'mismatched-plan',
        'invalid-action',
        'string-bool-flag',
        'negative-minutes',
        'string-minutes',
        'trimmed-plan',
        'mixed-case-action',
        'string-granted-minutes',
        'zero-duration-days',
        'missing-enforcement-bool',
        'missing-used-minutes',
        'whitespace-sub-id',
        'whitespace-red-id',
      ]) {
        await assert.rejects(
          () => runtime.redeemSubscriptionCode({ code: badCode }),
          (/** @type {any} */ err) => err?.code === 'INVALID_RESPONSE',
        );
      }

      // P2-2: Start an older listDevices /auth/me (seeing Free sandboxConfigAllowed: false), redeem Pro first, then release stale /auth/me
      holdNextAuthMe = 'arm';
      holdNextAuthMeSpaces = JSON.parse(JSON.stringify(spaces));
      const stalePreRedeemDevicesPromise = runtime.listDevices();
      while (typeof holdNextAuthMe !== 'function') {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      const releaseStalePreRedeemMe = holdNextAuthMe;
      holdNextAuthMe = null;

      // P2-4 & P2-3: omitting spaceId preserves personal redemption semantics and refreshes spaces/sandboxConfigAllowed
      const redeemed = await runtime.redeemSubscriptionCode({ code: ' wisle-pro-2026 ' });
      assert.equal(redeemed.ok, true);
      assert.equal(redeemed.subscription?.planId, 'pro');
      assert.equal(redeemed.subscription?.remainingComputeMinutes, 18000);
      assert.equal(redeemed.redemption?.id, 'red_1');
      const redeemReq = apiRequests.filter((r) => r.path === '/api/v1/billing/redeem').at(-1);
      assert.equal(redeemReq?.body.code, 'WISLE-PRO-2026');
      assert.equal('spaceId' in (redeemReq?.body || {}), false);
      assert.equal(runtime.getState().spaces[0].sandboxConfigAllowed, true);
      assert.equal(stateEvents.at(-1)?.spaces[0].sandboxConfigAllowed, true);

      // Delayed pre-redeem listDevices /auth/me MUST NOT overwrite newer redeemed spaces due to profileSyncSeq
      releaseStalePreRedeemMe();
      await stalePreRedeemDevicesPromise;
      assert.equal(runtime.getState().spaces[0].sandboxConfigAllowed, true);

      // listDevices also syncs updated space fields & emits stateChanged when spaces change
      spaces = spaces.map((sp) => (sp.id === 'sp_legacy' ? { ...sp, sandboxConfigAllowed: false } : sp));
      await runtime.listDevices();
      assert.equal(runtime.getState().spaces[1].sandboxConfigAllowed, false);

      // P2-2 decoupled listDevices: devices endpoint failure still preserves /auth/me spaces sync & throws original error
      spaces = spaces.map((sp) => (sp.id === 'sp_legacy' ? { ...sp, sandboxConfigAllowed: true } : sp));
      failNextDevices = true;
      await assert.rejects(
        () => runtime.listDevices(),
        (/** @type {any} */ err) => err?.code === 'DEVICES_DOWN',
      );
      assert.equal(runtime.getState().spaces[1].sandboxConfigAllowed, true);

      const afterBill = await runtime.getBillingSummary({ spaceId: 'sp_sub' });
      assert.equal(afterBill.subscription?.planId, 'pro');
      assert.equal(afterBill.subscription?.maxConcurrentSandboxes, 1);

      await assert.rejects(
        () => runtime.setSpaceSandboxConfig({ spaceId: 'sp_sub', machineSize: /** @type {any} */ ('xl_8c16g') }),
        (/** @type {any} */ err) => err?.code === 'VALIDATION_ERROR',
      );

      // P2-5: invalid HTTP 200 sandbox-config receipt rejects with INVALID_RESPONSE without updating spaces
      const eventsBeforeBadPatch = stateEvents.length;
      for (const badMarker of [
        'trigger-invalid-200',
        'trigger-wrong-id',
        'trigger-array-size',
        'trigger-whitespace-size',
        'trigger-string-allowed',
        'trigger-string-explicit',
        'trigger-bad-owner',
        'trigger-missing-explicit',
        'trigger-missing-allowed',
        'trigger-missing-owner',
        'trigger-null-allowed',
        'trigger-malformed-space-wrap',
        'trigger-whitespace-owner',
      ]) {
        spaces[0].sandboxMachineSize = badMarker;
        await assert.rejects(
          () => runtime.setSpaceSandboxConfig({ spaceId: 'sp_sub', machineSize: 'm_2c4g' }),
          (/** @type {any} */ err) => err?.code === 'INVALID_RESPONSE',
        );
      }
      assert.equal(stateEvents.length, eventsBeforeBadPatch);
      assert.equal(runtime.getState().spaces[0].sandboxMachineSize, 's_1c2g');

      // Explicit ownerUserId: null remains valid while non-null IDs forbid surrounding whitespace
      spaces[0].sandboxMachineSize = 'trigger-null-owner-ok';
      const nullOwnerRes = await runtime.setSpaceSandboxConfig({ spaceId: 'sp_sub', machineSize: 's_1c2g' });
      assert.equal(nullOwnerRes.ok, true);
      assert.equal(nullOwnerRes.space.ownerUserId, null);

      spaces[0].sandboxMachineSize = 's_1c2g';
      const updatedSpace = await runtime.setSpaceSandboxConfig({ spaceId: 'sp_sub', machineSize: 'm_2c4g' });
      assert.equal(updatedSpace.ok, true);
      assert.equal(updatedSpace.sandboxMachineSize, 'm_2c4g');
      assert.equal(runtime.getState().spaces[0].sandboxMachineSize, 'm_2c4g');
      assert.equal(stateEvents.at(-1)?.spaces[0].sandboxMachineSize, 'm_2c4g');

      // P1-1 & P1-2: stale in-flight sandbox-config AND delayed listDevices /auth/me completing after signOut
      holdNextAuthMe = 'arm';
      const slowDevicesPromise = runtime.listDevices();
      while (typeof holdNextAuthMe !== 'function') {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      const releaseMe = holdNextAuthMe;
      holdNextAuthMe = null;
      spaces[0].sandboxMachineSize = 'trigger-delay';
      const delayedPatchPromise = runtime.setSpaceSandboxConfig({ spaceId: 'sp_sub', machineSize: 's_1c2g' });
      while (!releaseDelayedSandboxPatch) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await runtime.signOut();
      const eventsAfterSignOut = stateEvents.length;
      releaseMe();
      await slowDevicesPromise;
      releaseDelayedSandboxPatch();
      await assert.rejects(
        () => delayedPatchPromise,
        (/** @type {any} */ err) => err?.code === 'CLOUD_SESSION_CHANGED',
      );
      assert.equal(runtime.getState().signedIn, false);
      assert.equal(runtime.getState().spaces.length, 0);
      assert.equal(stateEvents.length, eventsAfterSignOut);
    } finally {
      unsub();
      await runtime.stop();
      await new Promise((resolve) => cloudServer.close(resolve));
    }
  }, { rmOptions: { maxRetries: 10, retryDelay: 50 } });
});

test('cloud-runtime enforces auth attempt generation across password override, /me, /server-info preflight, and external OAuth', async () => {
  await withOwnedTempDir('wisle-cloud-oauth-token-', async (tmpDir) => {
    /** @type {(() => void) | null} */
    let releaseServerInfoA = null;
    /** @type {(() => void) | null} */
    let resolveServerInfoHitA = null;
    const serverInfoHitA = new Promise((resolve) => { resolveServerInfoHitA = () => resolve(undefined); });
    let gateServerInfoA = false;

    /** @type {(() => void) | null} */
    let releaseMeA = null;
    /** @type {(() => void) | null} */
    let resolveMeHitA = null;
    const meHitA = new Promise((resolve) => { resolveMeHitA = () => resolve(undefined); });
    let gateMeA = false;

    const serverA = http.createServer(async (req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const ok = (/** @type {any} */ data) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data }));
      };
      if (req.method === 'GET' && parsed.pathname === '/api/v1/server-info') {
        if (gateServerInfoA) {
          resolveServerInfoHitA?.();
          await new Promise((resolve) => { releaseServerInfoA = () => resolve(undefined); });
        }
        return ok({ serverId: 'srv_a', serverMode: 'self-hosted', displayName: 'Node A', oauth: { enabled: true } });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/auth/oauth/token') {
        return ok({ tokenType: 'Bearer', accessToken: 'jwt-a', expiresInSec: 3600 });
      }
      if (req.method === 'GET' && parsed.pathname === '/api/v1/auth/me') {
        if (gateMeA) {
          resolveMeHitA?.();
          await new Promise((resolve) => { releaseMeA = () => resolve(undefined); });
        }
        return ok({ user: { id: 'u_a', email: 'a@example.com' }, spaces: [{ id: 'sp_a', name: 'Space A' }] });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/devices/register') {
        return ok({ deviceId: 'dev_a', deviceSecret: 'sec_a', serverId: 'srv_a' });
      }
      res.writeHead(404).end();
    });

    const serverB = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const ok = (/** @type {any} */ data) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data }));
      };
      if (req.method === 'GET' && parsed.pathname === '/api/v1/server-info') {
        return ok({ serverId: 'srv_b', serverMode: 'self-hosted', displayName: 'Node B', oauth: { enabled: true } });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/auth/login') {
        return ok({
          tokenType: 'Bearer',
          accessToken: 'jwt-b',
          refreshToken: 'ref-b',
          expiresInSec: 3600,
          user: { id: 'u_b', email: 'b@example.com' },
          defaultSpace: { id: 'sp_b', name: 'Space B', role: 'owner' },
        });
      }
      if (req.method === 'POST' && parsed.pathname === '/api/v1/devices/register') {
        return ok({ deviceId: 'dev_b', deviceSecret: 'sec_b', serverId: 'srv_b' });
      }
      res.writeHead(404).end();
    });

    await new Promise((resolve) => serverA.listen(0, '127.0.0.1', resolve));
    await new Promise((resolve) => serverB.listen(0, '127.0.0.1', resolve));
    const originA = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (serverA.address()).port}`;
    const originB = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (serverB.address()).port}`;

    let openCount = 0;
    let completeNextOpen = false;
    /** @type {string | null} */
    let lastOpenedUrl = null;
    const runtime = createCloudRuntime({
      userDataDir: tmpDir,
      officialServerOrigin: originA,
      safeStorage: createFakeSafeStorage(),
      workspaceAuthority: createWorkspaceAuthority({ userDataDir: tmpDir }),
      openExternal: async (url) => {
        openCount += 1;
        lastOpenedUrl = url;
        if (completeNextOpen) {
          completeNextOpen = false;
          const parsed = new URL(url);
          const cb = new URL(parsed.searchParams.get('redirect_uri') || '');
          cb.searchParams.set('code', 'oauth-code-a');
          cb.searchParams.set('state', parsed.searchParams.get('state') || '');
          void fetch(cb.toString()).catch(() => undefined);
        }
        return true;
      },
      webSocketFactory: () => {
        const sock = new (require('node:events'))();
        /** @type {any} */ (sock).send = () => {};
        /** @type {any} */ (sock).close = () => {};
        setTimeout(() => sock.emit('open'), 1);
        return sock;
      },
    });
    await runtime.start();
    try {
      const waitForPending = async (/** @type {string} */ expectedUrlPart) => {
        const deadline = Date.now() + 2000;
        while (Date.now() < deadline) {
          const st = runtime.getState();
          if (st.signInPending && typeof st.authorizeUrl === 'string' && st.authorizeUrl.includes(expectedUrlPart)) {
            return st;
          }
          await new Promise((r) => setTimeout(r, 5));
        }
        throw new Error(`Timed out waiting for signInPending (${expectedUrlPart}), state=${JSON.stringify(runtime.getState())}`);
      };

      // 1) Switching server during /server-info preflight aborts stale OAuth before openExternal runs.
      gateServerInfoA = true;
      const preflightSignIn = runtime.signInOAuth({ serverOrigin: originA });
      preflightSignIn.catch(() => undefined);
      await serverInfoHitA;
      assert.equal(openCount, 0);
      await runtime.setServer({ mode: 'self-hosted', serverOrigin: originB, verify: true });
      gateServerInfoA = false;
      releaseServerInfoA?.();
      await assert.rejects(() => preflightSignIn, (/** @type {any} */ err) => err?.code === 'OAUTH_CANCELLED');
      assert.equal(openCount, 0);
      assert.equal(runtime.getState().serverOrigin, originB);

      // 2) Switching server while /me is still pending keeps signInPending true until commit and discards late A profile.
      gateMeA = true;
      completeNextOpen = true;
      const meRaceSignIn = runtime.signInOAuth({ serverOrigin: originA });
      meRaceSignIn.catch(() => undefined);
      await meHitA;
      assert.equal(runtime.getState().signInPending, true);
      assert.equal(runtime.getState().signedIn, false);
      await runtime.setServer({ mode: 'self-hosted', serverOrigin: originB, verify: true });
      assert.equal(runtime.getState().signInPending, false);
      gateMeA = false;
      releaseMeA?.();
      await assert.rejects(() => meRaceSignIn, (/** @type {any} */ err) => err?.code === 'OAUTH_CANCELLED');
      assert.equal(runtime.getState().signedIn, false);
      assert.equal(runtime.getState().user, null);
      assert.equal(runtime.getState().serverOrigin, originB);

      // 3) Submitting password sign-in on B while A OAuth waits supersedes A and rejects late callback.
      const pendingOAuthA = runtime.signInOAuth({ serverOrigin: originA });
      pendingOAuthA.catch(() => undefined);
      await waitForPending('/auth/authorize');
      const staleAuthUrl = new URL(lastOpenedUrl || '');
      const pwSignedIn = await runtime.signInPassword({
        email: 'b@example.com',
        password: 'Password123!',
        serverOrigin: originB,
      });
      assert.equal(pwSignedIn.signedIn, true);
      assert.equal(pwSignedIn.user?.id, 'u_b');
      assert.equal(pwSignedIn.serverOrigin, originB);
      assert.equal(pwSignedIn.signInPending, false);
      await assert.rejects(() => pendingOAuthA, (/** @type {any} */ err) => err?.code === 'OAUTH_CANCELLED');

      const staleCb = new URL(staleAuthUrl.searchParams.get('redirect_uri') || '');
      staleCb.searchParams.set('code', 'stale-code-a');
      staleCb.searchParams.set('state', staleAuthUrl.searchParams.get('state') || '');
      await fetch(staleCb.toString()).catch(() => undefined);
      assert.equal(runtime.getState().user?.id, 'u_b');
      assert.equal(runtime.getState().serverOrigin, originB);

      await runtime.signOut();

      // 4) External OAuth enters signInPending with authorizeUrl and cancels cleanly.
      const extSignIn = runtime.signInExternalOAuth({ provider: 'github', serverOrigin: originA });
      extSignIn.catch(() => undefined);
      const extState = await waitForPending('/api/v1/auth/external/github/start');
      assert.equal(extState.signInPending, true);
      const extCancelled = await runtime.cancelSignIn();
      assert.equal(extCancelled.signInPending, false);
      assert.equal(extCancelled.authorizeUrl, null);
      await assert.rejects(() => extSignIn, (/** @type {any} */ err) => err?.code === 'OAUTH_CANCELLED');
    } finally {
      releaseServerInfoA?.();
      releaseMeA?.();
      await runtime.stop();
      await new Promise((resolve) => serverA.close(resolve));
      await new Promise((resolve) => serverB.close(resolve));
    }
  }, { rmOptions: { maxRetries: 10, retryDelay: 50 } });
});
