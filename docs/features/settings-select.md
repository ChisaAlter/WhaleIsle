# Feature: SettingsSelect（设置下拉）

| Field | Value |
| --- | --- |
| **id** | `settings-select` |
| **status** | `active` |
| **last verified** | 2026-09-23 |

历史验证与变更记录见 [docs/history/settings-select.md](../history/README.md#settings-select)。

## User paths

1. 设置 → 模型（`ui-settings-models`）：视觉模型（`VisionModelPicker`）、提供方协议与编辑表单（`ProviderEditor`）、重试策略（`RetryPolicyEditor`）等表单下拉。
2. 设置 → MCP（`ui-settings-mcp`）：传输方式；列表「启用状态」筛选。
3. 设置 → Skills（`ui-settings-skills`）：来源筛选。
4. 设置 → 通用 / 界面 / 对话：语言（`locale` `LanguageRow`）、关闭窗口（`CloseBehaviorRow`）、启动时行为（`AutoStartDesktopRow`）、更新渠道（`DesktopChannelRow`）、Harness 恢复次数/延迟（`HarnessRestartRow`）、忙碌时 Enter（`EnterBehaviorRow`）、新会话权限默认（`PermissionRow`），以及经 `PreferenceRow` 统一驱动的对话工作详情/折叠时机/折叠回复（`TranscriptViewRow`）、链接打开方式（`LinkOpeningRow`）与性能用量详情（`PerformanceUsageRow`）。
5. 外观（`ui-theme`）：背景特效设置与图库图源类型（`BackgroundEffectRow`、`WallpaperSources`）。
6. 通用配置表单与桌面内置插件：`ConfigField`（`choices` 非空时使用 `variant="block"`）、`dsh-usage-panel`（`BillingSettingsModal`、`SessionsCard`、`ProjectRankCard`、`MoreRankModal`，紧凑 `size="sm"`）、`dsh-im`（`AgentPresetEditor` 与 Feishu / Telegram / WhatsApp 渠道模式选择，紧凑 `size="sm"`）、`dsh-whale`（`GlobalBotsSettings` 桌宠绑定队友选择，紧凑 `size="sm"`）、`dsh-remote`（端口转发方向与主机指纹策略）、`dsh-cloud`（云同步/路由）、`dsh-deepseek-tools`（默认音色）、`ui-settings-remote`（监听范围）及 `BeamSettingsModal`。

打开列表是官方 `Menu`，不是系统原生 `<select>`。

## Invariants

- `SettingsSelect` 是 `ui-primitives` 公开原语（`variant="inline"|"block"`、`size="md"|"sm"`，`md` 36px 默认、`sm` 30px 紧凑尺寸，`align`）。样式只用 `--dsw-alias-*` 与组件局部令牌，无字面颜色。`block` 触发器与打开列表都跟字段同宽（`Menu.matchAnchorWidth`），列表底用 `--dsw-alias-bg-module-platform`（与胶囊相同），不是 218px 玻璃卡片透壁纸。
- 菜单统一为 12px 圆角，条目使用 14px/22px 字级和 8px 圆角。块级列表通过共享 `MenuSurface material="solid"` 取得字段底色，不在功能样式里覆盖菜单材质。
- 选项集合与写入语义不变：只换触发器与打开面。
- 设置里的**值选择**走 `SettingsSelect`。行内操作菜单（删除确认、卡片展开、开关）不是下拉，不改。
- 触发器标签在选值替换时走 `FlipText`（flip recipe，400ms；减弱动效立即换文案），与 Composer 模型 / 权限芯片同一份动效合同（`docs/motion.md` flip 表）。
- Composer 模型座 / `/permission` 芯片不在本卡。
- 存在性由 `src/shared/harness-desktop-forks.js` 的 `FORK_FILE_MARKERS` 钉住（`PreferenceRow.tsx` 检查 `<SettingsSelect`）。

## Allowed touch

- `vendor/deepseek-harness/packages/client/ui-primitives/src/SettingsSelect.tsx` / `.module.css` / `ConfigField.tsx` / `index.ts` 与对应 client spec
- `vendor/deepseek-harness/packages/client/ui-primitives/src/Menu.tsx` / `Menu.module.css`（仅 `matchAnchorWidth`）与 `tests/atoms.client.spec.tsx` 对应用例
- 各设置分区与内置插件里的值选择：`ui-settings-mcp`、`ui-settings-skills`、`ui-settings-models`、`ui-settings-general`（关闭窗口 / 启动方式 / 更新渠道 / Harness 恢复）、`ui-chat`（`PreferenceRow`、`TranscriptViewRow`、`LinkOpeningRow`、`PerformanceUsageRow`）、`locale` 语言行、`ui-conversation` Enter 行与 `BeamSettingsModal`、`ui-permission-presets`、`ui-theme`（`WallpaperSources` / `BackgroundEffectRow`）、`ui-settings-remote`、`dsh-usage-panel`、`dsh-im`、`dsh-whale`、`dsh-remote`、`dsh-cloud`、`dsh-deepseek-tools`

## Do not touch

- 传输 / 权限 / 关闭行为等选项集合与语义
- Composer `ModelSelect`、会话 `/permission`、侧栏非设置菜单
- Appearance 图源 CRUD 规则（属 `wallpaper-gallery`）

## Gates

| Kind | What |
| --- | --- |
| Automated | vendor：`settings-select`、`mcp-section`、`skills-section`、`close-behavior-row`、`language-row`、`enter-behavior-row`、`permission-presets-row` client spec。Desktop：`npm test`（fork 标记） |
| Manual / QA | 打开设置各分区，下拉均为官方胶囊 + Menu |

## Sources

- Decision: none

- Handbook: [../handbook/appendix/settings-sections.md](../handbook/appendix/settings-sections.md)
- Registry: `src/shared/harness-desktop-forks.js` `FORK_FILE_MARKERS`
- Implementation: `packages/client/ui-primitives/src/SettingsSelect.tsx`
