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
export const passphraseSecretId = (m) => typeof m === 'string'
  ? `${m}.passphrase`
  : ((m && m.passphraseSecretKey) || (m && m.id ? `${m.id}.passphrase` : ''))
export const proxyPasswordSecretId = (m) => typeof m === 'string'
  ? `${m}.proxy-password`
  : ((m && m.proxy && m.proxy.passwordSecretKey) || (m && m.id ? `${m.id}.proxy-password` : ''))

/** Strip secrets before sending a machine to the client. */
export function sanitizeMachine(m) {
  if (!m) return m
  const { password, passphrase, proxy, passwordSecretKey: _pwK, passphraseSecretKey: _ppK, ...rest } = m
  const out = {
    ...rest,
    passwordSet: !!(m.passwordSet || (password && password.length)),
    passphraseSet: !!(m.passphraseSet || (passphrase && passphrase.length)),
  }
  if (proxy) {
    const { password: proxyPassword, passwordSecretKey: _pxK, ...proxyRest } = proxy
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

function chooseTargetSecretKey({
  id, suffix, defaultKey, prevKey, rawValue, prevValue, requestedBackend, stageSecrets, prevWasKeychain, explicitKey = '',
}) {
  const willWrite = Boolean(rawValue || (requestedBackend !== 'plain' && prevValue))
  if (!willWrite || requestedBackend === 'plain') return prevKey || defaultKey
  if (explicitKey) return explicitKey
  if (stageSecrets && prevWasKeychain && prevKey) return `${id}.${suffix}-${randomBytes(4).toString('hex')}`
  return defaultKey
}

async function persistStagedSecretField({
  id, suffix, defaultKey, rawValue, prevValue, prevSet, prevKey, requestedBackend,
  state, secretsDir, persistPassword, stageSecrets, prevWasKeychain, stagedKeys, retiredKeys, explicitKey = '',
}) {
  const targetKey = chooseTargetSecretKey({
    id, suffix, defaultKey, prevKey, rawValue, prevValue, requestedBackend, stageSecrets, prevWasKeychain, explicitKey,
  })
  const prevBackend = state.credentialBackend
  const res = await persistSecretField({
    rawValue, prevValue, prevSet, secretKey: targetKey, requestedBackend, state, secretsDir, persistPassword,
  })
  const wrote = Boolean(rawValue || (requestedBackend !== 'plain' && prevValue))
    && res.isSet && !res.value && prevBackend !== 'plain' && state.credentialBackend !== 'plain'
  if (wrote) {
    if (stageSecrets && (!prevWasKeychain || targetKey !== prevKey)) stagedKeys.push(targetKey)
    if (prevWasKeychain && prevKey && prevKey !== targetKey) retiredKeys.push(prevKey)
    return { ...res, secretKey: targetKey }
  }
  if (prevWasKeychain && prevKey && (rawValue || state.credentialBackend === 'plain')) {
    retiredKeys.push(prevKey)
  }
  return { ...res, secretKey: prevKey || defaultKey }
}

function optionalSecretKey(credentialBackend, res, secretKey, defaultKey, fieldName) {
  if (credentialBackend === 'plain' || !res.isSet || res.value || !secretKey || secretKey === defaultKey) {
    return {}
  }
  return { [fieldName]: secretKey }
}

async function retireOrDeleteKey(key, { stageSecrets, retiredKeys, deleteSecret, secretsDir }) {
  if (!key) return
  if (stageSecrets) retiredKeys.push(key)
  else await deleteSecret(key, secretsDir)
}

function isSameProxyTarget(prev, proxyBody, proxyUser) {
  return Boolean(prev?.proxy && prev.proxy.host === String(proxyBody.host) && prev.proxy.username === proxyUser)
}

function prevProxySecretInputs(prev, samePrev, prevProxyKey, defaultKey) {
  if (!samePrev) return { prevValue: '', prevSet: false, prevKey: prevProxyKey }
  return {
    prevValue: prev.proxy.password,
    prevSet: prev.proxy.passwordSet,
    prevKey: prevProxyKey || defaultKey,
  }
}

function createPersistState(requestedBackend, prev) {
  return {
    credentialBackend: requestedBackend,
    anySecretStored: hasAnyStoredKeychainSecret(prev),
    warning: '',
    warningDetail: '',
  }
}

async function persistProxyConfig({
  id, proxyBody, prev, requestedBackend, state, secretsDir, persistPassword, deleteSecret,
  stageSecrets, prevWasKeychain, stagedKeys, retiredKeys,
}) {
  const prevProxyKey = prev?.proxy ? proxyPasswordSecretId(prev) : ''
  const hasPrevProxyKey = Boolean(prevWasKeychain && prevProxyKey)
  const cleanupOpts = { stageSecrets, retiredKeys, deleteSecret, secretsDir }
  if (!proxyBody) {
    if (hasPrevProxyKey) await retireOrDeleteKey(prevProxyKey, cleanupOpts)
    return undefined
  }
  const proxyUser = String(proxyBody.username || '').trim()
  const samePrev = isSameProxyTarget(prev, proxyBody, proxyUser)
  const rawProxyPw = String(proxyBody.password || '')
  const defaultKey = proxyPasswordSecretId(id)
  const proxyRes = await persistStagedSecretField({
    id, suffix: 'px', defaultKey,
    rawValue: rawProxyPw,
    ...prevProxySecretInputs(prev, samePrev, prevProxyKey, defaultKey),
    requestedBackend, state, secretsDir, persistPassword,
    stageSecrets, prevWasKeychain: hasPrevProxyKey, stagedKeys, retiredKeys,
  })
  if (!rawProxyPw && !samePrev && hasPrevProxyKey) {
    await retireOrDeleteKey(prevProxyKey, cleanupOpts)
  }
  return {
    host: String(proxyBody.host),
    port: Number(proxyBody.port) || 22,
    username: proxyUser,
    password: proxyRes.value,
    passwordSet: proxyRes.isSet,
    ...optionalSecretKey(state.credentialBackend, proxyRes, proxyRes.secretKey, defaultKey, 'passwordSecretKey'),
    privateKeyPath: String(proxyBody.privateKeyPath || '').trim(),
  }
}

function formatMachineRecord({
  id, host, body, prev, pwRes, ppRes, proxy, credentialBackend, passwordSecretKey, passphraseSecretKey,
}) {
  return {
    id,
    name: String(body.name || '').trim() || host,
    host,
    port: Number(body.port) || 22,
    username: String(body.username || '').trim() || 'root',
    password: pwRes.value,
    passwordSet: pwRes.isSet,
    ...optionalSecretKey(credentialBackend, pwRes, passwordSecretKey, id, 'passwordSecretKey'),
    privateKeyPath: String(body.privateKeyPath || '').trim(),
    passphrase: ppRes.value,
    passphraseSet: ppRes.isSet,
    ...optionalSecretKey(credentialBackend, ppRes, passphraseSecretKey, passphraseSecretId(id), 'passphraseSecretKey'),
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

function prevFieldSnapshot(prev, valueKey, setKey, keyResolver) {
  if (!prev) return { prevValue: '', prevSet: false, prevKey: '' }
  return {
    prevValue: prev[valueKey] || '',
    prevSet: Boolean(prev[setKey]),
    prevKey: keyResolver(prev),
  }
}

/** Build a machine record from an HTTP add/update payload and persist secrets uniformly. */
export async function buildAndPersistMachine({
  id, body, prev, requestedBackend, secretsDir, persistPassword, deleteSecret, passwordSecretKey, stageSecrets = false,
}) {
  const host = String(body.host || '').trim()
  const proxyBody = body.proxy?.host ? body.proxy : null
  const prevWasKeychain = Boolean(prev?.credentialBackend && prev.credentialBackend !== 'plain')
  const state = createPersistState(requestedBackend, prev)
  const stagedKeys = []
  const retiredKeys = []
  const explicitKey = passwordSecretKey || ''
  const defaultPwKey = explicitKey || prev?.passwordSecretKey || id
  const pwRes = await persistStagedSecretField({
    id, suffix: 'pw', defaultKey: defaultPwKey, explicitKey,
    rawValue: String(body.password || ''),
    ...prevFieldSnapshot(prev, 'password', 'passwordSet', passwordSecretId),
    requestedBackend, state, secretsDir, persistPassword,
    stageSecrets, prevWasKeychain, stagedKeys, retiredKeys,
  })
  const ppRes = await persistStagedSecretField({
    id, suffix: 'pp', defaultKey: passphraseSecretId(id),
    rawValue: String(body.passphrase || ''),
    ...prevFieldSnapshot(prev, 'passphrase', 'passphraseSet', passphraseSecretId),
    requestedBackend, state, secretsDir, persistPassword,
    stageSecrets, prevWasKeychain, stagedKeys, retiredKeys,
  })
  const proxy = await persistProxyConfig({
    id, proxyBody, prev, requestedBackend, state, secretsDir, persistPassword, deleteSecret,
    stageSecrets, prevWasKeychain, stagedKeys, retiredKeys,
  })
  const rec = formatMachineRecord({
    id, host, body, prev, pwRes, ppRes, proxy, credentialBackend: state.credentialBackend,
    passwordSecretKey: pwRes.secretKey, passphraseSecretKey: ppRes.secretKey,
  })
  return {
    rec,
    warning: state.warning,
    warningDetail: state.warningDetail,
    stagedKeys: Array.from(new Set(stagedKeys)),
    retiredKeys: Array.from(new Set(retiredKeys)),
  }
}

/** Delete all OS-keychain secrets owned by a machine record. */
export async function deleteMachineSecrets(m, secretsDir, deleteSecret) {
  if (!m || !m.credentialBackend || m.credentialBackend === 'plain') return
  const keys = Array.from(new Set([
    m.id,
    passwordSecretId(m),
    passphraseSecretId(m.id),
    passphraseSecretId(m),
    proxyPasswordSecretId(m.id),
    proxyPasswordSecretId(m),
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

async function deleteKeysQuietly(keys, secretsDir, deleteSecret) {
  for (const key of keys || []) {
    await deleteSecretQuietly(key, secretsDir, deleteSecret)
  }
}

function commitMachinesList(machines, id, rec) {
  const idx = machines.findIndex((m) => m.id === id)
  if (idx >= 0) machines[idx] = rec
  else machines.push(rec)
}

/** Upsert a machine from `rw_connect` with staged secret keys and synchronous commit after persistence. */
export async function upsertConnectedMachine({
  machines, rec, platformBackend, secretsDir, persistPassword, deleteSecret, retireSecrets, isStale, persistRegistry, onCommit,
}) {
  if (isStale && isStale()) return null
  const prev = machines.find((m) => m.host === rec.host && m.username === rec.username && Number(m.port) === rec.port) || null
  const id = prev ? prev.id : machineId()
  const { requestedBackend, prevPwKey, stagedPwKey, body } = buildConnectedMachinePlan({ prev, rec, id, platformBackend })
  const saved = await buildAndPersistMachine({
    id, body, prev, requestedBackend, secretsDir, persistPassword, deleteSecret, passwordSecretKey: stagedPwKey, stageSecrets: true,
  })
  if (isStale && isStale()) {
    await deleteKeysQuietly(saved.stagedKeys, secretsDir, deleteSecret)
    return null
  }
  const nextMachines = replaceMachineInCopy(machines, id, saved.rec)
  try {
    const persisted = persistRegistry ? persistRegistry(nextMachines, id) : undefined
    if (persisted && typeof persisted.then === 'function') await persisted
  } catch (err) {
    await deleteKeysQuietly(saved.stagedKeys, secretsDir, deleteSecret)
    throw err
  }
  commitMachinesList(machines, id, saved.rec)
  if (onCommit) onCommit(id)
  const retired = [...saved.retiredKeys]
  if (shouldDeletePrevPasswordKey(prev, prevPwKey, stagedPwKey, saved.rec)) retired.push(prevPwKey)
  const uniqueRetired = Array.from(new Set(retired))
  if (typeof retireSecrets === 'function') await retireSecrets(uniqueRetired)
  else await deleteKeysQuietly(uniqueRetired, secretsDir, deleteSecret)
  return id
}

/** Clone a machine record (including proxy sub-object) for immutable active-pool snapshotting. */
export function cloneMachineSnapshot(m) {
  if (!m) return null
  return m.proxy ? { ...m, proxy: { ...m.proxy } } : { ...m }
}

function resolveProxySnapshot(srcProxy, fallbackProxy) {
  if (srcProxy?.host) return { ...srcProxy }
  if (fallbackProxy?.host) return { ...fallbackProxy }
  return undefined
}

function pickField(src, fallback, key, defaultVal = '') {
  if (src && src[key] !== undefined) return String(src[key])
  if (fallback && fallback[key] !== undefined) return String(fallback[key])
  return defaultVal
}

/** Build a synthetic snapshot for a direct (unsaved) connection request/config. */
export function snapshotDirectTarget(src, fallback = {}) {
  const host = String(src?.host || fallback.host || '')
  return {
    id: '',
    name: host,
    host,
    port: Number(src?.port) || Number(fallback.port) || 22,
    username: pickField(src, fallback, 'username'),
    password: pickField(src, fallback, 'password'),
    privateKeyPath: pickField(src, fallback, 'privateKeyPath'),
    passphrase: pickField(src, fallback, 'passphrase'),
    proxy: resolveProxySnapshot(src?.proxy, fallback.proxy),
  }
}

/** Return keychain secret IDs currently referenced by a machine record. */
export function secretKeysOfMachine(m) {
  if (!m || !m.credentialBackend || m.credentialBackend === 'plain') return []
  const keys = []
  if (m.passwordSet && !m.password) keys.push(passwordSecretId(m))
  if (m.passphraseSet && !m.passphrase) keys.push(passphraseSecretId(m))
  if (m.proxy && m.proxy.passwordSet && !m.proxy.password) keys.push(proxyPasswordSecretId(m))
  return [...new Set(keys.filter(Boolean))]
}

/** Collect all secret keys currently referenced by saved machines or an active snapshot. */
export function collectPinnedSecretKeys(machines, committedMachine = null) {
  const pinned = new Set(secretKeysOfMachine(committedMachine))
  for (const item of machines || []) {
    for (const key of secretKeysOfMachine(item)) pinned.add(key)
  }
  return pinned
}

/** Defer deleting retired keychain entries while an active committed snapshot still references them. */
export function createSecretRetirementTracker({ secretsDir, deleteSecret, getPinnedKeys }) {
  const deferred = new Set()
  const flush = async () => {
    const pinned = getPinnedKeys()
    const ready = []
    for (const key of deferred) {
      if (!pinned.has(key)) {
        deferred.delete(key)
        ready.push(key)
      }
    }
    await deleteKeysQuietly(ready, secretsDir, deleteSecret)
  }
  const retire = async (keys) => {
    const pinned = getPinnedKeys()
    const immediate = []
    for (const key of new Set((keys || []).filter(Boolean))) {
      if (pinned.has(key)) deferred.add(key)
      else immediate.push(key)
    }
    await deleteKeysQuietly(immediate, secretsDir, deleteSecret)
  }
  return { retire, flush, pending: () => [...deferred] }
}

/** Delete a machine and its OS-keychain secrets without leaving dangling indices or clobbering active pool snapshots. */
export async function deleteMachineEntry({
  machines, id, secretsDir, deleteSecret, getCurrentId, setCurrentId, saveMachines, activeSwitcher,
}) {
  const initialIdx = machines.findIndex((m) => m.id === id)
  if (initialIdx < 0) return { found: false }
  const m = machines[initialIdx]
  const wasCurrent = getCurrentId() === m.id
  const nextList = machines.filter((item) => item.id !== m.id)
  saveMachines(nextList, wasCurrent ? null : getCurrentId())
  const idx = machines.findIndex((item) => item.id === m.id)
  if (idx >= 0) machines.splice(idx, 1)
  if (wasCurrent) setCurrentId(null)
  await activeSwitcher.clearIfMachine(m.id)
  await deleteMachineSecrets(m, secretsDir, deleteSecret)
  return { found: true, wasCurrent, currentId: getCurrentId() }
}

/** Add or update a standby machine entry under serialized registry access. */
export async function saveMachineEntry({
  machines, body, secretsDir, platformBackend, persistPassword, deleteSecret, retireSecrets, getCurrentId, saveMachines,
}) {
  const host = String(body.host || '').trim()
  if (!host) return { status: 400, error: 'host required' }
  const id = body.id || machineId()
  const prevIdx = machines.findIndex((m) => m.id === id)
  const prev = prevIdx >= 0 ? machines[prevIdx] : null
  const requestedBackend = body.credentialBackend === 'plain' ? 'plain'
    : (body.encryptPassword ? platformBackend() : (prev && prev.credentialBackend ? prev.credentialBackend : 'plain'))
  const { rec, warning, warningDetail, stagedKeys, retiredKeys } = await buildAndPersistMachine({
    id, body, prev, requestedBackend, secretsDir, persistPassword, deleteSecret, stageSecrets: true,
  })
  const nextList = replaceMachineInCopy(machines, id, rec)
  try {
    saveMachines(nextList, getCurrentId(), false)
  } catch (err) {
    await deleteKeysQuietly(stagedKeys, secretsDir, deleteSecret)
    throw err
  }
  commitMachinesList(machines, id, rec)
  if (typeof retireSecrets === 'function') await retireSecrets(retiredKeys)
  else await deleteKeysQuietly(retiredKeys, secretsDir, deleteSecret)
  return { status: 200, rec, warning, warningDetail }
}

/** Update workspace fields strictly on the machine bound in `committedOwner` using disk-before-memory. */
export function updateMachineWorkspace({
  machines, committedOwner, workspacePath, getCurrentId, saveMachines, ephemeral,
}) {
  if (committedOwner?.kind === 'ephemeral' && ephemeral && (!committedOwner.machineId || ephemeral.id === committedOwner.machineId)) {
    ephemeral.workspace = workspacePath
    return true
  }
  const targetId = committedOwner?.kind === 'machine' ? committedOwner.machineId : ''
  if (!targetId) return true
  const cur = machines.find((m) => m.id === targetId)
  if (!cur) return false
  const updated = {
    ...cur,
    workspace: workspacePath,
    recentWorkspaces: [workspacePath, ...(cur.recentWorkspaces || []).filter((x) => x !== workspacePath)].slice(0, 8),
  }
  const nextList = replaceMachineInCopy(machines, targetId, updated)
  saveMachines(nextList, getCurrentId(), false)
  commitMachinesList(machines, targetId, updated)
  return true
}

/** Update last-connected probe timestamp/latency using disk-before-memory persistence. */
export function updateProbeMetadata({
  machines, host, username, port, latencyMs, getCurrentId, saveMachines,
}) {
  const cur = machines.find((m) => m.host === host && m.username === username && Number(m.port) === port)
  if (!cur) return false
  const updated = { ...cur, lastConnectedAt: new Date().toISOString(), latencyMs }
  const nextList = replaceMachineInCopy(machines, cur.id, updated)
  saveMachines(nextList, getCurrentId(), false)
  commitMachinesList(machines, cur.id, updated)
  return true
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

/** Resolve the machine record currently committed to the active pool owner. */
export function resolveCommittedMachine({ committedOwner, committedMachine, machines, committedEphemeral, config }) {
  if (!committedOwner || committedOwner.kind === 'none') return null
  if (committedMachine !== undefined) return committedMachine || null
  if (committedOwner.kind === 'machine') {
    return machines.find((m) => m.id === committedOwner.machineId) || null
  }
  if (committedOwner.kind === 'ephemeral') {
    if (!committedEphemeral) return null
    if (committedOwner.machineId && committedEphemeral.id !== committedOwner.machineId) return null
    return committedEphemeral
  }
  if (committedOwner.kind === 'direct' && config?.host) {
    return snapshotDirectTarget(config)
  }
  return null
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
  onReleaseSnapshot,
}) {
  let epoch = 0
  let intentOwner = { kind: 'none', machineId: null }
  let committedOwner = { kind: 'none', machineId: null }
  let committedMachineSnapshot = null
  const replaceSnapshot = (nextSnap) => {
    const prev = committedMachineSnapshot
    committedMachineSnapshot = cloneMachineSnapshot(nextSnap)
    if (prev && typeof onReleaseSnapshot === 'function') {
      return Promise.resolve(onReleaseSnapshot(prev, committedMachineSnapshot)).catch((error) => {
        console.warn('[dsh-remote/registry] deferred secret cleanup failed', error)
      })
    }
    return Promise.resolve()
  }
  return {
    claimEpoch(nextOwner, options = {}) {
      epoch += 1
      const normalized = normalizeOwner(nextOwner)
      intentOwner = normalized
      if (options && options.committed) {
        committedOwner = { ...normalized }
        void replaceSnapshot(options.machine || null)
      }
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
    getCommittedOwner() {
      return { ...committedOwner }
    },
    getCommittedMachine() {
      return cloneMachineSnapshot(committedMachineSnapshot)
    },
    invalidate() {
      epoch += 1
      intentOwner = { kind: 'none', machineId: null }
    },
    async applyActive(expectedEpoch) {
      const myEpoch = expectedEpoch ?? ++epoch
      if (myEpoch !== epoch) return false
      const m = resolveMachine(intentOwner)
      if (!m || !m.host) return false
      if (intentOwner.kind === 'none' || intentOwner.kind === 'pending') {
        intentOwner = { kind: 'machine', machineId: m.id || null }
      }
      const snap = cloneMachineSnapshot(m)
      const secrets = await resolveSecrets(snap)
      if (myEpoch !== epoch) return false
      commitActive(snap, secrets)
      committedOwner = snap.id
        ? { kind: intentOwner.kind === 'ephemeral' ? 'ephemeral' : 'machine', machineId: snap.id }
        : { kind: 'direct', machineId: null }
      await replaceSnapshot(snap)
      return myEpoch === epoch
    },
    async clearActive(expectedEpoch) {
      const myEpoch = expectedEpoch ?? ++epoch
      if (myEpoch !== epoch) return false
      intentOwner = { kind: 'none', machineId: null }
      committedOwner = { kind: 'none', machineId: null }
      await clearActive()
      await replaceSnapshot(null)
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
        await replaceSnapshot(null)
      }
      return true
    },
  }
}
