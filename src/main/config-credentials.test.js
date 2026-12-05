const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-config-creds-test-'));
const electronPath = require.resolve('electron');
require.cache[electronPath] = {
  id: electronPath,
  filename: electronPath,
  loaded: true,
  exports: {
    app: {
      isPackaged: false,
      getPath(name) {
        if (name === 'userData') return userData;
        if (name === 'documents') return userData;
        return userData;
      },
    },
  },
};

const {
  loadConfig,
  loadConfigReadOnly,
  saveConfig,
  configPath,
  credentialsPath,
  credentialStorageMode,
  hasStoredWorkspace,
  setSafeStorageForTests,
} = require('./config');

/** Reversible fake: 'enc:' prefix stands in for OS-keychain ciphertext. */
function fakeSafeStorage({ available = true } = {}) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (text) => Buffer.from(`enc:${text}`, 'utf8'),
    decryptString: (buffer) => {
      const text = buffer.toString('utf8');
      if (!text.startsWith('enc:')) {
        throw new Error('not encrypted by this fake');
      }
      return text.slice(4);
    },
  };
}

function resetDisk() {
  fs.rmSync(userData, { recursive: true, force: true });
  fs.mkdirSync(userData, { recursive: true });
}

test.afterEach(() => {
  setSafeStorageForTests(undefined);
});

test.after(() => {
  fs.rmSync(userData, { recursive: true, force: true });
});

test('credentials round-trip through the safeStorage envelope, never plaintext on disk', () => {
  resetDisk();
  setSafeStorageForTests(fakeSafeStorage());
  saveConfig({ apiKey: 'sk-secret-123', githubToken: 'ghp_secret', workspace: userData });

  const onDisk = fs.readFileSync(credentialsPath(), 'utf8');
  assert.doesNotMatch(onDisk, /sk-secret-123/);
  assert.doesNotMatch(onDisk, /ghp_secret/);
  const parsed = JSON.parse(onDisk);
  assert.equal(parsed.version, 'safeStorage-v1');
  assert.equal(typeof parsed.payload, 'string');

  const config = loadConfig();
  assert.equal(config.apiKey, 'sk-secret-123');
  assert.equal(config.githubToken, 'ghp_secret');
});

test('legacy plaintext credentials.json is read and migrated to the envelope once', () => {
  resetDisk();
  fs.writeFileSync(credentialsPath(), JSON.stringify({
    apiKey: 'legacy-key',
    baseUrl: '',
    githubToken: 'legacy-token',
    remoteToken: '',
    remoteRelayToken: '',
    remoteDevices: [],
  }), 'utf8');
  setSafeStorageForTests(fakeSafeStorage());

  const config = loadConfig();
  assert.equal(config.apiKey, 'legacy-key');
  assert.equal(config.githubToken, 'legacy-token');

  const migrated = JSON.parse(fs.readFileSync(credentialsPath(), 'utf8'));
  assert.equal(migrated.version, 'safeStorage-v1');
  assert.doesNotMatch(migrated.payload, /legacy-key/);
  // Migrated file keeps decrypting.
  assert.equal(loadConfig().apiKey, 'legacy-key');
});

test('without an available keychain, credentials stay plaintext and readable', () => {
  resetDisk();
  setSafeStorageForTests(fakeSafeStorage({ available: false }));
  saveConfig({ apiKey: 'plain-key', workspace: userData });

  const raw = JSON.parse(fs.readFileSync(credentialsPath(), 'utf8'));
  assert.equal(raw.version, undefined);
  assert.equal(raw.apiKey, 'plain-key');
  assert.equal(loadConfig().apiKey, 'plain-key');
});

test('an undecryptable envelope fails closed to empty credentials, not a crash', () => {
  resetDisk();
  fs.writeFileSync(credentialsPath(), JSON.stringify({
    version: 'safeStorage-v1',
    payload: Buffer.from('garbage', 'utf8').toString('base64'),
  }), 'utf8');
  setSafeStorageForTests(fakeSafeStorage());

  const config = loadConfig();
  assert.equal(config.apiKey, '');
  assert.equal(config.githubToken, '');
});

