# 历史设计与施工过程归档（Superpowers）

当前仍在推进的设计保留在 [specs/2026-11-13-project-superagent-redesign.md](specs/2026-11-13-project-superagent-redesign.md)。其余已定稿或已退役的 20 份规格、63 份施工计划及 99 份阶段性证据已合并索引如下（完整历史快照见 `04584c4482e`）。

## specs 历史设计归档

### 2026-11-03-project-attention-redesign

**Project 重设计 5.0：占用最少的注意力** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-11-03-project-attention-redesign.md)

- 项: 内容
- 版本: 5.0 草案 · 2026-11-03

### 2026-10-15-project-steward-redesign

**Project 重设计：好用的项目管家（Steward）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-10-15-project-steward-redesign.md)

- 版本：4.2 · 2026-10-16。状态：P1–P4 已在 `project-steward-p1` 分支实现（未提交）；前端、服务端、桌面端与 `host-composition` 集成测试相对基线均无新增失败（证据见 功能资料）。跨需求自动 worktree 并行与 P5 架构地图按 §5.4、§4.5 暂缓。尚未进行真实模型与桌面实机验收。
- 本文在 3.2 产品重设计、Team 架构、提示词契约 的基础上重新定调：保留既有执行底座（协调者=Team Lead、worker=真实 teammate、原生 mailbox/settlement），把产品重心放到"**单对话 × 持续提需求 × 项目长期记忆**"的体验上。

### 2026-10-08-project-team-architecture

**Project × Agent Teams：实现架构与迁移方案** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-10-08-project-team-architecture.md)

- 2026-10-10 · 设计 3.2 · 原生 Team 主链和要求归属、阶段授权、明确交付已接入集成工作分支；当前原生装配与用户路径的验收边界见功能资料，源码实现不代表真实模型或包验收通过。
- 用户再次明确：Project 必须与鲸屿的智能体团队结合。此前把 Agent Teams 降为可选、用 Project 自建持续 worker 体系的决定撤销。本文件是运行时实现依据；产品界面与流程保留，涉及团队的部分以本文为准；配套提示词同步修订。GitHub 研究见固定源码依据。

### 2026-10-08-project-prompts

**Project 提示词与交接契约** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-10-08-project-prompts.md)

- 版本：3.2 · 2026-10-10。状态：Lead/worker 契约、要求与修订、阶段授权、明确交付已接入源码；整体行为继续验收，当前证据见 功能资料。
- 3.2 使用 `project_request` 明确归属实际人类输入、目标版本及授权上限，`project_delegate` 绑定要求并安排较窄阶段，`project_deliver` 冻结精确结果清单并声明交付。宿主只在本轮真实可见回复、completed 结束与持久监听确认后提交 Delivery；失败草稿按原事件对账，不重跑成员。提示词不能代替这些宿主校验，也不能代替最终用户路径观察。

### 2026-10-08-project-product-redesign

**Project 产品重设计：长期对话与持续工作** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-10-08-project-product-redesign.md)

- 版本：3.2 · 2026-10-10。状态：要求与交付归属、阶段授权和长期视图已接入集成工作分支源码；原生装配、真实模型、完整画面与包验收仍按 功能资料 的实际证据判定。此前执行及 UI 验收不代表本版通过。
- 本文替代 2.0 设计 中的目标产品设计。当前实现状态仍见 功能资料；文中的目标行为不能作为已实现或已验证的证据。执行基础以 Project × Agent Teams 实现架构 为准，后台工作必须使用真实 Team。配套模型行为见 提示词与交接契约。

### 2026-10-07-local-project-agent-teams

**鲸屿 Project：本地工作目录、协调者对话与后台 worker** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-10-07-local-project-agent-teams.md)

- 版本：重新设计 2.0 · 2026-10-07
- 本文以用户最初提供的《Harness Project：协调者会话与后台 worker》为底稿，整体替换此前 1.1 方案。保留原文的协调者、可继续 worker、Session 和项目资料设计；按用户后续要求，将远端绑定和云端默认执行改成本地目录与本地执行，并落实“创建只选目录，真正的工作在对话里”。

### 2026-09-15-desktop-pet-game-design

**桌面宠物「鲸鱼娘」游戏设计（GDD）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-09-15-desktop-pet-game-design.md)

- > 对现有 Live2D 桌面宠物（`desktop-live2d-pet`）的正式设计定稿 + 数值审查 + 改进提案。
- > 方法框架：MDA / Bartle / 核心循环 / 经济水龙头-水槽 / 奖励节奏（参照 edhahn/agent-skills `game-designer` 与 fcsouza/agent-skills `game-design-fundamentals`）。

### 2026-09-06-mobile-web-android-interaction-design

**远程 Web 与 Android 交互改造设计** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-09-06-mobile-web-android-interaction-design.md)

- 日期：2026-09-06。状态：**approved / implementing**。
- Feature：`mobile-remote`。本文件是提案，不替代已交付 Feature 卡或设计语言。

### 2026-08-25-marketplace-desktop-integration

**市场内置桌面（与上游 dshmarket 分离）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-25-marketplace-desktop-integration.md)

