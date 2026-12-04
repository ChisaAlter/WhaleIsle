// Machine-registry pure logic for dsh-remote.
//
// Issue #13: a SAVED machine is only a standby connection — it must never
// silently become the "active remote context" of every session. The registry
// therefore keeps `currentId` as an EXPLICIT user choice:
//   • loadMachines never falls back to the first saved machine,
//   • a stale currentId (machine deleted meanwhile) resolves to null,
//   • add/update never auto-activate; only an explicit "set current" does,
//   • deleting the current machine leaves NO current (no auto-promotion).
// Keeping this logic in one module makes the guarantee unit-testable and
// shared between the HTTP routes and the tools (rw_connect).

import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import path from 'node:path'

/** Load { list, currentId, explicitNone } from the registry file. */
export function loadMachines(file) {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'))
    if (Array.isArray(j.list)) {
      const list = j.list
      // Explicit choice only — no fallback to the first machine, no activation
      // of a stale/deleted id (issue #13).
      const currentId = j.currentId && list.some((m) => m.id === j.currentId) ? j.currentId : null
      // A persisted `currentId: null` is a deliberate "active remote = none"
      // (the user cleared the current machine). It must survive restarts so a
      // config-level default host cannot silently reactivate a context the user
      // explicitly turned off. `explicitNone` is true when the file carries an
      // explicit null (vs. a fresh file where currentId is simply absent).
      const explicitNone = Object.prototype.hasOwnProperty.call(j, 'currentId') && j.currentId == null
      return { list, currentId, explicitNone }
    }
  } catch (error) { if (error?.code !== 'ENOENT') console.warn('[dsh-remote/registry] 读取 SSH 主机配置失败；请检查文件权限与 JSON 格式。', error); }
  return { list: [], currentId: null, explicitNone: false }
}

/** Persist { list, currentId }. `currentId` may be null → active remote = none.
 *  Pass `keepCurrentKey: false` (add/update a machine without touching the
 *  current selection) to PRESERVE whatever `currentId` the file already holds
 *  — so merely saving a machine never flips a fresh registry into "explicit
 *  none", nor clears an explicit choice. When no previous file exists the
 *  `currentId` key is omitted entirely (fresh registry = "no choice yet"). */
export function saveMachines(file, list, currentId, keepCurrentKey = true) {
  try { mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }) } catch { /* The following write reports a directory or permission failure to the caller. */ }
  let stored = currentId
  let hasStored = keepCurrentKey
  if (!keepCurrentKey) {
    try {
      const prev = JSON.parse(readFileSync(file, 'utf8'))
      if (prev && Object.prototype.hasOwnProperty.call(prev, 'currentId')) {
        stored = prev.currentId
        hasStored = true
      }
    } catch { /* no previous file → omit the key */ }
  }
  const payload = { list }
  if (hasStored) payload.currentId = stored
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, file)
  } catch (err) {
    try { unlinkSync(tmp) } catch { /* ignore */ }
    throw err
  }
}

export const passwordSecretId = (m) => (m && m.passwordSecretKey) || (m && m.id) || ''
export const passphraseSecretId = (id) => `${id}.passphrase`
export const proxyPasswordSecretId = (id) => `${id}.proxy-password`

/** Strip secrets before sending a machine to the client. */
export function sanitizeMachine(m) {
  if (!m) return m
  const { password, passphrase, proxy, passwordSecretKey: _passwordSecretKey, ...rest } = m
  const out = {
    ...rest,
    passwordSet: !!(m.passwordSet || (password && password.length)),
    passphraseSet: !!(m.passphraseSet || (passphrase && passphrase.length)),
  }
  if (proxy) {
    const { password: proxyPassword, ...proxyRest } = proxy
    out.proxy = {
      ...proxyRest,
      passwordSet: !!(proxy.passwordSet || (proxyPassword && proxyPassword.length)),
    }
  }
  return out
}

/** Apply a machine's fields onto the live config object (pool + tools read it). */
export function applyMachine(config, m) {
  if (!m) return
  config.host = m.host
  config.port = Number(m.port) || 22
  config.username = m.username || ''
  config.password = m.password || ''
  config.privateKeyPath = m.privateKeyPath || ''
  config.passphrase = m.passphrase || ''
  config.workspace = m.workspace || (config.workspace || '')
  if (m.hostKeyMode) config.hostKeyMode = m.hostKeyMode
  if (typeof m.useAgent === 'boolean') config.useAgent = m.useAgent
  if (typeof m.keyboardInteractive === 'boolean') config.keyboardInteractive = m.keyboardInteractive
  config.proxy = m.proxy && m.proxy.host ? m.proxy : undefined
}