test('an envelope with no keychain available fails closed instead of leaking payload', () => {
  resetDisk();
  setSafeStorageForTests(fakeSafeStorage());
  saveConfig({ apiKey: 'sk-later-locked', workspace: userData });
  setSafeStorageForTests(fakeSafeStorage({ available: false }));

  const config = loadConfig();
  assert.equal(config.apiKey, '');
});

test('ordinary and unchanged settings preserve credential bytes and avoid redundant disk writes', () => {
  resetDisk();
  const storage = fakeSafeStorage();
  let encryptions = 0;
  const encrypt = storage.encryptString;
  storage.encryptString = (value) => { encryptions += 1; return encrypt(value); };
  setSafeStorageForTests(storage);
  saveConfig({ apiKey: 'retained-key', workspace: userData, closeToTray: true });
  const credentialBytes = fs.readFileSync(credentialsPath(), 'utf8');
  saveConfig({ closeToTray: false });
  assert.equal(encryptions, 1);
  assert.equal(fs.readFileSync(credentialsPath(), 'utf8'), credentialBytes);
  assert.equal(loadConfig().apiKey, 'retained-key');

  const writes = [];
  const write = fs.writeFileSync;
  fs.writeFileSync = (file, ...args) => { writes.push(String(file)); return write(file, ...args); };
  try {
    saveConfig({ closeToTray: false });
    assert.deepEqual(writes, []);
  } finally {
    fs.writeFileSync = write;
  }
  saveConfig({ apiKey: 'updated-key' });
  assert.equal(encryptions, 2);
  assert.equal(loadConfig().apiKey, 'updated-key');
});

test('selective saves still observe external config and credential changes', () => {
  resetDisk();
  setSafeStorageForTests(fakeSafeStorage({ available: false }));
  saveConfig({ apiKey: 'original-key', workspace: userData, closeToTray: true });
  const configFile = path.join(userData, 'config.json');
  const publicLayer = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  fs.writeFileSync(configFile, JSON.stringify({ ...publicLayer, closeToTray: false }));
  const credentialLayer = JSON.parse(fs.readFileSync(credentialsPath(), 'utf8'));
  fs.writeFileSync(credentialsPath(), JSON.stringify({ ...credentialLayer, apiKey: 'external-key' }));
  saveConfig({ locale: 'en' });
  assert.equal(loadConfig().closeToTray, false);
  assert.equal(loadConfig().locale, 'en');
  assert.equal(loadConfig().apiKey, 'external-key');
});

test('a save while the keychain is unavailable leaves the credentials untouched', () => {
  resetDisk();
  setSafeStorageForTests(fakeSafeStorage());
  saveConfig({ apiKey: 'sk-kept', githubToken: 'gh-kept', workspace: userData });
  const before = fs.readFileSync(credentialsPath());
  setSafeStorageForTests(fakeSafeStorage({ available: false }));

  saveConfig({ theme: 'midnight' });
  assert.throws(() => saveConfig({ apiKey: 'sk-new' }), /凭据暂时无法读取/);
  assert.deepEqual(fs.readFileSync(credentialsPath()), before);

  setSafeStorageForTests(fakeSafeStorage());
  const config = loadConfig();
  assert.equal(config.apiKey, 'sk-kept');
  assert.equal(config.githubToken, 'gh-kept');
  assert.equal(config.theme, 'midnight');
});

test('an unparsable config file is moved aside before defaults are saved', () => {
  resetDisk();
  const file = path.join(userData, 'config.json');
  fs.writeFileSync(file, '{"projectEnabled": tru', 'utf8');

  saveConfig({ theme: 'midnight' });
  const aside = fs.readdirSync(userData).filter(name => name.startsWith('config.json.corrupt-'));
  assert.equal(aside.length, 1);
  assert.equal(fs.readFileSync(path.join(userData, aside[0]), 'utf8'), '{"projectEnabled": tru');
  assert.equal(loadConfig().theme, 'midnight');
});