- Deepseek-Harness-Desktop 把插件市场代码**内置为桌面自有代码**，与上游 `dshmarket` 插件彻底分离：不再把市场当成默认预装的第三方插件，也不再依赖它的 npm 包 / 插件安装路径。本文取代 2026-08-19 的预置决定（反转记录见 2026-08-25-desktop-owned-market-section.md）。
- 2026-08-18-marketplace-parity-design.md 里目录、白名单、失败可见性等产品约定继续有效；本文只改**所有权与渲染模型**。

### 2026-08-23-usage-stats-design

**用量统计：预置改版 dsh-usage-panel** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-23-usage-stats-design.md)

- 桌面启动时把 MIT 插件 `dsh-usage-panel` 装进 web profile（和 `dshmarket` 一样）。设置里多一个 `usage-stats` 分区，展示跨会话 Token 用量。视觉跟官方 `dsh web`：`ui-primitives` + `--dsw-alias-*`，不是第二套皮肤。
- 1. **底盘是社区插件，不是上游新包。** 快照在 `vendor/dsh-usage-panel`，来源 [AlfredChaos/dsh-usage-panel](https://github.com/AlfredChaos/dsh-usage-panel)。Host 用官方 `ctx.sessionProjections` 四桶（未缓存输入 / 输出 / 缓存读 / 缓存写），fork 去重，不写回会话日志。不改 `token-meter`、聊天 `StatsLine

### 2026-08-23-mobile-android-client-design

**手机 Android 客户端** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-23-mobile-android-client-design.md)

