'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { withOwnedTempDir } = require('../../shared/fs-safe');
const { createCloudDeviceStore, DEVICE_STATES } = require('./device-store');

function createFakeSafeStorage({ available = true } = {}) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (text) => Buffer.from(`dpapi:${text}`, 'utf8'),
    decryptString: (buffer) => {
      const raw = buffer.toString('utf8');
      if (!raw.startsWith('dpapi:')) {
        throw new Error('corrupt ciphertext');
      }
      return raw.slice('dpapi:'.length);
    },
  };
}

test('isolates device credentials physically by (serverOrigin, spaceId) with no plaintext secret on disk', async () => {
  await withOwnedTempDir('wisle-device-iso-', async (dir) => {
    const store = createCloudDeviceStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(),
      now: () => 1_796_100_000_000,
    });

    const a1 = store.savePairing({
      serverOrigin: 'https://cloud.wisle.ai/',
      spaceId: 'spc_alpha',
      userId: 'usr_alice',
      serverId: 'srv_official',
      deviceId: 'dev_alpha_1',
      deviceSecret: 'dsec_alpha_secret',
    });
    const a2 = store.savePairing({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_beta',
      userId: 'usr_alice',
      serverId: 'srv_official',
      deviceId: 'dev_beta_1',
      deviceSecret: 'dsec_beta_secret',
    });
    const b1 = store.savePairing({
      serverOrigin: 'http://127.0.0.1:8787',
      spaceId: 'spc_alpha',
      userId: 'usr_alice',
      serverId: 'srv_selfhost',
      deviceId: 'dev_self_1',
      deviceSecret: 'dsec_self_secret',
    });

    assert.equal(a1.state, DEVICE_STATES.ACTIVE);
    assert.equal(a1.deviceSecret, 'dsec_alpha_secret');
    assert.equal(a2.deviceSecret, 'dsec_beta_secret');
    assert.equal(b1.deviceSecret, 'dsec_self_secret');

    const raw = fs.readFileSync(store.devicesFilePath, 'utf8');
    assert.doesNotMatch(raw, /dsec_alpha_secret/);
    assert.doesNotMatch(raw, /dsec_beta_secret/);
    assert.doesNotMatch(raw, /dsec_self_secret/);

    // Verify cross-slot ciphertext transplant fails closed as broken.
    const doc = JSON.parse(raw);
    const keys = Object.keys(doc.slots);
    assert.equal(keys.length, 3);
    const alphaKey = keys.find((k) => doc.slots[k].spaceId === 'spc_alpha' && doc.slots[k].serverOrigin === 'https://cloud.wisle.ai');
    const betaKey = keys.find((k) => doc.slots[k].spaceId === 'spc_beta');
    doc.slots[betaKey].ciphertext = doc.slots[alphaKey].ciphertext;
    fs.writeFileSync(store.devicesFilePath, JSON.stringify(doc, null, 2), 'utf8');

    const tampered = store.getDeviceState({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_beta',
      currentUserId: 'usr_alice',
    });
    assert.equal(tampered.state, DEVICE_STATES.BROKEN);
    assert.equal(tampered.reason, 'binding-mismatch');
    assert.equal(tampered.deviceSecret, null);
    assert.equal(tampered.canConnect, false);
  });
});

test('logout marks signed-out without deleting pairing and same-user login restores seamlessly', async () => {
  await withOwnedTempDir('wisle-device-signout-', async (dir) => {
    const store = createCloudDeviceStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(),
    });

    store.savePairing({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_1',
      userId: 'usr_alice',
      deviceId: 'dev_1',
      deviceSecret: 'dsec_1',
    });

    const signedOut = store.markSignedOut({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_1',
    });
    assert.equal(signedOut.state, DEVICE_STATES.SIGNED_OUT);
    assert.equal(signedOut.deviceId, 'dev_1');
    assert.equal(signedOut.deviceSecret, null);
    assert.equal(signedOut.canConnect, false);

    // Same user logs back in -> seamless restore without re-registration.
    const resumed = store.reconcileSession({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_1',
      userId: 'usr_alice',
    });
    assert.equal(resumed.state, DEVICE_STATES.ACTIVE);
    assert.equal(resumed.deviceId, 'dev_1');
    assert.equal(resumed.deviceSecret, 'dsec_1');
    assert.equal(resumed.canConnect, true);
  });
});

