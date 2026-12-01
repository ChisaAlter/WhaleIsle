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