- 手机是电脑上 Harness Host 的伴侣，不是另一套带自己 API Key 的 Agent。系统相机扫桌面「远程」弹窗里的**同一条**二维码；Android 安装包用 Kotlin Jetpack Compose 原生页消化 `#offer=`，不是官方四栏 `dsh web`，不是 Electron `src/renderer` 的套皮，也不是用 WebView 加载 `docs/superpowers/mocks/2026-08-23-android-phone.
- 本规格覆盖 **Android v1**。iOS、Expo/RN 客户端不在范围。浏览器 SPA（`mobile/web/`）本规格不重画：同一 QR；Web 继续 cookie 登录。

### 2026-08-22-desktop-dsh-home-design

**桌面独立 Harness 家目录** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-22-desktop-dsh-home-design.md)

- 桌面壳拉起官方 `dsh web`，但不得与官方 CLI 共用 `~/.dsh`。共用时，官方或历史写入的 web profile 会在新装/升级第一次启动加载，或在写入 `desktop-plugins/` 时因文件锁失败。
- vendored 运行时已经在 `userData/runtime/<version>`。本设计只拆 **Harness 家目录**。

### 2026-08-20-mobile-web-client-design

**手机 Web 客户端（先做 Web）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-20-mobile-web-client-design.md)

- 手机是电脑上 Harness Host 的伴侣，不是另一套带自己 API Key 的 Agent。系统相机 / 浏览器扫桌面「远程」弹窗里的**同一条**二维码，打开的是 `mobile/web` 这套独立 SPA，不是官方四栏 `dsh web`，也不是 Electron `src/renderer` 的套皮。
- 本规格只覆盖 **Web v1**。Android 应用内扫码、原生页、iOS 另开计划。

### 2026-08-19-wallpaper-gallery-window-design

**壁纸图库窗口与图源管理** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-19-wallpaper-gallery-window-design.md)

- 外观里的背景图要能**浏览**，不能把「贴 JSON URL」当成产品。点「浏览图库」弹出窗口：上面分类 + 搜索，下面图片网格；可收藏；点图先确认是否设为壁纸，确认后再裁剪。图源的新增 / 编辑 / 删除也在这个窗口里，不拉到外观页。
- 视觉语言仍是官方 `dsh web`：`ui-primitives` + `--dsw-alias-*`。不抄 `marketplace.css` 的 hex，不新开 Electron 窗口，不第二套皮肤。见 design-language.md。

### 2026-08-19-files-browser-logic-port-design

**文件栏与浏览器：搬逻辑、去标记、变成 dshd** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-19-files-browser-logic-port-design.md)

- 右边栏 Files / Browser 要对齐对照源（本地 `C:\Ai\t3code`）里已经跑通的行为。拷进来的源码去掉对照源产品标记，改成 `dshd` 自己的名字。铬仍走 Harness `ui-primitives` + slot（贴 Pierre/lucide 会让官方 WebUI 铬失效）。函数体按原文落地，只剥 Effect/Atom/Schema 外壳。
- 1. **没有「不能搬」清单。** 对照源 Files / Preview 上出现的方法、字段、菜单项、手势，全部接到 dshd，并且接完后能用。唯一排除：原样 import 会让应用崩掉或让**已经能用的相关功能**失效。那种情况改接法，不删能力。

### 2026-08-19-dshbot-design

**dshbot：侧栏 Bot 列表与群聊** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-19-dshbot-design.md)

- > **状态（2026-08-25）：** 产品已改为**独立可发布 dsh 插件**（feature 卡 `dshbot` status=`standalone`）。桌面**默认不预置**；市场第一方行 / `dsh plugin add` 可选安装。下文「决定」中与现行实现冲突的段落以 **Grok-aligned 本地协议（2026-08-24）** 与 feature 卡为准。
- 桌面壳不再强制把插件 `dshbot` 装进 web profile；可选安装后官方侧栏多一个 Tab 插槽；不装时侧栏与现在一致。视觉语言仍是 `ui-primitives` + `--dsw-alias-*`，编辑走居中 `Modal`，不占用右侧 Files/Browser。

### 2026-08-18-t3-git-tool-verbatim-leftovers-design

**Git 工具：把不是必须自写的改回 T3** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-18-t3-git-tool-verbatim-leftovers-design.md)

- 标题栏 Git 工具已经按 T3 迁过 porcelain v2、`workingTree`、`prepareCommitContext`、`GitActionsControl.logic.ts` 状态机。本设计只处理**还留着的、没有正当理由的自写**。不新开产品能力。
- 视觉语言仍是官方 `dsh web`：`ui-primitives` 与 `--dsw-alias-*`。T3 的 lucide / shadcn / Tailwind / `@pierre` 不能贴过来。见 design-language.md。

### 2026-08-18-plugin-startup-recovery-design

**第三方插件启动恢复** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-18-plugin-startup-recovery-design.md)

- 桌面端在首次安装、升级、或 `dsh plugin add` 之后，用户 profile 里的第三方 bundle 会把整棵 plugin tree 拖死。Harness 对组合失败 fail-loud 是对的。本设计让官方 Web UI 一定能起来，并且默认不改用户的 `package.json` / `cordis.patch.yml` 去猜该禁哪个插件。
- 视觉语言仍是官方 `dsh web`。启动页只改仪器画布上的状态文案和现有按钮语义，不增加市场、卸载或第二套皮肤。见 design-language.md。

### 2026-08-18-marketplace-parity-design

**插件市场对齐 dsh-market** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-18-marketplace-parity-design.md)

- > **2026-08-25 更新**：市场的**所有权与渲染模型**已由
- > 2026-08-25-marketplace-desktop-integration.md

### 2026-08-18-harness-rc7-vendor-pin-design

**Harness rc.7 vendor pin** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/specs/2026-08-18-harness-rc7-vendor-pin-design.md)

- Reference for how Deepseek-Harness-Desktop records the official DeepSeek Harness baseline, merges a new official commit into `vendor/deepseek-harness/`, and keeps desktop forks, npx, node-pty, and pack assertions on one version.
- `vendor/harness-upstream.json` sits outside the vendor prefix and is the currently integrated official baseline, not the in-progress target.

## plans 历史施工计划归档

### 2026-11-13-project-superagent-redesign-plan

**Project 简化与 Super Agent 实施计划** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-11-13-project-superagent-redesign-plan.md)

- 日期：2026-11-13 · 状态：P1–P4 与 P5 源码定向验证完成，真实模型与打包验收待做 · [Issue #388](https://github.com/ChisaAlter/WhaleIsle/issues/388)
- **目标：保留完整普通聊天，右侧提供可折叠任务卡栏；以原生 Team/Subagent 承担工作，让主 Agent 专注调度、协调、验收与交付。**

### 2026-10-08-application-performance-optimization

**WhaleIsle 全应用性能优化实施计划** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-10-08-application-performance-optimization.md)

- > **For agentic workers:** Use `superpowers:subagent-driven-development` or `superpowers:executing-plans` when the user authorizes implementation. 本计划受当前用户指令、AGENTS.md 与 docs/maintenance/README.md 约束；不授权立即实施、创建 PR、发布或中断现有任务。先实现产品，再准备必要验证，不套
- **Goal:** 降低整个桌面应用的启动等待、交互延迟、CPU/GPU 开销、内存驻留和无效磁盘写入，同时保留功能、数据、权限、画质与后台工作语义。

### 2026-10-03-testing-release-rebuild-draft

**测试与发布系统重构草稿** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-10-03-testing-release-rebuild-draft.md)

- 记录日期：2026-10-03
- 用户要求恢复可持续的开发和交付：完成需求、修复真实用户故障、及时发布更新。现有流程增加了大量测试、维护手续和候选验收工作，但没有证明获得相应的质量收益，还延误了修复交付。不能再以测试数量、文档完整或 CI 次数代替产品结果。

### 2026-09-25-whale-full-animation-library

**鲸鱼娘完整动作与表情库方案（暂缓实施）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-25-whale-full-animation-library.md)

- 目标是丰富、完整、可以持续扩充的全身动作与表情库。抱食、挥手、蜷睡、伸懒腰只是代表动作，不是范围上限；原先的 24 动作 / 12 表情也不是数量上限。
- 保持用户认可的待机形象、头身比例、五官、蓝发与鲸鳍耳、白色头饰、服装、鲸尾及柔和笔触。遵循 设计语言 与 desktop-live2d-pet feature。现有待机母版不得被候选图覆盖。

### 2026-09-25-upstream-adoption-plan

**上游能力按需接入完整计划（鲸屿 × DSH 0.1.7-rc.2）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-25-upstream-adoption-plan.md)

- 本版依据当前工作树、官方版本查询及 GPT 第 23 轮审查重新制定，替代旧稿。候选调研和桌面对比保留为历史输入；冲突以本版的具名证据为准。架构选择及已有决定审计见接入提案。
- **本次只修订文档。** 下文施工、测试、构建、安装和重启都是后续实施要求。源码中存在某个包、临时隐藏失败入口、未运行的测试，都不等于能力已交付。

### 2026-09-24-launcher-refactor

**启动器重构计划：独立分发、双线路下载、增量更新与组件平台** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-24-launcher-refactor.md)

- > 交付单位是"用户可验收的完整结果"，不是施工批次。§2 验收单全部通过之前不停止、不交付；中间不产生"批次完成"式汇报。
- 重构**现有**启动器：`src/renderer/launcher.html` / `launcher.js` / `launcher.css` 是唯一 UI 源。首页、导入、版本、插件排查、设置五个分区与首页 Recovery Board 全部保留，不新建第二套启动器界面。

### 2026-09-19-audit-repair-optimization

**Audit repair and optimization plan (2026-09-19)** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-19-audit-repair-optimization.md)

- Source: read-only audit `c2c_a731` (HEAD `dc05e7ae1dd67f456092c0f688f7efc22587a27f`).
- Evidence: `iteration3-findings.md`, `iteration3-coverage.md`, `iteration3-provenance.md`,

### 2026-09-18-blank-session-reuse

**Blank Session reuse repair** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-18-blank-session-reuse.md)

- Scope: `plugin-session-navigation` and `no-directory-sessions`. Preserve current branch, unrelated changes, all user logs, explicit title pins, and ordinary draft configuration.
- New Session selected an old blank dshbot session after its presentation was released. Its durable user title remained pinned. `blank` means no turn has started, not that a Session has no identity.

### 2026-09-16-dshd-governance-rules

**Plan: DSHD 治理规则体系（借鉴上游 DSH 维护机制）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-16-dshd-governance-rules.md)

- 日期：2026-09-16 ・ 状态：草案待拍板 ・ 依据：`vendor/deepseek-harness`（dsh-v0.1.5-rc.2）治理层源码
- 把上游 DeepSeek Harness 的维护机制移植为 DSHD 自己的规则：决策记录、feature 卡生命周期、门禁脚本化、**全量双语配对**、本地/CI 分工、贡献者协作面、postmortem、agent skills。

### 2026-09-15-pet-gpu-menu-perf

**桌宠 GPU 占用 + 右键菜单卡顿 — 性能整改计划** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-15-pet-gpu-menu-perf.md)

- 日期：2026-09-15
- 卡片：`docs/features/desktop-live2d-pet.md`

### 2026-09-14-pet-indesktop-integration

**dsh-pet-indesktop 深度审查与本项目结合计划** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-14-pet-indesktop-integration.md)

- > 对象仓库：<https://github.com/MerZlin/dsh-pet-indesktop>（425★，v4.2.0，main 为 v4.2.1 候选）
- > 本地审查副本：`C:\Users\48818\AppData\Local\Temp\dsh-pet-indesktop`（约 52k 行 Python，106 段 WebM，1950 测试）

### 2026-09-13-dshbot-continuity-memory

**计划：dshbot 持续工作与长期记忆（实施版 v2，经对抗审查修订）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-13-dshbot-continuity-memory.md)

- 日期：2026-09-13。目标：Bots 从"被唤醒才工作的连续会话"升级为"有目标地持续推进、长期积累记忆"的 Bot。依据：Grok Bot 官方行为调研（`docs/research/grokbot-research.md`）、OpenBot（`docs/research/openbot-review.md`）、Hermes 参照实现（`C:\Ai\Hermes-Agent-desktop`）逐行核对、dshbot 四路代码审查（§2）、对抗审查（§3）。
- **代码归属**：业务代码在独立仓 `C:\Ai\dshbot`（含 tests/，Node ≥22.19 ESM，`npm test`）；`vendor/dshbot` 是工作树同步快照（当前逐字节一致），每批完成后同步；profile 经 junction 指向 vendor，改完只需重启应用。`/dshbot` RPC 挂载走 `ctx.inject(['connection'])` + `connection.rpc.handle`。

### 2026-09-08-marketplace-upstream-parity

**Desktop marketplace parity with dshmarket 1.45.0** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-08-marketplace-upstream-parity.md)

- Preserve the desktop Settings section, desktop profile, curated catalog-id IPC,
- HarnessController restart ownership, and DSHD design-language primitives/tokens.

### 2026-09-06-mobile-web-android-interaction

**远程 Web 与 Android 深度交互改造计划** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-06-mobile-web-android-interaction.md)

- 日期：2026-09-06。状态：**approved / implementing**。用户已于本轮回复“可以，继续”，批准计划与配套文档范围。实现与本地验证进行中；生产部署、覆盖用户安装仍需交付关口授权。
- Feature：`mobile-remote`。

### 2026-09-05-dshd-029-github-release-checklist

**DSHD 0.2.9 GitHub 发布检查单** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-05-dshd-0.2.9-github-release-checklist.md)

- 项目: 最终对象
- 版本 / 平台: `v0.2.9` / Windows x64；不发布 DMG 或 Android APK

### 2026-09-04-dshd-029-release-prep

**DSHD 0.2.9 发版准备（历史记录）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-04-dshd-0.2.9-release-prep.md)

- > 2026-09-06 发布收口：最终包固定为 `583b6fa` / Windows run `34015983516`，CI、打包冒烟及资产摘要已通过。用户在获知新包实机验收未完成后明确要求发布；本页下文的“不发布”和草稿描述保留为历史阶段记录。最终状态与授权见发布记录，中英文说明见 中文 / English。
- > 2026-09-05 更新：下文测试计数与提交列表是历史准备记录，不代表最终候选验收。

### 2026-09-03-dsh-rc1-vendor-merge

**dsh-v0.1.2-rc.1 一跳合树** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-03-dsh-rc1-vendor-merge.md)

- > 目标：把 vendored DeepSeek Harness 从 `dsh-v0.1.2-alpha.4` 一跳推进到官方
- > `dsh-v0.1.2-rc.1`（`a66e4702047846cdaa10c66c9d3df3951f5ea70d`），

### 2026-09-02-mobile-remote-defect-remediation

**手机远程 Web 全功能缺陷完全修复计划（生产交付级）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-02-mobile-remote-defect-remediation.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
- **Goal:** 把 2026-09-01 T2 rehearsal（`docs/qa/results/2026-09-01/full-web-v2/REPORT.md`）暴露的全部缺陷修到 0 Fail、0 未豁免 Blocked，并在真机 T2 与公网 T1 上按 mobile-remote-full-web-cases.md 签字。

### 2026-09-02-dsh-alpha4-vendor-merge

**dsh-v0.1.2-alpha.4 防降级合树与本地发布构建** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-09-02-dsh-alpha4-vendor-merge.md)

- > 目标：把 vendored DeepSeek Harness 一跳推进到官方
- > `dsh-v0.1.2-alpha.4`（`4e84901e6471b79ec0338099867ebb4606d12bb5`），

### 2026-08-31-ship-code-bugs

**Ship-code bugs Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-31-ship-code-bugs.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.
- > **2026-08-31 Trent:** Task 1 (dshbot `#path:` catalog) **cancelled / reverted**. Keep first-party row at `github:ChisaAlter/dshbot`. Remote is parked (`REMOTE_FEATURE_ENABLED=false`) instead of shipping pairing.