test('different user login marks foreign and blocks until explicit replacement confirmation', async () => {
  await withOwnedTempDir('wisle-device-foreign-', async (dir) => {
    const store = createCloudDeviceStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(),
    });

    store.savePairing({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_1',
      userId: 'usr_alice',
      deviceId: 'dev_alice',
      deviceSecret: 'dsec_alice',
    });

    const foreign = store.reconcileSession({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_1',
      userId: 'usr_bob',
    });
    assert.equal(foreign.state, DEVICE_STATES.FOREIGN);
    assert.equal(foreign.ownerUserId, 'usr_alice');
    assert.equal(foreign.foreignUserId, 'usr_bob');
    assert.equal(foreign.deviceSecret, null);
    assert.equal(foreign.canConnect, false);

    // Silent savePairing by Bob must fail.
    assert.throws(
      () => store.savePairing({
        serverOrigin: 'https://cloud.wisle.ai',
        spaceId: 'spc_1',
        userId: 'usr_bob',
        deviceSecret: 'dsec_bob_hijack',
      }),
      (err) => err.code === 'DEVICE_FOREIGN',
    );

    // Unconfirmed replace must fail.
    await assert.rejects(
      () => store.confirmReplaceForeign({
        serverOrigin: 'https://cloud.wisle.ai',
        spaceId: 'spc_1',
        newUserId: 'usr_bob',
        confirmed: false,
      }),
      (err) => err.code === 'CONFIRMATION_REQUIRED',
    );

    // Confirmed replacement retires dev_alice into tombstones and registers Bob's fresh device.
    const replaced = await store.confirmReplaceForeign({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_1',
      newUserId: 'usr_bob',
      confirmed: true,
      registerDevice: async ({ deviceId }) => ({
        deviceId,
        deviceSecret: 'dsec_bob_new',
        serverId: 'srv_1',
      }),
    });
    assert.equal(replaced.state, DEVICE_STATES.ACTIVE);
    assert.equal(replaced.userId, 'usr_bob');
    assert.notEqual(replaced.deviceId, 'dev_alice');
    assert.equal(replaced.deviceSecret, 'dsec_bob_new');

    const idsDoc = JSON.parse(fs.readFileSync(store.deviceIdsFilePath, 'utf8'));
    assert.equal(idsDoc.tombstonedDeviceIds.dev_alice.reason, 'foreign-replaced');
  });
});

