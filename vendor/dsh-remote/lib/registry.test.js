import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { persistPassword } from './credential.js'
import {
  buildAndPersistMachine,
  createActivePoolSwitcher,
  deleteMachineSecrets,
  loadMachines as loadRegistryMachines,
  passphraseSecretId,
  passwordSecretId,
  proxyPasswordSecretId,
  sanitizeMachine,
  saveMachines,
  upsertConnectedMachine,
} from './registry.js'

test('sanitizeMachine strips password, passphrase, and proxy.password while preserving set flags', () => {
  const sanitized = sanitizeMachine({
    id: 'm-1',
    host: 'example.com',
    port: 22,
    username: 'alice',
    password: 'pw-plain',
    passphrase: 'key-passphrase-secret',
    credentialBackend: 'plain',
    proxy: {
      host: 'jump.example.com',
      port: 22,
      username: 'bastion',
      password: 'proxy-secret',
      privateKeyPath: '',
    },
  })

  assert.equal('password' in sanitized, false)
  assert.equal('passphrase' in sanitized, false)
  assert.equal(sanitized.passwordSet, true)
  assert.equal(sanitized.passphraseSet, true)
  assert.ok(sanitized.proxy)
  assert.equal('password' in sanitized.proxy, false)
  assert.equal(sanitized.proxy.passwordSet, true)
  assert.equal(sanitized.proxy.host, 'jump.example.com')
})

test('sanitizeMachine honors persisted *Set flags when secrets are stored in OS keychain', () => {
  const sanitized = sanitizeMachine({
    id: 'm-2',
    host: 'example.com',
    password: '',
    passwordSet: true,
    passphrase: '',
    passphraseSet: true,
    credentialBackend: 'windows',
    proxy: {
      host: 'jump.example.com',
      password: '',
      passwordSet: true,
    },
  })

  assert.equal(sanitized.passwordSet, true)
  assert.equal(sanitized.passphraseSet, true)
  assert.equal(sanitized.proxy.passwordSet, true)
})

test('passphraseSecretId and proxyPasswordSecretId produce distinct account-safe keys', () => {
  assert.equal(passphraseSecretId('m-123'), 'm-123.passphrase')
  assert.equal(proxyPasswordSecretId('m-123'), 'm-123.proxy-password')
  assert.notEqual(passphraseSecretId('m-123'), 'm-123')
  assert.notEqual(proxyPasswordSecretId('m-123'), 'm-123')
  assert.notEqual(passphraseSecretId('m-123'), proxyPasswordSecretId('m-123'))
})

test('buildAndPersistMachine encrypts password, passphrase, and proxy.password and deleteMachineSecrets removes all three', async () => {
  const store = new Map()
  const save = async (key, secret) => {
    store.set(key, secret)
    return { ok: true, backend: 'windows', error: '' }
  }
  const del = async (key) => { store.delete(key) }

  const { rec, warning } = await buildAndPersistMachine({
    id: 'm-enc',
    body: {
      host: 'prod.example.com',
      password: 'ssh-password',
      passphrase: 'key-passphrase',
      proxy: { host: 'jump.example.com', username: 'jump', password: 'jump-password' },
    },
    prev: null,
    requestedBackend: 'windows',
    secretsDir: '.',
    persistPassword: (opts) => persistPassword({ ...opts, save }),
    deleteSecret: del,
  })

  assert.equal(warning, '')
  assert.equal(rec.credentialBackend, 'windows')
  assert.equal(rec.password, '')
  assert.equal(rec.passwordSet, true)
  assert.equal(rec.passphrase, '')
  assert.equal(rec.passphraseSet, true)
  assert.equal(rec.proxy.password, '')
  assert.equal(rec.proxy.passwordSet, true)
  assert.equal(store.get('m-enc'), 'ssh-password')
  assert.equal(store.get('m-enc.passphrase'), 'key-passphrase')
  assert.equal(store.get('m-enc.proxy-password'), 'jump-password')

  // Subsequent update with blank secret fields preserves flags and OS store entries
  const { rec: updated } = await buildAndPersistMachine({
    id: 'm-enc',
    body: {
      host: 'prod.example.com',
      proxy: { host: 'jump.example.com', username: 'jump', password: '' },
    },
    prev: rec,
    requestedBackend: 'windows',
    secretsDir: '.',
    persistPassword: (opts) => persistPassword({ ...opts, save }),
    deleteSecret: del,
  })
  assert.equal(updated.passwordSet, true)
  assert.equal(updated.passphraseSet, true)
  assert.equal(updated.proxy.passwordSet, true)
  assert.equal(store.size, 3)

  await deleteMachineSecrets(updated, '.', del)
  assert.equal(store.size, 0)
})

