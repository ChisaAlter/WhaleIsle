'use strict';

/**
 * Persistent cloud device credential store (`cloud-devices.json` +
 * `cloud-device-ids.json`), physically isolated by `(serverOrigin, spaceId)`.
 *
 * Implements the full Capy six-state hold/lifecycle machine:
 * `signed-out`, `foreign`, `tombstone` (`revoked` | `second-factor`),
 * `orphaned`, `broken`, `stopped` (`update-required` | `stopped`),
 * alongside `unpaired` and `active`.
 */

const path = require('node:path');
const {
  canUseSafeStorage,
  createCloudError,
  encryptPayload,
  errorCodeOf,
  normalizeNonEmptyId,
  resolveSafeStorage,
} = require('./crypto-envelope');
const {
  DEVICES_FILENAME,
  DEVICE_IDS_FILENAME,
  DEVICE_ENVELOPE_SCHEME,
  DEVICE_STATES,
  compareSemver,
  decryptSlotSecret,
  evaluateSlot,
  findTombstone,
  generateDeviceId,
  isUpdateGateSatisfied,
  nonActiveResult,
  normalizeSlot,
  optionalString,
  readDeviceIdsDoc,
  readDevicesDoc,
  recordTombstoneInIds,
  writeJsonAtomic,
} = require('./device-store-codec');

const TOMBSTONE_REASONS = new Set(['revoked', 'second-factor']);
const STOPPED_REASONS = new Set(['update-required', 'stopped']);

/**
 * @typedef {import('./crypto-envelope').SafeStorageLike} SafeStorageLike
 * @typedef {import('./device-store-codec').DeviceStateName} DeviceStateName
 * @typedef {import('./device-store-codec').DevicesDocument} DevicesDocument
 * @typedef {import('./device-store-codec').DeviceIdsDocument} DeviceIdsDocument
 * @typedef {import('./device-store-codec').EvaluatedDeviceState} EvaluatedDeviceState
 * @typedef {(ctx: { serverOrigin: string, spaceId: string, userId: string, deviceId: string }) => Promise<{ deviceSecret: string, serverId?: string, deviceId?: string }>} RegisterDeviceFn
 */

/**
 * Create a persistent cloud device credential store bound to `cloud-devices.json`
 * and `cloud-device-ids.json`.
 * @param {{
 *   userDataDir: string,
 *   safeStorage?: SafeStorageLike | null,
 *   now?: () => number,
 * }} options
 */
