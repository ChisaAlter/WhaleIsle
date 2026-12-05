import * as React from 'react'
import {
  Button,
  Checkbox,
  IconCheckOutline14,
  IconCopyOutline16,
  IconPlusOutline16,
  Input,
  Modal,
  SettingsGroup,
  SettingsPage,
  SettingsPageHeader,
  SettingsRow,
  SettingsSelect,
  StateDot,
  Tag,
  Tooltip,
  writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { remoteApi } from './api.js'
import { MachineForm } from './MachineForm.jsx'
import { RemoteFeedback } from './Feedback.jsx'

const EMPTY_FORWARD = { direction: 'local', listenPort: '', targetHost: '127.0.0.1', targetPort: '', autoStart: false }

/**
 * The「远程工作区」settings section: active connection summary, SSH machine
 * registry (Modal CRUD), SSH-config import, port forwards, and the audit tail.
 */
export function RemoteSettingsSection({ t }) {
  const [status, setStatus] = React.useState(null)
  const [machines, setMachines] = React.useState([])
  const [currentId, setCurrentId] = React.useState(null)
  const [err, setErr] = React.useState('')
  const [loadError, setLoadError] = React.useState('')
  const [loading, setLoading] = React.useState(true)
  const loadGeneration = React.useRef(0)
  const [msg, setMsg] = React.useState('')
  const [busyId, setBusyId] = React.useState('')
  const [formOpen, setFormOpen] = React.useState(false)
  const [editing, setEditing] = React.useState(null)
  const [sshEntries, setSshEntries] = React.useState(null)
  const [forwards, setForwards] = React.useState([])
  const [fwdForm, setFwdForm] = React.useState(EMPTY_FORWARD)
  const [audit, setAudit] = React.useState(null)
  const [confirmDel, setConfirmDel] = React.useState(null)
  const [copiedKey, setCopiedKey] = React.useState('')
  const copyTimer = React.useRef(null)

  const refresh = React.useCallback(() => {
    const generation = ++loadGeneration.current
    setLoading(true); setLoadError('')
    return Promise.all([remoteApi.machines(), remoteApi.status(), remoteApi.forwards()])
      .then(([r, s, f]) => {
        if (generation !== loadGeneration.current) return
        setMachines(r.machines || []); setCurrentId(r.currentId || null)
        setStatus(s); setForwards(f.forwards || [])
      })
      .catch((e) => { if (generation === loadGeneration.current) setLoadError(String((e && e.message) || e)) })
      .finally(() => { if (generation === loadGeneration.current) setLoading(false) })
  }, [])

  React.useEffect(() => {
    refresh()
    return () => {
      loadGeneration.current++
      if (copyTimer.current) clearTimeout(copyTimer.current)
    }
  }, [refresh])

  const run = async (fn, okMsg, operation = 'action') => {
    if (busyId) return false
    setBusyId(operation)
    setErr(''); setMsg('')
    try {
      await fn()
      if (okMsg) setMsg(okMsg)
      refresh()
      return true
    } catch (e) {
      setErr(String((e && e.message) || e))
      return false
    } finally { setBusyId('') }
  }

  const setCurrent = (id) => {
    void run(() => remoteApi.setCurrent(id), id ? '' : t('settings.cleared'), id || 'clear')
  }

  const testMachine = (m) => {
    if (busyId) return
    setBusyId('test:' + m.id); setErr(''); setMsg('')
    remoteApi.testConnect({
      machineId: m.id,
      host: m.host, port: m.port, username: m.username,
      privateKeyPath: m.privateKeyPath,
      hostKeyMode: m.hostKeyMode || undefined,
      useAgent: m.useAgent, keyboardInteractive: m.keyboardInteractive,
      proxy: m.proxy && m.proxy.host ? m.proxy : undefined,
    })
      .then((r) => {
        if (r && r.ok) setMsg(t('form.testOk', { ms: String(r.latencyMs ?? '?'), platform: r.platform || '?' }))
        else setErr(t('form.testFail', { error: (r && r.error) || '?' }))
        refresh()
      })
      .catch((e) => setErr(t('form.testFail', { error: String((e && e.message) || e) })))
      .finally(() => setBusyId(''))
  }

  const copyValue = async (key, value) => {
    if (!value) return
    const ok = await writeClipboard(value)
    if (!ok) {
      setErr(t('explorer.copyFail'))
      return
    }
    setCopiedKey(key)
    if (copyTimer.current) clearTimeout(copyTimer.current)
    copyTimer.current = setTimeout(() => setCopiedKey((cur) => (cur === key ? '' : cur)), 1500)
  }

  const importable = sshEntries || []
  React.useEffect(() => {
    remoteApi.sshConfig()
      .then((r) => setSshEntries((r && r.entries) || []))
      .catch((e) => { setSshEntries([]); setErr(String((e && e.message) || e)) })
  }, [])

  const addForward = () => {
    const listen = Number(fwdForm.listenPort) || 0
    const target = Number(fwdForm.targetPort) || listen
    if (!listen) return
    run(() => remoteApi.forwardAction({
      action: 'define', direction: fwdForm.direction,
      listenPort: listen, targetHost: fwdForm.targetHost || '127.0.0.1',
      targetPort: target, autoStart: fwdForm.autoStart,
    }), '', 'forward:add').then((saved) => { if (saved) setFwdForm(EMPTY_FORWARD) })
  }

  const current = machines.find((m) => m.id === currentId) || null
  const activeHost = (status && status.host) || (current && current.host) || ''
  const activeUser = (status && status.username) || (current && current.username) || ''
  const activePort = (status && status.port) || (current && current.port) || 22
  const activeHostSpec = activeHost ? `${activeUser ? activeUser + '@' : ''}${activeHost}:${activePort}` : ''
  const activeWorkspace = (status && status.workspace) || (current && current.workspace) || ''
  const activeMirror = (status && status.localMirror) || ''
  const hasActiveMachine = Boolean(currentId || (status && status.host))

  const kvEntries = [
    activeHostSpec ? { key: 'host', label: t('settings.host'), value: activeHostSpec } : null,
    activeWorkspace ? { key: 'workspace', label: t('settings.workspace'), value: activeWorkspace } : null,
    activeMirror ? { key: 'mirror', label: t('settings.mirror'), value: activeMirror } : null,
  ].filter(Boolean)

  return (
    <SettingsPage>
      <SettingsPageHeader
        title={t('settings.title')}
        description={t('settings.summary')}
        actions={(
          <Button
            variant="primary"
            size="sm"
            shape="pill"
            icon={<IconPlusOutline16 size={14} />}
            onClick={() => { setEditing(null); setFormOpen(true) }}
          >
            {t('machines.add')}
          </Button>
        )}
      />

      {loading && !status ? (
        <div role="status" className="dshr-statusRow">
          <StateDot state="ongoing" size={14} />
          <span>{t('settings.loading')}</span>
        </div>
      ) : null}

      {loadError ? (
        <div role="alert" className="dshr-errorCard">
          <span className="dshr-errorText">{t('settings.loadFailed', { error: loadError })}</span>
          <Button size="sm" variant="outline" onClick={refresh}>{t('settings.retry')}</Button>
        </div>
      ) : null}

      <RemoteFeedback error={err} message={msg} onClearMessage={() => setMsg('')} t={t} />

      <SettingsGroup title={t('settings.active')}>
        {!hasActiveMachine ? (
          <SettingsRow
            title={<span className="dshr-muted">{t('settings.none')}</span>}
            badge={<StateDot state="idle" />}
          />
        ) : (
          <React.Fragment>
            <div className="dshr-activeHead">
              <div className="dshr-activeIdentity">
                <StateDot state={status && status.connected ? 'done' : 'idle'} />
                <span className="dshr-activeName dshr-ellipsis">
                  {current ? (current.name || current.host) : (activeHost || currentId)}
                </span>
                {status ? (
                  <Tag tone={status.connected ? 'success' : 'neutral'}>
                    {status.connected ? t('settings.connected') : t('settings.disconnected')}
                  </Tag>
                ) : null}
                {status && status.host ? (
                  <Tag tone={status.hostKeyKnown ? 'success' : 'warning'}>
                    {status.hostKeyKnown ? t('settings.hostKeyKnown') : t('settings.hostKeyNew')}
                  </Tag>
                ) : null}
              </div>
              {currentId ? (
                <div className="dshr-rowActions">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCurrent('')}
                    disabled={!!busyId}
                    loading={busyId === 'clear'}
                  >
                    {t('settings.clearCurrent')}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => run(() => remoteApi.forgetKey(), '', 'forgetKey')}
                    disabled={!!busyId}
                    loading={busyId === 'forgetKey'}
                  >
                    {t('settings.forgetKey')}
                  </Button>
                </div>
              ) : null}
            </div>
            {kvEntries.length > 0 ? (
              <div className="dshr-kvGrid">
                {kvEntries.map((entry) => (
                  <React.Fragment key={entry.key}>
                    <span className="dshr-kvLabel">{entry.label}</span>
                    <div className="dshr-kvValueRow">
                      <Tooltip label={entry.value} onlyWhenClipped side="top">
                        <span className="dshr-kvValue dshr-mono dshr-ellipsis">{entry.value}</span>
                      </Tooltip>
                      <Tooltip label={copiedKey === entry.key ? t('settings.copied') : t('settings.copyPath')} side="top">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="dshr-copyBtn"
                          aria-label={t('settings.copyPath')}
                          onClick={() => { void copyValue(entry.key, entry.value) }}
                        >
                          {copiedKey === entry.key ? <IconCheckOutline14 size={14} /> : <IconCopyOutline16 size={14} />}
                        </Button>
                      </Tooltip>
                    </div>
                  </React.Fragment>
                ))}
              </div>
            ) : null}
          </React.Fragment>
        )}
      </SettingsGroup>

      <SettingsGroup title={t('machines.title')}>
        {!loading && !loadError && machines.length === 0 ? (
          <div className="dshr-emptyState">
            <span>{t('machines.empty')}</span>
            <span className="dshr-caption">{t('machines.emptyHint')}</span>
          </div>
        ) : null}
        {machines.map((m) => {
          const isCurrent = m.id === currentId
          const summaryParts = [
            `${m.username}@${m.host}:${m.port}`,
            m.workspace || '',
            m.lastConnectedAt ? t('settings.lastConnected', { time: String(m.lastConnectedAt).replace('T', ' ').slice(0, 16) }) : '',
          ].filter(Boolean).join(' · ')
          const badges = (
            <span className="dshr-badgeGroup">
              {isCurrent ? <Tag tone="solid">{t('machines.current')}</Tag> : null}
              {m.passwordSet ? <Tag tone="neutral">{t('machines.passwordSet')}</Tag> : null}
              {m.privateKeyPath ? <Tag tone="neutral">{t('machines.privateKey')}</Tag> : null}
              {m.latencyMs ? <Tag tone="outline">{t('settings.latency', { ms: String(m.latencyMs) })}</Tag> : null}
            </span>
          )
          return (
            <SettingsRow
              key={m.id}
              className={isCurrent ? 'dshr-machineRowCurrent' : undefined}
              title={<span className="dshr-ellipsis">{m.name || m.host}</span>}
              badge={badges}
              description={(
                <Tooltip label={summaryParts} onlyWhenClipped side="top">
                  <span className="dshr-machineSubLine dshr-mono dshr-ellipsis">{summaryParts}</span>
                </Tooltip>
              )}
              control={(
                <div className="dshr-rowActions">
                  {!isCurrent ? (
                    <Button variant="outline" size="sm" onClick={() => setCurrent(m.id)} disabled={!!busyId} loading={busyId === m.id}>
                      {t('machines.setCurrent')}
                    </Button>
                  ) : null}
                  <Button variant="outline" size="sm" onClick={() => testMachine(m)} disabled={!!busyId} loading={busyId === 'test:' + m.id}>
                    {t('machines.test')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => { setEditing(m); setFormOpen(false) }}>
                    {t('machines.edit')}
                  </Button>
                  <Button variant="ghost" size="sm" className="dshr-dangerBtn" onClick={() => { if (!busyId) setConfirmDel(m) }} disabled={!!busyId}>
                    {t('machines.delete')}
                  </Button>
                </div>
              )}
            />
          )
        })}
      </SettingsGroup>

      {importable.length > 0 ? (
        <SettingsGroup title={t('sshconfig.title')} description={t('sshconfig.hint', { count: String(importable.length) })}>
          {importable.map((e, i) => (
            <SettingsRow
              key={`${e.host}:${i}`}
              title={<span className="dshr-mono">{e.host}</span>}
              description={e.user || e.hostName ? (
                <span className="dshr-mono">
                  {`${e.user ? e.user + '@' : ''}${e.hostName || e.host}${e.port && e.port !== 22 ? ':' + e.port : ''}`}
                </span>
              ) : undefined}
              control={(
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditing({
                      name: e.host,
                      host: e.hostName || e.host,
                      port: e.port || 22,
                      username: e.user || 'root',
                      privateKeyPath: e.identityFile || '',
                      proxy: e.proxyJump ? { host: e.proxyJump } : undefined,
                    })
                    setFormOpen(false)
                  }}
                >
                  {t('sshconfig.import')}
                </Button>
              )}
            />
          ))}
        </SettingsGroup>
      ) : null}

      <SettingsGroup title={t('forwards.title')}>
        {!currentId ? (
          <SettingsRow title={<span className="dshr-muted">{t('forwards.needsMachine')}</span>} />
        ) : (
          <React.Fragment>
            {forwards.length === 0 ? (
              <SettingsRow title={<span className="dshr-muted">{t('forwards.empty')}</span>} />
            ) : forwards.map((f) => (
              <SettingsRow
                key={f.id}
                title={<span className="dshr-mono">{`${f.direction === 'reverse' ? 'R' : 'L'} :${f.listenPort} → ${f.targetHost}:${f.targetPort}`}</span>}
                badge={<Tag tone={f.running ? 'success' : 'neutral'}>{f.running ? t('forwards.running') : t('forwards.stopped')}</Tag>}
                control={(
                  <div className="dshr-rowActions">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => run(() => remoteApi.forwardAction({ action: f.running ? 'stop' : 'start', id: f.id }), '', 'forward:' + f.id)}
                      disabled={!!busyId}
                      loading={busyId === 'forward:' + f.id}
                    >
                      {f.running ? t('forwards.stop') : t('forwards.start')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="dshr-dangerBtn"
                      onClick={() => run(() => remoteApi.forwardAction({ action: 'remove', id: f.id }), '', 'removeForward:' + f.id)}
                      disabled={!!busyId}
                      loading={busyId === 'removeForward:' + f.id}
                    >
                      {t('forwards.remove')}
                    </Button>
                  </div>
                )}
              />
            ))}
            <div className="dshr-forwardAddRow">
              <SettingsSelect
                variant="inline"
                size="sm"
                value={fwdForm.direction}
                options={[
                  { id: 'local', label: t('forwards.directionLocal') },
                  { id: 'reverse', label: t('forwards.directionReverse') },
                ]}
                onChange={(id) => setFwdForm((f) => ({ ...f, direction: id }))}
                aria-label={t('forwards.title')}
              />
              <Input
                value={fwdForm.listenPort}
                onChange={(e) => setFwdForm((f) => ({ ...f, listenPort: e.target.value }))}
                placeholder={t('forwards.listenPort')}
                inputMode="numeric"
                className="dshr-forwardPort"
              />
              <Input
                value={fwdForm.targetHost}
                onChange={(e) => setFwdForm((f) => ({ ...f, targetHost: e.target.value }))}
                placeholder={t('forwards.targetHost')}
                className="dshr-forwardHost"
              />
              <Input
                value={fwdForm.targetPort}
                onChange={(e) => setFwdForm((f) => ({ ...f, targetPort: e.target.value }))}
                placeholder={t('forwards.targetPort')}
                inputMode="numeric"
                className="dshr-forwardPort"
              />
              <Checkbox
                checked={fwdForm.autoStart}
                onChange={(v) => setFwdForm((f) => ({ ...f, autoStart: v }))}
                label={t('forwards.autoStart')}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={addForward}
                disabled={!!busyId || !fwdForm.listenPort}
                loading={busyId === 'forward:add'}
              >
                {t('forwards.add')}
              </Button>
            </div>
          </React.Fragment>
        )}
      </SettingsGroup>

      <SettingsGroup title={t('audit.title')}>
        <SettingsRow
          title={t('audit.rowTitle')}
          description={t('audit.summary')}
          control={(
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (audit) { setAudit(null); return }
                setBusyId('audit')
                remoteApi.audit(100)
                  .then((r) => setAudit(r))
                  .catch((e) => setErr(String((e && e.message) || e)))
                  .finally(() => setBusyId(''))
              }}
              disabled={!!busyId}
              loading={busyId === 'audit'}
            >
              {audit ? t('audit.hide') : t('audit.show')}
            </Button>
          )}
        />
        {audit ? (
          audit.auditEnabled === false ? (
            <SettingsRow title={<span className="dshr-muted">{t('audit.disabled')}</span>} />
          ) : audit.lines && audit.lines.length ? (
            <div className="dshr-auditRow">
              <pre className="dshr-audit">{audit.lines.join('\n')}</pre>
            </div>
          ) : (
            <SettingsRow title={<span className="dshr-muted">{t('audit.empty')}</span>} />
          )
        ) : null}
      </SettingsGroup>

      <MachineForm
        open={formOpen || !!editing}
        t={t}
        machine={editing}
        onSaved={(result) => {
          setFormOpen(false); setEditing(null)
          if (result && result.warning) setErr(result.warning + (result.warningDetail ? ` (${result.warningDetail})` : ''))
          refresh()
        }}
        onCancel={() => { setFormOpen(false); setEditing(null) }}
      />

      <Modal
        open={!!confirmDel}
        tone="warning"
        onClose={() => { if (!busyId) setConfirmDel(null) }}
        title={t('machines.delete')}
        closeLabel={t('common.close')}
        description={confirmDel ? t('machines.deleteConfirm', { name: confirmDel.name || confirmDel.host }) : ''}
        footer={(
          <React.Fragment>
            <Button variant="ghost" size="sm" shape="pill" onClick={() => setConfirmDel(null)} disabled={!!busyId}>{t('form.cancel')}</Button>
            <Button
              variant="primary"
              size="sm"
              shape="pill"
              className="dshr-dangerConfirm"
              disabled={!!busyId}
              loading={!!confirmDel && busyId === 'del:' + confirmDel.id}
              onClick={() => {
                if (!confirmDel || busyId) return
                const machine = confirmDel
                void run(() => remoteApi.deleteMachine(machine.id), t('machines.deleted', { name: machine.name || machine.host }), 'del:' + machine.id)
                  .then((removed) => { if (removed) setConfirmDel(null) })
              }}
            >
              {t('machines.deleteConfirmBtn')}
            </Button>
          </React.Fragment>
        )}
      />
    </SettingsPage>
  )
}
