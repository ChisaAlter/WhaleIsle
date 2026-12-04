'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { pathToFileURL } = require('url');

const MODULE_URL = pathToFileURL(path.resolve(__dirname, '..', '..', 'vendor', 'dsh-remote', 'lib', 'index.js')).href;

function makeRes() {
  const headers = {};
  const res = new EventEmitter();
  res.statusCode = 200;
  res.body = '';
  res.writeHead = (status, hdrs = {}) => {
    res.statusCode = status;
    for (const [k, v] of Object.entries(hdrs)) headers[k.toLowerCase()] = v;
  };
  res.setHeader = (key, value) => {
    headers[String(key).toLowerCase()] = value;
  };
  res.end = (chunk = '') => {
    res.body = String(chunk || '');
  };
  Object.defineProperty(res, 'json', {
    get: () => (res.body ? JSON.parse(res.body) : null),
  });
  return res;
}

function makeFakeContext() {
  const routes = new Map();
  const tools = new Map();
  const cleanups = [];
  const connection = { admit: () => ({ peer: { principal: { kind: 'owner' } } }) };
  const webServer = {
    register(route) {
      routes.set(route.path, route);
      return () => routes.delete(route.path);
    },
  };
  const serviceMap = new Map([
    ['connection', connection],
    ['webServer', webServer],
  ]);
  const registerEffect = (fn) => {
    const cleanup = typeof fn === 'function' ? fn() : null;
    if (typeof cleanup === 'function') cleanups.push(cleanup);
  };
  const ctx = {
    logger: { warn() {}, info() {}, error() {}, debug() {} },
    tools: { register: (t) => tools.set(t.name, t) },
    systemPrompt: { section() {} },
    effect: registerEffect,
    get: (name) => serviceMap.get(name),
    inject(deps, fn) {
      if (deps.every((d) => serviceMap.has(d))) {
        fn({ get: (name) => serviceMap.get(name), effect: registerEffect });
      }
    },
  };
  const postJson = async (routePath, payload) => {
    const route = routes.get(routePath);
    assert.ok(route, `missing route ${routePath}`);
    const req = Readable.from([Buffer.from(JSON.stringify(payload), 'utf8')]);
    req.method = 'POST';
    req.url = routePath;
    req.headers = { 'content-type': 'application/json' };
    const res = makeRes();
    await route.handler(req, res);
    return { status: res.statusCode, json: res.json };
  };
  const dispose = () => {
    for (const cleanup of cleanups) {
      try { cleanup(); } catch { /* Best-effort cleanup */ }
    }
  };
  return { ctx, tools, postJson, dispose };
}

function baseConfig(overrides = {}) {
  return {
    host: '',
    port: 22,
    username: 'root',
    password: '',
    privateKeyPath: '',
    passphrase: '',
    workspace: '',
    shell: 'native',
    commandTimeoutMs: 5000,
    connectTimeoutMs: 5000,
    maxOutputChars: 10000,
    maxFileBytes: 1024 * 1024,
    hostKeyMode: 'off',
    useAgent: false,
    keyboardInteractive: false,
    proxy: { host: '', port: 22, username: '', password: '', privateKeyPath: '' },
    autoPush: false,
    auditLog: false,
    encoding: 'utf-8',
    ...overrides,
  };
}

function makeFakeSshClient({ executed, onConnect }) {
  return class FakeClient extends EventEmitter {
    connect(opts) {
      this._opts = opts;
      this.exec = (cmd, _execOpts, cb) => {
        executed.push({ host: opts.host, cmd, password: opts.password });
        const stream = new EventEmitter();
        stream.stderr = new EventEmitter();
        queueMicrotask(() => {
          stream.emit('data', Buffer.from(`ok:${opts.host}\n`));
          stream.emit('close', 0, null);
        });
        cb(null, stream);
      };
      queueMicrotask(() => {
        if (onConnect) onConnect(this, opts);
        else this.emit('ready');
      });
    }
    end() {}
  };
}