/** Mint a fresh machine id. */
export function machineId() {
  return 'm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6)
}

function hasAnyStoredKeychainSecret(prev) {
  if (!prev || !prev.credentialBackend || prev.credentialBackend === 'plain') return false
  return !!(
    (prev.passwordSet && !prev.password) ||
    (prev.passphraseSet && !prev.passphrase) ||
    (prev.proxy && prev.proxy.passwordSet && !prev.proxy.password)
  )
}

async function persistSecretField({
  rawValue,
  prevValue,
  prevSet,
  secretKey,
  requestedBackend,
  state,
  secretsDir,
  persistPassword,
}) {
  const effectiveRaw = rawValue || (requestedBackend !== 'plain' && prevValue ? prevValue : '')
  if (effectiveRaw) {
    const persisted = await persistPassword({
      backend: state.credentialBackend,
      machineId: secretKey,
      password: effectiveRaw,
      secretsDir,
    })
    if (persisted.stored === 'secret') {
      state.credentialBackend = persisted.credentialBackend
      state.anySecretStored = true
    } else if (!state.anySecretStored) {
      state.credentialBackend = persisted.credentialBackend
    }
    if (persisted.warning && !state.warning) {
      state.warning = persisted.warning
      state.warningDetail = persisted.error
    }
    return { value: persisted.password, isSet: true }
  }
  return { value: prevValue || '', isSet: !!(prevValue || prevSet) }
}

async function persistProxyConfig({ id, proxyBody, prev, requestedBackend, state, secretsDir, persistPassword, deleteSecret }) {
  if (!proxyBody) {
    if (prev && prev.proxy && prev.credentialBackend && prev.credentialBackend !== 'plain') {
      await deleteSecret(proxyPasswordSecretId(id), secretsDir)
    }
    return undefined
  }
  const proxyUser = String(proxyBody.username || '').trim()
  const samePrev = !!(prev && prev.proxy && prev.proxy.host === String(proxyBody.host) && prev.proxy.username === proxyUser)
  const rawProxyPw = proxyBody.password ? String(proxyBody.password) : ''
  const proxyRes = await persistSecretField({
    rawValue: rawProxyPw,
    prevValue: samePrev ? prev.proxy.password : '',
    prevSet: samePrev ? prev.proxy.passwordSet : false,
    secretKey: proxyPasswordSecretId(id),
    requestedBackend,
    state,
    secretsDir,
    persistPassword,
  })
  if (!rawProxyPw && !samePrev && prev && prev.credentialBackend && prev.credentialBackend !== 'plain') {
    await deleteSecret(proxyPasswordSecretId(id), secretsDir)
  }
  return {
    host: String(proxyBody.host),
    port: Number(proxyBody.port) || 22,
    username: proxyUser,
    password: proxyRes.value,
    passwordSet: proxyRes.isSet,
    privateKeyPath: String(proxyBody.privateKeyPath || '').trim(),
  }
}

function formatMachineRecord({ id, host, body, prev, pwRes, ppRes, proxy, credentialBackend, passwordSecretKey }) {
  return {
    id,
    name: String(body.name || '').trim() || host,
    host,
    port: Number(body.port) || 22,
    username: String(body.username || '').trim() || 'root',
    password: pwRes.value,
    passwordSet: pwRes.isSet,
    ...(credentialBackend !== 'plain' && pwRes.isSet && !pwRes.value && passwordSecretKey && passwordSecretKey !== id
      ? { passwordSecretKey }
      : {}),
    privateKeyPath: String(body.privateKeyPath || '').trim(),
    passphrase: ppRes.value,
    passphraseSet: ppRes.isSet,
    workspace: String(body.workspace || '').trim(),
    hostKeyMode: body.hostKeyMode || '',
    useAgent: !!body.useAgent,
    keyboardInteractive: !!body.keyboardInteractive,
    proxy,
    credentialBackend,
    recentWorkspaces: prev?.recentWorkspaces || [],
    lastConnectedAt: prev?.lastConnectedAt || null,
    latencyMs: prev?.latencyMs || null,
  }
}

