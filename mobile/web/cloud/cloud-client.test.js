import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import {
  OFFICIAL_CLOUD_URL,
  buildMobileWsUrl,
  clearCloudSession,
  loadCloudSession,
  loadCloudState,
  normalizeServerUrl,
  saveCloudSession,
  setActiveCloudSpace,
  updateStoredCloudSpace,
} from './cloud-store.js';
import {
  CloudGatewayClient,
  CloudGatewayError,
  exportCloudSessionBundle,
  fetchAuthProviders,
  fetchBillingSummary,
  fetchServerInfo,
  importCloudSessionBundle,
  loginWithPassword,
  loginWithToken,
  normalizeSafeExternalHttpUrl,
  redeemSubscriptionCode,
  startExternalAuth,
  updateSpaceSandboxConfig,
} from './cloud-client.js';
import {
  loadBillingSummaryState,
  resetCloudSessionUiCache,
  resetCloudSpaceUiCache,
  resolveOwnedRedeemSpaceId,
  runSpaceSandboxConfigUpdate,
  runSubscriptionRedeem,
} from './cloud-session-ops.js';
import { gitCall, hostCall } from '../host/backend.js';
import { watchConnection, watchTransportMode, transportModeLabel } from '../chisacode/controller.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

function encodeWsFrame(opcode, payloadBuffer) {
  const len = payloadBuffer.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuffer]);
}

function decodeWsFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const byte0 = buffer[offset];
    const byte1 = buffer[offset + 1];
    const opcode = byte0 & 0x0f;
    const masked = (byte1 & 0x80) !== 0;
    let payloadLen = byte1 & 0x7f;
    let cursor = offset + 2;
    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(cursor));
      cursor += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buffer.length) break;
    const mask = masked ? buffer.subarray(cursor, cursor + 4) : null;
    cursor += maskLen;
    const rawPayload = Buffer.from(buffer.subarray(cursor, cursor + payloadLen));
    if (mask) {
      for (let i = 0; i < rawPayload.length; i += 1) {
        rawPayload[i] ^= mask[i % 4];
      }
    }
    frames.push({ opcode, payload: rawPayload });
    offset = cursor + payloadLen;
  }
  return { frames, remaining: buffer.subarray(offset) };
}

/**
 * Minimal RFC 6455 HTTP + WebSocket mock server for testing Wisle-Cloud mobile gateway.
 */
async function startMockCloudServer({ onHttp, onWsConnection }) {
  const sockets = new Set();
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    let body = null;
    if (bodyText.trim()) {
      try { body = JSON.parse(bodyText); } catch { body = bodyText; }
    }
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const result = onHttp ? await onHttp({ method: req.method, path: url.pathname, url, headers: req.headers, body }) : null;
    const status = result?.status ?? 404;
    const payload = result?.json ?? { ok: false, error: { code: 'NOT_FOUND', message: 'Not found' } };
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (!key || url.pathname !== '/mobile/v2/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const accept = createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    const protoHeader = String(req.headers['sec-websocket-protocol'] || '');
    const protocols = protoHeader.split(',').map((s) => s.trim()).filter(Boolean);
    const responseHeaders = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
    ];
    if (protocols.includes('wisle.v1')) {
      responseHeaders.push('Sec-WebSocket-Protocol: wisle.v1');
    }
    responseHeaders.push('\r\n');
    socket.write(responseHeaders.join('\r\n'));

    sockets.add(socket);
    let buffer = Buffer.alloc(0);
    let closed = false;
    const listeners = { message: new Set(), close: new Set() };

    const peer = {
      url,
      headers: req.headers,
      protocols,
      sendJson(data) {
        if (closed || socket.destroyed) return;
        socket.write(encodeWsFrame(0x1, Buffer.from(JSON.stringify(data), 'utf8')));
      },
      close(code = 1000, reason = '') {
        if (closed || socket.destroyed) return;
        closed = true;
        const reasonBuf = Buffer.from(reason, 'utf8');
        const payload = Buffer.alloc(2 + reasonBuf.length);
        payload.writeUInt16BE(code, 0);
        reasonBuf.copy(payload, 2);
        socket.write(encodeWsFrame(0x8, payload));
        socket.end();
      },
      drop() {
        closed = true;
        socket.destroy();
      },
      onMessage(fn) { listeners.message.add(fn); },
      onClose(fn) { listeners.close.add(fn); },
    };

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const decoded = decodeWsFrames(buffer);
      buffer = decoded.remaining;
      for (const frame of decoded.frames) {
        if (frame.opcode === 0x8) {
          const code = frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : 1000;
          if (!closed) peer.close(code, '');
          return;
        }
        if (frame.opcode === 0x9) {
          if (!closed && !socket.destroyed) {
            socket.write(encodeWsFrame(0xA, frame.payload));
          }
          continue;
        }
        if (frame.opcode === 0x1) {
          let parsed;
          try {
            parsed = JSON.parse(frame.payload.toString('utf8'));
          } catch {
            peer.close(4002, 'INVALID_JSON');
            return;
          }
          for (const fn of listeners.message) fn(parsed);
        }
      }
    });

    socket.on('close', () => {
      sockets.delete(socket);
      closed = true;
      for (const fn of listeners.close) fn();
    });

    onWsConnection?.(peer);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    async close() {
      for (const s of sockets) {
        try { s.destroy(); } catch { /* ignore */ }
      }
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test('cloud-store persists server origin, Wisle JWT, active spaceId, user summary, and cleans up on logout', () => {
  const storage = createMemoryStorage();
  assert.equal(loadCloudSession(storage), null);
  assert.equal(loadCloudState(storage).serverOrigin, OFFICIAL_CLOUD_URL);

  assert.equal(normalizeServerUrl('wss://wisle.example.com/'), 'https://wisle.example.com');
  assert.equal(normalizeServerUrl('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787');
  assert.throws(() => normalizeServerUrl('javascript:alert(1)'), /仅支持 http 或 https/);
  assert.throws(() => normalizeServerUrl('https://user:pass@example.com'), /不可包含内嵌账号密码/);

  const wsUrl = buildMobileWsUrl('https://cloud.wisle.ai/', 'spc_1');
  assert.equal(wsUrl, 'wss://cloud.wisle.ai/mobile/v2/ws?spaceId=spc_1');
  assert.equal(wsUrl.includes('token'), false);

  const saved = saveCloudSession({
    serverOrigin: 'http://127.0.0.1:8787',
    serverDisplayName: 'Self Hosted Wisle',
    serverId: 'srv_self_01',
    accessToken: 'jwt.header.sig',
    refreshToken: 'rt_abc',
    activeSpaceId: 'spc_personal',
    user: { id: 'usr_1', username: 'alice', email: 'alice@example.com', displayName: 'Alice' },
    spaces: [
      { id: 'spc_personal', name: 'Alice Personal', kind: 'personal', role: 'owner' },
      { id: 'spc_team', name: 'Core Team', kind: 'team', role: 'member' },
    ],
  }, storage);

  assert.equal(saved.serverMode, 'self-hosted');
  assert.equal(loadCloudSession(storage)?.accessToken, 'jwt.header.sig');
  assert.equal(loadCloudSession(storage)?.user?.username, 'alice');

  setActiveCloudSpace('spc_team', storage);
  assert.equal(loadCloudSession(storage)?.activeSpaceId, 'spc_team');

  clearCloudSession(storage, { keepServer: true });
  assert.equal(loadCloudSession(storage), null);
  assert.equal(loadCloudState(storage).serverOrigin, 'http://127.0.0.1:8787');
  assert.equal(loadCloudState(storage).accessToken, '');
  assert.equal(loadCloudState(storage).user, null);

  assert.equal(OFFICIAL_CLOUD_URL, 'https://whaleisle.net');

  saveCloudSession({ serverOrigin: 'https://cloud.wisle.ai', accessToken: 'jwt2' }, storage);
  assert.equal(loadCloudSession(storage)?.serverOrigin, OFFICIAL_CLOUD_URL);
  assert.equal(loadCloudSession(storage)?.serverMode, 'official');

  storage.setItem(
    'dsh-wisle-cloud-session',
    JSON.stringify({ serverOrigin: 'https://cloud.wisle.dev', serverMode: 'self-hosted', accessToken: 'jwt3' }),
  );
  assert.equal(loadCloudSession(storage)?.serverOrigin, OFFICIAL_CLOUD_URL);
  assert.equal(loadCloudSession(storage)?.serverMode, 'official');

  clearCloudSession(storage);
  assert.equal(loadCloudSession(storage), null);
  assert.equal(loadCloudState(storage).serverOrigin, OFFICIAL_CLOUD_URL);
});

test('REST discovery and login helpers call /api/v1/server-info, /api/v1/auth/login, and /api/v1/auth/me', async () => {
  const server = await startMockCloudServer({
    onHttp({ method, path, headers, body }) {
      if (method === 'GET' && path === '/api/v1/server-info') {
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              serverId: 'srv_test',
              serverMode: 'self-hosted',
              displayName: 'Test Wisle Server',
              authMethods: ['password', 'pkce'],
            },
          },
        };
      }
      if (method === 'POST' && path === '/api/v1/auth/login') {
        if (body?.usernameOrEmail === 'alice' && body?.password === 'secret123') {
          return {
            status: 200,
            json: {
              ok: true,
              data: {
                tokenType: 'Bearer',
                accessToken: 'jwt_alice_123',
                refreshToken: 'rt_alice_123',
                expiresInSec: 900,
                user: { id: 'usr_alice', username: 'alice', displayName: 'Alice' },
                defaultSpace: { id: 'spc_alice', name: 'Alice Personal', role: 'owner' },
              },
            },
          };
        }
        return {
          status: 401,
          json: { ok: false, error: { code: 'AUTH_INVALID_CREDENTIALS', message: 'Invalid credentials', retryable: false } },
        };
      }
      if (method === 'GET' && path === '/api/v1/auth/me') {
        if (headers.authorization !== 'Bearer jwt_alice_123') {
          return { status: 401, json: { ok: false, error: { code: 'UNAUTHORIZED', message: 'Bad token' } } };
        }
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              user: { id: 'usr_alice', username: 'alice', displayName: 'Alice' },
              activeSpace: { id: 'spc_alice', name: 'Alice Personal', role: 'owner' },
              spaces: [
                { id: 'spc_alice', name: 'Alice Personal', kind: 'personal', role: 'owner' },
                { id: 'spc_team', name: 'Team Space', kind: 'team', role: 'admin' },
              ],
            },
          },
        };
      }
      return null;
    },
  });

  try {
    const info = await fetchServerInfo(server.baseUrl);
    assert.equal(info.serverId, 'srv_test');
    assert.equal(info.serverMode, 'self-hosted');

    await assert.rejects(
      () => loginWithPassword(server.baseUrl, { usernameOrEmail: 'alice', password: 'wrong' }),
      (err) => err instanceof CloudGatewayError && err.code === 'AUTH_INVALID_CREDENTIALS' && err.status === 401,
    );

    const login = await loginWithPassword(server.baseUrl, { usernameOrEmail: 'alice', password: 'secret123' });
    assert.equal(login.accessToken, 'jwt_alice_123');
    assert.equal(login.defaultSpace.id, 'spc_alice');

    const me = await loginWithToken(server.baseUrl, login.accessToken, { spaceId: 'spc_alice' });
    assert.equal(me.user.username, 'alice');
    assert.equal(me.spaces.length, 2);
  } finally {
    await server.close();
  }
});