test('supports tombstone (revoked and second-factor), orphaned, broken, and stopped (update-required)', async () => {
  await withOwnedTempDir('wisle-device-6states-', async (dir) => {
    const store = createCloudDeviceStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(),
    });

    store.savePairing({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_stopped',
      userId: 'usr_alice',
      deviceId: 'dev_stopped',
      deviceSecret: 'dsec_stopped',
    });
    const stopped = store.markStopped({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_stopped',
      reason: 'update-required',
      minClientVersion: '0.5.0',
    });
    assert.equal(stopped.state, DEVICE_STATES.STOPPED);
    assert.equal(stopped.reason, 'update-required');
    assert.equal(stopped.minClientVersion, '0.5.0');
    assert.equal(stopped.canConnect, false);

    // Old client stays stopped.
    const stillOld = store.reconcileSession({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_stopped',
      userId: 'usr_alice',
      clientVersion: '0.4.9',
    });
    assert.equal(stillOld.state, DEVICE_STATES.STOPPED);

    // Updated client recovers to active.
    const upgraded = store.reconcileSession({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_stopped',
      userId: 'usr_alice',
      clientVersion: '0.5.0',
    });
    assert.equal(upgraded.state, DEVICE_STATES.ACTIVE);
    assert.equal(upgraded.deviceSecret, 'dsec_stopped');

    // Orphaned state
    store.savePairing({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_orphan',
      userId: 'usr_alice',
      deviceId: 'dev_orphan',
      deviceSecret: 'dsec_orphan',
    });
    const orphaned = store.markOrphaned({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_orphan',
      reason: 'device-not-found',
    });
    assert.equal(orphaned.state, DEVICE_STATES.ORPHANED);
    assert.equal(orphaned.canConnect, false);

    // Broken state when keychain becomes unavailable (never plaintext)
    const lockedStore = createCloudDeviceStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage({ available: false }),
    });
    const broken = lockedStore.getDeviceState({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_stopped',
      currentUserId: 'usr_alice',
    });
    assert.equal(broken.state, DEVICE_STATES.BROKEN);
    assert.equal(broken.reason, 'keychain-unavailable');
    assert.equal(broken.deviceSecret, null);

    // Tombstone with second-factor and revoked
    const tomb2fa = store.markTombstone({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_stopped',
      reason: 'second-factor',
    });
    assert.equal(tomb2fa.state, DEVICE_STATES.TOMBSTONE);
    assert.equal(tomb2fa.reason, 'second-factor');
    assert.equal(tomb2fa.deviceSecret, null);

    // Tombstone cannot be downgraded to signed-out, orphaned, or stopped.
    store.markSignedOut({ serverOrigin: 'https://cloud.wisle.ai', spaceId: 'spc_stopped' });
    store.markOrphaned({ serverOrigin: 'https://cloud.wisle.ai', spaceId: 'spc_stopped' });
    store.markStopped({ serverOrigin: 'https://cloud.wisle.ai', spaceId: 'spc_stopped', reason: 'stopped' });
    const stillTomb = store.getDeviceState({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_stopped',
      currentUserId: 'usr_alice',
    });
    assert.equal(stillTomb.state, DEVICE_STATES.TOMBSTONE);
    assert.equal(stillTomb.reason, 'second-factor');
  });
});

test('healMissingToken self-heals missing secret while strictly refusing to bypass tombstone', async () => {
  await withOwnedTempDir('wisle-device-heal-', async (dir) => {
    const store = createCloudDeviceStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(),
    });

    // Case 1: deviceId exists in cloud-device-ids.json, secret missing in cloud-devices.json
    const { deviceId: assignedId } = store.getOrCreateDeviceId({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_heal',
    });
    const beforeHeal = store.getDeviceState({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_heal',
      currentUserId: 'usr_alice',
    });
    assert.equal(beforeHeal.state, DEVICE_STATES.UNPAIRED);
    assert.equal(beforeHeal.needsTokenHeal, true);

    let registerCalls = 0;
    const healed = await store.healMissingToken({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_heal',
      userId: 'usr_alice',
      serverId: 'srv_1',
      registerDevice: async ({ deviceId }) => {
        registerCalls += 1;
        assert.equal(deviceId, assignedId);
        return { deviceId, deviceSecret: 'dsec_healed', serverId: 'srv_1' };
      },
    });
    assert.equal(healed.healed, true);
    assert.equal(healed.state, DEVICE_STATES.ACTIVE);
    assert.equal(registerCalls, 1);
    assert.equal(
      store.getDeviceState({ serverOrigin: 'https://cloud.wisle.ai', spaceId: 'spc_heal', currentUserId: 'usr_alice' }).deviceSecret,
      'dsec_healed',
    );

    // Case 2: tombstoned slot must NEVER be healed or bypassed even if registerDevice is provided
    store.markTombstone({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_heal',
      reason: 'revoked',
    });
    let bypassAttempted = false;
    const blocked = await store.healMissingToken({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_heal',
      userId: 'usr_alice',
      registerDevice: async () => {
        bypassAttempted = true;
        return { deviceSecret: 'dsec_should_never_happen' };
      },
    });
    assert.equal(blocked.healed, false);
    assert.equal(blocked.state, DEVICE_STATES.TOMBSTONE);
    assert.equal(blocked.reason, 'revoked');
    assert.equal(blocked.blockedByTombstone, true);
    assert.equal(bypassAttempted, false);

    // Even if cloud-devices.json were deleted, cloud-device-ids.json tombstone still blocks healing!
    fs.rmSync(store.devicesFilePath);
    const stillBlocked = await store.healMissingToken({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_heal',
      userId: 'usr_alice',
      registerDevice: async () => {
        bypassAttempted = true;
        return { deviceSecret: 'dsec_should_never_happen' };
      },
    });
    assert.equal(stillBlocked.healed, false);
    assert.equal(stillBlocked.state, DEVICE_STATES.TOMBSTONE);
    assert.equal(stillBlocked.blockedByTombstone, true);
    assert.equal(bypassAttempted, false);

    // Explicit re-pair after tombstone requires confirmation and mints a fresh deviceId.
    const repaired = await store.rePairAfterTombstone({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_heal',
      userId: 'usr_alice',
      confirmed: true,
      registerDevice: async ({ deviceId }) => ({ deviceId, deviceSecret: 'dsec_fresh' }),
    });
    assert.equal(repaired.state, DEVICE_STATES.ACTIVE);
    assert.notEqual(repaired.deviceId, assignedId);
    assert.equal(repaired.deviceSecret, 'dsec_fresh');
  });
});

