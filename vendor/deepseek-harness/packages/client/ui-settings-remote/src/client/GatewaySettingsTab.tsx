/** Settings → Remote → Gateway: status summary, connection mode, relay, ICE, and maintenance. */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Button, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, IconInfoOutline16,
  IconShieldOutline16, IconWarningOutline16, SegmentedControl, SettingsSelect, Tag, Toast,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemotePatch, RemoteSnapshot } from './desktop-shell.ts'
import {
  deriveGatewayDirty, deriveGatewayStatus, formatIceServersDraft, modeDescription, parseIceServersDraft,
} from './gateway-view-model.ts'
import { ipcErrorMessage } from './relay-copy.ts'
import css from './GatewaySettingsTab.module.css'

/** Desktop callbacks used by the gateway tab. */
export interface GatewaySettingsTabInjected {
  getRemote: () => Promise<RemoteSnapshot | null>
  saveRemote: (patch: RemotePatch) => Promise<RemoteSnapshot | null>
  rotateRemoteToken: () => Promise<RemoteSnapshot | null>
}

/** Props assembled for the gateway tab slot. */
export type GatewaySettingsTabProps =
  PropsRuntime<'settings.remote.tab'>
  & PropsLocale<'settings.remote'>
  & InjectFace<GatewaySettingsTabInjected>

type GatewayAction =
  | 'load'
  | 'relayUrl'
  | 'relayDefault'
  | 'relayToken'
  | 'relayClear'
  | 'iceServers'
  | 'iceServersReset'
  | 'modeLan'
  | 'modeRelay'
  | 'port'
  | 'bind'
  | 'rotate'

type ValidationError = 'port-invalid' | 'ice-invalid' | null
type Notice = { id: number; text: string }

/**
 * Gateway configuration tab: live status card, connection mode, relay/listener, ICE, and maintenance.
 * @param props - composed remote-tab props plus desktop inject face.
 * @returns the gateway settings page.
 */