test('CloudGatewayClient rejects invalid or unauthorized tokens with 4001/4003 and stops reconnect', async () => {
  const server = await startMockCloudServer({
    onWsConnection(peer) {
      const bearerProto = peer.protocols.find((p) => p.startsWith('bearer.'));
      const token = bearerProto ? bearerProto.slice('bearer.'.length) : '';
      if (token === 'bad-jwt') {
        peer.close(4001, 'UNAUTHORIZED');
        return;
      }
      if (token === 'forbidden-space-jwt') {
        peer.close(4003, 'RBAC_SPACE_ACCESS_DENIED');
        return;
      }
      peer.close(4001, 'UNAUTHORIZED');
    },
  });

  try {
    const badClient = new CloudGatewayClient({
      serverUrl: server.baseUrl,
      accessToken: 'bad-jwt',
      spaceId: 'spc_1',
      reconnectBaseDelayMs: 20,
    });
    await assert.rejects(
      () => badClient.connect(),
      (err) => err instanceof CloudGatewayError && err.code === 'UNAUTHORIZED' && err.status === 401,
    );
    assert.ok(badClient.getAuthError());
    assert.equal(badClient.isConnected, false);
    await badClient.close();

    const deniedClient = new CloudGatewayClient({
      serverUrl: server.baseUrl,
      accessToken: 'forbidden-space-jwt',
      spaceId: 'spc_locked',
      reconnectBaseDelayMs: 20,
    });
    await assert.rejects(
      () => deniedClient.connect(),
      (err) => err instanceof CloudGatewayError && err.code === 'RBAC_SPACE_ACCESS_DENIED' && err.status === 403,
    );
    await deniedClient.close();
  } finally {
    await server.close();
  }
});

