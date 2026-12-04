'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DESKTOP_PACKAGES,
  COMPOSITION_ROWS,
  FORK_FILE_MARKERS,
  assertDesktopForks,
} = require('./harness-desktop-forks');
const { WAVE1_FORK_FILE_MARKERS } = require('./harness-desktop-forks-wave1');
const { WAVE2_FORK_FILE_MARKERS } = require('./harness-desktop-forks-wave2');
const { WAVE3_FORK_FILE_MARKERS } = require('./harness-desktop-forks-wave3');
const { WAVE4_FORK_FILE_MARKERS } = require('./harness-desktop-forks-wave4');
const { WAVE5_FORK_FILE_MARKERS } = require('./harness-desktop-forks-wave5');

function writeFile(root, rel, content) {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function makeFixture(t, npmVersion = '0.1.0-rc.5') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-forks-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const deps = {};
  const clientRefs = [];
  for (const pkg of DESKTOP_PACKAGES) {
    writeFile(root, `${pkg.dir}/package.json`, `${JSON.stringify({ name: pkg.name, version: npmVersion }, null, 2)}\n`);
    deps[pkg.name] = 'workspace:^';
    if (pkg.dir.startsWith('packages/client/')) {
      clientRefs.push(`    { "path": "./${pkg.dir}" }`);
    }
  }
  writeFile(root, 'packages/bundle/web-app/package.json', `${JSON.stringify({ dependencies: deps }, null, 2)}\n`);
  writeFile(root, 'packages/bundle/base/package.json', `${JSON.stringify({ dependencies: deps }, null, 2)}\n`);
  writeFile(root, 'tsconfig.client.json', `{\n  "references": [\n${clientRefs.join(',\n')}\n  ]\n}\n`);
  writeFile(root, 'packages/bundle/base/cordis.patch.yml', [
    '- insert:',
    '    - id: dsh-deepseek-tools',
    '      name: dsh-deepseek-tools',
    '    - id: llm-vision-fallback',
    "      name: '@deepseek-ai/dsh-llm-vision-fallback'",
    '      config:',
    '        maxOutputTokens: 2048',
    '        timeoutMs: 120000',
    '    - id: mcp-servers-file',
    "      name: '@deepseek-ai/dsh-mcp-servers-file'",
    '    - id: session-query-sqlite',
    "      name: '@deepseek-ai/dsh-session-query-sqlite'",
    '      config:',
    '        preparedSessionCacheSize: 1',
    '',
  ].join('\n'));
  const webRows = COMPOSITION_ROWS
    .filter((row) => row.file === 'packages/bundle/web-app/cordis.patch.yml')
    .map((row) => `    - id: ${row.id}\n      name: '${row.name}'`)
    .join('\n');
  writeFile(root, 'packages/bundle/web-app/cordis.patch.yml', `- insert:\n${webRows}\n`);
  writeFile(root, 'packages/client/ui-layout/src/client/index.ts', [
    "export interface TitlebarTrailingOwnerProps { surfaces: number }",
    "    'surfaces': { kind: 'single', scope: 'session-maybe' },",
    "    'shell.titlebar.trailing': { kind: 'list', scope: 'root' },",
    "    'shell.terminalDrawer': { kind: 'single', scope: 'session-maybe' },",
    '',
  ].join('\n'));
  writeFile(root, 'packages/client/ui-layout/src/client/AppFrame.tsx', [
    'return <div className={css.mainPanel} data-main-panel>{panel}</div>',
    'surfaces: layoutInfo.surfaces,',
    'data-window-drag-controls',
    '',
  ].join('\n'));
  writeFile(root, 'packages/client/ui-surfaces/src/client/apply.ts', [
    "name: 'surfaces'",
    'SurfacesRoot',
    'openClassicSurfaces',
    'collapseRightPanel',
    'ctx.layout.openSurfaces()',
    '',
  ].join('\n'));
  writeFile(root, 'packages/client/ui-titlebar/src/client/apply.ts', "ctx.layout.toggleSurfaces()\n");
  writeFile(root, 'packages/client/ui-titlebar/src/client/PanelToggles.tsx', 'isSurfacesShortcut\n');
  writeFile(root, 'packages/client/ui-renderer/src/client/scoped-slots.tsx', [
    "  const scopedStoreBinding = scope === 'session-maybe' && scopeBinding?.key === undefined ? { key: '' } : scopeBinding",
    '',
  ].join('\n'));
  const written = new Set();
  const extraByFile = new Map();
  for (const entry of [
    ...WAVE1_FORK_FILE_MARKERS,
    ...WAVE2_FORK_FILE_MARKERS,
    ...WAVE3_FORK_FILE_MARKERS,
    ...WAVE4_FORK_FILE_MARKERS,
    ...WAVE5_FORK_FILE_MARKERS,
  ]) {
    const extra = (entry.includes || []).join('\n');
    if (extra) extraByFile.set(entry.file, `${extraByFile.get(entry.file) || ''}${extra}\n`);
  }
  for (const marker of FORK_FILE_MARKERS) {
    if (written.has(marker.file)) continue;
    written.add(marker.file);
    const content = {
      'packages/client/ui-theme/src/theme-settings.ts': 'minimalMode minimalModeSuggestions minimalModeSnoozedUntil\n',
      'packages/client/ui-theme/src/appearance-apply.ts': 'data-dsh-minimal dsh:render-mode WINDOW_MATERIAL_ATTR\n',
      'packages/client/ui-theme/src/client/startup-responsiveness.ts': 'observeStartupResponsiveness maxFrameSamples dsh:render-resume\n',
      'packages/client/ui-theme/src/client/minimal-mode-lifecycle.ts': 'claimSuggestion stopWaiting\n',
      'packages/client/ui-layout/src/client/MinimalModePrompt.tsx': 'minimal.prompt.enable minimal.prompt.never\n',
      'packages/client/ui-primitives/src/reduced-effects.ts': 'useMinimalMode dsh:render-mode\n',
      'packages/experimental/plugin-market-bundle/cordis.patch.yml': 'DSHD_PLUGIN_MARKET_INDEX\n',
      'packages/client/ui-conversation/src/client/skeleton/EmptyHero.tsx': 'data-dsh-hero-headline\ndata-dsh-hero-preview\ndata-dsh-hero-mark\n',
      'packages/client/ui-sidebar/src/client/SidebarRoot.tsx': "data-dsh-panel={id}\ndata-dsh-sidebar\ndata-dsh-sidebar-new\ndata-dsh-sidebar-brand-identity\ndata-dsh-sidebar-toggle\n'sidebar.sections.before'\n'sidebar.sections.after'\ndata-sidebar-sections-before\ndata-sidebar-sections-after\n",
      'packages/client/ui-sidebar/src/client/contract/slots.ts': "'sidebar.sections.before': { kind: 'list' }\n'sidebar.sections.after': { kind: 'list' }\n",
      'packages/client/ui-sidebar/src/client/SidebarRoot.module.css': ".sectionsBefore {}\n.sectionsAfter {}\n:global(html[data-sidebar-projects-first='true']) .regionArea > .workspacesSlot { order: -1; }\n",
      'packages/client/ui-sidebar/src/client/scroll-handoff.ts': "node.hasAttribute('data-sidebar-nested-scroller')\n",
      'packages/client/ui-settings-general/src/client/WhaleAssistantRow.tsx': 'setEnabled(config?.whaleAssistantEnabled !== false)\n',
      'packages/client/ui-subagent/src/client/SubagentCatalog.module.css': '.root { -webkit-app-region: no-drag; }\n.switcherTrigger {}\n.menu { -webkit-app-region: no-drag; }\n',
      'packages/client/ui-session-panel/src/client/index.ts': "name: 'shell.titlebar.trailing'\nid: 'session-panel'\norder: 30\n",
      'packages/client/ui-session-panel/src/client/SessionPanelToggle.tsx': 'SessionProvider usePanelInfo useSessions data-session-panel-toggle\n',
      'packages/client/ui-session-panel/src/client/SessionPanelToggle.module.css': '.trigger[data-session-panel-toggle] { width: 32px; height: 32px; -webkit-app-region: no-drag; }\n',
      'packages/client/ui-plugin-manager/src/client/PluginManagerPage.tsx': 'data-plugin-back\n',
      'packages/client/ui-settings-general/src/client/SettingsRoot.tsx': 'data-dsh-settings-close\n',
      'packages/client/ui-primitives/src/markdown/MarkdownText.tsx': 'renderCodeFence MarkdownCodeFenceRenderer\n',
      'packages/client/ui-chat/src/index.ts': "DSHD_WHALE_UI_ENABLED name: 'whale-ui' renderUiTool\n",
      'packages/client/ui-chat/src/client/chat/AssistantMarkdown.tsx': 'OpenUiFrame renderCodeFence\n',
      'packages/experimental/agent-team/src/index.ts': 'registerManagedPolicy\n',
      'packages/experimental/agent-team/src/managed.ts': 'ManagedTeamController\n',
      'packages/experimental/agent-team/src/types.ts': 'PrepareTeamMemberRequest\n',
      'packages/subagent/subagent/src/index.ts': 'registerContinuationPolicy\n',
      'packages/subagent/tool-subagent/src/index.ts': "'subagent/delegate'\nctx.serial('subagent/delegate'\n",
      'packages/subagent/subagent/src/descriptor.ts': 'agentPreset admissionPolicy\n',
      'packages/api/session-controller/src/index.ts': 'registerManagedPolicy bindManagedSession\n',
      'packages/client/ui-sidebar/src/client/index.ts': "selectTab\n'sidebar.sections.before'\n'sidebar.sections.after'\n",
      'packages/client/ui-primitives/src/index.ts': "export { SettingsSelect } from './SettingsSelect.tsx'\nexport { ReviewDiff } from './ReviewDiff.tsx'\n",
      'packages/client/ui-primitives/src/SettingsSelect.tsx': "material={block ? 'solid' : 'translucent'}\n",
      'packages/client/ui-primitives/src/Input.tsx': "variant?: 'default' | 'form'\n",
      'packages/client/ui-primitives/src/Button.tsx': "shape?: 'rounded' | 'pill'\n",
      'packages/client/ui-settings-models/src/client/ModelRow.tsx': 'Input variant="form"\n',
      'packages/client/ui-settings-models/src/client/ModelsSection.module.css': '--dsw-radius-dialog\n@container (max-width: 480px)\n',
      'packages/client/ui-settings-models/src/client/ProviderEditor.tsx': 'inherited.length === 0 ? undefined : catalogProps.onReset\n',
      'packages/client/ui-settings-models/src/client/ModelListEditor.tsx': 'onReset?: (() => void) | undefined\n',
      'packages/client/ui-settings-models/tests/provider-form.client.spec.tsx': 'offers no restore for a declared route with nothing to inherit\n',
      'packages/client/ui-primitives/src/ReviewDiff.tsx': 'export const MAX_RENDERED_LINES = 5000\ndata-review-view\ndata-diff-line\n',
      'packages/client/ui-primitives/src/ReviewDiff.module.css': '.add {}\n.del {}\n',
      'packages/client/ui-primitives/tests/review-diff.client.spec.tsx': 'import { ReviewDiff }\n',
      'packages/client/ui-deliverables/src/client/FileDiff.tsx': 'import { ReviewDiff }\n',
      'packages/client/ui-diff/src/client/review-hunks.ts': 'import type { ReviewHunk }\n',
      'packages/client/ui-diff/src/client/DiffPanel.tsx': 'import { ReviewDiff }\n',
      'packages/client/ui-diff/src/client/shell.ts': "kind: 'context' | 'add' | 'del' | 'eof'\n",
      'packages/client/ui-diff/src/client/locales.ts': "'view.split': '分栏视图',\n'file.truncated': '仅显示前 {count} 行',\n",
      'packages/client/ui-deliverables/src/client/locales.ts': "'diff.highlightSkipped': '部分内容过大，未语法高亮',\n",
      'packages/client/ui-primitives/src/markdown/highlight-engine.ts': 'export function lineSpans() {}\nexport function registerGrammarModules() {}\n',
      'packages/client/ui-primitives/src/markdown/highlight.ts': "export function fetchGrammarModule() {}\nimport './highlight-engine.ts'\n",
      'packages/client/ui-primitives/src/markdown/highlight-jobs.ts': "export function dispatchHighlightJobs() {}\nimport('./highlight.worker.ts?raw')\n",
      'packages/client/ui-primitives/src/markdown/highlight.worker.ts': "{ op: 'ready' }\nregisterGrammarModules\n",
      'packages/client/ui-primitives/src/css-modules.d.ts': "declare module '*.ts?raw' {}\n",
      'packages/client/ui-primitives/tsdown.config.ts': 'highlight.worker.ts?raw\n',
      'benchmarks/review-diff/review-diff.bench.ts': "dsh.reviewDiff.slice\nconst HIGHLIGHT_TASK_BUDGET_MS = 50\n",
      'benchmarks/review-diff/fixtures.ts': 'export function mixedHunks() {}\n',
      'packages/client/ui-settings-mcp/src/client/McpSection.tsx': 'export const editor = () => <SettingsSelect variant="block" className={`${css.dangerAction} ${css.editorModal}`} />;\nconst clean = cleanErrorText(joinValidationErrors(["a"]));\n',
      'packages/client/ui-settings-skills/src/client/SkillsSection.tsx': 'export const filter = () => <><SettingsSelect aria-label="source" /><span className={css.actionSpacer} /></>;\nconst missingRequired = false;\n',
      'packages/client/ui-settings-general/src/client/CloseBehaviorRow.tsx': 'export const close = () => <SettingsSelect aria-label="close" />\n',
      'packages/client/ui-settings-general/src/client/AutoStartDesktopRow.tsx': 'export const autoStart = () => <SettingsSelect aria-label="auto-start" />\n',
      'packages/client/ui-settings-general/src/client/HarnessRestartRow.tsx': 'export const restart = () => <SettingsSelect aria-label="restart" />\n',
      'packages/client/ui-settings-general/src/client/AboutSection.tsx': 'export function AboutSection() { return shell.openDshHome(), config.downloadRoute }\n',
      'packages/client/ui-settings-general/src/client/SettingsRoot.module.css': '.navCell.active { background: var(--dsw-specific-sidebar-nav-item-active-accent); }\n.navIcon {\n  flex: none;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  width: 16px;\n  height: 16px;\n}\n',
      'packages/client/ui-settings-general/src/client/RemoteWorkspaceRow.tsx': 'export const remote = () => shell.saveConfig({ remoteWorkspaceEnabled: next })\n',
      'packages/client/ui-settings-general/src/client/RemoteWorkspaceRow.module.css': '.row { display: flex; padding: 14px 0; }\n.title { font-weight: 500; }\n',
      'packages/client/ui-settings-general/src/client/DshImRow.tsx': 'export const im = () => shell.saveConfig({ dshImEnabled: next })\n',
      'packages/client/ui-settings-general/src/client/DshImRow.module.css': '.row { display: flex; padding: 14px 0; }\n.title { font-weight: 500; }\n',
      'packages/client/ui-settings-general/src/client/AcpAgentsRow.tsx': 'export const acp = () => shell.saveConfig({ acpAgentsEnabled: next })\n',
      'packages/client/ui-settings-general/src/client/AcpAgentsRow.module.css': '.row { display: flex; padding: 14px 0; }\n.title { font-weight: 500; }\n',
      'packages/client/ui-settings-general/src/client/ProjectRow.tsx': "export const project = () => shell.saveConfig({ projectEnabled: next }) && t('project.help')\n",
      'packages/client/ui-settings-general/src/client/ProjectRow.module.css': '.row { display: flex; padding: 14px 0; }\n.title { font-weight: 500; }\n',
      'packages/client/ui-settings-general/src/client/ApprovalPopupRow.tsx': "export const popup = () => shell.saveConfig({ approvalPopupEnabled: next }) && t('approvalPopup.title')\n",
      'packages/client/ui-settings-general/src/client/index.ts': "import { RemoteWorkspaceRow } from './RemoteWorkspaceRow.tsx'\nimport { ProjectRow } from './ProjectRow.tsx'\nimport { DshImRow } from './DshImRow.tsx'\nimport { AcpAgentsRow } from './AcpAgentsRow.tsx'\nimport { ApprovalPopupRow } from './ApprovalPopupRow.tsx'\nleaveProjectLead\nleaveProjectPanel\n",
      'packages/client/ui-settings-general/src/client/locales.ts': "'remoteWorkspace.title': '远程工作区（SSH）',\n'project.help': 'Project',\n'dshIm.title': '消息渠道（IM）',\n'acpAgents.title': '外部智能体（ACP）',\n'approvalPopup.title': '最小化时弹出审批窗口',\n'features.intro': 'Wisle 后台服务',\n'pet.tab.desktop': 'Appearance & behavior',\n'pet.whaleAssistantDesc': 'under Whale',\n",
      'packages/client/ui-settings-general/src/client/desktop-shell.ts': 'remoteWorkspaceEnabled?: boolean\nprojectEnabled?: boolean\nrestartCancelled?: boolean\ndshImEnabled?: boolean\nacpAgentsEnabled?: boolean\napprovalPopupEnabled?: boolean\n',
      'packages/client/locale/src/client/LanguageRow.tsx': 'export const language = () => <SettingsSelect aria-label="language" />\n',
      'packages/client/ui-conversation/src/client/settings/EnterBehaviorRow.tsx': 'export const enter = () => <SettingsSelect aria-label="enter" />\n',
      'packages/client/ui-permission-presets/src/client/PermissionRow.tsx': 'export const permission = () => <SettingsSelect aria-label="permission" />\n',
      'packages/client/ui-settings-models/src/client/models-dev-metadata.ts': 'export const MODELS_DEV_URL = "https://models.dev/api.json"\n',
      'packages/client/ui-settings-models/scripts/live-fetch-enrich-probe.ts': '// live probe\n',
      'packages/client/ui-theme/src/client/WallpaperGalleryModal.tsx': 'export const gallery = () => null\n',
      'packages/client/ui-theme/src/client/WallpaperRow.tsx': 'export const row = () => null\n',
      'packages/client/ui-theme/src/client/AppearanceSection.module.css': '.rowTitle { font-size: 14px; }\n',
      'packages/client/ui-theme/src/client/BackgroundEffectRow.tsx': 'className={css.rowTitle}\n',
      'packages/client/ui-theme/src/client/CursorEffectRow.tsx': 'className={css.rowTitle}\n',
      'packages/client/ui-theme/src/client/MetallicPaintRow.tsx': 'className={css.rowTitle}\n',
      'packages/client/ui-chat/src/client/chat/StatsPills.module.css': '.root { max-width: calc(var(--dsh-composer-resized-width, 100%) - 32px); }\n',
      'packages/client/ui-chat/src/client/chat/chat-cold-rows.ts': 'export const COLD_ATTRIBUTE = 1\nconst WARM_TAIL = 4\nconst COLD_MARGIN = 1\n',
      'packages/client/ui-chat/src/client/chat/use-chat-viewport.ts': 'this.cold.attach(scroller, column)\nthis.cold.detach()\n',
      'packages/client/ui-chat/tests/chat-cold-rows.client.spec.ts': "it('marks a row beyond the cold margin and remembers its height')\n",
      'packages/client/ui-chat/tests/chat-cold-rows-styles.client.spec.ts': "describe('ChatView.module.css cold rows')\n",
      'packages/client/ui-primitives/src/StateDot.module.css': '.spinner { transform-origin: center; animation: dsh-state-dot-spin 1.5s linear infinite; }\n',
      'packages/client/ui-primitives/tests/state-dot-styles.client.spec.ts': "it('rotates the svg itself: an animated inner group would re-run SVG layout every frame')\n",
      'packages/client/ui-chat/src/client/chat/ChatView.module.css': '@property --dsh-chat-cold-height { syntax: "<length>"; inherits: false; }\n[data-chat-cold] { content-visibility: auto; }\n@property --dsh-chat-composer-reserve { syntax: "<length>"; inherits: false; }\n.column { max-width: var(--dsh-chat-content-width); }\n.column > .older + :global([data-slot="conversation.chat.flow"]) > x {}\na ~ :is([data-chat-flow-key], [data-chat-running], [data-slot]) {}\n:global([data-conversation-scroll]) .toBottomSlot { bottom: calc(var(--dsh-to-bottom-offset, 0px) + 16px); }\n',
      'packages/client/ui-conversation/src/client/skeleton/ComposerResizeHandles.tsx': 'export const host = () => el?.closest("[data-conversation-content]")\nconst USER_WIDTH_VAR = "--dsh-chat-user-width"\nconst key = "composerUserWidth"\nconst settle = true\n',
      'packages/client/ui-conversation/src/client/queue/QueueDock.module.css': '.dock { max-width: calc(var(--dsh-composer-resized-width, 100%) - 16px); }\n.clip { overflow: clip; }\n.closed { transform: translateY(100%); }\n.surface[data-state] .panelBody {}\n.dropBefore::after {}\n',
      'packages/client/ui-primitives/src/TaskDock.module.css': '.root { max-width: calc(var(--dsh-composer-resized-width, 100%) - 32px); }\n.closed { grid-template-rows: 0fr; margin-bottom: calc(-1 * var(--dsh-composer-stack-gap, 6px)); transition: none; }\n.slot { overflow: clip; }\n.closedSlide { transform: translateY(100%); }\n',
      'packages/client/ui-primitives/src/TaskDock.tsx': "import css from './TaskDock.module.css'\nusePresence(open)\nusePresence(expanded)\nexport const TaskDock = () => <section className={css.root} />\n<div className={css.slot}><div className={css.slide} /></div>\n",
      'packages/client/ui-conversation/src/client/skeleton/TodoPanel.tsx': 'retained.current\nexport const TodoPanel = () => <TaskDock open={open} />\nfunction usePlanLeavingOnSend() {}\n',
      'packages/client/ui-goal/src/client/GoalBar.module.css': '.bar { max-width: calc(var(--dsh-composer-resized-width, 100%) - 32px); }\n.closed { grid-template-rows: 0fr; }\n.clip { overflow: clip; }\n.closed { transform: translateY(100%); }\n.surface[data-state] .bar::before {}\n',
      'packages/client/ui-goal/src/client/GoalBar.tsx': 'usePresence(open)\n<div aria-hidden={open ? undefined : true} />\n<div className={css.content} />\n',
      'packages/client/ui-conversation/src/client/queue/QueueDock.tsx': '<div className={css.panelBody} />\nconst SYSTEM_ROW_SETTLE_MS = 400\nconst DRAG_TYPE\nconst moveBeside\n',
      'packages/core/agent/src/runtime-types.ts': 'move(messageId: MessageId, toIndex: number): boolean\n',
      'packages/core/agent-loop/src/inbox.ts': "move(messageId: MessageId, toIndex: number): boolean\noutcome: 'canceled',\n",
      'packages/api/session-controller/src/types.ts': "readonly kind: 'move'\nreadonly workspaceId?: WorkspaceId\nreadonly agentPreset?: string | null\n",
      'packages/api/session-controller/src/client/contract/sessions.ts': 'workspaceId?: WorkspaceId\nagentPreset?: string | null\n',
      'packages/api/session-controller/src/client/sessions/manager.ts': 'workspaceId?: WorkspaceId\nagentPreset?: string | null\nplaceholderCwd\n',
      'packages/api/session-controller/src/client/sessions/service.ts': 'workspaceId: opts.workspaceId\nagentPreset: opts.agentPreset\n',
      'packages/client/ui-workspace/src/client/session-actions/context-menus.tsx': "!isNavigationOwned(target.sessionId)\nuiWorkspace.resolveSessionAction(target.sessionId, 'rename') === undefined\n",
      'packages/client/ui-chat/src/client/apply.ts': 'const ownerFork = typeof resolveSessionFork\nownerFork({ atSeq: seq, increaseTitle: true, onCreated, open: true })\n',
      'packages/fs/tool-fs-search/src/glob.ts': 'export function deriveGlobMaxDepth\n--max-depth=${maxDepth}\nasync function resolveGlobSearchTarget\nisInsideVcsExclude\n',
      'packages/fs/tool-fs-search/src/search-core.ts': 'export interface RipgrepRunOptions\nconst spawnCwd = options?.cwd ?? workdir\n',
      'packages/fs/tool-fs-search/src/index.ts': 'deriveGlobMaxDepth\nRipgrepRunOptions\n',
      'packages/fs/tool-fs-search/tests/integration.spec.ts': 'prunes fixed-depth relative patterns with --max-depth\nmatches relative multi-segment globs when path is an absolute directory outside workdir\n',
      'packages/core/agent-loop/tests/inbox.spec.ts': 'moves a pending message within its list\n',
      'packages/api/session-controller/tests/commands-queue-attachment.host.spec.ts': 'reorders queued turns\n',
      'apps/web/tests/queue-reorder.e2e.ts': 'moves a queued message by dragging its grip\n',
      'packages/client/ui-conversation/tests/queue-dock-motion-styles.client.spec.ts': "describe('QueueDock.module.css motion')\n",
      'packages/client/ui-primitives/tests/task-dock-motion-styles.client.spec.ts': "describe('TaskDock.module.css motion')\n",
      'packages/client/ui-goal/tests/goalbar-motion-styles.client.spec.ts': "describe('GoalBar.module.css motion')\n",
      'packages/client/ui-chat/src/client/chat/turn-trigger.ts': "label = field(source, 'summary')\n",
      'packages/client/ui-chat/src/client/chat/TurnTriggerNodeView.tsx': '{details.label ?? t(details.title)}\n',
      'packages/client/ui-chat/tests/turn-trigger.client.spec.tsx': "it('names a plugin notice by its own one-line account instead of a generic title')\n",
      'packages/client/ui-dockkit/src/components/dockkit.module.css': '.iconButton { --dsh-dock-icon-size: 16px; }\n',
      'packages/client/ui-theme/src/wallpaper.ts': "export const TRANSPARENT_ATTR = 'data-dsh-transparent'\nexport const WINDOW_MATERIAL_ATTR = 'data-dsh-window-material'\n",
      'packages/client/ui-theme/src/styles/wallpaper.css': 'html[data-dsh-transparent] #dsh-wallpaper::after { background: transparent }\nhtml[data-dsh-window-material] { background: transparent }\n',
      'packages/client/ui-model-selection/src/client/ModelSelect.tsx': "<FlipText className={css.triggerLabel} text={modelLabel} />\n<FlipText className={css.triggerEffort} text={effortLabel} />\n",
      'packages/client/ui-model-selection/src/client/ModelSelect.module.css': "/* FlipText's recipe root is inline-grid;\n.triggerLabel[data-dsh-motion='flip'],\n.triggerEffort[data-dsh-motion='flip'] {\n  display: var(--dsh-composer-model-text-display, inline-grid);\n}\n",
      'packages/client/ui-chat/src/client/settings/PreferenceRow.tsx': '<SettingsSelect\n',
      'packages/client/ui-primitives/src/Menu.tsx': "const { mounted, state } = usePresence(open)\ndata-dsh-motion={contextual ? undefined : 'popover'}\ndata-state={contextual ? undefined : state}\ntrigger !== document.body\n",
      'packages/client/ui-primitives/src/DisclosureRow.tsx': 'const { mounted, state } = usePresence(open)\ndata-dsh-motion="fade"\ndata-state={state}\n',
      'packages/client/ui-input-trigger/src/client/MenuView.tsx': "const lastOpen = useRef(state)\nconst lastOpenCrumbs = useRef(crumbs)\nif (state.open) {\n  lastOpen.current = state\n  lastOpenCrumbs.current = crumbs\n}\nconst view = state.open ? state : lastOpen.current\nconst { mounted, state: motionState } = usePresence(state.open)\ndata-dsh-motion=\"popover\"\ndata-state={motionState}\n",
      'packages/client/ui-primitives/src/HoverCard.tsx': "const compactMotion = variant === 'compact' && !inline\nconst { mounted: cardMounted, state: cardState } = usePresence(compactMotion && open)\ndata-dsh-motion={compactMotion ? 'popover' : undefined}\ndata-state={compactMotion ? cardState : closing ? 'closed' : 'open'}\n",
      'packages/client/ui-primitives/src/Tooltip.tsx': 'data-dsh-motion="fade"\ndata-state={state}\nusePresence(requestedVisible && !disabled)\n',
      'packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css': ':global(html[data-dsh-wallpaper]:not([data-dsh-transparent])) .composerSeat { padding-inline-end: var(--dsh-chat-end-inset); }\n.heroWorkspaceRow { max-width: var(--dsh-composer-resized-width, var(--dsh-composer-card-max-width)); align-self: center; }\n@keyframes conversation-enter-swap {}\n@property --dsh-composer-reserve {}\n.scrollBody:not(:has([data-chat-flow])) { padding-bottom: var(--dsh-composer-reserve); }\n.composerSeat { background: transparent; }\n.composerSeat[data-composer-collapsed] {}\n.composerStack { --dsh-composer-dock-overhang: 320px; }\n.root:has([data-composer-entering]) .header > :is(.titleRow, .tabs) {}\n',
      'packages/client/ui-conversation/src/client/skeleton/composer-scroll-collapse.ts': 'export function reduceComposerScroll() {}\nexport function isComposerCollapsed() {}\nexport function pinComposerExpanded() {}\n',
      'packages/client/ui-conversation/src/client/ComposerBeam.tsx': '<div data-composer-beam="" data-beam-breathing="off" style={{ "--dsh-composer-beam-period": "1.96s", "--dsh-composer-beam-bloom-opacity": 0.36, "--dsh-composer-beam-track-width": "2px" }} />\n',
      'packages/client/ui-conversation/src/client/ComposerBeam.module.css': '.beamLayer { inset: -4px; corner-shape: round; }\n.beamStroke { padding: var(--dsh-composer-beam-track-width, 2px); mask: conic-gradient(transparent 30%); -webkit-mask-composite: source-in, xor; mask-composite: intersect, exclude; }\n.beamInner { mask-composite: add; }\n.beamBloom { filter: blur(var(--dsh-composer-beam-glow-blur, 8px)); }\n.beamBloom::before {}\n',
      'packages/client/ui-chat/src/client/chat/StatsPills.tsx': '<div data-stats-line={rowState} />\n',
      'packages/api/workspace-controller/src/types.ts': 'export interface WorkspaceBaseline { readonly scratchCwd: string }\n',
      'packages/api/workspace-controller/src/index.ts': "export function scratchWorkspaceCwd() { return dshHomePath('no-workspace') }\n",
      'packages/api/workspace-controller/src/client/model.ts': 'export interface WorkspaceSnapshot { readonly scratchCwd?: string }\n',
      'packages/workspace/workspace/src/index.ts': 'private async readoptableSessionIds(canonical: string) {} workspace/session-before-archive\n',
      'packages/client/ui-workspace/src/client/navigation.ts': 'connectNoDirectory() { return this.workspaces.list.getSnapshot().scratchCwd }\nconnectScratchCwd() { return this.workspaces.list.getSnapshot().scratchCwd }\ndeleteWorkspace() {}\nregisterDirectoryAction() {}\nrowLabel\nexport interface OwnedSessionForkOptions {}\nresolveSessionFork(sessionId: SessionId)\nreadonly fork?: (sessionId: SessionId, options?: OwnedSessionForkOptions)\n',
      'packages/client/ui-workspace/src/client/tree.ts': 'export function isNoDirectorySession() {}\nexport function currentGroupKey() {}\nexport function derivePinned() {}\nconst opts = { hoistPinned: true }\nexport const PINNED_SECTION_KEY = 1\n',
      'packages/client/ui-workspace/src/client/WorkspacePicker.tsx': "const NO_DIRECTORY = '::no-directory'\nonPickNoDirectory?.()\naction.picker !== false\n",
      'packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.tsx': '<TasksSectionHeader onCreate={() => { connectNoDirectory() }} /><GroupSessionRun open={group.expanded} /><ArchivedSessionSection visible={showArchivedSection} /><PinnedSectionHeader />derivePinned()\n',
      'packages/client/ui-workspace/src/client/ShowArchivedListRow.tsx': 'const checked = showArchivedList\n',
      'packages/client/ui-workspace/src/client/contract/slots.ts': "'sidebar.session.row.badge': { kind: 'list' }\n",
      'packages/client/ui-workspace/src/client/rows/Rows.tsx': "renderSlot('sidebar.session.row.badge', { sessionId })\nPinnedSectionHeader\nclassName={css.context}\nnode.context === undefined && <PinnedIndicator\nconst canCreate = useRemoteAccess('session/create')\n",
      'packages/client/ui-workspace/src/client/index.ts': "id: 'workspace.directory', target: 'workspace'\nid: 'session.delete', target: 'session'\nonOpenSession\n",
      'packages/client/ui-workspace/src/client/rows/Rows.module.css': '.sessionRow .context { max-width: 40%; }\n',
      'packages/client/ui-workspace/tests/tree.client.spec.ts': "describe('pinned section')\n",
      'packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx': "it('leads the sidebar with a pinned section holding every Workspace pins')\n",
      'packages/client/ui-conversation/src/client/contract/slots.ts': 'export interface HeroOptionsOwnerProps { openWithDraft }\n',
      'packages/client/ui-workspace/src/client/locales.ts': "'menu.noDirectory': 'No workspace folder',\n'section.pinned': 'Pinned',\n",
      'packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx': "const noDirectorySession = false\nvoid selectNoDirectory()\nstack.dataset.composerEntering = ''\n<div data-composer-flow=\"\">\nscroller.style.setProperty('--dsh-composer-reserve', size)\nconst SIZE_SETTLE_MS = 120\nrequestAnimationFrame(() => { frame = 0; publishReserve() })\nif (scroller.closest('[data-phone]') === null) return\ndata-composer-collapsed\nreduceComposerScroll\n",
      'packages/client/ui-chat/src/client/chat/TurnNavigator.tsx': "frame.style.setProperty('--turn-rail-band', band)\n",
      'packages/client/ui-trajectory/src/client/TrajectoryView.tsx': "root.style.setProperty('--dsh-trajectory-seat', size)\n",
      'packages/client/ui-trajectory/src/client/views.module.css': '.ledger { --dsh-trajectory-bottom-clearance: calc(var(--dsh-trajectory-seat, 152px) + 16px); }\n',
      'packages/client/ui-conversation/tests/skeleton.client.spec.tsx': "it('publishes the footer reserve on the scrollport, and the inherited metrics only in the phone layout')\n",
      'packages/client/ui-chat/tests/turn-navigator.client.spec.tsx': "it('measures the scrollport band itself, on the rail frame alone')\n",
      'packages/client/ui-conversation/tests/todo-panel.client.spec.tsx': "it('starts the plan leaving with the send echo, before the Host clears the plan')\n",
      'packages/client/ui-conversation/tests/queue-dock.client.spec.tsx': "it('opens the card for a goal round only once it lingers, and at once for a row the user queued')\ndescribe('reordering'\n",
      'packages/client/ui-git/src/client/BranchMenu.tsx': "const WARM_DELAY_MS = 1500\nconst items = [{ text: t('branch.loading') }]\n",
      'packages/client/ui-git/src/client/locales.ts': "'branch.loading': 'Reading branches…',\n",
      'packages/client/ui-git/tests/branch-menu.client.spec.tsx': "it('lists branches once the workspace settles so the first open already has its rows')\n",
      'packages/client/ui-chat/src/client/chat/TurnTailNodeView.tsx': 'function revealTurn() {}\nif (revealTurn(snapshot) !== data.turn) {}\n',
      'packages/client/ui-conversation/src/client/apply.ts': "selectNoDirectory: async () => { await workspaceNavigation.openNoDirectory() }\nimport { TypingFxRow } from './settings/TypingFxRow.tsx'\nctx.slots.inject('settings.appearance.item', () => {})\ntypingFx: submissionPolicy.typingFx\n",
      'packages/client/ui-conversation/src/client/locales.ts': "'hero.noDirectory': 'No workspace folder',\n'queue.reorder': 'x',\n'queue.moveFailed': 'x',\n'settings.typingFx.title': '输入特效',\n'settings.peakValley.title': '官方峰谷时段',\n",
      'packages/api/workspace-controller/tsconfig.host.json': '{"references":[{"path":"../../util/home-paths"}]}\n',
      'packages/api/workspace-controller/package.json': '{"peerDependencies":{"@deepseek-ai/dsh-home-paths":"workspace:^"}}\n',
      'apps/cli/src/args.ts': "program.option('--skip-user-plugins', 'boot the shipped bundle template')\nconst { patches, skipUserPlugins, args } = opts\n",
      'packages/boot/app-boot/src/profile.ts': "options.bundles === 'template'\ntemplate?.bundles ?? dropRetiredBundles\nDSHD_PLUGIN_MARKET_INDEX .desktop-plugin-market-v1\n",
      'packages/boot/app-boot/src/profile-context.ts': "bundles: context.skipUserPlugins === true ? 'template' : 'manifest'\nDSHD_PROFILE_DEFAULT_PATCH\nreadProfileDefaultPatches\n",
      'apps/cli/src/dump-config.ts': 'export function dumpConfigLayers(options: { skipUserPlugins?: boolean }) {}\nreadProfileDefaultPatches\n',
      'packages/boot/config-editor/src/index.ts': 'readBundlePatches\n',
      'packages/client/modules/src/index.ts': 'BUNDLE_SIDE_ASSET_TYPES\nbundleSideAssetResponse\n',
      'packages/client/modules/tests/node-half.client.spec.ts': "it('serves Ghostty wasm beside a registered client bundle', () => {})\n",
      'packages/client/ui-primitives/src/Switch.tsx': 'ControlledSwitchProps\nNativeSwitchProps\n',
      'packages/client/ui-sidebar-files/src/client/FilesBody.module.css': ':has(> .navigator.fill) > div:not(.navigator) {}\n',
      'scripts/verify-client-packages.ts': "if (importers.size === 0 && existsSync(resolve(root, dirname(declaration.manifest), 'src'))) {\n",
      'packages/client/ui-conversation/src/client/input/facade.ts': 'const unsettled = new Set(sending.attachmentIds)\nif (this.disposed || this.edit !== undefined || frozen(phase)) {}\n',
      'packages/client/ui-conversation/tests/composer-seat-styles.client.spec.ts': "it('one steady stacking rank, lifted only while a trigger menu is open', () => {})\n",
      'packages/client/ui-model-selection/src/client/service.ts': "ctx.remote.$on('llm/models-updated', refresh)\n",
      'packages/client/ui-sidebar-documentpreview/src/client/TextPreview.tsx': 'loading={current?.loading === true}\n',
      'packages/experimental/liveshare/src/endpoint-classification.ts': "'skillInventory/create': 'owner-only'\n'session/setPresentation': 'owner-only'\n",
      'packages/llm/token-meter/src/usage-projection.ts': 'CONTEXT_WINDOW_EXCEEDED_CODE\nstateVersion: 6\n',
      'packages/llm/token-meter/tests/token-usage-projection.spec.ts': "it('does not display zero occupancy when the provider rejects the request as too long', () => {})\n",
      'tsconfig.host.json': '{"references":[{"path":"packages/host/mcp-servers"},{"path":"packages/host/skill-inventory"},{"path":"packages/llm/llm-vision-fallback"},{"path":"packages/mcp/mcp-servers-file"}],"include":["apps/web/tests/caption-drag-dead-zones.e2e.ts"]}\n',
      'tsconfig.base.json': '{"paths":{"@deepseek-ai/dsh-host-mcp-servers":[],"@deepseek-ai/dsh-host-skill-inventory":[],"@deepseek-ai/dsh-llm-vision-fallback":[],"@deepseek-ai/dsh-mcp-servers-file":[]}}\n',
      'apps/cli/tests/web-agent-presets.e2e.ts': "    { insert: [\n      { id: 'directory-picker-browse', name: '@deepseek-ai/dsh-host-directory-picker-browse' },\n    ] },\n",
      'packages/preset/agent-preset-registry/src/definition.ts': 'export interface PresetDefinition { readonly hidden?: boolean }\n',
      'packages/preset/agent-preset-registry/src/index.ts': "...(record.config.hidden === true ? { hidden: true } : {}),\n.filter(row => row.hidden !== true || row.broken !== undefined)\n",
      'packages/preset/agent-preset-registry/tests/registry.spec.ts': "it('keeps a healthy hidden preset off the roster while resolving and mounting it by id', () => {})\n",
      'apps/web/tests/settings-chrome.e2e.ts': "const loading = page.getByText(/正在加载插件/)\n",
      'packages/client/ui-sidebar-right/src/client/index.ts': "layout.openRightbar locale: NS PROJECTS_PANEL_ID openInProjectsPanel\n",
      'packages/client/ui-sidebar-right/src/client/shell/RightbarRoot.tsx': "const visible = usePanelInfo(info => info.activePanelId === null || info.activePanelId === 'projects')\n",
      'packages/client/ui-sidebar-right/src/client/tabs/guide/GuideBody.tsx': 'ShippedGuide\ncss.grid\n',
      'packages/client/ui-sidebar-right/src/client/tabs/guide/GuideBody.module.css': '.grid {\naspect-ratio: 1 / 1\n',
      'packages/client/ui-sidebar-right/src/client/locales.ts': "'tab.guide.heading'\n",
      'packages/client/ui-sidebar-right/src/client/shell/SidebarRight.module.css': '--dsw-alias-bg-base: transparent\n',
      'packages/client/ui-sidebar-terminal/src/client/terminal.module.css': 'background: var(--dsw-alias-terminal-pane, var(--dsw-alias-bg-base));\n',
      'packages/llm/llm-pi-ai/src/stream.ts': 'overloaded|over capacity|at capacity|temporarily unavailable\n',
      'packages/llm/llm-pi-ai/tests/convert.spec.ts': "it.each(['reports itself overloaded'])\n",
      'packages/experimental/client-ui-agent-team/src/client/mount.ts': 'readonly embedded?: boolean\n',
      'packages/experimental/client-ui-agent-team/src/client/TeamAction.tsx': 'if (project && activity?.embedded === true) return null\n',
      'packages/experimental/client-ui-agent-team/src/client/TeamEmbedded.tsx': 'export function TeamEmbedded() {}\n<div data-team-embedded />\n',
      'packages/experimental/client-ui-agent-team/src/client/TeamAction.module.css': '.embedded .body {}\n',
      'packages/experimental/client-ui-agent-team/src/client/index.ts': "export { TeamEmbedded } from './TeamEmbedded.tsx'\n",
      'packages/experimental/client-ui-agent-team/tests/team-action.client.spec.tsx': "describe('embedded Team')\n",
      'packages/client/ui-preview/src/client/apply.ts': "'sidebarRightTabs'\n",
      'packages/client/ui-sidebar-right/src/client/shell/SidebarRight.tsx': "data-sidebar-right-guide-only\n",
      'apps/web/tests/models-settings.e2e.ts': "await page.route('**/api/llm.discoverModels', async (route) => {\n",
      'apps/web/tests/composer-resize-dock.e2e.ts': "describe('desktop fork: input.dock panels follow the composer drag width', () => {\n",
      'apps/web/tsconfig.json': '{\n  "exclude": ["tests/composer-resize-dock.e2e.ts", "tests/caption-drag-dead-zones.e2e.ts"]\n}\n',
      'packages/client/ui-layout/tests/caption-drag-regions.client.spec.ts': "it('leaves Session header seats and the titlebar cluster to the band')\n",
      'apps/web/tests/caption-drag-dead-zones.e2e.ts': "const kinds = ['dead no-drag', 'swallowed control']\n",
      'packages/client/ui-conversation/tests/composer-resize-publish.client.spec.tsx': "expect('--dsh-chat-user-width'); expect('composerUserWidth')\n",
      'packages/client/ui-approval/src/client/ApprovalCard.tsx': "root.style.setProperty('--dsh-approval-card-inset-top', '0px')\n",
      'packages/client/ui-approval/src/client/ApprovalPanel.module.css': '.root { padding: var(--dsh-approval-card-inset-top, 8px) 0; }\n',
      'apps/web/tests/approval-resize-geometry.e2e.ts': "it('places the approval card on the input card rect')\n",
      'packages/client/ui-conversation/src/client/input/editor/runtime.ts': "$addUpdateTag(SKIP_SCROLL_INTO_VIEW_TAG)\nkeepCaretInDraft(root)\nregisterCommand(DELETE_CHARACTER_COMMAND, scrollOnlyDraft, COMMAND_PRIORITY_CRITICAL)\n",
      'apps/web/tests/composer-typing-keeps-reading.e2e.ts': "it('types, grows, and overflows the draft without moving the transcript')\n",
      'apps/web/tests/snapshots/agent-preset-selection/header.expected.md': '- navigation "Session hierarchy"\n',
      'package.json': '"build:lib:client": "node packages/client/ui-user-terminal/scripts/copy-ghostty-assets.mjs"\n',
      'packages/client/ui-settings/src/client/contract/slots.ts': "'settings.appearance.item': { kind: 'list', scope: 'root', owner: SettingsAppearanceItemOwnerProps }\ninterface SettingsAppearanceItemOwnerProps {}\n",
      'packages/client/ui-theme/src/client/index.ts': "children: { 'settings.appearance.item': { kind: 'list', scope: 'root' } }\n",
      'packages/client/ui-theme/src/client/AppearanceSection.tsx': "{renderSlot('settings.appearance.item', {})}\n",
      'packages/client/ui-conversation/src/submission-settings.ts': "const TYPING_FX_FIELD = 'typingFx'\nconst TYPING_FX_EFFECTS = ['drop']\nconst TYPING_FX_COLOR_SCHEMES = ['ocean']\nfunction normalizeTypingFxStyle() {}\nconst NEXT_PROMPT_FIELD = 'nextPrompt'\n",
      'packages/client/ui-conversation/src/index.ts': "export { TYPING_FX_FIELD, DEFAULT_TYPING_FX_STYLE }\napplyNextPrompt(ctx, config)\n",
      'packages/client/ui-conversation/src/next-prompt.ts': 'export function applyNextPrompt() {}\nconst MAX_OUTPUT_TOKENS = 192\nconst NO_SUGGESTION_SENTINEL = "NO_SUGGESTION"\nfunction containsModelMarkup() {}\n',
      'packages/client/ui-conversation/tests/next-prompt.host.spec.ts': "it('drops leaked special-token tool markup and explicit sentinel')\n",
      'packages/client/ui-conversation/src/next-prompt-contract.ts': "export const NEXT_PROMPT_ENDPOINT = 'conversation.next-prompt'\n",
      'packages/client/ui-conversation/src/client/settings/NextPromptRow.tsx': 'setNextPrompt(event.target.checked)\n',
      'packages/client/ui-conversation/src/client/input/submission-policy.ts': 'readonly typingFxStyle = {}\nsetTypingFxConfiguration() {}\n',
      'packages/client/ui-conversation/src/client/input/editor/typing-fx.ts': 'export function typingFxInsertedText() {}\nexport const MAX_TYPING_FX_ECHOES = 24\n',
      'packages/client/ui-conversation/src/client/TypingFxLayer.tsx': 'data-typing-fx-echo={echo.id}\neditor.registerUpdateListener\n',
      'packages/client/ui-conversation/src/client/TypingFxLayer.module.css': '@keyframes dsh-typing-fx-drop {}\n@media (prefers-reduced-motion: reduce) {}\n',
      'packages/client/ui-conversation/src/client/skeleton/InputBar.tsx': 'import { TypingFxLayer } from "../TypingFxLayer.tsx"\ndata-typing-fx-caret\n',
      'packages/client/ui-conversation/src/client/input/editor/DraftEditor.tsx': 'data-typing-fx-caret\n',
      'packages/client/ui-conversation/src/client/skeleton/InputBar.module.css': '.input[data-typing-fx-caret] { caret-color: transparent; }\n.dock { max-width: var(--dsh-composer-resized-width); }\n.card::before { backdrop-filter: var(--dsw-menu-backdrop-filter); }\n.card[data-composer-collapsed] {}\n.card[data-composer-collapse-transition=\'collapse\'] {}\n',
      'packages/client/ui-conversation/src/client/settings/TypingFxRow.tsx': "PropsRuntime<'settings.appearance.item'>\nimport { TypingFxModal } from './TypingFxModal.tsx'\n",
      'packages/client/ui-conversation/src/client/settings/TypingFxModal.tsx': "const TYPING_FX_EXPORT_CORE = 'dsh-typing-fx'\ndata-typing-fx-root\n",
      'packages/client/ui-conversation/tests/typing-fx.client.spec.ts': 'diffInsertedText(\n',
      'packages/client/ui-conversation/tests/typing-fx-layer.client.spec.tsx': 'import { TypingFxLayer }\ndata-typing-fx-echo\n',
      'packages/client/ui-conversation/tests/typing-fx-row.client.spec.tsx': 'import { TypingFxRow }\n',
      'packages/host/directory-picker/src/index.ts': "export const WINDOWS_VOLUME_ROOT = '\\\\.\\\\dsh-computer'\n",
      'packages/host/directory-picker-browse/src/index.ts': 'async function volumeListing() {}\nconst sentinel = WINDOWS_VOLUME_ROOT\n',
      'packages/host/directory-picker-browse/tests/service.spec.ts': 'WINDOWS_VOLUME_ROOT\n',
      'packages/client/ui-directory-picker-browse/src/client/index.ts': 'pickWorkspaceDirectory createPickerPreferenceStore\n',
      'packages/client/ui-directory-picker-browse/src/client/DirectoryBrowser.tsx': 'nativePicker browser.nativePicker\n',
      'packages/client/ui-layout/src/client/AppFrame.tsx': "surfaces: 0 css.mainPanel data-main-panel data-window-drag-controls\n",
      'packages/client/ui-layout/src/client/AppFrame.module.css': '.mainPanel { grid-row: 2; }\n/* No app-region: its controls subtract themselves */\n--dsh-phone-drawer-canvas: var(--dsw-static-neutral-bluish-00);\n.frame[data-phone-sidebar] .titlebarTrailing { visibility: hidden; }\n',
      'packages/client/ui-primitives/src/ImageLightbox.module.css': '.close { top: calc(20px + var(--dshd-wco-caption, 0px)); }\n',
      'packages/client/ui-layout/src/client/index.ts': "surfaces: number\n    'surfaces': { kind: 'single', scope: 'session-maybe' },\n    'shell.titlebar.trailing': { kind: 'list', scope: 'root' },\n    'shell.terminalDrawer': { kind: 'single', scope: 'session-maybe' },\n    // every other key renders inside the content row only\n",
      'packages/client/ui-surfaces/src/client/apply.ts': "openWorkspaceSurface openResourceIn openTabIn fileAddressFor\n",
      'packages/client/ui-surfaces/src/client/EmptyState.tsx': 'SidebarRightGuideBox\nEmptyStateGuide\n',
      'packages/client/ui-surfaces/tests/empty-state.client.spec.tsx': 'guide(\n',
      'packages/client/ui-surfaces/src/client/SurfacesRoot.tsx': 'SurfaceTabs\nEmptyState\nopenOfficeDocument\nuseSyncExternalStore\n',
      'packages/client/ui-files/src/client/desktop-files.ts': 'OFFICE_PREVIEW_EXTENSIONS\nisOfficePreviewPath\n',
      'packages/client/ui-titlebar/src/client/apply.ts': "toggleExpanded() 'shortcuts' surfaces.toggle terminal.drawer.toggle\n",
      'packages/client/ui-titlebar/src/client/PanelToggles.tsx': "isSurfacesShortcut rightbarShown dataset.platform\n",
      'packages/client/shortcuts/src/protocol.ts': "export * from './policy.ts'\n",
      'packages/client/shortcuts/src/policy.ts': 'localFirstProtected\nlocal-first\n',
      'packages/client/shortcuts/src/client/registry.ts': "localFirstProtected\n'native-priority'\n",
      'packages/client/shortcuts/src/client/index.ts': "shortcutPolicy\n'local-first'\n",
      'packages/llm/llm-pi-ai/src/catalog.ts': 'compactionThreshold?: number\n',
      'packages/llm/llm-pi-ai/src/config.ts': 'configuredCompactionThresholds\ncompactionThreshold: z.number()\n',
      'packages/llm/llm-pi-ai/src/adapter.ts': 'configuredCompactionThresholds\n',
      'packages/llm/llm/src/types.ts': "compactionThreshold?: number\ncontextManagement?: 'provider'\n",
      'packages/llm/llm/src/index.ts': 'compactionThreshold\ncontextManagement\n',
      'packages/llm/llm/src/assembler.ts': 'isValidToolCallIdentity\nrequireValidToolCallIdentity\n',
      'packages/core/agent-loop/src/agent.ts': 'The initiator scope is closing\nresumePendingInteraction\n',
      'packages/llm/llm/src/content.ts': 'export function requireValidToolCallIdentity\nTOOL_NAME_PATTERN\n',
      'packages/compaction/compaction-basic/src/config.ts': 'compactionThreshold\n',
      'packages/compaction/compaction-basic/src/index.ts': "info.context.compactionThreshold\ninfo.contextManagement === 'provider'\nswitchTargets\nisUnconfiguredModelError\n",
      'packages/compaction/compaction-basic/src/summarizer.ts': 'overrideTarget\n',
      'packages/client/ui-sidebar-right/src/client/shortcuts.ts': 'DSHD: Ctrl+\\\n',
      'packages/client/ui-sidebar-terminal/src/client/index.ts': 'terminal.drawer.toggle\n',
      'packages/client/ui-user-terminal/src/client/TerminalPane.tsx': 'xterm\n',
      'packages/client/ui-user-terminal/src/client/ghostty/surface.ts': 'isTerminalAppShortcut\n',
      'packages/client/ui-user-terminal/src/client/links.ts': 'parsed.username\nparsed.password\n',
      'packages/client/ui-user-terminal/tests/links.client.spec.ts': 'user:pass@127.0.0.1\n',
      'packages/client/ui-files/src/client/FilePreview.tsx': "document.execCommand('redo')\n",
      'packages/client/ui-files/src/client/FileClosePrompt.tsx': "<p role=\"alert\">{t('error.write')}</p>\n",
      'packages/client/ui-files/src/client/desktop-file-state.ts': 'editor?.pause()\neditor?.resume()\n',
      'packages/client/ui-files/src/client/fileSaveCoordinator.ts': 'pause(): Promise<boolean> | null\nresume(): void\n',
    };
    const projectSeams = {
      'apps/cli/src/profile-boot.ts': 'export async function disposeProfileApplication\nfor (const release of [() => projects?.dispose?.(), () => ctx?.fiber.dispose()])\ndisposeProfileApplication(app.current)\ninstallFailLoud(NAME, process, dispose)\n',
      'packages/subagent/subagent/src/types.ts': 'interface ContinuableEnvironment { readonly cwd?: string; readonly agentPreset?: string; readonly admissionPolicy?: string }\n',
      'packages/subagent/subagent/src/child-agent.ts': 'const cwd = selectedCwd ?? parentHeader.cwd\nreturn presets.mount(childCtx, composition.agentPreset)\n',
      'packages/subagent/subagent/src/descriptor.ts': 'agentPreset admissionPolicy\n',
      'packages/subagent/subagent/src/manager.ts': "spec.environment?.cwd spec.environment?.agentPreset this.host.admitContinuation reason: 'message' descriptor.agentPreset await applyChildComposition private async notifySettlement reason: 'settlement' activation.runId\n",
      'packages/subagent/subagent/src/continuation-messages.ts': 'readonly runId?: SubagentRunId\n',
      'packages/subagent/subagent/src/activation.ts': 'readonly runId: SubagentRunId\nreadonly admissionPolicy: string | undefined\n',
      'packages/subagent/subagent/src/index.ts': 'registerContinuationPolicy\n',
      'packages/subagent/tool-subagent/src/index.ts': "'subagent/delegate'\nctx.serial('subagent/delegate'\n",
      'packages/api/session-controller/src/commands.ts': "await this.ctx.serial('session/before-cancel'\nasync cancel(request:\n&& !pluginPresentation\ncase 'move':\nonly queued turns can be reordered\nsession.fork accepts workspaceId or cwd, not both\nresolveForkTarget(\nrequest.agentPreset === null\n",
      'packages/api/session-controller/src/index.ts': "'session/before-cancel'\ncancel(request: SessionCancelRequest): Promise<SessionCancelValue>\nnew IdleSessionRelease(ctx, this.lifecycle\nthis.lifecycle.releasingIds.has(session.id)\nidleReleaseMs: z.natural().default(300_000)\n",
      'packages/api/session-controller/src/idle-release.ts': "class IdleSessionRelease\noptionalService(this.ctx, 'jobs')\nstateOf(agent.session, 'sessionListMetadata')\n",
      'packages/api/session-controller/src/web/controller.ts': 'using _watched = { [Symbol.dispose]: this.watch(sessionId) }\n',
      'packages/api/session-controller/src/lifecycle.ts': 'readonly releasingIds\nretained(): [SessionId, AgentHandle][]\n',
      'packages/client/ui-sidebar/src/client/index.ts': "selectTab\n'sidebar.sections.before'\n'sidebar.sections.after'\n",
    };
    // Presentation-skin fork: every marker snippet lives in these files.
    const skinSeams = {
      'packages/client/web/src/base.css': ':where(html:not([data-windows-titlebar]) *) {}\n[data-window-decoration]\n:where([data-window-drag], [data-window-drag-controls]) :is(\nhtml:not([data-windows-titlebar]) [data-window-drag-exclude]\n',
      'packages/client/web/src/window-drag/recall.ts': "[data-dshd-caption=\"band\"]\ndoc.documentElement.hasAttribute('data-windows-titlebar')\n",
      'packages/client/ui-workspace/src/client/shortcuts.ts': "workspace.reveal\nopenWorkspacePath\nif (target.presentation !== undefined) return { status: 'blocked', reason: t('shortcut.noSession') }\n",
      'packages/client/ui-workspace/src/client/toast/register.ts': 'revealWorkspaceFailed\n',
      'packages/client/ui-theme/src/theme-family.ts': 'ThemeSkinId\nskin?: ThemeSkinId\nwallpaper?: string\nexport const DEFAULT_GLASS_OPACITY = MIN_GLASS_OPACITY\n',
      'packages/client/ui-theme/src/styles/design-platform.css': '--dsw-alias-glass-opacity: 40%;\n',
      'packages/client/ui-theme/src/builtin-families.ts': 'CODEX_FAMILY\nCLAUDE_FAMILY\n--dsh-codex-panel\n',
      'packages/client/ui-theme/src/theme-settings.ts': 'THEME_SKIN_WALLPAPER_FIELD\nskinWallpaperEnabled\nTHEME_WINDOW_ACRYLIC_FIELD\nwindowAcrylic\nwindowMaterialSupported\n',
      'packages/client/ui-theme/src/index.ts': 'skinWallpaperEnabled\nwindowAcrylic\n',
      'packages/client/ui-theme/src/client/index.ts': 'DEFAULT_THEME_SKIN\nskin: family.skin\nskinWallpaperEnabled\nsetWindowAcrylic\n',
      'packages/client/ui-theme/src/client/settings-store.ts': 'skinWallpaperImage\nskinWallpaperEnabled\nwindowAcrylic\n',
      'packages/client/ui-theme/src/client/locales.ts': "wallpaper.skin\nglass.windowAcrylic\n'library.advanced': '高级变量'\n'library.advanced': 'Advanced variables'\n'family.midnight': 'Midnight'\n'family.contrast': 'Contrast'\n",
      'packages/client/ui-theme/src/client/WallpaperRow.tsx': 'skinWallpaperImage\nwallpaper.skin\n',
      'packages/client/ui-theme/src/client/AppearanceSection.tsx': 'skinWallpaperImage\neffectiveWallpaperImage\nglass.windowAcrylic\nglass.transparentPausedByAcrylic\n',
      'packages/client/ui-theme/src/boot-theme.ts': 'lightSkin\ndata-dsh-skin\nwindowAcrylic\ndata-window-material-supported\n',
      'packages/client/ui-theme/src/client/styles.ts': 'skins.css\n',
      'packages/client/ui-theme/src/styles/base.css': '--dsh-bubble-radius\n',
      'packages/client/ui-theme/src/styles/skins.css': "data-dsh-skin='codex'\ndata-dsh-skin='claude'\n--dsh-windows-sidebar-width\ndata-dsh-hero-headline\ndata-dsh-message-bubble\ndata-dsh-sidebar-brand-identity\ndata-dsh-mascot\n",
      'packages/client/ui-codex-sidebar/package.json': 'dsh-plugin-codex-ui\nplatform\n',
      'packages/client/ui-codex-sidebar/lib/client.js': "data-dsh-skin\nreturn 'Wisle'\ninstallNow\n",
      'packages/client/ui-codex-sidebar/VENDORED.md': 'ice-ai-lab/dsh-plugin-codex-ui\nMIT\n',
      'packages/client/ui-theme/tests/theme-family.client.spec.ts': "'codex'\n'claude'\nskin\n",
      'packages/client/ui-theme/tests/boot-theme.client.spec.ts': 'data-dsh-skin\nlightSkin\n',
      'packages/client/ui-theme/tests/client-styles.client.spec.ts': 'skins.css\n',
      'packages/client/ui-theme/tests/theme.client.spec.ts': 'carries the Codex skin\n',
      'packages/client/ui-layout/src/client/theme-presenter.ts': 'SKIN_ATTRIBUTE\n',
      'packages/client/ui-layout/src/client/AppFrame.tsx': 'data-dsh-frame\nhorizontalPadding\n',
      'packages/client/ui-layout/tests/theme-presenter.client.spec.ts': 'SKIN_ATTRIBUTE\n',
      'packages/client/ui-sidebar/src/client/SidebarRoot.tsx': 'data-dsh-sidebar\ndata-dsh-sidebar-new\ndata-dsh-sidebar-brand-identity\n',
      'packages/client/ui-conversation/src/client/skeleton/ConversationMainPanel.tsx': 'data-dsh-chat\n',
      'packages/client/ui-conversation/src/client/skeleton/ConversationHeader.tsx': 'data-dsh-header\n',
      'packages/client/ui-conversation/src/client/skeleton/InputBar.tsx': 'data-dsh-composer\n',
      'packages/client/ui-chat/src/client/chat/MessageItem.tsx': 'data-dsh-message-role\n',
      'packages/client/ui-primitives/src/Pill.module.css': '--dsw-specific-input-major\n--dsw-menu-backdrop-filter\n',
      'packages/client/ui-primitives/src/SegmentedTabs.module.css': '--dsw-specific-input-major\n--dsw-menu-backdrop-filter\n',
      'packages/client/ui-primitives/src/Toast.tsx': "data-tone\ntone === 'error'\n",
      'packages/client/ui-primitives/src/Toast.module.css': "--dsw-specific-menu\n--dsw-menu-backdrop-filter\ndata-tone='error'\n",
      'packages/client/ui-primitives/src/UserMessageBubble.module.css': '--dsh-bubble-radius\n',
      'packages/client/ui-chat/src/client/chat/UserContent.tsx': 'data-dsh-message-bubble\n',
      'packages/client/ui-chat/src/client/chat/AssistantMarkdown.tsx': 'data-dsh-message-role\n',
      'packages/client/ui-sidebar-right/src/client/shell/SidebarRight.tsx': 'data-dsh-artifact\n',
      'packages/client/ui-theme/README.md': 'Presentation skins\ndata-dsh-skin\n',
      'packages/client/ui-brand-official/src/client/Brand.tsx': '/claude-isle-head.png\ndata-dsh-mascot\n',
      'packages/client/ui-chat/src/client/chat/RunningWhaleGirl.tsx': '/claude-isle-reading.png\ndata-dsh-mascot\n',
      'apps/web/public/Claude-Artwork-NOTICES.txt': 'Ancean\nZipZipPipe\n',
    };
    const targetPath = path.join(root, ...marker.file.split('/'));
    const baseContent = projectSeams[marker.file] ?? content[marker.file];
    const seamContent = baseContent ?? (fs.existsSync(targetPath) ? `${fs.readFileSync(targetPath, 'utf8')}\n` : 'export {}\n');
    const extra = extraByFile.get(marker.file) || '';
    writeFile(root, marker.file, `${seamContent}${skinSeams[marker.file] ?? ''}${extra}`);
  }
  return root;
}

