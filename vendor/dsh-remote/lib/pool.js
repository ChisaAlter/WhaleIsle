// Persistent SSH/SFTP connection pool (one identity → one live client).
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { toSftpPath, truncate } from './paths.js'
import { createHostKeyGuard } from './hostkey.js'

let sshClientCtor = null
async function loadSshClient() {
  if (!sshClientCtor) {
    const mod = await import('ssh2')
    sshClientCtor = (mod.default || mod).Client
  }
  return sshClientCtor
}

export function resolveAgentSocket(env = process.env, platform = process.platform) {
  return env.SSH_AUTH_SOCK || (platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : '')
}

export class SshPool {
  constructor(config, opts = {}) {
    this.config = config
    this._knownHostsFile = opts.knownHostsFile
    this._Client = opts.Client || null
    this._platform = opts.platform || process.platform
    this._env = opts.env || process.env
    this.client = null
    this.connecting = null
    this.proxyPool = null
    // Generational token: bumped on every target change / close so a stale
    // in-flight connect can never hand this pool a connection to an old host.
    this.epoch = 0
    // Bumped only on explicit target change / close() (not transient invalidate())
    // so an in-flight exec can retry a dropped socket on the same target while
    // aborting immediately when switched to another host.
    this.targetEpoch = 0
    /** Auto-detected remote platform: unknown | windows | posix (per target). */
    this.platform = 'unknown'
    /** Resolved Git Bash bash.exe path on Windows remotes ('' when none). */
    this.gitBashPath = ''
    /** Resolved terminal strategy: native | git-bash. */
    this.shellMode = 'native'
    /** In-flight platform detection promise (cached). */
    this._detecting = null
    /** Optional async resolver for a machine-stored (keychain) password. */
    this.passwordResolver = null
    /** Optional async resolver for a machine-stored (keychain) key passphrase. */
    this.passphraseResolver = null
    /** Optional async resolver for a machine-stored (keychain) proxy password. */
    this.proxyPasswordResolver = null
    /** Cached healthy SFTP subsystem per live SSH client (avoids MaxSessions exhaustion). */
    this._sftpClient = null
    this._sftpPromise = null
    this._sftpRaw = null
    this._sftpEpoch = 0
    this._sftpTargetEpoch = 0
    /** Optional hook called with the live client after a successful connect. */
    this.onReady = null
    /** Optional hook called when the pool closes. */
    this.onCloseHook = null
  }

  async _resolvePassphrase() {
    let passphrase = this.config.passphrase || ''
    if (!passphrase && this.passphraseResolver) {
      try {
        passphrase = (await this.passphraseResolver()) || ''
      } catch (error) {
        throw new Error('无法读取 SSH 凭据；请解锁系统密钥库或重新保存凭据后重试。', { cause: error })
      }
    }
    return passphrase || undefined
  }

  resolveKeyPath() {
    const p = this.config.privateKeyPath
    if (!p) return ''
    if (p.startsWith('~/') || p === '~') return path.join(homedir(), p.slice(1))
    return p
  }

  setTarget({ host, port, username, password, privateKeyPath, passphrase, workspace, useAgent, keyboardInteractive, proxy, hostKeyMode }) {
    if (host !== undefined) this.config.host = String(host)
    if (port !== undefined && Number(port)) this.config.port = Number(port)
    if (username !== undefined) this.config.username = String(username)
    if (password !== undefined && password !== null) this.config.password = String(password)
    if (privateKeyPath !== undefined) this.config.privateKeyPath = String(privateKeyPath)
    if (passphrase !== undefined) this.config.passphrase = String(passphrase)
    if (workspace !== undefined) this.config.workspace = String(workspace)
    if (useAgent !== undefined) this.config.useAgent = !!useAgent
    if (keyboardInteractive !== undefined) this.config.keyboardInteractive = !!keyboardInteractive
    if (proxy !== undefined) this.config.proxy = proxy
    if (hostKeyMode !== undefined) this.config.hostKeyMode = String(hostKeyMode)
    // the new target may be a different OS — re-detect on the next command
    this.platform = 'unknown'
    this.gitBashPath = ''
    this.shellMode = 'native'
    this._detecting = null
    this.close()
    return this
  }

