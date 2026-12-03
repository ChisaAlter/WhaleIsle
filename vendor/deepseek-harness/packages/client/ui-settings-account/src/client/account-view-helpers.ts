/** Pure formatting and view-state helpers shared between DeepSeek account views. */
import { Big } from 'big.js'
import type { AccountDetails, AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import { formatBalance } from './formatBalance.ts'
import type { AccountKey } from './locales.ts'

/** Formatted wallet balance entry ready to render. */
export interface FormattedWalletAmount {
  /** Currency code identifying the wallet row. */
  readonly currency: string
  /** Currency-prefixed balance string. */
  readonly formatted: string
}

/**
 * Determine whether an account sign-in attempt is actively progressing.
 * @param attempt - current attempt snapshot, if any.
 * @returns true while initialization, browser handoff, exchange, or commit is active.
 */
export function isAttemptActive(attempt: AccountView['attempt'] | undefined): attempt is NonNullable<AccountView['attempt']> {
  return attempt !== null && attempt !== undefined
    && ['initializing', 'waiting-browser', 'exchanging', 'committing'].includes(attempt.phase)
}

type ReadyAccountBalance = Extract<NonNullable<AccountDetails['balance']>, { status: 'ready' }>

/**
 * Derive positive granted-balance wallets to display alongside the primary balance.
 * @param details - latest loaded account details, if available.
 * @returns non-zero bonus wallets and whether the bonus row should render.
 */
export function selectBonusWallets(details: Partial<AccountDetails> | undefined): {
  readonly wallets: readonly ReadyAccountBalance['bonusWallets'][number][]
  readonly showRow: boolean
} {
  const wallets = details?.balance?.status === 'ready'
    ? details.balance.bonusWallets.filter(wallet => new Big(wallet.balance).gt(0))
    : []
  return {
    wallets,
    showRow: details?.balance?.status !== 'ready' || wallets.length > 0,
  }
}

/**
 * Format account wallet balances with currency symbols.
 * @param wallets - wallets returned by the account balance query.
 * @returns formatted wallet entries preserving wallet currency keys.
 */
export function formatWalletAmounts(
  wallets: readonly { readonly currency: string; readonly balance: string }[],
): FormattedWalletAmount[] {
  return wallets.map(wallet => ({
    currency: wallet.currency,
    formatted: formatBalance(wallet.balance, wallet.currency === 'CNY' ? '¥' : '$'),
  }))
}

/**
 * Resolve the concise localized status line for an account view.
 * @param options - current stream state, attempt, profile, and copy accessor.
 * @returns localized status description for screen readers and identity subtitle.
 */
export function resolveAccountStatusText({
  streamFailed,
  attempt,
  active,
  signedIn,
  details,
  profileContact,
  t,
}: {
  streamFailed: boolean
  attempt: AccountView['attempt'] | undefined
  active: boolean
  signedIn: boolean
  details: Partial<AccountDetails> | undefined
  profileContact: string | null | undefined
  t: (key: AccountKey) => string
}): string {
  if (streamFailed || attempt?.phase === 'failed') return t('failed')
  if (attempt?.phase === 'expired') return t('expired')
  if (active && attempt !== null && attempt !== undefined) {
    return t(attempt.phase === 'initializing' ? 'initializing' : attempt.phase === 'waiting-browser' ? 'waiting' : 'completing')
  }
  if (!signedIn) return t('signInDescription')
  return profileContact ?? t(details?.profile === undefined ? 'loading' : 'profileUnavailable')
}