function createCloudDeviceStore(options) {
  if (!options || typeof options.userDataDir !== 'string' || !options.userDataDir.trim()) {
    throw createCloudError('VALIDATION_ERROR', 'device-store requires userDataDir');
  }
  const userDataDir = path.resolve(options.userDataDir.trim());
  const devicesFilePath = path.join(userDataDir, DEVICES_FILENAME);
  const deviceIdsFilePath = path.join(userDataDir, DEVICE_IDS_FILENAME);
  const storage = resolveSafeStorage(options.safeStorage);
  const now = typeof options.now === 'function' ? options.now : () => Date.now();

  /** @returns {{ devicesDoc: DevicesDocument, devicesOk: boolean, idsDoc: DeviceIdsDocument, idsOk: boolean }} */
  function readStores() {
    const devRes = readDevicesDoc(devicesFilePath);
    const idRes = readDeviceIdsDoc(deviceIdsFilePath);
    return {
      devicesDoc: devRes.ok ? devRes.doc : { version: 1, slots: {} },
      devicesOk: devRes.ok,
      idsDoc: idRes.ok ? idRes.doc : { version: 1, slots: {}, tombstonedDeviceIds: {} },
      idsOk: idRes.ok,
    };
  }

  /**
   * Validate target slot ownership/tombstone status and assign a non-tombstoned deviceId.
   * @param {{ devicesDoc: DevicesDocument, idsDoc: DeviceIdsDocument, devicesOk: boolean, idsOk: boolean }} stores
   * @param {string} key
   * @param {string} userId
   * @param {unknown} requestedDeviceId
   */
  function resolveWritableDeviceId(stores, key, userId, requestedDeviceId) {
    if (!stores.devicesOk || !stores.idsOk) {
      throw createCloudError('CORRUPT_STORE', 'Refusing to write over corrupted device credential store');
    }
    const tomb = findTombstone(stores.devicesDoc, stores.idsDoc, key);
    if (tomb) {
      throw createCloudError('DEVICE_TOMBSTONED', `Slot is tombstoned (${tomb.reason}); explicit re-pair confirmation required`);
    }
    const existing = stores.devicesDoc.slots[key];
    if (existing && existing.userId !== userId) {
      throw createCloudError('DEVICE_FOREIGN', `Slot belongs to another user (${existing.userId}); confirm replacement first`);
    }
    const fallbackId = existing?.deviceId || stores.idsDoc.slots[key]?.deviceId || '';
    const assignedId = optionalString(requestedDeviceId) || fallbackId || generateDeviceId();
    if (stores.idsDoc.tombstonedDeviceIds[assignedId]) {
      throw createCloudError('DEVICE_TOMBSTONED', `Device ID ${assignedId} is permanently tombstoned`);
    }
    return { assignedId, existing };
  }

  /**
   * Persist an active device pairing for `(serverOrigin, spaceId)`.
   * Refuses if keychain encryption is unavailable, if `deviceId` was tombstoned,
   * or if the slot is currently `tombstone` or `foreign`.
   * @param {{
   *   serverOrigin: string,
   *   spaceId: string,
   *   userId: string,
   *   serverId?: string,
   *   deviceId?: string,
   *   deviceSecret: string,
   * }} input
   * @returns {EvaluatedDeviceState}
   */
  function savePairing(input) {
    const { serverOrigin, spaceId, key } = normalizeSlot(input?.serverOrigin, input?.spaceId);
    const userId = normalizeNonEmptyId(input?.userId, 'userId', 256);
    const deviceSecret = normalizeNonEmptyId(input?.deviceSecret, 'deviceSecret', 4096);
    const serverId = optionalString(input?.serverId);
    const stores = readStores();
    const { assignedId, existing } = resolveWritableDeviceId(stores, key, userId, input?.deviceId);
    const ts = now();
    const ciphertext = encryptPayload(
      storage,
      { version: 1, serverOrigin, spaceId, userId, serverId, deviceId: assignedId, deviceSecret },
      DEVICE_ENVELOPE_SCHEME,
    );
    stores.idsDoc.slots[key] = {
      serverOrigin,
      spaceId,
      deviceId: assignedId,
      tombstoned: false,
      tombstoneReason: null,
      createdAtMs: stores.idsDoc.slots[key]?.createdAtMs ?? ts,
      updatedAtMs: ts,
    };
    stores.devicesDoc.slots[key] = {
      serverOrigin,
      spaceId,
      userId,
      foreignUserId: null,
      serverId,
      deviceId: assignedId,
      state: DEVICE_STATES.ACTIVE,
      reason: null,
      minClientVersion: null,
      ciphertext,
      createdAtMs: existing?.createdAtMs ?? ts,
      updatedAtMs: ts,
      tombstonedAtMs: null,
    };
    writeJsonAtomic(deviceIdsFilePath, stores.idsDoc);
    writeJsonAtomic(devicesFilePath, stores.devicesDoc);
    return getDeviceState({ serverOrigin, spaceId, currentUserId: userId });
  }

  /**
   * Inspect current evaluated state for `(serverOrigin, spaceId)` without mutating disk.
   * @param {{ serverOrigin: string, spaceId: string, currentUserId?: string | null, clientVersion?: string }} query
   * @returns {EvaluatedDeviceState}
   */
  function getDeviceState(query) {
    const { serverOrigin, spaceId, key } = normalizeSlot(query?.serverOrigin, query?.spaceId);
    const currentUserId = optionalString(query?.currentUserId);
    const clientVersion = optionalString(query?.clientVersion);
    const stores = readStores();
    if (!stores.devicesOk || !stores.idsOk) {
      return nonActiveResult(DEVICE_STATES.BROKEN, serverOrigin, spaceId, { reason: 'corrupt-store' });
    }
    return evaluateSlot({
      devicesDoc: stores.devicesDoc,
      idsDoc: stores.idsDoc,
      storage,
      serverOrigin,
      spaceId,
      key,
      currentUserId,
      clientVersion,
    });
  }

  /**
   * Allocate or fetch the persistent `deviceId` in `cloud-device-ids.json`.
   * @param {{ serverOrigin: string, spaceId: string }} query
   * @returns {{ deviceId: string, isNew: boolean, tombstoned: boolean, tombstoneReason: string | null }}
   */
  function getOrCreateDeviceId(query) {
    const { serverOrigin, spaceId, key } = normalizeSlot(query?.serverOrigin, query?.spaceId);
    const stores = readStores();
    if (!stores.idsOk) {
      throw createCloudError('CORRUPT_STORE', 'cloud-device-ids.json is corrupted');
    }
    const existing = stores.idsDoc.slots[key];
    if (existing) {
      const tomb = stores.idsDoc.tombstonedDeviceIds[existing.deviceId];
      return {
        deviceId: existing.deviceId,
        isNew: false,
        tombstoned: Boolean(existing.tombstoned || tomb),
        tombstoneReason: existing.tombstoneReason || tomb?.reason || null,
      };
    }
    const ts = now();
    const deviceId = generateDeviceId();
    stores.idsDoc.slots[key] = {
      serverOrigin,
      spaceId,
      deviceId,
      tombstoned: false,
      tombstoneReason: null,
      createdAtMs: ts,
      updatedAtMs: ts,
    };
    writeJsonAtomic(deviceIdsFilePath, stores.idsDoc);
    return { deviceId, isNew: true, tombstoned: false, tombstoneReason: null };
  }

  /**
   * Mark a paired slot as `signed-out` without deleting encrypted credentials.
   * @param {{ serverOrigin: string, spaceId: string }} query
   * @returns {EvaluatedDeviceState}
   */
  function markSignedOut(query) {
    const { serverOrigin, spaceId, key } = normalizeSlot(query?.serverOrigin, query?.spaceId);
    const stores = readStores();
    if (!stores.devicesOk || !stores.idsOk) {
      return nonActiveResult(DEVICE_STATES.BROKEN, serverOrigin, spaceId, { reason: 'corrupt-store' });
    }
    const slot = stores.devicesDoc.slots[key];
    if (!slot) {
      return getDeviceState({ serverOrigin, spaceId });
    }
    if (slot.state === DEVICE_STATES.ACTIVE || slot.state === DEVICE_STATES.FOREIGN) {
      slot.state = DEVICE_STATES.SIGNED_OUT;
      slot.foreignUserId = null;
      slot.reason = 'signed-out';
      slot.updatedAtMs = now();
      writeJsonAtomic(devicesFilePath, stores.devicesDoc);
    }
    return getDeviceState({ serverOrigin, spaceId });
  }

  /**
   * Sign out all active/foreign device slots while keeping pairings intact.
   * @returns {number}
   */
  function markAllSignedOut() {
    const stores = readStores();
    if (!stores.devicesOk) return 0;
    let updated = 0;
    const ts = now();
    for (const slot of Object.values(stores.devicesDoc.slots)) {
      if (slot.state === DEVICE_STATES.ACTIVE || slot.state === DEVICE_STATES.FOREIGN) {
        slot.state = DEVICE_STATES.SIGNED_OUT;
        slot.foreignUserId = null;
        slot.reason = 'signed-out';
        slot.updatedAtMs = ts;
        updated += 1;
      }
    }
    if (updated > 0) writeJsonAtomic(devicesFilePath, stores.devicesDoc);
    return updated;
  }

  /**
   * Reconcile a `(serverOrigin, spaceId)` slot against the active user session
   * and client version. Never bypasses `tombstone`, `orphaned`, or invalid `stopped`.
   * @param {{ serverOrigin: string, spaceId: string, userId?: string | null, clientVersion?: string }} params
   * @returns {EvaluatedDeviceState}
   */
  function reconcileSession(params) {
    const { serverOrigin, spaceId, key } = normalizeSlot(params?.serverOrigin, params?.spaceId);
    const userId = optionalString(params?.userId);
    const clientVersion = optionalString(params?.clientVersion);
    if (!userId) return markSignedOut({ serverOrigin, spaceId });
    const stores = readStores();
    if (!stores.devicesOk || !stores.idsOk) {
      return nonActiveResult(DEVICE_STATES.BROKEN, serverOrigin, spaceId, { reason: 'corrupt-store' });
    }
    const slot = stores.devicesDoc.slots[key];
    if (!slot || findTombstone(stores.devicesDoc, stores.idsDoc, key)) {
      return getDeviceState({ serverOrigin, spaceId, currentUserId: userId, clientVersion });
    }
    const ts = now();
    if (slot.userId !== userId) {
      if (slot.state === DEVICE_STATES.ACTIVE || slot.state === DEVICE_STATES.SIGNED_OUT || slot.state === DEVICE_STATES.FOREIGN) {
        slot.state = DEVICE_STATES.FOREIGN;
        slot.foreignUserId = userId;
        slot.reason = 'user-mismatch';
        slot.updatedAtMs = ts;
        writeJsonAtomic(devicesFilePath, stores.devicesDoc);
      }
      return getDeviceState({ serverOrigin, spaceId, currentUserId: userId, clientVersion });
    }
    const canResume = slot.state === DEVICE_STATES.SIGNED_OUT
      || slot.state === DEVICE_STATES.FOREIGN
      || isUpdateGateSatisfied(slot, clientVersion);
    if (canResume && decryptSlotSecret(storage, slot).ok) {
      slot.state = DEVICE_STATES.ACTIVE;
      slot.foreignUserId = null;
      slot.reason = null;
      slot.minClientVersion = null;
      slot.updatedAtMs = ts;
      writeJsonAtomic(devicesFilePath, stores.devicesDoc);
    }
    return getDeviceState({ serverOrigin, spaceId, currentUserId: userId, clientVersion });
  }

  /**
   * Enter terminal `tombstone` state (`revoked` or `second-factor`). Wipes ciphertext
   * and permanently blacklists the `deviceId` in `cloud-device-ids.json`.
   * @param {{ serverOrigin: string, spaceId: string, reason?: 'revoked' | 'second-factor', userId?: string }} params
   * @returns {EvaluatedDeviceState}
   */
  function markTombstone(params) {
    const { serverOrigin, spaceId, key } = normalizeSlot(params?.serverOrigin, params?.spaceId);
    const reason = params?.reason || 'revoked';
    if (!TOMBSTONE_REASONS.has(reason)) {
      throw createCloudError('VALIDATION_ERROR', `Invalid tombstone reason: ${String(reason)}`);
    }
    const stores = readStores();
    if (!stores.devicesOk || !stores.idsOk) {
      throw createCloudError('CORRUPT_STORE', 'Cannot write tombstone over corrupted store');
    }
    const ts = now();
    const existing = stores.devicesDoc.slots[key];
    const deviceId = existing?.deviceId || stores.idsDoc.slots[key]?.deviceId || generateDeviceId();
    recordTombstoneInIds(stores.idsDoc, serverOrigin, spaceId, key, deviceId, reason, ts);
    stores.devicesDoc.slots[key] = {
      serverOrigin,
      spaceId,
      userId: existing?.userId || optionalString(params?.userId),
      foreignUserId: null,
      serverId: existing?.serverId || '',
      deviceId,
      state: DEVICE_STATES.TOMBSTONE,
      reason,
      minClientVersion: null,
      ciphertext: null,
      createdAtMs: existing?.createdAtMs ?? ts,
      updatedAtMs: ts,
      tombstonedAtMs: ts,
    };
    writeJsonAtomic(deviceIdsFilePath, stores.idsDoc);
    writeJsonAtomic(devicesFilePath, stores.devicesDoc);
    return getDeviceState({ serverOrigin, spaceId });
  }

  /**
   * Transition a non-tombstoned slot to `orphaned`, `broken`, or `stopped`.
   * @param {{
   *   serverOrigin: string,
   *   spaceId: string,
   *   targetState: 'orphaned' | 'broken' | 'stopped',
   *   reason?: string,
   *   minClientVersion?: string | null,
   *   clearCiphertext?: boolean,
   * }} params
   * @returns {EvaluatedDeviceState}
   */
  function transitionNonTombstoneState(params) {
    const { serverOrigin, spaceId, key } = normalizeSlot(params.serverOrigin, params.spaceId);
    const stores = readStores();
    if (!stores.devicesOk || !stores.idsOk) {
      return nonActiveResult(DEVICE_STATES.BROKEN, serverOrigin, spaceId, { reason: 'corrupt-store' });
    }
    if (findTombstone(stores.devicesDoc, stores.idsDoc, key)) {
      return getDeviceState({ serverOrigin, spaceId });
    }
    const slot = stores.devicesDoc.slots[key];
    if (!slot) return getDeviceState({ serverOrigin, spaceId });
    slot.state = params.targetState;
    slot.reason = params.reason || params.targetState;
    if (params.targetState === DEVICE_STATES.STOPPED) {
      slot.minClientVersion = optionalString(params.minClientVersion) || null;
    }
    if (params.clearCiphertext) slot.ciphertext = null;
    slot.updatedAtMs = now();
    writeJsonAtomic(devicesFilePath, stores.devicesDoc);
    return getDeviceState({ serverOrigin, spaceId, currentUserId: slot.userId });
  }

  /** @param {{ serverOrigin: string, spaceId: string, reason?: string }} params */
  function markOrphaned(params) {
    return transitionNonTombstoneState({
      serverOrigin: params.serverOrigin,
      spaceId: params.spaceId,
      targetState: DEVICE_STATES.ORPHANED,
      reason: params.reason || 'device-not-found',
    });
  }

  /** @param {{ serverOrigin: string, spaceId: string, reason?: string, clearCiphertext?: boolean }} params */
  function markBroken(params) {
    return transitionNonTombstoneState({
      serverOrigin: params.serverOrigin,
      spaceId: params.spaceId,
      targetState: DEVICE_STATES.BROKEN,
      reason: params.reason || 'integrity-error',
      clearCiphertext: Boolean(params.clearCiphertext),
    });
  }

  /** @param {{ serverOrigin: string, spaceId: string, reason?: 'update-required' | 'stopped', minClientVersion?: string }} params */
  function markStopped(params) {
    const reason = params.reason || 'stopped';
    if (!STOPPED_REASONS.has(reason)) {
      throw createCloudError('VALIDATION_ERROR', `Invalid stopped reason: ${String(reason)}`);
    }
    return transitionNonTombstoneState({
      serverOrigin: params.serverOrigin,
      spaceId: params.spaceId,
      targetState: DEVICE_STATES.STOPPED,
      reason,
      minClientVersion: params.minClientVersion || null,
    });
  }

  /**
   * Replace a `foreign` slot after explicit user confirmation (`confirmed === true`).
   * @param {{ serverOrigin: string, spaceId: string, newUserId: string, confirmed: boolean, registerDevice?: RegisterDeviceFn }} params
   * @returns {Promise<EvaluatedDeviceState>}
   */
  async function confirmReplaceForeign(params) {
    if (params?.confirmed !== true) {
      throw createCloudError('CONFIRMATION_REQUIRED', 'Replacing a foreign device pairing requires explicit confirmation');
    }
    const { serverOrigin, spaceId, key } = normalizeSlot(params.serverOrigin, params.spaceId);
    const newUserId = normalizeNonEmptyId(params.newUserId, 'newUserId', 256);
    const stores = readStores();
    if (!stores.devicesOk || !stores.idsOk) {
      throw createCloudError('CORRUPT_STORE', 'Device store is corrupted');
    }
    if (findTombstone(stores.devicesDoc, stores.idsDoc, key)) {
      throw createCloudError('DEVICE_TOMBSTONED', 'Cannot replace a tombstoned slot via foreign flow');
    }
    const slot = stores.devicesDoc.slots[key];
    if (!slot || slot.userId === newUserId) {
      throw createCloudError('INVALID_TRANSITION', 'Slot is not in foreign state for this user');
    }
    const ts = now();
    stores.idsDoc.tombstonedDeviceIds[slot.deviceId] = {
      serverOrigin,
      spaceId,
      reason: 'foreign-replaced',
      tombstonedAtMs: ts,
    };
    const nextDeviceId = generateDeviceId();
    stores.idsDoc.slots[key] = {
      serverOrigin,
      spaceId,
      deviceId: nextDeviceId,
      tombstoned: false,
      tombstoneReason: null,
      createdAtMs: ts,
      updatedAtMs: ts,
    };
    delete stores.devicesDoc.slots[key];
    writeJsonAtomic(deviceIdsFilePath, stores.idsDoc);
    writeJsonAtomic(devicesFilePath, stores.devicesDoc);
    if (typeof params.registerDevice === 'function') {
      const reg = await params.registerDevice({ serverOrigin, spaceId, userId: newUserId, deviceId: nextDeviceId });
      return savePairing({
        serverOrigin,
        spaceId,
        userId: newUserId,
        serverId: reg.serverId,
        deviceId: reg.deviceId || nextDeviceId,
        deviceSecret: reg.deviceSecret,
      });
    }
    return getDeviceState({ serverOrigin, spaceId, currentUserId: newUserId });
  }

  /**
   * Explicitly re-pair a `tombstone` slot after confirmation, minting a new `deviceId`.
   * @param {{ serverOrigin: string, spaceId: string, userId: string, confirmed: boolean, registerDevice: RegisterDeviceFn }} params
   * @returns {Promise<EvaluatedDeviceState>}
   */
  async function rePairAfterTombstone(params) {
    if (params?.confirmed !== true) {
      throw createCloudError('CONFIRMATION_REQUIRED', 'Re-pairing a tombstoned slot requires explicit confirmation');
    }
    const { serverOrigin, spaceId, key } = normalizeSlot(params.serverOrigin, params.spaceId);
    const userId = normalizeNonEmptyId(params.userId, 'userId', 256);
    const stores = readStores();
    if (!stores.devicesOk || !stores.idsOk) {
      throw createCloudError('CORRUPT_STORE', 'Device store is corrupted');
    }
    const tomb = findTombstone(stores.devicesDoc, stores.idsDoc, key);
    if (!tomb) {
      throw createCloudError('INVALID_TRANSITION', 'Slot is not tombstoned');
    }
    const nextDeviceId = generateDeviceId();
    const reg = await params.registerDevice({ serverOrigin, spaceId, userId, deviceId: nextDeviceId });
    const chosenId = optionalString(reg.deviceId) || nextDeviceId;
    if (chosenId === tomb.deviceId || stores.idsDoc.tombstonedDeviceIds[chosenId]) {
      throw createCloudError('DEVICE_TOMBSTONED', 'Server or caller attempted to reuse a tombstoned deviceId');
    }
    const ts = now();
    stores.idsDoc.slots[key] = {
      serverOrigin,
      spaceId,
      deviceId: chosenId,
      tombstoned: false,
      tombstoneReason: null,
      createdAtMs: ts,
      updatedAtMs: ts,
    };
    delete stores.devicesDoc.slots[key];
    writeJsonAtomic(deviceIdsFilePath, stores.idsDoc);
    writeJsonAtomic(devicesFilePath, stores.devicesDoc);
    return savePairing({
      serverOrigin,
      spaceId,
      userId,
      serverId: reg.serverId,
      deviceId: chosenId,
      deviceSecret: reg.deviceSecret,
    });
  }

  /**
   * Map server registration rejections during self-heal into terminal/hold states.
   * @param {string} serverOrigin
   * @param {string} spaceId
   * @param {string} userId
   * @param {unknown} error
   * @returns {{ healed: false, state: DeviceStateName, reason: string | null, deviceId: string | null, blockedByTombstone?: boolean } | null}
   */
  function mapHealRegistrationError(serverOrigin, spaceId, userId, error) {
    const code = errorCodeOf(error);
    if (code === 'DEVICE_REVOKED') {
      const next = markTombstone({ serverOrigin, spaceId, reason: 'revoked', userId });
      return { healed: false, state: next.state, reason: next.reason, deviceId: next.deviceId, blockedByTombstone: true };
    }
    if (code === 'SECOND_FACTOR_REQUIRED' || code === 'second-factor') {
      const next = markTombstone({ serverOrigin, spaceId, reason: 'second-factor', userId });
      return { healed: false, state: next.state, reason: next.reason, deviceId: next.deviceId, blockedByTombstone: true };
    }
    if (code === 'DEVICE_VERSION_TOO_OLD') {
      const minVer = error && typeof error === 'object' && 'minClientVersion' in error
        ? optionalString(/** @type {{ minClientVersion?: unknown }} */ (error).minClientVersion)
        : '';
      const next = markStopped({ serverOrigin, spaceId, reason: 'update-required', minClientVersion: minVer });
      return { healed: false, state: next.state, reason: next.reason, deviceId: next.deviceId };
    }
    return null;
  }

  /**
   * Self-heal a missing device secret (`missing-token`) by re-registering with
   * the cloud server. Strictly refuses to bypass `tombstone`, `foreign`,
   * `stopped`, `corrupt-store`, or `keychain-unavailable`.
   * @param {{ serverOrigin: string, spaceId: string, userId: string, serverId?: string, clientVersion?: string, registerDevice: RegisterDeviceFn }} params
   * @returns {Promise<{ healed: boolean, state: DeviceStateName, reason: string | null, deviceId: string | null, blockedByTombstone?: boolean }>}
   */
  async function healMissingToken(params) {
    const { serverOrigin, spaceId, key } = normalizeSlot(params?.serverOrigin, params?.spaceId);
    const userId = normalizeNonEmptyId(params?.userId, 'userId', 256);
    const stores = readStores();
    if (!stores.devicesOk || !stores.idsOk) {
      return { healed: false, state: DEVICE_STATES.BROKEN, reason: 'corrupt-store', deviceId: null };
    }
    const tomb = findTombstone(stores.devicesDoc, stores.idsDoc, key);
    if (tomb) {
      return { healed: false, state: DEVICE_STATES.TOMBSTONE, reason: tomb.reason, deviceId: tomb.deviceId, blockedByTombstone: true };
    }
    const current = getDeviceState({ serverOrigin, spaceId, currentUserId: userId, clientVersion: params?.clientVersion });
    if (current.state === DEVICE_STATES.ACTIVE || !current.needsTokenHeal) {
      return { healed: false, state: current.state, reason: current.reason, deviceId: current.deviceId };
    }
    if (!canUseSafeStorage(storage)) {
      return { healed: false, state: DEVICE_STATES.BROKEN, reason: 'keychain-unavailable', deviceId: current.deviceId };
    }
    const candidateId = current.deviceId || generateDeviceId();
    if (stores.idsDoc.tombstonedDeviceIds[candidateId]) {
      return {
        healed: false,
        state: DEVICE_STATES.TOMBSTONE,
        reason: stores.idsDoc.tombstonedDeviceIds[candidateId].reason,
        deviceId: candidateId,
        blockedByTombstone: true,
      };
    }
    try {
      const reg = await params.registerDevice({ serverOrigin, spaceId, userId, deviceId: candidateId });
      const saved = savePairing({
        serverOrigin,
        spaceId,
        userId,
        serverId: reg.serverId || params.serverId,
        deviceId: reg.deviceId || candidateId,
        deviceSecret: reg.deviceSecret,
      });
      return { healed: true, state: saved.state, reason: null, deviceId: saved.deviceId };
    } catch (error) {
      const mapped = mapHealRegistrationError(serverOrigin, spaceId, userId, error);
      if (mapped) return mapped;
      throw error;
    }
  }

  /**
   * List all device slots without exposing plaintext secrets.
   * @param {{ currentUserId?: string | null, clientVersion?: string }} [query]
   * @returns {Array<Omit<EvaluatedDeviceState, 'deviceSecret'>>}
   */
  function listDevices(query = {}) {
    const stores = readStores();
    if (!stores.devicesOk || !stores.idsOk) return [];
    /** @type {Array<Omit<EvaluatedDeviceState, 'deviceSecret'>>} */
    const results = [];
    for (const slot of Object.values(stores.devicesDoc.slots)) {
      const evaluated = getDeviceState({
        serverOrigin: slot.serverOrigin,
        spaceId: slot.spaceId,
        currentUserId: query.currentUserId,
        clientVersion: query.clientVersion,
      });
      const { deviceSecret: _omitted, ...publicSummary } = evaluated;
      results.push(publicSummary);
    }
    return results;
  }

  return {
    devicesFilePath,
    deviceIdsFilePath,
    getOrCreateDeviceId,
    savePairing,
    getDeviceState,
    markSignedOut,
    markAllSignedOut,
    reconcileSession,
    markTombstone,
    markOrphaned,
    markBroken,
    markStopped,
    confirmReplaceForeign,
    rePairAfterTombstone,
    healMissingToken,
    listDevices,
  };
}

module.exports = {
  DEVICES_FILENAME,
  DEVICE_IDS_FILENAME,
  DEVICE_ENVELOPE_SCHEME,
  DEVICE_STATES,
  compareSemver,
  createCloudDeviceStore,
};