test('assertDesktopForks accepts a complete fixture', (t) => {
  const root = makeFixture(t);
  assert.doesNotThrow(() => assertDesktopForks(root, '0.1.0-rc.5'));
});

test('assertDesktopForks throws when ui-titlebar is missing', (t) => {
  const root = makeFixture(t);
  fs.rmSync(path.join(root, 'packages', 'client', 'ui-titlebar'), { recursive: true, force: true });
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /ui-titlebar/);
});

test('assertDesktopForks throws when a parked fork marker regresses', (t) => {
  const root = makeFixture(t);
  const indexPath = path.join(root, ...'packages/client/ui-primitives/src/index.ts'.split('/'));
  fs.writeFileSync(indexPath, "export { Button } from './Button.tsx'\n");
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /SettingsSelect/);
});

test('assertDesktopForks throws when the ModelSelect model label stops using FlipText', (t) => {
  const root = makeFixture(t);
  const modelSelectPath = path.join(root, ...'packages/client/ui-model-selection/src/client/ModelSelect.tsx'.split('/'));
  const text = fs.readFileSync(modelSelectPath, 'utf8');
  const reverted = text.replace(
    '<FlipText className={css.triggerLabel} text={modelLabel} />',
    '<span className={css.triggerLabel}>{modelLabel}</span>',
  );
  assert.notStrictEqual(reverted, text);
  fs.writeFileSync(modelSelectPath, reverted);
  assert.throws(
    () => assertDesktopForks(root, '0.1.0-rc.5'),
    /ModelSelect\.tsx no longer contains .*triggerLabel} text=\{modelLabel\}/,
  );
});