### 2026-08-29-post-merge-closeout

**合树后收口 Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-29-post-merge-closeout.md)

- ---
- name: Post-merge closeout fix

### 2026-08-29-dshbot-official-bots-ui-fallback

**Plan: dshbot official Bots UI fallback (2026-08-29)** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-29-dshbot-official-bots-ui-fallback.md)

- Touching: `dshbot`
- Official `@deepseek-ai/dsh` (≤0.1.1-rc.2) installs and mounts dshbot (bundle,

### 2026-08-28-remote-qr-entry-split

**Remote 扫码入口分流：App＝链接设备，浏览器＝web 端** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-28-remote-qr-entry-split.md)

- Touching: `remote-settings` + `mobile-remote`（2026-08-28）
- 「扫码链接手机端或者 web 端怎么说，我希望如果是 Android APP 扫码是链接设备，浏览器等其他设备扫码出 web 端。」

### 2026-08-28-remote-epipe-hardening

**远程 EPIPE 止血与守护进程收敛 — 执行计划** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-28-remote-epipe-hardening.md)

- Date: 2026-08-28
- Feature: `remote-settings`（涉及 mobile-remote 的提供方就绪面）

### 2026-08-28-dsh-decoupling-review

**dsh decoupling review — necessity and stability audit of the landed work** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-28-dsh-decoupling-review.md)

