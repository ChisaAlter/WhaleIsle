'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { withOwnedTempDir } = require('../../shared/fs-safe');
const { createCloudSessionStore, SESSION_FILENAME } = require('./session-store');

function createFakeSafeStorage({ available = true } = {}) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (text) => Buffer.from(`dpapi:${text}`, 'utf8'),
    decryptString: (buffer) => {
      const raw = buffer.toString('utf8');
      if (!raw.startsWith('dpapi:')) {
        throw new Error('bad ciphertext header');
      }
      return raw.slice('dpapi:'.length);
    },
  };
}

test('saves and loads DPAPI-encrypted cloud-session.json without plaintext on disk', async () => {
  await withOwnedTempDir('wisle-cloud-session-', async (dir) => {
    const store = createCloudSessionStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(),
      now: () => 1_796_100_000_000,
    });

    assert.equal(store.filePath, path.join(dir, SESSION_FILENAME));
    assert.equal(store.isEncryptionAvailable(), true);
    assert.deepEqual(store.load(), { status: 'empty', session: null, error: null });
    assert.equal(store.read(), null);

    const saved = store.save({
      serverOrigin: 'https://cloud.wisle.ai/some/extra/path',
      serverId: 'srv_official_1',
      serverMode: 'official',
      userId: 'usr_alice',
      email: 'alice@example.com',
      activeSpaceId: 'spc_personal',
      defaultSpaceId: 'spc_personal',
      accessToken: 'jwt-secret-access-token',
      refreshToken: 'rt-secret-refresh-token',
      expiresAtMs: 1_796_103_600_000,
    });

    assert.equal(saved.serverOrigin, 'https://cloud.wisle.ai');
    assert.equal(saved.accessToken, 'jwt-secret-access-token');

    const rawOnDisk = fs.readFileSync(store.filePath, 'utf8');
    assert.doesNotMatch(rawOnDisk, /jwt-secret-access-token/);
    assert.doesNotMatch(rawOnDisk, /rt-secret-refresh-token/);
    const envelope = JSON.parse(rawOnDisk);
    assert.equal(envelope.version, 1);
    assert.equal(envelope.scheme, 'dpapi-safeStorage-v1');

    const loaded = store.load();
    assert.equal(loaded.status, 'ok');
    assert.equal(loaded.session.userId, 'usr_alice');
    assert.equal(loaded.session.serverOrigin, 'https://cloud.wisle.ai');
    assert.equal(loaded.session.accessToken, 'jwt-secret-access-token');
    assert.equal(loaded.session.refreshToken, 'rt-secret-refresh-token');
    assert.equal(store.read()?.userId, 'usr_alice');
  });
});

test('refuses plaintext fallback when safeStorage is unavailable on save or load', async () => {
  await withOwnedTempDir('wisle-cloud-session-nokey-', async (dir) => {
    const unavailableStore = createCloudSessionStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage({ available: false }),
    });

    assert.equal(unavailableStore.isEncryptionAvailable(), false);
    assert.throws(
      () => unavailableStore.save({
        serverOrigin: 'https://cloud.wisle.ai',
        userId: 'usr_alice',
        accessToken: 'jwt-should-never-touch-disk',
      }),
      (err) => err.code === 'KEYCHAIN_UNAVAILABLE',
    );
    assert.equal(fs.existsSync(unavailableStore.filePath), false);

    // Save with keychain available, then lock keychain and confirm fail-closed.
    const availableStore = createCloudSessionStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage({ available: true }),
    });
    availableStore.save({
      serverOrigin: 'https://cloud.wisle.ai',
      userId: 'usr_alice',
      accessToken: 'jwt-encrypted-only',
    });
    const lockedRead = unavailableStore.load();
    assert.equal(lockedRead.status, 'keychain-unavailable');
    assert.equal(lockedRead.session, null);
    assert.equal(unavailableStore.read(), null);
  });
});

test('rejects plaintext session JSON planted on disk and corrupt ciphertexts', async () => {
  await withOwnedTempDir('wisle-cloud-session-corrupt-', async (dir) => {
    const store = createCloudSessionStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(),
    });

    fs.writeFileSync(
      store.filePath,
      JSON.stringify({
        serverOrigin: 'https://cloud.wisle.ai',
        userId: 'usr_attacker',
        accessToken: 'plaintext-token',
      }),
      'utf8',
    );
    assert.equal(store.load().status, 'invalid');
    assert.equal(store.read(), null);

    fs.writeFileSync(
      store.filePath,
      JSON.stringify({
        version: 1,
        scheme: 'dpapi-safeStorage-v1',
        payload: Buffer.from('not-dpapi-ciphertext', 'utf8').toString('base64'),
      }),
      'utf8',
    );
    assert.equal(store.load().status, 'decrypt-failed');
    assert.equal(store.read(), null);
  });
});

test('forbids mixing device credentials into cloud-session.json', async () => {
  await withOwnedTempDir('wisle-cloud-session-nomix-', async (dir) => {
    const store = createCloudSessionStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(),
    });

    assert.throws(
      () => store.save({
        serverOrigin: 'https://cloud.wisle.ai',
        userId: 'usr_alice',
        accessToken: 'jwt-1',
        deviceSecret: 'dsec_must_never_mix',
      }),
      (err) => err.code === 'MIXED_CREDENTIAL_FORBIDDEN',
    );
    assert.throws(
      () => store.save({
        serverOrigin: 'https://cloud.wisle.ai',
        userId: 'usr_alice',
        accessToken: 'jwt-1',
        devices: {},
      }),
      (err) => err.code === 'MIXED_CREDENTIAL_FORBIDDEN',
    );
    assert.equal(fs.existsSync(store.filePath), false);
  });
});

test('clear physically deletes cloud-session.json immediately on sign-out and is idempotent', async () => {
  await withOwnedTempDir('wisle-cloud-session-clear-', async (dir) => {
    const store = createCloudSessionStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(),
    });
    store.save({
      serverOrigin: 'http://127.0.0.1:8787',
      userId: 'usr_bob',
      accessToken: 'jwt-bob',
    });
    assert.equal(fs.existsSync(store.filePath), true);

    const first = store.clear();
    assert.deepEqual(first, { ok: true, removed: true });
    assert.equal(fs.existsSync(store.filePath), false);
    assert.equal(store.load().status, 'empty');

    const second = store.clear();
    assert.deepEqual(second, { ok: true, removed: false });
  });
});