test('assertDesktopForks throws when the ModelSelect effort label stops using FlipText', (t) => {
  const root = makeFixture(t);
  const modelSelectPath = path.join(root, ...'packages/client/ui-model-selection/src/client/ModelSelect.tsx'.split('/'));
  const text = fs.readFileSync(modelSelectPath, 'utf8');
  const reverted = text.replace(
    '<FlipText className={css.triggerEffort} text={effortLabel} />',
    '<span className={css.triggerEffort}>{effortLabel}</span>',
  );
  assert.notStrictEqual(reverted, text);
  fs.writeFileSync(modelSelectPath, reverted);
  assert.throws(
    () => assertDesktopForks(root, '0.1.0-rc.5'),
    /ModelSelect\.tsx no longer contains .*triggerEffort} text=\{effortLabel\}/,
  );
});

test('assertDesktopForks throws when the ModelSelect flip display selector is removed', (t) => {
  const root = makeFixture(t);
  const modelSelectCssPath = path.join(root, ...'packages/client/ui-model-selection/src/client/ModelSelect.module.css'.split('/'));
  const text = fs.readFileSync(modelSelectCssPath, 'utf8');
  const reverted = text.replace(
    ".triggerLabel[data-dsh-motion='flip'],\n.triggerEffort[data-dsh-motion='flip'] {\n  display: var(--dsh-composer-model-text-display, inline-grid);\n}",
    '',
  );
  assert.notStrictEqual(reverted, text);
  fs.writeFileSync(modelSelectCssPath, reverted);
  assert.throws(
    () => assertDesktopForks(root, '0.1.0-rc.5'),
    /ModelSelect\.module\.css no longer contains .*triggerLabel\[data-dsh-motion='flip'\]/,
  );
});