test('CloudGatewayClient performs Bearer auth, hostRpc, gitRpc, mux events, space switch, and reconnect resync', async () => {
  const receivedUrls = [];
  const receivedSpaceIds = [];
  const muxSubscriptions = [];
  let connectionCount = 0;
  let latestPeer = null;

  const server = await startMockCloudServer({
    onWsConnection(peer) {
      connectionCount += 1;
      latestPeer = peer;
      receivedUrls.push(peer.url.toString());

      const bearerProto = peer.protocols.find((p) => p.startsWith('bearer.'));
      const token = bearerProto ? bearerProto.slice('bearer.'.length) : '';
      let activeSpaceId = peer.url.searchParams.get('spaceId') || 'spc_personal';
      let authed = false;

      if (token === 'valid.jwt.token') {
        authed = true;
        peer.sendJson({
          type: 'mobile.hello_ack',
          userId: 'usr_alice',
          actorUserId: 'usr_alice',
          executionOwnerId: 'usr_alice',
          spaceId: activeSpaceId,
          role: 'owner',
          runtimeState: 'running',
          boundDeviceId: 'dev_win_01',
          protocolVersion: '2.0',
        });
      }

      peer.onMessage((frame) => {
        if (frame.type === 'mobile.auth') {
          if (authed) return;
          if (frame.token !== 'valid.jwt.token') {
            peer.close(4001, 'UNAUTHORIZED');
            return;
          }
          authed = true;
          activeSpaceId = frame.spaceId || activeSpaceId;
          peer.sendJson({
            type: 'mobile.hello_ack',
            userId: 'usr_alice',
            actorUserId: 'usr_alice',
            executionOwnerId: 'usr_alice',
            spaceId: activeSpaceId,
            role: 'owner',
            runtimeState: 'running',
            protocolVersion: '2.0',
          });
          return;
        }
        if (!authed) {
          peer.close(4001, 'UNAUTHORIZED');
          return;
        }
        if (frame.type === 'mobile.ping') {
          peer.sendJson({ type: 'mobile.pong', seq: frame.seq ?? 0 });
          return;
        }
        if (frame.type === 'mobile.space.select') {
          activeSpaceId = frame.spaceId;
          peer.sendJson({
            type: 'mobile.hello_ack',
            userId: 'usr_alice',
            actorUserId: 'usr_alice',
            executionOwnerId: 'usr_alice',
            spaceId: activeSpaceId,
            role: 'member',
            runtimeState: 'running',
            protocolVersion: '2.0',
          });
          return;
        }
        if (frame.type === 'dshd.host.mux.subscribe') {
          muxSubscriptions.push({ conn: connectionCount, spaceId: frame.spaceId || activeSpaceId });
          peer.sendJson({
            type: 'dshd.host.rpc.response',
            payload: { requestId: frame.requestId, ok: true, value: { subscribed: true } },
          });
          peer.sendJson({
            type: 'dshd.host.mux.frame',
            payload: {
              rpcId: `cloud::${activeSpaceId}::1`,
              envelope: {
                type: 'server-request',
                rpcId: `cloud::${activeSpaceId}::1`,
                payload: {
                  type: 'approval/requested',
                  sessionId: 'ses_cloud_1',
                  approvalId: 'apr_1',
                  toolName: 'subprocess.exec',
                  reason: 'Run tests in cloud sandbox',
                },
              },
            },
          });
          return;
        }
        if (frame.type === 'dshd.host.mux.unsubscribe') {
          peer.sendJson({
            type: 'dshd.host.rpc.response',
            payload: { requestId: frame.requestId, ok: true, value: { unsubscribed: true } },
          });
          return;
        }
        if (frame.type === 'dshd.host.rpc.request') {
          const targetSpace = frame.spaceId || activeSpaceId;
          receivedSpaceIds.push(targetSpace);
          if (frame.method === 'session.list') {
            peer.sendJson({
              type: 'dshd.host.rpc.response',
              payload: {
                requestId: frame.requestId,
                ok: true,
                value: { items: [{ sessionId: 'ses_cloud_1', spaceId: targetSpace, projections: { values: { title: 'Cloud Task' } } }] },
              },
            });
            return;
          }
          if (frame.method === 'forbidden.op') {
            peer.sendJson({
              type: 'dshd.host.rpc.response',
              payload: { requestId: frame.requestId, ok: false, error: 'RBAC_SPACE_ACCESS_DENIED' },
            });
            return;
          }
          peer.sendJson({
            type: 'dshd.host.rpc.response',
            payload: { requestId: frame.requestId, ok: true, value: { method: frame.method, spaceId: targetSpace } },
          });
          return;
        }
        if (frame.type === 'dshd.git.rpc.request') {
          if (frame.action === 'git-discard') {
            peer.sendJson({
              type: 'dshd.git.rpc.response',
              payload: { requestId: frame.requestId, ok: false, error: 'Git action not allowed: git-discard' },
            });
            return;
          }
          peer.sendJson({
            type: 'dshd.git.rpc.response',
            payload: {
              requestId: frame.requestId,
              ok: true,
              value: { branch: 'main', isRepo: true, ahead: 0, behind: 0, dirty: false },
            },
          });
        }
      });
    },
  });

  const client = new CloudGatewayClient({
    serverUrl: server.baseUrl,
    accessToken: 'valid.jwt.token',
    spaceId: 'spc_personal',
    spaceName: 'Alice Personal',
    reconnectBaseDelayMs: 30,
    reconnectMaxDelayMs: 80,
    heartbeatIntervalMs: 0,
  });

  try {
    const ack = await client.connect();
    assert.equal(ack.spaceId, 'spc_personal');
    assert.equal(client.isConnected, true);
    assert.equal(receivedUrls[0].includes('valid.jwt.token'), false);

    const phases = [];
    let reconnectedCount = 0;
    const stopWatch = watchConnection(client, {
      onStatus: (phase) => phases.push(phase.phase),
      onReconnected: () => { reconnectedCount += 1; },
    });
    const modes = [];
    const stopMode = watchTransportMode(client, (m) => modes.push(m));
    assert.deepEqual(modes, ['cloud']);
    assert.equal(transportModeLabel('cloud'), 'Wisle 云端直连 · TLS');

    await client.checkLiveness({ timeoutMs: 2000 });

    const muxFrames = [];
    const stopMux = client.onMux((frame) => muxFrames.push(frame));
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(muxFrames.length, 1);
    assert.equal(muxFrames[0].envelope.payload.type, 'approval/requested');
    assert.equal(muxFrames[0].envelope.payload.approvalId, 'apr_1');

    const sessions = await hostCall(client, 'session.list', {});
    assert.equal(sessions.items[0].sessionId, 'ses_cloud_1');
    await assert.rejects(() => hostCall(client, 'forbidden.op', {}), /RBAC_SPACE_ACCESS_DENIED/);

    const gitStatus = await gitCall(client, 'git-status', '/workspace/demo', {});
    assert.equal(gitStatus.branch, 'main');
    await assert.rejects(() => gitCall(client, 'git-discard', '/workspace/demo', {}), /not allowed/);

    const switchedAck = await client.selectSpace('spc_team', 'Core Team');
    assert.equal(switchedAck.spaceId, 'spc_team');
    await hostCall(client, 'session.list', {});
    assert.equal(receivedSpaceIds.at(-1), 'spc_team');

    // Simulate sudden network drop and verify automatic reconnect + mux re-subscribe
    latestPeer.drop();
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('Timed out waiting for reconnect')), 3000);
      const timer = setInterval(() => {
        if (reconnectedCount >= 1 && muxFrames.length >= 2) {
          clearInterval(timer);
          clearTimeout(deadline);
          resolve();
        }
      }, 20);
    });

    assert.equal(connectionCount >= 2, true);
    assert.equal(reconnectedCount, 1);
    assert.equal(muxSubscriptions.length >= 2, true);
    assert.ok(phases.includes('connecting'));

    const afterReconnect = await hostCall(client, 'session.list', {});
    assert.equal(afterReconnect.items[0].spaceId, 'spc_team');

    stopMux();
    stopMode();
    stopWatch();
  } finally {
    await client.close();
    await server.close();
  }
});

test('CloudGatewayClient supports first-frame mobile.auth handshake when subprotocol token is omitted', async () => {
  let sawMobileAuth = false;
  const server = await startMockCloudServer({
    onWsConnection(peer) {
      peer.onMessage((frame) => {
        if (frame.type === 'mobile.auth') {
          sawMobileAuth = frame.token === 'first.frame.jwt';
          if (!sawMobileAuth) {
            peer.close(4001, 'UNAUTHORIZED');
            return;
          }
          peer.sendJson({
            type: 'mobile.hello_ack',
            userId: 'usr_bob',
            actorUserId: 'usr_bob',
            executionOwnerId: 'usr_bob',
            spaceId: frame.spaceId || 'spc_bob',
            role: 'owner',
            runtimeState: 'running',
            protocolVersion: '2.0',
          });
        }
      });
    },
  });

  const client = new CloudGatewayClient({
    serverUrl: server.baseUrl,
    accessToken: 'first.frame.jwt',
    spaceId: 'spc_bob',
    firstFrameAuthDelayMs: 0,
    heartbeatIntervalMs: 0,
  });

  try {
    const ack = await client.connect();
    assert.equal(sawMobileAuth, true);
    assert.equal(ack.actorUserId, 'usr_bob');
    assert.equal(ack.spaceId, 'spc_bob');
  } finally {
    await client.close();
    await server.close();
  }
});

test('Wave 3 cloud-api discovers external auth providers, starts OAuth, and rejects unsafe authorizeUrl', async () => {
  const server = await startMockCloudServer({
    onHttp({ method, path, url }) {
      if (method === 'GET' && path === '/api/v1/auth/providers') {
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              providers: [
                { id: 'github', name: 'GitHub', kind: 'oauth2', startUrl: '/api/v1/auth/external/github/start' },
                { id: 'unsafe', name: 'Bad', kind: 'oauth2', startUrl: 'javascript:alert(1)' },
              ],
            },
          },
        };
      }
      if (method === 'GET' && path === '/api/v1/auth/external/github/start') {
        assert.equal(url.searchParams.get('format'), 'json');
        assert.equal(url.searchParams.get('codeChallengeMethod'), 'S256');
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              provider: 'github',
              name: 'GitHub',
              kind: 'oauth2',
              authorizeUrl: 'https://github.com/login/oauth/authorize?state=s1',
              state: 's1',
              expiresAtMs: 1_900_000_000_000,
            },
          },
        };
      }
      if (method === 'GET' && path === '/api/v1/auth/external/evil/start') {
        return { status: 200, json: { ok: true, data: { authorizeUrl: 'javascript:alert(1)' } } };
      }
      return null;
    },
  });

  try {
    const providers = await fetchAuthProviders(server.baseUrl);
    assert.equal(providers.length, 2);
    assert.equal(providers[0].id, 'github');
    assert.equal(providers[1].startUrl, '');

    const started = await startExternalAuth(server.baseUrl, 'github', {
      codeChallenge: 'chal',
      codeChallengeMethod: 'S256',
    });
    assert.equal(started.authorizeUrl, 'https://github.com/login/oauth/authorize?state=s1');
    assert.equal(started.state, 's1');

    await assert.rejects(() => startExternalAuth(server.baseUrl, 'evil'), CloudGatewayError);
    assert.throws(() => normalizeSafeExternalHttpUrl('https://user:pass@evil.example/auth'), CloudGatewayError);
  } finally {
    await server.close();
  }
});

