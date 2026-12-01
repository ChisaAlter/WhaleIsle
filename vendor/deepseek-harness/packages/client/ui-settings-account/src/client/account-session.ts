/** DeepSeek credential-session predicates shared by account surfaces. */
import type { AccountView, SignInAttemptView } from '@deepseek-ai/dsh-deepseek-account/types'

/** Whether this view is exactly a stored DeepSeek credential session. */
export function hasStoredDeepSeekCredential(
  view: AccountView | undefined,
): view is AccountView & { status: 'credential-stored' } {
  return view?.status === 'credential-stored'
}

function sameAttempt(left: SignInAttemptView | null, right: SignInAttemptView | null): boolean {
  if (left === right) return true
  if (left === null || right === null) return false
  return left.id === right.id && left.phase === right.phase && left.authorizeUrl === right.authorizeUrl
    && left.expiresAt === right.expiresAt && left.errorCode === right.errorCode
}

/** Whether two safe account projections carry the same user-visible facts. */
export function sameAccountView(left: AccountView | undefined, right: AccountView | undefined): boolean {
  if (left === right) return true
  if (left === undefined || right === undefined) return false
  return left.status === right.status && left.links.usageUrl === right.links.usageUrl
    && left.links.topUpUrl === right.links.topUpUrl && sameAttempt(left.attempt, right.attempt)
}
