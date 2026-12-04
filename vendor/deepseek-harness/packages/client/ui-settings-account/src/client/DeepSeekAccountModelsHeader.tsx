/** DeepSeek account sign-in, balance, and Platform billing card mounted in the Models header slot. */
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Button, IconPaperPlaneOutlineRegular, IconRightUpOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import type { SettingsNavigationState } from './DeepSeekAccountGlobalOverlay.tsx'
import type { AccountSnapshot } from './AccountSection.tsx'
import { AccountAvatar } from './AccountAvatar.tsx'
import type { AccountAvatarSnapshot } from './account-avatar.ts'
import { authorizeUrlWithTheme } from './authorize-url.ts'
import type { PlatformPage, PlatformPages } from './platform-pages.ts'
import { SignOutDialog } from './SignOutDialog.tsx'
import { formatWalletAmounts, isAttemptActive, resolveAccountStatusText, selectBonusWallets } from './account-view-helpers.ts'
import css from './DeepSeekAccountModelsHeader.module.css'

/** Host dependencies injected into {@link DeepSeekAccountModelsHeader}. */
export interface DeepSeekAccountModelsHeaderInjected {
  /** Mark an avatar image attempt as failed so stale loads are ignored. */
  avatarFailed: (snapshot: AccountAvatarSnapshot) => void
  /** Desktop-only: show one Platform billing/usage page in the native host view. */
  openPlatformPage?: PlatformPages['open']
  /** Observable account, theme, and settings-navigation snapshots. */
  hooks: {
    /** Account stream snapshot. */
    account: HostObservable<AccountSnapshot>
    /** Theme snapshot for authorize URL palette synchronization. */
    theme: HostObservable<ThemeSnapshot>
    /** Mirrored settings-shell visibility so standalone mounts avoid duplicate refreshes. */
    settingsNavigation: HostObservable<SettingsNavigationState>
  }
  /** Refresh profile, balance, and registered account refresh extensions. */
  refreshAccount: () => Promise<void>
  /** Open the external support questionnaire with current account context. */
  contactUs: () => void
  /** Start a DeepSeek account sign-in attempt. */
  start: () => Promise<void>
  /** Cancel an in-flight DeepSeek sign-in attempt. */
  cancel: (id: SignInAttemptId) => Promise<void>
  /** Query whether active tasks currently depend on the DeepSeek account token. */
  hasRunningAccountTasks: () => Promise<boolean>
  /** Sign out of the DeepSeek account and clear local credentials. */
  signOut: () => Promise<void>
}

/** Composed props for {@link DeepSeekAccountModelsHeader}. */
export type DeepSeekAccountModelsHeaderProps =
  PropsRuntime<'settings.models.header'>
  & PropsLocale<'settings.account'>
  & InjectFace<DeepSeekAccountModelsHeaderInjected>

/**
 * Render the DeepSeek account sign-in prompt or signed-in billing summary at the top of Models settings.
 * @param props - account stream state, Platform host opener, sign-in/sign-out operations, and locale copy.
 * @returns header card mounted inside `settings.models.header`.
 */
