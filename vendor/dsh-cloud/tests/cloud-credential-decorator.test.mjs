import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTERNAL_SECRETS_KEY,
  storeInternalSecrets,
} from '../../dsh-shared/lib/internal-secret.mjs';
import { apply as applyHostPlugin } from '../lib/index.js';
import {
  registerCloudCredentialDecorator,
  resolveCredentialControlConfig,
  sanitizeCloudCredentialRecord,
} from '../lib/cloud-credential-decorator.js';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createFakeCredsCtx(credentials) {
  const injectedDeps = [];
  const effects = [];
  const ctx = {
    credentials,
    provide: () => undefined,
    effect(fn, label) {
      const cleanup = fn();
      effects.push({ label, cleanup });
      return cleanup;
    },
    inject(deps, cb) {
      injectedDeps.push(deps);
      return cb(ctx);
    },
  };
  return { ctx, injectedDeps, effects };
}

test('cloud-credential-decorator stays completely inactive without desktop install url and token', () => {
  assert.equal(resolveCredentialControlConfig({ env: {} }), null);
  assert.equal(resolveCredentialControlConfig({ env: { DSH_DESKTOP_INSTALL_URL: 'http://127.0.0.1:9999' } }), null);

  const originalResolve = async () => ({ value: 'sk-local', source: 'local' });
  const base = { resolve: originalResolve };
  const { ctx, injectedDeps } = createFakeCredsCtx(base);
  const handle = registerCloudCredentialDecorator(ctx, { env: {} });
  assert.equal(handle.active, false);
  assert.equal(injectedDeps.length, 0);
  assert.equal(base.resolve, originalResolve);
  handle.dispose();
});

test('sanitizeCloudCredentialRecord strips refresh credentials and enforces >300_000ms TTL safety margin', () => {
  const nowMs = 1_700_000_000_000;
  const sanitized = sanitizeCloudCredentialRecord({
    record: {
      kind: 'grant',
      payload: {
        type: 'oauth',
        access: 'atk-safe',
        refresh: 'rtk-must-strip',
        refreshToken: 'rtk-must-strip-2',
        refresh_token: 'rtk-must-strip-3',
        clientSecret: 'sec-must-strip',
        client_secret: 'sec-must-strip-2',
        expires: nowMs + 600_000,
        accountId: 'acc-1',
      },
    },
  }, () => nowMs);

  assert.deepEqual(sanitized, {
    kind: 'grant',
    payload: {
      type: 'oauth',
      access: 'atk-safe',
      expires: nowMs + 600_000,
      accountId: 'acc-1',
    },
  });
  assert.equal(Object.hasOwn(sanitized.payload, 'refresh'), false);
  assert.equal(Object.hasOwn(sanitized.payload, 'refreshToken'), false);
  assert.equal(Object.hasOwn(sanitized.payload, 'refresh_token'), false);
  assert.equal(Object.hasOwn(sanitized.payload, 'clientSecret'), false);
  assert.equal(Object.hasOwn(sanitized.payload, 'client_secret'), false);

  assert.throws(
    () => sanitizeCloudCredentialRecord({
      record: {
        kind: 'grant',
        payload: { type: 'oauth', access: 'atk-short', expires: nowMs + 300_000 },
      },
    }, () => nowMs),
    (err) => err?.code === 'CREDENTIAL_TTL_TOO_SHORT',
  );

  assert.throws(
    () => sanitizeCloudCredentialRecord({
      authKind: 'oauth',
      expires: nowMs + 900_000,
    }, () => nowMs),
    (err) => err?.code === 'CREDENTIAL_INVALID',
  );
});

