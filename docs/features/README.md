# 产品功能资料

记录长期保持的用户行为契约、负责代码入口和桌面差异。卡上的验证入口用于按改动范围定位现成检查，不展开为每次修改必须全跑的固定清单。当前开发与防回归工作方式见 [维护说明](../maintenance/README.md)。

## 与其他文档的分工

| 层 | 职责 | 本树是否替代 |
| --- | --- | --- |
| [docs/handbook/](../handbook/README.md) | 蓝图、流程、模块当前态 | 否；卡片挂手册章 |
| [design-language.md](../design-language.md) / [motion.md](../motion.md) | 视觉与动效语言 | 否；卡片只链接 |
| [superpowers/ARCHIVE.md](../superpowers/ARCHIVE.md) | 历史设计与施工归档索引 | 否；定稿后把不变量收进卡片 |
| [qa/production-acceptance-test-cases.md](../qa/production-acceptance-test-cases.md) | 历史用例库：需要时查找相关操作步骤 | 否；卡片 `gates` 挂用例 ID |
| [docs/decisions/](../decisions/README.md) | 决策记录：动机、被否方案、根因教训 | 否；卡只写「是什么」，「为什么」链到决策记录 |
| harness Agent Notes | 上游决策记录 | 否；桌面相关卡可链接 |
| `.cursor/rules/*.mdc` | 按文件路径触发的负责资料导航入口 | 否；细节以卡和唯一维护准则为准 |

本树保存当前产品契约；架构细节链接到 handbook，历史验证链接到 [docs/history/README.md](../history/README.md)，不重复维护同一事实。篇幅按必要内容决定，不设页数要求。

## 更新方式

实际用户行为或权限边界改变时更新负责页面，新增功能卡同步登记到下方索引（由 `npm run check:guards` 校验）；普通实现修复只需 PR 与回归测试。长期上游差异由相关功能页说明行为和原因，源码标记位置见 `src/shared/harness-desktop-forks.js`。

## 索引

