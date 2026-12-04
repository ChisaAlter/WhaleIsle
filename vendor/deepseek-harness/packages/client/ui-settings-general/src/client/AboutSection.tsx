/** About page inside the official Settings sidebar. */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Button, FishLogo, IconCopyOutline16, IconRightUpOutline14,
  SettingsGroup, SettingsPage, SettingsPageHeader, SettingsRow, SettingsSelect,
  Tag, Toast, Tooltip, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { desktopShell, type DownloadRoute, type UpdateInfo } from './desktop-shell.ts'
import { UpdateCenterRow } from './UpdateCenterRow.tsx'
import css from './AboutSection.module.css'

const HARNESS_URL = 'https://github.com/deepseek-ai/deepseek-harness'
const REPO_URL = 'https://github.com/ChisaAlter/Wisle'
const RELEASES_URL = `${REPO_URL}/releases`

const ROUTES: readonly { id: DownloadRoute; label: 'about.routeGithub' | 'about.routeCnb' }[] = [
  { id: 'github', label: 'about.routeGithub' },
  { id: 'cnb', label: 'about.routeCnb' },
]

/** Truncate a long directory path in the middle on separator boundaries without clipping edge glyphs. */
function truncateMiddlePath(path: string, maxLength = 44): string {
  if (path.length <= maxLength) return path
  const headProbe = path.slice(0, Math.min(path.length, 20))
  const headSep = Math.max(headProbe.lastIndexOf('\\'), headProbe.lastIndexOf('/'))
  const head = headSep > 3 ? path.slice(0, headSep + 1) : path.slice(0, 16)
  const tailBudget = Math.max(8, maxLength - head.length - 1)
  const tailRaw = path.slice(-tailBudget)
  const tailSep = tailRaw.search(/[\\/]/)
  const tail = tailSep > 0 && tailSep < tailRaw.length - 4 ? tailRaw.slice(tailSep + 1) : tailRaw
  return `${head}…${tail}`
}

type UpdateStatus = 'idle' | 'checking' | 'none' | 'current' | 'available' | 'error' | 'download' | 'install' | 'manual'

/** Props the Settings renderer binds for this section. */
export type AboutSectionProps = PropsRuntime<'settings.section'> & PropsLocale<'settings'>
  & InjectFace<AboutSectionInjected>

/** The existing Desktop update flow, when the host provides its status carrier. */
export type AboutSectionInjected = {
  openDesktopUpdate?: () => void
}

function statusCopy(
  t: AboutSectionProps['t'],
  status: UpdateStatus,
  info: UpdateInfo | null,
  percent: number,
): string {
  if (status === 'checking') return t('about.updateChecking')
  if (status === 'download') return t('about.updateDownloading', { percent: String(percent) })
  if (status === 'install') return t('about.updateInstalling')
  if (status === 'manual') return t('about.updateManualInstall')
  if (info?.openedPage) return t('about.updateOpenedPage')
  if (status === 'none') return t('about.updateNone')
  if (status === 'current') return t('about.updateCurrent', { latest: info?.latest || info?.current || '' })
  if (status === 'available') return t('about.updateAvailable', { latest: info?.latest || '' })
  if (status === 'error') return t('about.updateError', { message: info?.message || '' })
  return ''
}