test('assertDesktopForks throws when the ModelSelect flip display fallback regresses', (t) => {
  const root = makeFixture(t);
  const modelSelectCssPath = path.join(root, ...'packages/client/ui-model-selection/src/client/ModelSelect.module.css'.split('/'));
  const text = fs.readFileSync(modelSelectCssPath, 'utf8');
  const reverted = text.replace(
    'display: var(--dsh-composer-model-text-display, inline-grid);',
    'display: var(--dsh-composer-model-text-display, block);',
  );
  assert.notStrictEqual(reverted, text);
  fs.writeFileSync(modelSelectCssPath, reverted);
  assert.throws(
    () => assertDesktopForks(root, '0.1.0-rc.5'),
    /ModelSelect\.module\.css no longer contains .*inline-grid/,
  );
});

test('assertDesktopForks throws when the header golden regains Session log', (t) => {
  const root = makeFixture(t);
  const goldenPath = path.join(root, ...'apps/web/tests/snapshots/agent-preset-selection/header.expected.md'.split('/'));
  fs.writeFileSync(goldenPath, '- button "Session log"\n');
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /Session log/);
});

test('assertDesktopForks throws when hidden agent-preset support drops back out', (t) => {
  const root = makeFixture(t);
  const registryPath = path.join(root, ...'packages/preset/agent-preset-registry/src/index.ts'.split('/'));
  fs.writeFileSync(registryPath, 'return { presets: await this.list() }\n');
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /hidden|roster/);
});

