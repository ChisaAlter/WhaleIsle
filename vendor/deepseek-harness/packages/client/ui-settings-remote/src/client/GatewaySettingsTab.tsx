/** Settings → Remote → Gateway: status summary, connection mode, relay, ICE, maintenance, and unified dirty bar. */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Button, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, IconInfoOutline16,
  IconShieldOutline16, IconWarningOutline16, Input, SegmentedControl, SettingsDirtyBar,
  SettingsFieldRow, SettingsGroup, SettingsPage, SettingsRow, SettingsSelect, SettingsTextarea,
  Tag, Toast,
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
  | 'batch'
  | 'relayClear'
  | 'modeLan'
  | 'modeRelay'
  | 'bind'
  | 'rotate'

type ValidationState = {
  port: boolean
  iceServers: boolean
}

type Notice = { id: number; text: string }

const EMPTY_VALIDATION: ValidationState = { port: false, iceServers: false }

/**
 * Gateway configuration tab: live status card, grouped settings fields, and sticky dirty bar.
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
  const snapRef = useRef<RemoteSnapshot | null>(null)
  const [error, setError] = useState('')
  const [validation, setValidation] = useState<ValidationState>(EMPTY_VALIDATION)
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

  const draftsRef = useRef({ relayUrlDraft, relayTokenDraft, portDraft, iceServersDraft })
  draftsRef.current = { relayUrlDraft, relayTokenDraft, portDraft, iceServersDraft }

  const applySnap = useCallback((next: RemoteSnapshot, syncAll = false) => {
    const previous = snapRef.current
    const prevDirty = previous
      ? deriveGatewayDirty(previous, {
          relayUrl: draftsRef.current.relayUrlDraft,
          relayToken: draftsRef.current.relayTokenDraft,
          port: draftsRef.current.portDraft,
          iceServers: draftsRef.current.iceServersDraft,
        })
      : null
    snapRef.current = next
    setSnap(next)
    setError(next.error || '')
    if (syncAll || prevDirty === null || !prevDirty.port) {
      setPortDraft(String(next.port ?? 3180))
      setValidation(prev => (prev.port ? { ...prev, port: false } : prev))
    }
    if (syncAll || prevDirty === null || !prevDirty.relayUrl) {
      setRelayUrlDraft(next.relayUrl || '')
    }
    if (syncAll || prevDirty === null || !prevDirty.iceServers) {
      setIceServersDraft(formatIceServersDraft(next.iceServers))
      setValidation(prev => (prev.iceServers ? { ...prev, iceServers: false } : prev))
    }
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
      applySnap(next, true)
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

  const save = useCallback(async (
    patch: RemotePatch,
    action: GatewayAction,
    syncAll = false,
  ): Promise<boolean> => {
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
      applySnap(next, syncAll)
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
        applySnap(next, false)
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
    <Toast key={notice.id} text={notice.text} tone="error" holdMs={null} onDone={() => { setNotice(null) }} />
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
      <div className={css.root} data-dsh-remote-gateway="">
        {feedback}
        <SettingsPage className={css.page}>
          <SettingsGroup>
            <SettingsRow
              title={error || t('loading')}
              control={(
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
              )}
            />
          </SettingsGroup>
        </SettingsPage>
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
  const hasDirtyFields = dirty.relayUrl || dirty.relayToken || dirty.port || dirty.iceServers
  const showLegacyCleanup = snap.protocol === 'chisacode-v2' && (Boolean(snap.legacyRelayTokenSet) || legacyOpen)
  const defaultRelayUrl = (snap.defaultRelayUrl || '').trim()
  const atDefaultRelay = !defaultRelayUrl || relayUrlDraft.trim() === defaultRelayUrl

  const discardDrafts = (): void => {
    if (busy) return
    setRelayUrlDraft(snap.relayUrl || '')
    setRelayTokenDraft('')
    setPortDraft(String(snap.port ?? 3180))
    setIceServersDraft(formatIceServersDraft(snap.iceServers))
    setValidation(EMPTY_VALIDATION)
    setError(snap.error || '')
    setNotice(null)
  }

  const submitDirty = async (): Promise<void> => {
    if (busy || !hasDirtyFields) return
    const patch: RemotePatch = {}
    let portInvalid = false
    let iceInvalid = false

    if (dirty.relayUrl) patch.remoteRelayUrl = relayUrlDraft.trim()
    if (dirty.relayToken) {
      const token = relayTokenDraft.trim()
      if (token) patch.remoteRelayToken = token
    }
    if (dirty.port) {
      const port = Number(portDraft)
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        portInvalid = true
      } else {
        patch.remotePort = port
      }
    }
    if (dirty.iceServers) {
      const parsed = parseIceServersDraft(iceServersDraft)
      if (parsed === null) {
        iceInvalid = true
      } else {
        patch.remoteIceServers = parsed
      }
    }

    if (portInvalid || iceInvalid) {
      setValidation({ port: portInvalid, iceServers: iceInvalid })
      const message = portInvalid && iceInvalid
        ? `${t('portInvalid')} ${t('iceServersInvalid')}`
        : portInvalid ? t('portInvalid') : t('iceServersInvalid')
      setError(message)
      showNotice(message)
      return
    }

    setValidation(EMPTY_VALIDATION)
    if (Object.keys(patch).length === 0) return
    const saved = await save(patch, 'batch', true)
    if (saved) setRelayTokenDraft('')
  }

  const handleEnterSave = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing && !busy && hasDirtyFields) {
      event.preventDefault()
      void submitDirty()
    }
  }

  return (
    <div className={css.root} data-dsh-remote-gateway="">
      {feedback}
      <SettingsPage className={css.page}>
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

        <SettingsGroup title={t('groupConnection')}>
          <SettingsRow
            title={t('mode')}
            description={modeHint}
            control={(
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
            )}
          >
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
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup title={t('groupNetwork')}>
          <SettingsFieldRow
            label={t('relayUrl')}
            htmlFor={relayUrlId}
            hint={t('relayUrlHint')}
            reset={defaultRelayUrl ? (
              <Button
                size="sm"
                variant="ghost"
                className={css.resetButton}
                disabled={busy || atDefaultRelay}
                onClick={() => { setRelayUrlDraft(defaultRelayUrl) }}
              >
                {t('relayUseDefault')}
              </Button>
            ) : undefined}
          >
            <Input
              id={relayUrlId}
              variant="form"
              className={css.monoInput}
              type="url"
              spellCheck={false}
              placeholder={snap.defaultRelayUrl || t('relayUrlPlaceholder')}
              aria-label={t('relayUrl')}
              value={relayUrlDraft}
              disabled={busy}
              onChange={(event) => { setRelayUrlDraft(event.target.value) }}
              onKeyDown={handleEnterSave}
            />
          </SettingsFieldRow>

          {snap.protocol !== 'chisacode-v2' ? (
            <SettingsFieldRow
              label={t('relayToken')}
              htmlFor={relayTokenId}
              badge={snap.relayTokenSet ? <Tag tone="neutral">{t('relayTokenSet')}</Tag> : undefined}
              hint={t('relayTokenHint')}
              reset={(
                <Button
                  size="sm"
                  variant="ghost"
                  className={css.resetButton}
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
              )}
            >
              <Input
                id={relayTokenId}
                variant="form"
                className={css.monoInput}
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={t('relayTokenPlaceholder')}
                aria-label={t('relayToken')}
                value={relayTokenDraft}
                disabled={busy}
                onChange={(event) => { setRelayTokenDraft(event.target.value) }}
                onKeyDown={handleEnterSave}
              />
            </SettingsFieldRow>
          ) : null}

          <SettingsRow
            title={t('bindScope')}
            description={bindAddress === '127.0.0.1' ? t('bindLoopbackHint') : t('bindAll')}
            control={(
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
            )}
          />

          <SettingsRow
            title={<label htmlFor={portId} className={css.rowLabel}>{t('port')}</label>}
            description={t('portHint')}
            control={(
              <Input
                id={portId}
                variant="form"
                className={css.portInput}
                type="number"
                min={1024}
                max={65535}
                inputMode="numeric"
                aria-label={t('port')}
                aria-invalid={validation.port || undefined}
                title={validation.port ? t('portInvalid') : undefined}
                value={portDraft}
                disabled={busy}
                onChange={(event) => {
                  setPortDraft(event.target.value)
                  if (validation.port) setValidation(prev => ({ ...prev, port: false }))
                }}
                onKeyDown={handleEnterSave}
              />
            )}
          />
        </SettingsGroup>

        <SettingsGroup title={t('groupIce')}>
          <SettingsFieldRow
            label={t('iceServers')}
            htmlFor={iceId}
            badge={<Tag tone="neutral">{t('optionalTag')}</Tag>}
            hint={t('iceServersShortHint')}
            reset={(
              <Button
                size="sm"
                variant="ghost"
                className={css.resetButton}
                disabled={busy || !iceServersDraft.trim()}
                onClick={() => {
                  setIceServersDraft('')
                  if (validation.iceServers) setValidation(prev => ({ ...prev, iceServers: false }))
                }}
              >
                {t('iceServersReset')}
              </Button>
            )}
          >
            <SettingsTextarea
              id={iceId}
              mono
              rows={3}
              spellCheck={false}
              placeholder={t('iceServersPlaceholder')}
              aria-label={t('iceServers')}
              aria-invalid={validation.iceServers || undefined}
              title={validation.iceServers ? t('iceServersInvalid') : undefined}
              value={iceServersDraft}
              disabled={busy}
              onChange={(event) => {
                setIceServersDraft(event.target.value)
                if (validation.iceServers) setValidation(prev => ({ ...prev, iceServers: false }))
              }}
            />
          </SettingsFieldRow>
        </SettingsGroup>

        <SettingsGroup title={t('groupMaintenance')}>
          <SettingsRow
            title={t('lanTransport')}
            description={t('lanTlsHint')}
            control={<Tag tone="success" className={css.e2eeTag}>{t('statusE2ee')}</Tag>}
          />

          <SettingsRow
            title={t('rotateToken')}
            description={t('rotateTokenHint')}
            control={(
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
            )}
          />

          {showLegacyCleanup ? (
            <div className={css.legacyRow}>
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
                  <p className={css.legacyDesc}>{t('relayTokenHint')}</p>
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
                  ) : <p className={css.legacyDesc}>{t('legacyEmpty')}</p>}
                </div>
              ) : null}
            </div>
          ) : null}
        </SettingsGroup>

        <SettingsDirtyBar
          dirty={hasDirtyFields}
          message={t('dirtyMessage')}
          discardLabel={t('discardChanges')}
          saveLabel={t('saveChanges')}
          busy={pending === 'batch'}
          disabled={busy && pending !== 'batch'}
          onDiscard={discardDrafts}
          onSave={() => { void submitDirty() }}
        />
      </SettingsPage>
    </div>
  )
}
