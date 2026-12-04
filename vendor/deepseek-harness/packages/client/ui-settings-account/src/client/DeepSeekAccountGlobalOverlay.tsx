/** Global DeepSeek account runtime overlay: session/model-auth toasts, sign-in dialog, and settings-entry refresh. */
import { useEffect, useRef, useState } from 'react'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
import type { AccountSnapshot } from './AccountSection.tsx'
import { SignInDialog } from './SignInDialog.tsx'

/** Settings shell visibility and requested section mirrored from `settingsNavigation`. */
export interface SettingsNavigationState {
  /** Whether the Settings modal is currently open. */
  readonly open: boolean
  /** Requested settings section identifier, if any. */
  readonly sectionId: string | undefined
}

/** Host dependencies injected into {@link DeepSeekAccountGlobalOverlay}. */
export interface DeepSeekAccountGlobalOverlayInjected {
  /** Subscribe to live credential-expiry notifications. */
  subscribeSessionExpired?: (listener: () => void) => () => void
  /** Subscribe to live model sign-in guidance. */
  subscribeModelSignInRequired?: (listener: () => void) => () => void
  /** Observable account, theme, and mirrored settings-navigation state. */
  hooks: {
    /** Account stream snapshot. */
    account: HostObservable<AccountSnapshot>
    /** Active theme snapshot for synchronized Platform login pages. */
    theme: HostObservable<ThemeSnapshot>
    /** Mirrored settings-shell visibility and active-section state. */
    settingsNavigation: HostObservable<SettingsNavigationState>
  }
  /** Refresh profile, balance, and registered account refresh extensions. */
  refreshAccount: () => Promise<void>
  /** Open the external support questionnaire with current account context. */
  contactUs: () => void
  /** Show or dismiss the global DeepSeek sign-in dialog. */
  showLogin: (visible: boolean) => void
  /** Navigate to API key configuration inside the Models settings section. */
  openApiKeySettings: () => void
  /** Start a DeepSeek account sign-in attempt. */
  start: () => Promise<void>
  /** Cancel an in-flight DeepSeek sign-in attempt. */
  cancel: (id: SignInAttemptId) => Promise<void>
}

/** Composed props for {@link DeepSeekAccountGlobalOverlay}. */
export type DeepSeekAccountGlobalOverlayProps =
  PropsRuntime<'shell.overlay'>
  & PropsLocale<'settings.account'>
  & InjectFace<DeepSeekAccountGlobalOverlayInjected>

/**
 * Render shell-wide DeepSeek account notifications and the login modal independently of the sidebar launcher.
 * @param props - account stream hooks, navigation mirror, toast subscriptions, and sign-in actions.
 * @returns global DeepSeek account toast notifications and sign-in dialog when active.
 */
export function DeepSeekAccountGlobalOverlay({
  subscribeSessionExpired,
  subscribeModelSignInRequired,
  useAccount,
  useTheme,
  useSettingsNavigation,
  refreshAccount,
  contactUs,
  showLogin,
  openApiKeySettings,
  start,
  cancel,
  t,
}: DeepSeekAccountGlobalOverlayProps) {
  const settingsNav = useSettingsNavigation(state => state)
  const wasSettingsOpen = useRef(false)
  const previousSection = useRef<string | undefined>(undefined)
  useEffect(() => {
    const enteredSettings = settingsNav.open && !wasSettingsOpen.current
    const enteredModels = settingsNav.open
      && settingsNav.sectionId === 'models'
      && previousSection.current !== 'models'
    if (enteredSettings || enteredModels) void refreshAccount()
    wasSettingsOpen.current = settingsNav.open
    previousSection.current = settingsNav.open ? settingsNav.sectionId : undefined
  }, [refreshAccount, settingsNav.open, settingsNav.sectionId])
  useEffect(() => {
    const onContactRequest = (): void => { contactUs() }
    window.addEventListener('deepseek-account:contact-us', onContactRequest)
    return () => { window.removeEventListener('deepseek-account:contact-us', onContactRequest) }
  }, [contactUs])

  const account = useAccount(state => state)
  const colorScheme = useTheme(snapshot => snapshot.active.colorScheme)
  const [signInNotice, setSignInNotice] = useState(0)
  useEffect(
    () => subscribeModelSignInRequired?.(() => { setSignInNotice(value => value + 1) }),
    [subscribeModelSignInRequired],
  )
  const [expiryNotice, setExpiryNotice] = useState(false)
  useEffect(
    () => subscribeSessionExpired?.(() => { setExpiryNotice(true) }),
    [subscribeSessionExpired],
  )

  return (
    <>
      {signInNotice > 0 && <Toast key={signInNotice} tone="warning" text={t('modelSignInRequired')} onDone={() => { setSignInNotice(0) }} />}
      {expiryNotice && <Toast tone="warning" text={t('sessionExpired')} onDone={() => { setExpiryNotice(false) }} />}
      {account.loginVisible && !account.onboarding && (
        <SignInDialog
          account={account}
          colorScheme={colorScheme}
          start={start}
          cancel={cancel}
          t={t}
          contactUs={contactUs}
          close={() => { showLogin(false) }}
          useApiKey={() => {
            showLogin(false)
            openApiKeySettings()
          }}
        />
      )}
    </>
  )
}
