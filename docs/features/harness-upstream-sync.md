# Feature: Harness 上游同步

| Field | Value |
| --- | --- |
| **id** | `harness-upstream-sync` |
| **last verified (release catalog)** | 2026-09-29 |
| **status** | `active` |
| **last verified (window gate)** | 2026-09-29 |
| **last verified** | 2026-11-08 |

历史验证与变更记录见 [docs/history/harness-upstream-sync.md](../history/README.md#harness-upstream-sync)。

## User paths

1. 开发者同步官方 Harness 固定版本，保留桌面扩展和已有用户修改。
2. 完成冲突解决、构建和回归后从源码启动桌面应用。

## Invariants

- Windows 壳窗遵循 [window-motion](window-motion.md)，同时保留原生动画与 20px 自绘外框；同步实际影响窗口样式、Electron 或相关集成时运行 `node scripts/run-window-motion-qa.mjs`，不能以几何状态检查替代原生样式及可见过渡验收。

- 使用以旧 pin 为共同祖先的三方合并，禁止整树覆盖桌面定制。
- 依据[唯一维护准则的上游整合规则](../maintenance/README.md#上游合并与差异保护)保护 WhaleIsle 已交付行为、修复、数据与权限契约；不采用“上游永远优先”或“本地实现永远保留”的默认裁定。等价迁移允许调整旧位置/字符串标记，但须保留真实行为断言，不能借此掩盖回归。
- 对上游增量与本地差异交集及其消费者核对语义冲突，即使 Git 自动合并成功也不省略。相关差异由各功能卡持有，`harness-desktop-forks` 只检查部分结构和源码标记，不是完整功能清单或实际运行证明；未登记差异先查清用途。
- 技术等价适配在授权范围内直接处理；未授权的能力删减、交互/默认值、数据或权限取舍按维护准则给出具体方案，由用户裁定。上游等价接管后移除冗余实现并更新差异归属；明确裁剪的功能和已修复缺陷不得随同步恢复。
- pin 仅在合并树成功应用后更新；未完成验证不得称为可发布版本。
- 不创建分支或发布；仅在用户明确要求时提交同步结果。保留任务开始时本地修改的原始快照及其他任务后续的独立更新。
- 设计语言、关闭按钮在标题右侧、独立桌面家目录和插件恢复契约保持。
- 新槽位拆出的常驻会话 header 与 Session header 共用一层网格和内边距，不能让右栏起点因重复标题容器而下移；`ui-conversation` 的所有浏览器可编辑设置字段须在 Host `Config` 中声明 volatile，以便 `ConfigForm` 写入真正持久化。

- rc.2 合并裁定：模型设置里手写路由的行使用上游推理等级编辑器（等级 + API 值，只剩 Off 时报 `modelReasoningNeedsLevel`），其余行保留桌面思考强度复选框及 `effortOffAlone`；上游编辑器的档位选择改用 `SettingsSelect`，模型设置界面不出现原生 `<select>`。插件管理器“已确认版本”弹窗自行显示拒绝原因与重试，桌面安装 Toast 不再重复该输入错误；其余安装反馈仍走 Toast。模型选择器触发器的标签插槽外层为 `display: contents`，回退时仍是 `FlipText className={css.triggerLabel}`。
- rc.4 合并裁定：用户确认保留上游默认加载的 `ui-entry-customization`（左栏「更多」、对话「更多会话视图」、右栏「更多工具」，提供浏览插件与 Creator 草稿）。Tooltip 采用上游 `placeTooltip`（放不下时换到对侧），保留桌面 `usePresence` 淡出快照；Menu 同时保留桌面 `matchAnchorWidth` 与上游 `minWidthFromAnchor`。右栏引导保留桌面标题与正方形卡片网格及全部描述，「更多工具」占一格。对话头部保留桌面两行布局与显示条件（视图标签设置、托管会话、空白隐藏），叠加上游按宽度折叠；标签间距 36px、行高 27px。左栏埋点改用上游 `trackEntryClick`，`selectPanel` 不再重复上报。新会话保留桌面无目录流程，采用上游按预设筛选空白会话与 `whenDraftExists`；Creator 仍由桌面 `beforeOpen` 在实际打开的会话上设置。DeepSeek 列表代码移入 `llm-deepseek` 后，桌面 `modelOverrides.<id>.disabled`、已配置但未列出的模型与旧版 `models` 换算随之迁移，API Key 路线同样生效。
- rc.1 合并裁定（2026-11-08 维护者确认按本条处理）：手机/平板侧栏继续使用桌面自己的 phone overlay（`AppFrame` 保留桌面版），不采用上游新增的抽屉与横屏折叠；`SidebarOwnerProps.drawer` 改为可选，`SidebarRoot` 里的上游抽屉代码保留但不触发。FloatLayer 采用上游新的拖拽与回弹手势，桌面 `--dshd-wco-caption` 并入 `floatBounds()`，`canDockTab` 保留。ModelSelect 与 Menu 采用上游 `useAnchoredPosition` 与上下文菜单，桌面 `usePresence` 退出动画、玻璃度公式、`matchAnchorWidth` 保留；`ui-deepseek-model-label-1017` 随上游删除，改用目录 badge，桌面 FlipText 与省略号样式补进 `ModelSelect.module.css`。open-in-app 采用上游右键菜单与 `OpenInAppToast`，失败 Toast 仍保持到关闭。插件管理器用上游结构，桌面已删的内联失败与重试块继续不出现。单个删除会话无横幅（桌面），批量清除用上游 toast。`ui-workspace` 行菜单改为上游右键菜单，桌面额外项（目录动作、归档会话删除）重新注册为 `contextMenus` 贡献；设置界面保留桌面左栏，不采用上游「四座位」网格。`ui-schedule` 任务详情整体采用上游统一编辑器，桌面原有的失败 Toast 与操作、cron 无效聚焦、保存按钮 loading 没有移植。文件侧栏与文本预览采用上游，桌面 `loading` 标记换成 `refreshing`。会话日志导出保留桌面菜单并加入上游「复制 Markdown」。右栏采用上游，叠加桌面 floatingOnly、expand、mountOnOpen。`ForkSession` 随上游删除，「Project 会话不可 fork」移入 `context-menus.tsx`。工具执行器变为插件：`dsh-project` 与 `dsh-whale` 的任务工作者显式启用 `tool-executor-native`，Project 的环境 PTC 用例改为停用 native 并启用 ptc 执行器。
- 0.2.3-alpha.2 合并裁定（2026-11-24）：根仓库与 CI 的 Node.js 门槛升级至 `^24.22.3 || >=26.13.1`（`.nvmrc` 为 `24.22.3`）；`OFFICE_SKILL_FOLDERS` 随上游单技能化收口为 `['office']`。`packages/bundle/web-app/cordis.patch.yml` 保留 `authentication-token`（桌面启动必需），将上游 `remote-connection` 设为 `disabled: true`（统一走 WhaleIsle ChisaCode），保留 `action-cards` 及 5 个伴随行并将 `action-cards.config.enabled` 默认设为 `false`（用户可在设置开启）。跟随上游移除 `base/cordis.patch.yml` 中固定的 `web.searchProvider: deepseek-search-api`（DeepSeek 路由自动走 Messages 搜索）；遵循上游 `workspace-write` 边界跟随 Session 当前目录，Worktree 子代理写入 `.git` 默认走审批、不自动授予 `gitCommonDir`。启用上游 `ui-session-panel`（同时保留桌面 `ui-agents-panel`，并在 `ProjectRow` 对无目录会话隐藏 `scratchCwd`）；`ComposerResizeHandles` 水平宽度拖拽桥接到上游统一非继承轴 `--dsh-chat-user-width`（废弃分叉的 `--dsh-composer-flow-width`），`skins.css` 的 720px 宽度规则下移至 `[data-dsh-chat] [data-conversation-content]`。随上游退役 `ui-settings-plugins` 与 `ui-settings-plugin-inventory`（WhaleIsle 独立保留 `ui-settings-mcp`/`skills`/`market`，`settings.section.view` Factory 透传可选 `indexOnly`），`ui-settings-models` 目录模型合入上游 `ModelReasoningEfforts` 编辑能力；`SubagentHeaderLineage.module.css` 随上游重命名为 `SubagentCatalog.module.css`；`dsh-whale`、`dsh-project`、`dsh-remote` 迁移至 `peer.principal.kind === 'owner'` 鉴权；`mobile/web/conversation/fold.js` 兼容子代理 `agent-message` 首条任务。

## Allowed touch

- `vendor/deepseek-harness/` — 官方更新、冲突解决与必要兼容修复。
- `vendor/harness-upstream.json`, `vendor/README.md` — pin 与桌面差异说明。
- `src/shared/harness-desktop-forks.js`, `src/shared/harness-desktop-forks.test.js` — 等价迁移不变量与版本检查。
- `src/main/dsh.test.js` — 随上游解析器变更验证桌面启动参数。
- `docs/design-language*`, `docs/handbook/modules/build-release.md`, `docs/features/`, `docs/decisions/` — 升级契约与兼容裁定记录。

## Do not touch

- 已有发布说明、desktop-pet 和 windows-installer 卡的未提交修改。
- 用户数据、凭据、其他 vendor 插件、发布或部署状态。

## Gates

| Kind | What |
| --- | --- |
| Automated | 实现及冲突裁定完成后，按维护说明的[上游合并与差异保护](../maintenance/README.md#上游合并与差异保护)验证实际受影响的用户路径，复用相关检查；文档修改按需核对链接 |
| Manual / QA | 启动链或跨层集成受影响时执行 `npm run smoke:source` 与源码应用重启；UI、文件、权限等路径按实际影响直接观察 |

## Sources

- Design: [设计语言](../design-language.md)
- Spec / plan: [上游同步方案](../superpowers/ARCHIVE.md#2026-08-18-harness-rc7-vendor-pin)
- Decision: [alpha.2 桌面适配](../decisions/implemented/architecture.md#2026-09-18-harness-alpha2-desktop-adaptation)
- Decision: [0.1.7-alpha.2 桌面适配](../decisions/implemented/architecture.md#2026-09-23-harness-017-desktop-adaptation)
- Decision: [标题栏点击区域](../decisions/implemented/bug-fix.md#2026-09-23-titlebar-click-regions)
- Implementation entry: [harness-sync.js](../../src/shared/harness-sync.js)