test('cloud-credential-decorator intercepts read calls, falls back on miss/outage, keeps write methods untouched, and restores original methods', async () => {
  const nowMs = 1_700_000_000_000;
  const writeLog = [];

  class LocalCredentials {
    async resolve(ref) { return { value: `local:${ref}`, source: 'local-file' }; }
    async describe(ref) { return { configured: true, source: 'local-file', writable: true, masked: ref }; }
    async readRecord(key) { return { kind: 'api-key', key: `local-key:${key}` }; }
    async listRecords() { return [{ key: 'local:only', kind: 'api-key' }, { key: 'shared:key', kind: 'api-key' }]; }
    async set(ref, value) { writeLog.push(['set', ref, value]); return true; }
    async unset(ref) { writeLog.push(['unset', ref]); return true; }
    async modifyRecord(key, fn) { writeLog.push(['modifyRecord', key, typeof fn]); return 'modified'; }
    async deleteRecord(key) { writeLog.push(['deleteRecord', key]); return true; }
  }

  const base = new LocalCredentials();
  const origSet = base.set;
  const origUnset = base.unset;
  const origModify = base.modifyRecord;
  const origDelete = base.deleteRecord;

  const requests = [];
  let mode = 'normal';
  const fetchImpl = async (url, init) => {
    requests.push({ url, init, body: JSON.parse(init.body) });
    if (mode === 'network-down') {
      throw new Error('control socket closed');
    }
    const { action, ref, key } = JSON.parse(init.body);
    if (action === 'resolve-ref' && ref === 'api_key:anthropic') {
      return jsonResponse({ ok: true, hit: true, value: 'sk-cloud-ant', source: 'cloud-sync' });
    }
    if (action === 'describe-ref' && ref === 'api_key:anthropic') {
      return jsonResponse({ ok: true, hit: true, info: { configured: true, source: 'cloud-sync', writable: false, masked: 'sk-...ant' } });
    }
    if (action === 'read-record' && key === 'oauth:openai') {
      return jsonResponse({
        ok: true,
        hit: true,
        record: {
          kind: 'grant',
          payload: {
            type: 'oauth',
            access: 'atk-cloud',
            refresh: 'rtk-never-expose',
            refreshToken: 'rtk-never-expose-2',
            expires: nowMs + 900_000,
          },
        },
      });
    }
    if (action === 'list-records') {
      return jsonResponse({
        ok: true,
        hit: true,
        records: [
          { key: 'shared:key', kind: 'grant' },
          { key: 'cloud:new', kind: 'api-key' },
        ],
      });
    }
    return jsonResponse({ ok: true, hit: false });
  };

  const { ctx, effects } = createFakeCredsCtx(base);
  const handle = registerCloudCredentialDecorator(ctx, {
    env: {
      DSH_DESKTOP_INSTALL_URL: 'http://127.0.0.1:43120/',
      DSH_DESKTOP_INSTALL_TOKEN: 'secret-token-1',
    },
    fetchImpl,
    now: () => nowMs,
  });
  assert.equal(handle.active, true);

  // Mode A cloud hits
  assert.deepEqual(await base.resolve('api_key:anthropic'), { value: 'sk-cloud-ant', source: 'cloud-sync' });
  assert.equal(requests[0].url, 'http://127.0.0.1:43120/desktop/cloud-credentials');
  assert.equal(requests[0].init.headers.Authorization, 'Bearer secret-token-1');

  assert.deepEqual(await base.describe('api_key:anthropic'), {
    configured: true,
    source: 'cloud-sync',
    writable: false,
    masked: 'sk-...ant',
  });

  const rec = await base.readRecord('oauth:openai');
  assert.deepEqual(rec, {
    kind: 'grant',
    payload: { type: 'oauth', access: 'atk-cloud', expires: nowMs + 900_000 },
  });

  const listed = await base.listRecords();
  assert.deepEqual(listed, [
    { key: 'local:only', kind: 'api-key' },
    { key: 'shared:key', kind: 'grant' },
    { key: 'cloud:new', kind: 'api-key' },
  ]);

  // Misses fall through to native base cleanly
  assert.deepEqual(await base.resolve('api_key:local-only'), { value: 'local:api_key:local-only', source: 'local-file' });
  assert.deepEqual(await base.readRecord('local-key-1'), { kind: 'api-key', key: 'local-key:local-key-1' });

  // Non-strict channel outage falls back cleanly
  mode = 'network-down';
  assert.deepEqual(await base.resolve('api_key:anthropic'), { value: 'local:api_key:anthropic', source: 'local-file' });

  // Write methods remain identical references and operate untouched on base
  assert.equal(base.set, origSet);
  assert.equal(base.unset, origUnset);
  assert.equal(base.modifyRecord, origModify);
  assert.equal(base.deleteRecord, origDelete);
  await base.set('ref1', 'val1');
  await base.unset('ref1');
  await base.modifyRecord('k1', () => ({}));
  await base.deleteRecord('k1');
  assert.equal(writeLog.length, 4);

  // Disposing restores prototype lookup cleanly and ceases network calls
  mode = 'normal';
  const countBeforeDispose = requests.length;
  assert.equal(effects.length, 1);
  effects[0].cleanup();
  assert.equal(Object.getOwnPropertyDescriptor(base, 'resolve'), undefined);
  assert.equal(base.resolve, LocalCredentials.prototype.resolve);
  assert.deepEqual(await base.resolve('api_key:anthropic'), { value: 'local:api_key:anthropic', source: 'local-file' });
  assert.equal(requests.length, countBeforeDispose);
});