test('saveMachines cleans temp file and throws when atomic target is blocked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-remote-reg-'))
  try {
    const file = path.join(dir, 'machines.json')
    saveMachines(file, [{ id: 'm-1', host: 'one.example' }], 'm-1')
    assert.equal(loadRegistryMachines(file).currentId, 'm-1')

    const blockedTarget = path.join(dir, 'blocked.json')
    fs.mkdirSync(blockedTarget)
    assert.throws(() => {
      saveMachines(blockedTarget, [{ id: 'm-2', host: 'two.example' }], 'm-2')
    })
    assert.deepEqual(fs.readdirSync(dir).filter((name) => name.includes('.tmp')), [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('createActivePoolSwitcher drops late secret resolution after a newer switch or clear', async () => {
  let current = { id: 'm-a', host: 'a.example', password: '' }
  let activeConfigHost = ''
  let activePoolHost = ''
  let releaseSecretA
  const switcher = createActivePoolSwitcher({
    resolveMachine: () => current,
    resolveSecrets: async (m) => {
      if (m.id === 'm-a') {
        await new Promise((resolve) => { releaseSecretA = resolve })
        return { pw: 'secret-a', passphrase: '', proxyPassword: '' }
      }
      return { pw: 'secret-b', passphrase: '', proxyPassword: '' }
    },
    commitActive: (m) => { activeConfigHost = m.host; activePoolHost = m.host },
    clearActive: async () => { activeConfigHost = ''; activePoolHost = '' },
  })

  const slowA = switcher.applyActive()
  current = { id: 'm-b', host: 'b.example', password: '' }
  assert.equal(await switcher.applyActive(), true)
  assert.equal(activeConfigHost, 'b.example')
  assert.equal(activePoolHost, 'b.example')

  releaseSecretA()
  assert.equal(await slowA, false)
  assert.equal(activeConfigHost, 'b.example')
  assert.equal(activePoolHost, 'b.example')

  current = { id: 'm-a', host: 'a.example', password: '' }
  const clearedA = switcher.applyActive()
  await switcher.clearActive()
  releaseSecretA()
  assert.equal(await clearedA, false)
  assert.equal(activeConfigHost, '')
  assert.equal(activePoolHost, '')

  // Claiming an epoch for direct /dsh-remote/connect invalidates in-flight applyActive
  current = { id: 'm-a', host: 'a.example', password: '' }
  const applyEpochA = switcher.claimEpoch()
  const applyBeforeConnect = switcher.applyActive(applyEpochA)
  const connectEpoch = switcher.claimEpoch()
  activeConfigHost = 'direct.example'
  activePoolHost = 'direct.example'
  releaseSecretA()
  assert.equal(await applyBeforeConnect, false)
  assert.equal(switcher.isCurrent(applyEpochA), false)
  assert.equal(switcher.isCurrent(connectEpoch), true)
  assert.equal(activePoolHost, 'direct.example')

  // Pre-claimed epoch before async save refuses to apply when clearActive supersedes it
  const saveEpoch = switcher.claimEpoch()
  await switcher.clearActive()
  assert.equal(switcher.isCurrent(saveEpoch), false)
  assert.equal(await switcher.applyActive(saveEpoch), false)
  assert.equal(activePoolHost, '')
})

test('upsertConnectedMachine drops stale writes and cleans up newly stored secrets when superseded', async () => {
  const store = new Map()
  const machines = []
  let releasePersist
  let stale = false

  // Pre-stale skips persistPassword and leaves registry untouched
  const preStaleId = await upsertConnectedMachine({
    machines,
    rec: { host: 'pre.example', port: 22, username: 'alice', password: 'pw' },
    platformBackend: () => 'windows',
    secretsDir: '.',
    persistPassword: async () => { throw new Error('must not be called when already stale') },
    deleteSecret: async () => {},
    isStale: () => true,
  })
  assert.equal(preStaleId, null)
  assert.equal(machines.length, 0)

  // Mid-await stale cleans up newly stored keychain entry without pushing into machines
  const midPending = upsertConnectedMachine({
    machines,
    rec: { host: 'mid.example', port: 22, username: 'alice', password: 'pw-a' },
    platformBackend: () => 'windows',
    secretsDir: '.',
    persistPassword: ({ machineId, password }) => new Promise((resolve) => {
      releasePersist = () => {
        store.set(machineId, password)
        resolve({ stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' })
      }
    }),
    deleteSecret: async (key) => { store.delete(key) },
    isStale: () => stale,
  })
  await new Promise((r) => setTimeout(r, 10))
  stale = true
  releasePersist()
  assert.equal(await midPending, null)
  assert.equal(machines.length, 0)
  assert.equal(store.size, 0)

  // Stale overwrite of an EXISTING machine deletes only the staged key and preserves prev secret + record
  const existing = {
    id: 'm-exist',
    name: 'exist.example',
    host: 'exist.example',
    port: 22,
    username: 'alice',
    password: '',
    passwordSet: true,
    credentialBackend: 'windows',
  }
  const existList = [existing]
  store.set('m-exist', 'pw-old')
  let staleExist = false
  let releaseExist = null
  const existPending = upsertConnectedMachine({
    machines: existList,
    rec: { host: 'exist.example', port: 22, username: 'alice', password: 'pw-bad-stale' },
    platformBackend: () => 'windows',
    secretsDir: '.',
    persistPassword: ({ machineId, password }) => new Promise((resolve) => {
      releaseExist = () => {
        store.set(machineId, password)
        resolve({ stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' })
      }
    }),
    deleteSecret: async (key) => { store.delete(key) },
    isStale: () => staleExist,
  })
  await new Promise((r) => setTimeout(r, 10))
  staleExist = true
  releaseExist()
  assert.equal(await existPending, null)
  assert.equal(store.get('m-exist'), 'pw-old')
  assert.equal(store.size, 1)
  assert.equal(existList[0], existing)

  // Non-stale overwrite commits the staged key and removes the superseded previous key
  let committedId = ''
  const okId = await upsertConnectedMachine({
    machines: existList,
    rec: { host: 'exist.example', port: 22, username: 'alice', password: 'pw-fresh' },
    platformBackend: () => 'windows',
    secretsDir: '.',
    persistPassword: async ({ machineId, password }) => {
      store.set(machineId, password)
      return { stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' }
    },
    deleteSecret: async (key) => { store.delete(key) },
    onCommit: (id) => { committedId = id },
  })
  assert.equal(okId, 'm-exist')
  assert.equal(committedId, 'm-exist')
  assert.equal(store.has('m-exist'), false)
  assert.equal(store.get(passwordSecretId(existList[0])), 'pw-fresh')
  assert.equal(sanitizeMachine(existList[0]).passwordSecretKey, undefined)
})

test('createActivePoolSwitcher unbinds committed machine during pending switch without invalidating the newer epoch', async () => {
  let current = { id: 'm-a', host: 'a.example', password: '' }
  let activeConfigHost = ''
  let activePoolHost = ''
  let releaseSecretA = null
  const switcher = createActivePoolSwitcher({
    resolveMachine: () => current,
    resolveSecrets: async (m) => {
      if (m.id === 'm-a' && !releaseSecretA) {
        await new Promise((resolve) => { releaseSecretA = resolve })
      }
      return { pw: 'secret-' + m.id, passphrase: '', proxyPassword: '' }
    },
    commitActive: (m) => { activeConfigHost = m.host; activePoolHost = m.host },
    clearActive: async () => { activeConfigHost = ''; activePoolHost = '' },
  })

  // Commit A as the live pool owner.
  const epochA = switcher.claimEpoch({ kind: 'machine', machineId: 'm-a' })
  const applyA = switcher.applyActive(epochA)
  await new Promise((r) => setTimeout(r, 10))
  releaseSecretA()
  assert.equal(await applyA, true)
  assert.equal(activePoolHost, 'a.example')

  // B starts a pending switch (not committed yet); deleting A must still unbind A from the pool
  // without invalidating B's epoch, so if B later fails, A does not remain bound.
  const pendingEpochB = switcher.claimEpoch({ kind: 'pending', machineId: null })
  assert.equal(await switcher.clearIfMachine('m-a'), true)
  assert.equal(activeConfigHost, '')
  assert.equal(activePoolHost, '')
  assert.equal(switcher.isCurrent(pendingEpochB), true)

  // Now simulate A's in-flight applyActive before commit: clearIfMachine('m-a') cancels A's epoch.
  releaseSecretA = null
  const epochA2 = switcher.claimEpoch({ kind: 'machine', machineId: 'm-a' })
  const inflightA2 = switcher.applyActive(epochA2)
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(await switcher.clearIfMachine('m-a'), true)
  assert.equal(switcher.isCurrent(epochA2), false)
  releaseSecretA()
  assert.equal(await inflightA2, false)
  assert.equal(activePoolHost, '')
})

test('upsertConnectedMachine keeps in-memory list intact and cleans up staged key when persistRegistry throws', async () => {
  const store = new Map([['m-1', 'pw-old']])
  const prevRec = {
    id: 'm-1',
    name: 'exist.example',
    host: 'exist.example',
    port: 22,
    username: 'alice',
    password: '',
    passwordSet: true,
    credentialBackend: 'windows',
  }
  const list = [prevRec]

  await assert.rejects(() => upsertConnectedMachine({
    machines: list,
    rec: { host: 'exist.example', port: 22, username: 'alice', password: 'pw-new-bad' },
    platformBackend: () => 'windows',
    secretsDir: '.',
    persistPassword: async ({ machineId, password }) => {
      store.set(machineId, password)
      return { stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' }
    },
    deleteSecret: async (key) => { store.delete(key) },
    persistRegistry: async () => { throw new Error('EACCES: atomic rename failed') },
    onCommit: () => { throw new Error('onCommit must not run when persistRegistry fails') },
  }), /atomic rename failed/)

  assert.equal(list.length, 1)
  assert.equal(list[0], prevRec)
  assert.equal(store.size, 1)
  assert.equal(store.get('m-1'), 'pw-old')
})

test('saveMachineEntry stages all three secrets and rolls back cleanly without deleting old credentials when saveMachines fails', async () => {
  const { saveMachineEntry } = await import('./registry.js')
  const store = new Map([
    ['m-edit', 'old-pw'],
    ['m-edit.passphrase', 'old-pp'],
    ['m-edit.proxy-password', 'old-px'],
  ])
  const orig = {
    id: 'm-edit',
    name: 'Prod',
    host: 'prod.example',
    port: 22,
    username: 'alice',
    password: '',
    passwordSet: true,
    passphrase: '',
    passphraseSet: true,
    credentialBackend: 'windows',
    proxy: { host: 'jump.example', port: 22, username: 'bastion', password: '', passwordSet: true },
  }
  const machines = [orig]

  // Sub-case A: Updating password, passphrase, and removing jump proxy when saveMachines throws must preserve ALL old secrets.
  await assert.rejects(() => saveMachineEntry({
    machines,
    body: {
      id: 'm-edit',
      host: 'prod.example',
      port: 22,
      username: 'alice',
      password: 'new-pw',
      passphrase: 'new-pp',
      proxy: null,
      encryptPassword: true,
    },
    secretsDir: '.',
    platformBackend: () => 'windows',
    persistPassword: async ({ machineId, password }) => {
      store.set(machineId, password)
      return { stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' }
    },
    deleteSecret: async (key) => { store.delete(key) },
    getCurrentId: () => 'm-edit',
    saveMachines: () => { throw new Error('disk full') },
  }), /disk full/)

  assert.equal(machines.length, 1)
  assert.equal(machines[0], orig)
  assert.equal(store.size, 3)
  assert.equal(store.get('m-edit'), 'old-pw')
  assert.equal(store.get('m-edit.passphrase'), 'old-pp')
  assert.equal(store.get('m-edit.proxy-password'), 'old-px')

  // Sub-case B: Synchronous persistRegistry in upsertConnectedMachine commits in-memory state in the same turn without microtask interleaving.
  let diskSnapshot = null
  const syncedList = [{
    id: 'm-sync', host: 'sync.example', port: 22, username: 'bob',
    credentialBackend: 'windows', password: '', passwordSet: true, workspace: '',
  }]
  const syncKeys = new Map([['m-sync', 'pw-v1']])
  await upsertConnectedMachine({
    machines: syncedList,
    rec: { host: 'sync.example', port: 22, username: 'bob', password: 'pw-v2' },
    platformBackend: () => 'windows',
    secretsDir: '.',
    persistPassword: async ({ machineId, password }) => {
      syncKeys.set(machineId, password)
      return { stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' }
    },
    deleteSecret: async (key) => { syncKeys.delete(key) },
    persistRegistry: (nextList, id) => {
      diskSnapshot = { list: structuredClone(nextList), currentId: id }
      queueMicrotask(() => {
        // Simulates a queued writer observing memory only AFTER atomic disk+memory commit.
        assert.equal(syncedList[0].passwordSecretKey, diskSnapshot.list[0].passwordSecretKey)
      })
    },
  })
  assert.equal(syncKeys.has('m-sync'), false)
  assert.equal(syncKeys.get(passwordSecretId(diskSnapshot.list[0])), 'pw-v2')
  assert.equal(syncKeys.get(passwordSecretId(syncedList[0])), 'pw-v2')
})

test('saveMachineEntry preserves old jump-host proxy password when jump host changes with a new password and saveMachines fails', async () => {
  const { saveMachineEntry } = await import('./registry.js')
  const store = new Map([['m-1.proxy-password', 'pw-jump-old']])
  const orig = {
    id: 'm-1',
    name: 'Box',
    host: 'box.example',
    port: 22,
    username: 'alice',
    password: 'pw',
    credentialBackend: 'windows',
    proxy: { host: 'jump-old', port: 22, username: 'bastion', password: '', passwordSet: true },
  }
  const machines = [orig]

  await assert.rejects(() => saveMachineEntry({
    machines,
    body: {
      id: 'm-1',
      host: 'box.example',
      port: 22,
      username: 'alice',
      encryptPassword: true,
      proxy: { host: 'jump-new', port: 22, username: 'bastion2', password: 'pw-jump-new' },
    },
    secretsDir: '.',
    platformBackend: () => 'windows',
    persistPassword: async ({ machineId, password }) => {
      store.set(machineId, password)
      return { stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' }
    },
    deleteSecret: async (key) => { store.delete(key) },
    getCurrentId: () => 'm-1',
    saveMachines: () => { throw new Error('disk full') },
  }), /disk full/)

  assert.equal(machines.length, 1)
  assert.equal(machines[0], orig)
  assert.equal(store.size, 1)
  assert.equal(store.get('m-1.proxy-password'), 'pw-jump-old')
})

test('createActivePoolSwitcher + createSecretRetirementTracker keep same-id edits isolated until pool releases snapshot', async () => {
  const { collectPinnedSecretKeys, createSecretRetirementTracker, resolveCommittedMachine, saveMachineEntry } = await import('./registry.js')
  const store = new Map([
    ['m-active', 'pw-v1'],
    ['m-active.proxy-password', 'px-v1'],
  ])
  const machines = [{
    id: 'm-active',
    name: 'Box',
    host: 'v1.example',
    port: 22,
    username: 'alice',
    password: '',
    passwordSet: true,
    credentialBackend: 'windows',
    proxy: { host: 'jump1.example', port: 22, username: 'bastion', password: '', passwordSet: true },
  }]
  let currentId = 'm-active'
  let releasedFlush = null
  const retirement = createSecretRetirementTracker({
    secretsDir: '.',
    deleteSecret: async (key) => { store.delete(key) },
    getPinnedKeys: () => collectPinnedSecretKeys(machines, switcher.getCommittedMachine()),
  })
  const switcher = createActivePoolSwitcher({
    resolveMachine: (owner) => machines.find((m) => m.id === owner?.machineId) || null,
    resolveSecrets: async (m) => ({
      pw: store.get(passwordSecretId(m)) || '',
      passphrase: '',
      proxyPassword: store.get(proxyPasswordSecretId(m)) || '',
    }),
    commitActive: () => {},
    clearActive: async () => {},
    onReleaseSnapshot: async () => {
      releasedFlush = retirement.flush()
      await releasedFlush
    },
  })

  const ep = switcher.claimEpoch({ kind: 'machine', machineId: 'm-active' })
  assert.equal(await switcher.applyActive(ep), true)
  const v1Snap = switcher.getCommittedMachine()
  assert.equal(v1Snap.host, 'v1.example')

  // Edit same machine ID to a new target & credentials while v1 stays active on the pool.
  const saveRes = await saveMachineEntry({
    machines,
    body: {
      id: 'm-active',
      host: 'v2.example',
      port: 22,
      username: 'alice',
      password: 'pw-v2',
      encryptPassword: true,
      proxy: { host: 'jump2.example', port: 22, username: 'bastion2', password: 'px-v2' },
    },
    secretsDir: '.',
    platformBackend: () => 'windows',
    persistPassword: async ({ machineId, password }) => {
      store.set(machineId, password)
      return { stored: 'secret', credentialBackend: 'windows', password: '', warning: '', error: '' }
    },
    deleteSecret: async (key) => { store.delete(key) },
    retireSecrets: (keys) => retirement.retire(keys),
    getCurrentId: () => currentId,
    saveMachines: () => {},
  })
  assert.equal(saveRes.status, 200)
  // Old v1 keys are deferred, NOT deleted, and committedMachine still points at v1.
  assert.equal(store.get('m-active'), 'pw-v1')
  assert.equal(store.get('m-active.proxy-password'), 'px-v1')
  assert.equal(retirement.pending().length, 2)
  const resolved = resolveCommittedMachine({
    committedOwner: switcher.getCommittedOwner(),
    committedMachine: switcher.getCommittedMachine(),
    machines,
  })
  assert.equal(resolved.host, 'v1.example')
  assert.equal(store.get(passwordSecretId(resolved)), 'pw-v1')
  assert.equal(store.get(proxyPasswordSecretId(resolved)), 'px-v1')

  // Releasing v1 snapshot deletes old v1 keys and preserves v2 staged keys.
  currentId = null
  await switcher.clearActive()
  await releasedFlush
  assert.equal(store.has('m-active'), false)
  assert.equal(store.has('m-active.proxy-password'), false)
  assert.equal(retirement.pending().length, 0)
  assert.equal(store.get(passwordSecretId(machines[0])), 'pw-v2')
  assert.equal(store.get(proxyPasswordSecretId(machines[0])), 'px-v2')
})