test('an unreadable config file refuses the save instead of writing defaults over it', () => {
  resetDisk();
  fs.mkdirSync(path.join(userData, 'config.json'));
  assert.throws(() => saveConfig({ theme: 'midnight' }), /设置文件暂时无法读取/);
  assert.equal(fs.statSync(path.join(userData, 'config.json')).isDirectory(), true);
});

test('a credentials file saved with a byte order mark is still read', () => {
  resetDisk();
  setSafeStorageForTests(fakeSafeStorage());
  saveConfig({ apiKey: 'sk-secret-123', workspace: userData });
  fs.writeFileSync(credentialsPath(), `\uFEFF${fs.readFileSync(credentialsPath(), 'utf8')}`);
  assert.equal(loadConfig().apiKey, 'sk-secret-123');
});

test('credentials.json is owner-only on POSIX, encrypted or plaintext', { skip: process.platform === 'win32' }, () => {
  for (const available of [true, false]) {
    resetDisk();
    setSafeStorageForTests(fakeSafeStorage({ available }));
    saveConfig({ apiKey: `mode-check-${available}`, workspace: userData });
    assert.equal(fs.statSync(credentialsPath()).mode & 0o777, 0o600, `keychain available=${available}`);
  }
});

test('canEncryptCredentials caches positive checks per safeStorage impl, rechecks false, and resets in tests', () => {
  resetDisk();
  let available = false;
  let availabilityChecks = 0;
  const storage = {
    isEncryptionAvailable: () => { availabilityChecks += 1; return available; },
    encryptString: (text) => Buffer.from(`enc:${text}`, 'utf8'),
    decryptString: (buf) => buf.toString('utf8').slice(4),
  };
  setSafeStorageForTests(storage);
  assert.equal(credentialStorageMode(), 'plaintext');
  assert.equal(credentialStorageMode(), 'plaintext');
  assert.equal(availabilityChecks, 2, 'false must keep rechecking');

  available = true;
  assert.equal(credentialStorageMode(), 'encrypted');
  assert.equal(credentialStorageMode(), 'encrypted');
  assert.equal(credentialStorageMode(), 'encrypted');
  assert.equal(availabilityChecks, 3, 'positive result must be cached for the same safeStorage impl');

  setSafeStorageForTests(storage);
  assert.equal(credentialStorageMode(), 'encrypted');
  assert.equal(availabilityChecks, 4, 'setSafeStorageForTests must clear cached availability');
});

test('hasStoredWorkspace reflects whether config.json already persists the active workspace', () => {
  resetDisk();
  const initial = loadConfig();
  assert.equal(hasStoredWorkspace(initial.workspace), false);

  saveConfig({ workspace: userData });
  const loaded = loadConfig();
  assert.equal(hasStoredWorkspace(loaded.workspace), true);
  assert.equal(hasStoredWorkspace(path.join(userData, 'other')), false);

  const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
  fs.writeFileSync(configPath(), JSON.stringify({ ...raw, workspace: path.join(userData, 'changed') }), 'utf8');
  assert.equal(hasStoredWorkspace(loaded.workspace), false);
});

test('loadConfigReadOnly leaves corrupt config.json and plaintext credentials.json untouched until loadConfig runs', () => {
  resetDisk();
  setSafeStorageForTests(fakeSafeStorage());
  const rawCorrupt = '{broken-json';
  const rawPlain = JSON.stringify({
    apiKey: 'ro-legacy-key',
    baseUrl: '',
    githubToken: '',
    remoteToken: '',
    remoteRelayToken: '',
    remoteDevices: [],
  });
  fs.writeFileSync(configPath(), rawCorrupt, 'utf8');
  fs.writeFileSync(credentialsPath(), rawPlain, 'utf8');

  const ro = loadConfigReadOnly();
  assert.equal(ro.apiKey, 'ro-legacy-key');
  assert.equal(fs.readFileSync(configPath(), 'utf8'), rawCorrupt);
  assert.equal(fs.readFileSync(credentialsPath(), 'utf8'), rawPlain);
  assert.equal(fs.readdirSync(userData).some((n) => n.includes('.corrupt-')), false);

  const normal = loadConfig();
  assert.equal(normal.apiKey, 'ro-legacy-key');
  assert.equal(fs.readdirSync(userData).some((n) => n.includes('.corrupt-')), true);
  assert.equal(JSON.parse(fs.readFileSync(credentialsPath(), 'utf8')).version, 'safeStorage-v1');
});