test('cloud-credential-decorator throws in strict mode on outage and restores own property descriptors on host apply', async () => {
  const customResolve = async (ref) => ({ value: `own:${ref}`, source: 'own' });
  const credObj = {
    resolve: customResolve,
    describe: async () => ({ configured: true, source: 'own', writable: true }),
    readRecord: async () => undefined,
    listRecords: async () => [],
  };
  const { ctx } = createFakeCredsCtx(credObj);
  const handle = registerCloudCredentialDecorator(ctx, {
    env: {
      DSH_DESKTOP_INSTALL_URL: 'http://127.0.0.1:43120',
      DSH_DESKTOP_INSTALL_TOKEN: 'tok-strict',
      WISLE_CLOUD_CREDENTIALS_STRICT: '1',
    },
    fetchImpl: async () => {
      throw new Error('control down');
    },
  });
  await assert.rejects(
    () => credObj.resolve('api_key:openai'),
    (err) => err?.code === 'CREDENTIAL_CHANNEL_UNAVAILABLE',
  );
  handle.dispose();
  assert.equal(credObj.resolve, customResolve);
  assert.deepEqual(await credObj.resolve('api_key:openai'), { value: 'own:api_key:openai', source: 'own' });

  // Verify process.env.DSH_DESKTOP_INSTALL_TOKEN never falls back when internalSecret store is empty,
  // and apply(ctx) in lib/index.js activates via storeInternalSecrets(...) instead.
  const prevUrl = process.env.DSH_DESKTOP_INSTALL_URL;
  const prevEnvToken = process.env.DSH_DESKTOP_INSTALL_TOKEN;
  const prevIsolated = process.env.WISLE_RUNNER_ISOLATED;
  const prevSecretsStore = globalThis[INTERNAL_SECRETS_KEY];

  process.env.DSH_DESKTOP_INSTALL_URL = 'http://127.0.0.1:43999';
  process.env.DSH_DESKTOP_INSTALL_TOKEN = 'env-token-must-not-be-read';
  delete process.env.WISLE_RUNNER_ISOLATED;
  try {
    storeInternalSecrets([]);
    assert.equal(resolveCredentialControlConfig(), null);
    assert.equal(resolveCredentialControlConfig({ env: process.env }), null);
    const leakedCtx = createFakeCredsCtx({
      resolve: customResolve,
      describe: credObj.describe,
      readRecord: credObj.readRecord,
      listRecords: credObj.listRecords,
    });
    const deniedHandle = registerCloudCredentialDecorator(leakedCtx.ctx);
    assert.equal(deniedHandle.active, false);
    assert.equal(leakedCtx.injectedDeps.length, 0);
    assert.equal(leakedCtx.ctx.credentials.resolve, customResolve);

    delete process.env.DSH_DESKTOP_INSTALL_TOKEN;
    storeInternalSecrets([['DSH_DESKTOP_INSTALL_TOKEN', 'tok-apply']]);
    const appCtx = createFakeCredsCtx({
      resolve: customResolve,
      describe: credObj.describe,
      readRecord: credObj.readRecord,
      listRecords: credObj.listRecords,
    });
    applyHostPlugin(appCtx.ctx);
    assert.deepEqual(appCtx.injectedDeps, [['credentials']]);
    assert.notEqual(appCtx.ctx.credentials.resolve, customResolve);
    appCtx.effects.forEach((e) => e.cleanup?.());
    assert.equal(appCtx.ctx.credentials.resolve, customResolve);
  } finally {
    if (prevUrl === undefined) delete process.env.DSH_DESKTOP_INSTALL_URL;
    else process.env.DSH_DESKTOP_INSTALL_URL = prevUrl;
    if (prevEnvToken === undefined) delete process.env.DSH_DESKTOP_INSTALL_TOKEN;
    else process.env.DSH_DESKTOP_INSTALL_TOKEN = prevEnvToken;
    if (prevIsolated === undefined) delete process.env.WISLE_RUNNER_ISOLATED;
    else process.env.WISLE_RUNNER_ISOLATED = prevIsolated;
    if (prevSecretsStore === undefined) delete globalThis[INTERNAL_SECRETS_KEY];
    else globalThis[INTERNAL_SECRETS_KEY] = prevSecretsStore;
  }
});