- > **SUPERSEDED (2026-08-28).** Trent confirmed a **full revert (全量回撤)** of all dsh decoupling work. PR #67 was merged into main (`541d36d5`) as-is, reverting both #64 and #66 in their entirety — including the token-mirror gate and handoff-d
- **Date:** 2026-08-28 · **Reviewed tree:** `main@47a35cec` (merge of PR #66) · **In flight:** PR #67 (`cursor/revert-dsh-decoupling-aebd`, OPEN, clean two-commit revert of #66 then #64, exactly the 13 landed files)

### 2026-08-27-settings-nav-icons-harden

**设置导航图标加固计划** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-27-settings-nav-icons-harden.md)

- [x] 四个新增图标达到官方 16px `currentColor` 线框族的约 1.1–1.3px 光学重量。
- [x] 12 个已知 section id 保持互异图形，未知 id 回退齿轮。

### 2026-08-27-settings-nav-icons-closeout

**设置导航图标收尾计划（第二轮加固）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-27-settings-nav-icons-closeout.md)

- 上一轮计划 `2026-08-27-settings-nav-icons-harden.md` 已勾完，但父级复查发现残留缺口。本计划逐项关闭。
- [x] `IconServerOutline16` 移除 path 上的 `transform="translate(...) scale(...)"`，改为原生 16×16 正坐标展开路径。

### 2026-08-27-post-consolidation-closeout-round-2

**合并收口第二轮（Post-consolidation closeout, round 2）：#51–#62 十二 PR 合并后的卫生、验证与文档收口** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-27-post-consolidation-closeout-round-2.md)

- > **For agentic workers:** 本计划同时是设计文档与执行记录。基线 `main@6874270c`（consolidation 合并 + DER INTEGER 修复），CI run 33075872577 全绿。执行分支 `cursor/post-consolidation-closeout-aebd`。复核时用 checkbox 对账。
- **Goal:** 把 12 个开放 PR（#51–#62）合并进 main 之后的残余收口做完：孤儿 draft PR 与分支卫生、#53 市场快照/契约门跟进、环境 Node 钉版、全量测试复验、合并面代码复审、实机缺口诚实记录、feature card `last verified` 刷新与 dshbot 发布链路核对。

### 2026-08-27-mobile-web-phase2-execution

**Mobile/Web Phase 2 执行计划 — P1 远程工作环** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-27-mobile-web-phase2-execution.md)