/** Build a machine record from an HTTP add/update payload and persist secrets uniformly. */
export async function buildAndPersistMachine({
  id,
  body,
  prev,
  requestedBackend,
  secretsDir,
  persistPassword,
  deleteSecret,
  passwordSecretKey,
}) {
  const host = String(body.host || '').trim()
  const proxyBody = body.proxy && body.proxy.host ? body.proxy : null
  const state = {
    credentialBackend: requestedBackend,
    anySecretStored: hasAnyStoredKeychainSecret(prev),
    warning: '',
    warningDetail: '',
  }
  const effectivePwKey = passwordSecretKey || prev?.passwordSecretKey || id

  const pwRes = await persistSecretField({
    rawValue: body.password ? String(body.password) : '',
    prevValue: prev?.password || '',
    prevSet: !!prev?.passwordSet,
    secretKey: effectivePwKey,
    requestedBackend,
    state,
    secretsDir,
    persistPassword,
  })
  const ppRes = await persistSecretField({
    rawValue: body.passphrase ? String(body.passphrase) : '',
    prevValue: prev?.passphrase || '',
    prevSet: !!prev?.passphraseSet,
    secretKey: passphraseSecretId(id),
    requestedBackend,
    state,
    secretsDir,
    persistPassword,
  })
  const proxy = await persistProxyConfig({
    id,
    proxyBody,
    prev,
    requestedBackend,
    state,
    secretsDir,
    persistPassword,
    deleteSecret,
  })
  const rec = formatMachineRecord({
    id,
    host,
    body,
    prev,
    pwRes,
    ppRes,
    proxy,
    credentialBackend: state.credentialBackend,
    passwordSecretKey: effectivePwKey,
  })
  return { rec, warning: state.warning, warningDetail: state.warningDetail }
}

/** Delete all OS-keychain secrets owned by a machine record. */
export async function deleteMachineSecrets(m, secretsDir, deleteSecret) {
  if (!m || !m.credentialBackend || m.credentialBackend === 'plain') return
  const keys = Array.from(new Set([
    m.id,
    passwordSecretId(m),
    passphraseSecretId(m.id),
    proxyPasswordSecretId(m.id),
  ].filter(Boolean)))
  await Promise.all(keys.map((key) => deleteSecret(key, secretsDir)))
}

/** Return a FIFO async serializer so competing callers cannot interleave registry writes. */
export function createSerialQueue() {
  let tail = Promise.resolve()
  return (fn) => {
    const run = tail.then(fn, fn)
    tail = run.then(() => {}, () => {})
    return run
  }
}

async function deleteSecretQuietly(secretKey, secretsDir, deleteSecret) {
  if (!secretKey) return
  try {
    await deleteSecret(secretKey, secretsDir)
  } catch { /* Best-effort secret cleanup must not fail machine operations. */ }
}

function buildConnectedMachinePlan({ prev, rec, id, platformBackend }) {
  const requestedBackend = prev?.credentialBackend || (rec.password ? platformBackend() : 'plain')
  const prevPwKey = prev ? passwordSecretId(prev) : ''
  const stagedPwKey = rec.password && requestedBackend !== 'plain'
    ? `${id}.pw-${randomBytes(4).toString('hex')}`
    : (prev?.passwordSecretKey || id)
  const body = {
    ...(prev || {}),
    name: prev?.name || rec.host,
    host: rec.host,
    port: rec.port,
    username: rec.username,
    password: rec.password,
    privateKeyPath: rec.privateKeyPath || prev?.privateKeyPath || '',
  }
  return { requestedBackend, prevPwKey, stagedPwKey, body }
}

function replaceMachineInCopy(machines, id, rec) {
  let replaced = false
  const next = machines.map((m) => {
    if (m.id !== id) return m
    replaced = true
    return rec
  })
  if (!replaced) next.push(rec)
  return next
}

function shouldDeletePrevPasswordKey(prev, prevPwKey, stagedPwKey, savedRec) {
  return Boolean(
    prev &&
    prevPwKey &&
    prevPwKey !== stagedPwKey &&
    prev.credentialBackend &&
    prev.credentialBackend !== 'plain' &&
    savedRec.passwordSecretKey === stagedPwKey,
  )
}

