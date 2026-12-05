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
  // Settings UI overhaul & desktop polish markers.
  {
    file: 'packages/client/ui-primitives/src/Switch.module.css',
    includes: [
      ".switch[aria-checked='true'] {\n  background: var(--dsw-alias-switch-track-checked);\n}",
      '.input:checked + .track {\n  background: var(--dsw-alias-switch-track-checked);\n}',
    ],
    excludes: [
      ".switch[aria-checked='true'] {\n  background: var(--dsw-alias-state-business-primary);",
      '.input:checked + .track {\n  background: var(--dsw-alias-state-business-primary);',
      ".switch[aria-checked='true'] {\n  background: var(--dsw-alias-brand-primary);",
      '.input:checked + .track {\n  background: var(--dsw-alias-brand-primary);',
      ".switch[aria-checked='true'] {\n  background: var(--dsw-alias-label-primary);",
      '.input:checked + .track {\n  background: var(--dsw-alias-label-primary);',
    ],
  },
  {
    file: 'packages/client/ui-primitives/tests/switch.client.spec.tsx',
    includes: [
      'uses monochrome switch-track-checked and switch-thumb-checked colors across both switch forms',
      'dsw-alias-switch-track-checked',
      'dsw-alias-switch-thumb-checked',
      '--(dsw-alias-state-business-primary|dsw-alias-brand-primary|dsw-alias-label-primary)',
    ],
  },
  {
    file: 'packages/client/ui-theme/src/derive.ts',
    includes: [
      "'--dsw-alias-label-primary-foreground': onPrimary",
      "'--dsw-alias-button-primary-fill': neutralControlFill",
      "'--dsw-alias-button-primary-hover': primaryHover",
      "'--dsw-alias-switch-track-checked': neutralControlFill",
      "'--dsw-alias-switch-thumb-checked': neutralControlFg",
      "tokens['--dsw-alias-button-primary-fill'] = neutralControlFill",
      "tokens['--dsw-alias-switch-track-checked'] = neutralControlFill",
    ],
    excludes: [
      "'--dsw-alias-button-primary-fill': seeds.accent",
      "'--dsw-alias-button-primary-hover': accentHover",
    ],
  },
  {
    file: 'packages/client/ui-theme/src/styles/design-platform.css',
    includes: [
      '--dsw-alias-switch-thumb-checked: var(--dsw-static-neutral-00);',
      '--dsw-alias-switch-track-checked: var(--dsw-static-neutral-bluish-1000);',
      '--dsw-alias-switch-thumb-checked: var(--dsw-static-neutral-bluish-1000);',
      '--dsw-alias-switch-track-checked: var(--dsw-static-neutral-100);',
    ],
  },
  {
    file: 'packages/client/ui-theme/src/boot-theme.ts',
    includes: ['deriveThemeTokens(family[mode], mode)'],
  },
  {
    file: 'packages/client/ui-theme/src/client/index.ts',
    includes: ['deriveThemeTokens(family[mode], mode)'],
  },
  {
    file: 'packages/client/ui-theme/src/client/ThemeLibrary.tsx',
    includes: ['BUILTIN_FAMILY_NAME_KEYS', 'formatThemeFamilyName'],
  },
  {
    file: 'packages/client/ui-theme/src/client/ThemeEditor.tsx',
    includes: ['foregroundModalSurfaces', 'observeComposition', "event.key !== 'Escape'", 'event.stopImmediatePropagation?.()'],
  },
  {
    file: 'packages/client/ui-theme/src/client/WallpaperSources.tsx',
    includes: ['const showKind = kind.trim().toLowerCase() !== source.name.trim().toLowerCase()', '{showKind ? <span className={css.sourceKind}>{kind}</span> : null}'],
  },
  {
    file: 'packages/client/ui-theme/tests/derive.client.spec.ts',
    includes: [
      "expect(tokens['--dsw-alias-button-primary-fill']).toBe('#0f1115')",
      "expect(tokens['--dsw-alias-label-primary-foreground']).toBe('#ffffff')",
    ],
  },
  {
    file: 'packages/client/ui-theme/tests/appearance-section.client.spec.tsx',
    includes: [
      'closes ThemeEditor on Escape without closing the enclosing Modal and clears preview',
      'localizes built-in theme names in English while keeping Chinese defaults',
    ],
    excludes: ["'高级 token'"],
  },
  {
    file: 'packages/client/ui-plugin-manager/src/client/locales.ts',
    includes: ['将关闭当前设置并切换到插件页面', 'closes Settings and switches to the Plugins page'],
    excludes: ['不会再自动关闭当前设置窗口', 'without closing Settings automatically'],
  },
  {
    file: 'packages/client/ui-plugin-manager/tests/settings-link.client.spec.tsx',
    includes: ['closes Settings'],
  },
  {
    file: 'packages/client/ui-settings-market/src/client/MarketSection.tsx',
    includes: ['catalogReady', 'loadingCard', 'errorCard'],
  },
  {
    file: 'packages/client/ui-settings-market/src/client/MarketSection.module.css',
    includes: ['.loadingCard', '.errorCard'],
  },
  {
    file: 'packages/client/ui-settings-market/tests/market-section.client.spec.tsx',
    includes: ['shows a loading card initially and a retry-able error card when the catalog cannot load', 'expect(within(alert).getByText(en.loadError)).toBeTruthy()'],
  },
  {
    file: 'packages/client/ui-settings-skills/src/client/locales.ts',
    includes: ['Wisle 技能目录', 'Wisle skills directory'],
    excludes: ['DSH 技能目录', 'DSH skills directory'],
  },
  {
    file: 'packages/client/ui-settings-skills/src/client/SkillsSection.module.css',
    includes: ['.actionSpacer'],
  },
  {
    file: 'packages/client/ui-settings-skills/tests/skills-section.client.spec.tsx',
    includes: [
      'shows the error card without a duplicate toast on a failed first load and retries from it',
      "expect(readOnlyRow.lastElementChild?.lastElementChild?.getAttribute('aria-hidden')).toBe('true')",
    ],
  },
  {
    file: 'packages/client/ui-settings-mcp/src/client/locales.ts',
    includes: ['errorSeparator', '内置 MCP', 'Built-in MCP'],
    excludes: ['$DSH_HOME/mcp-servers.yaml', '组成配置条目只读', '受管文档', 'mcp-client'],
  },
  {
    file: 'packages/client/ui-settings-mcp/src/client/McpSection.module.css',
    includes: ['.dangerAction', '.editorModal'],
  },
  {
    file: 'packages/client/ui-settings-mcp/tests/mcp-section.client.spec.tsx',
    includes: ['shows a loading status row while initial load is pending', "expect(document.querySelector('[data-dsh-toast]')).toBeNull()"],
  },
  {
    file: 'packages/client/ui-agent-preset/src/client/locales.ts',
    includes: ['capabilities to Wisle', 'Wisle plugin'],
    excludes: ['capabilities to DSH', 'DSH plugin'],
  },
  {
    file: 'packages/client/ui-agent-preset/src/client/guide-locales.ts',
    includes: ['about Wisle', 'built-in documentation guidance'],
    excludes: ['dsh-doc', '定制 DSH'],
  },
  {
    file: 'packages/experimental/auto-review/locale/zh.json',
    includes: ['「自动审查」'],
    excludes: ['“自动审查”'],
  },
  {
    file: 'packages/experimental/badge-skill-bundle/locale/es.json',
    includes: ['«con tecnología de dsh»'],
    excludes: ['"con tecnología de dsh"'],
  },
  {
    file: 'packages/experimental/hooks-claude-code/locale/ru.json',
    includes: ['hooks.json в Claude Code'],
    excludes: ['Claude Codeooks.json'],
  },
  {
    file: 'packages/experimental/hooks-codex/locale/ru.json',
    includes: ['Codex hooks.json'],
    excludes: ['Codexooks.json'],
  },
  {
    file: 'packages/client/ui-action-cards/src/client/locales.ts',
    includes: ['Wisle'],
    excludes: ['DSH'],
  },
  {
    file: 'packages/client/ui-action-cards/tests/settings-row.client.spec.tsx',
    includes: ['Wisle'],
  },
  {
    file: 'packages/client/ui-settings-session-log/src/client/locales.ts',
    includes: ['上传会话日志'],
    excludes: ['Session Log'],
  },
  {
    file: 'packages/client/ui-settings-session-log/tests/expected/upload-row.zh.txt',
    includes: ['上传会话日志'],
    excludes: ['Session Log'],
  },
  {
    file: 'packages/client/ui-shortcuts/src/client/Reference.module.css',
    includes: ['height: min(628px, 100%);', 'scroll-padding-bottom: 16px;'],
    excludes: ['translateY(30px)', 'max-height: calc(100dvh - 108px)'],
  },
  {
    file: 'packages/client/ui-settings-general/src/client/PetSection.tsx',
    includes: ['pet.assistantDisabledTitle'],
    excludes: ['pet.whaleAssistant'],
  },
  {
    file: 'packages/client/ui-settings-general/src/client/PetSection.module.css',
    includes: ['.tabs > button', 'white-space: nowrap;'],
  },
  {
    file: 'packages/client/ui-settings-general/tests/project-row.client.spec.tsx',
    includes: ['without repeating a restart hint'],
  },
  {
    file: 'packages/client/ui-settings-general/tests/remote-workspace-row.client.spec.tsx',
    includes: ['without a per-row restart hint'],
  },
  {
    file: 'packages/client/ui-settings-general/tests/dsh-im-row.client.spec.tsx',
    includes: ['without dsh-im jargon or per-row restart hints'],
  },
  {
    file: 'packages/client/ui-settings-general/tests/acp-agents-row.client.spec.tsx',
    includes: ['without a per-row restart hint'],
  },
  {
    file: 'packages/client/ui-settings-general/tests/pet-section.client.spec.tsx',
    includes: ['without duplicating the bots toggle'],
  },
  {
    file: 'packages/client/ui-settings-general/tests/whale-assistant-row.client.spec.tsx',
    includes: ["expect(en['pet.whaleAssistantDesc']).toContain('under Whale')"],
  },
  {
    file: 'packages/client/ui-settings-general/tests/components.client.spec.tsx',
    includes: ['aligns autoStartDesktop and features copy with dropdown options and Wisle naming'],
  },
  {
    file: 'packages/client/ui-settings-remote/src/client/locales.ts',
    includes: ['Wisle 后台服务', 'Wisle remote pairing', 'relay.whaleisle.net:443'],
    excludes: ['本机 daemon', 'dshd pairing', 'ayase.cn:443'],
  },
  {
    file: 'packages/client/ui-primitives/src/Toast.module.css',
    includes: ['right: 20px;', 'bottom: 20px;', 'flex-direction: column-reverse;'],
  },
  {
    file: 'packages/client/ui-primitives/src/index.ts',
    includes: [
      'SettingsPage',
      'SettingsPageHeader',
      'SettingsGroup',
      'SettingsRow',
      'SettingsFieldRow',
      'SettingsTextarea',
      'SettingsDirtyBar',
    ],
  },
  {
    file: 'packages/host/skill-inventory/src/index.ts',
    includes: [
      'detail = await view.registry.get(summary.name, view.options)',
      'readFailures === skills.length',
      'readError',
    ],
  },
  {
    file: 'packages/client/ui-settings-models/src/client/store.ts',
    includes: [
      'accountManaged: accountHasModels || accountHasOverrides',
      "this.schema.hasPath(namespace.user, [...entry.settingsPath, 'models'])",
      "this.schema.getPath(namespace.user, [...entry.settingsPath, 'modelOverrides'])",
    ],
    excludes: [
      "hasPath(namespace.base, [...entry.settingsPath, 'models'])",
      "getPath(namespace.base, [...entry.settingsPath, 'modelOverrides'])",
      "hasPath(namespace.value, [...entry.settingsPath, 'models'])",
    ],
  },
  {
    file: 'packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx',
    includes: ['onOpenWorkspacePicker: () => { setPickerOpen(true) }'],
  },
  {
    file: 'packages/client/ui-settings-general/src/client/SettingsRoot.tsx',
    includes: ['data-dsh-modal-header=""'],
  },
  {
    file: 'packages/client/ui-settings-general/src/client/SettingsRoot.module.css',
    includes: [
      '[role="dialog"][aria-modal="true"]:not([aria-hidden="true"]):not([data-state="closed"]):not([hidden]):not([aria-hidden="true"] *):not([data-state="closed"] *):not([hidden] *)',
      'visibility: hidden !important;',
    ],
    excludes: [':not([data-dsh-motion="overlay"])'],
  },
  {
    file: 'packages/client/ui-conversation/src/client/settings/BeamSettingsModal.module.css',
    includes: ['box-shadow: var(--dsw-shadow-lv1);'],
    excludes: ['box-shadow: 0 1px 4px rgb(0 0 0 / 20%);'],
  },
  {
    file: 'packages/client/ui-settings-general/src/client/AboutSection.tsx',
    includes: ['https://github.com/ChisaAlter/Wisle'],
  },
  {
    file: 'packages/client/ui-settings-remote/src/client/GatewaySettingsTab.tsx',
    includes: ['SettingsDirtyBar', '<SettingsDirtyBar'],
  },
  {
    file: 'packages/experimental/client-ui-forge/src/client/mount.ts',
    includes: [
      'const emptyWorktreeFace: WorktreeToggleInjected = {',
      'const worktreeFace = (sessionId: SessionId | undefined): WorktreeToggleInjected => {',
      'if (sessionId === undefined) return emptyWorktreeFace',
    ],
  },
  {
    file: 'packages/client/ui-theme/src/client/AppearanceSection.tsx',
    includes: ["<SettingsPageHeader title={t('nav')} />", 'terminalFontSize', "t('type.sizeTerminal')"],
  },
];

module.exports = { WAVE5_FORK_FILE_MARKERS };