- Date: 2026-08-27
- Feature: `mobile-remote`

### 2026-08-27-mobile-web-phase1-execution

**Mobile/Web Phase 1 执行计划 — P1 会话与对话闭环** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-27-mobile-web-phase1-execution.md)

- Date: 2026-08-27
- Feature: `mobile-remote`

### 2026-08-27-mobile-web-phase0-execution

**Mobile/Web Phase 0 执行计划 — P0 正确性与恢复** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-27-mobile-web-phase0-execution.md)

- Date: 2026-08-27
- Feature: `mobile-remote`

### 2026-08-27-mobile-web-desktop-gap-analysis

**Mobile/Web 对照桌面端差距分析** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-27-mobile-web-desktop-gap-analysis.md)

- Date: 2026-08-27
- Feature: `mobile-remote`

### 2026-08-27-mobile-web-chisacode-parity

**Mobile/Web ChisaCode parity plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-27-mobile-web-chisacode-parity.md)

- Date: 2026-08-27
- Feature: `mobile-remote`

### 2026-08-27-dsh-tools-upstream-handoff

**dsh-tools upstream handoff checklist** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-27-dsh-tools-upstream-handoff.md)

- **Goal:** Submit the tool-call integrity fix (desktop PR #54, feature card dsh-tools) to the official `deepseek-ai/deepseek-harness` repository. This document exists because the desktop CI environment has no write access to the upstream rep
- **Do not** update `vendor/harness-upstream.json` until upstream has merged and tagged a release containing the fix; the pin records the integrated official baseline, never a pending PR.

### 2026-08-26-desktop-launcher-skip-recovery-production-loop

**2026-08-26 桌面启动器 / skip 救生启动 生产交付回路（审查 → 计划 → 对抗审查 → 执行）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-26-desktop-launcher-skip-recovery-production-loop.md)

- `Touching: desktop-launcher`（次要涉及 `marketplace-settings` 已登记的 after-pack 门禁行）。
- 承接 PR #44（分支 `cursor/fix-skip-plugins-recovery-0238`，基于 main tip `fdf12c4d`，6 个提交、无分叉），本文档是该分支收尾交付的计划与对抗审查记录。分支选择：**继续在 #44 分支上叠加**——该分支与 main 无分叉、PR 开放、本轮全部工作都是 #44 明确列出的 follow-up，另开新分支只会拆散评审上下文。

### 2026-08-26-deferred-d-series-production-loop

**2026-08-26 推迟项 D 系列（D1→D3→D2→D4）生产交付回路（审查 → 计划 → 对抗审查 → 执行）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-26-deferred-d-series-production-loop.md)

- `Touching: desktop-launcher`（次要涉及 `boot-page`、`usage-stats`、`windows-installer` 各自登记的行）。
- 承接 2026-08-26-desktop-launcher-skip-recovery-production-loop.md 对抗审查里**推迟**的 D1–D4 与 P2-4。本轮**另开分支** `cursor/deferred-d-series-production-0238`（基于 PR #44 tip `9568ad47`，#44 尚未合并、与 main 无分叉），**不**混入 #44；新 PR 显式声明依赖 #44。

### 2026-08-25-surfaces-terminal-hardening

**Surfaces + Terminal 生产交付审查与硬化计划** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-25-surfaces-terminal-hardening.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
- **Goal:** 以生产交付标准收敛右边栏 Surfaces 与底部终端工作环的真实缺陷（数据丢失、快捷键断裂、无消费者高权限 IPC、搜索性能悬崖），并同步文档 / 状态卫生 / QA 闭环。

### 2026-08-25-security-review-remediation

**2026-08-25 代码审查修复计划（H-1 / M-1…M-5 / L-1 / L-3 / L-5）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-25-security-review-remediation.md)

- `Touching: desktop-launcher, mobile-remote, dsh-home`。其余条目（H-1、M-1、M-2、M-5、L-1、L-3）为不改产品契约的本地安全 / 结构修复，无对应 feature 卡片，在此显式声明。
- **现状**：`src/main/index.js` `globalShortcut.register('CommandOrControl+Shift+I')` 是 OS 级全局快捷键：桌面端在后台时也会劫持其他应用的 Ctrl+Shift+I；且打包版无条件开 DevTools。

### 2026-08-25-security-hardening-followup

**2026-08-25 安全审查后续加固计划（M-4 深化 / 凭据存储可观测 / L-2 / L-4 / 护栏补强）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-25-security-hardening-followup.md)

- `Touching: mobile-remote, desktop-launcher`。B（凭据存储可观测）落在 About 区（ui-settings-general，桌面 fork 包）与 `config.js`，属桌面自有代码的本地增强；C（L-2 / L-4）为不改产品契约的本地修复，在此显式声明。
- 承接 PR #43（`docs/superpowers/plans/2026-08-25-security-review-remediation.md`），本轮做上一轮明确推迟与审查建议项。**不回退** #43 的任何修复。

### 2026-08-25-production-delivery-closeout

**生产交付收口计划（Delivery Closeout）— 2026-08-25** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-25-production-delivery-closeout.md)