test('Wave 3 cloud-api fetches billing summary, falls back on 404 ledger, and exports/imports session bundles', async () => {
  let return402 = false;
  const server = await startMockCloudServer({
    onHttp({ method, path, url, headers, body }) {
      assert.equal(headers.authorization, 'Bearer tok_w3');
      if (method === 'GET' && path === '/api/v1/billing/account') {
        assert.equal(url.searchParams.get('spaceId'), 'spc_team');
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              accountId: 'acct_1',
              ownerUserId: 'usr_1',
              balanceCents: 1250,
              currency: 'USD',
              quotaLimitCents: 5000,
              usedThisPeriodCents: 3750,
              status: 'active',
            },
          },
        };
      }
      if (method === 'GET' && path === '/api/v1/billing/ledger') {
        return { status: 404, json: { ok: false, error: { code: 'NOT_FOUND', message: 'no ledger' } } };
      }
      if (method === 'POST' && path === '/api/v1/spaces/spc_team/sessions/sess_9/export') {
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              bundleId: 'bnd_9',
              bundleVersion: '1.0',
              spaceId: 'spc_team',
              sessionId: 'sess_9',
              bundleSha256: 'abc123',
              manifest: { version: '1.0', title: 'Test Session' },
              eventsCodec: 'gzip',
              eventsGzipBase64: 'H4sIAAAAAAAAA+3BAA0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAPwGAAAA',
            },
          },
        };
      }
      if (method === 'POST' && path === '/api/v1/spaces/spc_team/sessions/import') {
        if (return402) {
          return { status: 402, json: { ok: false, error: { code: 'QUOTA_EXCEEDED', message: 'Quota exceeded' } } };
        }
        assert.equal(body.bundleSha256, 'abc123');
        return {
          status: 200,
          json: { ok: true, data: { sessionId: 'sess_imported', importedEventCount: 12, importedAttachmentCount: 1 } },
        };
      }
      return null;
    },
  });

  try {
    const billing = await fetchBillingSummary(server.baseUrl, 'tok_w3', { spaceId: 'spc_team', limit: 5 });
    assert.equal(billing.balanceCents, 1250);
    assert.equal(billing.quotaLimitCents, 5000);
    assert.deepEqual(billing.items, []);

    const exported = await exportCloudSessionBundle(server.baseUrl, 'tok_w3', 'spc_team', 'sess_9');
    assert.equal(exported.bundleId, 'bnd_9');

    const imported = await importCloudSessionBundle(server.baseUrl, 'tok_w3', 'spc_team', exported);
    assert.equal(imported.sessionId, 'sess_imported');

    return402 = true;
    await assert.rejects(
      () => importCloudSessionBundle(server.baseUrl, 'tok_w3', 'spc_team', exported),
      (err) => err instanceof CloudGatewayError && err.status === 402 && err.code === 'QUOTA_EXCEEDED',
    );
  } finally {
    await server.close();
  }
});

test('subscription APIs normalize subscription summary, redeem codes, and update space sandboxMachineSize', async () => {
  const storage = createMemoryStorage();
  let currentPlanId = 'free';
  let currentMinutes = 0;
  let currentMachineSize = 's_1c2g';
  const server = await startMockCloudServer({
    onHttp({ method, path, headers, body }) {
      assert.equal(headers.authorization, 'Bearer tok_sub');
      if (method === 'GET' && path === '/api/v1/auth/me') {
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              user: { id: 'usr_1', username: 'alice', displayName: 'Alice' },
              activeSpace: {
                id: 'spc_1',
                name: 'Personal',
                kind: 'personal',
                role: 'owner',
                ownerUserId: 'usr_1',
                sandboxMachineSize: 'm_2c4g',
                sandboxConfigAllowed: true,
              },
              spaces: [
                {
                  id: 'spc_1',
                  name: 'Personal',
                  kind: 'personal',
                  role: 'owner',
                  ownerUserId: 'usr_1',
                  sandboxMachineSize: 'm_2c4g',
                  sandboxConfigAllowed: true,
                },
                {
                  id: 'spc_legacy',
                  name: 'Legacy',
                  kind: 'team',
                  role: 'member',
                  ownerUserId: 'usr_2',
                  sandboxConfigAllowed: false,
                },
              ],
            },
          },
        };
      }
      if (method === 'GET' && path === '/api/v1/billing/account') {
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              accountId: 'acct_1',
              ownerUserId: 'usr_1',
              balanceCents: 990,
              currency: 'USD',
              quotaLimitCents: null,
              usedThisPeriodCents: 0,
              status: 'active',
              subscription: {
                subscriptionId: 'sub_1',
                ownerUserId: 'usr_1',
                planId: currentPlanId,
                planName: currentPlanId === 'pro' ? 'Pro' : 'Free',
                status: 'active',
                billingCycle: 'monthly',
                source: currentPlanId === 'pro' ? 'redemption_code' : 'default',
                includedComputeMinutes: currentMinutes,
                usedComputeMinutes: 0,
                remainingComputeMinutes: currentMinutes,
                currentPeriodStartMs: 1_700_000_000_000,
                currentPeriodEndMs: currentPlanId === 'pro' ? 1_702_592_000_000 : null,
                activeSandboxes: currentPlanId === 'pro' ? 1 : 0,
                maxConcurrentSandboxes: currentPlanId === 'pro' ? 1 : 0,
                allowedMachineSizes: currentPlanId === 'pro' ? ['s_1c2g', 'm_2c4g'] : [],
                defaultMachineSize: currentPlanId === 'pro' ? 's_1c2g' : null,
                sandboxDiskGb: currentPlanId === 'pro' ? 20 : 0,
                bundleStorageGb: currentPlanId === 'pro' ? 5 : 0,
                allowCloudSandbox: currentPlanId === 'pro',
                allowHandoff: currentPlanId === 'pro',
                allowBundleSync: currentPlanId === 'pro',
                maxSyncedCredentials: currentPlanId === 'pro' ? 100 : 10,
                enforcementEnabled: true,
              },
            },
          },
        };
      }
      if (method === 'GET' && path === '/api/v1/billing/ledger') {
        return { status: 200, json: { ok: true, data: { items: [], total: 0, limit: 10, offset: 0 } } };
      }
      if (method === 'POST' && path === '/api/v1/billing/redeem') {
        if (body?.code === 'USED-CODE') {
          return { status: 409, json: { ok: false, error: { code: 'CODE_ALREADY_REDEEMED', message: '已兑换过该激活码' } } };
        }
        assert.equal(body?.code, 'WISLE-PRO-30D');
        assert.equal(body?.spaceId, 'spc_1');
        currentPlanId = 'pro';
        currentMinutes = 18000;
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              subscription: {
                subscriptionId: 'sub_1',
                ownerUserId: 'usr_1',
                planId: 'pro',
                planName: 'Pro',
                status: 'active',
                billingCycle: 'monthly',
                source: 'redemption_code',
                includedComputeMinutes: 18000,
                usedComputeMinutes: 0,
                remainingComputeMinutes: 18000,
                currentPeriodStartMs: 1_700_000_000_000,
                currentPeriodEndMs: 1_702_592_000_000,
                activeSandboxes: 0,
                maxConcurrentSandboxes: 1,
                allowedMachineSizes: ['s_1c2g', 'm_2c4g'],
                defaultMachineSize: 's_1c2g',
                sandboxDiskGb: 20,
                bundleStorageGb: 5,
                allowCloudSandbox: true,
                allowHandoff: true,
                allowBundleSync: true,
                maxSyncedCredentials: 100,
                enforcementEnabled: true,
              },
              redemption: { id: 'red_1', planId: 'pro', action: 'activate', grantedMinutes: 18000, durationDays: 30 },
            },
          },
        };
      }
      if (method === 'PATCH' && path === '/api/v1/spaces/spc_1/sandbox-config') {
        if (body?.machineSize === 'm_2c4g' || body?.machineSize === 's_1c2g') {
          currentMachineSize = body.machineSize;
          return {
            status: 200,
            json: {
              ok: true,
              data: {
                id: 'spc_1',
                name: 'Personal',
                kind: 'personal',
                role: 'owner',
                ownerUserId: 'usr_1',
                blockServerFallback: false,
                sandboxMachineSize: currentMachineSize,
                sandboxMachineSizeExplicit: true,
                sandboxConfigAllowed: true,
              },
            },
          };
        }
        return { status: 400, json: { ok: false, error: { code: 'VALIDATION_ERROR', message: 'bad size' } } };
      }
      return null;
    },
  });

  try {
    const me = await loginWithToken(server.baseUrl, 'tok_sub');
    assert.equal(me.activeSpace?.sandboxMachineSize, 'm_2c4g');
    assert.equal(me.activeSpace?.sandboxConfigAllowed, true);
    assert.equal(me.spaces[0].sandboxMachineSize, 'm_2c4g');
    assert.equal(me.spaces[0].sandboxConfigAllowed, true);
    assert.equal(me.spaces[1].sandboxMachineSize, 's_1c2g');
    assert.equal(me.spaces[1].sandboxConfigAllowed, false);

    const session = saveCloudSession({
      serverOrigin: server.baseUrl,
      accessToken: 'tok_sub',
      user: me.user,
      activeSpaceId: 'spc_1',
      spaces: me.spaces,
    }, storage);
    assert.equal(loadCloudSession(storage)?.spaces[0].sandboxMachineSize, 'm_2c4g');

    const billingBefore = await fetchBillingSummary(server.baseUrl, 'tok_sub', { spaceId: 'spc_1' });
    assert.equal(billingBefore.subscription?.planId, 'free');
    assert.equal(billingBefore.subscription?.enforcementEnabled, true);

    await assert.rejects(
      () => redeemSubscriptionCode(server.baseUrl, 'tok_sub', '   '),
      (err) => err instanceof CloudGatewayError && err.code === 'VALIDATION_ERROR',
    );
    await assert.rejects(
      () => redeemSubscriptionCode(server.baseUrl, 'tok_sub', 'USED-CODE'),
      (err) => err instanceof CloudGatewayError && err.status === 409 && err.code === 'CODE_ALREADY_REDEEMED',
    );

    const redeemed = await redeemSubscriptionCode(server.baseUrl, 'tok_sub', 'WISLE-PRO-30D', { spaceId: 'spc_1' });
    assert.equal(redeemed.subscription?.planId, 'pro');
    assert.equal(redeemed.subscription?.includedComputeMinutes, 18000);
    assert.equal(redeemed.redemption?.id, 'red_1');

    await assert.rejects(
      () => updateSpaceSandboxConfig(server.baseUrl, 'tok_sub', 'spc_1', 'xl_999'),
      (err) => err instanceof CloudGatewayError && err.code === 'VALIDATION_ERROR',
    );
    const updatedSpace = await updateSpaceSandboxConfig(server.baseUrl, 'tok_sub', 'spc_1', 's_1c2g');
    assert.equal(updatedSpace.sandboxMachineSize, 's_1c2g');
    updateStoredCloudSpace(updatedSpace, storage);
    assert.equal(loadCloudSession(storage)?.spaces[0].sandboxMachineSize, 's_1c2g');

    const uiForm = {
      billing: billingBefore,
      billingKey: '',
      billingLoading: false,
      billingError: '',
      redeemCode: 'WISLE-PRO-30D',
      redeemBusy: false,
      redeemMessage: '',
      redeemError: '',
      machineSizeBusy: false,
      machineSizeMessage: '',
      machineSizeError: '',
      bundleBusy: false,
      bundleExported: null,
      bundleImportText: '',
      bundleMessage: '',
      bundleError: '',
    };
    const runtimeCloud = { spaces: [...me.spaces] };
    await runSubscriptionRedeem({ form: uiForm, session, spaceId: 'spc_1' });
    assert.equal(uiForm.redeemCode, '');
    assert.match(uiForm.redeemMessage, /Pro/);
    assert.equal(uiForm.billing?.subscription?.planId, 'pro');

    await runSpaceSandboxConfigUpdate({
      form: uiForm,
      session,
      cloud: runtimeCloud,
      spaceId: 'spc_1',
      machineSize: 'm_2c4g',
      storage,
    });
    assert.equal(loadCloudSession(storage)?.spaces[0].sandboxMachineSize, 'm_2c4g');
    assert.equal(runtimeCloud.spaces[0].sandboxMachineSize, 'm_2c4g');
    assert.match(uiForm.machineSizeMessage, /2C\/4G/);
  } finally {
    await server.close();
  }
});

