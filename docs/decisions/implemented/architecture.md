# 架构已落地决策账本

本文件合并归档原 `docs/decisions/implemented/architecture/` 下的 11 份已落地决策摘要。完整历史单文件可通过各条目标注的提交快照（`04584c4482e`）查阅。

## 2026-09-28-single-panel-in-place

**Decision: 单一右栏原位工作环** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/architecture/2026-09-28-single-panel-in-place.md)

- > Supersedes 2026-09-27-empty-state-upstream-guide
- 入口卡片位于经典 surfaces 列，点击却打开另一条 dock 列并收起原列。用户确认保留当前外观，移除第二套右栏，入口和内容原位切换。
- 只挂载一个全高右栏容器，以 Sidebar 的页签/资源生命周期管理所有上游功能，保留 DSHD 320px 两列卡片、窗口顶部页签、关闭键在标题右侧和窗口控件避让。移除经典栏体的挂载和双向互斥切换；文件、Office、浏览器、终端链接和标题栏统一指向同一所有者。关闭最后内容页签原位恢复 guide。mini 打开可以保留当前展开状态。

## 2026-09-28-runtime-instance-layout

**Decision: 运行时按源实例装配并在解压后恢复链接** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/architecture/2026-09-28-runtime-instance-layout.md)

- 严格门禁恢复后，真实安装树在两个 send peer 实例被合并处失败；旧拍平模型也会把共享依赖拆成多个缓存实例。只靠发布文件相同或局部嵌套无法表达原始依赖图。用户在门禁修复后要求全面修复，授权继续处理实际布局及发布前全部红项。
- 记录审计：局部回退决定 的显示与持久化取舍仍有效，本决定仅取代其后续依赖布局冻结；门禁修复 的严格身份检查继续有效。原发布链和生产安装包验收规则不变。
- 以源目录 realpath 为实例键收集生产依赖、已安装可选依赖和 peer 闭包。循环用已访问实例收敛；缺少必需依赖、测试专用包、预算超限或目标冲突均失败。

## 2026-09-26-upstream-desktop-bridges

**Decision: 上游桌面能力桥（update modal / webview browser / welcome / platform embed）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/architecture/2026-09-26-upstream-desktop-bridges.md)

- 上游 `apps/desktop` 把若干桌面能力绑在它的 Desktop Host（`profiles/desktop` + 专属进程通道）里：确认对话框壳层、webview 浏览器 guest、Welcome 登录窗、Platform 文档内嵌（usage/充值）。鲸屿走 `profiles/web` + overlay，直接挂上游 desktop app 会换掉整套壳。需要的形态是：能力采纳、外壳自留、桥面收窄。
- 每个能力各移植最小主进程件 + 收窄 preload 面，官方 client 代码零改动消费：
- 1. **确认对话框壳层**（`update-dialog.js`/`update-overlay.js`/`update-attention.js`/`update-presentation.js` 移植）：透明子窗 modal 复用上游几何/焦点契约，样式换我们的深色设计语言；`dshDesktop.updates = {status, open, subscribe}` 窄桥喂我们自己的 GitHub Releases 状态机——上游 `ui-updates` 与 up

## 2026-09-26-review-diff-highlight-worker

**Decision: ReviewDiff 语法高亮移入内嵌源码 Worker，主线程只保留有界降级** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/architecture/2026-09-26-review-diff-highlight-worker.md)