  connect() {
    if (this.client) return Promise.resolve(this.client)
    if (this.connecting) return this.connecting
    const epoch = this.epoch
    const pending = this._doConnect(epoch)
    this.connecting = pending
    const clear = () => {
      if (this.epoch === epoch && this.connecting === pending) this.connecting = null
    }
    pending.then(clear, clear)
    return pending
  }

  async _connectProxyTunnel(proxyCfg, isCurrent) {
    const localProxyPool = new SshPool({
      ...this.config,
      host: proxyCfg.host,
      port: Number(proxyCfg.port) || 22,
      username: proxyCfg.username || this.config.username || 'root',
      password: proxyCfg.password || '',
      privateKeyPath: proxyCfg.privateKeyPath || '',
      passphrase: proxyCfg.passphrase || '',
      hostKeyMode: proxyCfg.hostKeyMode || (this.config.hostKeyMode === 'off' ? 'accept-new' : this.config.hostKeyMode),
      proxy: undefined,
    }, { knownHostsFile: this._knownHostsFile })
    this.proxyPool = localProxyPool
    try {
      if (!proxyCfg.password && this.proxyPasswordResolver) {
        localProxyPool.passwordResolver = this.proxyPasswordResolver
      }
      const pclient = await localProxyPool.connect()
      if (!isCurrent()) throw new Error('ssh target changed during proxy connect')
      return await new Promise((res, rej) => {
        pclient.forwardOut('127.0.0.1', 0, this.config.host, this.config.port, (e, ch) => (e ? rej(new Error('proxy forward to target failed: ' + ((e && e.message) || e))) : res(ch)))
      })
    } catch (err) {
      try { localProxyPool.close() } catch { /* ignore */ }
      if (this.proxyPool === localProxyPool) this.proxyPool = null
      throw err
    }
  }