async function withHarnessEnv(fn) {
  const prevHome = process.env.DSH_HOME;
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-remote-race-'));
  process.env.DSH_HOME = homeDir;
  const harness = makeFakeContext();
  try {
    const { apply } = await import(MODULE_URL);
    await fn({ apply, homeDir, ...harness });
  } finally {
    harness.dispose();
    if (prevHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevHome;
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
}

test('rw_connect drops slow superseded keychain writes and keeps newer password intact', async () => {
  await withHarnessEnv(async ({ apply, homeDir, ctx, tools, postJson }) => {
    const keyStore = new Map();
    const executed = [];
    let releaseSlowPersistA = null;
    await apply(ctx, baseConfig(), {
      Client: makeFakeSshClient({ executed }),
      platformBackend: () => 'windows',
      getSecret: async (key) => keyStore.get(key) || '',
      deleteSecret: async (key) => { keyStore.delete(key); },
      persistPassword: ({ machineId, password }) => {
        if (password === 'pw-slow-a') {
          return new Promise((resolve) => {
            releaseSlowPersistA = () => {
              keyStore.set(machineId, password);
              resolve({ stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' });
            };
          });
        }
        keyStore.set(machineId, password);
        return Promise.resolve({ stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' });
      },
    });

    const rwConnect = tools.get('rw_connect');
    assert.ok(rwConnect);
    const pSlowA = rwConnect.execute({ host: 'same.example', username: 'alice', port: 22, password: 'pw-slow-a' });
    await new Promise((r) => setTimeout(r, 15));
    const pFastB = rwConnect.execute({ host: 'same.example', username: 'alice', port: 22, password: 'pw-fast-b' });
    await new Promise((r) => setTimeout(r, 15));
    releaseSlowPersistA();

    const [resA, resB] = await Promise.all([pSlowA, pFastB]);
    assert.match(resA.text, /superseded/i);
    assert.match(resB.text, /Connected to same\.example/);

    const regFile = path.join(homeDir, 'remote-workspaces', 'machines.json');
    const savedReg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
    assert.equal(savedReg.list.length, 1);
    const machineId = savedReg.list[0].id;
    assert.equal(keyStore.get(machineId), 'pw-fast-b');

    const status = await postJson('/dsh-remote/current', { id: machineId });
    assert.equal(status.status, 200);
    assert.equal(status.json.host, 'same.example');
  });
});

test('/dsh-remote/current returns 409 superseded when slow secret lookup loses to a newer switch', async () => {
  await withHarnessEnv(async ({ apply, homeDir, ctx, postJson }) => {
    const regDir = path.join(homeDir, 'remote-workspaces');
    fs.mkdirSync(regDir, { recursive: true });
    fs.writeFileSync(path.join(regDir, 'machines.json'), JSON.stringify({
      list: [
        { id: 'm-a', name: 'Host A', host: 'a.example', port: 22, username: 'alice', credentialBackend: 'windows', password: '' },
        { id: 'm-b', name: 'Host B', host: 'b.example', port: 22, username: 'bob', credentialBackend: 'plain', password: 'pw-b' },
      ],
      currentId: null,
    }), 'utf8');

    let releaseSecretA = null;
    await apply(ctx, baseConfig(), {
      Client: makeFakeSshClient({ executed: [] }),
      getSecret: (key) => {
        if (key === 'm-a') {
          return new Promise((resolve) => {
            releaseSecretA = () => resolve('pw-a');
          });
        }
        return Promise.resolve('');
      },
    });

    const pSwitchA = postJson('/dsh-remote/current', { id: 'm-a' });
    await new Promise((r) => setTimeout(r, 15));
    const resB = await postJson('/dsh-remote/current', { id: 'm-b' });
    assert.equal(resB.status, 200);
    assert.equal(resB.json.host, 'b.example');

    releaseSecretA();
    const resA = await pSwitchA;
    assert.equal(resA.status, 409);
    assert.equal(resA.json.superseded, true);
  });
});

test('/dsh-remote/connect aborts in-flight probe with 409 and never executes onto newer host B', async () => {
  await withHarnessEnv(async ({ apply, ctx, postJson }) => {
    const executed = [];
    let releaseConnectA = null;
    await apply(ctx, baseConfig(), {
      Client: makeFakeSshClient({
        executed,
        onConnect: (client, opts) => {
          if (opts.host === 'host-a.example') {
            releaseConnectA = () => client.emit('ready');
            return;
          }
          client.emit('ready');
        },
      }),
    });

    const pConnectA = postJson('/dsh-remote/connect', { host: 'host-a.example', username: 'alice', password: 'pw-a' });
    await new Promise((r) => setTimeout(r, 15));
    const resB = await postJson('/dsh-remote/connect', { host: 'host-b.example', username: 'bob', password: 'pw-b' });
    assert.equal(resB.status, 200);
    assert.equal(resB.json.host, 'host-b.example');

    releaseConnectA();
    const resA = await pConnectA;
    assert.equal(resA.status, 409);
    assert.equal(resA.json.superseded, true);
    assert.equal(executed.some((entry) => entry.host === 'host-a.example'), false);
    assert.equal(executed.filter((entry) => entry.host === 'host-b.example' && entry.cmd === 'echo ok').length, 1);
  });
});

test('boot setImmediate restore yields to an immediate /dsh-remote/connect switch', async () => {
  await withHarnessEnv(async ({ apply, homeDir, ctx, postJson }) => {
    const regDir = path.join(homeDir, 'remote-workspaces');
    fs.mkdirSync(regDir, { recursive: true });
    fs.writeFileSync(path.join(regDir, 'machines.json'), JSON.stringify({
      list: [
        { id: 'm-boot', name: 'Boot', host: 'boot.example', port: 22, username: 'alice', credentialBackend: 'plain', password: 'pw-boot' },
      ],
      currentId: 'm-boot',
    }), 'utf8');

    const executed = [];
    await apply(ctx, baseConfig(), {
      Client: makeFakeSshClient({ executed }),
    });

    // Switch immediately before setImmediate boot restore runs.
    const resDirect = await postJson('/dsh-remote/connect', { host: 'direct.example', username: 'bob', password: 'pw-direct' });
    assert.equal(resDirect.status, 200);
    assert.equal(resDirect.json.host, 'direct.example');

    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(executed.some((entry) => entry.cmd === 'echo dsh-remote-restore'), false);
    assert.equal(executed.some((entry) => entry.host === 'boot.example'), false);
  });
});

test('/dsh-remote/machines delete removes current machine cleanly without wiping newer /dsh-remote/connect', async () => {
  await withHarnessEnv(async ({ apply, homeDir, ctx, postJson }) => {
    const regDir = path.join(homeDir, 'remote-workspaces');
    fs.mkdirSync(regDir, { recursive: true });
    fs.writeFileSync(path.join(regDir, 'machines.json'), JSON.stringify({
      list: [
        { id: 'm-del', name: 'Old', host: 'old.example', port: 22, username: 'alice', credentialBackend: 'windows', password: '' },
        { id: 'm-keep', name: 'Keep', host: 'keep.example', port: 22, username: 'alice', credentialBackend: 'plain', password: 'pw' },
      ],
      currentId: 'm-del',
    }), 'utf8');

    const pendingDeletes = [];
    await apply(ctx, baseConfig(), {
      Client: makeFakeSshClient({ executed: [] }),
      deleteSecret: () => new Promise((resolve) => { pendingDeletes.push(resolve); }),
    });

    const pDelete = postJson('/dsh-remote/machines', { action: 'delete', id: 'm-del' });
    await new Promise((r) => setTimeout(r, 15));
    const resConnect = await postJson('/dsh-remote/connect', { host: 'new.example', username: 'bob', password: 'pw-new' });
    assert.equal(resConnect.status, 200);
    assert.equal(resConnect.json.host, 'new.example');

    for (const resolve of pendingDeletes) resolve();
    const resDelete = await pDelete;
    assert.equal(resDelete.status, 200);
    assert.deepEqual(resDelete.json.machines.map((m) => m.id), ['m-keep']);
    assert.equal(resDelete.json.currentId, null);

    // The newer /dsh-remote/connect pool must remain attached to new.example after delete finishes.
    const resReprobe = await postJson('/dsh-remote/home', {});
    assert.equal(resReprobe.status, 200);
    assert.equal(resReprobe.json.home, 'ok:new.example');
  });
});
