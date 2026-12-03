'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { withOwnedTempDir } = require('../../shared/fs-safe');
const { createWorkspaceAuthority } = require('../workspace-authority');
const { createCloudDeviceStore, DEVICE_STATES } = require('./device-store');
const { createDeviceTrustManager } = require('./device-trust');
const { createTunnelDispatcher } = require('./tunnel-dispatch');
const { createTunnelClient } = require('./tunnel-client');

function createMockSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (/** @type {string} */ s) => Buffer.from(s, 'utf8'),
    decryptString: (/** @type {Buffer} */ b) => b.toString('utf8'),
  };
}

class FakeWebSocket extends EventEmitter {
  /** @param {string} url @param {any} wsOptions */
  constructor(url, wsOptions) {
    super();
    this.url = url;
    this.wsOptions = wsOptions;
    this.readyState = 0;
    /** @type {any[]} */
    this.sent = [];
  }

  openNow() {
    this.readyState = 1;
    this.emit('open');
  }

  /** @param {string} raw */
  send(raw) {
    this.sent.push(JSON.parse(raw));
  }

  /** @param {any} obj */
  receiveFromServer(obj) {
    this.emit('message', JSON.stringify(obj));
  }

  /** @param {number} code @param {string} reason */
  close(code = 1000, reason = '') {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close', code, Buffer.from(reason, 'utf8'));
  }
}