  async _doConnect(epoch) {
    const isCurrent = () => this.epoch === epoch
    const knownHostsFile = typeof this._knownHostsFile === 'function' ? this._knownHostsFile() : this._knownHostsFile
    const guard = createHostKeyGuard(this.config, knownHostsFile)
    const Client = this._Client || await loadSshClient()
    if (!isCurrent()) throw new Error('ssh target changed during connect')
    const client = new Client()
    let settled = false
    const fail = (err) => {
      if (settled) return
      settled = true
      if (isCurrent() && this.client === client) this.client = null
      throw guard.lastError ? new Error(guard.lastError) : err
    }

    // Proxy jump: SSH to the bastion first, then tunnel to the target through it.
    let sock = null
    const proxyCfg = this.config.proxy
    if (proxyCfg && proxyCfg.host) {
      try {
        sock = await this._connectProxyTunnel(proxyCfg, isCurrent)
      } catch (err) {
        return fail(err)
      }
    }

    return new Promise((resolve, reject) => {
      const rejectOnce = (err) => {
        if (settled) return
        settled = true
        if (isCurrent() && this.client === client) this.client = null
        reject(guard.lastError ? new Error(guard.lastError) : err)
      }
      client.on('ready', () => {
        if (settled) return
        settled = true
        if (!isCurrent()) {
          try { client.end() } catch { /* The stale connection is rejected below even if it has already closed. */ }
          reject(new Error('ssh target changed during connect'))
          return
        }
        this.client = client
        resolve(client)
        if (this.onReady) { try { this.onReady(client) } catch (error) { console.warn('[dsh-remote/pool] notify connection ready failed', error); } }
      })
      client.on('error', (e) => rejectOnce(e))
      client.on('close', () => {
        if (isCurrent() && this.client === client) {
          this.client = null
          this._clearSftp(null, client)
        }
        rejectOnce(new Error('ssh connection closed'))
      })

      const buildOpts = async () => {
        const opts = {
          host: this.config.host,
          port: this.config.port,
          username: this.config.username,
          readyTimeout: this.config.connectTimeoutMs,
          keepaliveInterval: 15000,
          keepaliveCountMax: 3,
          hostVerifier: (key) => guard.verifier(key),
        }
        if (sock) opts.sock = sock
        if (this.config.useAgent) {
          const sockPath = resolveAgentSocket(this._env, this._platform)
          if (sockPath) opts.agent = sockPath
        }
        let password = this.config.password || ''
        if (!password && this.passwordResolver) {
          try { password = (await this.passwordResolver()) || '' } catch (error) { throw new Error('无法读取 SSH 凭据；请解锁系统密钥库或重新保存凭据后重试。', { cause: error }) }
        }
        if (password) {
          opts.password = password
          opts.tryKeyboard = true
        } else if (this.config.keyboardInteractive && !this.config.privateKeyPath) {
          opts.tryKeyboard = true
        }
        if (this.config.privateKeyPath) {
          const keyPath = this.resolveKeyPath()
          if (!keyPath) {
            throw new Error('no credentials: set a password or a privateKeyPath to connect')
          }
          let key
          try {
            key = readFileSync(keyPath)
          } catch (err) {
            throw new Error(`cannot read private key "${keyPath}": ${err && err.message}`)
          }
          opts.privateKey = key
          opts.passphrase = await this._resolvePassphrase()
        } else if (!password && !opts.agent) {
          throw new Error('no credentials: set a password, a privateKeyPath, or enable useAgent to connect')
        }
        return opts
      }

      buildOpts().then(
        (opts) => {
          if (!isCurrent()) {
            rejectOnce(new Error('ssh target changed during connect'))
            return
          }
          if (opts.tryKeyboard) {
            const kbdPassword = opts.password || ''
            client.on('keyboard-interactive', (name, instructions, lang, prompts, finish) => {
              finish(prompts.map(() => kbdPassword))
            })
          }
          client.connect(opts)
        },
        (err) => rejectOnce(err),
      )
    })
  }

  /** Detect the remote platform + locate Git Bash once; cached per target. */
  detect() {
    if (this.platform !== 'unknown') return Promise.resolve()
    if (this._detecting) return this._detecting
    const targetEpoch = this.targetEpoch
    const pending = this._detect(targetEpoch).finally(() => {
      if (this._detecting === pending) this._detecting = null
    })
    this._detecting = pending
    return pending
  }

  async _detect(targetEpoch = this.targetEpoch) {
    let res
    try {
      // `cmd /c ver` works under cmd.exe, PowerShell AND Git Bash (all print
      // "Microsoft Windows …"); on POSIX hosts `cmd` simply doesn't exist.
      res = await this._execRaw('cmd /c ver', { timeoutMs: Math.min(this.config.commandTimeoutMs, 8000), expectedTargetEpoch: targetEpoch })
    } catch {
      if (this.targetEpoch !== targetEpoch) return
      this.platform = 'unknown'
      this.shellMode = 'native'
      return
    }
    if (this.targetEpoch !== targetEpoch) return
    const out = String(res.stdout || '') + '\n' + String(res.stderr || '')
    if (res.code === 0 && /microsoft windows/i.test(out)) {
      const resolved = await this._resolveGitBash(targetEpoch)
      if (this.targetEpoch !== targetEpoch || !resolved) return
      this.gitBashPath = resolved.gitBashPath
      this.shellMode = resolved.shellMode
      this.platform = 'windows'
      return
    }
    // inconclusive — probe for a Git-Bash/MSYS remote (uname prints MINGW64_NT…)
    try {
      const u = await this._execRaw('uname -s', { timeoutMs: Math.min(this.config.commandTimeoutMs, 8000), expectedTargetEpoch: targetEpoch })
      if (this.targetEpoch !== targetEpoch) return
      if (/mingw|msys|cygwin/i.test(String(u.stdout || ''))) {
        const resolved = await this._resolveGitBash(targetEpoch)
        if (this.targetEpoch !== targetEpoch || !resolved) return
        this.gitBashPath = resolved.gitBashPath
        this.shellMode = resolved.shellMode
        this.platform = 'windows'
        return
      }
    } catch { /* The existing platform probe falls through to POSIX when cmd is unavailable. */ }
    if (this.targetEpoch !== targetEpoch) return
    this.platform = 'posix'
    this.shellMode = 'native'
    this.gitBashPath = ''
  }