test('loadConfigReadOnly does not populate or evict shared settingsCache and credentialsCache', () => {
  const spySafeStorage = (available = true) => {
    const base = fakeSafeStorage({ available });
    const counts = { encrypt: 0, decrypt: 0 };
    return {
      counts,
      storage: {
        isEncryptionAvailable: base.isEncryptionAvailable,
        encryptString: (text) => { counts.encrypt += 1; return base.encryptString(text); },
        decryptString: (buf) => { counts.decrypt += 1; return base.decryptString(buf); },
      },
    };
  };

  resetDisk();
  const spy = spySafeStorage(true);
  setSafeStorageForTests(spy.storage);
  const ws = path.join(userData, 'ro-ws');
  saveConfig({ apiKey: 'warm-secret', workspace: ws });
  // Trigger fresh cold disk read baseline: clear settingsCache by overwriting file on disk
  fs.writeFileSync(configPath(), JSON.stringify({ workspace: ws }), 'utf8');
  assert.equal(hasStoredWorkspace(ws), false);
  assert.deepEqual(spy.counts, { encrypt: 1, decrypt: 0 });

  // Cold read-only read must decrypt from disk without warming settingsCache or credentialsCache
  const firstRo = loadConfigReadOnly();
  assert.equal(firstRo.workspace, ws);
  assert.equal(firstRo.apiKey, 'warm-secret');
  assert.equal(hasStoredWorkspace(ws), false, 'read-only read must not warm settingsCache');
  assert.equal(spy.counts.decrypt, 1);

  // Next normal loadConfig() must still miss credentialsCache (decrypt=2) and then warm both caches
  const loaded = loadConfig();
  assert.equal(loaded.apiKey, 'warm-secret');
  assert.equal(hasStoredWorkspace(ws), true);
  assert.equal(spy.counts.decrypt, 2, 'cold readOnly must not populate credentialsCache');

  // Warm read-only read must not evict or invalidate warmed caches
  const warmRo = loadConfigReadOnly();
  assert.equal(warmRo.workspace, ws);
  assert.equal(warmRo.apiKey, 'warm-secret');
  assert.equal(spy.counts.decrypt, 3);
  assert.equal(hasStoredWorkspace(ws), true, 'read-only read must not evict warmed settingsCache');

  // Subsequent normal loadConfig() must still hit warmed credentialsCache (decrypt stays 3)
  assert.equal(loadConfig().apiKey, 'warm-secret');
  assert.equal(spy.counts.decrypt, 3, 'warm readOnly must not clear credentialsCache');
});

test('loadConfigReadOnly does not poison shared canEncryptVerifiedImpl cache when keychain becomes unavailable', () => {
  resetDisk();
  let available = true;
  let availabilityChecks = 0;
  const storage = {
    isEncryptionAvailable: () => { availabilityChecks += 1; return available; },
    encryptString: (text) => Buffer.from(`enc:${text}`, 'utf8'),
    decryptString: (buf) => buf.toString('utf8').slice(4),
  };
  setSafeStorageForTests(storage);
  fs.writeFileSync(credentialsPath(), JSON.stringify({ apiKey: 'plain-key' }), 'utf8');

  const ro = loadConfigReadOnly();
  assert.equal(ro.apiKey, 'plain-key');
  assert.equal(availabilityChecks, 1);

  available = false;
  assert.equal(credentialStorageMode(), 'plaintext', 'readOnly probe must not cache positive safeStorage state');
  assert.equal(availabilityChecks, 2);

  available = true;
  assert.equal(loadConfig().apiKey, 'plain-key');
  assert.equal(availabilityChecks, 3);
  assert.equal(credentialStorageMode(), 'encrypted', 'normal loadConfig must still cache positive safeStorage state');
  assert.equal(availabilityChecks, 3);
});