/** Upsert a machine from `rw_connect` with staged secret keys so stale writes never overwrite live credentials. */
export async function upsertConnectedMachine({
  machines, rec, platformBackend, secretsDir, persistPassword, deleteSecret, isStale, persistRegistry, onCommit,
}) {
  if (isStale && isStale()) return null
  const prev = machines.find((m) => m.host === rec.host && m.username === rec.username && Number(m.port) === rec.port) || null
  const id = prev ? prev.id : machineId()
  const { requestedBackend, prevPwKey, stagedPwKey, body } = buildConnectedMachinePlan({ prev, rec, id, platformBackend })
  const saved = await buildAndPersistMachine({
    id, body, prev, requestedBackend, secretsDir, persistPassword, deleteSecret, passwordSecretKey: stagedPwKey,
  })
  const hasStoredKey = saved.rec.credentialBackend !== 'plain' && saved.rec.passwordSet && !saved.rec.password
  if (isStale && isStale()) {
    if (stagedPwKey !== prevPwKey && hasStoredKey) await deleteSecretQuietly(stagedPwKey, secretsDir, deleteSecret)
    return null
  }
  const nextMachines = replaceMachineInCopy(machines, id, saved.rec)
  try {
    if (persistRegistry) await persistRegistry(nextMachines, id)
  } catch (err) {
    if (stagedPwKey !== prevPwKey && hasStoredKey) await deleteSecretQuietly(stagedPwKey, secretsDir, deleteSecret)
    throw err
  }
  const idx = machines.findIndex((m) => m.id === id)
  if (idx >= 0) machines[idx] = saved.rec
  else machines.push(saved.rec)
  if (onCommit) onCommit(id)
  if (shouldDeletePrevPasswordKey(prev, prevPwKey, stagedPwKey, saved.rec)) {
    await deleteSecretQuietly(prevPwKey, secretsDir, deleteSecret)
  }
  return id
}

/** Delete a machine and its OS-keychain secrets without leaving dangling indices or clobbering newer switches. */
export async function deleteMachineEntry({
  machines,
  id,
  secretsDir,
  deleteSecret,
  getCurrentId,
  setCurrentId,
  saveMachines,
  activeSwitcher,
}) {
  const initialIdx = machines.findIndex((m) => m.id === id)
  if (initialIdx < 0) return { found: false }
  const m = machines[initialIdx]
  await deleteMachineSecrets(m, secretsDir, deleteSecret)
  const idx = machines.findIndex((item) => item.id === m.id)
  if (idx >= 0) machines.splice(idx, 1)
  const wasCurrent = getCurrentId() === m.id
  if (wasCurrent) {
    setCurrentId(null)
    saveMachines(machines, null)
  } else {
    saveMachines(machines, getCurrentId())
  }
  await activeSwitcher.clearIfMachine(m.id)
  return { found: true, wasCurrent, currentId: getCurrentId() }
}

/** Add or update a standby machine entry under serialized registry access. */
export async function saveMachineEntry({
  machines,
  body,
  secretsDir,
  platformBackend,
  persistPassword,
  deleteSecret,
  getCurrentId,
  saveMachines,
}) {
  const host = String(body.host || '').trim()
  if (!host) return { status: 400, error: 'host required' }
  const id = body.id || machineId()
  const prevIdx = machines.findIndex((m) => m.id === id)
  const prev = prevIdx >= 0 ? machines[prevIdx] : null
  const requestedBackend = body.credentialBackend === 'plain' ? 'plain'
    : (body.encryptPassword ? platformBackend() : (prev && prev.credentialBackend ? prev.credentialBackend : 'plain'))
  const { rec, warning, warningDetail } = await buildAndPersistMachine({
    id, body, prev, requestedBackend, secretsDir, persistPassword, deleteSecret,
  })
  const nextList = replaceMachineInCopy(machines, id, rec)
  saveMachines(nextList, getCurrentId(), false)
  const idx = machines.findIndex((m) => m.id === id)
  if (idx >= 0) machines[idx] = rec
  else machines.push(rec)
  return { status: 200, rec, warning, warningDetail }
}

/**
 * Apply resolved secrets onto `config` and update the shared `pool` target.
 */