- > **For agentic workers:** 本计划是当日开放 PR 的合并收口执行清单。步骤用 checkbox 跟踪；完成一项勾一项。
- **Goal:** 把当前开放的生产 PR（#33 hardening、#34 git-titlebar）收敛成**一条可直接合入 main 的主干候选**，补齐审查残留，跑通验证门禁与实机冒烟，并对做不到的项目（Windows NSIS、npm 实发）做诚实标注而非假装完成。

### 2026-08-25-post-consolidation-closeout

**合并收口（Post-consolidation closeout）：#39 落地、node-half 修复、QA 与实机缺口计划** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-25-post-consolidation-closeout.md)

- > **For agentic workers:** 本计划同时是设计文档与执行记录：Phase 1–4 已在云端执行完毕（含证据），Phase 5–6 是留给实机/人工的可执行手册。复核时用 checkbox 对账。
- > **第二轮追加（2026-08-25，模型 `claude-fable-5-thinking-high`）：** Phase 7–10 —— #40 落地记录、macOS watch 测试抖动修复、壁纸 qa:source 联网复验、TC-REM-002 解禁前置。Phase 7–8 已执行；9 见执行记录；10 为低优先设计。

### 2026-08-25-mobile-web-scan-android-parity

**手机 Web 端扫码 + 与 Android 对齐 Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-25-mobile-web-scan-android-parity.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **Do not commit**
- >

### 2026-08-23-mobile-android-client

**Android 远程客户端 Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-23-mobile-android-client.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **Do not commit**
- **Goal:** Ship a Kotlin Compose Android client that pairs via the same `#offer=` QR, talks Host unary + WebSocket with a JSON device token, and matches `docs/superpowers/mocks/2026-08-23-android-phone.html` for connect / chat / approval / s

### 2026-08-23-launcher-official-light-dark

**Launcher official light/dark Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-23-launcher-official-light-dark.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.
- **Goal:** Keep the cold-start launcher on the official dsh web light and dark tables (`data-ds-dark-theme`), never Appearance wallpaper seeds, with contract tests and QA that lock that split.

### 2026-08-23-github-issues-17-18-19

**GitHub issues 17 / 18 / 19 Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-23-github-issues-17-18-19.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
- **Goal:** Close [#17](https://github.com/ChisaAlter/Deepseek-Harness-Desktop/issues/17) and [#19](https://github.com/ChisaAlter/Deepseek-Harness-Desktop/issues/19) against shipped v0.2.7 plus 0.2.8 spawn-env hardening, and ship sidebar rest

### 2026-08-22-post-merge-test-debt

**Post-merge test debt (dsh 0.1.1-rc.1)** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-22-post-merge-test-debt.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Tasks 1–4 of this wave are independent and run in parallel. Do not commit from subagents (shared index + unrelated dirty files). Controller commits 
- **Goal:** Clear remaining post-merge test debt so production-acceptance lanes are green or evidence-backed waived. Do not change product behavior except Phase B6, which needs Trent confirmation.

### 2026-08-21-production-qa-blockers-fix

**Production QA Blockers Fix Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-21-production-qa-blockers-fix.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
- **Goal:** Clear the 2026-08-21 production acceptance Critical blockers so Windows installers ship a working Ghostty terminal (no wasm 404), pack/extract cannot silently omit assets, automation gates are green or honestly fixed, and appendix

### 2026-08-20-mobile-web-client

**手机 Web 客户端 Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-20-mobile-web-client.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **Do not commit**
- **Goal:** Ship an independent mobile Web SPA that pairs via `#offer=`, talks Host unary + WebSocket, and matches `docs/superpowers/mocks/2026-08-20-mobile-phone.html` for connect / chat / approval / settings. Android native is out of this p

### 2026-08-19-wallpaper-gallery-window

**Wallpaper Gallery Window Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-19-wallpaper-gallery-window.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Current `main` checkout — user declined worktrees. Steps use checkbox (`- [ ]`) syntax. Do **not** comm
- **Goal:** Replace the Appearance URL-dump gallery with a browse window (categories + search + grid + favorites + confirm-then-crop). Source add / edit / delete lives inside that window, not on Appearance. Sources: Bing, Wallhaven SFW, named

### 2026-08-19-terminal-slash-follow-and-conpty-drift

**Terminal slash-follow and ConPTY drift Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-19-terminal-slash-follow-and-conpty-drift.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Do **not** commit
- **Goal:** Make CodeBuddy `/` menu selection follow Up/Down with a visible info-fill bar on the chosen command row (not the `> /mod` prompt, not a stuck first suggestion), without regressing wallpaper glass or flooding TUI bold.

### 2026-08-19-files-browser-logic-port

**Files + Browser logic port Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-19-files-browser-logic-port.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Current checkout — do not create a worktree unless the user asks. Steps use checkbox (`- [ ]`) syntax. 
- **Goal:** Replace the thin Files / Browser work-loop rewrites with the reference behaviors, rebranded as `dshd`. Every Files/Preview method ships and works; the only skip is an import that would crash the app or disable an already-working r

### 2026-08-18-wallpaper-review-fixes

**Wallpaper Review Fixes Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-18-wallpaper-review-fixes.md)

- > **For agentic workers:** Use executing-plans in this workspace. TDD per task. Do **not** commit unless the user asks. Work on current `main` (existing uncommitted wallpaper feature).
- **Goal:** Close the review’s correctness holes and the silent product cuts, without reopening locked tradeoffs (Timeline, UHD, Unsplash, search, favorites, R18).