test('subscription APIs reject empty/malformed 200 payloads instead of faking success', async () => {
  const fullSub = (over = {}) => ({
    subscriptionId: 's1',
    planId: 'pro',
    includedComputeMinutes: 18000,
    usedComputeMinutes: 0,
    remainingComputeMinutes: 18000,
    allowCloudSandbox: true,
    allowHandoff: true,
    allowBundleSync: true,
    enforcementEnabled: true,
    ...over,
  });
  const fullRed = (over = {}) => ({
    id: 'r1',
    planId: 'pro',
    action: 'activate',
    grantedMinutes: 18000,
    durationDays: 30,
    ...over,
  });
  const fullSpace = (over = {}) => ({
    id: 'spc_1',
    ownerUserId: 'usr_1',
    sandboxMachineSize: 'm_2c4g',
    sandboxMachineSizeExplicit: true,
    sandboxConfigAllowed: true,
    ...over,
  });
  let mode = 'empty_redeem';
  const server = await startMockCloudServer({
    onHttp({ method, path }) {
      if (method === 'POST' && path === '/api/v1/billing/redeem') {
        const cases = /** @type {Record<string, any>} */ ({
          empty_redeem: {},
          missing_redemption_ref: { subscription: fullSub(), redemption: {} },
          non_string_sub_id: { subscription: fullSub({ subscriptionId: 123 }), redemption: fullRed() },
          ws_sub_id: { subscription: fullSub({ subscriptionId: ' sub_1 ' }), redemption: fullRed() },
          ws_red_id: { subscription: fullSub(), redemption: fullRed({ id: ' red_1 ' }) },
          array_red_plan: { subscription: fullSub(), redemption: fullRed({ planId: ['pro'] }) },
          free_red_plan: { subscription: fullSub({ planId: 'free' }), redemption: fullRed({ planId: 'free' }) },
          mismatch_plan: { subscription: fullSub({ planId: 'pro' }), redemption: fullRed({ planId: 'max' }) },
          whitespace_plan: { subscription: fullSub({ planId: ' pro ' }), redemption: fullRed({ planId: ' pro ' }) },
          case_plan: { subscription: fullSub({ planId: 'Pro' }), redemption: fullRed({ planId: 'Pro' }) },
          case_action: { subscription: fullSub(), redemption: fullRed({ action: 'Activate' }) },
          invalid_action: { subscription: fullSub(), redemption: fullRed({ action: 'revoke' }) },
          string_bool_sub: { subscription: fullSub({ allowCloudSandbox: 'true' }), redemption: fullRed() },
          missing_bool_sub: { subscription: fullSub({ allowCloudSandbox: undefined }), redemption: fullRed() },
          string_num_sub: { subscription: fullSub({ includedComputeMinutes: '18000' }), redemption: fullRed() },
          missing_num_sub: { subscription: fullSub({ includedComputeMinutes: undefined }), redemption: fullRed() },
          negative_num_sub: { subscription: fullSub({ remainingComputeMinutes: -1 }), redemption: fullRed() },
          missing_granted: { subscription: fullSub(), redemption: fullRed({ grantedMinutes: undefined }) },
          zero_duration: { subscription: fullSub(), redemption: fullRed({ durationDays: 0 }) },
        });
        return { status: 200, json: { ok: true, data: cases[mode] ?? {} } };
      }
      if (method === 'PATCH' && path === '/api/v1/spaces/spc_1/sandbox-config') {
        const spaceCases = /** @type {Record<string, any>} */ ({
          empty_space: {},
          array_payload: [],
          bad_space_wrapper: { ...fullSpace(), space: 'bad' },
          non_string_space_id: fullSpace({ id: 99 }),
          whitespace_space_id: fullSpace({ id: ' spc_1 ' }),
          array_machine_size: fullSpace({ sandboxMachineSize: ['m_2c4g'] }),
          whitespace_machine_size: fullSpace({ sandboxMachineSize: ' m_2c4g ' }),
          string_bool_allowed: fullSpace({ sandboxConfigAllowed: 'true' }),
          null_bool_allowed: fullSpace({ sandboxConfigAllowed: null }),
          missing_bool_allowed: fullSpace({ sandboxConfigAllowed: undefined }),
          string_bool_explicit: fullSpace({ sandboxMachineSizeExplicit: 'true' }),
          missing_bool_explicit: fullSpace({ sandboxMachineSizeExplicit: undefined }),
          empty_owner: fullSpace({ ownerUserId: '' }),
          ws_owner: fullSpace({ ownerUserId: ' usr_a ' }),
          missing_owner_key: (() => {
            const copy = /** @type {Record<string, any>} */ ({ ...fullSpace() });
            delete copy.ownerUserId;
            return copy;
          })(),
          wrong_space: fullSpace({ id: 'spc_other' }),
          missing_size: fullSpace({ sandboxMachineSize: undefined }),
          valid_null_owner: fullSpace({ ownerUserId: null }),
        });
        return { status: 200, json: { ok: true, data: spaceCases[mode] ?? {} } };
      }
      return null;
    },
  });

  try {
    for (const badMode of [
      'empty_redeem',
      'missing_redemption_ref',
      'non_string_sub_id',
      'ws_sub_id',
      'ws_red_id',
      'array_red_plan',
      'free_red_plan',
      'mismatch_plan',
      'whitespace_plan',
      'case_plan',
      'case_action',
      'invalid_action',
      'string_bool_sub',
      'missing_bool_sub',
      'string_num_sub',
      'missing_num_sub',
      'negative_num_sub',
      'missing_granted',
      'zero_duration',
    ]) {
      mode = badMode;
      await assert.rejects(
        () => redeemSubscriptionCode(server.baseUrl, 'tok_1', 'CODE-1'),
        (err) => err instanceof CloudGatewayError && err.code === 'INVALID_RESPONSE',
      );
    }

    for (const badSpaceMode of [
      'empty_space',
      'array_payload',
      'bad_space_wrapper',
      'non_string_space_id',
      'whitespace_space_id',
      'array_machine_size',
      'whitespace_machine_size',
      'string_bool_allowed',
      'null_bool_allowed',
      'missing_bool_allowed',
      'string_bool_explicit',
      'missing_bool_explicit',
      'empty_owner',
      'ws_owner',
      'missing_owner_key',
      'wrong_space',
      'missing_size',
    ]) {
      mode = badSpaceMode;
      await assert.rejects(
        () => updateSpaceSandboxConfig(server.baseUrl, 'tok_1', 'spc_1', 'm_2c4g'),
        (err) => err instanceof CloudGatewayError && err.code === 'INVALID_RESPONSE',
      );
    }

    mode = 'valid_null_owner';
    const nullableOwnerSpace = await updateSpaceSandboxConfig(server.baseUrl, 'tok_1', 'spc_1', 'm_2c4g');
    assert.equal(nullableOwnerSpace.ownerUserId, '');
    assert.equal(nullableOwnerSpace.sandboxConfigAllowed, true);
  } finally {
    await server.close();
  }
});

