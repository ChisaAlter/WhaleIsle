// @vitest-environment jsdom
/** Global DeepSeek runtime overlay: sign-in modal, session/model-auth toasts, and Settings/Models entry refresh. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import { DEFAULT_FONT_SIZES, DEFAULT_THEME_SETTINGS } from '@deepseek-ai/dsh-client-ui-theme/src/theme-settings.ts'
import type { AccountSnapshot } from '../src/client/AccountSection.tsx'
import {
  DeepSeekAccountGlobalOverlay,
  type DeepSeekAccountGlobalOverlayProps,
  type SettingsNavigationState,
} from '../src/client/DeepSeekAccountGlobalOverlay.tsx'
import { en, type AccountKey } from '../src/client/locales.ts'

afterEach(() => { cleanup() })

const themeOf = (colorScheme: 'light' | 'dark'): ThemeSnapshot => ({
  ...DEFAULT_THEME_SETTINGS,
  fontSizes: DEFAULT_FONT_SIZES,
  fontFamilies: { text: '', code: '', terminal: '' },
  preference: colorScheme,
  active: { id: colorScheme, colorScheme, tokens: {} },
  themes: [],
  revision: 0,
  families: [],
})

const signedOutView: AccountView = {
  status: 'signed-out',
  attempt: null,
  links: { usageUrl: 'http://localhost:8081/usage', topUpUrl: 'http://localhost:8081/top_up' },
}

function makeOverlayProps(
  account: AccountSnapshot,
  navigation: SettingsNavigationState,
  overrides: Partial<DeepSeekAccountGlobalOverlayProps> = {},
): DeepSeekAccountGlobalOverlayProps {
  const light = themeOf('light')
  return {
    ...({} as GlobalStandardProps),
    t: key => key in en ? en[key as AccountKey] : key,
    useAccount: selector => selector(account),
    useTheme: selector => selector(light),
    useSettingsNavigation: selector => selector(navigation),
    refreshAccount: vi.fn(async () => undefined),
    contactUs: vi.fn(),
    showLogin: vi.fn(),
    openApiKeySettings: vi.fn(),
    start: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    ...overrides,
  }
}

it('refreshes account state once on Settings entry and again only when switching into Models', () => {
  const refreshAccount = vi.fn(async () => undefined)
  const snapshot: AccountSnapshot = { view: signedOutView, details: undefined, avatar: undefined, failed: false, loginVisible: false }
  const view = render(
    <DeepSeekAccountGlobalOverlay
      {...makeOverlayProps(snapshot, { open: false, sectionId: undefined }, { refreshAccount })}
    />,
  )
  expect(refreshAccount).not.toHaveBeenCalled()

  // Entering Settings triggers one refresh; re-renders inside the same section do not.
  view.rerender(<DeepSeekAccountGlobalOverlay {...makeOverlayProps(snapshot, { open: true, sectionId: 'general' }, { refreshAccount })} />)
  expect(refreshAccount).toHaveBeenCalledOnce()
  view.rerender(<DeepSeekAccountGlobalOverlay {...makeOverlayProps(snapshot, { open: true, sectionId: 'general' }, { refreshAccount })} />)
  expect(refreshAccount).toHaveBeenCalledOnce()

  // Navigating into Models triggers a fresh balance read once; staying in Models does not repeat it.
  view.rerender(<DeepSeekAccountGlobalOverlay {...makeOverlayProps(snapshot, { open: true, sectionId: 'models' }, { refreshAccount })} />)
  expect(refreshAccount).toHaveBeenCalledTimes(2)
  view.rerender(<DeepSeekAccountGlobalOverlay {...makeOverlayProps(snapshot, { open: true, sectionId: 'models' }, { refreshAccount })} />)
  expect(refreshAccount).toHaveBeenCalledTimes(2)

  // Closing and reopening directly to Models invokes refresh once for that entry.
  view.rerender(<DeepSeekAccountGlobalOverlay {...makeOverlayProps(snapshot, { open: false, sectionId: undefined }, { refreshAccount })} />)
  view.rerender(<DeepSeekAccountGlobalOverlay {...makeOverlayProps(snapshot, { open: true, sectionId: 'models' }, { refreshAccount })} />)
  expect(refreshAccount).toHaveBeenCalledTimes(3)
})

it('renders session-expired and model-sign-in-required toasts independently of Settings visibility', () => {
  let onSessionExpired: (() => void) | undefined
  let onModelRequired: (() => void) | undefined
  const snapshot: AccountSnapshot = { view: signedOutView, details: undefined, avatar: undefined, failed: false, loginVisible: false }

  render(
    <DeepSeekAccountGlobalOverlay
      {...makeOverlayProps(snapshot, { open: false, sectionId: undefined }, {
        subscribeSessionExpired: (listener) => {
          onSessionExpired = listener
          return () => { onSessionExpired = undefined }
        },
        subscribeModelSignInRequired: (listener) => {
          onModelRequired = listener
          return () => { onModelRequired = undefined }
        },
      })}
    />,
  )

  act(() => { onModelRequired?.() })
  expect(screen.getByRole('alert').textContent).toBe(en.modelSignInRequired)

  act(() => { onSessionExpired?.() })
  expect(screen.getAllByRole('alert').map(node => node.textContent)).toEqual([
    en.modelSignInRequired,
    en.sessionExpired,
  ])
})

it('renders SignInDialog when loginVisible outside onboarding and wires feedback and API key actions', () => {
  const showLogin = vi.fn()
  const openApiKeySettings = vi.fn()
  const contactUs = vi.fn()
  const snapshot: AccountSnapshot = {
    view: signedOutView,
    details: undefined,
    avatar: undefined,
    failed: false,
    loginVisible: true,
    onboarding: false,
  }

  const view = render(
    <DeepSeekAccountGlobalOverlay
      {...makeOverlayProps(snapshot, { open: false, sectionId: undefined }, { showLogin, openApiKeySettings, contactUs })}
    />,
  )

  fireEvent.click(screen.getByRole('button', { name: en.contactUsSignedOut }))
  expect(contactUs).toHaveBeenCalledOnce()

  act(() => { window.dispatchEvent(new CustomEvent('deepseek-account:contact-us')) })
  expect(contactUs).toHaveBeenCalledTimes(2)

  fireEvent.click(screen.getByRole('button', { name: en.addApiKey }))
  expect(showLogin).toHaveBeenCalledWith(false)
  expect(openApiKeySettings).toHaveBeenCalledOnce()

  // Yield dialog ownership while onboarding owns the login dialog.
  view.rerender(
    <DeepSeekAccountGlobalOverlay
      {...makeOverlayProps(
        { ...snapshot, onboarding: true },
        { open: false, sectionId: undefined },
        { showLogin, openApiKeySettings, contactUs },
      )}
    />,
  )
  expect(screen.queryByRole('dialog')).toBeNull()
})