### 2026-08-18-wallpaper-review-fixes-round-3

**Wallpaper Review Fixes Round 3 Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-18-wallpaper-review-fixes-round-3.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. This session is current `main` checkout — user declined worktrees. Steps use checkbox (`- [ ]`) syntax 
- **Goal:** Close the line-by-line review holes on the shipped wallpaper gallery/crop path: cancel must ignore an in-flight crop even when `open` has not flipped yet, the Presence exit must not paint `<img src="">`, dismissing the gallery mus

### 2026-08-18-wallpaper-review-fixes-round-2

**Wallpaper Review Fixes Round 2 Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-18-wallpaper-review-fixes-round-2.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (this session, current `main` checkout — user declined worktrees). Steps use checkbox (`- [ ]`) syntax for tracking. Do **not** commit unless the user asks.
- **Goal:** Close the second-pass review holes on the locked Bing+JSON+crop path: crop decode fail-closed, JPEG bake evidence, rejected catalog URL copy, plus the related silent local-pick and confirm-before-load races.

### 2026-08-18-t3-git-tool-verbatim-leftovers

**T3 Git Tool Verbatim Leftovers Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-18-t3-git-tool-verbatim-leftovers.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. TDD. Do **not** c
- **Goal:** Replace the remaining unjustified self-writes in the titlebar Git tool with T3 behavior, keeping Harness skin, Electron IPC, and Windows overlays.

### 2026-08-18-plugin-startup-recovery-spec-restore

**Plugin Startup Recovery Spec Restore Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-18-plugin-startup-recovery-spec-restore.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. TDD. Do **not** c
- **Goal:** Restore the approved recovery spec where the implementation (and some review-fix tests) silently used a weaker contract.

### 2026-08-18-plugin-startup-recovery-delivery-restore

**Plugin Startup Recovery Delivery Restore Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-18-plugin-startup-recovery-delivery-restore.md)

- > **For agentic workers:** Use executing-plans (or subagent-driven-development) task-by-task. TDD. Do **not** commit unless the user asks. Work on the current checkout (uncommitted recovery + prior spec-restore).
- **Goal:** Close every remaining spec hole so production and tests match the approved recovery spec — no missing listed tests, no weaker substitute locked in.

### 2026-08-18-marketplace-parity

**插件市场第一轮：精选目录 + 一键安装 + 设计规范** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-18-marketplace-parity.md)

- 依据 docs/superpowers/specs/2026-08-18-marketplace-parity-design.md。本轮只做第 1 阶段。
- 工作目录：本 git worktree 根（`feat/marketplace-parity`）。Windows 上用 `node --test`；vendor 客户端测试在 `vendor/deepseek-harness` 下跑 `pnpm exec vitest run packages/client/ui-settings-plugin-inventory`。

### 2026-08-18-marketplace-parity-review-fixes

**Marketplace Phase-1 review-fix plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-18-marketplace-parity-review-fixes.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:test-driven-development. Stay in the `feat/marketplace-parity` worktree.
- **Goal:** Close the Phase-1 gaps the adversarial review proved: install specs match dsh-market `installTargetFor`, failed adds actually roll back, and a successful profile write plus failed `startHarness()` does not look like a failed insta

### 2026-08-18-marketplace-parity-review-closeout

**Marketplace 审查收口修复计划** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-18-marketplace-parity-review-closeout.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:test-driven-development. Stay in the `feat/marketplace-parity` worktree: `C:\Ai\Deepseek-Harness-Desktop\.worktrees\marketplace-parity`. Tasks are coupled — execute inline in th
- **Goal:** Close every remaining production-delivery review finding that is a real defect or a test that does not pin the rule it names.

### 2026-08-18-marketplace-parity-production-delivery

**Marketplace Phase-1 生产交付修复计划** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-18-marketplace-parity-production-delivery.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:test-driven-development. Stay in the `feat/marketplace-parity` worktree: `C:\Ai\Deepseek-Harness-Desktop\.worktrees\marketplace-parity`. Do not edit the main checkout. Tasks are
- **Goal:** Close the production-delivery gaps the two-axis review proved, without shrinking Phase-1 or inflating Phase 2–4.

### 2026-08-18-harness-rc7-vendor-pin

**Harness rc.7 Vendor Pin Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-18-harness-rc7-vendor-pin.md)

- > **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking. This plan implements the already-approved design; it 
- **Goal:** Pin vendored DeepSeek Harness to `dsh-v0.1.0-rc.7` (`99f6f02fecdb7dff40c3fbc9470f5907c29f74ca`), replace broken `git subtree pull --squash` with an isolated-worktree three-way merge, and make source / npx / node-pty / pack asserti

### 2026-08-15-surfaces-workbench-depth

**Surfaces 工作台加深 Implementation Plan** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/superpowers/plans/2026-08-15-surfaces-workbench-depth.md)

- > **对照来源（只读，已删除临时 clone）**：`omdsh-dev/DSH-better-sidebar` v0.12.2。借鉴交互与漏斗，不搬门户、不搬 `/sidebar/api`、不搬 `ctx.betterSidebar`。
- >

## 其他过程产物归档

- 历史验证证据、原型草稿与评审材料（共 99 个文件）保存在提交树 [04584c4482e](https://github.com/ChisaAlter/WhaleIsle/tree/04584c4482e/docs/superpowers)。
