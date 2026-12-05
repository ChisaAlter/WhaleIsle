'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { WAVE1_FORK_FILE_MARKERS } = require('./harness-desktop-forks-wave1');
const { WAVE2_FORK_FILE_MARKERS } = require('./harness-desktop-forks-wave2');
const { WAVE3_FORK_FILE_MARKERS } = require('./harness-desktop-forks-wave3');
const { WAVE4_FORK_FILE_MARKERS } = require('./harness-desktop-forks-wave4');
const { WAVE5_FORK_FILE_MARKERS } = require('./harness-desktop-forks-wave5');

const DESKTOP_PACKAGES = [
  { dir: 'packages/experimental/agent-team-profile', name: '@deepseek-ai/dsh-experimental-agent-team-profile' },
  { dir: 'packages/client/ui-agents-panel', name: '@deepseek-ai/dsh-client-ui-agents-panel' },
  { dir: 'packages/client/ui-diff', name: '@deepseek-ai/dsh-client-ui-diff' },
  { dir: 'packages/client/ui-files', name: '@deepseek-ai/dsh-client-ui-files' },
  { dir: 'packages/client/ui-git', name: '@deepseek-ai/dsh-client-ui-git' },
  { dir: 'packages/client/ui-message-edit', name: '@deepseek-ai/dsh-client-ui-message-edit' },
  { dir: 'packages/client/ui-preview', name: '@deepseek-ai/dsh-client-ui-preview' },
  { dir: 'packages/client/ui-settings-mcp', name: '@deepseek-ai/dsh-client-ui-settings-mcp' },
  { dir: 'packages/client/ui-settings-remote', name: '@deepseek-ai/dsh-client-ui-settings-remote' },
  { dir: 'packages/client/ui-settings-market', name: '@deepseek-ai/dsh-client-ui-settings-market' },
  { dir: 'packages/client/ui-settings-skills', name: '@deepseek-ai/dsh-client-ui-settings-skills' },
  { dir: 'packages/client/ui-surfaces', name: '@deepseek-ai/dsh-client-ui-surfaces' },
  { dir: 'packages/client/ui-titlebar', name: '@deepseek-ai/dsh-client-ui-titlebar' },
  { dir: 'packages/client/ui-user-terminal', name: '@deepseek-ai/dsh-client-ui-user-terminal' },
  { dir: 'packages/host/mcp-servers', name: '@deepseek-ai/dsh-host-mcp-servers' },
  { dir: 'packages/host/skill-inventory', name: '@deepseek-ai/dsh-host-skill-inventory' },
  { dir: 'packages/llm/llm-vision-fallback', name: '@deepseek-ai/dsh-llm-vision-fallback' },
  { dir: 'packages/mcp/mcp-servers-file', name: '@deepseek-ai/dsh-mcp-servers-file' },
  { dir: 'packages/client/ui-directory-picker-browse', name: '@deepseek-ai/dsh-client-ui-directory-picker-browse' },
  { dir: 'packages/host/directory-picker-browse', name: '@deepseek-ai/dsh-host-directory-picker-browse' },
];

const COMPOSITION_ROWS = [
  { file: 'packages/bundle/base/cordis.patch.yml', id: 'dsh-deepseek-tools', name: 'dsh-deepseek-tools', configIncludes: [] },
  { file: 'packages/bundle/base/cordis.patch.yml', id: 'llm-vision-fallback', name: '@deepseek-ai/dsh-llm-vision-fallback', configIncludes: ['maxOutputTokens: 2048', 'timeoutMs: 120000'] },
  { file: 'packages/bundle/base/cordis.patch.yml', id: 'mcp-servers-file', name: '@deepseek-ai/dsh-mcp-servers-file' },
  { file: 'packages/bundle/base/cordis.patch.yml', id: 'session-query-sqlite', name: '@deepseek-ai/dsh-session-query-sqlite', configIncludes: ['preparedSessionCacheSize: 1'] },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'directory-picker', name: '@deepseek-ai/dsh-host-directory-picker-browse' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'mcp-servers', name: '@deepseek-ai/dsh-host-mcp-servers' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'skill-inventory', name: '@deepseek-ai/dsh-host-skill-inventory' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-titlebar', name: '@deepseek-ai/dsh-client-ui-titlebar' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-git', name: '@deepseek-ai/dsh-client-ui-git' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-user-terminal', name: '@deepseek-ai/dsh-client-ui-user-terminal' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-surfaces', name: '@deepseek-ai/dsh-client-ui-surfaces' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-files', name: '@deepseek-ai/dsh-client-ui-files' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-diff', name: '@deepseek-ai/dsh-client-ui-diff' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-preview', name: '@deepseek-ai/dsh-client-ui-preview' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-agents-panel', name: '@deepseek-ai/dsh-client-ui-agents-panel' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-settings-remote', name: '@deepseek-ai/dsh-client-ui-settings-remote' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-settings-mcp', name: '@deepseek-ai/dsh-client-ui-settings-mcp' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-settings-skills', name: '@deepseek-ai/dsh-client-ui-settings-skills' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-message-edit', name: '@deepseek-ai/dsh-client-ui-message-edit' },
  { file: 'packages/bundle/web-app/cordis.patch.yml', id: 'ui-directory-picker-browse', name: '@deepseek-ai/dsh-client-ui-directory-picker-browse' },
];

const LAYOUT_MARKERS = ['surfaces', 'shell.titlebar.trailing', 'shell.terminalDrawer'];

