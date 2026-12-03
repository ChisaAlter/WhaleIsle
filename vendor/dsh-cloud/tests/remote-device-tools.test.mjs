import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  apply as applyHostPlugin,
  name as hostPluginName,
} from '../lib/index.js';
import {
  isRemoteDeviceToolsEnabled,
  registerRemoteDeviceTools,
  resolveRemoteDeviceToolsConfig,
} from '../lib/remote-device-tools.js';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(TESTS_DIR, '..');

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function createFakeToolsCtx() {
  const registered = new Map();
  const injectedDeps = [];
  const effects = [];
  const unregistered = [];
  const ctx = {
    effect(fn, label) {
      const cleanup = fn();
      effects.push({ label, cleanup });
      return cleanup;
    },
    tools: {
      register(tool) {
        registered.set(tool.name, tool);
        return () => {
          unregistered.push(tool.name);
          registered.delete(tool.name);
        };
      },
    },
    inject(deps, cb) {
      injectedDeps.push(deps);
      return cb(ctx);
    },
  };
  return { ctx, registered, injectedDeps, effects, unregistered };
}

test('remote-device-tools statically exposes only the exact 8 allowed wisle_* tool names', () => {
  const source = fs.readFileSync(path.join(PLUGIN_ROOT, 'lib', 'remote-device-tools.js'), 'utf8');
  const matches = [...source.matchAll(/name:\s*['"]([a-z][a-z0-9_]*)['"]/g)].map((m) => m[1]);
  assert.deepEqual(matches, [
    'wisle_local_devices',
    'wisle_local_exec',
    'wisle_handoff_capture',
    'wisle_handoff_restore',
    'wisle_handoff_release',
    'wisle_dev_loop_start',
    'wisle_dev_loop_status',
    'wisle_dev_loop_stop',
  ]);
});

test('remote-device-tools activation fence causes zero injections and zero side effects outside isolated cloud runners', async () => {
  const cases = [
    {},
    { WISLE_RUNNER_ISOLATED: '0', WISLE_CLOUD_CONTROL_URL: 'https://cloud.wisle.dev', WISLE_SPACE_ID: 'sp-1' },
    { WISLE_RUNNER_ISOLATED: '1', WISLE_CLOUD_CONTROL_URL: '', WISLE_SPACE_ID: 'sp-1' },
    { WISLE_RUNNER_ISOLATED: '1', WISLE_CLOUD_CONTROL_URL: 'https://cloud.wisle.dev', WISLE_SPACE_ID: '   ' },
  ];

  for (const env of cases) {
    assert.equal(resolveRemoteDeviceToolsConfig(env), null);
    assert.equal(isRemoteDeviceToolsEnabled(env), false);
    const { ctx, registered, injectedDeps } = createFakeToolsCtx();
    const fetchCalls = [];
    const handle = registerRemoteDeviceTools(ctx, {
      env,
      fetchImpl: async (...args) => {
        fetchCalls.push(args);
        return jsonResponse({ ok: true });
      },
    });
    assert.equal(handle.active, false);
    assert.equal(await handle.ready, false);
    assert.equal(injectedDeps.length, 0);
    assert.equal(registered.size, 0);
    assert.equal(fetchCalls.length, 0);
    handle.dispose();
  }
});

test('host lib/index.js keeps pure local desktop unaffected when isolated/control envs are unset', () => {
  const prevKeys = {
    WISLE_RUNNER_ISOLATED: process.env.WISLE_RUNNER_ISOLATED,
    WISLE_CLOUD_CONTROL_URL: process.env.WISLE_CLOUD_CONTROL_URL,
    WISLE_SPACE_ID: process.env.WISLE_SPACE_ID,
    DSH_DESKTOP_INSTALL_URL: process.env.DSH_DESKTOP_INSTALL_URL,
  };
  delete process.env.WISLE_RUNNER_ISOLATED;
  delete process.env.WISLE_CLOUD_CONTROL_URL;
  delete process.env.WISLE_SPACE_ID;
  delete process.env.DSH_DESKTOP_INSTALL_URL;

  try {
    const provided = [];
    const injected = [];
    applyHostPlugin({
      provide: (k, v) => provided.push([k, v]),
      inject: (deps, cb) => {
        injected.push(deps);
        cb({});
      },
    });
    assert.equal(hostPluginName, 'dsh-cloud');
    assert.deepEqual(provided.map(([k]) => k), ['cloudStatus']);
    assert.equal(injected.length, 0);
  } finally {
    for (const [k, v] of Object.entries(prevKeys)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

const RPC_MOCK_RESPONSES = {
  'subprocess.exec': () => ({ exitCode: 0, stdout: 'build ok', stderr: '' }),
  handoff_capture: () => ({
    snapshotId: 'snap-7',
    baseSha: 'commit-base-0',
    snapshotCommitSha: 'commit-snap-7',
    refName: 'refs/wisle/handoffs/snap-7',
    bundleSha256: 'cafebabe',
    packBase64: 'UEFDS19DQVBUVVJF',
  }),
  handoff_restore: (params) => ({ worktreePath: params.targetWorktreePath, restored: true }),
  handoff_release: (params) => ({ released: true, snapshotId: params.snapshotId }),
  worktree_delete: (params) => ({ removed: true, worktreePath: params.worktreePath }),
  dev_loop_start: () => ({ loopId: 'loop-1', status: 'running' }),
  'ports.forward': () => ({ forwardId: 'fwd-5173', localPort: 5173 }),
  dev_loop_status: () => ({ loopId: 'loop-1', running: true, logs: ['ready'] }),
  'ports.list': () => ({ forwards: [{ forwardId: 'fwd-5173', targetPort: 5173 }] }),
  dev_loop_stop: () => ({ loopId: 'loop-1', stopped: true }),
  'ports.close': (params) => ({ forwardId: params.forwardId, closed: true }),
};

function handleSpaceHttpMock(method, url) {
  if (method === 'GET' && url.endsWith('/api/v1/spaces/sp-alpha/devices')) {
    return jsonResponse({
      ok: true,
      data: {
        items: [
          { deviceId: 'dev-online', status: 'online_idle', name: 'Workstation' },
          { deviceId: 'dev-busy', status: 'busy', name: 'BuildBox' },
          { deviceId: 'dev-off', status: 'offline', name: 'Laptop' },
        ],
      },
    });
  }
  if (method === 'GET' && url.endsWith('/api/v1/spaces/sp-fallback/devices')) {
    return new Response('Not Found', { status: 404 });
  }
  if (method === 'GET' && url.endsWith('/api/v1/devices?spaceId=sp-fallback')) {
    return jsonResponse({ ok: true, devices: [{ deviceId: 'dev-fb', status: 'online' }] });
  }
  if (method === 'POST' && url.endsWith('/api/v1/spaces/sp-alpha/handoffs')) {
    return jsonResponse({ ok: true, data: { handoffId: 'ho-staged-1', spaceId: 'sp-alpha' } });
  }
  if (method === 'GET' && url.endsWith('/api/v1/spaces/sp-alpha/handoffs/ho-staged-1')) {
    return jsonResponse({
      ok: true,
      data: {
        handoffId: 'ho-staged-1',
        patchPayload: JSON.stringify({
          format: 'wisle-git-pack-v1',
          snapshotCommitSha: 'commit-snap-9',
          refName: 'refs/wisle/handoffs/ho-staged-1',
          bundleSha256: 'deadbeef',
          packBase64: 'UEFDSw==',
          baseSha: 'commit-base-0',
          fingerprint: { headSha: 'commit-base-0', statusHash: 'dirty-source-fp' },
        }),
      },
    });
  }
  if (method === 'DELETE' && url.endsWith('/api/v1/spaces/sp-alpha/handoffs/ho-staged-1')) {
    return jsonResponse({ ok: true, data: { deleted: true, handoffId: 'ho-staged-1' } });
  }
  return null;
}

test('remote-device-tools mounts all 8 tools via @deepseek-ai/dsh-tools defineTool and handles HTTP/RPC lifecycle', async () => {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    requests.push({ method, url, headers: init.headers, body });

    const spaceRes = handleSpaceHttpMock(method, url);
    if (spaceRes) return spaceRes;

    if (method === 'POST' && url.endsWith('/api/v1/devices/dev-online/rpc')) {
      const handler = RPC_MOCK_RESPONSES[body?.method];
      if (handler) return jsonResponse({ ok: true, data: { result: handler(body.params || {}) } });
    }
    return jsonResponse({ ok: false, error: { code: 'UNEXPECTED', message: `${method} ${url}` } }, 500);
  };

  const env = {
    WISLE_RUNNER_ISOLATED: '1',
    WISLE_CLOUD_CONTROL_URL: 'https://cloud.wisle.dev/',
    WISLE_SPACE_ID: 'sp-alpha',
    WISLE_CLOUD_CONTROL_TOKEN: 'ctrl-token-xyz',
    WISLE_ACTOR_USER_ID: 'usr-actor',
    WISLE_EXECUTION_OWNER_ID: 'usr-owner',
    DSH_HARNESS_ROOT: path.resolve(PLUGIN_ROOT, '..', 'deepseek-harness'),
  };

  const { ctx, registered, effects, unregistered } = createFakeToolsCtx();
  const handle = registerRemoteDeviceTools(ctx, { env, fetchImpl });
  assert.equal(handle.active, true);
  assert.equal(await handle.ready, true);
  assert.equal(registered.size, 8);

  // 1) wisle_local_devices (+ onlineOnly filter + 404 fallback)
  const devRes = await registered.get('wisle_local_devices').execute({ onlineOnly: true });
  assert.equal(devRes.ok, true);
  assert.equal(devRes.totalCount, 3);
  assert.equal(devRes.onlineCount, 2);
  assert.deepEqual(devRes.devices.map((d) => d.deviceId), ['dev-online', 'dev-busy']);
  assert.equal(requests[0].headers.Authorization, 'Bearer ctrl-token-xyz');
  assert.equal(requests[0].headers['X-Wisle-Space-Id'], 'sp-alpha');
  assert.equal(requests[0].headers['X-Wisle-Actor-User-Id'], 'usr-actor');
  assert.equal(requests[0].headers['X-Wisle-Execution-Owner-Id'], 'usr-owner');

  const fbRes = await registered.get('wisle_local_devices').execute({ spaceId: 'sp-fallback' });
  assert.equal(fbRes.ok, true);
  assert.deepEqual(fbRes.devices.map((d) => d.deviceId), ['dev-fb']);

  // 2) wisle_local_exec
  const execRes = await registered.get('wisle_local_exec').execute({
    deviceId: 'dev-online',
    command: 'npm',
    args: ['test'],
    cwd: 'D:\\repo',
    standingGrantId: 'sg-9',
    sessionId: 'ses-1',
    timeoutMs: 15_000,
  });
  assert.equal(execRes.ok, true);
  assert.equal(execRes.result.exitCode, 0);

  // 3) wisle_handoff_capture (+ stageToCloud)
  const capRes = await registered.get('wisle_handoff_capture').execute({
    deviceId: 'dev-online',
    repoPath: 'D:\\repos\\wisle-app',
    includePackBase64: true,
    stageToCloud: true,
    branch: 'feat/sync',
  });
  assert.equal(capRes.ok, true);
  assert.equal(capRes.capture.snapshotId, 'snap-7');
  assert.equal(capRes.staged.handoffId, 'ho-staged-1');

  // 4) wisle_handoff_restore (+ fetch handoffId + run buildCommand)
  const restRes = await registered.get('wisle_handoff_restore').execute({
    deviceId: 'dev-online',
    handoffId: 'ho-staged-1',
    targetWorktreePath: 'D:\\repos\\wisle-app\\.wt',
    buildCommand: 'npm',
    buildArgs: ['run', 'build'],
  });
  assert.equal(restRes.ok, true);
  assert.equal(restRes.restored.restored, true);
  assert.equal(restRes.buildResult.exitCode, 0);
  const restoreReq = requests.find((r) => r.body?.method === 'handoff_restore');
  assert.equal(restoreReq.body.params.packBase64, 'UEFDSw==');
  assert.equal(restoreReq.body.params.expectedBundleSha256, 'deadbeef');
  assert.equal(restoreReq.body.params.expectedBaseSha, 'commit-base-0');
  assert.equal(restoreReq.body.params.expectedFingerprint, undefined);

  // 5) wisle_handoff_release (+ worktree_delete + cloud DELETE + validation error)
  const relErr = await registered.get('wisle_handoff_release').execute({});
  assert.equal(relErr.ok, false);
  assert.equal(relErr.code, 'VALIDATION_ERROR');

  const relRes = await registered.get('wisle_handoff_release').execute({
    deviceId: 'dev-online',
    handoffId: 'ho-staged-1',
    repoPath: 'D:\\repos\\wisle-app',
    worktreePath: 'D:\\repos\\wisle-app\\.wt',
    removeWorktree: true,
    force: true,
  });
  assert.equal(relRes.ok, true);
  assert.equal(relRes.localRelease.released, true);
  assert.equal(relRes.worktreeRemoved.removed, true);
  assert.equal(relRes.cloudRelease.deleted, true);

  // 6-8) wisle_dev_loop_start, status, stop (+ ports forward/list/close)
  const startRes = await registered.get('wisle_dev_loop_start').execute({
    deviceId: 'dev-online',
    command: 'npm',
    args: ['run', 'dev'],
    cwd: 'D:\\repos\\wisle-app',
    targetPort: 5173,
  });
  assert.equal(startRes.ok, true);
  assert.equal(startRes.loop.loopId, 'loop-1');
  assert.equal(startRes.portForward.forwardId, 'fwd-5173');

  const statusRes = await registered.get('wisle_dev_loop_status').execute({
    deviceId: 'dev-online',
    loopId: 'loop-1',
    includePorts: true,
  });
  assert.equal(statusRes.ok, true);
  assert.equal(statusRes.status.running, true);
  assert.equal(statusRes.ports.forwards.length, 1);

  const stopRes = await registered.get('wisle_dev_loop_stop').execute({
    deviceId: 'dev-online',
    loopId: 'loop-1',
    forwardId: 'fwd-5173',
  });
  assert.equal(stopRes.ok, true);
  assert.equal(stopRes.stopped.stopped, true);
  assert.equal(stopRes.portClosed.closed, true);

  // Dispose cleans up all 8 registered tools
  assert.equal(effects.length, 1);
  effects[0].cleanup();
  assert.equal(registered.size, 0);
  assert.equal(unregistered.length, 8);
});

test('remote-device-tools produces clear structured errors for 402, 403, 413, 429, 503, and channel errors', async () => {
  let nextResponse = () => jsonResponse({}, 402);
  const env = {
    WISLE_RUNNER_ISOLATED: '1',
    WISLE_CLOUD_CONTROL_URL: 'https://cloud.wisle.dev',
    WISLE_SPACE_ID: 'sp-err',
    WISLE_CLOUD_CONTROL_TOKEN: 'tok-err',
    DSH_HARNESS_ROOT: path.resolve(PLUGIN_ROOT, '..', 'deepseek-harness'),
  };
  const { ctx, registered } = createFakeToolsCtx();
  const handle = registerRemoteDeviceTools(ctx, {
    env,
    fetchImpl: async () => nextResponse(),
  });
  assert.equal(await handle.ready, true);

  const execTool = registered.get('wisle_local_exec');

  nextResponse = () => new Response('', { status: 402 });
  const r402 = await execTool.execute({ deviceId: 'd1', command: 'npm' });
  assert.equal(r402.ok, false);
  assert.equal(r402.status, 402);
  assert.equal(r402.code, 'QUOTA_EXCEEDED');
  assert.equal(r402.retryable, false);

  nextResponse = () => jsonResponse({ ok: false, error: { code: 'TRUST_DENIED', message: 'seal rejected' } }, 403);
  const r403 = await execTool.execute({ deviceId: 'd1', command: 'npm' });
  assert.equal(r403.ok, false);
  assert.equal(r403.status, 403);
  assert.equal(r403.code, 'TRUST_DENIED');
  assert.match(r403.error, /seal rejected/);

  nextResponse = () => new Response('', { status: 413 });
  const r413 = await execTool.execute({ deviceId: 'd1', command: 'npm' });
  assert.equal(r413.code, 'PAYLOAD_TOO_LARGE');

  nextResponse = () => new Response('', { status: 429, headers: { 'retry-after': '15' } });
  const r429 = await execTool.execute({ deviceId: 'd1', command: 'npm' });
  assert.equal(r429.code, 'RATE_LIMITED');
  assert.equal(r429.retryable, true);
  assert.equal(r429.retryAfter, '15');

  nextResponse = () => new Response('', { status: 503 });
  const r503 = await execTool.execute({ deviceId: 'd1', command: 'npm' });
  assert.equal(r503.code, 'DEVICE_OFFLINE');
  assert.equal(r503.retryable, true);

  nextResponse = () => {
    throw new Error('ECONNREFUSED');
  };
  const rNet = await execTool.execute({ deviceId: 'd1', command: 'npm' });
  assert.equal(rNet.ok, false);
  assert.equal(rNet.code, 'CONTROL_CHANNEL_ERROR');
  assert.equal(rNet.retryable, true);
  assert.match(rNet.error, /ECONNREFUSED/);

  handle.dispose();
});

test('remote-device-tools defers ready until async tools service mounts and cleans up on dispose', async () => {
  let injectCb = null;
  const deferredCtx = {
    effect: (fn) => fn(),
    inject(deps, cb) {
      assert.deepEqual(deps, ['tools']);
      injectCb = cb;
    },
  };
  const env = {
    WISLE_RUNNER_ISOLATED: '1',
    WISLE_CLOUD_CONTROL_URL: 'https://cloud.wisle.dev',
    WISLE_SPACE_ID: 'sp-async',
    DSH_HARNESS_ROOT: path.resolve(PLUGIN_ROOT, '..', 'deepseek-harness'),
  };
  const reg = registerRemoteDeviceTools(deferredCtx, {
    env,
    fetchImpl: async () => jsonResponse({ ok: true }),
  });
  assert.equal(reg.active, true);
  assert.equal(typeof injectCb, 'function');

  const mounted = [];
  const offCalls = [];
  const cleanup = injectCb({
    tools: {
      register(tool) {
        mounted.push(tool.name);
        return () => offCalls.push(tool.name);
      },
    },
  });
  assert.equal(await reg.ready, true);
  assert.equal(mounted.length, 8);
  cleanup();
  assert.equal(offCalls.length, 8);
});