- 上游采用计划 D5 要求每个高亮相关主线程任务 <50 ms，且「首次 grammar/tokenize 使用可测小于 50 ms 的 worker 或可中断分片，不把同步长任务原样挪进 timer」。实测在真实 Electron/Chromium 中，共享 ReviewDiff 首次 tokenize 内部存在单次不可分割的逐规则 scanner 构造（单次 `tokenizeLine2` 调用 50–200 ms，首块 1 行仍是 ~66 ms 固定成本）。`tokeni
- 按 `ui-sidebar-documentpreview` 既有内嵌源码 Worker 配方式实现：
- 1. `markdown/highlight-engine.ts`：从 `highlight.ts` 拆出的 worker-safe 引擎核（shiki 引擎、pattern 表、warmup、`lineSpans`、`grammarRegistered`、`registerGrammarModules`），不含 `LAZY_GRAMMARS`——否则 rolldown iife 打包会把 40+ 懒语言模块全部内联进 worker 字符串。

## 2026-09-26-native-first-shortcut-interception

**Decision: 上游优先原生快捷键拦截（native-first shortcut interception）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/architecture/2026-09-26-native-first-shortcut-interception.md)

- Supersedes: 2026-09-25-local-first-shortcut-bridge
- > Supersedes 2026-09-25-local-first-shortcut-bridge
- `local-first` 策略保护终端/编辑区按键，代价是注册表绑定在主帧渲染器收到 `keydown` 之后才裁定：抢占式绑定（`workspace.associate`、Debug 键、用户改绑的 Ctrl+W）在物理层与本地语义竞争，iframe/webview guest 内的已受理绑定根本不会到达顶帧。上游采纳计划要求快捷键与官方桌面行为一致（`native-priority`）。用户拍板采用上游优先拦截语义，本记录取代 09-25 的 local-first 决

## 2026-09-25-task-protection-coordinator

**Decision: 任务保护协调器与 Host 接纳锁** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/architecture/2026-09-25-task-protection-coordinator.md)

- 上游 0.1.7-rc.2 的桌面任务保护（`apps/desktop-host` 的 update-tasks/quit-inspection）依赖官方 Desktop Host 装配；鲸屿跑的是独立 Node 的 Web profile，没有这套接线。退出、重启、停止、更新、增量安装各有入口，任一绕过检查都会中断正在运行的 agent、后台 job、到期调度或机器人例程。Launcher 直接对外部桌面 `taskkill /F` 则完全跳过确认。
- 保护拆成三层，全部决策集中在壳侧协调器 `src/main/task-protection.js`：
- 1. **Host 插件** `vendor/dsh-task-control/`：单例锁 + 在途请求集合 + 检查面。webServer 的 register/registerUpgrade/registerFallback 被原位包裹（含插件加载前已登记的路由），锁定期内新请求统一 503；`sessionController.resolveAgent` 与 `jobs.start` 被包裹，Schedule 投递、dshbot 例程、IM 渠道都不能在锁中开工。`/d

## 2026-09-25-desktop-office-runtime

**Decision: 桌面 Office 运行时装配（desktop office runtime）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/architecture/2026-09-25-desktop-office-runtime.md)

- 上游 0.1.7-rc.2 的 Office 能力由四件合成：`dsh-tool-workspace-dependencies`（锁定 Python/Node/pnpm payload 的原子安装）、`dsh-skill-office`（DOCX/PPTX/XLSX 技能 + `check_office.py` 资产）、`libreoffice-kit@0.1.1` + `win32-x64` 原生引擎（DOC/PPT/XLS 转换与 CLI 出图）、`ui-sidebar-
- 四条桌面自有接缝，全部复用既有 overlay 体系：
- 1. **`src/main/office-runtime.js`**：定位 bundled payload（dev=`build/office-runtime`，packaged=`resources/runtime`），校验 `runtime.json`（platform/arch/payloadDigest 全匹配）、独立 `node.exe`、`office-skills`（`check_office.py` + 三个 SKILL.md），并以 `dsh-skill-

## 2026-09-24-whale-runtime-footprint

**Decision: 鲸鱼娘按变化持久化并合并画布绘制** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/architecture/2026-09-24-whale-runtime-footprint.md)