test('healMissingToken handles missing ciphertext, server revocation/update errors, and refuses keychain-unavailable', async () => {
  await withOwnedTempDir('wisle-device-heal-edge-', async (dir) => {
    const store = createCloudDeviceStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(),
    });

    store.savePairing({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_edge',
      userId: 'usr_alice',
      deviceId: 'dev_edge',
      deviceSecret: 'dsec_edge',
    });

    // Simulate missing ciphertext token while device slot exists.
    const doc = JSON.parse(fs.readFileSync(store.devicesFilePath, 'utf8'));
    const [slotKey] = Object.keys(doc.slots);
    doc.slots[slotKey].ciphertext = null;
    fs.writeFileSync(store.devicesFilePath, JSON.stringify(doc, null, 2), 'utf8');

    const missingState = store.getDeviceState({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_edge',
      currentUserId: 'usr_alice',
    });
    assert.equal(missingState.state, DEVICE_STATES.BROKEN);
    assert.equal(missingState.reason, 'missing-token');
    assert.equal(missingState.needsTokenHeal, true);

    // Keychain unavailable refuses healing and refuses saving plaintext.
    const locked = createCloudDeviceStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage({ available: false }),
    });
    const lockedHeal = await locked.healMissingToken({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_edge',
      userId: 'usr_alice',
      registerDevice: async () => ({ deviceSecret: 'dsec_never' }),
    });
    assert.equal(lockedHeal.healed, false);
    assert.equal(lockedHeal.reason, 'keychain-unavailable');
    assert.throws(
      () => locked.savePairing({
        serverOrigin: 'https://cloud.wisle.ai',
        spaceId: 'spc_new',
        userId: 'usr_alice',
        deviceSecret: 'dsec_plain_forbidden',
      }),
      (err) => err.code === 'KEYCHAIN_UNAVAILABLE',
    );

    // Server returning DEVICE_VERSION_TOO_OLD transitions to stopped(update-required).
    const versionErr = Object.assign(new Error('upgrade required'), {
      code: 'DEVICE_VERSION_TOO_OLD',
      minClientVersion: '0.6.0',
    });
    const gated = await store.healMissingToken({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_edge',
      userId: 'usr_alice',
      registerDevice: async () => { throw versionErr; },
    });
    assert.equal(gated.healed, false);
    assert.equal(gated.state, DEVICE_STATES.STOPPED);
    assert.equal(gated.reason, 'update-required');

    // Server returning DEVICE_REVOKED on another missing slot marks tombstone.
    store.getOrCreateDeviceId({ serverOrigin: 'https://cloud.wisle.ai', spaceId: 'spc_rev' });
    const revErr = Object.assign(new Error('revoked'), { code: 'DEVICE_REVOKED' });
    const revoked = await store.healMissingToken({
      serverOrigin: 'https://cloud.wisle.ai',
      spaceId: 'spc_rev',
      userId: 'usr_alice',
      registerDevice: async () => { throw revErr; },
    });
    assert.equal(revoked.healed, false);
    assert.equal(revoked.state, DEVICE_STATES.TOMBSTONE);
    assert.equal(revoked.blockedByTombstone, true);
  });
});
