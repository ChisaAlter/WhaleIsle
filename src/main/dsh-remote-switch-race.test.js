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
  const getJson = async (routePath) => {
    const route = routes.get(routePath);
    assert.ok(route, `missing route ${routePath}`);
    const req = Readable.from([]);
    req.method = 'GET';
    req.url = routePath;
    req.headers = {};
    const res = makeRes();
    await route.handler(req, res);
    return { status: res.statusCode, json: res.json };
  };
  const dispose = () => {
    for (const cleanup of cleanups) {
      try { cleanup(); } catch { /* Best-effort cleanup */ }
    }
  };
  return { ctx, tools, getJson, postJson, dispose };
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
    const savedRec = savedReg.list[0];
    const machineId = savedRec.id;
    assert.equal(keyStore.get(savedRec.passwordSecretKey || machineId), 'pw-fast-b');
    assert.equal(keyStore.size, 1);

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

test('superseded rw_connect never overwrites existing machine keychain password', async () => {
  await withHarnessEnv(async ({ apply, homeDir, ctx, tools, postJson }) => {
    const regDir = path.join(homeDir, 'remote-workspaces');
    fs.mkdirSync(regDir, { recursive: true });
    fs.writeFileSync(path.join(regDir, 'machines.json'), JSON.stringify({
      list: [
        { id: 'm-1', name: 'Host 1', host: 'h1.example', port: 22, username: 'alice', credentialBackend: 'windows', password: '', passwordSet: true },
        { id: 'm-2', name: 'Host 2', host: 'h2.example', port: 22, username: 'bob', credentialBackend: 'plain', password: 'pw-2' },
      ],
      currentId: null,
    }), 'utf8');

    const keyStore = new Map([['m-1', 'pw-original']]);
    const executed = [];
    let releasePersist = null;
    await apply(ctx, baseConfig(), {
      Client: makeFakeSshClient({ executed }),
      platformBackend: () => 'windows',
      getSecret: async (key) => keyStore.get(key) || '',
      deleteSecret: async (key) => { keyStore.delete(key); },
      persistPassword: ({ machineId, password }) => new Promise((resolve) => {
        releasePersist = () => {
          keyStore.set(machineId, password);
          resolve({ stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' });
        };
      }),
    });

    const rwConnect = tools.get('rw_connect');
    const pStale = rwConnect.execute({ host: 'h1.example', username: 'alice', port: 22, password: 'pw-stale-bad' });
    await new Promise((r) => setTimeout(r, 15));
    const pM2 = postJson('/dsh-remote/current', { id: 'm-2' });
    await new Promise((r) => setTimeout(r, 15));

    releasePersist();
    const [resStale, resM2] = await Promise.all([pStale, pM2]);
    assert.equal(resM2.status, 200);
    assert.match(resStale.text, /superseded/i);
    assert.equal(keyStore.size, 1);
    assert.equal(keyStore.get('m-1'), 'pw-original');

    const resM1 = await postJson('/dsh-remote/current', { id: 'm-1' });
    assert.equal(resM1.status, 200);
    const resHome = await postJson('/dsh-remote/home', {});
    assert.equal(resHome.status, 200);
    assert.equal(executed.some((e) => e.host === 'h1.example' && e.password === 'pw-original'), true);
    assert.equal(executed.some((e) => e.password === 'pw-stale-bad'), false);
  });
});

test('404 /dsh-remote/current neither blocks delete pool clear nor disrupts an in-flight switch', async () => {
  await withHarnessEnv(async ({ apply, homeDir, ctx, postJson }) => {
    const regDir = path.join(homeDir, 'remote-workspaces');
    fs.mkdirSync(regDir, { recursive: true });
    fs.writeFileSync(path.join(regDir, 'machines.json'), JSON.stringify({
      list: [
        { id: 'm-del', name: 'Del', host: 'old.example', port: 22, username: 'alice', credentialBackend: 'windows', password: '' },
        { id: 'm-a', name: 'Host A', host: 'a.example', port: 22, username: 'alice', credentialBackend: 'windows', password: '' },
      ],
      currentId: null,
    }), 'utf8');

    const executed = [];
    let releaseSecretA = null;
    const pendingDeletes = [];
    await apply(ctx, baseConfig(), {
      Client: makeFakeSshClient({ executed }),
      getSecret: (key) => {
        if (key === 'm-del') return Promise.resolve('pw-del');
        if (key === 'm-a') return new Promise((resolve) => { releaseSecretA = () => resolve('pw-a'); });
        return Promise.resolve('');
      },
      deleteSecret: () => new Promise((resolve) => { pendingDeletes.push(resolve); }),
    });

    // Sub-case A: 404 selection during delete must NOT block clearing m-del's active pool.
    assert.equal((await postJson('/dsh-remote/current', { id: 'm-del' })).status, 200);
    const pDelete = postJson('/dsh-remote/machines', { action: 'delete', id: 'm-del' });
    await new Promise((r) => setTimeout(r, 15));
    const pMissing = postJson('/dsh-remote/current', { id: 'does-not-exist' });
    await new Promise((r) => setTimeout(r, 15));
    for (const resolve of pendingDeletes) resolve();
    const [resDel, resMissing] = await Promise.all([pDelete, pMissing]);
    assert.equal(resMissing.status, 404);
    assert.equal(resDel.status, 200);
    assert.equal(resDel.json.currentId, null);
    const homeAfterDel = await postJson('/dsh-remote/home', {});
    assert.equal(homeAfterDel.json.home, null);

    // Sub-case B: 404 selection during slow secret lookup must NOT interrupt valid switch to m-a.
    const pSwitchA = postJson('/dsh-remote/current', { id: 'm-a' });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal((await postJson('/dsh-remote/current', { id: 'does-not-exist' })).status, 404);
    releaseSecretA();
    const resSwitchA = await pSwitchA;
    assert.equal(resSwitchA.status, 200);
    assert.equal(resSwitchA.json.host, 'a.example');
  });
});

test('queued delete cannot supersede a newer rw_connect and deleting old current preserves newer ephemeral session', async () => {
  await withHarnessEnv(async ({ apply, homeDir, ctx, tools, getJson, postJson }) => {
    const regDir = path.join(homeDir, 'remote-workspaces');
    fs.mkdirSync(regDir, { recursive: true });
    fs.writeFileSync(path.join(regDir, 'machines.json'), JSON.stringify({
      list: [
        { id: 'm-del', name: 'Del', host: 'del.example', port: 22, username: 'alice', credentialBackend: 'windows', password: '' },
        { id: 'm-cur', name: 'Cur', host: 'cur.example', port: 22, username: 'alice', credentialBackend: 'windows', password: '' },
      ],
      currentId: null,
    }), 'utf8');

    const keyStore = new Map([['m-del', 'pw-del'], ['m-cur', 'pw-cur']]);
    let releaseSlowAdd = null;
    const pendingDeletes = [];
    let holdDeletes = false;
    await apply(ctx, baseConfig(), {
      Client: makeFakeSshClient({ executed: [] }),
      platformBackend: () => 'windows',
      getSecret: async (key) => keyStore.get(key) || '',
      deleteSecret: (key) => {
        keyStore.delete(key);
        if (holdDeletes) return new Promise((resolve) => { pendingDeletes.push(resolve); });
        return Promise.resolve();
      },
      persistPassword: ({ machineId, password }) => {
        if (password === 'pw-queue-blocker') {
          return new Promise((resolve) => {
            releaseSlowAdd = () => {
              keyStore.set(machineId, password);
              resolve({ stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' });
            };
          });
        }
        keyStore.set(machineId, password);
        return Promise.resolve({ stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' });
      },
    });

    // Sub-case A: blocked queue with delete(m-del) ahead of rw_connect(b.example) must let rw_connect succeed.
    const rwConnect = tools.get('rw_connect');
    const pAddBlocker = postJson('/dsh-remote/machines', {
      action: 'add',
      host: 'blocker.example',
      username: 'alice',
      password: 'pw-queue-blocker',
      encryptPassword: true,
    });
    await new Promise((r) => setTimeout(r, 15));
    const pQueuedDel = postJson('/dsh-remote/machines', { action: 'delete', id: 'm-del' });
    await new Promise((r) => setTimeout(r, 15));
    const pNewConnect = rwConnect.execute({ host: 'b.example', username: 'bob', port: 22, password: 'pw-b' });
    await new Promise((r) => setTimeout(r, 15));
    releaseSlowAdd();

    const [resAdd, resDel, resConnectB] = await Promise.all([pAddBlocker, pQueuedDel, pNewConnect]);
    assert.equal(resAdd.status, 200);
    assert.equal(resDel.status, 200);
    assert.match(resConnectB.text, /Connected to b\.example/);

    // Sub-case B: deleting current machine m-cur while rw_connect(save:false) switches to ephemeral keeps ephemeral alive.
    assert.equal((await postJson('/dsh-remote/current', { id: 'm-cur' })).status, 200);
    holdDeletes = true;
    const pDelCur = postJson('/dsh-remote/machines', { action: 'delete', id: 'm-cur' });
    await new Promise((r) => setTimeout(r, 15));
    const resEph = await rwConnect.execute({ host: 'eph.example', username: 'eve', port: 22, password: 'pw-eph', save: false });
    assert.match(resEph.text, /Connected to eph\.example/);
    for (const resolve of pendingDeletes) resolve();
    assert.equal((await pDelCur).status, 200);

    const statusRes = await getJson('/dsh-remote/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.json.host, 'eph.example');
    assert.equal(statusRes.json.activeSource, 'ephemeral');
    assert.equal(statusRes.json.currentId, null);
  });
});

test('delete(A) during pending or queued rw_connect(B) unbinds A cleanly on failure and lets succeeding B take over', async () => {
  await withHarnessEnv(async ({ apply, homeDir, ctx, tools, getJson, postJson }) => {
    const regDir = path.join(homeDir, 'remote-workspaces');
    fs.mkdirSync(regDir, { recursive: true });
    fs.writeFileSync(path.join(regDir, 'machines.json'), JSON.stringify({
      list: [
        { id: 'm-a', name: 'Host A', host: 'a.example', port: 22, username: 'alice', credentialBackend: 'windows', password: '' },
      ],
      currentId: null,
    }), 'utf8');

    const keyStore = new Map([['m-a', 'pw-a']]);
    let holdPersistMode = 'normal';
    let releasePersist = null;
    await apply(ctx, baseConfig(), {
      Client: makeFakeSshClient({ executed: [] }),
      platformBackend: () => 'windows',
      getSecret: async (key) => keyStore.get(key) || '',
      deleteSecret: async (key) => { keyStore.delete(key); },
      persistPassword: ({ machineId, password }) => {
        if (holdPersistMode === 'fail-blocked') {
          return new Promise((_resolve, reject) => {
            releasePersist = () => reject(new Error('fixture keychain write failed'));
          });
        }
        if (holdPersistMode === 'succeed-blocked') {
          return new Promise((resolve) => {
            releasePersist = () => {
              keyStore.set(machineId, password);
              resolve({ stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' });
            };
          });
        }
        keyStore.set(machineId, password);
        return Promise.resolve({ stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' });
      },
    });

    // Sub-case A: A is committed active -> rw_connect(B) claims pending & blocks in persistPassword ->
    // delete(A) runs -> rw_connect(B) fails -> pool must be empty (not bound to deleted A).
    assert.equal((await postJson('/dsh-remote/current', { id: 'm-a' })).status, 200);
    const rwConnect = tools.get('rw_connect');
    holdPersistMode = 'fail-blocked';
    const pConnectFail = rwConnect.execute({ host: 'b-fail.example', username: 'bob', port: 22, password: 'pw-b' });
    await new Promise((r) => setTimeout(r, 15));
    const pDeleteA = postJson('/dsh-remote/machines', { action: 'delete', id: 'm-a' });
    await new Promise((r) => setTimeout(r, 15));
    releasePersist();
    const [delARes] = await Promise.all([pDeleteA, assert.rejects(() => pConnectFail, /fixture keychain write failed/)]);
    assert.equal(delARes.status, 200);
    assert.equal(delARes.json.currentId, null);
    const homeAfterFail = await postJson('/dsh-remote/home', {});
    assert.equal(homeAfterFail.status, 200);
    assert.equal(homeAfterFail.json.home, null);

    // Sub-case B: Re-add A2 as current -> queue rw_connect(B2) -> delete(A2) runs ahead -> B2 still succeeds.
    holdPersistMode = 'normal';
    const addA2 = await postJson('/dsh-remote/machines', {
      action: 'add',
      host: 'a2.example',
      username: 'alice',
      password: 'pw-a2',
      encryptPassword: false,
    });
    const a2Id = addA2.json.machine.id;
    assert.equal((await postJson('/dsh-remote/current', { id: a2Id })).status, 200);

    holdPersistMode = 'succeed-blocked';
    const pConnectB2 = rwConnect.execute({ host: 'b2.example', username: 'bob', port: 22, password: 'pw-b2' });
    await new Promise((r) => setTimeout(r, 15));
    const pDeleteA2 = postJson('/dsh-remote/machines', { action: 'delete', id: a2Id });
    await new Promise((r) => setTimeout(r, 15));
    releasePersist();
    const [delA2Res, resB2] = await Promise.all([pDeleteA2, pConnectB2]);
    assert.equal(delA2Res.status, 200);
    assert.match(resB2.text, /Connected to b2\.example/);
    const statusAfterB2 = await getJson('/dsh-remote/status');
    assert.equal(statusAfterB2.status, 200);
    assert.equal(statusAfterB2.json.host, 'b2.example');
    assert.equal(statusAfterB2.json.activeSource, 'machine');
  });
});

test('/dsh-remote/workspace and /dsh-remote/mirror anchor validation and persistence to committed owner and reject 409 on mid-flight switch', async () => {
  await withHarnessEnv(async ({ apply, homeDir, ctx, postJson }) => {
    const regDir = path.join(homeDir, 'remote-workspaces');
    fs.mkdirSync(regDir, { recursive: true });
    fs.writeFileSync(path.join(regDir, 'machines.json'), JSON.stringify({
      list: [
        { id: 'm-a', name: 'Host A', host: 'a.example', port: 22, username: 'alice', credentialBackend: 'windows', password: '' },
        { id: 'm-b', name: 'Host B', host: 'b.example', port: 22, username: 'bob', credentialBackend: 'windows', password: '' },
      ],
      currentId: null,
    }), 'utf8');

    let holdSecretB = true;
    let releaseSecretB = null;
    let releaseStatA = null;
    class SftpRaceClient extends EventEmitter {
      connect() { queueMicrotask(() => this.emit('ready')); }
      end() {}
      destroy() {}
      exec(_cmd, opts, cb) {
        if (typeof opts === 'function') cb = opts;
        const stream = new EventEmitter();
        stream.stderr = new EventEmitter();
        stream.end = () => {};
        stream.destroy = () => {};
        queueMicrotask(() => {
          stream.emit('data', Buffer.from('ok\n'));
          stream.emit('close', 0, null);
        });
        cb(null, stream);
      }
      sftp(cb) {
        cb(null, {
          on() {},
          end() {},
          stat(targetPath, done) {
            if (targetPath === '/from-a-midflight') {
              releaseStatA = () => done(null, { isDirectory: () => true });
              return;
            }
            done(null, { isDirectory: () => true });
          },
        });
      }
    }

    await apply(ctx, baseConfig(), {
      Client: SftpRaceClient,
      getSecret: (key) => {
        if (key === 'm-a') return Promise.resolve('pw-a');
        if (key === 'm-b' && holdSecretB) return new Promise((resolve) => { releaseSecretB = () => resolve('pw-b'); });
        if (key === 'm-b') return Promise.resolve('pw-b');
        return Promise.resolve('');
      },
    });

    // 1) A is committed active; start switch to B (holds in getSecret), meanwhile /dsh-remote/workspace validates on A ->
    //    must persist '/work-a' onto A's record (NOT B!).
    assert.equal((await postJson('/dsh-remote/current', { id: 'm-a' })).status, 200);
    const pSwitchB = postJson('/dsh-remote/current', { id: 'm-b' });
    await new Promise((r) => setTimeout(r, 15));
    const wsDuringPending = await postJson('/dsh-remote/workspace', { path: '/work-a' });
    assert.equal(wsDuringPending.status, 200);

    // 2) Now start /dsh-remote/mirror while B finishes switching onto pool -> must return 409 superseded.
    releaseSecretB();
    assert.equal((await pSwitchB).status, 200);
    const diskMid = JSON.parse(fs.readFileSync(path.join(regDir, 'machines.json'), 'utf8'));
    const recA = diskMid.list.find((m) => m.id === 'm-a');
    const recB = diskMid.list.find((m) => m.id === 'm-b');
    assert.equal(recA.workspace, '/work-a');
    assert.equal(recB.workspace || '', '');

    // Also verify /dsh-remote/mirror aborts with 409 if pool target switches while sftp.stat is in flight.
    holdSecretB = false;
    assert.equal((await postJson('/dsh-remote/current', { id: 'm-a' })).status, 200);
    const pMirrorRace = postJson('/dsh-remote/mirror', { path: '/from-a-midflight' });
    await new Promise((r) => setTimeout(r, 15));
    await postJson('/dsh-remote/current', { id: 'm-b' });
    releaseStatA();
    const mirrorRes = await pMirrorRace;
    assert.equal(mirrorRes.status, 409);
    assert.equal(mirrorRes.json.superseded, true);
  });
});

test('lazy pool resolvers stay bound to committed machine during pending setCurrent and failed workspace persist keeps status unchanged', async () => {
  await withHarnessEnv(async ({ apply, homeDir, ctx, getJson, postJson }) => {
    const regDir = path.join(homeDir, 'remote-workspaces');
    const regFile = path.join(regDir, 'machines.json');
    fs.mkdirSync(regDir, { recursive: true });
    fs.writeFileSync(regFile, JSON.stringify({
      list: [
        { id: 'm-a', name: 'Host A', host: 'a.example', port: 22, username: 'alice', credentialBackend: 'windows', password: '', workspace: '/initial-a' },
        { id: 'm-b', name: 'Host B', host: 'b.example', port: 22, username: 'bob', credentialBackend: 'windows', password: '', workspace: '/initial-b' },
      ],
      currentId: null,
    }), 'utf8');

    const connectRecords = [];
    const sockets = [];
    let secretACalls = 0;
    let releaseSecretB = null;
    class ResolverCheckClient extends EventEmitter {
      connect(opts) {
        this._opts = opts;
        connectRecords.push({ host: opts.host, password: opts.password });
        sockets.push(this);
        this.exec = (cmd, execOpts, cb) => {
          if (typeof execOpts === 'function') cb = execOpts;
          const stream = new EventEmitter();
          stream.stderr = new EventEmitter();
          queueMicrotask(() => {
            stream.emit('data', Buffer.from(`ok:${opts.host}\n`));
            stream.emit('close', 0, null);
          });
          cb(null, stream);
        };
        this.sftp = (cb) => {
          cb(null, {
            on() {},
            end() {},
            stat(_p, done) { done(null, { isDirectory: () => true }); },
          });
        };
        queueMicrotask(() => this.emit('ready'));
      }
      end() {}
    }

    await apply(ctx, baseConfig(), {
      Client: ResolverCheckClient,
      getSecret: (key) => {
        if (key === 'm-a') {
          secretACalls += 1;
          return Promise.resolve(secretACalls === 1 ? '' : 'pw-a');
        }
        if (key === 'm-b') return new Promise((resolve) => { releaseSecretB = () => resolve('pw-b'); });
        return Promise.resolve('');
      },
    });

    assert.equal((await postJson('/dsh-remote/current', { id: 'm-a' })).status, 200);
    assert.equal((await postJson('/dsh-remote/home', {})).status, 200);
    // Drop m-a's cached socket while leaving config.password empty so next connect uses pool.passwordResolver.
    sockets.at(-1).emit('close');
    // Reset in-flight secret transition by switching into pending setCurrent(m-b), which sets store.currentId='m-b' before blocking.
    const pSwitchB = postJson('/dsh-remote/current', { id: 'm-b' });
    await new Promise((r) => setTimeout(r, 15));

    // Reconnecting m-a's still-committed pool while m-b's secret lookup is pending must resolve pw-a, NOT pw-b.
    const execDuringPending = await postJson('/dsh-remote/home', {});
    assert.equal(execDuringPending.status, 200);
    assert.equal(connectRecords.some((c) => c.host === 'a.example' && c.password === 'pw-a'), true);
    assert.equal(connectRecords.some((c) => c.host === 'a.example' && c.password === 'pw-b'), false);
    assert.ok(secretACalls >= 2, `expected lazy pool.passwordResolver to read m-a after reconnect, got ${secretACalls}`);

    releaseSecretB();
    assert.equal((await pSwitchB).status, 200);

    // Block saveMachines on disk during /dsh-remote/workspace -> must return 500 and leave status().workspace unchanged.
    fs.rmSync(regFile, { force: true });
    fs.mkdirSync(regFile);
    const badWs = await postJson('/dsh-remote/workspace', { path: '/bad-new' });
    assert.equal(badWs.status, 500);
    assert.equal(badWs.json.ok, false);
    const st = await getJson('/dsh-remote/status');
    assert.equal(st.status, 200);
    assert.equal(st.json.workspace, '/initial-b');
  });
});

test('editing active machine by same ID keeps pool resolvers on committed snapshot until pool switches and isolates unowned forwards', async () => {
  await withHarnessEnv(async ({ apply, homeDir, ctx, postJson }) => {
    const regDir = path.join(homeDir, 'remote-workspaces');
    fs.mkdirSync(regDir, { recursive: true });
    fs.writeFileSync(path.join(regDir, 'machines.json'), JSON.stringify({
      list: [
        {
          id: 'm-1',
          name: 'Box V1',
          host: 'v1.example',
          port: 22,
          username: 'alice',
          credentialBackend: 'windows',
          password: '',
          passwordSet: true,
          proxy: { host: 'jump1.example', port: 22, username: 'j1', password: '', passwordSet: true },
        },
        {
          id: 'saved-other',
          name: 'Other Saved',
          host: 'other.example',
          port: 22,
          username: 'bob',
          credentialBackend: 'plain',
          password: 'pw-other',
        },
      ],
      currentId: null,
    }), 'utf8');
    fs.writeFileSync(path.join(regDir, 'forwards.json'), JSON.stringify({
      defs: [
        { id: 'fwd-saved', direction: 'local', listenPort: 19001, targetHost: '127.0.0.1', targetPort: 8001, autoStart: true, machineId: 'saved-other' },
        { id: 'fwd-unowned', direction: 'local', listenPort: 19002, targetHost: '127.0.0.1', targetPort: 8002, autoStart: true, machineId: null },
      ],
    }), 'utf8');

    const keyStore = new Map([
      ['m-1', 'pw-v1'],
      ['m-1.proxy-password', 'px-v1'],
    ]);
    const sockets = [];
    const connectOpts = [];
    const forwardCalls = [];
    let readCount = 0;

    class FullClient extends EventEmitter {
      connect(opts) {
        this._opts = opts;
        connectOpts.push({ host: opts.host, password: opts.password, proxyPassword: opts.proxy?.password || '' });
        sockets.push(this);
        this.exec = (_cmd, execOpts, cb) => {
          if (typeof execOpts === 'function') cb = execOpts;
          const stream = new EventEmitter();
          stream.stderr = new EventEmitter();
          queueMicrotask(() => {
            stream.emit('data', Buffer.from('ok\n'));
            stream.emit('close', 0, null);
          });
          cb(null, stream);
        };
        this.forwardOut = (_srcIp, _srcPort, host, port, cb) => {
          forwardCalls.push({ host, port });
          if (host === 'v1.example') {
            const chan = new EventEmitter();
            chan.destroy = () => {};
            chan.end = () => {};
            chan.write = () => true;
            chan.pause = () => chan;
            chan.resume = () => chan;
            cb(null, chan);
            return;
          }
          cb(new Error('probe stop'));
        };
        queueMicrotask(() => this.emit('ready'));
      }
      end() {}
    }

    const cfg = baseConfig();
    await apply(ctx, cfg, {
      Client: FullClient,
      platformBackend: () => 'windows',
      getSecret: async (key) => {
        readCount += 1;
        return keyStore.get(key) || '';
      },
      deleteSecret: async (key) => { keyStore.delete(key); },
      persistPassword: async ({ machineId, password }) => {
        keyStore.set(machineId, password);
        return { stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' };
      },
    });

    // 1) Connect m-1 (v1), then edit same ID m-1 -> v2 while pool stays on v1.
    assert.equal((await postJson('/dsh-remote/current', { id: 'm-1' })).status, 200);
    assert.equal((await postJson('/dsh-remote/home', {})).status, 200);
    const editRes = await postJson('/dsh-remote/machines', {
      action: 'update',
      id: 'm-1',
      name: 'Box V2',
      host: 'v2.example',
      port: 22,
      username: 'alice',
      password: 'pw-v2',
      encryptPassword: true,
      proxy: { host: 'jump2.example', port: 22, username: 'j2', password: 'px-v2' },
    });
    assert.equal(editRes.status, 200);
    // V1 keys MUST remain intact while pool still holds v1 snapshot.
    assert.equal(keyStore.get('m-1'), 'pw-v1');
    assert.equal(keyStore.get('m-1.proxy-password'), 'px-v1');

    // Force reconnect on active v1 pool while clearing config in-memory secret copies.
    const prevReads = readCount;
    cfg.password = '';
    if (cfg.proxy) cfg.proxy.password = '';
    sockets.at(-1).emit('close');
    // Direct reconnect hits pool.passwordResolver + pool.proxyPasswordResolver -> must resolve v1 secrets, never v2.
    assert.equal((await postJson('/dsh-remote/home', {})).status, 200);
    assert.ok(readCount >= prevReads + 2);
    assert.equal(connectOpts.some((c) => c.host === 'v1.example' && c.password === 'pw-v1'), true);
    assert.equal(connectOpts.some((c) => c.host === 'jump1.example' && c.password === 'px-v1'), true);
    assert.equal(connectOpts.some((c) => c.password === 'pw-v2' || c.password === 'px-v2'), false);

    // Switch to saved-other (releases v1 snapshot and deletes deferred v1 keys while keeping v2 keys).
    assert.equal((await postJson('/dsh-remote/current', { id: 'saved-other' })).status, 200);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(keyStore.has('m-1'), false);
    assert.equal(keyStore.has('m-1.proxy-password'), false);

    // 2) Direct /dsh-remote/connect (unowned) must NEVER auto-start saved-other's port forward.
    const directRes = await postJson('/dsh-remote/connect', {
      host: 'direct.example',
      port: 22,
      username: 'u',
      password: 'p',
    });
    assert.equal(directRes.status, 200);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(forwardCalls.some((f) => f.port === 8001), false);
  });
});