| id | 一句话 | 主入口 | gates 摘要 |
| --- | --- | --- | --- |
| [Whale UI](openui.md) | 正文、工具卡和会话面板的统一交互页面与原会话动作 | `ui-chat` / `src/whale-ui` / `src/main/openui.js` | 语言、状态与动作回归，生产构建和实际应用检查 |
| [release-process](release-process.md) | 自动发版、影响验证与原包分发流程 | release/publish workflows | 版本、资产校验与工作流测试 |
| [window-motion](window-motion.md) | 20px 透明圆角与 Windows 原生动画同时保持 | `shellWindowChrome` / window factories | 参数单测 + HWND/IPC 实机 + 可见过渡 |
| [desktop-branding](desktop-branding.md) | 桌面与 Web 侧栏双色驼峰「Wisle」，保留 Harness 归属 | `ui-brand-official` 品牌槽位 | 定向测试、官方构建、深浅色复核 |
| [vision-fallback](vision-fallback.md) | 识图路由的图片准入、描述与主请求重写 | llm-vision-fallback / agent-loop | 无密钥组合与图片准入 |
| [core-regression-gates](core-regression-gates.md) | 核心会话、模型和工具回归阻断 CI | test.yml | 核心集合与 CI 契约 |
| [wallpaper-gallery](wallpaper-gallery.md) | Appearance 行 + 图库窗；图源只在窗内 | `WallpaperRow` / `WallpaperGalleryModal` | TC-APP-002…010 |
| [background-gradient](background-gradient.md) | 无背景图时的流动渐变特效底（独立 block） | `BackgroundEffectRow` / `applyWallpaperLayer` | TC-APP-015 |
| [cursor-effects](cursor-effects.md) | 指针划过处的装饰特效：像素拖尾 / 流体飞溅二选一，预设 + 自定义 | `CursorEffectRow` / `applyCursorFxLayer` | ui-theme client specs |
| [metallic-paint](metallic-paint.md) | 原生 button hover 叠加半透明银灰扫光（附加层，不替换原 hover） | `metallic-paint.css` / `installThemeStyles` | ui-theme client-styles spec |
| [transparent-theme](transparent-theme.md) | 外观「透明主题」开关：有壁纸时全表面 0% 填充、压暗 mask 移除 | `ThemeRuntime.setTransparentTheme` / `TRANSPARENT_ATTR` | vendor ui-theme client specs |
| [sidebar-mask](sidebar-mask.md) | 外观「隐藏侧栏遮罩」开关：侧栏与工作区同底，只留分割线 | `ThemeRuntime.setSidebarMask` / `SIDEBAR_UNMASKED_FILL` | vendor ui-theme client specs |
| [marketplace-settings](marketplace-settings.md) | 设置内市场（桌面自有代码）；无独立窗 | `marketplace-install` / `ui-settings-market` | TC-EXT-001…005 |
| [surfaces-work-loops](surfaces-work-loops.md) | 右栏工作环，非空态卡片 | preview / ui-files | TC-SURF-001…007 |
| [tool-result-images](tool-result-images.md) | 工具结果中的 MCP/浏览器图片原位查看，走既有持久附件 gallery | vendor ui-tool / ui-attachment | focused ui-tool specs |
| [boot-page](boot-page.md) | 海平线启动/恢复 | boot / controller | TC-INST-003…007、012、013 |
| [desktop-welcome](desktop-welcome.md) | 欢迎 | welcome | 渲染 |
| [terminal-drawer](terminal-drawer.md) | 底栏 PTY 工作环 | `pty.js` / ui-user-terminal | TC-TERM-001…004（TC-WS-006 仓） |
| [settings-select](settings-select.md) | 设置内值选择统一为官方胶囊 + Menu | `SettingsSelect` | vendor client spec |
| [account-settings-entry](account-settings-entry.md) | 设置与远程配对收束到账户菜单，缺席保留原入口 | `ui-settings-account` / `settings.launcher` | 定向测试、官方构建、桌面复核 |
| [account-browser-sign-in](account-browser-sign-in.md) | 桌面登录链接就绪时自动打开系统浏览器 | `ui-settings-account` / `shell.openExternal` | 定向测试、桌面复核 |
| [mobile-remote](mobile-remote.md) | 侧栏远程弹窗 + `mobile/web` SPA；入口开放，配对默认关闭 | `DshdRemote` / `ui-settings-remote` | 卡内实机矩阵为准 |
| [wisle-cloud](wisle-cloud.md) | Wisle Cloud 双账号解耦、Space 混排、`.seal` 信任防线、模式 A 凭据、Handoff/Bundle 与移动端直连 | `src/main/cloud` / `dsh-cloud` / `cloud-multiplexer` / `mobile/*/cloud` | 云运行时/插件/混排/移动端单测 + `check:guards` + `Wisle-Cloud` E2E |
| [remote-settings](remote-settings.md) | 设置→远程双标签（网关 + dsh-im）；未配置时默认服务器模式 | `ui-settings-remote` / `dsh-im-desktop` | 桌面装配回归；真实账号绑定/收发按卡内门槛验收 |
| [remote-workspace](remote-workspace.md) | SSH 机器管理、远程目录选择与镜像工作区 | `dsh-remote-desktop` / `vendor/dsh-remote` | ensure/overlay/skip-compose + 负路径测试 |
| [kill-http-remote](_kill-http-remote.md) | 旧版 HTTP RemoteGateway 退役清单，统一单栈 ChisaCode 配对 | `DshdRemote` / `mobile/web` | 禁止恢复旧 `:3180` HTTP 网关 |
| [dshbot](dshbot.md) | 已移除旧 dshbot 插件的受管残留清理与用户数据保留契约 | `src/main/legacy-dshbot-preset.js` | TC-EXT-007 与迁移单测 |
| [plugin-session-navigation](plugin-session-navigation.md) | 插件固定会话的持久化标题、列表隔离与空会话布局 | vendor session-controller / ui-workspace | 投影、导航与真实插件链路 |
| [dsh-home](dsh-home.md) | 桌面 `userData/dsh-home`；Harness 不读官方 `~/.dsh` | `dsh-home.js` / spawnEnv | TC-INST-009、011；TC-WS-006 |
| [desktop-launcher](desktop-launcher.md) | 冷启动闸门：更新询问、启停桌面、版本、插件问诊 | `launcher.*` / launcher-gate | TC-LAUNCH-001…007 |
| [launcher-distribution](launcher-distribution.md) | 启动器轻量分发、双线路完整包与独立增量包（拟议） | `launcher.*` / 分发服务 / release workflows | 唯一启动器、签名清单、双镜像与 CI Setup 实机 |
| [launcher-components](launcher-components.md) | 启动器按需安装并监管官方 Magpie CLI（从旧版鲸桥自动迁移） | `src/launcher/magpie/` / `magpie-window.js` | 清单校验、迁移回滚、并发锁与零注入壳窗 |
| [data-import](data-import.md) | 启动器只读导入官方会话/插件名单 | `data-import.js` | TC-LAUNCH-004 |
| [session-archive](session-archive.md) | 归档隐藏；已归档里恢复/删除 | ui-workspace / workspace RPC | TC-CHAT-010、013 |
| [pinned-section](pinned-section.md) | 侧栏顶部「已置顶」区：所有工作区的置顶会话集中在最上面，标出所属工作区，原分组不再重复 | vendor ui-workspace（tree / Rows / WorkspaceBrowser / locales） | vendor client specs + 实机侧栏 |
| [session-idle-release](session-idle-release.md) | 没人在看、也没在干活的会话闲置后释放宿主内存；侧栏保留，切回重新加载 | vendor `session-controller` idle-release | vendor 单测 + 隔离实例实测 |
| [no-directory-sessions](no-directory-sessions.md) | 「无工作目录」会话（Host scratch cwd）；删工作区隐藏、重加恢复 | vendor `workspace` / `workspace-controller` / `ui-workspace` | vendor specs + 桌面 marker 单测 |
| [git-titlebar](git-titlebar.md) | 标题栏分支/提交/推拉；登记工作区即授权 | `git.js` / workspace-authority | TC-WS-006、TC-GIT-001…007 |
| [usage-stats](usage-stats.md) | 设置内跨会话 Token 用量；预置改版 dsh-usage-panel | `usage-panel-preset` / vendor 插件 | TC-EXT-008 |
| [composer-beam](composer-beam.md) | 运行态输入卡四角连续边光，4px 裁切壳不覆盖 dock | vendor ui-conversation InputBar | vendor focused CSS + Chromium 像素复现 |
| [composer-typing-fx](composer-typing-fx.md) | 外观可配置键入特效：叠加层 echo + 自定义光标，不碰 Lexical DOM | vendor ui-conversation `TypingFxLayer` / `TypingFxRow` | vendor focused specs + tsc + 桌面 marker 单测 |
| [composer-family-width](composer-family-width.md) | 输入卡改宽时统计行、Dock 与 Hero 控件联动 | vendor ui-chat / ui-conversation CSS | vendor vitest + marker 单测 + 实机坐标 |
| [composer-stats-peak-valley](composer-stats-peak-valley.md) | 会话统计/峰谷行与输入卡对齐；官方峰谷状态条与开关 | vendor `ui-conversation` / `ui-model-selection` | vendor client specs |
| [message-edit](message-edit.md) | 最新用户消息编辑后在当前会话重发 | vendor `ui-message-edit` | vendor client/host specs + test:gui + keyless edit e2e |
| [chat-cold-rows](chat-cold-rows.md) | 远离视口的对话行跳过样式与布局：长对话发送/流式不再整段重算，总高与滚动位置不变 | vendor ui-chat（chat-cold-rows / use-chat-viewport / ChatView.module.css） | vendor client specs + 实机长对话 trace |
| [running-spinner-cost](running-spinner-cost.md) | 运行中的「进行中」圆环旋转在 svg 根上：长对话运行期间不再每帧整页布局，页面帧数不再掉到 40 | vendor ui-primitives（StateDot） | vendor client specs + 实机长对话帧数/事件循环延迟 |
| [composer-dock-stability](composer-dock-stability.md) | 输入区上方目标/任务/队列卡与分支菜单：发送不闪、尺寸稳定后不整段重算样式、首开即满高 | vendor ui-conversation / ui-chat / ui-trajectory / ui-git | vendor client specs + 实机长对话逐帧 |
| [composer-draft-transition](composer-draft-transition.md) | 草稿首次发送时输入框连续落位、不贴底回弹 | vendor `ui-conversation` | 组件回归 + keyless 逐帧几何 |
| [windows-installer](windows-installer.md) | NSIS 品牌化安装器；`/S` 静默与 artifact 名不变 | `build.nsis` / `build/installer.nsh` | installer-branding 单测；TC-INST-001、009、010 |
| [dsh-tools](dsh-tools.md) | 工具调用名/ID 校验、失败重试与旧会话投影修复 | vendor llm / agent-loop / session / tools | focused Harness specs |
| [harness-upstream-sync](harness-upstream-sync.md) | 上游三方合并、桌面特性保真与集成验收 | `harness-sync` / `harness-desktop-forks` | sync/forks、构建、GUI/核心契约与源码冒烟 |
| [desktop-pet](desktop-pet.md) | 受限宠物浮层：Codex 皮肤、点击/拖拽动画、右键换肤、托盘开关与位置持久化 | `desktop-pet` / `desktop-pets` / `window` / `tray` | TC-DESK-010；focused tests |
| [desktop-live2d-pet](desktop-live2d-pet.md) | 整屏透明 Live2D 鲸鱼娘：点击穿透、拖拽物理、对话气泡、token 投喂成长 | `desktop-live2d` / `pet-growth` / `pet-live2d.*` | `node --test` focused；TC-DESK-011 |
| [whale-assistant](whale-assistant.md) | 第一方 `dsh-whale` 插件：常驻助理会话 + 设置分区 + 侧栏入口 + 桌宠桥 | `dsh-whale-desktop` / `vendor/dsh-whale` | `dsh-whale-desktop.test.js` + skip-compose |
| [projects](projects.md) | 左侧边栏独立入口 + 主区三栏项目看板（项目列表 / 嵌入协调者对话 / 执行者 Threads 与 Diff 审阅） | `dsh-project-desktop` / `workspace-authority` / `vendor/dsh-project` | `vendor/dsh-project/tests` + 宿主与客户端集成单测 |
| [directory-picker-drives](directory-picker-drives.md) | 目录选择器 Win32 卷选择层：「此电脑」列出全部盘符，可跨盘选工作区 | vendor `directory-picker` / `directory-picker-browse` | vendor spec + marker 单测 |
| [custom-instructions](custom-instructions.md) | 设置→通用自定义指令，作系统提示词末段随请求发送 | `ui-conversation.customInstructions` / `SystemPromptProjection` | ui-conversation 定向测试 + 真实模型验证 |
| [session-cost-display](session-cost-display.md) | 会话累计费用显示与按峰谷分桶计价；开关关闭时整行隐藏 | `PeakValleyRow` / `billedUsage` 投影 / `ui-model-selection` | vendor client specs + 设置开关回归 |
| [skills-groups](skills-groups.md) | 技能分组多选 tag picker 与分组开关批量切换 | vendor skills 设置（fork） | vendor 51/51 + fork 门禁 |
| [desktop-build-runtime](desktop-build-runtime.md) | 桌面清单与打包运行时契约：scripts/依赖/build 字段、vendor 资源与 afterPack 装配 | `package.json` / `package-contract.test.js` / `after-pack.js` | 结构契约测试 + packaged smoke |
| [update-center](update-center.md) | 启动器与桌面共用的更新中心：后台下载、自动选增量、断点与重启续传、线路回退 | `src/main/update-center/` / `renderer/update-center.*` | 服务/界面单测；隔离实例端到端续传与安装 |
| [task-protection](task-protection.md) | 退出/停止/更新前检查活动任务并确认；锁接纳排空后放行 | task-protection / dsh-task-control / peer 握手 | 协调器+插件单测；实机验收待 C |
| [close-behavior](close-behavior.md) | 关闭=收托盘或直接退出；首次隐藏一次性 toast | `background-notice` / `CloseBehaviorRow` | 定向测试 |
| [minimized-approval-popup](minimized-approval-popup.md) | 最小化或隐藏到托盘时右下角独立审批浮窗 + 跨平台应用图标数字角标 | `src/main/approval-monitor/` / `ApprovalPopupRow` | 单测、契约、官方构建与 Electron 实机 |
| [office-runtime](office-runtime.md) | 文档格式：DOCX/PPTX 创建编辑校验、PDF/XLSX 预览（拟议） | standalone runtime / `libreoffice-kit` | 待 P3 收口 |
| [keyboard-shortcuts](keyboard-shortcuts.md) | 统一快捷键体系（拟议） | 快捷键注册层 | 待 P2 收口 |