// Desktop content inside upstream-owned files. The whole-package registry above
// cannot see these: sync:harness keeps them only via git merge, so a conflict
// resolved towards upstream would drop them without failing any other assert.
/** @type {Array<{ file: string, includes?: string[], excludes?: string[] }>} */
const FORK_FILE_MARKERS = [
  // Reversible rendering policy and bounded desktop startup recommendation.
  { file: 'packages/client/ui-theme/src/theme-settings.ts', includes: ['minimalMode', 'minimalModeSuggestions', 'minimalModeSnoozedUntil'] },
  { file: 'packages/client/ui-theme/src/appearance-apply.ts', includes: ['data-dsh-minimal', 'dsh:render-mode', 'WINDOW_MATERIAL_ATTR'] },
  { file: 'packages/client/ui-theme/src/client/startup-responsiveness.ts', includes: ['observeStartupResponsiveness', 'maxFrameSamples', 'dsh:render-resume'] },
  { file: 'packages/client/ui-theme/src/client/minimal-mode-lifecycle.ts', includes: ['claimSuggestion', 'stopWaiting'] },
  { file: 'packages/client/ui-layout/src/client/MinimalModePrompt.tsx', includes: ['minimal.prompt.enable', 'minimal.prompt.never'] },
  { file: 'packages/client/ui-primitives/src/reduced-effects.ts', includes: ['useMinimalMode', 'dsh:render-mode'] },
  // Integrated-shell app-region model: reset inheritance, exclude noninteractive
  // shell decorations, and scope interactive no-drag strictly to drag rows /
  // controls scopes so overflow-clipped scrollable content cannot erase the
  // 48px caption band.
  {
    file: 'packages/client/web/src/base.css',
    includes: [
      ':where(html:not([data-windows-titlebar]) *)',
      '[data-window-decoration]',
      ':where([data-window-drag], [data-window-drag-controls]) :is(',
      'html:not([data-windows-titlebar]) [data-window-drag-exclude]',
    ],
  },
  {
    file: 'packages/client/web/src/window-drag/recall.ts',
    includes: ['[data-dshd-caption="band"]', "doc.documentElement.hasAttribute('data-windows-titlebar')"],
  },
  { file: 'packages/client/ui-workspace/src/client/shortcuts.ts', includes: ['workspace.reveal', 'openWorkspacePath'] },
  { file: 'packages/client/ui-workspace/src/client/toast/register.ts', includes: ['revealWorkspaceFailed'] },
  // Desktop panel defaults remain configurable beneath profile and home patches.
  { file: 'packages/boot/app-boot/src/profile-context.ts', includes: ['DSHD_PROFILE_DEFAULT_PATCH', 'readProfileDefaultPatches'] },
  { file: 'apps/cli/src/dump-config.ts', includes: ['readProfileDefaultPatches'] },
  { file: 'packages/boot/config-editor/src/index.ts', includes: ['readBundlePatches'] },
  // Desktop default Discover source and stable menu navigation targets.
  { file: 'packages/boot/app-boot/src/profile.ts', includes: ['DSHD_PLUGIN_MARKET_INDEX', '.desktop-plugin-market-v1'] },
  { file: 'packages/experimental/plugin-market-bundle/cordis.patch.yml', includes: ['DSHD_PLUGIN_MARKET_INDEX'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/EmptyHero.tsx', includes: ['data-dsh-hero-headline', 'data-dsh-hero-preview', 'data-dsh-hero-mark'] },
  { file: 'packages/client/ui-sidebar/src/client/SidebarRoot.tsx', includes: ['data-dsh-panel={id}'] },
  { file: 'packages/client/ui-plugin-manager/src/client/PluginManagerPage.tsx', includes: ['data-plugin-back'] },
  { file: 'packages/client/ui-settings-general/src/client/SettingsRoot.tsx', includes: ['data-dsh-settings-close'] },
  // Source-owned Whale UI uses assistant fences and tool-result metadata.
  { file: 'packages/client/ui-primitives/src/markdown/MarkdownText.tsx', includes: ['renderCodeFence', 'MarkdownCodeFenceRenderer'] },
  { file: 'packages/client/ui-chat/src/index.ts', includes: ['DSHD_WHALE_UI_ENABLED', "name: 'whale-ui'", 'renderUiTool'] },
  { file: 'packages/client/ui-chat/src/client/chat/AssistantMarkdown.tsx', includes: ['OpenUiFrame', 'renderCodeFence'] },
  // Local Project continuations use explicit cwd/preset and admission policy.
  // Ordinary Team and Session ownership are not changed by this feature.
  { file: 'apps/cli/src/profile-boot.ts', includes: ['export async function disposeProfileApplication', 'for (const release of [() => projects?.dispose?.(), () => ctx?.fiber.dispose()])', 'disposeProfileApplication(app.current)', 'installFailLoud(NAME, process, dispose)'] },
  { file: 'packages/subagent/subagent/src/types.ts', includes: ['interface ContinuableEnvironment', 'readonly cwd?: string', 'readonly agentPreset?: string', 'readonly admissionPolicy?: string'] },
  { file: 'packages/subagent/subagent/src/child-agent.ts', includes: ['const cwd = selectedCwd ?? parentHeader.cwd', 'return presets.mount(childCtx, composition.agentPreset)'] },
  { file: 'packages/subagent/subagent/src/descriptor.ts', includes: ['agentPreset', 'admissionPolicy'] },
  { file: 'packages/subagent/subagent/src/manager.ts', includes: ['spec.environment?.cwd', 'spec.environment?.agentPreset', 'this.host.admitContinuation', "reason: 'message'", 'descriptor.agentPreset', 'await applyChildComposition', 'private async notifySettlement', "reason: 'settlement'", 'activation.runId'] },
  { file: 'packages/subagent/subagent/src/continuation-messages.ts', includes: ['readonly runId?: SubagentRunId'] },
  { file: 'packages/subagent/subagent/src/activation.ts', includes: ['readonly runId: SubagentRunId', 'readonly admissionPolicy: string | undefined'] },
  { file: 'packages/subagent/subagent/src/index.ts', includes: ['registerContinuationPolicy'] },
  { file: 'packages/subagent/tool-subagent/src/index.ts', includes: ["'subagent/delegate'", "ctx.serial('subagent/delegate'"] },
  { file: 'packages/api/session-controller/src/commands.ts', includes: ["await this.ctx.serial('session/before-cancel'", 'async cancel(request:', '&& !pluginPresentation', "case 'move':", 'only queued turns can be reordered'] },
  { file: 'packages/api/session-controller/src/index.ts', includes: ["'session/before-cancel'", 'cancel(request: SessionCancelRequest): Promise<SessionCancelValue>'] },
  // Opened Sessions nobody watches release their resident Agent instead of staying in the Host until restart.
  { file: 'packages/api/session-controller/src/idle-release.ts', includes: ['class IdleSessionRelease', "optionalService(this.ctx, 'jobs')", "stateOf(agent.session, 'sessionListMetadata')"] },
  { file: 'packages/api/session-controller/src/index.ts', includes: ['new IdleSessionRelease(ctx, this.lifecycle', 'this.lifecycle.releasingIds.has(session.id)', 'idleReleaseMs: z.natural().default(300_000)'] },
  { file: 'packages/api/session-controller/src/web/controller.ts', includes: ['using _watched = { [Symbol.dispose]: this.watch(sessionId) }'] },
  { file: 'packages/api/session-controller/src/lifecycle.ts', includes: ['readonly releasingIds', 'retained(): [SessionId, AgentHandle][]'] },
  { file: 'packages/client/ui-sidebar/src/client/index.ts', includes: ['selectTab'] },
  // Magpie (and legacy WhaleBridge) thresholds travel with each model and are consumed by
  // compaction; keeping only the configuration field would silently lose it.
  { file: 'packages/llm/llm-pi-ai/src/catalog.ts', includes: ['compactionThreshold?: number'] },
  { file: 'packages/llm/llm-pi-ai/src/config.ts', includes: ['configuredCompactionThresholds', 'compactionThreshold: z.number()'] },
  { file: 'packages/llm/llm-pi-ai/src/adapter.ts', includes: ['configuredCompactionThresholds'] },
  { file: 'packages/llm/llm/src/types.ts', includes: ['compactionThreshold?: number', "contextManagement?: 'provider'"] },
  { file: 'packages/llm/llm/src/index.ts', includes: ['compactionThreshold', 'contextManagement'] },
  // Durable tool-call guard: a successful finish must carry a valid call
  // identity; a failed stream drops the unusable call instead of throwing.
  { file: 'packages/llm/llm/src/assembler.ts', includes: ['isValidToolCallIdentity', 'requireValidToolCallIdentity'] },
  // A wake that lands while the initiator scope closes would leave its driver
  // reservation open and hang teardown (Team members wake the Lead then).
  { file: 'packages/core/agent-loop/src/agent.ts', includes: ['The initiator scope is closing', 'resumePendingInteraction'] },
  { file: 'packages/llm/llm/src/content.ts', includes: ['export function requireValidToolCallIdentity', 'TOOL_NAME_PATTERN'] },
  { file: 'packages/compaction/compaction-basic/src/config.ts', includes: ['compactionThreshold'] },
  { file: 'packages/compaction/compaction-basic/src/index.ts', includes: ['info.context.compactionThreshold', "info.contextManagement === 'provider'", 'switchTargets', 'isUnconfiguredModelError'] },
  { file: 'packages/compaction/compaction-basic/src/summarizer.ts', includes: ['overrideTarget'] },
  // Local Project continuations use explicit cwd/preset and admission policy.
  // Ordinary Team and Session ownership are not changed by this feature.
  // SettingsSelect: official Menu pill for every settings value dropdown.
  { file: 'packages/client/ui-primitives/src/index.ts', includes: ['export { SettingsSelect }', 'ReviewDiff'] },
  { file: 'packages/client/ui-settings-mcp/src/client/McpSection.tsx', includes: ['SettingsSelect', 'joinValidationErrors', 'cleanErrorText', 'dangerAction', 'editorModal'] },
  { file: 'packages/client/ui-settings-skills/src/client/SkillsSection.tsx', includes: ['SettingsSelect', 'actionSpacer', 'missingRequired'] },
  { file: 'packages/client/ui-settings-general/src/client/CloseBehaviorRow.tsx', includes: ['SettingsSelect'] },
  { file: 'packages/client/ui-settings-general/src/client/AutoStartDesktopRow.tsx', includes: ['SettingsSelect'] },
  { file: 'packages/client/ui-settings-general/src/client/HarnessRestartRow.tsx', includes: ['SettingsSelect'] },
  { file: 'packages/client/ui-settings-general/src/client/AboutSection.tsx', includes: ['openDshHome', 'downloadRoute'] },
  { file: 'packages/client/ui-settings-general/src/client/SettingsRoot.module.css', includes: ['.navCell.active', '--dsw-specific-sidebar-nav-item-active-accent', '.navIcon {\n  flex: none;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  width: 16px;\n  height: 16px;'] },
  // Remote workspace (SSH) toggle: desktop-only Interface row + config field
  // + dictionaries riding the upstream settings-general files.
  { file: 'packages/client/ui-settings-general/src/client/RemoteWorkspaceRow.tsx', includes: ['remoteWorkspaceEnabled'], excludes: ['restartHint'] },
  { file: 'packages/client/ui-settings-general/src/client/RemoteWorkspaceRow.module.css', includes: ['padding: 14px 0;', 'font-weight: 500;'], excludes: ['.hint'] },
  { file: 'packages/client/ui-settings-general/src/client/index.ts', includes: ['RemoteWorkspaceRow'] },
  { file: 'packages/client/ui-settings-general/src/client/locales.ts', includes: ['remoteWorkspace.title'] },
  { file: 'packages/client/ui-settings-general/src/client/desktop-shell.ts', includes: ['remoteWorkspaceEnabled'] },
  // Message channels (dsh-im) toggle: same desktop-only built-in row family,
  // sharing the settings.features.item section with remote-workspace.
  { file: 'packages/client/ui-settings-general/src/client/DshImRow.tsx', includes: ['dshImEnabled'], excludes: ['restartHint'] },
  { file: 'packages/client/ui-settings-general/src/client/DshImRow.module.css', includes: ['padding: 14px 0;', 'font-weight: 500;'], excludes: ['.hint'] },
  { file: 'packages/client/ui-settings-general/src/client/index.ts', includes: ['DshImRow'] },
  { file: 'packages/client/ui-settings-general/src/client/locales.ts', includes: ['dshIm.title'] },
  { file: 'packages/client/ui-settings-general/src/client/desktop-shell.ts', includes: ['dshImEnabled'] },
  // External ACP agents (dsh-acp-agents) master switch (default off): same
  // desktop-only built-in row family in settings.features.item.
  { file: 'packages/client/ui-settings-general/src/client/AcpAgentsRow.tsx', includes: ['acpAgentsEnabled'], excludes: ['restartHint'] },
  { file: 'packages/client/ui-settings-general/src/client/AcpAgentsRow.module.css', includes: ['padding: 14px 0;', 'font-weight: 500;'], excludes: ['.hint'] },
  { file: 'packages/client/ui-settings-general/src/client/index.ts', includes: ['AcpAgentsRow'] },
  { file: 'packages/client/ui-settings-general/src/client/locales.ts', includes: ['acpAgents.title'] },
  { file: 'packages/client/ui-settings-general/src/client/desktop-shell.ts', includes: ['acpAgentsEnabled'] },
  // Project toggle (default off) with its help tip, in the same Interface section.
  { file: 'packages/client/ui-settings-general/src/client/ProjectRow.tsx', includes: ['projectEnabled', "t('project.help')"], excludes: ['restartHint'] },
  { file: 'packages/client/ui-settings-general/src/client/ProjectRow.module.css', includes: ['padding: 14px 0;', 'font-weight: 500;'], excludes: ['.hint'] },
  { file: 'packages/client/ui-settings-general/src/client/index.ts', includes: ['ProjectRow', 'leaveProjectLead', 'ApprovalPopupRow'] },
  { file: 'packages/client/ui-settings-general/src/client/locales.ts', includes: ['project.help', 'approvalPopup.title', 'Wisle 后台服务', 'Appearance & behavior', 'under Whale'], excludes: ['切换后会自动重启 Harness', 'Desktop appearance & behavior', 'dsh-im'] },
  { file: 'packages/client/ui-settings-general/src/client/desktop-shell.ts', includes: ['projectEnabled', 'restartCancelled', 'approvalPopupEnabled'] },
  // Minimized approval popup toggle in General settings.
  { file: 'packages/client/ui-settings-general/src/client/ApprovalPopupRow.tsx', includes: ['approvalPopupEnabled', "t('approvalPopup.title')"] },
  { file: 'packages/client/locale/src/client/LanguageRow.tsx', includes: ['SettingsSelect'] },
  { file: 'packages/client/ui-conversation/src/client/settings/EnterBehaviorRow.tsx', includes: ['SettingsSelect'] },
  { file: 'packages/client/ui-permission-presets/src/client/PermissionRow.tsx', includes: ['SettingsSelect'] },
  // Model forms retain the host's capsule, field, and solid selection-menu geometry.
  { file: 'packages/client/ui-primitives/src/SettingsSelect.tsx', includes: ["material={block ? 'solid' : 'translucent'}"] },
  { file: 'packages/client/ui-primitives/src/Input.tsx', includes: ["variant?: 'default' | 'form'"] },
  { file: 'packages/client/ui-primitives/src/Button.tsx', includes: ["shape?: 'rounded' | 'pill'"] },
  { file: 'packages/client/ui-settings-models/src/client/ModelRow.tsx', includes: ['Input variant="form"'] },
  { file: 'packages/client/ui-settings-models/src/client/ModelsSection.module.css', includes: ['--dsw-radius-dialog', '@container (max-width: 480px)'] },
  // A hand-declared route has no catalog beneath its override, so the editor
  // hides reset instead of letting it erase the whole model list.
  { file: 'packages/client/ui-settings-models/src/client/ProviderEditor.tsx', includes: ['inherited.length === 0 ? undefined : catalogProps.onReset'] },
  { file: 'packages/client/ui-settings-models/src/client/ModelListEditor.tsx', includes: ['onReset?: (() => void) | undefined'] },
  { file: 'packages/client/ui-settings-models/tests/provider-form.client.spec.tsx', includes: ['offers no restore for a declared route with nothing to inherit'] },
  { file: 'packages/client/ui-settings-models/src/client/models-dev-metadata.ts', includes: ['models.dev'] },
  { file: 'packages/client/ui-settings-models/scripts/live-fetch-enrich-probe.ts', includes: [] },
  // Presentation skins (Claude / Codex): a family-level skin id and the
  // pre-paint root attribute and skin-selected mascot seats.
  { file: 'packages/client/ui-theme/src/theme-family.ts', includes: ['ThemeSkinId', 'skin?: ThemeSkinId', 'wallpaper?: string', 'export const DEFAULT_GLASS_OPACITY = MIN_GLASS_OPACITY'] },
  { file: 'packages/client/ui-theme/src/styles/design-platform.css', includes: ['--dsw-alias-glass-opacity: 40%;'] },
  { file: 'packages/client/ui-theme/src/builtin-families.ts', includes: ['CODEX_FAMILY', 'CLAUDE_FAMILY', '--dsh-codex-panel'] },
  { file: 'packages/client/ui-theme/src/theme-settings.ts', includes: ['THEME_SKIN_WALLPAPER_FIELD', 'skinWallpaperEnabled', 'THEME_WINDOW_ACRYLIC_FIELD', 'windowAcrylic', 'windowMaterialSupported'] },
  { file: 'packages/client/ui-theme/src/index.ts', includes: ['skinWallpaperEnabled', 'windowAcrylic'] },
  { file: 'packages/client/ui-theme/src/client/index.ts', includes: ['DEFAULT_THEME_SKIN', 'skin: family.skin', 'skinWallpaperEnabled', 'setWindowAcrylic'] },
  { file: 'packages/client/ui-theme/src/client/settings-store.ts', includes: ['skinWallpaperImage', 'skinWallpaperEnabled', 'windowAcrylic'] },
  { file: 'packages/client/ui-theme/src/client/locales.ts', includes: ['wallpaper.skin', 'glass.windowAcrylic', "'library.advanced': '高级变量'", "'library.advanced': 'Advanced variables'", "'family.midnight': 'Midnight'", "'family.contrast': 'Contrast'"], excludes: ["'library.advanced': '高级 token'", "'library.advanced': 'Advanced tokens'"] },
  { file: 'packages/client/ui-theme/src/boot-theme.ts', includes: ['lightSkin', "data-dsh-skin", 'windowAcrylic', 'data-window-material-supported'] },
  { file: 'packages/client/ui-theme/src/client/styles.ts', includes: ['skins.css'] },
  { file: 'packages/client/ui-theme/src/styles/base.css', includes: ['--dsh-bubble-radius'] },
  { file: 'packages/client/ui-theme/src/styles/skins.css', includes: ["data-dsh-skin='codex'", "data-dsh-skin='claude'", '--dsh-windows-sidebar-width', 'data-dsh-hero-headline', 'data-dsh-message-bubble', 'data-dsh-sidebar-brand-identity', 'data-dsh-mascot'] },
  { file: 'packages/client/ui-brand-official/src/client/Brand.tsx', includes: ['claude-isle-head.png', 'data-dsh-mascot'] },
  { file: 'packages/client/ui-chat/src/client/chat/RunningWhaleGirl.tsx', includes: ['claude-isle-reading.png', 'data-dsh-mascot'] },
  { file: 'apps/web/public/Claude-Artwork-NOTICES.txt', includes: ['Ancean', 'ZipZipPipe'] },
  { file: 'packages/client/ui-codex-sidebar/package.json', includes: ['dsh-plugin-codex-ui', 'platform'] },
  { file: 'packages/client/ui-codex-sidebar/lib/client.js', includes: ['data-dsh-skin', "return 'Wisle'", 'installNow'] },
  { file: 'packages/client/ui-codex-sidebar/VENDORED.md', includes: ['ice-ai-lab/dsh-plugin-codex-ui', 'MIT'] },
  { file: 'packages/client/ui-theme/tests/theme-family.client.spec.ts', includes: ["'codex'", 'skin'] },
  { file: 'packages/client/ui-theme/tests/boot-theme.client.spec.ts', includes: ['data-dsh-skin', 'lightSkin'] },
  { file: 'packages/client/ui-theme/tests/client-styles.client.spec.ts', includes: ['skins.css'] },
  { file: 'packages/client/ui-theme/tests/theme.client.spec.ts', includes: ['carries the Codex skin'] },
  { file: 'packages/client/ui-layout/src/client/theme-presenter.ts', includes: ['SKIN_ATTRIBUTE'] },
  { file: 'packages/client/ui-layout/src/client/AppFrame.tsx', includes: ['data-dsh-frame', 'horizontalPadding'] },
  { file: 'packages/client/ui-layout/tests/theme-presenter.client.spec.ts', includes: ['SKIN_ATTRIBUTE'] },
  { file: 'packages/client/ui-sidebar/src/client/SidebarRoot.tsx', includes: ['data-dsh-sidebar', 'data-dsh-sidebar-new', 'data-dsh-sidebar-brand-identity', 'data-dsh-sidebar-toggle'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/ConversationMainPanel.tsx', includes: ['data-dsh-chat'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/ConversationHeader.tsx', includes: ['data-dsh-header'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/InputBar.tsx', includes: ['data-dsh-composer'] },
  { file: 'packages/client/ui-chat/src/client/chat/MessageItem.tsx', includes: ['data-dsh-message-role'] },
  { file: 'packages/client/ui-primitives/src/Pill.module.css', includes: ['--dsw-specific-input-major', '--dsw-menu-backdrop-filter'], excludes: ['inset 0 0 12px'] },
  { file: 'packages/client/ui-primitives/src/SegmentedTabs.module.css', includes: ['--dsw-specific-input-major', '--dsw-menu-backdrop-filter'], excludes: ['inset 0 0 12px'] },
  { file: 'packages/client/ui-primitives/src/Toast.tsx', includes: ['data-tone', "tone === 'error'"] },
  { file: 'packages/client/ui-primitives/src/Toast.module.css', includes: ['--dsw-specific-menu', '--dsw-menu-backdrop-filter', "data-tone='error'"] },
  { file: 'packages/client/ui-primitives/src/UserMessageBubble.module.css', includes: ['--dsh-bubble-radius'] },
  { file: 'packages/client/ui-chat/src/client/chat/UserContent.tsx', includes: ['data-dsh-message-bubble'] },
  { file: 'packages/client/ui-chat/src/client/chat/AssistantMarkdown.tsx', includes: ['data-dsh-message-role'] },
  { file: 'packages/client/ui-sidebar-right/src/client/shell/SidebarRight.tsx', includes: ['data-dsh-artifact'] },
  { file: 'packages/client/ui-theme/README.md', includes: ['Presentation skins', 'data-dsh-skin'] },
  // Standing wallpaper fork on the upstream ui-theme package.
  { file: 'packages/client/ui-theme/src/client/WallpaperGalleryModal.tsx', includes: [] },
  { file: 'packages/client/ui-theme/src/client/WallpaperRow.tsx', includes: ['skinWallpaperImage', 'wallpaper.skin'] },
  { file: 'packages/client/ui-theme/src/client/AppearanceSection.tsx', includes: ['skinWallpaperImage', 'effectiveWallpaperImage', 'glass.windowAcrylic', 'glass.transparentPausedByAcrylic'] },
  // Appearance section typography: the upstream sheet references
  // --dsw-font-size-* tokens nothing defines, so every styled text fell back
  // to the inherited 16px root size; the fork pins the documented settings
  // scale (16/24/500 section titles, 14/22 labels, 12/18 compact) and gives
  // collapsed effect rows the typing-fx 14/22 row title via .rowTitle.
  { file: 'packages/client/ui-theme/src/client/AppearanceSection.module.css', includes: ['.rowTitle'] },
  { file: 'packages/client/ui-theme/src/client/BackgroundEffectRow.tsx', includes: ['css.rowTitle'] },
  { file: 'packages/client/ui-theme/src/client/CursorEffectRow.tsx', includes: ['css.rowTitle'] },
  { file: 'packages/client/ui-theme/src/client/MetallicPaintRow.tsx', includes: ['css.rowTitle'] },
  // Composer family width linkage: the drag-resized input card publishes
  // --dsh-composer-resized-width on the seat AND the conversation column (so
  // the transcript sees it); the session stats line, the chat flow column,
  // and the dock cards (queue / todos / goal) consume it so they follow.
  // rc.1 renamed the stats row to StatsPills (stat-dialog pair); the follow
  // contract moved with it.
  { file: 'packages/client/ui-conversation/src/client/skeleton/InputBar.module.css', includes: ['dsh-composer-resized-width'] },
  { file: 'packages/client/ui-chat/src/client/chat/ChatView.module.css', includes: ['max-width: var(--dsh-chat-content-width);'], excludes: ['--dsh-composer-flow-width'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/ComposerResizeHandles.tsx', includes: ['[data-conversation-content]', '--dsh-chat-user-width', 'composerUserWidth', 'settle'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx', includes: ['data-composer-flow=""'] },
  { file: 'packages/client/ui-conversation/tests/composer-resize-publish.client.spec.tsx', includes: ['--dsh-chat-user-width', 'composerUserWidth'] },
  // Approval takeover: the card covers the drag-resized composer card's rect.
  { file: 'packages/client/ui-approval/src/client/ApprovalCard.tsx', includes: ['--dsh-approval-card-inset-top'] },
  { file: 'packages/client/ui-approval/src/client/ApprovalPanel.module.css', includes: ['var(--dsh-approval-card-inset-top'] },
  { file: 'apps/web/tests/approval-resize-geometry.e2e.ts', includes: ['places the approval card on the input card rect'] },
  // Typing never scrolls a reader-scrolled transcript.
  { file: 'packages/client/ui-conversation/src/client/input/editor/runtime.ts', includes: ['SKIP_SCROLL_INTO_VIEW_TAG', 'keepCaretInDraft', 'DELETE_CHARACTER_COMMAND, scrollOnlyDraft'] },
  { file: 'apps/web/tests/composer-typing-keeps-reading.e2e.ts', includes: ['types, grows, and overflows the draft without moving the transcript'] },
  // Composer docks: the 0fr/1fr track only reserves layout; the card moves on
  // the compositor inside an overflow:clip box cut at the slot's fixed bottom
  // edge, and opacity sits on the backdrop-filter material itself.
  { file: 'packages/client/ui-conversation/src/client/queue/QueueDock.module.css', includes: ['dsh-composer-resized-width', 'overflow: clip', 'transform: translateY(100%)', '.surface[data-state] .panelBody', '.dropBefore::after'] },
  { file: 'packages/client/ui-conversation/src/client/queue/QueueDock.tsx', includes: ['className={css.panelBody}', 'SYSTEM_ROW_SETTLE_MS', 'DRAG_TYPE', 'moveBeside'], excludes: ['data-dsh-motion="fade"'] },
  { file: 'packages/client/ui-conversation/tests/queue-dock-motion-styles.client.spec.ts', includes: ['QueueDock.module.css motion'] },
  // Queue reorder: a queued turn moves within the queue (drag its grip, or press the arrow keys). The Inbox moves it with
  // one splice shaped like an edit, so the message keeps its identity and no consumer reads the move as a claim or a cancel.
  { file: 'packages/core/agent/src/runtime-types.ts', includes: ['move(messageId: MessageId, toIndex: number): boolean'] },
  { file: 'packages/core/agent-loop/src/inbox.ts', includes: ['move(messageId: MessageId, toIndex: number): boolean', "outcome: 'canceled',"] },
  { file: 'packages/api/session-controller/src/types.ts', includes: ["readonly kind: 'move'"] },
  { file: 'packages/client/ui-conversation/src/client/locales.ts', includes: ["'queue.reorder'", "'queue.moveFailed'"] },
  { file: 'packages/core/agent-loop/tests/inbox.spec.ts', includes: ['moves a pending message within its list'] },
  { file: 'packages/api/session-controller/tests/commands-queue-attachment.host.spec.ts', includes: ['reorders queued turns'] },
  { file: 'packages/client/ui-conversation/tests/queue-dock.client.spec.tsx', includes: ["describe('reordering'"] },
  { file: 'apps/web/tests/queue-reorder.e2e.ts', includes: ['moves a queued message by dragging its grip'] },
  { file: 'packages/client/ui-primitives/src/TaskDock.module.css', includes: ['dsh-composer-resized-width', 'grid-template-rows: 0fr', 'margin-bottom: calc(-1 * var(--dsh-composer-stack-gap', 'overflow: clip', 'transform: translateY(100%)', 'transition: none'] },
  { file: 'packages/client/ui-primitives/src/TaskDock.tsx', includes: ["import css from './TaskDock.module.css'", 'className={css.root}', 'className={css.slot}', 'className={css.slide}', 'usePresence(open)', 'usePresence(expanded)'] },
  { file: 'packages/client/ui-primitives/tests/task-dock-motion-styles.client.spec.ts', includes: ['TaskDock.module.css motion'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/TodoPanel.tsx', includes: ['<TaskDock open={open}', 'retained.current', 'usePlanLeavingOnSend'] },
  { file: 'packages/client/ui-conversation/tests/todo-panel.client.spec.tsx', includes: ['starts the plan leaving with the send echo'] },
  { file: 'packages/client/ui-goal/src/client/GoalBar.module.css', includes: ['dsh-composer-resized-width', 'grid-template-rows: 0fr', 'overflow: clip', 'transform: translateY(100%)', '.surface[data-state] .bar::before'] },
  { file: 'packages/client/ui-goal/src/client/GoalBar.tsx', includes: ['usePresence(open)', 'aria-hidden={open ? undefined : true}', 'className={css.content}'], excludes: ['data-dsh-motion="fade"'] },
  { file: 'packages/client/ui-goal/tests/goalbar-motion-styles.client.spec.ts', includes: ['GoalBar.module.css motion'] },
  // A plugin notice that starts a turn shows its own one-line account as the collapsed row's title.
  { file: 'packages/client/ui-chat/src/client/chat/turn-trigger.ts', includes: ["field(source, 'summary')"] },
  { file: 'packages/client/ui-chat/src/client/chat/TurnTriggerNodeView.tsx', includes: ['details.label ?? t(details.title)'] },
  { file: 'packages/client/ui-chat/tests/turn-trigger.client.spec.tsx', includes: ['names a plugin notice by its own one-line account'] },
  // Seat measurement: the scroll body reserves the seat through a registered,
  // non-inherited property written per frame; inherited copies wait to settle.
  { file: 'packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx', includes: ["'--dsh-composer-reserve'", 'SIZE_SETTLE_MS', 'requestAnimationFrame(() => { frame = 0; publishReserve() })', "scroller.closest('[data-phone]') === null"] },
  // The two inherited footer metrics restyled the whole transcript on every
  // footer resize (about 15 ms per 1000 elements); their desktop consumers
  // measure what they clear themselves.
  { file: 'packages/client/ui-chat/src/client/chat/TurnNavigator.tsx', includes: ["'--turn-rail-band'"] },
  { file: 'packages/client/ui-trajectory/src/client/TrajectoryView.tsx', includes: ["'--dsh-trajectory-seat'"] },
  { file: 'packages/client/ui-trajectory/src/client/views.module.css', includes: ['--dsh-trajectory-seat'], excludes: ['--dsh-composer-height'] },
  { file: 'packages/client/ui-conversation/tests/skeleton.client.spec.tsx', includes: ['publishes the footer reserve on the scrollport'] },
  { file: 'packages/client/ui-chat/tests/turn-navigator.client.spec.tsx', includes: ['measures the scrollport band itself'] },
  // Docks above the input must not churn: a goal round or notice row opens the
  // queue card only once it lingers, and a plan leaves with the send.
  { file: 'packages/client/ui-conversation/tests/queue-dock.client.spec.tsx', includes: ['opens the card for a goal round only once it lingers'] },
  // Branch picker: rows are read ahead of the first open so the card opens at
  // its final size.
  { file: 'packages/client/ui-git/src/client/BranchMenu.tsx', includes: ['WARM_DELAY_MS', "t('branch.loading')"] },
  { file: 'packages/client/ui-git/src/client/locales.ts', includes: ["'branch.loading'"] },
  { file: 'packages/client/ui-git/tests/branch-menu.client.spec.tsx', includes: ['lists branches once the workspace settles'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css', includes: ['@property --dsh-composer-reserve', ':not(:has([data-chat-flow]))', 'padding-bottom: var(--dsh-composer-reserve)', 'background: transparent', 'data-composer-collapsed', '--dsh-composer-dock-overhang', '.header > :is(.titleRow, .tabs)'], excludes: ['.header > :not([data-conversation-header-leading])'] },
  // Scroll-driven composer collapse: transcript scrolls behind the frosted
  // composer card via ChatView's .scroll padding-bottom (so .frame reaches the
  // scrollport floor and sticky .toBottomSlot tracks seat height + 16px cleanly),
  // and scrolling up collapses the composer into a narrow capsule pill.
  { file: 'packages/client/ui-conversation/src/client/skeleton/composer-scroll-collapse.ts', includes: ['reduceComposerScroll', 'isComposerCollapsed', 'pinComposerExpanded'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx', includes: ['data-composer-collapsed', 'reduceComposerScroll'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/InputBar.module.css', includes: ['backdrop-filter: var(--dsw-menu-backdrop-filter)', 'data-composer-collapsed', 'data-composer-collapse-transition'] },
  { file: 'packages/client/ui-chat/src/client/chat/ChatView.module.css', includes: ['--dsh-to-bottom-offset', '--dsh-chat-composer-reserve'] },
  // :has() rules never end in a featureless or tag-only compound: Chromium
  // merges their invalidation sets, so one such rule restyled the whole
  // transcript (or every icon) on each composer keystroke and row mount.
  { file: 'packages/client/ui-chat/src/client/chat/ChatView.module.css', includes: ['.column > .older + :global([data-slot="conversation.chat.flow"])', '~ :is([data-chat-flow-key], [data-chat-running], [data-slot])'], excludes: ['.column:has(> .older)'] },
  { file: 'packages/client/ui-dockkit/src/components/dockkit.module.css', includes: ['--dsh-dock-icon-size: 16px'], excludes: ['.floatHeader .iconButton svg'] },
  // Cold rows: every style and layout pass costs in proportion to the whole transcript, so rows far
  // from the reader skip theirs (content-visibility at their measured height; near rows untouched).
  { file: 'packages/client/ui-chat/src/client/chat/chat-cold-rows.ts', includes: ['COLD_ATTRIBUTE', 'WARM_TAIL', 'COLD_MARGIN'] },
  { file: 'packages/client/ui-chat/src/client/chat/use-chat-viewport.ts', includes: ['this.cold.attach(scroller, column)', 'this.cold.detach()'] },
  { file: 'packages/client/ui-chat/src/client/chat/ChatView.module.css', includes: ['data-chat-cold', '--dsh-chat-cold-height', 'content-visibility: auto'] },
  { file: 'packages/client/ui-chat/tests/chat-cold-rows.client.spec.ts', includes: ['marks a row beyond the cold margin'] },
  { file: 'packages/client/ui-chat/tests/chat-cold-rows-styles.client.spec.ts', includes: ['ChatView.module.css cold rows'] },
  // Running spinner: the rotation sits on the svg root, because an animated SVG child transform re-runs SVG
  // layout every frame and, in a long transcript, that pass alone saturates the main thread while a turn runs.
  { file: 'packages/client/ui-primitives/src/StateDot.module.css', includes: ['animation: dsh-state-dot-spin 1.5s linear infinite'], excludes: ['.spinnerMotion'] },
  { file: 'packages/client/ui-primitives/tests/state-dot-styles.client.spec.ts', includes: ['rotates the svg itself'] },
  { file: 'packages/client/ui-theme/src/wallpaper.ts', includes: ['TRANSPARENT_ATTR', 'data-dsh-transparent', 'WINDOW_MATERIAL_ATTR', 'data-dsh-window-material'] },
  { file: 'packages/client/ui-theme/src/styles/wallpaper.css', includes: ['html[data-dsh-transparent]', 'html[data-dsh-window-material]'] },
  // Motion call sites the alpha.2/rc.2 merges resolved toward upstream,
  // deleting the theme recipes desktop motion recipes (packages/client/ui-primitives) requires: FlipText on the
  // model/reasoning and transcript triggers, and the presence markers on
  // menus, disclosure bodies, the compact hover card, and the tooltip.
  { file: 'packages/client/ui-model-selection/src/client/ModelSelect.tsx', includes: ['<FlipText className={css.triggerLabel} text={modelLabel} />', '<FlipText className={css.triggerEffort} text={effortLabel} />'] },
  { file: 'packages/client/ui-model-selection/src/client/ModelSelect.module.css', includes: ["/* FlipText's recipe root is inline-grid;", ".triggerLabel[data-dsh-motion='flip'],", ".triggerEffort[data-dsh-motion='flip'] {", 'display: var(--dsh-composer-model-text-display, inline-grid);'] },
  { file: 'packages/client/ui-chat/src/client/settings/PreferenceRow.tsx', includes: ['<SettingsSelect'] },
  { file: 'packages/client/ui-primitives/src/Menu.tsx', includes: ['const { mounted, state } = usePresence(open)', "data-dsh-motion={contextual ? undefined : 'popover'}", 'data-state={contextual ? undefined : state}'] },
  { file: 'packages/client/ui-primitives/src/DisclosureRow.tsx', includes: ['const { mounted, state } = usePresence(open)', 'data-dsh-motion="fade"', 'data-state={state}'] },
  { file: 'packages/client/ui-input-trigger/src/client/MenuView.tsx', includes: ['const lastOpen = useRef(state)', 'lastOpenCrumbs', 'lastOpen.current = state', 'const view = state.open ? state : lastOpen.current', 'const { mounted, state: motionState } = usePresence(state.open)', 'data-dsh-motion="popover"', 'data-state={motionState}'] },
  { file: 'packages/client/ui-primitives/src/HoverCard.tsx', includes: ["const compactMotion = variant === 'compact' && !inline", 'usePresence(compactMotion && open)', "data-dsh-motion={compactMotion ? 'popover' : undefined}", "data-state={compactMotion ? cardState : closing ? 'closed' : 'open'}"] },
  { file: 'packages/client/ui-primitives/src/Tooltip.tsx', includes: ["data-dsh-motion=\"fade\"", 'data-state={state}', 'usePresence(requestedVisible && !disabled)'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css', includes: [':not([data-dsh-transparent])', '.heroWorkspaceRow', 'max-width: var(--dsh-composer-resized-width, var(--dsh-composer-card-max-width))', 'padding-inline-end: var(--dsh-chat-end-inset);', 'align-self: center'] },
  { file: 'packages/client/ui-conversation/src/client/ComposerBeam.tsx', includes: ['data-composer-beam', '--dsh-composer-beam-period', '--dsh-composer-beam-bloom-opacity', '--dsh-composer-beam-track-width', 'data-beam-breathing'] },
  { file: 'packages/client/ui-conversation/src/client/ComposerBeam.module.css', includes: ['.beamBloom::before', 'inset: -4px', 'blur(var(--dsh-composer-beam-glow-blur', '.beamStroke {', 'padding: var(--dsh-composer-beam-track-width', 'transparent 30%', '-webkit-mask-composite: source-in, xor', 'mask-composite: intersect, exclude', 'mask-composite: add', 'corner-shape: round'] },
  { file: 'packages/client/ui-chat/src/client/chat/StatsPills.tsx', includes: ['data-stats-line'] },
  // No-directory sessions (workspace-controller + ui-workspace tests): the Host
  // advertises the scratch cwd on the Workspace baseline, registering a
  // directory re-adopts its sessions, the hero picker offers "No workspace
  // folder", and the sidebar lists only Workspace members plus scratch tasks.
  { file: 'packages/api/workspace-controller/src/types.ts', includes: ['scratchCwd'] },
  { file: 'packages/api/workspace-controller/src/index.ts', includes: ['scratchWorkspaceCwd', "'no-workspace'"] },
  { file: 'packages/api/workspace-controller/src/client/model.ts', includes: ['scratchCwd'] },
  { file: 'packages/workspace/workspace/src/index.ts', includes: ['readoptableSessionIds'] },
  // The no-directory pick may be made while the Workspace list still shows its
  // loading status: connectScratchCwd waits for the baseline instead of
  // rejecting, so the chip does not silently fall back.
  { file: 'packages/client/ui-workspace/src/client/navigation.ts', includes: ['connectNoDirectory', 'connectScratchCwd', 'deleteWorkspace', 'scratchCwd', 'registerDirectoryAction', 'rowLabel'] },
  { file: 'packages/client/ui-workspace/src/client/tree.ts', includes: ['isNoDirectorySession', 'currentGroupKey', 'derivePinned', 'hoistPinned', 'PINNED_SECTION_KEY'] },
  { file: 'packages/client/ui-workspace/src/client/WorkspacePicker.tsx', includes: ['NO_DIRECTORY', 'onPickNoDirectory', 'action.picker !== false'] },
  // Archive visibility is separate from row count: an enabled empty manager
  // remains discoverable. Behavior coverage lives in workspace-browser tests.
  { file: 'packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.tsx', includes: ['TasksSectionHeader', 'connectNoDirectory', 'GroupSessionRun', 'showArchivedSection', 'PinnedSectionHeader', 'derivePinned'] },
  { file: 'packages/client/ui-workspace/src/client/ShowArchivedListRow.tsx', includes: ['showArchivedList'] },
  // Project Leads list among ordinary conversations; the row's title badge
  // seat carries their Project tag in every row state.
  { file: 'packages/client/ui-workspace/src/client/contract/slots.ts', includes: ["'sidebar.session.row.badge'"] },
  { file: 'packages/client/ui-workspace/src/client/rows/Rows.tsx', includes: ["renderSlot('sidebar.session.row.badge'", 'PinnedSectionHeader', 'css.context'] },
  // Directory actions, archived-Session deletion, and desktop session-jump bridge.
  { file: 'packages/client/ui-workspace/src/client/index.ts', includes: ["id: 'workspace.directory', target: 'workspace'", "id: 'session.delete', target: 'session'", 'onOpenSession'] },
  { file: 'packages/client/ui-workspace/src/client/rows/Rows.module.css', includes: ['.sessionRow .context'] },
  { file: 'packages/client/ui-workspace/tests/tree.client.spec.ts', includes: ["describe('pinned section'"] },
  { file: 'packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx', includes: ['leads the sidebar with a pinned section'] },
  // Project starts: Workspace rows list labelled directory actions, and the
  // New Session option opens a Lead carrying the typed draft.
  { file: 'packages/client/ui-conversation/src/client/contract/slots.ts', includes: ['HeroOptionsOwnerProps', 'openWithDraft'] },
  { file: 'packages/client/ui-workspace/src/client/locales.ts', includes: ['menu.noDirectory', 'section.pinned'], excludes: ['Ungrouped'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx', includes: ['selectNoDirectory', 'noDirectorySession'] },
  // First send: the glide starts in the send commit (no timer-released hold),
  // the Session header and transcript fade in, and the previous answer keeps
  // its actions until the next turn settles.
  { file: 'packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx', includes: ["stack.dataset.composerEntering = ''"], excludes: ['animation-play-state'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css', includes: ['conversation-enter-swap'], excludes: ['animation-play-state: paused', '-webkit-app-region: no-drag'] },
  // Caption band: seats and the titlebar cluster leave their blank space to the window drag region.
  { file: 'packages/client/ui-layout/src/client/AppFrame.module.css', includes: ['No app-region: its controls subtract themselves'] },
  // Phone overlay: the drawer pins an opaque canvas (the wallpaper theme caps
  // --dsw-alias-bg-base at 45%); the Git cluster clears the menu button and
  // steps out while the drawer is open.
  { file: 'packages/client/ui-layout/src/client/AppFrame.module.css', includes: ['--dsh-phone-drawer-canvas', '.frame[data-phone-sidebar] .titlebarTrailing'] },
  { file: 'packages/client/ui-layout/tests/caption-drag-regions.client.spec.ts', includes: ['leaves Session header seats and the titlebar cluster to the band'] },
  { file: 'apps/web/tests/caption-drag-dead-zones.e2e.ts', includes: ['dead no-drag', 'swallowed control'] },
  { file: 'apps/web/tsconfig.json', includes: ['tests/caption-drag-dead-zones.e2e.ts'] },
  { file: 'tsconfig.host.json', includes: ['apps/web/tests/caption-drag-dead-zones.e2e.ts'] },
  { file: 'packages/client/ui-chat/src/client/chat/TurnTailNodeView.tsx', includes: ['function revealTurn', 'revealTurn(snapshot) !== data.turn'] },
  { file: 'packages/client/ui-conversation/src/client/apply.ts', includes: ['selectNoDirectory', 'openNoDirectory'] },
  { file: 'packages/client/ui-conversation/src/client/locales.ts', includes: ['hero.noDirectory'] },
  // Desktop launcher recovery flag reaches normal profile boot, not only dumps.
  { file: 'apps/cli/src/args.ts', includes: ['skip-user-plugins', 'patches, skipUserPlugins, args'] },
  { file: 'packages/boot/app-boot/src/profile.ts', includes: ["options.bundles === 'template'", 'template?.bundles ?? dropRetiredBundles'] },
  { file: 'packages/boot/app-boot/src/profile-context.ts', includes: ["bundles: context.skipUserPlugins === true ? 'template' : 'manifest'"] },
  { file: 'apps/cli/src/dump-config.ts', includes: ['skipUserPlugins'] },
  { file: 'tsconfig.host.json', includes: ['packages/host/mcp-servers', 'packages/host/skill-inventory', 'packages/llm/llm-vision-fallback', 'packages/mcp/mcp-servers-file'] },
  { file: 'packages/api/workspace-controller/tsconfig.host.json', includes: ['../../util/home-paths'] },
  { file: 'packages/api/workspace-controller/package.json', includes: ['@deepseek-ai/dsh-home-paths'] },
  { file: 'tsconfig.base.json', includes: ['dsh-host-mcp-servers', 'dsh-host-skill-inventory', 'dsh-llm-vision-fallback', 'dsh-mcp-servers-file'] },
  // Desktop composition carries the browse rows in the shipped base, so the
  // upstream preset e2e must re-insert only the host row.
  { file: 'apps/cli/tests/web-agent-presets.e2e.ts', includes: ["{ id: 'directory-picker-browse', name: '@deepseek-ai/dsh-host-directory-picker-browse' }"] },
  // Hidden agent presets: DSHD's whale assistant registers an internal preset
  // (`hidden: true`) that must stay out of every mode picker while remaining
  // resolvable and mountable by id. The 0.1.7 registry rewrite dropped the
  // flag; these markers keep it from being merged back out.
  { file: 'packages/preset/agent-preset-registry/src/definition.ts', includes: ['hidden?: boolean'] },
  { file: 'packages/preset/agent-preset-registry/src/index.ts', includes: ['record.config.hidden === true', "row.hidden !== true || row.broken !== undefined"] },
  { file: 'packages/preset/agent-preset-registry/tests/registry.spec.ts', includes: ['keeps a healthy hidden preset off the roster'] },
  // Desktop-forked settings e2e drivers (SettingsSelect menus, section
  // navigation, zh boot copy, RPC interception).
  { file: 'apps/web/tests/settings-chrome.e2e.ts', includes: ['正在加载插件'] },
  // Desktop fork: the shipped web-app composition carries the browse rows, so
  // the scaffold's upstream -auto disable+insert pair must stay removed (it
  // duplicates the shipped client browse row and fails every boot sweep).
  // One full-height DSHD column owns guide and content; no second host or toggle.
  { file: 'packages/client/ui-layout/src/client/AppFrame.tsx', includes: ['surfaces: 0', 'data-window-drag-controls'], excludes: ["renderSlot('surfaces'"] },
  { file: 'packages/client/ui-surfaces/src/client/apply.ts', includes: ['openWorkspaceSurface', 'openResourceIn', 'openTabIn'], excludes: ['collapseRightPanel', 'ctx.layout.openSurfaces()'] },
  { file: 'packages/client/ui-sidebar-right/src/client/index.ts', includes: ['layout.openRightbar'], excludes: ['layout.closeSurfaces()'] },
  // Chromium merges every :has() invalidation set, so the covered-content rules of a navigator row end in a tagged compound, not `:not(.navigator)` alone.
  { file: 'packages/client/ui-sidebar-files/src/client/FilesBody.module.css', includes: ['> div:not(.navigator)'], excludes: ['> :not(.navigator)'] },
  // The vendored prebuilt Codex sidebar has no `src/`, so there is no source whose package-asset references could be read.
  { file: 'scripts/verify-client-packages.ts', includes: ["existsSync(resolve(root, dirname(declaration.manifest), 'src'))"] },
  { file: 'packages/client/ui-sidebar-right/src/client/shell/SidebarRight.tsx', includes: ['data-sidebar-right-guide-only'], excludes: ['restoreClassic'] },
  { file: 'packages/client/ui-titlebar/src/client/apply.ts', includes: ['toggleExpanded()'], excludes: ['layout.toggleSurfaces()'] },
  { file: 'packages/client/ui-titlebar/src/client/PanelToggles.tsx', includes: ['isSurfacesShortcut', 'rightbarShown'] },
  // Keyboard-shortcut adoption (keyboard-shortcuts card): explicit local-first
  // input policy, panel chords owned by the registry, terminal region marker.
  { file: 'packages/client/shortcuts/src/protocol.ts', includes: ["./policy.ts'"] },
  { file: 'packages/client/shortcuts/src/policy.ts', includes: ['localFirstProtected', 'local-first'] },
  { file: 'packages/client/shortcuts/src/client/registry.ts', includes: ['localFirstProtected', "'native-priority'"] },
  { file: 'packages/client/shortcuts/src/client/index.ts', includes: ['shortcutPolicy', "'local-first'"] },
  { file: 'packages/client/ui-titlebar/src/client/apply.ts', includes: ["'shortcuts'", 'surfaces.toggle', 'terminal.drawer.toggle'] },
  { file: 'packages/client/ui-titlebar/src/client/PanelToggles.tsx', includes: ['dataset.platform'] },
  { file: 'packages/client/ui-sidebar-right/src/client/shortcuts.ts', includes: ['DSHD: Ctrl+\\'] },
  { file: 'packages/client/ui-sidebar-terminal/src/client/index.ts', includes: ['terminal.drawer.toggle'] },
  { file: 'packages/client/ui-user-terminal/src/client/TerminalPane.tsx', includes: ['xterm'] },
  { file: 'packages/client/ui-user-terminal/src/client/ghostty/surface.ts', includes: ['isTerminalAppShortcut'] },
  // Loopback terminal links refuse embedded credentials (#506), matching the
  // desktop's own local-url.js policy; upstream checked the hostname only.
  { file: 'packages/client/ui-user-terminal/src/client/links.ts', includes: ['parsed.username', 'parsed.password'] },
  { file: 'packages/client/ui-user-terminal/tests/links.client.spec.ts', includes: ['user:pass@127.0.0.1'] },
  { file: 'packages/client/ui-files/src/client/FilePreview.tsx', includes: ["document.execCommand('redo')"] },
  { file: 'packages/client/ui-files/src/client/FileClosePrompt.tsx', includes: ["<p role=\"alert\">{t('error.write')}</p>"] },
  { file: 'packages/client/ui-files/src/client/desktop-file-state.ts', includes: ['editor?.pause()', 'editor?.resume()'] },
  { file: 'packages/client/ui-files/src/client/fileSaveCoordinator.ts', includes: ['pause(): Promise<boolean> | null', 'resume(): void'] },
  // Office preview routing (office-runtime card): binary Office files decline
  // the editable desktop viewer and the surfaces file editor, so the native
  // document preview claims them (Office→PDF, XLSX→Spreadsheet).
  { file: 'packages/client/ui-files/src/client/desktop-files.ts', includes: ['OFFICE_PREVIEW_EXTENSIONS', 'isOfficePreviewPath'] },
  { file: 'packages/client/ui-surfaces/src/client/apply.ts', includes: ['fileAddressFor', 'openResourceIn'] },
  { file: 'packages/client/ui-surfaces/src/client/SurfacesRoot.tsx', includes: ['openOfficeDocument'] },
  // Shared review diff renderer (P4 adoption): business-neutral unified/split
  // rows, wrap, sync scroll, and cancelable highlighting live in ui-primitives.
  // ui-deliverables keeps turn snapshots, ui-diff keeps Git state; both adapt
  // to the shared representation without cross-feature imports.
  { file: 'packages/client/ui-primitives/src/ReviewDiff.tsx', includes: ['data-review-view', 'data-diff-line', 'MAX_RENDERED_LINES'] },
  { file: 'packages/client/ui-primitives/src/ReviewDiff.module.css', includes: ['.add', '.del'] },
  { file: 'packages/client/ui-primitives/tests/review-diff.client.spec.tsx', includes: ['ReviewDiff'] },
  { file: 'packages/client/ui-deliverables/src/client/FileDiff.tsx', includes: ['ReviewDiff'] },
  { file: 'packages/client/ui-diff/src/client/review-hunks.ts', includes: ['ReviewHunk'] },
  { file: 'packages/client/ui-diff/src/client/DiffPanel.tsx', includes: ['ReviewDiff'] },
  { file: 'packages/client/ui-diff/src/client/shell.ts', includes: ["'eof'"] },
  { file: 'packages/client/ui-diff/src/client/locales.ts', includes: ["'view.split'", "'file.truncated'"] },
  { file: 'packages/client/ui-deliverables/src/client/locales.ts', includes: ["'diff.highlightSkipped'"] },
  // Diff highlight Worker (P4/D5): the first tokenize's per-rule scanner build
  // is one atomic ~50-200 ms call no inline slicing can interrupt, so the
  // shipped path tokenizes in a dedicated Worker built from an embedded ?raw
  // bundle; the main thread keeps a bounded sliced fallback.
  { file: 'packages/client/ui-primitives/src/markdown/highlight-engine.ts', includes: ['lineSpans', 'registerGrammarModules'] },
  { file: 'packages/client/ui-primitives/src/markdown/highlight.ts', includes: ['fetchGrammarModule', 'highlight-engine.ts'] },
  { file: 'packages/client/ui-primitives/src/markdown/highlight-jobs.ts', includes: ['dispatchHighlightJobs', 'highlight.worker.ts?raw'] },
  { file: 'packages/client/ui-primitives/src/markdown/highlight.worker.ts', includes: ["op: 'ready'", 'registerGrammarModules'] },
  { file: 'packages/client/ui-primitives/src/css-modules.d.ts', includes: ["'*.ts?raw'"] },
  { file: 'packages/client/ui-primitives/tsdown.config.ts', includes: ['highlight.worker.ts?raw'] },
  { file: 'benchmarks/review-diff/review-diff.bench.ts', includes: ['dsh.reviewDiff.slice', 'HIGHLIGHT_TASK_BUDGET_MS'] },
  { file: 'benchmarks/review-diff/fixtures.ts', includes: ['mixedHunks'] },
  { file: 'apps/web/tests/scaffold.ts', excludes: ['directory-picker-browse'] },
  { file: 'apps/web/tests/models-settings.e2e.ts', includes: ['llm.discoverModels'] },
  // Desktop fork: input.dock panels follow the drag-resized composer card.
  { file: 'apps/web/tests/composer-resize-dock.e2e.ts', includes: ['input.dock panels follow the composer drag width'] },
  // The composer-width e2e driver is host-plane; keep it out of the
  // client-registered apps/web tsc program so the phantom rootDir chain
  // (scaffold → dsh-session-snapshot → loader-smoke) cannot break build:lib.
  { file: 'apps/web/tsconfig.json', includes: ['composer-resize-dock.e2e.ts'] },
  // The conversation header uses More actions; the optional titlebar shortcut keeps the Session log capsule.
  { file: 'apps/web/tests/snapshots/agent-preset-selection/header.expected.md', excludes: ['button "Session log"'] },
  { file: 'package.json', includes: ['copy-ghostty-assets.mjs'] },
  // Composer typing effects (ui-conversation submission-settings): an
  // Appearance row slot on the upstream settings contract, a transient
  // echo/caret overlay on the Lexical composer (never its text DOM), and the
  // typing-fx preference fields inside the ui-conversation namespace.
  { file: 'packages/client/ui-settings/src/client/contract/slots.ts', includes: ["'settings.appearance.item'", 'SettingsAppearanceItemOwnerProps'] },
  { file: 'packages/client/ui-theme/src/client/index.ts', includes: ["'settings.appearance.item'"] },
  { file: 'packages/client/ui-theme/src/client/AppearanceSection.tsx', includes: ["renderSlot('settings.appearance.item'"] },
  { file: 'packages/client/ui-conversation/src/submission-settings.ts', includes: ['TYPING_FX_FIELD', 'TYPING_FX_EFFECTS', 'TYPING_FX_COLOR_SCHEMES', 'normalizeTypingFxStyle', 'NEXT_PROMPT_FIELD'] },
  { file: 'packages/client/ui-conversation/src/index.ts', includes: ['TYPING_FX_FIELD', 'DEFAULT_TYPING_FX_STYLE', 'applyNextPrompt'] },
  // Built-in follow-up suggestions share the ordinary composer and preferences.
  { file: 'packages/client/ui-conversation/src/next-prompt.ts', includes: ['applyNextPrompt', 'MAX_OUTPUT_TOKENS', 'NO_SUGGESTION_SENTINEL', 'containsModelMarkup'] },
  { file: 'packages/client/ui-conversation/tests/next-prompt.host.spec.ts', includes: ['leaked special-token tool markup', 'explicit sentinel'] },
  { file: 'packages/client/ui-conversation/src/next-prompt-contract.ts', includes: ['NEXT_PROMPT_ENDPOINT'] },
  { file: 'packages/client/ui-conversation/src/client/settings/NextPromptRow.tsx', includes: ['setNextPrompt'] },
  { file: 'packages/client/ui-conversation/src/client/input/submission-policy.ts', includes: ['typingFxStyle', 'setTypingFxConfiguration'] },
  { file: 'packages/client/ui-conversation/src/client/input/editor/typing-fx.ts', includes: ['typingFxInsertedText', 'MAX_TYPING_FX_ECHOES'] },
  { file: 'packages/client/ui-conversation/src/client/TypingFxLayer.tsx', includes: ['data-typing-fx-echo', 'registerUpdateListener'] },
  { file: 'packages/client/ui-conversation/src/client/TypingFxLayer.module.css', includes: ['dsh-typing-fx-drop', 'prefers-reduced-motion'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/InputBar.tsx', includes: ['TypingFxLayer'] },
  { file: 'packages/client/ui-conversation/src/client/input/editor/DraftEditor.tsx', includes: ['data-typing-fx-caret'] },
  { file: 'packages/client/ui-conversation/src/client/skeleton/InputBar.module.css', includes: ['caret-color: transparent'] },
  { file: 'packages/client/ui-conversation/src/client/settings/TypingFxRow.tsx', includes: ["'settings.appearance.item'", 'TypingFxModal'] },
  { file: 'packages/client/ui-conversation/src/client/settings/TypingFxModal.tsx', includes: ["'dsh-typing-fx'", 'data-typing-fx-root'] },
  { file: 'packages/client/ui-conversation/src/client/settings/TypingFxModal.module.css', includes: [] },
  { file: 'packages/client/ui-conversation/src/client/apply.ts', includes: ['TypingFxRow', "'settings.appearance.item'", 'typingFx: submissionPolicy.typingFx'] },
  { file: 'packages/client/ui-conversation/src/client/locales.ts', includes: ["'settings.typingFx.title'", "'settings.peakValley.title': '官方峰谷时段'"], excludes: ["'settings.peakValley.title': '官方峰谷时',"] },
  { file: 'packages/client/ui-conversation/tests/typing-fx.client.spec.ts', includes: ['diffInsertedText'] },
  { file: 'packages/client/ui-conversation/tests/typing-fx-layer.client.spec.tsx', includes: ['TypingFxLayer', 'data-typing-fx-echo'] },
  { file: 'packages/client/ui-conversation/tests/typing-fx-row.client.spec.tsx', includes: ['TypingFxRow'] },
  // Win32 drive selection in the in-app directory browser: the seam exports
  // the volume-picker sentinel and the browse backend answers it with the
  // enterable drive roots, prepending the crumb to every Win32 ancestry.
  // Upstream defers drive-root enumeration; the client half of this fork
  // (WINDOWS_VOLUME_ROOT in DirectoryBrowser.tsx) already renders it, so a
  // sync resolved towards upstream must not drop the host half silently.
  { file: 'packages/host/directory-picker/src/index.ts', includes: ['WINDOWS_VOLUME_ROOT'] },
  { file: 'packages/host/directory-picker-browse/src/index.ts', includes: ['WINDOWS_VOLUME_ROOT', 'volumeListing'] },
  { file: 'packages/host/directory-picker-browse/tests/service.spec.ts', includes: ['WINDOWS_VOLUME_ROOT'] },
  // Windows native chooser remains an opt-in alongside local/remote browsing.
  { file: 'packages/client/ui-directory-picker-browse/src/client/index.ts', includes: ['pickWorkspaceDirectory', 'createPickerPreferenceStore'] },
  { file: 'packages/client/ui-directory-picker-browse/src/client/DirectoryBrowser.tsx', includes: ['nativePicker', 'browser.nativePicker'] },
  // Global main panels get the content row only: only the Conversation owns
  // the shared titlebar row through the centerCol subgrid. Without the
  // row-2 seat a panel lands in row 1, inflates the caption band's track,
  // and buries its top under the titlebar chrome and the window-drag strip
  // (upstream AppFrame files; a sync resolved towards upstream must keep
  // the desktop seat).
  { file: 'packages/client/ui-layout/src/client/AppFrame.tsx', includes: ['css.mainPanel', 'data-main-panel'] },
  { file: 'packages/client/ui-layout/src/client/AppFrame.module.css', includes: ['.mainPanel {', 'grid-row: 2;'] },
  { file: 'packages/client/ui-layout/src/client/index.ts', includes: ['every other key renders inside the content row only'] },
  // The lightbox close control drops below the frameless caption band
  // (--dshd-wco-caption, published by harness-chrome-inject) instead of
  // stacking under the window close button; the fallback keeps plain-browser
  // placement unchanged.
  { file: 'packages/client/ui-primitives/src/ImageLightbox.module.css', includes: ['--dshd-wco-caption'] },
  // The guide tab (开始) draws the same capsule grid the surfaces empty state
  // uses — one picker language across both right-side docks — instead of the
  // upstream row-capsule list. Locale keys give the heading copy.
  { file: 'packages/client/ui-sidebar-right/src/client/tabs/guide/GuideBody.tsx', includes: ['ShippedGuide', 'css.grid'] },
  { file: 'packages/client/ui-sidebar-right/src/client/tabs/guide/GuideBody.module.css', includes: ['.grid {', 'aspect-ratio: 1 / 1'] },
  { file: 'packages/client/ui-sidebar-right/src/client/locales.ts', includes: ["'tab.guide.heading'"] },
  { file: 'packages/client/ui-sidebar-right/src/client/index.ts', includes: ['locale: NS', 'PROJECTS_PANEL_ID', 'openInProjectsPanel'] },
  { file: 'packages/client/ui-sidebar-right/src/client/shell/RightbarRoot.tsx', includes: ["info.activePanelId === 'projects'"] },
  { file: 'packages/client/ui-settings-general/src/client/index.ts', includes: ['leaveProjectPanel'] },
  // ui-preview reads sidebarRightTabs via ctx.get at apply time; upstream's
  // inject list omits it because the web profile disables the Browser type
  // anyway. On our web+desktop profile the entry must register, so the
  // service is a declared injection and the get always resolves.
  { file: 'packages/client/ui-preview/src/client/apply.ts', includes: ["'sidebarRightTabs'"] },
  // The app frame's bg-base carries alpha (transparent-window product); a
  // docked rightbar pane painting it again double-darkens the column, and
  // every occupant root repeating it adds a third. The panel scopes the token
  // to transparent inside docked hosts so the frame's single ground shows
  // through; floats keep their own ground.
  { file: 'packages/client/ui-sidebar-right/src/client/shell/SidebarRight.module.css', includes: ['--dsw-alias-bg-base: transparent'] },
  // The sidebar terminal screen feeds its computed background into the xterm
  // theme; inside the merged dock bg-base resolves transparent, so the well
  // follows the dedicated terminal-pane token instead — the Appearance
  // terminal-opacity slider keeps it readable over the wallpaper.
  { file: 'packages/client/ui-sidebar-terminal/src/client/terminal.module.css', includes: ['--dsw-alias-terminal-pane'] },
  // A provider that reports itself overloaded (no status number survives pi-ai's flattening) is a transient SERVER
  // failure the retry policy retries, not a non-retryable PI_AI_ERROR that ends the turn.
  { file: 'packages/llm/llm-pi-ai/src/stream.ts', includes: ['over capacity|at capacity|temporarily unavailable'] },
  { file: 'packages/llm/llm-pi-ai/tests/convert.spec.ts', includes: ['reports itself overloaded'] },
  // Retained experimental Team embedding for existing consumers. Project no longer
  // mounts or filters it: the Project rail and native Team UI are independent.
  { file: 'packages/experimental/client-ui-agent-team/src/client/mount.ts', includes: ['readonly embedded?: boolean'] },
  { file: 'packages/experimental/client-ui-agent-team/src/client/TeamAction.tsx', includes: ['activity?.embedded === true'] },
  { file: 'packages/experimental/client-ui-agent-team/src/client/TeamEmbedded.tsx', includes: ['export function TeamEmbedded', 'data-team-embedded'] },
  { file: 'packages/experimental/client-ui-agent-team/src/client/TeamAction.module.css', includes: ['.embedded .body'] },
  { file: 'packages/experimental/client-ui-agent-team/src/client/index.ts', includes: ['TeamEmbedded'] },
  { file: 'packages/experimental/client-ui-agent-team/tests/team-action.client.spec.tsx', includes: ['embedded Team'] },
  // 0.2.2-rc.1 sync. The terminal's Ghostty wasm and fonts are served from beside its bundle: the revisioned
  // package-asset route only knows images, and without this fallback the terminal would load nothing.
  { file: 'packages/client/modules/src/index.ts', includes: ['BUNDLE_SIDE_ASSET_TYPES', 'bundleSideAssetResponse'] },
  { file: 'packages/client/modules/tests/node-half.client.spec.ts', includes: ['serves Ghostty wasm beside a registered client bundle'] },
  // A menu opened while nothing held the keyboard captured the page body as its opener; focus still returns to its control.
  { file: 'packages/client/ui-primitives/src/Menu.tsx', includes: ['trigger !== document.body'] },
  // Types the desktop's `onChange={next => ...}` call sites need.
  { file: 'packages/client/ui-primitives/src/Switch.tsx', includes: ['ControlledSwitchProps', 'NativeSwitchProps'] },
  // Pinned-section rows carry no pin marker of their own (the section already says pinned).
  { file: 'packages/client/ui-workspace/src/client/rows/Rows.tsx', includes: ['node.context === undefined && <PinnedIndicator', "const canCreate = useRemoteAccess('session/create')"] },
  // The composer parks its own draft attachments across a Session switch and releases the unsettled send's.
  { file: 'packages/client/ui-conversation/src/client/input/facade.ts', includes: ['const unsettled = new Set(sending.attachmentIds)', 'frozen(phase)'] },
  { file: 'packages/client/ui-conversation/tests/composer-seat-styles.client.spec.ts', includes: ['lifted only while a trigger menu is open'] },
  // A model catalog notification refreshes the Session directories too, not only the host catalog.
  { file: 'packages/client/ui-model-selection/src/client/service.ts', includes: ["ctx.remote.$on('llm/models-updated', refresh)"] },
  // The reload control of a document preview locks (spinner, aria-busy, disabled) while it loads.
  { file: 'packages/client/ui-sidebar-documentpreview/src/client/TextPreview.tsx', includes: ['loading={current?.loading === true}'] },
  // Desktop-only Host endpoints a viewer must never reach.
  { file: 'packages/experimental/liveshare/src/endpoint-classification.ts', includes: ["'skillInventory/create': 'owner-only'", "'session/setPresentation': 'owner-only'"] },
  // A rejected request with zero billable tokens or CONTEXT_WINDOW_EXCEEDED drops the stale pressure sample instead of showing 0% occupancy.
  { file: 'packages/llm/token-meter/src/usage-projection.ts', includes: ['CONTEXT_WINDOW_EXCEEDED_CODE', 'stateVersion: 6'] },
  { file: 'packages/llm/token-meter/tests/token-usage-projection.spec.ts', includes: ['does not display zero occupancy when the provider rejects the request as too long'] },
  // Orca-style Bots sidebar sections above/below Workspaces inside the shared
  // sidebar scrollport, with nested-scroller wheel handoff and projects-first reorder.
  { file: 'packages/client/ui-sidebar/src/client/contract/slots.ts', includes: ["'sidebar.sections.before'", "'sidebar.sections.after'"] },
  { file: 'packages/client/ui-sidebar/src/client/index.ts', includes: ["'sidebar.sections.before'", "'sidebar.sections.after'"] },
  { file: 'packages/client/ui-sidebar/src/client/SidebarRoot.tsx', includes: ["'sidebar.sections.before'", "'sidebar.sections.after'", 'data-sidebar-sections-before', 'data-sidebar-sections-after'] },
  { file: 'packages/client/ui-sidebar/src/client/SidebarRoot.module.css', includes: ['.sectionsBefore', '.sectionsAfter', "data-sidebar-projects-first='true'"] },
  { file: 'packages/client/ui-sidebar/src/client/scroll-handoff.ts', includes: ['data-sidebar-nested-scroller'] },
  { file: 'packages/client/ui-settings-general/src/client/WhaleAssistantRow.tsx', includes: ['whaleAssistantEnabled !== false'] },
  // Subagent catalog renders inside the AppFrame caption band and fixed popover:
  // keep -webkit-app-region: no-drag holes on both .root and .menu.
  {
    file: 'packages/client/ui-subagent/src/client/SubagentCatalog.module.css',
    includes: ['-webkit-app-region: no-drag;', '.switcherTrigger', '.menu'],
  },
  // Session panel toggle sits in the titlebar trailing cluster (between ui-git
  // at 20 and ui-titlebar panel toggles at 40) and bridges session indicators.
  {
    file: 'packages/client/ui-session-panel/src/client/index.ts',
    includes: ["name: 'shell.titlebar.trailing'", "id: 'session-panel'", 'order: 30'],
    excludes: ["name: 'conversation.session.header.utilities'"],
  },
  {
    file: 'packages/client/ui-session-panel/src/client/SessionPanelToggle.tsx',
    includes: ['SessionProvider', 'usePanelInfo', 'useSessions', 'data-session-panel-toggle'],
  },
  {
    file: 'packages/client/ui-session-panel/src/client/SessionPanelToggle.module.css',
    includes: ['.trigger[data-session-panel-toggle]', 'width: 32px;', 'height: 32px;', '-webkit-app-region: no-drag;'],
  },
  // Glob fixed-depth --max-depth pruning and target-directory cwd execution for cross-workdir relative globs.
  { file: 'packages/fs/tool-fs-search/src/glob.ts', includes: ['export function deriveGlobMaxDepth', '--max-depth=${maxDepth}', 'async function resolveGlobSearchTarget', 'isInsideVcsExclude'] },
  { file: 'packages/fs/tool-fs-search/src/search-core.ts', includes: ['export interface RipgrepRunOptions', 'const spawnCwd = options?.cwd ?? workdir'] },
  { file: 'packages/fs/tool-fs-search/src/index.ts', includes: ['deriveGlobMaxDepth', 'RipgrepRunOptions'] },
  { file: 'packages/fs/tool-fs-search/tests/integration.spec.ts', includes: ['prunes fixed-depth relative patterns with --max-depth', 'matches relative multi-segment globs when path is an absolute directory outside workdir'] },
  // Bot session fork into focus directory: session.fork accepts explicit workspaceId/cwd and agentPreset: null,
  // ui-workspace exposes resolveSessionFork + hides unsupported owned actions, and ui-chat delegates forkAt to ownerFork.
  { file: 'packages/api/session-controller/src/types.ts', includes: ['readonly workspaceId?: WorkspaceId', 'readonly agentPreset?: string | null'] },
  { file: 'packages/api/session-controller/src/commands.ts', includes: ['session.fork accepts workspaceId or cwd, not both', 'resolveForkTarget(', 'request.agentPreset === null'] },
  { file: 'packages/api/session-controller/src/client/contract/sessions.ts', includes: ['workspaceId?: WorkspaceId', 'agentPreset?: string | null'] },
  { file: 'packages/api/session-controller/src/client/sessions/manager.ts', includes: ['workspaceId?: WorkspaceId', 'agentPreset?: string | null', 'placeholderCwd'] },
  { file: 'packages/api/session-controller/src/client/sessions/service.ts', includes: ['workspaceId: opts.workspaceId', 'agentPreset: opts.agentPreset'] },
  { file: 'packages/client/ui-workspace/src/client/navigation.ts', includes: ['export interface OwnedSessionForkOptions', 'resolveSessionFork(sessionId: SessionId)', 'readonly fork?: (sessionId: SessionId, options?: OwnedSessionForkOptions)'] },
  { file: 'packages/client/ui-workspace/src/client/session-actions/context-menus.tsx', includes: ['!isNavigationOwned(target.sessionId)', "uiWorkspace.resolveSessionAction(target.sessionId, 'rename') === undefined"] },
  { file: 'packages/client/ui-workspace/src/client/shortcuts.ts', includes: ["if (target.presentation !== undefined) return { status: 'blocked', reason: t('shortcut.noSession') }"] },
  { file: 'packages/client/ui-chat/src/client/apply.ts', includes: ['const ownerFork = typeof resolveSessionFork', 'ownerFork({ atSeq: seq, increaseTitle: true, onCreated, open: true })'] },
  ...WAVE1_FORK_FILE_MARKERS,
  ...WAVE2_FORK_FILE_MARKERS,
  ...WAVE3_FORK_FILE_MARKERS,
  ...WAVE4_FORK_FILE_MARKERS,
  ...WAVE5_FORK_FILE_MARKERS,
];

/**
 * @param {string} vendorRoot
 * @param {string} rel
 * @returns {string}
 */
function readRel(vendorRoot, rel) {
  return fs.readFileSync(path.join(vendorRoot, ...rel.split('/')), 'utf8');
}

/**
 * @param {string} text
 * @param {string} id
 * @returns {string | null}
 */
function rowBlock(text, id) {
  const pattern = new RegExp(`^\\s*- id: ${id}\\s*$`, 'm');
  const match = pattern.exec(text);
  if (!match) {
    return null;
  }
  const start = match.index;
  const after = text.slice(start + match[0].length);
  const next = after.search(/^\s*- id:/m);
  return text.slice(start, start + match[0].length + (next === -1 ? after.length : next));
}

/**
 * @param {string} vendorRoot
 * @param {string} npmVersion
 */
function assertDesktopForks(vendorRoot, npmVersion) {
  const missing = [];
  const webApp = JSON.parse(readRel(vendorRoot, 'packages/bundle/web-app/package.json'));
  const baseApp = JSON.parse(readRel(vendorRoot, 'packages/bundle/base/package.json'));
  const deps = {
    ...baseApp.dependencies,
    ...baseApp.devDependencies,
    ...webApp.dependencies,
    ...webApp.devDependencies,
  };
  const clientTsconfig = readRel(vendorRoot, 'tsconfig.client.json');
  const layout = readRel(vendorRoot, 'packages/client/ui-layout/src/client/index.ts');
  const scoped = readRel(vendorRoot, 'packages/client/ui-renderer/src/client/scoped-slots.tsx');

  for (const pkg of DESKTOP_PACKAGES) {
    const manifestPath = path.join(vendorRoot, ...pkg.dir.split('/'), 'package.json');
    if (!fs.existsSync(manifestPath)) {
      missing.push(pkg.dir);
      continue;
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.name !== pkg.name) {
      throw new Error(`${pkg.dir} name is ${manifest.name}, expected ${pkg.name}`);
    }
    if (manifest.version !== npmVersion) {
      throw new Error(`${pkg.dir} version is ${manifest.version}, expected ${npmVersion}`);
    }
    if (!deps[pkg.name]) {
      throw new Error(`bundle package.json is missing ${pkg.name}`);
    }
    if (pkg.dir.startsWith('packages/client/') && !clientTsconfig.includes(`./${pkg.dir}`)) {
      throw new Error(`tsconfig.client.json is missing ${pkg.dir}`);
    }
  }
  if (missing.length > 0) {
    throw new Error(`missing desktop packages: ${missing.join(', ')}`);
  }

  const files = new Map();
  for (const row of COMPOSITION_ROWS) {
    if (!files.has(row.file)) {
      files.set(row.file, readRel(vendorRoot, row.file));
    }
    const block = rowBlock(files.get(row.file), row.id);
    if (!block) {
      throw new Error(`${row.file} is missing composition id ${row.id}`);
    }
    if (!block.includes(row.name)) {
      throw new Error(`${row.file} id ${row.id} does not name ${row.name}`);
    }
    for (const snippet of row.configIncludes || []) {
      if (!block.includes(snippet)) {
        throw new Error(`${row.file} id ${row.id} is missing ${snippet}`);
      }
    }
  }

  for (const marker of LAYOUT_MARKERS) {
    if (!layout.includes(marker)) {
      throw new Error(`ui-layout is missing ${marker}`);
    }
  }
  if (!scoped.includes('session-maybe') || !scoped.includes("{ key: '' }")) {
    throw new Error('scoped-slots.tsx no longer binds session-maybe to an empty string');
  }

  for (const marker of FORK_FILE_MARKERS) {
    const text = readRel(vendorRoot, marker.file);
    for (const snippet of marker.includes || []) {
      if (!text.includes(snippet)) {
        throw new Error(`${marker.file} no longer contains ${JSON.stringify(snippet)}`);
      }
    }
    for (const snippet of marker.excludes || []) {
      if (text.includes(snippet)) {
        throw new Error(`${marker.file} must not contain ${JSON.stringify(snippet)}`);
      }
    }
  }
}

module.exports = {
  DESKTOP_PACKAGES,
  COMPOSITION_ROWS,
  FORK_FILE_MARKERS,
  assertDesktopForks,
};