test('assertDesktopForks throws when the single right-panel contract regresses', (t) => {
  const root = makeFixture(t);
  const applyPath = path.join(root, ...'packages/client/ui-surfaces/src/client/apply.ts'.split('/'));
  fs.writeFileSync(applyPath, "ctx.slots.inject('surfaces', () => {})\n");
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /ui-surfaces\/src\/client\/apply\.ts no longer contains/);
});

test('assertDesktopForks throws when transparent theme markers drop', (t) => {
  const root = makeFixture(t);
  const wallpaperPath = path.join(root, ...'packages/client/ui-theme/src/wallpaper.ts'.split('/'));
  fs.writeFileSync(wallpaperPath, 'export const WALLPAPER_ATTR = "data-dsh-wallpaper"\n');
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /TRANSPARENT_ATTR|data-dsh-transparent/);
});

test('assertDesktopForks throws when composer beam corner coverage regresses', (t) => {
  const root = makeFixture(t);
  const beamPath = path.join(root, ...'packages/client/ui-conversation/src/client/ComposerBeam.module.css'.split('/'));
  fs.writeFileSync(beamPath, '.beamLayer { inset: 0; overflow: hidden; }\n.beamBloom { filter: blur(8px); }\n');
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /beamBloom::before|inset: -4px|track-width|source-in, xor/);
});