export function DeepSeekAccountModelsHeader({
  avatarFailed,
  openPlatformPage,
  useAccount,
  useTheme,
  useSettingsNavigation,
  refreshAccount,
  contactUs,
  start,
  cancel,
  hasRunningAccountTasks,
  signOut,
  t,
}: DeepSeekAccountModelsHeaderProps) {
  const { view: state, details, avatar, failed: streamFailed } = useAccount(value => value)
  const colorScheme = useTheme(snapshot => snapshot.active.colorScheme)
  const settingsNav = useSettingsNavigation(value => value)
  const mountedRefresh = useRef(false)
  useEffect(() => {
    if (mountedRefresh.current) return
    mountedRefresh.current = true
    if (!settingsNav.open) void refreshAccount()
  }, [refreshAccount, settingsNav.open])

  const releasePage = useRef<(() => void) | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [failureVisible, setFailureVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [signOutChecking, setSignOutChecking] = useState(false)
  const [signOutImpact, setSignOutImpact] = useState<boolean | 'unknown'>()

  const profile = details?.profile?.status === 'ready' ? details.profile.value : undefined
  const wallets = details?.balance?.status === 'ready' ? details.balance.value : undefined
  const bonus = selectBonusWallets(details)
  const attempt = state?.attempt
  const activeAttempt = isAttemptActive(attempt) ? attempt : undefined
  const signedInState = state?.status === 'credential-stored' ? state : undefined
  const signedIn = signedInState !== undefined

  useEffect(() => () => {
    releasePage.current?.()
    releasePage.current = undefined
  }, [])
  useEffect(() => {
    if (signedIn) return
    releasePage.current?.()
    releasePage.current = undefined
  }, [signedIn])

  const showPage = (open: PlatformPages['open'], page: PlatformPage): void => {
    releasePage.current?.()
    releasePage.current = open(page, () => { releasePage.current = undefined })
  }

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setFailed(false)
    setFailureVisible(false)
    try {
      await action()
    } catch (_error) {
      // Surface a localized inline failure toast while preserving header availability.
      setFailed(true)
      setFailureVisible(true)
    } finally {
      setBusy(false)
    }
  }

  const requestSignOut = async (): Promise<void> => {
    setSignOutChecking(true)
    try {
      setSignOutImpact(await hasRunningAccountTasks())
    } catch (_error) {
      // Confirm conservatively when task state cannot be queried.
      setSignOutImpact('unknown')
    } finally {
      setSignOutChecking(false)
    }
  }

  const openUsage = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (openPlatformPage !== undefined && signedIn) {
      event.preventDefault()
      showPage(openPlatformPage, 'usage')
    }
  }

  const platformLink = (label: string, className: string | undefined) => (
    <a
      {...className === undefined ? {} : { className }}
      href={state?.links.usageUrl}
      aria-disabled={state === undefined}
      target="_blank"
      rel="noreferrer"
      onClick={openUsage}
    >
      {label}
    </a>
  )

  const statusText = resolveAccountStatusText({
    streamFailed,
    attempt,
    active: activeAttempt !== undefined,
    signedIn,
    details,
    profileContact: profile?.contact,
    t,
  })
  const failureNotice = failed && failureVisible
    ? <Toast tone="error" text={t('failed')} holdMs={null} dismissLabel={t('close')} onDone={() => { setFailureVisible(false) }} />
    : null

  if (signedInState === undefined && activeAttempt === undefined) {
    return (
      <section className={css.card} aria-label={t('deepSeekAccountTitle')}>
        {failureNotice}
        <div className={css.headerRow}>
          <div className={css.signedOutIdentity}>
            <span className={css.title}>{t('deepSeekAccountTitle')}</span>
            <span className={css.hint}>{t('deepSeekAccountSearchBillingHint')}</span>
            {streamFailed || attempt?.phase === 'failed' || attempt?.phase === 'expired'
              ? <span className={css.subtitle} role="status">{statusText}</span>
              : null}
          </div>
          <div className={css.actions}>
            <Button
              variant="outline"
              size="sm"
              shape="pill"
              icon={<IconPaperPlaneOutlineRegular size={14} />}
              onClick={contactUs}
            >
              {t('contactUsSignedOut')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              shape="pill"
              disabled={busy || state === undefined}
              loading={busy}
              onClick={() => { void run(start) }}
            >
              {t('signIn')}
            </Button>
          </div>
        </div>
      </section>
    )
  }

  const primaryWallets = wallets === undefined ? [] : formatWalletAmounts(wallets)
  const bonusAmounts = formatWalletAmounts(bonus.wallets)

  return (
    <section className={css.card} aria-label={t('deepSeekAccountTitle')}>
      {failureNotice}
      <div className={css.headerRow}>
        <div className={css.identity}>
          <span className={css.avatar} data-avatar-status={signedIn ? avatar?.status : undefined}>
            <AccountAvatar avatar={signedIn ? avatar : undefined} avatarFailed={avatarFailed} />
          </span>
          <div className={css.identityCopy}>
            <span className={css.title}>{signedIn ? profile?.name ?? t('signedIn') : t('deepSeekAccountTitle')}</span>
            <span className={css.subtitle} role="status">{statusText}</span>
            <span className={css.hint}>{t('deepSeekAccountSearchBillingHint')}</span>
          </div>
        </div>
        <div className={css.actions}>
          <Button
            variant="outline"
            size="sm"
            shape="pill"
            icon={<IconPaperPlaneOutlineRegular size={14} />}
            onClick={contactUs}
          >
            {signedIn ? t('contactUs') : t('contactUsSignedOut')}
          </Button>
          {activeAttempt !== undefined && (
            <>
              {activeAttempt.authorizeUrl && (
                <a
                  className={css.linkButton}
                  href={authorizeUrlWithTheme(activeAttempt.authorizeUrl, colorScheme)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('open')}
                </a>
              )}
              <Button
                variant="outline"
                size="sm"
                shape="pill"
                disabled={busy || activeAttempt.phase === 'committing'}
                loading={busy}
                onClick={() => { void run(() => cancel(activeAttempt.id)) }}
              >
                {t('cancel')}
              </Button>
            </>
          )}
          {signedInState !== undefined && (
            <>
              <a
                className={css.accountInfo}
                href={new URL('/', signedInState.links.usageUrl).href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('accountInfo')}
                <IconRightUpOutlineRegular size={12} />
              </a>
              <Button
                variant="outline"
                size="sm"
                shape="pill"
                className={css.dangerButton}
                disabled={signOutChecking}
                loading={signOutChecking}
                onClick={() => { void requestSignOut() }}
              >
                {t('signOut')}
              </Button>
            </>
          )}
        </div>
      </div>
      {signedInState !== undefined && (
        <>
          <div className={css.divider} />
          <div className={css.balanceRow}>
            <span>{t('balance')}</span>
            {primaryWallets.length > 0
              ? (
                <span className={css.amount}>
                  {primaryWallets.map(wallet => (
                    <span key={wallet.currency} className={css.amountItem}>{wallet.formatted}</span>
                  ))}
                </span>
              )
              : details?.balance === undefined
                ? <span className={css.unavailable}>{t('loading')}</span>
                : platformLink(t('balanceUnavailable'), css.unavailableLink)}
          </div>
          {bonus.showRow && (
            <>
              <div className={css.divider} />
              <div className={css.balanceRow}>
                <span>{t('bonusBalance')}</span>
                <span className={css.links}>
                  {bonusAmounts.length > 0
                    ? (
                      <span className={css.amount}>
                        {bonusAmounts.map(wallet => (
                          <span key={wallet.currency} className={css.amountItem}>{wallet.formatted}</span>
                        ))}
                      </span>
                    )
                    : details?.balance === undefined
                      ? <span className={css.unavailable}>{t('loading')}</span>
                      : platformLink(t('balanceUnavailable'), css.unavailableLink)}
                </span>
              </div>
            </>
          )}
          <div className={css.divider} />
          <div className={css.balanceRow}>
            <span className={css.secondary}>{t('more')}</span>
            <div className={css.links}>
              {platformLink(t('usage'), css.linkButton)}
              <a
                className={`${css.linkButton} ${css.primary}`}
                href={signedInState.links.topUpUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(event) => {
                  if (openPlatformPage !== undefined) {
                    event.preventDefault()
                    showPage(openPlatformPage, 'top-up')
                  }
                }}
              >
                {t('topUp')}
              </a>
            </div>
          </div>
        </>
      )}
      {signedInState !== undefined && signOutImpact !== undefined && (
        <SignOutDialog running={signOutImpact} signOut={signOut} close={() => { setSignOutImpact(undefined) }} t={t} />
      )}
    </section>
  )
}