export function GatewaySettingsTab({
  t,
  getRemote,
  saveRemote,
  rotateRemoteToken,
}: GatewaySettingsTabProps): ReactNode {
  const [snap, setSnap] = useState<RemoteSnapshot | null>(null)
  const [error, setError] = useState('')
  const [validation, setValidation] = useState<ValidationError>(null)
  const [pending, setPending] = useState<GatewayAction | null>(null)
  const [portDraft, setPortDraft] = useState('')
  const [relayUrlDraft, setRelayUrlDraft] = useState('')
  const [relayTokenDraft, setRelayTokenDraft] = useState('')
  const [iceServersDraft, setIceServersDraft] = useState('')
  const [legacyOpen, setLegacyOpen] = useState(false)
  const modeId = useId()
  const relayUrlId = useId()
  const relayTokenId = useId()
  const portId = useId()
  const iceId = useId()
  const [notice, setNotice] = useState<Notice | null>(null)
  const noticeId = useRef(0)
  const busy = pending !== null

  const showNotice = useCallback((text: string) => {
    noticeId.current += 1
    setNotice({ id: noticeId.current, text })
  }, [])

  const applySnap = useCallback((next: RemoteSnapshot) => {
    setSnap(next)
    setError(next.error || '')
    setValidation(null)
    setPortDraft(String(next.port ?? 3180))
    setRelayUrlDraft(next.relayUrl || '')
    setIceServersDraft(formatIceServersDraft(next.iceServers))
  }, [])

  const load = useCallback(async () => {
    setPending('load')
    try {
      const next = await getRemote()
      if (next === null || next.available === false) {
        setError(t('error'))
        showNotice(t('error'))
        return
      }
      applySnap(next)
      if (next.error) showNotice(t('statusError', { message: next.error }))
      else setNotice(null)
    } catch (caught) {
      const message = ipcErrorMessage(caught)
      setError(message)
      showNotice(t('statusError', { message }))
    } finally {
      setPending(null)
    }
  }, [applySnap, getRemote, showNotice, t])

  useEffect(() => {
    void load()
  }, [load])

  const save = useCallback(async (patch: RemotePatch, action: GatewayAction): Promise<boolean> => {
    if (busy) return false
    setPending(action)
    setNotice(null)
    try {
      const next = await saveRemote(patch)
      if (next === null || next.available === false) {
        setError(t('error'))
        showNotice(t('error'))
        return false
      }
      applySnap(next)
      if (next.error) {
        showNotice(t('savedServiceError', { message: next.error }))
        return false
      }
      setNotice(null)
      return true
    } catch (caught) {
      const message = ipcErrorMessage(caught)
      setError(message)
      showNotice(t('statusError', { message }))
      return false
    } finally {
      setPending(null)
    }
  }, [applySnap, busy, saveRemote, showNotice, t])

  const handleRotateToken = useCallback(() => {
    if (busy) return
    setPending('rotate')
    setNotice(null)
    void rotateRemoteToken()
      .then((next) => {
        if (next === null || next.available === false) {
          setError(t('error'))
          showNotice(t('error'))
          return
        }
        applySnap(next)
        if (next.error) showNotice(t('statusError', { message: next.error }))
      })
      .catch((caught: unknown) => {
        const message = ipcErrorMessage(caught)
        setError(message)
        showNotice(t('statusError', { message }))
      })
      .finally(() => { setPending(null) })
  }, [applySnap, busy, rotateRemoteToken, showNotice, t])

  const feedback = notice ? (
    <Toast key={notice.id} text={notice.text} holdMs={null} onDone={() => { setNotice(null) }} />
  ) : null

  const bindAddress = snap?.bindAddress || '0.0.0.0'
  const mode = snap?.mode === 'lan' ? 'lan' : 'relay'
  const relayReady = snap?.relayConfigured === true
  const modeHint = snap ? modeDescription(snap, t) : ''
  const detectedBindAddresses = snap?.addresses
  const bindOptions = useMemo(() => {
    const nics = (snap?.addresses ?? []).filter(address => address !== '127.0.0.1')
    const options = ['0.0.0.0', '127.0.0.1', ...nics]
    return options.includes(bindAddress) ? options : [...options, bindAddress]
  }, [snap?.addresses, bindAddress])

  const bindLabel = (option: string): string => {
    if (option === '0.0.0.0') return t('bindAll')
    if (option === '127.0.0.1') return t('bindLoopback')
    // A persisted per-NIC choice missing from the live scan went stale
    // (adapter down, DHCP renumber, WSL/vEthernet subnet rebuild).
    if (Array.isArray(detectedBindAddresses) && !detectedBindAddresses.includes(option)) {
      return `${option} · ${t('bindUnavailable')}`
    }
    return option
  }

  if (!snap) {
    return (
      <div className={css.page}>
        {feedback}
        <div className={css.emptyCard}>
          <span className={css.desc}>{error || t('loading')}</span>
          <Button
            size="sm"
            variant="outline"
            loading={busy}
            disabled={busy}
            title={error || undefined}
            onClick={() => { void load() }}
          >
            {t('retry')}
          </Button>
        </div>
      </div>
    )
  }

  const status = deriveGatewayStatus(snap, t)
  const dirty = deriveGatewayDirty(snap, {
    relayUrl: relayUrlDraft,
    relayToken: relayTokenDraft,
    port: portDraft,
    iceServers: iceServersDraft,
  })
  const showLegacyCleanup = snap.protocol === 'chisacode-v2' && (Boolean(snap.legacyRelayTokenSet) || legacyOpen)

  const submitRelayUrl = (): void => {
    void save({ remoteRelayUrl: relayUrlDraft.trim() }, 'relayUrl')
  }

  const submitRelayToken = (): void => {
    const token = relayTokenDraft.trim()
    if (!token) return
    void save({ remoteRelayToken: token }, 'relayToken').then((saved) => {
      if (saved) setRelayTokenDraft('')
    })
  }

  const submitPort = (): void => {
    const port = Number(portDraft)
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      setValidation('port-invalid')
      setError(t('portInvalid'))
      showNotice(t('portInvalid'))
      return
    }
    setValidation(null)
    void save({ remotePort: port }, 'port')
  }

  const submitIceServers = (): void => {
    const parsed = parseIceServersDraft(iceServersDraft)
    if (parsed === null) {
      setValidation('ice-invalid')
      setError(t('iceServersInvalid'))
      showNotice(t('iceServersInvalid'))
      return
    }
    setValidation(null)
    void save({ remoteIceServers: parsed }, 'iceServers')
  }

  return (
    <div className={css.page} data-dsh-remote-gateway="">
      {feedback}

      <div className={css.statusCard} data-dsh-remote-status="">
        <div className={css.statusLead}>
          <div className={css.statusTitleRow}>
            <span className={css.statusDot} data-tone={status.tone} aria-hidden="true" />
            <span className={css.statusHeadline}>{status.headline}</span>
            <Tag tone={status.tone === 'success' ? 'info' : 'neutral'}>{status.modeBadge}</Tag>
          </div>
          <div className={css.statusMeta}>{status.metaText}</div>
        </div>
        <Tag tone="success" className={css.e2eeTag}>
          <IconShieldOutline16 size={14} />
          <span>{t('statusE2ee')}</span>
        </Tag>
      </div>

      <section className={css.group}>
        <div className={css.groupLabel}>{t('groupConnection')}</div>
        <div className={css.card}>
          <div className={css.row}>
            <div className={css.rowText}>
              <div className={css.title}>{t('mode')}</div>
              <div className={css.desc}>{modeHint}</div>
            </div>
            <div className={css.rowAction}>
              <SegmentedControl
                id={modeId}
                value={mode}
                label={t('mode')}
                disabled={busy}
                className={css.modeControl}
                options={[
                  { value: 'lan', label: t('modeLan') },
                  {
                    value: 'relay',
                    label: t('modeRelay'),
                    disabled: !relayReady,
                    ...(relayReady ? {} : { title: modeHint }),
                  },
                ]}
                onChange={(next) => {
                  if (next === 'relay' && !relayReady) return
                  if (next !== mode) void save({ remoteMode: next }, next === 'lan' ? 'modeLan' : 'modeRelay')
                }}
              />
            </div>
          </div>
          {mode === 'lan' ? (
            <div className={css.modeBanner} data-tone="warning" role="note">
              <IconWarningOutline16 size={15} />
              <span>{t('lanPlaintextWarning')}</span>
            </div>
          ) : relayReady ? (
            <div className={css.modeBanner} data-tone="info">
              <IconInfoOutline16 size={15} />
              <span>{t('modeRelayNote')}</span>
            </div>
          ) : null}
        </div>
      </section>

      <section className={css.group}>
        <div className={css.groupLabel}>{t('groupNetwork')}</div>
        <div className={css.card}>
          <div className={css.field}>
            <label htmlFor={relayUrlId} className={css.fieldLabel}>{t('relayUrl')}</label>
            <Button
              size="sm"
              variant="ghost"
              className={css.headAction}
              disabled={busy || !snap.defaultRelayUrl}
              loading={pending === 'relayDefault'}
              onClick={() => {
                const origin = snap.defaultRelayUrl || ''
                setRelayUrlDraft(origin)
                void save({ remoteRelayUrl: origin }, 'relayDefault')
              }}
            >
              {t('relayUseDefault')}
            </Button>
            <div className={css.inputRow}>
              <input
                id={relayUrlId}
                className={`${css.input} ${css.mono}`}
                type="url"
                spellCheck={false}
                placeholder={snap.defaultRelayUrl || t('relayUrlPlaceholder')}
                aria-label={t('relayUrl')}
                value={relayUrlDraft}
                disabled={busy}
                onChange={(event) => { setRelayUrlDraft(event.target.value) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && !busy) {
                    event.preventDefault()
                    submitRelayUrl()
                  }
                }}
              />
              <Button
                size="sm"
                variant={dirty.relayUrl ? 'primary' : 'outline'}
                className={css.inlineSave}
                disabled={busy}
                loading={pending === 'relayUrl'}
                onClick={submitRelayUrl}
              >
                {t('save')}
              </Button>
            </div>
            <div className={css.fieldHint}>{t('relayUrlHint')}</div>
          </div>

          {snap.protocol !== 'chisacode-v2' ? (
            <div className={css.field}>
              <div className={css.fieldTitleGroup}>
                <label htmlFor={relayTokenId} className={css.fieldLabel}>{t('relayToken')}</label>
                {snap.relayTokenSet ? <Tag tone="neutral">{t('relayTokenSet')}</Tag> : null}
              </div>
              <Button
                size="sm"
                variant="ghost"
                className={css.headAction}
                disabled={busy || !snap.relayTokenSet}
                loading={pending === 'relayClear'}
                onClick={() => {
                  void save({ remoteRelayToken: '' }, 'relayClear').then((saved) => {
                    if (saved) setRelayTokenDraft('')
                  })
                }}
              >
                {t('relayTokenClear')}
              </Button>
              <div className={css.inputRow}>
                <input
                  id={relayTokenId}
                  className={`${css.input} ${css.mono}`}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={t('relayTokenPlaceholder')}
                  aria-label={t('relayToken')}
                  value={relayTokenDraft}
                  disabled={busy}
                  onChange={(event) => { setRelayTokenDraft(event.target.value) }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing && !busy && relayTokenDraft.trim()) {
                      event.preventDefault()
                      submitRelayToken()
                    }
                  }}
                />
                <Button
                  size="sm"
                  variant={dirty.relayToken ? 'primary' : 'outline'}
                  className={css.inlineSave}
                  disabled={busy || !relayTokenDraft.trim()}
                  loading={pending === 'relayToken'}
                  onClick={submitRelayToken}
                >
                  {t('save')}
                </Button>
              </div>
              <div className={css.fieldHint}>{t('relayTokenHint')}</div>
            </div>
          ) : null}

          <div className={css.row}>
            <div className={css.rowText}>
              <div className={css.title}>{t('bindScope')}</div>
              <div className={css.desc}>{bindAddress === '127.0.0.1' ? t('bindLoopbackHint') : t('bindAll')}</div>
            </div>
            <div className={css.rowAction}>
              <SettingsSelect
                align="end"
                aria-label={t('bindScope')}
                value={bindAddress}
                disabled={busy}
                loading={pending === 'bind'}
                options={bindOptions.map(option => ({ id: option, label: bindLabel(option) }))}
                onChange={(id) => {
                  if (id !== bindAddress) void save({ remoteBindAddress: id }, 'bind')
                }}
              />
            </div>
          </div>

          <div className={css.row}>
            <div className={css.rowText}>
              <label htmlFor={portId} className={css.title}>{t('port')}</label>
              <div className={css.desc}>{t('portHint')}</div>
            </div>
            <div className={css.portControl}>
              <input
                id={portId}
                className={`${css.input} ${css.portInput} ${css.mono}`}
                type="number"
                min={1024}
                max={65535}
                inputMode="numeric"
                aria-label={t('port')}
                aria-invalid={validation === 'port-invalid' || undefined}
                title={validation === 'port-invalid' ? t('portInvalid') : undefined}
                value={portDraft}
                disabled={busy}
                onChange={(event) => {
                  setPortDraft(event.target.value)
                  if (validation === 'port-invalid') setValidation(null)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && !busy) {
                    event.preventDefault()
                    submitPort()
                  }
                }}
              />
              <Button
                size="sm"
                variant={dirty.port ? 'primary' : 'outline'}
                className={css.inlineSave}
                disabled={busy}
                loading={pending === 'port'}
                onClick={submitPort}
              >
                {t('save')}
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className={css.group}>
        <div className={css.groupLabel}>{t('groupIce')}</div>
        <div className={css.card}>
          <div className={`${css.field} ${css.iceField}`}>
            <div className={css.fieldTitleGroup}>
              <label htmlFor={iceId} className={css.fieldLabel}>{t('iceServers')}</label>
              <Tag tone="neutral">{t('optionalTag')}</Tag>
            </div>
            <Button
              size="sm"
              variant="ghost"
              className={css.headAction}
              disabled={busy || (!iceServersDraft.trim() && !(snap.iceServers && snap.iceServers.length > 0))}
              loading={pending === 'iceServersReset'}
              onClick={() => {
                setIceServersDraft('')
                if (validation === 'ice-invalid') setValidation(null)
                void save({ remoteIceServers: [] }, 'iceServersReset')
              }}
            >
              {t('iceServersReset')}
            </Button>
            <textarea
              id={iceId}
              className={`${css.textarea} ${css.mono}`}
              rows={3}
              spellCheck={false}
              placeholder={t('iceServersPlaceholder')}
              aria-label={t('iceServers')}
              aria-invalid={validation === 'ice-invalid' || undefined}
              title={validation === 'ice-invalid' ? t('iceServersInvalid') : undefined}
              value={iceServersDraft}
              disabled={busy}
              onChange={(event) => {
                setIceServersDraft(event.target.value)
                if (validation === 'ice-invalid') setValidation(null)
              }}
            />
            <div className={`${css.fieldHint} ${css.iceHint}`}>{t('iceServersShortHint')}</div>
            <Button
              size="sm"
              variant={dirty.iceServers ? 'primary' : 'outline'}
              className={`${css.inlineSave} ${css.iceSave}`}
              disabled={busy}
              loading={pending === 'iceServers'}
              onClick={submitIceServers}
            >
              {t('save')}
            </Button>
          </div>
        </div>
      </section>

      <section className={css.group}>
        <div className={css.groupLabel}>{t('groupMaintenance')}</div>
        <div className={css.card}>
          <div className={css.row}>
            <div className={css.rowText}>
              <div className={css.title}>{t('lanTransport')}</div>
              <div className={css.desc}>{t('lanTlsHint')}</div>
            </div>
            <div className={css.rowAction}>
              <Tag tone="success" className={css.e2eeTag}>{t('statusE2ee')}</Tag>
            </div>
          </div>

          <div className={css.row}>
            <div className={css.rowText}>
              <div className={css.title}>{t('rotateToken')}</div>
              <div className={css.desc}>{t('rotateTokenHint')}</div>
            </div>
            <div className={css.rowAction}>
              <Button
                size="sm"
                variant="outline"
                className={css.actionButton}
                disabled={busy}
                loading={pending === 'rotate'}
                onClick={handleRotateToken}
              >
                {t('rotateTokenConfirm')}
              </Button>
            </div>
          </div>

          {showLegacyCleanup ? (
            <div className={css.legacy}>
              <button
                type="button"
                className={css.legacyToggle}
                aria-expanded={legacyOpen}
                onClick={() => { setLegacyOpen(value => !value) }}
              >
                <span className={css.legacyTitle}>{t('legacyConfiguration')}</span>
                {legacyOpen
                  ? <IconChevronUpOutlineRegular size={14} className={css.legacyChevron} aria-hidden="true" />
                  : <IconChevronDownOutlineRegular size={14} className={css.legacyChevron} aria-hidden="true" />}
              </button>
              {legacyOpen ? (
                <div className={css.legacyBody}>
                  <p className={css.desc}>{t('relayTokenHint')}</p>
                  {snap.legacyRelayTokenSet ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      loading={pending === 'relayClear'}
                      onClick={() => { void save({ remoteRelayToken: '' }, 'relayClear') }}
                    >
                      {t('relayTokenClear')}
                    </Button>
                  ) : <p className={css.desc}>{t('legacyEmpty')}</p>}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}