test('tunnel dispatcher enforces deviceTrust gate, workspace-authority, audit redaction, fs/ports/dev_loop, and shellWork', async () => {
  await withOwnedTempDir('wisle-tunnel-dispatch-', async (tmpDir) => {
    const userDataDir = path.join(tmpDir, 'userdata');
    const workspaceDir = path.join(tmpDir, 'repo');
    const outsideDir = path.join(tmpDir, 'outside');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(workspaceDir, 'hello.txt'), 'hello-wisle', 'utf8');
    fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'nope', 'utf8');

    const safeStorage = createMockSafeStorage();
    const authority = createWorkspaceAuthority({ workspace: workspaceDir });
    const deviceTrust = createDeviceTrustManager({
      userDataDir,
      safeStorage,
      workspaceAuthority: authority,
      confirmNative: async () => true,
    });
    deviceTrust.ensureInitialized();

    /** @type {any[]} */
    const audits = [];
    /** @type {any[][]} */
    const taskSnapshots = [];
    const dispatcher = createTunnelDispatcher({
      deviceTrust,
      workspaceAuthority: authority,
      auditLog: (entry) => audits.push(entry),
      onTasksChanged: (tasks) => taskSnapshots.push(tasks),
    });

    try {
      // 1. Read-only allowed with secret redaction in audit logs.
      const readRes = await dispatcher.dispatch({
        rpcId: 'rpc-read-1',
        spaceId: 'sp_1',
        method: 'fs.read',
        params: {
          workspacePath: workspaceDir,
          targetPath: 'hello.txt',
          accessToken: 'super-secret-jwt-value',
        },
      });
      assert.equal(readRes.content, 'hello-wisle');
      assert.ok(audits.some((e) => e.rpcId === 'rpc-read-1' && e.params?.accessToken === '[REDACTED]'));

      // 2. Outside workspace blocked by deviceTrust + workspace-authority.
      await assert.rejects(
        () => dispatcher.dispatch({
          rpcId: 'rpc-escape',
          spaceId: 'sp_1',
          method: 'fs.read',
          params: { workspacePath: outsideDir, targetPath: 'secret.txt' },
        }),
        { code: 'DEVICE_TRUST_DENIED' },
      );

      // 3. Run-tier blocked until 30-day standing grant is issued.
      await assert.rejects(
        () => dispatcher.dispatch({
          rpcId: 'rpc-write-denied',
          spaceId: 'sp_1',
          botId: 'bot_1',
          method: 'fs.write',
          params: { workspacePath: workspaceDir, targetPath: 'out.txt', content: 'hi' },
        }),
        { code: 'DEVICE_TRUST_DENIED' },
      );

      await deviceTrust.issueStandingGrant({
        allowedTier: 'run',
        spaceId: 'sp_1',
        botId: 'bot_1',
        toolAllowlist: ['fs.write', 'dev_loop_start', 'dev_loop_stop', 'ports.forward', 'ports.list', 'ports.close'],
        pathPrefixes: ['.'],
        ttlMs: 86400_000,
      });

      const writeRes = await dispatcher.dispatch({
        rpcId: 'rpc-write-ok',
        spaceId: 'sp_1',
        botId: 'bot_1',
        method: 'fs.write',
        params: { workspacePath: workspaceDir, targetPath: 'out.txt', content: 'written-by-tunnel' },
      });
      assert.equal(writeRes.ok, true);
      assert.equal(fs.readFileSync(path.join(workspaceDir, 'out.txt'), 'utf8'), 'written-by-tunnel');

      // 3b. Default/UI standing-grant uses botId='space-actor'; inbound rpc.request from Wisle-Cloud carries
      // actorUserId='usr_real_123' without botId and must match 'space-actor', while explicit wrong botId stays blocked.
      await deviceTrust.issueStandingGrant({
        allowedTier: 'run',
        spaceId: 'sp_1',
        botId: 'space-actor',
        toolAllowlist: ['fs.write'],
        pathPrefixes: ['.'],
        ttlMs: 86400_000,
      });
      const defaultGrantRes = await dispatcher.dispatch({
        rpcId: 'rpc-write-space-actor',
        spaceId: 'sp_1',
        actorUserId: 'usr_real_123',
        method: 'fs.write',
        params: { workspacePath: workspaceDir, targetPath: 'space-actor.txt', content: 'via-space-actor' },
      });
      assert.equal(defaultGrantRes.ok, true);
      assert.equal(fs.readFileSync(path.join(workspaceDir, 'space-actor.txt'), 'utf8'), 'via-space-actor');
      assert.ok(audits.some((e) => e.rpcId === 'rpc-write-space-actor' && e.actorUserId === 'usr_real_123'));

      await assert.rejects(
        () => dispatcher.dispatch({
          rpcId: 'rpc-write-wrong-bot',
          spaceId: 'sp_1',
          actorUserId: 'usr_real_123',
          botId: 'bot_other',
          method: 'fs.write',
          params: { workspacePath: workspaceDir, targetPath: 'blocked.txt', content: 'nope' },
        }),
        { code: 'DEVICE_TRUST_DENIED' },
      );

      // 4. Dev loop updates shellWork dynamically.
      const loopStart = await dispatcher.dispatch({
        rpcId: 'rpc-loop-start',
        spaceId: 'sp_1',
        botId: 'bot_1',
        method: 'dev_loop_start',
        params: {
          workspacePath: workspaceDir,
          loopId: 'loop-1',
          command: process.execPath,
          args: ['-e', 'setInterval(() => {}, 1000)'],
        },
      });
      assert.equal(loopStart.status, 'running');
      assert.ok(dispatcher.activeShellWork().some((t) => t.kind === 'cloud-dev-loop' && t.id === 'loop-1'));

      // Query status without workspacePath/cwd inside same space succeeds.
      const loopStatusById = await dispatcher.dispatch({
        rpcId: 'rpc-loop-status-id',
        spaceId: 'sp_1',
        method: 'dev_loop_status',
        params: { loopId: 'loop-1' },
      });
      assert.equal(loopStatusById.loopId, 'loop-1');
      assert.equal(loopStatusById.status, 'running');

      const loopStatusList = await dispatcher.dispatch({
        rpcId: 'rpc-loop-status-list',
        spaceId: 'sp_1',
        method: 'dev_loop_status',
        params: {},
      });
      assert.deepEqual(loopStatusList.loops.map((l) => l.loopId), ['loop-1']);

      // Explicit unauthorized workspacePath on dev_loop_status stays blocked.
      await assert.rejects(
        () => dispatcher.dispatch({
          rpcId: 'rpc-loop-status-outside',
          spaceId: 'sp_1',
          method: 'dev_loop_status',
          params: { workspacePath: outsideDir, loopId: 'loop-1' },
        }),
        { code: 'DEVICE_TRUST_DENIED' },
      );

      // Cross-space isolation: sp_2 and spaceless callers cannot inspect, list, or stop sp_1 dev loops.
      await assert.rejects(
        () => dispatcher.dispatch({
          rpcId: 'rpc-loop-status-cross',
          spaceId: 'sp_2',
          method: 'dev_loop_status',
          params: { loopId: 'loop-1' },
        }),
        { code: 'DEV_LOOP_FORBIDDEN' },
      );
      const crossSpaceList = await dispatcher.dispatch({
        rpcId: 'rpc-loop-list-cross',
        spaceId: 'sp_2',
        method: 'dev_loop_status',
        params: {},
      });
      assert.deepEqual(crossSpaceList.loops, []);

      await assert.rejects(
        () => dispatcher.dispatch({
          rpcId: 'rpc-loop-status-nospace',
          method: 'dev_loop_status',
          params: { loopId: 'loop-1' },
        }),
        { code: 'DEV_LOOP_FORBIDDEN' },
      );
      const noSpaceList = await dispatcher.dispatch({
        rpcId: 'rpc-loop-list-nospace',
        method: 'dev_loop_status',
        params: {},
      });
      assert.deepEqual(noSpaceList.loops, []);

      await deviceTrust.issueStandingGrant({
        allowedTier: 'run',
        spaceId: 'sp_2',
        botId: 'bot_1',
        toolAllowlist: ['dev_loop_stop'],
        pathPrefixes: ['.'],
        ttlMs: 86400_000,
      });
      await assert.rejects(
        () => dispatcher.dispatch({
          rpcId: 'rpc-loop-stop-cross',
          spaceId: 'sp_2',
          botId: 'bot_1',
          method: 'dev_loop_stop',
          params: { loopId: 'loop-1' },
        }),
        { code: 'DEV_LOOP_FORBIDDEN' },
      );
      assert.ok(dispatcher.activeShellWork().some((t) => t.id === 'loop-1'));

      // Stop inside sp_1 works without requiring workspacePath/cwd.
      const loopStop = await dispatcher.dispatch({
        rpcId: 'rpc-loop-stop',
        spaceId: 'sp_1',
        botId: 'bot_1',
        method: 'dev_loop_stop',
        params: { loopId: 'loop-1' },
      });
      assert.equal(loopStop.stopped, true);
      assert.equal(dispatcher.activeShellWork().length, 0);

      // 5. Port forward over 127.0.0.1 loopback works cleanly and closes on dispose.
      const echoServer = net.createServer((sock) => sock.pipe(sock));
      await new Promise((resolve) => echoServer.listen(0, '127.0.0.1', resolve));
      const echoAddr = /** @type {net.AddressInfo} */ (echoServer.address());
      try {
        const fwd = await dispatcher.dispatch({
          rpcId: 'rpc-port-fwd',
          spaceId: 'sp_1',
          botId: 'bot_1',
          method: 'ports.forward',
          params: { workspacePath: workspaceDir, targetPort: echoAddr.port },
        });
        assert.equal(fwd.listenHost, '127.0.0.1');
        const list = await dispatcher.dispatch({ rpcId: 'rpc-port-list', spaceId: 'sp_1', method: 'ports.list', params: {} });
        assert.equal(list.forwards.length, 1);
        await dispatcher.dispatch({ rpcId: 'rpc-port-close', spaceId: 'sp_1', botId: 'bot_1', method: 'ports.close', params: { forwardId: fwd.forwardId } });
      } finally {
        await new Promise((resolve) => echoServer.close(resolve));
      }
      assert.ok(taskSnapshots.length >= 2);
    } finally {
      await dispatcher.dispose();
    }
  }, { rmOptions: { maxRetries: 10, retryDelay: 50 } });
});