  /** Reject Windows cmd.exe metacharacters in remote executable paths. */
  _isSafeWindowsShellPath(p, { allowLocalAppData = false } = {}) {
    if (typeof p !== 'string' || !p.trim()) return false
    const check = allowLocalAppData ? p.replace(/^%LOCALAPPDATA%/i, '') : p
    return !/["&|<>^%\r\n\0]/.test(check)
  }

  /** On a Windows remote, locate Git Bash (config path → PATH → common installs) without publishing partial state. */
  async _resolveGitBash(targetEpoch = this.targetEpoch) {
    const cfg = String(this.config.shell || '').trim()
    if (cfg && cfg !== 'git-bash' && cfg !== 'native') {
      if (this._isSafeWindowsShellPath(cfg) && await this._cmdExists(cfg, { expectedTargetEpoch: targetEpoch })) {
        return this.targetEpoch === targetEpoch ? { gitBashPath: cfg, shellMode: 'git-bash' } : null
      }
    }
    if (cfg === 'native') {
      return this.targetEpoch === targetEpoch ? { gitBashPath: '', shellMode: 'native' } : null
    }
    try {
      const r = await this._execRaw('cmd /c where bash', { timeoutMs: 8000, expectedTargetEpoch: targetEpoch })
      if (this.targetEpoch !== targetEpoch) return null
      const first = String(r.stdout || '').trim().split(/\r?\n/)[0].trim()
      if (first && this._isSafeWindowsShellPath(first)) {
        return { gitBashPath: first, shellMode: 'git-bash' }
      }
    } catch { /* The explicit path probe falls through to the existing Git Bash candidates. */ }
    const candidates = [
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
      '%LOCALAPPDATA%\\Programs\\Git\\bin\\bash.exe',
    ]
    for (const c of candidates) {
      if (await this._cmdExists(c, { allowLocalAppData: true, expectedTargetEpoch: targetEpoch })) {
        return this.targetEpoch === targetEpoch ? { gitBashPath: c, shellMode: 'git-bash' } : null
      }
    }
    return this.targetEpoch === targetEpoch ? { gitBashPath: '', shellMode: 'git-bash' } : null
  }

  async _cmdExists(p, opts = {}) {
    if (!this._isSafeWindowsShellPath(p, opts)) return false
    try {
      const r = await this._execRaw(`cmd /c if exist "${p}" (echo Y) else (echo N)`, { timeoutMs: 8000, expectedTargetEpoch: opts.expectedTargetEpoch })
      return /Y/.test(String(r.stdout || ''))
    } catch {
      return false
    }
  }

  /** Run one remote command; resolves { code, signal, stdout, stderr }.
   * On Windows remotes with Git Bash the script is piped to `bash -s` over the
   * exec-channel stdin — no shell quoting round-trip, so any content (quotes,
   * backslashes, newlines) survives verbatim. */
  exec(command, timeoutMsOrOpts) {
    const opts = timeoutMsOrOpts && typeof timeoutMsOrOpts === 'object' ? timeoutMsOrOpts : { timeoutMs: timeoutMsOrOpts }
    const expectedTargetEpoch = opts.expectedTargetEpoch !== undefined ? opts.expectedTargetEpoch : this.targetEpoch
    if (this.targetEpoch !== expectedTargetEpoch) {
      return Promise.reject(new Error('ssh target changed during exec'))
    }
    return this.detect().then(() => {
      if (this.targetEpoch !== expectedTargetEpoch) {
        throw new Error('ssh target changed during exec')
      }
      if (this.platform === 'windows' && this.gitBashPath) {
        const script = String(command)
        return this._execRaw(`"${this.gitBashPath}" -s`, { ...opts, expectedTargetEpoch, timeoutMs: opts.timeoutMs || this.config.commandTimeoutMs }, (stream) => {
          try { stream.end(script) } catch (error) { stream.destroy(error) }
        })
      }
      return this._execRaw(command, { ...opts, expectedTargetEpoch })
    })
  }

  /** Raw exec (no detection / no wrapper). Optional stdinWriter(stream) feeds
   * the remote process stdin (used by the Git Bash `-s` mode). */
  _execRaw(command, opts, stdinWriter) {
    const timeoutMs = (opts && opts.timeoutMs) || this.config.commandTimeoutMs
    const expectedTargetEpoch = opts && opts.expectedTargetEpoch !== undefined ? opts.expectedTargetEpoch : this.targetEpoch
    if (this.targetEpoch !== expectedTargetEpoch) {
      return Promise.reject(new Error('ssh target changed during exec'))
    }
    return this.connect().then(
      (client) => {
        if (this.targetEpoch !== expectedTargetEpoch) {
          throw new Error('ssh target changed during exec')
        }
        return new Promise((resolve, reject) => {
          let retried = false
          const runOn = (c) => {
            if (this.targetEpoch !== expectedTargetEpoch) {
              return reject(new Error('ssh target changed during exec'))
            }
            const execOpts = {}
            if (opts && opts.pty) execOpts.pty = true
            if (opts && opts.env && typeof opts.env === 'object') execOpts.env = opts.env
            c.exec(command, execOpts, (err, stream) => {
              if (err) {
                // Channel-open failure — or a session termination — usually
                // means the pooled connection died server-side (idle timeout /
                // network reset) while keepalive hadn't noticed. Drop it and
                // retry ONCE on a fresh connection.
                if (!retried && /channel open failure|open failed|unexpected .* session termination|session termination|disconnect/i.test(String((err && err.message) || err))) {
                  if (this.targetEpoch !== expectedTargetEpoch) {
                    return reject(new Error('ssh target changed during exec'))
                  }
                  retried = true
                  if (this.client === c) this.invalidate()
                  return this.connect().then(
                    (fresh) => {
                      if (this.targetEpoch !== expectedTargetEpoch) {
                        return reject(new Error('ssh target changed during exec'))
                      }
                      return runOn(fresh)
                    },
                    (e2) => reject(new Error('ssh exec failed (reconnect): ' + ((e2 && e2.message) || e2))),
                  )
                }
                return reject(new Error('ssh exec failed: ' + ((err && err.message) || err)))
              }
              let stdout = ''
              let stderr = ''
              let settled = false
              let exitCode = null
              let exitSignal = null
              const hardCap = Math.max(this.config.maxOutputChars * 4, 1024 * 1024)
              const settle = () => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                resolve({
                  code: exitCode,
                  signal: exitSignal,
                  stdout: truncate(stdout, this.config.maxOutputChars),
                  stderr: truncate(stderr, this.config.maxOutputChars),
                })
              }
              const timer = setTimeout(() => {
                if (settled) return
                exitCode = -1
                exitSignal = 'TIMEOUT'
                // Kill the remote command (SIGTERM) rather than just dropping the
                // channel, so a runaway process cannot keep running and holding
                // the SSH connection after we've given up on its output.
                try {
                  if (typeof stream.signal === 'function') stream.signal('SIGTERM')
                } catch { /* The hard channel close below still runs when the server does not support signals. */ }
                const hardClose = setTimeout(() => {
                  try { stream.close() } catch { /* The command has already settled as timed out; the channel may already be closed. */ }
                }, 800)
                if (typeof hardClose.unref === 'function') hardClose.unref()
                settle()
              }, timeoutMs)
              stream.on('close', (code, signal) => {
                if (settled) return
                exitCode = code
                exitSignal = signal
                settle()
              })
              stream.on('data', (d) => {
                if (stdout.length < hardCap) stdout += d
              })
              stream.stderr.on('data', (d) => {
                if (stderr.length < hardCap) stderr += d
              })
              stream.on('error', (e) => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                reject(new Error('ssh stream error: ' + ((e && e.message) || e)))
              })
              if (stdinWriter) {
                try { stdinWriter(stream) } catch (error) { stream.destroy(error) }
              }
            })
          }
          runOn(client)
        })
      },
    )
  }

  _clearSftp(expectedRaw = null, expectedClient = null) {
    if (expectedRaw && this._sftpRaw !== expectedRaw) return
    if (expectedClient && this._sftpClient !== expectedClient) return
    this._sftpClient = null
    this._sftpPromise = null
    this._sftpRaw = null
  }

  _closeSftp() {
    const raw = this._sftpRaw
    this._clearSftp()
    if (raw && typeof raw.end === 'function') {
      try { raw.end() } catch { /* An already ended SFTP subsystem has no further teardown. */ }
    }
  }

  /** Resolve a promisified SFTP client. Reuses a single healthy SFTP subsystem
   *  per live SSH connection so repeated calls do not exhaust sshd MaxSessions.
   *  All paths normalized via toSftpPath(). */
  sftp() {
    if (
      this._sftpPromise &&
      this._sftpTargetEpoch === this.targetEpoch &&
      this._sftpEpoch === this.epoch &&
      (!this.client || this._sftpClient === null || this._sftpClient === this.client)
    ) {
      return this._sftpPromise
    }
    const expectedTargetEpoch = this.targetEpoch
    const pending = this.connect().then((client) => {
      if (this.targetEpoch !== expectedTargetEpoch) {
        throw new Error('ssh target changed during sftp open')
      }
      if (this._sftpPromise && this._sftpPromise !== pending && this._sftpClient === client) {
        return this._sftpPromise
      }
      this._sftpClient = client
      return new Promise((resolve, reject) => {
        let retried = false
        const retryOnFresh = () => this.connect().then(
          (fresh) => {
            if (this.targetEpoch !== expectedTargetEpoch) {
              return reject(new Error('ssh target changed during sftp open'))
            }
            this._sftpEpoch = this.epoch
            this._sftpTargetEpoch = expectedTargetEpoch
            this._sftpClient = fresh
            this._sftpPromise = pending
            runOn(fresh)
          },
          (e2) => reject(new Error('ssh sftp failed (reconnect): ' + ((e2 && e2.message) || e2))),
        )
        const runOn = (c) => {
          if (this.targetEpoch !== expectedTargetEpoch) {
            return reject(new Error('ssh target changed during sftp open'))
          }
          c.sftp((err, sftp) => {
            if (err) {
              // Same dead-connection recovery as exec(): a channel open
              // failure — or a session termination (remote closed the
              // SFTP subchannel, e.g. transient network blip / sshd idle
              // drop) — means the pooled connection is stale: drop it and
              // retry ONCE on a fresh connection (or reuse one already replaced).
              if (!retried && /channel open failure|open failed|unexpected sftp session termination|session termination|disconnect/i.test(String((err && err.message) || err))) {
                if (this.targetEpoch !== expectedTargetEpoch) {
                  return reject(new Error('ssh target changed during sftp open'))
                }
                retried = true
                if (this.client === c) this.invalidate()
                this._sftpEpoch = this.epoch
                this._sftpTargetEpoch = expectedTargetEpoch
                this._sftpPromise = pending
                return retryOnFresh()
              }
              return reject(new Error('ssh sftp failed: ' + ((err && err.message) || err)))
            }
            if (this.targetEpoch !== expectedTargetEpoch) {
              if (sftp && typeof sftp.end === 'function') {
                try { sftp.end() } catch { /* Discard SFTP opened after a target change. */ }
              }
              return reject(new Error('ssh target changed during sftp open'))
            }
            if (this.client !== c) {
              if (sftp && typeof sftp.end === 'function') {
                try { sftp.end() } catch { /* Discard SFTP opened on a superseded connection for the same target. */ }
              }
              if (!retried) {
                retried = true
                return retryOnFresh()
              }
              return reject(new Error('ssh sftp failed: connection replaced during sftp open'))
            }
            this._sftpEpoch = this.epoch
            this._sftpTargetEpoch = expectedTargetEpoch
            this._sftpClient = c
            this._sftpRaw = sftp
            const clearThis = () => this._clearSftp(sftp)
            if (typeof sftp.on === 'function') {
              sftp.on('end', clearThis)
              sftp.on('close', clearThis)
              sftp.on('error', clearThis)
            }
            const withTimeout = (fn) => (...args) =>
              new Promise((r2, j2) => {
                const timer = setTimeout(() => j2(new Error('sftp operation timed out')), this.config.commandTimeoutMs)
                const done = (e, v) => {
                  clearTimeout(timer)
                  if (e) {
                    if (/channel open failure|open failed|unexpected sftp session termination|session termination|no response from server|not connected|stream closed|disconnect/i.test(String((e && e.message) || e))) {
                      clearThis()
                    }
                    j2(e)
                  } else {
                    r2(v)
                  }
                }
                try { fn(...args, done) } catch (e) { clearTimeout(timer); j2(e) }
              })
            const P = (p) => toSftpPath(p)
            resolve({
              readdir: (dir) => withTimeout((d, cb) => sftp.readdir(d, cb))(P(dir)),
              stat: (p) => withTimeout((d, cb) => sftp.stat(d, cb))(P(p)),
              lstat: (p) => withTimeout((d, cb) => sftp.lstat(d, cb))(P(p)),
              mkdir: (dir) => withTimeout((d, cb) => sftp.mkdir(d, cb))(P(dir)),
              rmdir: (dir) => withTimeout((d, cb) => sftp.rmdir(d, cb))(P(dir)),
              unlink: (p) => withTimeout((d, cb) => sftp.unlink(d, cb))(P(p)),
              rename: (p, d) => withTimeout((a, b, cb) => sftp.rename(a, b, cb))(P(p), P(d)),
              realpath: (p) => withTimeout((d, cb) => sftp.realpath(d, cb))(P(p)),
              readFile: (p) => withTimeout((d, cb) => sftp.readFile(d, cb))(P(p)),
              writeFile: (p, data) => withTimeout((d, data2, cb) => sftp.writeFile(d, data2, cb))(P(p), data),
              fastGet: (p, lp) => withTimeout((d, l, cb) => sftp.fastGet(d, l, cb))(P(p), lp),
              fastPut: (lp, p) => withTimeout((l, d, cb) => sftp.fastPut(l, d, cb))(lp, P(p)),
              // Range read for oversized previews: never downloads the whole file.
              // Loops on SFTP short reads and closes the remote handle on timeout too.
              readPartial: (p, offset, length) => new Promise((r2, j2) => {
                const target = P(p)
                const want = Math.max(0, Number(length) || 0)
                let settled = false
                let openHandle = null
                const closeHandle = () => {
                  const h = openHandle
                  openHandle = null
                  if (h) {
                    try { sftp.close(h, () => {}) } catch { /* ignore */ }
                  }
                }
                const finish = (e, v) => {
                  if (settled) return
                  settled = true
                  clearTimeout(timer)
                  closeHandle()
                  if (e) {
                    if (/channel open failure|open failed|unexpected sftp session termination|session termination|no response from server|not connected|stream closed|disconnect/i.test(String((e && e.message) || e))) {
                      clearThis()
                    }
                    j2(e)
                  } else {
                    r2(v)
                  }
                }
                const timer = setTimeout(() => finish(new Error('sftp operation timed out')), this.config.commandTimeoutMs)
                if (want === 0) { finish(null, Buffer.alloc(0)); return }
                try {
                  sftp.open(target, 'r', (e, handle) => {
                    if (e) return finish(e)
                    if (settled) { try { sftp.close(handle, () => {}) } catch { /* ignore */ } return }
                    openHandle = handle
                    const buf = Buffer.alloc(want)
                    let totalRead = 0
                    const readNext = () => {
                      if (settled) return
                      const remaining = want - totalRead
                      if (remaining <= 0) return finish(null, buf.subarray(0, totalRead))
                      sftp.read(handle, buf, totalRead, remaining, offset + totalRead, (e2, bytesRead, data) => {
                        if (settled) return
                        if (e2) return finish(e2)
                        if (!bytesRead || bytesRead <= 0) return finish(null, buf.subarray(0, totalRead))
                        if (Buffer.isBuffer(data) && data !== buf) {
                          data.copy(buf, totalRead, 0, Math.min(bytesRead, remaining))
                        }
                        totalRead += Math.min(bytesRead, remaining)
                        if (totalRead >= want) return finish(null, buf.subarray(0, totalRead))
                        readNext()
                      })
                    }
                    readNext()
                  })
                } catch (e) {
                  finish(e)
                }
              }),
            })
          })
        }
        runOn(client)
      })
    })
    this._sftpEpoch = expectedTargetEpoch
    this._sftpTargetEpoch = expectedTargetEpoch
    this._sftpClient = this.client || null
    this._sftpPromise = pending
    pending.catch(() => {
      if (this._sftpPromise === pending) {
        this._clearSftp()
      }
    })
    return pending
  }

  /**
   * Drop the cached client and force a fresh connection on the next call.
   * Called when a channel open fails (e.g. "Channel open failure: open
   * failed") — the pooled SSH connection is usually dead server-side while
   * keepalive has not yet noticed, and reusing it keeps failing. The epoch
   * bump orphans any in-flight connect; the client is ended so ssh2 frees
   * its sockets.
   */
  invalidate() {
    this.epoch++
    this._closeSftp()
    const client = this.client
    this.client = null
    const pending = this.connecting
    this.connecting = null
    if (pending && typeof pending.catch === 'function') {
      try { pending.catch(() => { /* Observe abandoned connection failure during teardown; its original waiter owns the error. */ }) } catch { /* Observe an abandoned connection attempt during teardown; the original waiter owns its error. */ }
    }
    if (this.proxyPool) {
      try { this.proxyPool.close() } catch { /* Continue closing the SSH client even if its proxy is already closed. */ }
      this.proxyPool = null
    }
    if (client) {
      try { client.end() } catch { /* An already ended client has no further teardown. */ }
    }
  }

  close() {
    this.epoch++
    this.targetEpoch++
    this._closeSftp()
    const client = this.client
    this.client = null
    const pending = this.connecting
    this.connecting = null
    if (pending && typeof pending.catch === 'function') {
      try { pending.catch(() => { /* Observe abandoned connection failure during teardown; its original waiter owns the error. */ }) } catch { /* Observe an abandoned connection attempt during teardown; the original waiter owns its error. */ }
    }
    if (this.proxyPool) {
      try { this.proxyPool.close() } catch { /* Continue closing the SSH client even if its proxy is already closed. */ }
      this.proxyPool = null
    }
    if (client) {
      try {
        client.end()
      } catch { /* An already ended client has no further teardown. */ }
    }
    if (this.onCloseHook) {
      try { this.onCloseHook() } catch { /* The client is already closed; a consumer notification must not interrupt disposal. */ }
    }
  }
}