test('assertDesktopForks throws when the no-directory picker entry or the Ungrouped bucket regress', (t) => {
  const root = makeFixture(t);
  const pickerPath = path.join(root, ...'packages/client/ui-workspace/src/client/WorkspacePicker.tsx'.split('/'));
  fs.writeFileSync(pickerPath, "const ADD_WORKSPACE = '::add-workspace'\n");
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /NO_DIRECTORY/);

  const fixed = makeFixture(t);
  const localesPath = path.join(fixed, ...'packages/client/ui-workspace/src/client/locales.ts'.split('/'));
  fs.writeFileSync(localesPath, "'menu.noDirectory': 'No workspace folder',\n'section.pinned': 'Pinned',\n'group.ungrouped': 'Ungrouped',\n");
  assert.throws(() => assertDesktopForks(fixed, '0.1.0-rc.5'), /Ungrouped/);
});

test('assertDesktopForks throws when copy-ghostty-assets drops out of package.json', (t) => {
  const root = makeFixture(t);
  fs.writeFileSync(path.join(root, 'package.json'), '{}\n');
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /copy-ghostty-assets/);
});

test('assertDesktopForks throws when SubagentCatalog.module.css loses caption no-drag hole', (t) => {
  const root = makeFixture(t);
  const cssPath = path.join(root, ...'packages/client/ui-subagent/src/client/SubagentCatalog.module.css'.split('/'));
  fs.writeFileSync(cssPath, '.switcherTrigger {}\n.menu {}\n');
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /SubagentCatalog\.module\.css/);
});