test('subscription redeem handles personal vs owned space, refreshes spaces, and discards stale completions', async () => {
  const storage = createMemoryStorage();
  /** @type {Array<{ path: string, token: string, body: any }>} */
  const recorded = [];
  /** @type {(() => void) | null} */
  let releaseFirstBilling = null;
  /** @type {(() => void) | null} */
  let releaseFirstRedeem = null;
  /** @type {(() => void) | null} */
  let releaseFirstSandbox = null;

  let deferTokA = false;
  let ownRedeemed = false;
  const firstBillingGate = new Promise((resolve) => {
    releaseFirstBilling = resolve;
  });
  const firstRedeemGate = new Promise((resolve) => {
    releaseFirstRedeem = resolve;
  });
  const firstSandboxGate = new Promise((resolve) => {
    releaseFirstSandbox = resolve;
  });

  const server = await startMockCloudServer({
    async onHttp({ method, path, headers, body }) {
      const token = String(headers.authorization || '').replace(/^Bearer\s+/i, '');
      const spaceHdr = String(headers['x-wisle-space-id'] || '');
      recorded.push({ path, token, body });
      if (method === 'GET' && path === '/api/v1/auth/me') {
        if (token === 'tok_A') {
          return {
            status: 200,
            json: {
              ok: true,
              data: {
                user: { id: 'usr_A', username: 'alice', displayName: 'Alice' },
                activeSpace: {
                  id: 'spc_own',
                  name: 'Owned',
                  kind: 'personal',
                  role: 'owner',
                  ownerUserId: 'usr_A',
                  sandboxMachineSize: 's_1c2g',
                  sandboxConfigAllowed: ownRedeemed,
                },
                spaces: [
                  {
                    id: 'spc_own',
                    name: 'Owned',
                    kind: 'personal',
                    role: 'owner',
                    ownerUserId: 'usr_A',
                    sandboxMachineSize: 's_1c2g',
                    sandboxConfigAllowed: ownRedeemed,
                  },
                  {
                    id: 'spc_team',
                    name: 'Team',
                    kind: 'team',
                    role: 'admin',
                    ownerUserId: 'usr_owner2',
                    sandboxMachineSize: 's_1c2g',
                    sandboxConfigAllowed: false,
                  },
                ],
              },
            },
          };
        }
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              user: { id: 'usr_B', username: 'bob', displayName: 'Bob' },
              spaces: [
                { id: 'spc_B', name: 'Bob Space', kind: 'personal', role: 'owner', ownerUserId: 'usr_B', sandboxMachineSize: 's_1c2g', sandboxConfigAllowed: true },
              ],
            },
          },
        };
      }
      if (method === 'GET' && path === '/api/v1/billing/account') {
        if (deferTokA && token === 'tok_A') {
          await firstBillingGate;
          return { status: 200, json: { ok: true, data: { balanceCents: 100, currency: 'USD', subscription: { planId: 'free', planName: 'Free', enforcementEnabled: true } } } };
        }
        if (token === 'tok_A' && spaceHdr === 'spc_team') {
          return { status: 200, json: { ok: true, data: { balanceCents: 200, currency: 'USD', subscription: { subscriptionId: 'sub_team', planId: 'free', planName: 'Free', enforcementEnabled: true } } } };
        }
        return { status: 200, json: { ok: true, data: { balanceCents: 900, currency: 'USD', subscription: { subscriptionId: 'sub_max', planId: 'max', planName: 'Max', enforcementEnabled: true } } } };
      }
      if (method === 'GET' && path === '/api/v1/billing/ledger') {
        return { status: 200, json: { ok: true, data: { items: [] } } };
      }
      if (method === 'POST' && path === '/api/v1/billing/redeem') {
        const subMeta = {
          includedComputeMinutes: 18000,
          usedComputeMinutes: 0,
          remainingComputeMinutes: 18000,
          allowCloudSandbox: true,
          allowHandoff: true,
          allowBundleSync: true,
          enforcementEnabled: true,
        };
        if (deferTokA && token === 'tok_A') {
          await firstRedeemGate;
          if (body?.spaceId === 'spc_own') ownRedeemed = true;
          return {
            status: 200,
            json: { ok: true, data: { subscription: { subscriptionId: 'sub_A', planId: 'pro', planName: 'Pro', ...subMeta }, redemption: { id: 'red_A', planId: 'pro', action: 'activate', grantedMinutes: 18000, durationDays: 30 } } },
          };
        }
        if (body?.spaceId === 'spc_own') ownRedeemed = true;
        return {
          status: 200,
          json: { ok: true, data: { subscription: { subscriptionId: 'sub_B', planId: 'max', planName: 'Max', ...subMeta }, redemption: { id: 'red_B', planId: 'max', action: 'upgrade', grantedMinutes: 18000, durationDays: 30 } } },
        };
      }
      if (method === 'PATCH' && path === '/api/v1/spaces/spc_own/sandbox-config') {
        if (deferTokA) await firstSandboxGate;
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              id: 'spc_own',
              name: 'Owned',
              kind: 'personal',
              role: 'owner',
              ownerUserId: 'usr_A',
              sandboxMachineSize: 'm_2c4g',
              sandboxMachineSizeExplicit: true,
              sandboxConfigAllowed: true,
            },
          },
        };
      }
      return null;
    },
  });

  try {
    const sessionA = saveCloudSession({
      serverOrigin: server.baseUrl,
      accessToken: 'tok_A',
      user: { id: 'usr_A', username: 'alice', displayName: 'Alice' },
      activeSpaceId: 'spc_own',
      spaces: [
        { id: 'spc_own', name: 'Owned', kind: 'personal', role: 'owner', ownerUserId: 'usr_A', sandboxMachineSize: 's_1c2g', sandboxConfigAllowed: false },
        { id: 'spc_team', name: 'Team', kind: 'team', role: 'admin', ownerUserId: 'usr_owner2', sandboxMachineSize: 's_1c2g', sandboxConfigAllowed: false },
      ],
    }, storage);

    assert.equal(resolveOwnedRedeemSpaceId(sessionA, 'spc_own'), 'spc_own');
    assert.equal(resolveOwnedRedeemSpaceId(sessionA, 'spc_team'), '');

    const runtimeCloud = { spaces: [...sessionA.spaces] };
    const uiForm = {
      billing: null,
      billingKey: '',
      billingLoading: false,
      billingError: '',
      redeemCode: 'PERSONAL-CODE',
      redeemBusy: false,
      redeemMessage: '',
      redeemError: '',
      machineSizeBusy: false,
      machineSizeMessage: '',
      machineSizeError: '',
      bundleBusy: false,
      bundleExported: null,
      bundleImportText: '',
      bundleMessage: '',
      bundleError: '',
    };

    // P2-2: non-owner admin space omits spaceId, sets personal hint message, and NEVER overwrites shared Space's Free billing
    await loadBillingSummaryState({ form: uiForm, session: sessionA, spaceId: 'spc_team', force: true });
    assert.equal(uiForm.billing?.subscription?.planId, 'free');
    await runSubscriptionRedeem({
      form: uiForm,
      session: sessionA,
      spaceId: 'spc_team',
      activeSpace: sessionA.spaces[1],
      cloud: runtimeCloud,
      storage,
    });
    const nonOwnerRedeem = recorded.find((r) => r.path === '/api/v1/billing/redeem');
    assert.ok(nonOwnerRedeem);
    assert.equal(nonOwnerRedeem.body.code, 'PERSONAL-CODE');
    assert.equal('spaceId' in nonOwnerRedeem.body, false);
    assert.match(uiForm.redeemMessage, /个人账户/);
    assert.equal(uiForm.billing?.subscription?.planId, 'free');

    // P2-3: owned-space redeem refreshes /api/v1/auth/me and unlocks sandboxConfigAllowed in storage + runtimeCloud
    uiForm.redeemCode = 'OWN-PRO-CODE';
    await runSubscriptionRedeem({
      form: uiForm,
      session: sessionA,
      spaceId: 'spc_own',
      activeSpace: sessionA.spaces[0],
      cloud: runtimeCloud,
      storage,
    });
    assert.equal(loadCloudSession(storage)?.spaces[0].sandboxConfigAllowed, true);
    assert.equal(runtimeCloud.spaces[0].sandboxConfigAllowed, true);
    assert.equal(uiForm.billing?.subscription?.planId, 'max');

    // P1-2: race across session switch on the same serverOrigin
    deferTokA = true;
    let liveSession = sessionA;
    let liveSpaceId = 'spc_own';
    const getLiveState = () => ({ session: liveSession, spaceId: liveSpaceId });

    const staleBillingPromise = loadBillingSummaryState({
      form: uiForm,
      session: sessionA,
      spaceId: 'spc_own',
      force: true,
      getLiveState,
    });
    uiForm.redeemCode = 'CODE-A';
    const staleRedeemPromise = runSubscriptionRedeem({
      form: uiForm,
      session: sessionA,
      spaceId: 'spc_own',
      activeSpace: sessionA.spaces[0],
      cloud: runtimeCloud,
      storage,
      getLiveState,
    });
    const staleSandboxPromise = runSpaceSandboxConfigUpdate({
      form: uiForm,
      session: sessionA,
      cloud: runtimeCloud,
      spaceId: 'spc_own',
      machineSize: 'm_2c4g',
      storage,
      getLiveState,
    });

    // Switch account on the same server + reset UI cache + start newer billing/redeem for B
    const sessionB = saveCloudSession({
      serverOrigin: server.baseUrl,
      accessToken: 'tok_B',
      user: { id: 'usr_B', username: 'bob', displayName: 'Bob' },
      activeSpaceId: 'spc_B',
      spaces: [
        { id: 'spc_B', name: 'Bob Space', kind: 'personal', role: 'owner', ownerUserId: 'usr_B', sandboxMachineSize: 's_1c2g' },
      ],
    }, storage);
    liveSession = sessionB;
    liveSpaceId = 'spc_B';
    resetCloudSessionUiCache(uiForm);

    const billingBPromise = loadBillingSummaryState({
      form: uiForm,
      session: sessionB,
      spaceId: 'spc_B',
      force: true,
      getLiveState,
    });
    await billingBPromise;
    assert.equal(uiForm.billing?.account?.balanceCents, 900);
    assert.equal(uiForm.billing?.subscription?.planId, 'max');

    uiForm.redeemCode = 'CODE-B';
    // Start a deferred-like redeem or just finish A after resetting: verify A doesn't clobber B
    uiForm.redeemBusy = true;
    releaseFirstBilling?.();
    releaseFirstRedeem?.();
    releaseFirstSandbox?.();
    await Promise.all([staleBillingPromise, staleRedeemPromise, staleSandboxPromise]);

    // Stale A completions did NOT overwrite B's billing, did NOT write redeemMessage/machineSizeMessage,
    // did NOT mutate runtimeCloud or storage, and did NOT clear newer uiForm.redeemBusy!
    assert.equal(uiForm.billing?.subscription?.planId, 'max');
    assert.equal(uiForm.redeemMessage, '');
    assert.equal(uiForm.machineSizeMessage, '');
    assert.equal(uiForm.redeemBusy, true);
    uiForm.redeemBusy = false;
  } finally {
    releaseFirstBilling?.();
    releaseFirstRedeem?.();
    releaseFirstSandbox?.();
    await server.close();
  }
});

