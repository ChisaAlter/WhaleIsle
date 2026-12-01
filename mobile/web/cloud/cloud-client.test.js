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
  startExternalAuth,
} from './cloud-client.js';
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

  saveCloudSession({ serverOrigin: 'https://cloud.wisle.ai', accessToken: 'jwt2' }, storage);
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