test('assertDesktopForks accepts the current pinned vendor tree', () => {
  const root = path.join(__dirname, '..', '..');
  const vendor = path.join(root, 'vendor', 'deepseek-harness');
  const pin = JSON.parse(fs.readFileSync(path.join(root, 'vendor', 'harness-upstream.json'), 'utf8'));
  assertDesktopForks(vendor, pin.npm);
});

test('assertDesktopForks throws when a Wave 1 fork marker regresses', (t) => {
  const root = makeFixture(t);
  const retryPolicyPath = path.join(root, ...'packages/llm/llm/src/retry-policy.ts'.split('/'));
  fs.writeFileSync(retryPolicyPath, "export const DEFAULT_RETRYABLE_CODES = ['RATE_LIMIT']\n");
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /STREAM_CLOSED/);
});

test('assertDesktopForks throws when a Wave 2 fork marker regresses', (t) => {
  const root = makeFixture(t);
  const eventsPath = path.join(root, ...'packages/api/session-controller/src/client/contract/events.ts'.split('/'));
  fs.writeFileSync(eventsPath, 'export class MutableSessionEventSource {}\n');
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /APPEND_SEGMENT_SIZE/);
});

test('assertDesktopForks throws when a Wave 3 fork marker regresses', (t) => {
  const root = makeFixture(t);
  const aclPath = path.join(root, ...'packages/sandbox/sandbox-windows-acl/src/acl.ts'.split('/'));
  fs.writeFileSync(aclPath, 'export function grantWrite() {}\n');
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /refusing to modify directory with NULL DACL/);
});