test('tunnel client reconnects with backoff and persists terminal tombstone and update-required stopped states', async () => {
  await withOwnedTempDir('wisle-tunnel-client-', async (tmpDir) => {
    const safeStorage = createMockSafeStorage();
    const deviceStore = createCloudDeviceStore({ userDataDir: tmpDir, safeStorage });
    const deviceTrust = createDeviceTrustManager({
      userDataDir: tmpDir,
      safeStorage,
      workspaceAuthority: createWorkspaceAuthority({ workspace: tmpDir }),
    });
    deviceTrust.ensureInitialized();
    const paired = deviceStore.savePairing({
      serverOrigin: 'https://cloud.wisle.example',
      spaceId: 'sp_1',
      userId: 'user_1',
      deviceId: 'dev_1',
      deviceSecret: 'dev-secret-1',
    });
    assert.equal(paired.state, DEVICE_STATES.ACTIVE);

    /** @type {FakeWebSocket[]} */
    const sockets = [];
    const dispatcher = {
      dispatch: async (/** @type {any} */ req) => ({ echo: req.method }),
      activeShellWork: () => [{ kind: 'cloud-dev-loop', id: 'l1' }],
      dispose: async () => undefined,
    };
    const client = createTunnelClient({
      dispatcher,
      deviceStore,
      deviceTrust,
      baseReconnectMs: 20,
      maxReconnectMs: 40,
      randomFn: () => 0,
      webSocketFactory: (url, wsOpts) => {
        const ws = new FakeWebSocket(url, wsOpts);
        sockets.push(ws);
        return ws;
      },
    });

    try {
      await client.connect({
        serverOrigin: 'https://cloud.wisle.example',
        spaceId: 'sp_1',
        deviceId: 'dev_1',
        deviceSecret: 'dev-secret-1',
        clientVersion: '1.2.3',
      });
      assert.equal(sockets.length, 1);
      assert.equal(sockets[0].url, 'wss://cloud.wisle.example/api/v1/devices/tunnel');
      sockets[0].openNow();
      assert.equal(sockets[0].sent[0].type, 'device.hello');
      sockets[0].receiveFromServer({ type: 'device.hello_ack' });
      assert.equal(client.getState().connected, true);

      // Ping returns pong matching Wisle-Cloud TunnelFrameSchema (integer activeJobs + tsMs + seq).
      sockets[0].receiveFromServer({ type: 'device.ping', seq: 7, tsMs: 42 });
      assert.deepEqual(sockets[0].sent[1], {
        type: 'device.pong',
        seq: 7,
        tsMs: 42,
        activeJobs: 1,
      });

      // RPC request replies with rpc.response.
      sockets[0].receiveFromServer({ type: 'rpc.request', rpcId: 'r1', method: 'fs.read' });
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(sockets[0].sent[2], { type: 'rpc.response', rpcId: 'r1', ok: true, result: { echo: 'fs.read' } });

      // Transient network drop triggers reconnect.
      sockets[0].close(1006, 'network-drop');
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(sockets.length, 2);

      // 4009 version gate transitions device to stopped(update-required) and stops reconnecting.
      sockets[1].receiveFromServer({ type: 'device.hello_error', code: 'DEVICE_VERSION_TOO_OLD', minClientVersion: '2.0.0' });
      sockets[1].close(4009, '2.0.0');
      const stoppedState = deviceStore.getDeviceState({
        serverOrigin: 'https://cloud.wisle.example',
        spaceId: 'sp_1',
        currentUserId: 'user_1',
        clientVersion: '1.2.3',
      });
      assert.equal(stoppedState.state, DEVICE_STATES.STOPPED);
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(sockets.length, 2);

      // 4003 second-factor revocation writes tombstone without reconnect.
      await client.connect({
        serverOrigin: 'https://cloud.wisle.example',
        spaceId: 'sp_1',
        deviceId: 'dev_1',
        deviceSecret: 'dev-secret-1',
        clientVersion: '2.1.0',
      });
      assert.equal(sockets.length, 3);
      sockets[2].close(4003, 'second-factor revoked');
      const tomb = deviceStore.getDeviceState({
        serverOrigin: 'https://cloud.wisle.example',
        spaceId: 'sp_1',
        currentUserId: 'user_1',
        clientVersion: '2.1.0',
      });
      assert.equal(tomb.state, DEVICE_STATES.TOMBSTONE);
      assert.equal(tomb.reason, 'second-factor');
    } finally {
      await client.stop();
    }
  }, { rmOptions: { maxRetries: 10, retryDelay: 50 } });
});