test('concurrent Space switch during redeem still refreshes account spaces without overwriting new Space form/billing', async () => {
  const storage = createMemoryStorage();
  let ownRedeemed = false;
  /** @type {(() => void) | null} */
  let releaseRedeem = null;
  /** @type {(() => void) | null} */
  let markRedeemStarted = null;
  const redeemStarted = new Promise((resolve) => {
    markRedeemStarted = resolve;
  });
  const redeemGate = new Promise((resolve) => {
    releaseRedeem = resolve;
  });

  const server = await startMockCloudServer({
    async onHttp({ method, path, headers, body }) {
      const spaceHdr = String(headers['x-wisle-space-id'] || '');
      if (method === 'GET' && path === '/api/v1/auth/me') {
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              user: { id: 'usr_A', username: 'alice', displayName: 'Alice' },
              spaces: [
                { id: 'spc_own', name: 'Owned', kind: 'personal', role: 'owner', ownerUserId: 'usr_A', sandboxMachineSize: 's_1c2g', sandboxConfigAllowed: ownRedeemed },
                { id: 'spc_team', name: 'Team', kind: 'team', role: 'admin', ownerUserId: 'usr_owner2', sandboxMachineSize: 's_1c2g', sandboxConfigAllowed: false },
              ],
            },
          },
        };
      }
      if (method === 'GET' && path === '/api/v1/billing/account') {
        if (spaceHdr === 'spc_team') {
          return { status: 200, json: { ok: true, data: { balanceCents: 222, currency: 'USD', subscription: { subscriptionId: 'sub_team', planId: 'free', planName: 'Free', enforcementEnabled: true } } } };
        }
        return { status: 200, json: { ok: true, data: { balanceCents: 888, currency: 'USD', subscription: { subscriptionId: 'sub_own', planId: 'pro', planName: 'Pro', enforcementEnabled: true } } } };
      }
      if (method === 'GET' && path === '/api/v1/billing/ledger') {
        return { status: 200, json: { ok: true, data: { items: [] } } };
      }
      if (method === 'POST' && path === '/api/v1/billing/redeem') {
        markRedeemStarted?.();
        await redeemGate;
        if (body?.spaceId === 'spc_own') ownRedeemed = true;
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              subscription: {
                subscriptionId: 'sub_own',
                planId: 'pro',
                planName: 'Pro',
                includedComputeMinutes: 18000,
                usedComputeMinutes: 0,
                remainingComputeMinutes: 18000,
                allowCloudSandbox: true,
                allowHandoff: true,
                allowBundleSync: true,
                enforcementEnabled: true,
              },
              redemption: { id: 'red_cross', planId: 'pro', action: 'activate', grantedMinutes: 18000, durationDays: 30 },
            },
          },
        };
      }
      if (method === 'PATCH' && path === '/api/v1/spaces/spc_own/sandbox-config') {
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              id: 'spc_own',
              name: 'Owned',
              kind: 'personal',
              role: 'owner',
              ownerUserId: 'usr_A',
              sandboxMachineSize: 'm_2c4g',
              sandboxMachineSizeExplicit: true,
              sandboxConfigAllowed: true,
            },
          },
        };
      }
      return null;
    },
  });

  try {
    const session = saveCloudSession({
      serverOrigin: server.baseUrl,
      accessToken: 'tok_cross',
      user: { id: 'usr_A', username: 'alice', displayName: 'Alice' },
      activeSpaceId: 'spc_own',
      spaces: [
        { id: 'spc_own', name: 'Owned', kind: 'personal', role: 'owner', ownerUserId: 'usr_A', sandboxMachineSize: 's_1c2g', sandboxConfigAllowed: false },
        { id: 'spc_team', name: 'Team', kind: 'team', role: 'admin', ownerUserId: 'usr_owner2', sandboxMachineSize: 's_1c2g', sandboxConfigAllowed: false },
      ],
    }, storage);
    const runtimeCloud = { spaces: [...session.spaces] };
    let liveSpaceId = 'spc_own';
    const getLiveState = () => ({ session: loadCloudSession(storage), spaceId: liveSpaceId });
    const uiForm = {
      billing: null,
      billingKey: '',
      billingLoading: false,
      billingError: '',
      redeemCode: 'CROSS-SPACE-CODE',
      redeemBusy: false,
      redeemMessage: '',
      redeemError: '',
      machineSizeBusy: false,
      machineSizeMessage: '',
      machineSizeError: '',
      bundleBusy: false,
      bundleExported: null,
      bundleImportText: '',
      bundleMessage: '',
      bundleError: '',
    };

    const redeemPromise = runSubscriptionRedeem({
      form: uiForm,
      session,
      spaceId: 'spc_own',
      activeSpace: session.spaces[0],
      cloud: runtimeCloud,
      storage,
      getLiveState,
    });
    await redeemStarted;

    // Switch Space mid-flight on the same account
    setActiveCloudSpace('spc_team', storage);
    liveSpaceId = 'spc_team';
    resetCloudSpaceUiCache(uiForm);

    releaseRedeem?.();
    await redeemPromise;

    // activeSpaceId stays spc_team, spaces refreshed sandboxConfigAllowed=true, spc_team form message clean, billing is spc_team!
    assert.equal(loadCloudSession(storage)?.activeSpaceId, 'spc_team');
    assert.equal(loadCloudSession(storage)?.spaces[0].sandboxConfigAllowed, true);
    assert.equal(runtimeCloud.spaces[0].sandboxConfigAllowed, true);
    assert.equal(uiForm.redeemMessage, '');
    assert.equal(uiForm.billing?.account?.balanceCents, 222);
    assert.equal(uiForm.billing?.subscription?.planId, 'free');
  } finally {
    releaseRedeem?.();
    await server.close();
  }
});