export function applyMachineWithSecrets(config, pool, m, { pw = '', passphrase = '', proxyPassword = '' } = {}) {
  const resolvedProxy = m.proxy && m.proxy.host
    ? { ...m.proxy, password: proxyPassword || m.proxy.password || '' }
    : undefined
  applyMachine(config, {
    ...m,
    password: pw || m.password || '',
    passphrase: passphrase || m.passphrase || '',
    proxy: resolvedProxy,
  })
  pool.setTarget({
    host: config.host,
    port: config.port,
    username: config.username,
    password: config.password,
    privateKeyPath: config.privateKeyPath,
    passphrase: config.passphrase,
    workspace: config.workspace,
    useAgent: config.useAgent,
    keyboardInteractive: config.keyboardInteractive,
    proxy: config.proxy,
    hostKeyMode: config.hostKeyMode,
  })
}

/**
 * Unbind shared `config`, `pool`, and auto-push watchers when leaving a remote machine.
 */
export function clearSharedPoolState({ config, pool, autoPushWatchers, clearEphemeral }) {
  clearEphemeral()
  if (!config.host) return
  config.host = ''
  config.port = 22
  config.username = ''
  config.password = ''
  config.workspace = ''
  pool.setTarget({ host: '', port: 22, username: '', workspace: '' })
  if (autoPushWatchers) {
    for (const [, entry] of autoPushWatchers) {
      if (!entry) continue
      try { entry.watcher && entry.watcher.close() } catch { /* Continue releasing remaining watchers. */ }
      if (entry.timer) clearTimeout(entry.timer)
    }
    autoPushWatchers.clear()
  }
}

function normalizeOwner(nextOwner) {
  return {
    kind: nextOwner?.kind || 'direct',
    machineId: nextOwner?.machineId ?? null,
  }
}

/**
 * Coordinate async secret lookup and active connection-pool updates so
 * slow out-of-order credential resolution cannot overwrite a newer selection.
 */
export function createActivePoolSwitcher({
  resolveMachine,
  resolveSecrets,
  commitActive,
  clearActive,
}) {
  let epoch = 0
  let intentOwner = { kind: 'none', machineId: null }
  let committedOwner = { kind: 'none', machineId: null }
  return {
    claimEpoch(nextOwner, options = {}) {
      epoch += 1
      const normalized = normalizeOwner(nextOwner)
      intentOwner = normalized
      if (options && options.committed) committedOwner = { ...normalized }
      return epoch
    },
    setOwner(expectedEpoch, nextOwner) {
      if (expectedEpoch !== epoch) return false
      intentOwner = normalizeOwner(nextOwner)
      return true
    },
    isCurrent(expectedEpoch) {
      return expectedEpoch === epoch
    },
    invalidate() {
      epoch += 1
      intentOwner = { kind: 'none', machineId: null }
    },
    async applyActive(expectedEpoch) {
      const myEpoch = expectedEpoch ?? ++epoch
      if (myEpoch !== epoch) return false
      const m = resolveMachine()
      if (!m || !m.host) return false
      if (intentOwner.kind === 'none' || intentOwner.kind === 'pending') {
        intentOwner = { kind: 'machine', machineId: m.id || null }
      }
      const secrets = await resolveSecrets(m)
      if (myEpoch !== epoch) return false
      commitActive(m, secrets)
      committedOwner = m.id
        ? { kind: intentOwner.kind === 'ephemeral' ? 'ephemeral' : 'machine', machineId: m.id }
        : { kind: 'direct', machineId: null }
      return myEpoch === epoch
    },
    async clearActive(expectedEpoch) {
      const myEpoch = expectedEpoch ?? ++epoch
      if (myEpoch !== epoch) return false
      intentOwner = { kind: 'none', machineId: null }
      committedOwner = { kind: 'none', machineId: null }
      await clearActive()
      return myEpoch === epoch
    },
    async clearIfMachine(machineId) {
      if (!machineId) return false
      const matchesIntent = intentOwner.kind === 'machine' && intentOwner.machineId === machineId
      const matchesCommitted = committedOwner.kind === 'machine' && committedOwner.machineId === machineId
      if (!matchesIntent && !matchesCommitted) return false
      if (matchesIntent) {
        epoch += 1
        intentOwner = { kind: 'none', machineId: null }
      }
      if (matchesCommitted) {
        committedOwner = { kind: 'none', machineId: null }
        await clearActive()
      }
      return true
    },
  }
}