- 部分取代：下文的渲染调度、Anime4K 延迟加载和依赖身份豁免已由局部回退决定撤销；对应段落保留为审查历史，不再是现行要求。其余保留项的验收限制也见该记录。
- 桌宠日志观察器每 2 秒无条件保存水位线。桌面 `saveConfig` 同时重写配置和加密凭据；用量镜像把当前时间放入比较内容，也每轮重写。实机连续四次观察到两个文件约每 2 秒修改一次。渲染器在 `tickStill`、推理完成回调和 rAF 中重复调用 `paint()`；Live 路径每次都清理脏矩形，rig fallback 每次全清屏。发布包还包含当前不会加载的 1024² 模型、旧 rig 备份和十张字节相同的表情壳文件。
- 日志观察器保留内存中的当前活跃时长，日志偏移、事件状态和提醒水位线变化时立即保存；只有活跃时长增长时至多每分钟检查点一次，正常关闭时补存不足一分钟的尾段。比较规范化后的落盘状态，避免内存游标超过配置上限后每轮重复保存。用量镜像比较业务字段，原子替换成功后才记录已写快照，失败则下轮重试；时间戳只在这些字段变化时更新。Canvas 由 rAF 在状态更新后统一绘制，无人交互时最高 60 fps；推理回调只更新最新帧，自动睡眠时推理节拍降低；每分钟成长值重扫的普通快照不再被当作互动

## 2026-09-24-whale-performance-partial-rollback

**Decision: 鲸鱼娘优化的局部回退与发布阻断** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/architecture/2026-09-24-whale-performance-partial-rollback.md)

- 性能优化缺少同条件修改前后对照和完整视觉、跨屏、自动降级启动验收，却引入了默认无人交互 60 fps 限制、睡眠 200 ms 推理节拍和 Anime4K 延迟加载。打包修复进一步允许同一源依赖在顶层版本冲突时变成多个模块实例；文件和版本一致不能证明模块级共享状态等价。用户要求停止开发、重新审查，并批准按审查建议局部回退。
- 记录审计：原优化决定 与本决定部分重叠，其渲染调度、Anime4K 加载顺序和依赖身份豁免部分由本文取代；写盘、资源去重和请求去重的理由仍适用。live-first 引擎和既有设置、交互决定不被本次回退取代。
- 恢复原有 `tickStill`、推理完成回调和 rAF 的绘制关系，撤销无人交互 60 fps 上限和睡眠 200 ms 节拍。推理仍为 50 ms，只有用户开启省电且空闲五分钟后为 110 ms。保留默认关闭的性能计数与普通成长快照不唤醒修复；测量脚本同步读取恢复后的节拍。

## 2026-09-23-harness-017-desktop-adaptation

**Decision: Harness 0.1.7-alpha.2 的桌面接口适配** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/architecture/2026-09-23-harness-017-desktop-adaptation.md)

- `dsh-v0.1.7-alpha.2` 改动设置表单、会话投影、作业服务和客户端槽位。直接沿用桌面端针对旧接口的代码，会让标题栏开关、设置页、代理列表和文档预览无法编译或失去实时更新；整树替换则会移除桌面已有交互。
- 现有决定审计：alpha.2 桌面适配 与本次决定部分重叠，继续约束会话引用及桌面特性；alpha.1 合并漂移裁定 继续提供上游契约优先、桌面特性保真的判定规则。本文只记录 0.1.7 新接口的适配，不取代两篇历史决定。
- 继续以旧 pin 为共同祖先做三方合并，将官方树与桌面扩展一起纳入新 pin；pin 只标识已应用的源码版本，不代表构建或发布验收通过。

## 2026-09-18-harness-alpha2-desktop-adaptation

**Decision: Harness alpha.2 的桌面接口适配** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/architecture/2026-09-18-harness-alpha2-desktop-adaptation.md)

- alpha.2 将会话导航从 session controller 拆到 workspace navigation，以持有引用代替全局 current 字段，并将输入队列改为 inbox。文本合并即使成功，也可能留下技能页错误作用域、代理面板无法跳转以及会话组件缺少注入的问题。
- 现有决定审计：alpha.1 合并漂移裁定 部分重叠，继续提供「上游契约优先、桌面特性保真」原则；本文仅记录 alpha.2 新接口的适配，不取代历史修复。
- 保留三方合并及原有桌面扩展，使用 alpha.2 的会话引用、状态接口和组件工厂；不恢复已删除的 current、queue 或 open 接口。