test('PATCH sandbox-config protects patched space fields per spaceId while applying other space updates from /api/v1/auth/me', async () => {
  const storage = createMemoryStorage();
  /** @type {(() => void) | null} */
  let markAuthMeStarted = null;
  /** @type {(() => void) | null} */
  let releaseAuthMe = null;
  const authMeStarted = new Promise((resolve) => {
    markAuthMeStarted = resolve;
  });
  const authMeGate = new Promise((resolve) => {
    releaseAuthMe = resolve;
  });

  const server = await startMockCloudServer({
    async onHttp({ method, path }) {
      if (method === 'GET' && path === '/api/v1/auth/me') {
        markAuthMeStarted?.();
        await authMeGate;
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              user: { id: 'usr_A', username: 'alice', displayName: 'Alice' },
              spaces: [
                { id: 'spc_own', name: 'Owned', kind: 'personal', role: 'owner', ownerUserId: 'usr_A', sandboxMachineSize: 's_1c2g', sandboxMachineSizeExplicit: false, sandboxConfigAllowed: true },
                { id: 'spc_B', name: 'Team B', kind: 'team', role: 'admin', ownerUserId: 'usr_B', sandboxMachineSize: 's_1c2g', sandboxConfigAllowed: true },
              ],
            },
          },
        };
      }
      if (method === 'GET' && path === '/api/v1/billing/account') {
        return { status: 200, json: { ok: true, data: { balanceCents: 500, currency: 'USD', subscription: { subscriptionId: 'sub_own', planId: 'pro', planName: 'Pro', enforcementEnabled: true } } } };
      }
      if (method === 'GET' && path === '/api/v1/billing/ledger') {
        return { status: 200, json: { ok: true, data: { items: [] } } };
      }
      if (method === 'POST' && path === '/api/v1/billing/redeem') {
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              subscription: {
                subscriptionId: 'sub_own',
                planId: 'pro',
                planName: 'Pro',
                includedComputeMinutes: 18000,
                usedComputeMinutes: 0,
                remainingComputeMinutes: 18000,
                allowCloudSandbox: true,
                allowHandoff: true,
                allowBundleSync: true,
                enforcementEnabled: true,
              },
              redemption: { id: 'red_1', planId: 'pro', action: 'activate', grantedMinutes: 18000, durationDays: 30 },
            },
          },
        };
      }
      if (method === 'PATCH' && path === '/api/v1/spaces/spc_own/sandbox-config') {
        return {
          status: 200,
          json: {
            ok: true,
            data: {
              id: 'spc_own',
              name: 'Owned',
              kind: 'personal',
              role: 'owner',
              ownerUserId: 'usr_A',
              sandboxMachineSize: 'm_2c4g',
              sandboxMachineSizeExplicit: true,
              sandboxConfigAllowed: true,
            },
          },
        };
      }
      return null;
    },
  });

  try {
    const session = saveCloudSession({
      serverOrigin: server.baseUrl,
      accessToken: 'tok_patch_race',
      user: { id: 'usr_A', username: 'alice', displayName: 'Alice' },
      activeSpaceId: 'spc_own',
      spaces: [
        { id: 'spc_own', name: 'Owned', kind: 'personal', role: 'owner', ownerUserId: 'usr_A', sandboxMachineSize: 's_1c2g', sandboxMachineSizeExplicit: false, sandboxConfigAllowed: true },
        { id: 'spc_B', name: 'Team B', kind: 'team', role: 'admin', ownerUserId: 'usr_B', sandboxMachineSize: 's_1c2g', sandboxConfigAllowed: false },
      ],
    }, storage);
    const runtimeCloud = { spaces: [...session.spaces] };
    const uiForm = {
      billing: null,
      billingKey: '',
      billingLoading: false,
      billingError: '',
      redeemCode: 'RACE-CODE',
      redeemBusy: false,
      redeemMessage: '',
      redeemError: '',
      machineSizeBusy: false,
      machineSizeMessage: '',
      machineSizeError: '',
      spacesSyncSeq: 0,
      spacePatchSeqById: {},
      patchedSpaceFieldsById: {},
      bundleBusy: false,
      bundleExported: null,
      bundleImportText: '',
      bundleMessage: '',
      bundleError: '',
    };

    const redeemPromise = runSubscriptionRedeem({
      form: uiForm,
      session,
      spaceId: 'spc_own',
      activeSpace: session.spaces[0],
      cloud: runtimeCloud,
      storage,
    });
    await authMeStarted;

    // PATCH succeeds while redeem's older /auth/me is still in flight
    await runSpaceSandboxConfigUpdate({
      form: uiForm,
      session,
      cloud: runtimeCloud,
      spaceId: 'spc_own',
      machineSize: 'm_2c4g',
      storage,
    });
    assert.equal(loadCloudSession(storage)?.spaces.find((s) => s.id === 'spc_own')?.sandboxMachineSize, 'm_2c4g');

    // Now release the stale /auth/me (carrying stale spc_own=s_1c2g and updated spc_B.sandboxConfigAllowed=true):
    // spc_own keeps m_2c4g + sandboxMachineSizeExplicit=true, while spc_B picks up sandboxConfigAllowed=true!
    releaseAuthMe?.();
    await redeemPromise;
    const savedSpaces = loadCloudSession(storage)?.spaces ?? [];
    assert.equal(savedSpaces.find((s) => s.id === 'spc_own')?.sandboxMachineSize, 'm_2c4g');
    assert.equal(savedSpaces.find((s) => s.id === 'spc_own')?.sandboxMachineSizeExplicit, true);
    assert.equal(savedSpaces.find((s) => s.id === 'spc_B')?.sandboxConfigAllowed, true);
    assert.equal(runtimeCloud.spaces.find((s) => s.id === 'spc_own')?.sandboxMachineSize, 'm_2c4g');
    assert.equal(runtimeCloud.spaces.find((s) => s.id === 'spc_own')?.sandboxMachineSizeExplicit, true);
    assert.equal(runtimeCloud.spaces.find((s) => s.id === 'spc_B')?.sandboxConfigAllowed, true);
  } finally {
    releaseAuthMe?.();
    await server.close();
  }
});
