// @vitest-environment jsdom
/** DeepSeek account Models header: signed-out search billing prompt, signed-in balance, embedded Platform host, and sign-out confirmation. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { AccountDetails, AccountUserId, AccountView, SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import { DEFAULT_FONT_SIZES, DEFAULT_THEME_SETTINGS } from '@deepseek-ai/dsh-client-ui-theme/src/theme-settings.ts'
import type { AccountSnapshot } from '../src/client/AccountSection.tsx'
import {
  DeepSeekAccountModelsHeader,
  type DeepSeekAccountModelsHeaderProps,
} from '../src/client/DeepSeekAccountModelsHeader.tsx'
import type { SettingsNavigationState } from '../src/client/DeepSeekAccountGlobalOverlay.tsx'
import { en, zh, type AccountKey } from '../src/client/locales.ts'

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

const links = { usageUrl: 'https://platform.deepseek.com/usage', topUpUrl: 'https://platform.deepseek.com/top_up' }

function makeHeaderProps(
  account: AccountSnapshot,
  overrides: Partial<DeepSeekAccountModelsHeaderProps> & {
    navigation?: SettingsNavigationState
    dictionary?: Record<AccountKey, string>
  } = {},
): DeepSeekAccountModelsHeaderProps {
  const { navigation = { open: true, sectionId: 'models' }, dictionary = en, ...rest } = overrides
  const light = themeOf('light')
  return {
    ...({} as GlobalStandardProps),
    t: (key: AccountKey) => dictionary[key],
    avatarFailed: vi.fn(),
    useAccount: selector => selector(account),
    useTheme: selector => selector(light),
    useSettingsNavigation: selector => selector(navigation),
    refreshAccount: vi.fn(async () => undefined),
    contactUs: vi.fn(),
    start: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    hasRunningAccountTasks: vi.fn(async () => false),
    signOut: vi.fn(async () => undefined),
    ...rest,
  }
}

it('shows signed-out DeepSeek account title, built-in search/fetch billing hint, contact action, and triggers sign-in', () => {
  const start = vi.fn(async () => undefined)
  const contactUs = vi.fn()
  const snapshot: AccountSnapshot = {
    view: { status: 'signed-out', attempt: null, links },
    details: undefined,
    avatar: undefined,
    failed: false,
  }

  render(<DeepSeekAccountModelsHeader {...makeHeaderProps(snapshot, { dictionary: zh, start, contactUs })} />)

  expect(screen.getByRole('region', { name: zh.deepSeekAccountTitle })).toBeTruthy()
  expect(screen.getByText(zh.deepSeekAccountSearchBillingHint)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: zh.contactUsSignedOut }))
  expect(contactUs).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: zh.signIn }))
  expect(start).toHaveBeenCalledOnce()
})

it('shows active sign-in open and cancel controls while authorization is waiting for browser completion', () => {
  const cancel = vi.fn(async () => undefined)
  const id = 'attempt-1' as SignInAttemptId
  const snapshot: AccountSnapshot = {
    view: {
      status: 'signed-out',
      attempt: { id, phase: 'waiting-browser', authorizeUrl: 'https://platform.deepseek.com/dsh/authorize?state=1' },
      links,
    },
    details: undefined,
    avatar: undefined,
    failed: false,
  }

  render(<DeepSeekAccountModelsHeader {...makeHeaderProps(snapshot, { cancel })} />)

  expect(screen.getByRole('link', { name: en.open }).getAttribute('href'))
    .toBe('https://platform.deepseek.com/dsh/authorize?state=1&theme=light')
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  expect(cancel).toHaveBeenCalledWith(id)
})

it('renders profile, balance, positive bonus wallet, embedded Platform links, and SignOutDialog confirmation when signed in', async () => {
  const details: Partial<AccountDetails> = {
    profile: { status: 'ready', value: { id: 'u1' as AccountUserId, name: 'Ada', contact: 'ada@example.test' } },
    balance: {
      status: 'ready',
      value: [{ currency: 'CNY', balance: '18.50' }],
      bonusWallets: [{ currency: 'CNY', balance: '5.00' }, { currency: 'USD', balance: '0' }],
    },
  }
  const snapshot: AccountSnapshot = {
    view: { status: 'credential-stored', attempt: null, links },
    details,
    avatar: { status: 'ready', url: 'https://cdn.example.test/ada.png' },
    failed: false,
  }
  const openPlatformPage = vi.fn(() => () => undefined)
  const contactUs = vi.fn()
  const hasRunningAccountTasks = vi.fn(async () => true)
  const signOut = vi.fn(async () => undefined)

  render(
    <DeepSeekAccountModelsHeader
      {...makeHeaderProps(snapshot, {
        openPlatformPage,
        contactUs,
        hasRunningAccountTasks,
        signOut,
        navigation: { open: false, sectionId: undefined },
      })}
    />,
  )

  expect(screen.getByText('Ada')).toBeTruthy()
  expect(screen.getByText('ada@example.test')).toBeTruthy()
  expect(screen.getByText('¥18.50')).toBeTruthy()
  expect(screen.getByText('¥5.00')).toBeTruthy()
  expect(screen.queryByText('$0.00')).toBeNull()
  expect(screen.getByRole('link', { name: en.accountInfo }).getAttribute('href')).toBe('https://platform.deepseek.com/')

  fireEvent.click(screen.getByRole('button', { name: en.contactUs }))
  expect(contactUs).toHaveBeenCalledOnce()

  fireEvent.click(screen.getByRole('link', { name: en.usage }))
  fireEvent.click(screen.getByRole('link', { name: en.topUp }))
  expect(openPlatformPage).toHaveBeenNthCalledWith(1, 'usage', expect.any(Function))
  expect(openPlatformPage).toHaveBeenNthCalledWith(2, 'top-up', expect.any(Function))

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: en.signOut }))
  })
  expect(hasRunningAccountTasks).toHaveBeenCalledOnce()
  expect(screen.getByText(en.signOutRunningDescription)).toBeTruthy()

  await act(async () => {
    const buttons = screen.getAllByRole('button', { name: en.signOut })
    fireEvent.click(buttons.at(-1)!)
  })
  expect(signOut).toHaveBeenCalledOnce()
})