test('createTunnelDispatcher generates a safe snap_* snapshotId when handoff_capture omits it', async () => {
  await withOwnedTempDir('wisle-dispatcher-snapid-', async (dir) => {
    const repoDir = path.join(dir, 'repo');
    const userDataDir = path.join(dir, 'user-data');
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(userDataDir, { recursive: true });

    const authority = createWorkspaceAuthority({ workspace: repoDir });
    const fakeSafeStorage = createMockSafeStorage();
    const deviceTrust = createDeviceTrustManager({
      userDataDir,
      safeStorage: fakeSafeStorage,
      workspaceAuthority: authority,
      confirmNative: async () => true,
    });
    deviceTrust.trustWorkspace(repoDir);
    await deviceTrust.issueStandingGrant({
      allowedTier: 'run',
      spaceId: 'sp_1',
      botId: 'space-actor',
      toolAllowlist: ['handoff_capture'],
      pathPrefixes: ['.'],
      ttlMs: 60_000,
    });

    const capturedArgs = [];
    const dispatcher = createTunnelDispatcher({
      deviceTrust,
      workspaceAuthority: authority,
      handoffApi: {
        captureSnapshot: async (opts) => {
          capturedArgs.push(opts);
          return {
            snapshotId: opts.snapshotId,
            refName: `refs/wisle/handoff/${opts.snapshotId}`,
            packBuffer: Buffer.from('PACK-DATA'),
          };
        },
      },
    });

    try {
      const res = await dispatcher.dispatch({
        rpcId: 'rpc-handoff-auto-id',
        spaceId: 'sp_1',
        method: 'handoff_capture',
        params: { repoPath: repoDir },
      });
      assert.match(res.snapshotId, /^snap_[a-f0-9]{12}$/);
      assert.equal(capturedArgs.length, 1);
      assert.equal(capturedArgs[0].snapshotId, res.snapshotId);
      assert.equal(res.packBase64, Buffer.from('PACK-DATA').toString('base64'));
    } finally {
      await dispatcher.dispose();
    }
  });
});
