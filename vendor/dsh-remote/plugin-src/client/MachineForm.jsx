import * as React from 'react'
import {
  Button,
  IconChevronDownOutline14,
  IconChevronRightOutline14,
  Input,
  Modal,
  SettingsSelect,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { remoteApi } from './api.js'
import { RemoteFeedback } from './Feedback.jsx'

const EMPTY_FORM = {
  name: '', host: '', port: '22', username: 'root',
  password: '', privateKeyPath: '', passphrase: '',
  workspace: '', hostKeyMode: '', useAgent: false, keyboardInteractive: false,
  encryptPassword: false,
  proxyHost: '', proxyPort: '22', proxyUser: '', proxyPassword: '', proxyKey: '',
  id: '',
}

function formFromMachine(m) {
  return {
    ...EMPTY_FORM,
    id: m.id || '',
    name: m.name || '',
    host: m.host || '',
    port: String(m.port || 22),
    username: m.username || 'root',
    password: '',
    privateKeyPath: m.privateKeyPath || '',
    passphrase: '',
    workspace: m.workspace || '',
    hostKeyMode: m.hostKeyMode || '',
    useAgent: !!m.useAgent,
    keyboardInteractive: !!m.keyboardInteractive,
    encryptPassword: m.credentialBackend && m.credentialBackend !== 'plain',
    proxyHost: (m.proxy && m.proxy.host) || '',
    proxyPort: String((m.proxy && m.proxy.port) || 22),
    proxyUser: (m.proxy && m.proxy.username) || '',
    proxyPassword: '',
    proxyKey: (m.proxy && m.proxy.privateKeyPath) || '',
  }
}

function payloadOf(f) {
  return {
    action: f.id ? 'update' : 'add',
    id: f.id || undefined,
    name: f.name, host: f.host.trim(), port: Number(f.port) || 22, username: f.username.trim() || 'root',
    password: f.password || undefined,
    privateKeyPath: f.privateKeyPath, passphrase: f.passphrase,
    workspace: f.workspace, hostKeyMode: f.hostKeyMode || undefined,
    useAgent: f.useAgent, keyboardInteractive: f.keyboardInteractive,
    encryptPassword: f.encryptPassword,
    proxy: f.proxyHost.trim() ? {
      host: f.proxyHost.trim(), port: Number(f.proxyPort) || 22,
      username: f.proxyUser, password: f.proxyPassword,
      privateKeyPath: f.proxyKey,
    } : undefined,
  }
}

function testPayloadOf(f) {
  return {
    machineId: f.id || undefined,
    host: f.host.trim(), port: Number(f.port) || 22, username: f.username.trim() || 'root',
    password: f.password, privateKeyPath: f.privateKeyPath, passphrase: f.passphrase,
    hostKeyMode: f.hostKeyMode || undefined,
    useAgent: f.useAgent, keyboardInteractive: f.keyboardInteractive,
    proxy: f.proxyHost.trim() ? {
      host: f.proxyHost.trim(), port: Number(f.proxyPort) || 22,
      username: f.proxyUser, password: f.proxyPassword, privateKeyPath: f.proxyKey,
    } : undefined,
  }
}

function parseValidPort(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return 22
  if (!/^\d+$/.test(s)) return null
  const n = Number(s)
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null
}

function scrollProxyFieldsIntoView(sectionEl, gridEl) {
  if (!sectionEl && !gridEl) return () => {}
  const behavior = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    ? 'auto'
    : 'smooth'
  const run = () => {
    const container = sectionEl?.closest?.('.dshr-formModalContent')
    const target = gridEl || sectionEl
    if (container && container.clientHeight > 0 && target.offsetHeight > container.clientHeight) {
      target.scrollIntoView?.({ block: 'start', behavior })
      return
    }
    target.scrollIntoView?.({ block: 'end', behavior })
  }
  if (typeof requestAnimationFrame !== 'function') {
    run()
    return () => {}
  }
  const raf = requestAnimationFrame(run)
  return () => cancelAnimationFrame?.(raf)
}

/**
 * Add/edit machine modal form used by the settings section. `machine` selects
 * the edit source (null/undefined = add); secrets never come back from the
 * host, so password fields stay blank and only overwrite when typed.
 */
export function MachineForm({ open, t, machine, onSaved, onCancel }) {
  const uid = React.useId()
  const editing = machine || null
  const [form, setForm] = React.useState(() => editing ? formFromMachine(editing) : EMPTY_FORM)
  const [proxyOpen, setProxyOpen] = React.useState(() => Boolean(editing && editing.proxy && editing.proxy.host))
  const [busy, setBusy] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [notice, setNotice] = React.useState(null)
  const proxySectionRef = React.useRef(null)
  const proxyGridRef = React.useRef(null)
  const justToggledProxyRef = React.useRef(false)

  React.useEffect(() => {
    if (!open) {
      justToggledProxyRef.current = false
      return
    }
    const next = editing ? formFromMachine(editing) : EMPTY_FORM
    justToggledProxyRef.current = false
    setForm(next)
    setProxyOpen(Boolean(next.proxyHost))
    setNotice(null)
    setBusy(false)
    setTesting(false)
  }, [open, editing])

  React.useEffect(() => {
    if (!open || !proxyOpen || !justToggledProxyRef.current) return
    justToggledProxyRef.current = false
    return scrollProxyFieldsIntoView(proxySectionRef.current, proxyGridRef.current)
  }, [open, proxyOpen])

  const set = (key) => (e) => {
    const value = e && e.target ? e.target.value : e
    setForm((f) => ({ ...f, [key]: value }))
  }

  const hostKeyOptions = [
    { id: '', label: t('form.hostKeyAcceptNew') },
    { id: 'verify', label: t('form.hostKeyVerify') },
    { id: 'off', label: t('form.hostKeyOff') },
  ]

  const validatePorts = () => {
    if (parseValidPort(form.port) === null) {
      setNotice({ kind: 'err', text: `${t('form.port')}: 1–65535` })
      return false
    }
    if (form.proxyHost.trim() && parseValidPort(form.proxyPort) === null) {
      setNotice({ kind: 'err', text: `${t('form.proxyPort')}: 1–65535` })
      return false
    }
    return true
  }

  const save = () => {
    if (busy || testing || !validatePorts()) return
    setBusy(true); setNotice(null)
    remoteApi.saveMachine(payloadOf(form))
      .then((r) => {
        onSaved && onSaved(r)
      })
      .catch((e) => setNotice({ kind: 'err', text: String((e && e.message) || e) }))
      .finally(() => setBusy(false))
  }

  const test = () => {
    if (busy || testing || !validatePorts()) return
    setTesting(true); setNotice(null)
    remoteApi.testConnect(testPayloadOf(form))
      .then((r) => {
        if (r && r.ok) setNotice({ kind: 'ok', text: t('form.testOk', { ms: String(r.latencyMs ?? '?'), platform: r.platform || '?' }) })
        else setNotice({ kind: 'err', text: t('form.testFail', { error: (r && r.error) || '?' }) })
      })
      .catch((e) => setNotice({ kind: 'err', text: t('form.testFail', { error: String((e && e.message) || e) }) }))
      .finally(() => setTesting(false))
  }

  const field = (label, node, id, span2 = false) => (
    <div className={span2 ? 'dshr-field dshr-formSpan2' : 'dshr-field'}>
      {id ? <label className="dshr-fieldLabel" htmlFor={id}>{label}</label> : <span className="dshr-fieldLabel">{label}</span>}
      {node}
    </div>
  )

  const handleClose = () => {
    if (!busy && !testing && onCancel) onCancel()
  }

  const title = editing && editing.id ? t('form.titleEdit') : t('form.titleAdd')

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={title}
      closeLabel={t('common.close')}
      className="dshr-formModal"
      contentClassName="dshr-formModalContent"
      footer={(
        <div className="dshr-modalFooter">
          <Button variant="outline" size="sm" shape="pill" onClick={test} disabled={busy || testing || !form.host.trim()} loading={testing}>
            {t('machines.test')}
          </Button>
          <div className="dshr-modalFooterEnd">
            <Button variant="ghost" size="sm" shape="pill" onClick={handleClose} disabled={busy || testing}>{t('form.cancel')}</Button>
            <Button variant="primary" size="sm" shape="pill" onClick={save} disabled={busy || testing || !form.host.trim()} loading={busy}>
              {t('form.save')}
            </Button>
          </div>
        </div>
      )}
    >
      <RemoteFeedback
        error={notice && notice.kind === 'err' ? notice.text : ''}
        message={notice && notice.kind === 'ok' ? notice.text : ''}
        onClearMessage={() => setNotice(null)}
        t={t}
      />
      <div className="dshr-modalForm">
        <div className="dshr-formSection">
          <div className="dshr-formSectionTitle">{t('form.basic')}</div>
          <div className="dshr-formGrid">
            {field(t('form.name'), (
              <Input id={`${uid}-name`} variant="form" value={form.name} onChange={set('name')} placeholder={t('form.namePlaceholder')} data-modal-autofocus />
            ), `${uid}-name`)}
            {field(t('form.host'), (
              <Input id={`${uid}-host`} variant="form" value={form.host} onChange={set('host')} placeholder={t('form.hostPlaceholder')} />
            ), `${uid}-host`)}
            {field(t('form.port'), (
              <Input id={`${uid}-port`} variant="form" value={form.port} onChange={set('port')} inputMode="numeric" />
            ), `${uid}-port`)}
            {field(t('form.username'), (
              <Input id={`${uid}-user`} variant="form" value={form.username} onChange={set('username')} />
            ), `${uid}-user`)}
            {field(t('form.workspace'), (
              <Input id={`${uid}-ws`} variant="form" value={form.workspace} onChange={set('workspace')} placeholder={t('form.workspacePlaceholder')} />
            ), `${uid}-ws`, true)}
          </div>
        </div>

        <div className="dshr-formSection">
          <div className="dshr-formSectionTitle">{t('form.auth')}</div>
          <div className="dshr-formGrid">
            {field(t('form.password'), (
              <Input
                id={`${uid}-pass`} variant="form" type="password" value={form.password} onChange={set('password')}
                placeholder={editing && editing.passwordSet ? t('form.passwordKeep') : t('form.passwordPlaceholder')}
              />
            ), `${uid}-pass`)}
            {field(t('form.hostKeyMode'), (
              <SettingsSelect
                variant="block" value={form.hostKeyMode} options={hostKeyOptions}
                onChange={(id) => setForm((f) => ({ ...f, hostKeyMode: id }))} aria-label={t('form.hostKeyMode')}
              />
            ))}
            {field(t('form.privateKeyPath'), (
              <Input id={`${uid}-key`} variant="form" value={form.privateKeyPath} onChange={set('privateKeyPath')} placeholder={t('form.privateKeyPlaceholder')} />
            ), `${uid}-key`)}
            {field(t('form.passphrase'), (
              <Input
                id={`${uid}-phrase`} variant="form" type="password" value={form.passphrase} onChange={set('passphrase')}
                placeholder={editing && editing.passphraseSet ? t('form.passwordKeep') : t('form.passphrasePlaceholder')}
              />
            ), `${uid}-phrase`)}
          </div>
          <div className="dshr-switchGroup">
            {[
              { key: 'useAgent', label: t('form.useAgent') },
              { key: 'keyboardInteractive', label: t('form.keyboardInteractive') },
              { key: 'encryptPassword', label: t('form.encryptPassword') },
            ].map((item) => (
              <div
                key={item.key}
                className="dshr-switchRow"
                onClick={() => setForm((f) => ({ ...f, [item.key]: !f[item.key] }))}
              >
                <span className="dshr-switchLabelText">{item.label}</span>
                <span onClick={(e) => e.stopPropagation()}>
                  <Switch
                    checked={form[item.key]}
                    onChange={(v) => setForm((f) => ({ ...f, [item.key]: v }))}
                    label={item.label}
                  />
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="dshr-formSection" ref={proxySectionRef}>
          <button
            type="button"
            className="dshr-proxyToggle"
            aria-expanded={proxyOpen}
            onClick={() => {
              justToggledProxyRef.current = !proxyOpen
              setProxyOpen((v) => !v)
            }}
          >
            <span className="dshr-proxyToggleLeft">
              {proxyOpen ? <IconChevronDownOutline14 size={14} /> : <IconChevronRightOutline14 size={14} />}
              <span>{t('form.proxyOptional')}</span>
            </span>
            {!proxyOpen && form.proxyHost.trim() ? <Tag tone="neutral">{form.proxyHost.trim()}</Tag> : null}
          </button>
          {proxyOpen ? (
            <div className="dshr-formGrid" ref={proxyGridRef}>
              {field(t('form.proxyHost'), <Input id={`${uid}-phost`} variant="form" value={form.proxyHost} onChange={set('proxyHost')} />, `${uid}-phost`)}
              {field(t('form.proxyPort'), <Input id={`${uid}-pport`} variant="form" value={form.proxyPort} onChange={set('proxyPort')} inputMode="numeric" />, `${uid}-pport`)}
              {field(t('form.proxyUser'), <Input id={`${uid}-puser`} variant="form" value={form.proxyUser} onChange={set('proxyUser')} />, `${uid}-puser`)}
              {field(t('form.proxyPassword'), (
                <Input
                  id={`${uid}-ppass`} variant="form" type="password" value={form.proxyPassword} onChange={set('proxyPassword')}
                  placeholder={editing && editing.proxy && editing.proxy.passwordSet ? t('form.passwordKeep') : ''}
                />
              ), `${uid}-ppass`)}
              {field(t('form.proxyKey'), <Input id={`${uid}-pkey`} variant="form" value={form.proxyKey} onChange={set('proxyKey')} />, `${uid}-pkey`, true)}
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  )
}