/** Render the About column: this desktop app, version check, and official Harness. */
export function AboutSection({ t, openDesktopUpdate }: AboutSectionProps): ReactNode {
  const [version, setVersion] = useState('')
  const [homePath, setHomePath] = useState('')
  const [homeError, setHomeError] = useState('')
  const [homeBusy, setHomeBusy] = useState(false)
  const [credentialStorage, setCredentialStorage] = useState<'encrypted' | 'plaintext' | ''>('')
  const [busy, setBusy] = useState(false)
  const [percent, setPercent] = useState(0)
  const [status, setStatus] = useState<UpdateStatus>('idle')
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [route, setRoute] = useState<DownloadRoute>('github')
  const [routeBusy, setRouteBusy] = useState(false)
  const [notice, setNotice] = useState<{ id: number; text: string; success: boolean } | null>(null)
  const noticeId = useRef(0)
  const shell = desktopShell()

  const applyInfo = useCallback((next: UpdateInfo) => {
    setInfo(next)
    if (next.current) setVersion(next.current)
    const nextStatus = next.status
    if (nextStatus === 'none' || nextStatus === 'current' || nextStatus === 'available' || nextStatus === 'error') {
      setStatus(nextStatus)
    }
  }, [])

  const check = useCallback(async () => {
    if (!shell?.checkUpdate) return
    setBusy(true)
    setStatus('checking')
    try {
      const next = await shell.checkUpdate()
      applyInfo(next)
      const nextStatus = next.status
      if (nextStatus === 'none' || nextStatus === 'current' || nextStatus === 'available' || nextStatus === 'error') {
        setNotice({ id: ++noticeId.current, text: statusCopy(t, nextStatus, next, 0), success: nextStatus !== 'error' })
      }
    } catch (error) {
      const next = { status: 'error', message: error instanceof Error ? error.message : String(error) }
      applyInfo(next)
      setNotice({ id: ++noticeId.current, text: statusCopy(t, 'error', next, 0), success: false })
    } finally {
      setBusy(false)
    }
  }, [applyInfo, shell, t])

  const install = useCallback(async () => {
    if (status === 'available' && openDesktopUpdate !== undefined) {
      openDesktopUpdate()
      return
    }
    if (!shell?.installUpdate) return
    setBusy(true)
    setPercent(0)
    setStatus('download')
    setNotice(null)
    try {
      const next = await shell.installUpdate()
      applyInfo(next)
      if (next.cancelled === true) {
        setNotice({ id: ++noticeId.current, text: t('about.updateCancelled'), success: false })
      } else if (next.manualInstall) {
        setStatus('manual')
        setNotice({ id: ++noticeId.current, text: t('about.updateManualInstall'), success: true })
      } else if (next.launched) {
        setStatus('install')
        setNotice({ id: ++noticeId.current, text: t('about.updateInstalling'), success: true })
      } else if (next.openedPage) {
        setNotice({ id: ++noticeId.current, text: t('about.updateOpenedPage'), success: false })
      } else {
        const failed = { ...next, status: 'error', message: next.message || next.code || next.status || '' }
        applyInfo(failed)
        setNotice({ id: ++noticeId.current, text: statusCopy(t, 'error', failed, 0), success: false })
      }
    } catch (error) {
      const next = { status: 'error', message: error instanceof Error ? error.message : String(error) }
      applyInfo(next)
      setNotice({ id: ++noticeId.current, text: statusCopy(t, 'error', next, 0), success: false })
    } finally {
      setBusy(false)
    }
  }, [applyInfo, openDesktopUpdate, shell, status, t])

  const openHome = useCallback(async () => {
    if (!shell?.openDshHome) return
    setHomeError('')
    setHomeBusy(true)
    try {
      const result = await shell.openDshHome()
      if (!result.ok) {
        const message = result.error || 'failed'
        setHomeError(message)
        setNotice({ id: ++noticeId.current, text: t('about.openHomeError', { message }), success: false })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setHomeError(message)
      setNotice({ id: ++noticeId.current, text: t('about.openHomeError', { message }), success: false })
    } finally {
      setHomeBusy(false)
    }
  }, [shell, t])

  // Updates download through the same route the launcher offers; unpicked means GitHub.
  const pickRoute = useCallback(async (next: DownloadRoute) => {
    if (!shell?.saveConfig || next === route) return
    const previous = route
    setRoute(next)
    setRouteBusy(true)
    try {
      const saved = await shell.saveConfig({ downloadRoute: next })
      if (saved.downloadRoute !== next) {
        setRoute(previous)
        setNotice({ id: ++noticeId.current, text: t('feedback.notSaved'), success: false })
        return
      }
    } catch (error) {
      setRoute(previous)
      const message = error instanceof Error ? error.message : String(error)
      setNotice({ id: ++noticeId.current, text: t('feedback.saveError', { message }), success: false })
      return
    } finally {
      setRouteBusy(false)
    }
    void check()
  }, [check, route, shell, t])

  useEffect(() => {
    if (!shell) return undefined
    let cancelled = false
    void shell.getConfig?.().then((config) => {
      if (!cancelled && config.downloadRoute === 'cnb') setRoute('cnb')
      if (!cancelled && config.appVersion) setVersion(config.appVersion)
      if (!cancelled && typeof config.dshHome === 'string') setHomePath(config.dshHome)
      if (!cancelled && (config.credentialStorage === 'encrypted' || config.credentialStorage === 'plaintext')) {
        setCredentialStorage(config.credentialStorage)
      }
    }).catch((caught: unknown) => {
      if (cancelled) return
      const message = caught instanceof Error ? caught.message : String(caught)
      setNotice({ id: ++noticeId.current, text: t('feedback.readError', { message }), success: false })
    })
    // The update center keeps its own schedule and state.
    if (!shell.updateCenter) void check()
    const stop = shell.onUpdateProgress?.((payload) => {
      if (payload.phase === 'download') {
        setStatus('download')
        setPercent(Number(payload.percent) || 0)
      }
      if (payload.phase === 'install') {
        setStatus('install')
        setPercent(100)
      }
    })
    return () => {
      cancelled = true
      stop?.()
    }
  }, [check, shell, t])

  const copyHomePath = useCallback(async () => {
    if (!homePath) return
    const copied = await writeClipboard(homePath)
    setNotice({
      id: ++noticeId.current,
      text: t(copied ? 'about.copyHomeOk' : 'about.copyHomeError'),
      success: copied,
    })
  }, [homePath, t])

  const canInstall = Boolean(shell?.installUpdate || (status === 'available' && openDesktopUpdate)) && !busy && (
    Boolean(info?.assetUrl) || status === 'none' || status === 'available' || status === 'current'
  )
  const clientVersion = process.env.DSH_CLIENT_VERSION
  const hasRuntimeInfo = Boolean(credentialStorage || shell?.openDshHome)

  return (
    <SettingsPage className={css.page}>
      <SettingsPageHeader title={t('about.nav')} />
      <SettingsGroup title={t('about.group.brand')}>
        <div className={css.brandHeader}>
          <div className={css.brandBadge} aria-hidden="true">
            <FishLogo size={24} />
          </div>
          <div className={css.brandText}>
            <div className={css.brandTitleRow}>
              <span className={css.name}>{t('about.app')}</span>
              <Tag tone="neutral">{`v${version || '—'}`}</Tag>
            </div>
            <p className={css.brandMeta}>
              {clientVersion ? `${t('about.appMeta')} · v${clientVersion}` : t('about.appMeta')}
            </p>
          </div>
        </div>
        {shell?.updateCenter ? (
          <UpdateCenterRow center={shell.updateCenter} t={t} />
        ) : shell ? (
          <div className={css.updateBlock}>
            {shell.saveConfig ? (
              <div className={css.route}>
                <span className={css.routeLabel}>{t('about.route')}</span>
                <SettingsSelect
                  align="end"
                  aria-label={t('about.route')}
                  value={route}
                  loading={routeBusy}
                  disabled={busy}
                  options={ROUTES.map(option => ({ id: option.id, label: t(option.label) }))}
                  onChange={(id) => { void pickRoute(id === 'cnb' ? 'cnb' : 'github') }}
                />
              </div>
            ) : null}
            <div className={css.actions}>
              <Button variant="outline" size="sm" disabled={busy} loading={busy && status === 'checking'}
                title={status === 'error' ? statusCopy(t, status, info, percent) : undefined}
                onClick={() => { void check() }}>
                {t('about.checkUpdate')}
              </Button>
              <Button variant="primary" size="sm" shape="pill" disabled={!canInstall} loading={status === 'download' || (busy && status !== 'checking')}
                feedback={status === 'download' ? `${String(percent)}%` : undefined}
                title={status === 'error' ? statusCopy(t, status, info, percent) : undefined}
                onClick={() => { void install() }}>
                {t('about.installUpdate')}
              </Button>
            </div>
          </div>
        ) : (
          <div className={css.updateBlock}>
            <p className={css.meta}>{t('about.desktopOnly')}</p>
          </div>
        )}
      </SettingsGroup>
      {hasRuntimeInfo ? (
        <SettingsGroup title={t('about.group.runtime')}>
          {credentialStorage ? (
            <SettingsRow
              title={t('about.credTitle')}
              description={credentialStorage === 'plaintext' ? t('about.credPlaintextDetail') : undefined}
              control={(
                <span
                  className={css.credStatus}
                  role={credentialStorage === 'plaintext' ? 'status' : undefined}
                  data-dsh-credential-storage={credentialStorage}
                >
                  <Tag tone={credentialStorage === 'encrypted' ? 'success' : 'warning'}>
                    {credentialStorage === 'encrypted' ? t('about.credEncrypted') : t('about.credPlaintext')}
                  </Tag>
                </span>
              )}
            />
          ) : null}
          {shell?.openDshHome ? (
            <SettingsRow
              title={t('about.homeTitle')}
              description={homePath ? (
                <Tooltip label={homePath} side="bottom" maxWidth={480}>
                  <span className={css.homePathWrap}>
                    <span className={css.homePath} title={homePath}>{truncateMiddlePath(homePath)}</span>
                  </span>
                </Tooltip>
              ) : undefined}
              control={(
                <div className={css.rowActions}>
                  {homePath ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<IconCopyOutline16 />}
                      onClick={() => { void copyHomePath() }}
                    >
                      {t('about.copyHome')}
                    </Button>
                  ) : null}
                  <Button
                    variant="outline"
                    size="sm"
                    loading={homeBusy}
                    title={homeError ? t('about.openHomeError', { message: homeError }) : undefined}
                    onClick={() => { void openHome() }}
                  >
                    {t('about.openHome')}
                  </Button>
                </div>
              )}
            />
          ) : null}
        </SettingsGroup>
      ) : null}
      <SettingsGroup title={t('about.group.links')}>
        <a className={css.linkRow} href={info?.releasesUrl || RELEASES_URL} target="_blank" rel="noreferrer noopener">
          <span className={css.linkLabel}>{t('about.releases')}</span>
          <IconRightUpOutline14 className={css.linkIcon} aria-hidden="true" />
        </a>
        <a className={css.linkRow} href={HARNESS_URL} target="_blank" rel="noreferrer noopener">
          <span className={css.linkLabel}>{t('about.harness')}</span>
          <IconRightUpOutline14 className={css.linkIcon} aria-hidden="true" />
        </a>
      </SettingsGroup>
      {notice !== null && <Toast key={notice.id} text={notice.text}
        tone={notice.success ? 'success' : 'error'}
        holdMs={notice.success ? 3000 : null} dismissLabel={t('close')} onDone={() => { setNotice(null) }} />}
    </SettingsPage>
  )
}

export { REPO_URL, RELEASES_URL }
