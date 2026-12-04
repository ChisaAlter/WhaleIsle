'use strict';

/**
 * Wave 5 upstream fork markers for dual-account UI decoupling and Models page extension slots.
 * @type {Array<{ file: string, includes?: string[], excludes?: string[] }>}
 */
const WAVE5_FORK_FILE_MARKERS = [
  // Models page list extension slots (`settings.models.header` & `settings.models.provider-card.extras`).
  {
    file: 'packages/client/ui-settings-models/src/client/slot-contract.ts',
    includes: [
      "'settings.models.header': { kind: 'list'; scope: 'root'; owner: ModelsHeaderOwnerProps }",
      "'settings.models.provider-card.extras': { kind: 'list'; scope: 'root'; owner: ProviderCardExtrasOwnerProps }",
      'export interface ModelsHeaderOwnerProps',
      'oauthConfigured?: boolean',
    ],
  },
  {
    file: 'packages/client/ui-settings-models/src/client/index.ts',
    includes: [
      'ModelsHeaderOwnerProps',
      "'settings.models.header': { kind: 'list', scope: 'root' }",
      "'settings.models.provider-card.extras': { kind: 'list', scope: 'root' }",
    ],
  },
  {
    file: 'packages/client/ui-settings-models/src/client/ProviderOAuthControl.tsx',
    includes: ['extras?: ReactNode', '{extras}'],
  },
  {
    file: 'packages/client/ui-settings-models/src/client/ModelsSection.tsx',
    includes: [
      "'settings.models.header'",
      "'settings.models.provider-card.extras'",
      'providerCardOwnerProps',
      'renderProviderCardSeats',
    ],
  },
  {
    file: 'packages/client/ui-settings-models/tests/apply.client.spec.ts',
    includes: [
      "expect(before.slots.spec('settings.models.header')).toMatchObject({ kind: 'list', scope: 'root' })",
      "expect(before.slots.spec('settings.models.provider-card.extras')).toMatchObject({ kind: 'list', scope: 'root' })",
    ],
  },
  {
    file: 'packages/client/ui-settings-models/tests/components.client.spec.tsx',
    includes: ["call[0] === 'settings.models.header'", "call[0] === 'settings.models.provider-card.extras'"],
  },
  {
    file: 'packages/client/ui-settings-models/tests/provider-oauth.client.spec.tsx',
    includes: ['models-header-slot', 'provider-extras-slot'],
  },
  // DeepSeek Account decoupling: yield `settings.launcher`, `settings.notice`, and `settings.section('account')`; mount runtime overlay & Models header.
  {
    file: 'packages/client/ui-settings-account/src/client/locales.ts',
    includes: [
      "deepSeekAccountTitle: 'DeepSeek Account'",
      "deepSeekAccountTitle: 'DeepSeek 账号'",
      "deepSeekAccountSearchBillingHint: '同时用于内置 DeepSeek 搜索与网页抓取计费'",
    ],
  },
  {
    file: 'packages/client/ui-settings-account/src/client/account-view-helpers.ts',
    includes: ['isAttemptActive', 'selectBonusWallets', 'formatWalletAmounts', 'resolveAccountStatusText'],
  },
  {
    file: 'packages/client/ui-settings-account/src/client/SignInDialog.tsx',
    includes: ['contactUs?: () => void', 'onClick={contactUs}'],
  },
  {
    file: 'packages/client/ui-settings-account/src/client/SignInDialog.module.css',
    includes: ['.contactButton'],
  },
  {
    file: 'packages/client/ui-settings-account/src/client/DeepSeekAccountGlobalOverlay.tsx',
    includes: [
      'export function DeepSeekAccountGlobalOverlay',
      'SettingsNavigationState',
      'useSettingsNavigation',
      'modelSignInRequired',
      'sessionExpired',
      '<SignInDialog',
      'contactUs={contactUs}',
      'deepseek-account:contact-us',
      'openApiKeySettings',
    ],
  },
  {
    file: 'packages/client/ui-settings-account/src/client/DeepSeekAccountModelsHeader.tsx',
    includes: [
      'export function DeepSeekAccountModelsHeader',
      'deepSeekAccountTitle',
      'deepSeekAccountSearchBillingHint',
      'contactUs: () => void',
      'onClick={contactUs}',
      'openPlatformPage',
      '<SignOutDialog',
      'hasRunningAccountTasks',
    ],
  },
  {
    file: 'packages/client/ui-settings-account/src/client/DeepSeekAccountModelsHeader.module.css',
    includes: ['.signedOutIdentity', '.balanceRow', '.amountItem', '.dangerButton:not(:disabled)'],
  },
  {
    file: 'packages/client/ui-settings-account/src/client/index.ts',
    includes: [
      "id: 'deepseek-account.runtime'",
      "id: 'deepseek-account'",
      "'settings.models.header'",
      'contactUs: operations.contactUs',
      'bindSettingsNavigation',
    ],
    excludes: [
      "inject('settings.launcher'",
      "inject('settings.notice'",
      "id: 'account', order: -10",
      'shell?.openExternal',
      'settings.launcher.action',
    ],
  },
  {
    file: 'packages/client/ui-settings-account/tests/apply.client.spec.ts',
    includes: [
      'deepseek-account.runtime',
      'does not invoke shell.openExternal from the renderer when Desktop main owns browser authorization',
    ],
  },
  {
    file: 'packages/client/ui-settings-account/tests/access-revocation.client.spec.ts',
    includes: [
      "'shell.overlay', 'settings.models.header', 'shell.quota-notice', 'settings.models.sign-in'",
      'legacySurfaces()',
    ],
  },
  {
    file: 'packages/client/ui-settings-account/tests/global-overlay.client.spec.tsx',
    includes: [
      'DeepSeekAccountGlobalOverlay',
      'renders SignInDialog when loginVisible outside onboarding and wires feedback and API key actions',
    ],
  },
  {
    file: 'packages/client/ui-settings-account/tests/models-header.client.spec.tsx',
    includes: ['DeepSeekAccountModelsHeader', 'zh.deepSeekAccountSearchBillingHint', 'zh.contactUsSignedOut'],
  },
  // Cross-package contract tests updated because ui-settings-account yields `settings.launcher` and `settings.section('account')`.
  {
    file: 'packages/client/ui-settings-general/src/client/shell-contract.ts',
    includes: ['launcherOccupied: HostObservable<boolean>'],
  },
  {
    file: 'packages/client/ui-settings-general/src/client/index.ts',
    includes: ["launcherOccupied: {", "ctx.slots.entries('settings.launcher').length > 0"],
  },
  {
    file: 'packages/client/ui-settings-general/src/client/SettingsRoot.tsx',
    includes: ['useLauncherOccupied', 'const showLauncher = hasLauncher && launcher != null'],
  },
  {
    file: 'packages/client/ui-settings-general/tests/section-icon.client.spec.tsx',
    includes: ["screen.getByRole('button', { name: 'Settings' })"],
    excludes: ["screen.getByRole('button', { name: 'Account menu' })"],
  },
  {
    file: 'packages/client/ui-settings-general/tests/settings-root.client.spec.tsx',
    includes: ['useLauncherOccupied', 'emptyLauncherSlot'],
  },
  {
    file: 'packages/client/ui-settings-general/tests/shell.client.spec.ts',
    includes: [
      'leaves settings.section account free on account/watch and projects an explicit account section first',
      "{ name: 'settings.section', id: 'account', order: -10, label: 'Account' }",
      'tracks settings.launcher occupancy reactively via launcherOccupied hook',
    ],
  },
  {
    file: 'packages/client/ui-account-notifications/tests/apply.client.spec.ts',
    includes: [
      "entries('settings.models.sign-in')",
      '@deepseek-ai/test-notice-host',
      "'settings.launcher.notifications'",
    ],
  },
  // Connection dynamic __DSH_TRANSPORT__ proxy for cloud multiplexer hot-reconnect.
  {
    file: 'packages/client/connection/src/client/index.ts',
    includes: [
      'function createDynamicConnectionRpc',
      'const explicitTransport = options.transport',
      'openConnectionWebSocket(path, current?.createWebSocket, current?.streamBaseUrl)',
    ],
  },
  {
    file: 'packages/client/connection/tests/client-apply.client.spec.ts',
    includes: [
      'dynamically tracks __DSH_TRANSPORT__ changes across reconnect() and preserves explicit transport',
    ],
  },
  // Gateway RemoteStreamMuxClient suspend/restart & workspace-controller generation-change restart for Bug 8.
  {
    file: 'packages/api/gateway/src/client/stream-client.ts',
    includes: [
      'get active(): boolean',
      'suspend(): void',
      "'api gateway: Remote stream carrier suspended'",
    ],
  },
  {
    file: 'packages/api/gateway/src/client/index.ts',
    includes: [
      'if (this.streams.active) this.streams.reconnect()',
      'else this.streams.start()',
      'this.streams.suspend()',
    ],
  },
  {
    file: 'packages/api/gateway/tests/gateway.client.spec.ts',
    includes: [
      'suspends and restarts RemoteStreamMuxClient cleanly when rpc.open hot-switches across reconnects',
      'suspends active and candidate sockets with carrier error without restarting maintain',
    ],
  },
  {
    file: 'packages/api/workspace-controller/src/client/index.ts',
    includes: [
      'workspace-controller.client.generation',
      'control.restart()',
    ],
  },
  {
    file: 'packages/api/workspace-controller/tests/transport.client.spec.ts',
    includes: [
      'restarts workspace/follow and applies the replacement baseline on new Connection generation',
    ],
  },
  // Cold-startup profile resolution fast paths: native realpath, memoized traversal, zero-cost relocate bypass.
  {
    file: 'packages/boot/app-boot/src/profile-resolution/resolver.ts',
    includes: [
      "import { realModuleDirectory } from './legacy-links.ts'",
      'function prefixesFrom(path: string, canonical: string)',
      'hasMovedDirectories(): boolean',
      "if (!router.hasMovedDirectories() || !result.url.startsWith('file:')) return result",
      'if (!router.hasMovedDirectories() || !isAbsolute(filename)) return filename',
    ],
  },
  {
    file: 'packages/boot/app-boot/src/profile.ts',
    includes: [
      'interface ResolutionTraversalCache',
      'function createResolutionTraversalCache()',
      'function cachedRealModuleDirectory(',
      'function searchPathsForAnchor(',
    ],
  },
  // UI hot-path performance: narrow ConversationContent input subscriptions, skip chat-flow MutationObserver wakes,
  // cache latest user/steering row per ChatSnapshot, and cache trail canvas geometry across pointer moves.
  {
    file: 'packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx',
    includes: [
      'function isChatFlowBoundary(el: Element): boolean',
      'function observeNonFlowTree(observer: MutationObserver, el: Element, seat: HTMLElement): void',
      'const ComposerInputDock = memo(function ComposerInputDock',
      'const hasMultilineOrAttachment = useInput(',
      'const hasEditSession = useInput(s => s.edit != null) === true',
      '<ComposerInputDock session={session} useInput={useInput} renderSlot={renderSlot} />',
    ],
  },
  {
    file: 'packages/client/ui-chat/src/client/chat/MessageItem.tsx',
    includes: [
      'const latestUserRowKeyCache = new WeakMap<ChatSnapshot, string | null>()',
      'function latestUserRowKey(snapshot: ChatSnapshot): string | null',
      'const latestKey = latestUserRowKey(snapshot)',
    ],
  },
  {
    file: 'packages/client/ui-theme/src/cursor-fx.ts',
    includes: [
      'const markGeometryDirty = (): void => {',
      'function syncGeometry(): void',
      'const cols = Math.max(1, Math.ceil(cssWidth / cellPx))',
      'resizeObserver?.disconnect()',
    ],
  },
];

module.exports = { WAVE5_FORK_FILE_MARKERS };