test('assertDesktopForks throws when a Wave 4 fork marker regresses', (t) => {
  const root = makeFixture(t);
  const spillPath = path.join(root, ...'packages/spill/spill-policy/src/index.ts'.split('/'));
  fs.writeFileSync(spillPath, 'export const DEFAULT_IMAGE_TOKENS = 1600\n');
  assert.throws(() => assertDesktopForks(root, '0.1.0-rc.5'), /maxReadInlineTokens/);
});

test('assertDesktopForks throws when DesktopUpdateIndicator regains inline label text or .progress', (t) => {
  const tsxRoot = makeFixture(t);
  const tsxPath = path.join(tsxRoot, ...'packages/client/ui-settings-general/src/client/DesktopUpdateIndicator.tsx'.split('/'));
  fs.appendFileSync(tsxPath, '<span className={css.progress}>{label}</span>\n');
  assert.throws(() => assertDesktopForks(tsxRoot, '0.1.0-rc.5'), /DesktopUpdateIndicator\.tsx must not contain/);

  const cssRoot = makeFixture(t);
  const cssPath = path.join(cssRoot, ...'packages/client/ui-settings-general/src/client/DesktopUpdateIndicator.module.css'.split('/'));
  fs.appendFileSync(cssPath, '.progress { min-inline-size: calc(3ch + 1em); }\n');
  assert.throws(() => assertDesktopForks(cssRoot, '0.1.0-rc.5'), /DesktopUpdateIndicator\.module\.css must not contain/);
});

test('assertDesktopForks throws when Wave 5 dual-account decoupling or Models slots regress', (t) => {
  const launcherRoot = makeFixture(t);
  const accountIndex = path.join(launcherRoot, ...'packages/client/ui-settings-account/src/client/index.ts'.split('/'));
  fs.appendFileSync(accountIndex, "ctx.slots.inject('settings.launcher', () => () => {})\n");
  assert.throws(() => assertDesktopForks(launcherRoot, '0.1.0-rc.5'), /ui-settings-account\/src\/client\/index\.ts must not contain/);

  const modelsRoot = makeFixture(t);
  const contractPath = path.join(modelsRoot, ...'packages/client/ui-settings-models/src/client/slot-contract.ts'.split('/'));
  fs.writeFileSync(contractPath, "export interface ProviderCardExtrasOwnerProps { provider: unknown }\n");
  assert.throws(() => assertDesktopForks(modelsRoot, '0.1.0-rc.5'), /settings\.models\.header/);
});

test('assertDesktopForks catches regressions in Settings UI overhaul markers', (t) => {
  const prefRoot = makeFixture(t);
  const prefPath = path.join(prefRoot, ...'packages/client/ui-chat/src/client/settings/PreferenceRow.tsx'.split('/'));
  fs.writeFileSync(prefPath, '<FlipText className={css.selectorLabel} text={selectedLabel} />\n');
  assert.throws(() => assertDesktopForks(prefRoot, '0.1.0-rc.5'), /<SettingsSelect/);

  const switchRoot = makeFixture(t);
  const switchCssPath = path.join(switchRoot, ...'packages/client/ui-primitives/src/Switch.module.css'.split('/'));
  fs.writeFileSync(switchCssPath, ".input:checked + .track {\n  background: var(--dsw-alias-state-business-primary);\n}\n");
  assert.throws(() => assertDesktopForks(switchRoot, '0.1.0-rc.5'), /Switch\.module\.css/);

  const switchBrandRoot = makeFixture(t);
  const switchBrandCssPath = path.join(switchBrandRoot, ...'packages/client/ui-primitives/src/Switch.module.css'.split('/'));
  fs.writeFileSync(switchBrandCssPath, ".switch[aria-checked='true'] {\n  background: var(--dsw-alias-brand-primary);\n}\n.input:checked + .track {\n  background: var(--dsw-alias-brand-primary);\n}\n");
  assert.throws(() => assertDesktopForks(switchBrandRoot, '0.1.0-rc.5'), /Switch\.module\.css/);

  const convLocalesRoot = makeFixture(t);
  const convLocalesPath = path.join(convLocalesRoot, ...'packages/client/ui-conversation/src/client/locales.ts'.split('/'));
  fs.writeFileSync(convLocalesPath, "'hero.noDirectory': 'No workspace folder',\n'queue.reorder': 'x',\n'queue.moveFailed': 'x',\n'settings.typingFx.title': '输入特效',\n'settings.peakValley.title': '官方峰谷时',\n");
  assert.throws(() => assertDesktopForks(convLocalesRoot, '0.1.0-rc.5'), /ui-conversation\/src\/client\/locales\.ts/);

  const generalLocalesRoot = makeFixture(t);
  const generalLocalesPath = path.join(generalLocalesRoot, ...'packages/client/ui-settings-general/src/client/locales.ts'.split('/'));
  fs.appendFileSync(generalLocalesPath, "'restartHint': '切换后会自动重启 Harness',\n");
  assert.throws(() => assertDesktopForks(generalLocalesRoot, '0.1.0-rc.5'), /ui-settings-general\/src\/client\/locales\.ts/);

  const themeLocalesRoot = makeFixture(t);
  const themeLocalesPath = path.join(themeLocalesRoot, ...'packages/client/ui-theme/src/client/locales.ts'.split('/'));
  fs.writeFileSync(themeLocalesPath, "wallpaper.skin\nglass.windowAcrylic\n'library.advanced': '高级 token'\n");
  assert.throws(() => assertDesktopForks(themeLocalesRoot, '0.1.0-rc.5'), /ui-theme\/src\/client\/locales\.ts/);

  const storeRoot = makeFixture(t);
  const storePath = path.join(storeRoot, ...'packages/client/ui-settings-models/src/client/store.ts'.split('/'));
  fs.appendFileSync(storePath, "\nthis.schema.hasPath(namespace.base, [...entry.settingsPath, 'models'])\n");
  assert.throws(() => assertDesktopForks(storeRoot, '0.1.0-rc.5'), /store\.ts must not contain/);
});
