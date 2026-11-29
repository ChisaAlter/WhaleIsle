# 已归档与已否决决策索引

本文件合并归档已被新方案替代（archived）或明确拒绝（rejected）的 9 份历史记录。

## 2026-09-22-single-visible-right-sidebar

**Decision: 桌面端只保留一条可见右栏**（`rejected`） · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/rejected/architecture/2026-09-22-single-visible-right-sidebar.md)

- 桌面端同时挂载了两套右栏：DSH 原版的 `ui-sidebar-right`（占用 layout 的 `rightbar` 槽）和桌面 fork 的 `ui-surfaces`（占用 `surfaces` 槽）。`ui-layout/AppFrame.tsx` 本身是四列壳 `sidebar | center | rightbar | surfaces`，两条右轨各自持有宽度状态、拖拽手柄与开关 API，且没有任何互斥规则，因此两者会同时可见。
- 结果是：聊天文件点击只会进入 `ui-sidebar-right`，而最右侧仍留着 `ui-surfaces` 的空态卡片墙（“打开一个面板”）。这不是路由缺陷，而是右栏迁移只完成了一半：新版 `ui-sidebar-*` 家族与旧 `ui-surfaces` + `ui-files` / `ui-preview` / `ui-diff` / `ui-agents-panel` 同时被组合挂载。

## 2026-09-27-shell-window-corner-radius-10

**Decision: 壳层窗口剪影圆角统一收敛到 10px 圆形**（`archived`） · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/archived/product/2026-09-27-shell-window-corner-radius-10.md)

- Archived: 2026-09-27
- 启动器与桌面端两个透明窗的剪影外框合同是 20px——视觉上偏大偏泡，与 macOS 常规窗角（≈10px）差距明显，用户反馈「圆角总感觉怪怪的」。同时这个值散落持有：注入层 `harness-chrome-inject.js` 四处（body / `#dshd-frame-canvas` / `#dsh-wallpaper` / `#dshd-frame-ring`）、`boot.css` 两处（body / `.scene`）、`launcher.css` 的 `.she

## 2026-09-27-empty-state-upstream-guide

**Decision: 空态入口卡镜像上游 guide 注册表**（`archived`） · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/archived/product/2026-09-27-empty-state-upstream-guide.md)

- Archived: 2026-09-28
- 经典右栏的空态卡片墙持有一份硬编码的五卡清单（Browser / Terminal / Files / Diff / Agents），与上游 `ui-sidebar-right` guide 注册表是两套独立的入口事实：上游新增或改名一个页类型，卡片区不会跟随；点击卡片走 `ui-surfaces` 自己的 `OpenableKind`，打开的也不是上游面板。用户要求卡片数量与上游 guide 一致、点进去是上游功能，同时保留现有卡片墙视觉。

## 2026-09-26-boot-log-details-page

**Decision: 启动页日志分区双页制——场景纯净、诊断与动作收进详情页**（`archived`） · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/archived/product/2026-09-26-boot-log-details-page.md)

- Archived: 2026-09-26
- 启动页把等宽日志常驻铺在画布底部：正常运行时它是低价值的常驻噪声，稀释了品牌与状态；而故障时最需要被读到的诊断行与恢复动作又和日志挤在同一段视口里。原型 `docs/superpowers/prototypes/boot-redesign-b2-logzone.html` 比较了四种「日志分区」处理，双页制（L1）信息最完整且与恢复语义相容。

## 2026-09-25-boot-page-responsive-instrument-canvas

**Decision: 启动页使用三段响应式仪器画布**（`archived`） · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/archived/product/2026-09-25-boot-page-responsive-instrument-canvas.md)

- Archived: 2026-09-26
- 启动页的状态区与日志区使用视口绝对定位，中央内容始终垂直居中。故障详情增加时，这些区域无法根据窗口剩余高度协调空间；恢复跳板也只看 `error` 状态，自动重启仍在排程或执行时会过早出现。

## 2026-09-24-whale-chat-model-picker

**Decision: 鲸鱼娘聊聊卡内展开模型与思考选择**（`archived`） · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/archived/product/2026-09-24-whale-chat-model-picker.md)

- Archived: 2026-09-24
- 248px 的「聊聊」卡原来把模型名和推理强度塞在一条薄文字行，用原生 `select` 弹出操作系统菜单。当前选择缺少层级，模型 provider 只在原生分组中可见，英文档位在中文界面显得突兀；长模型名也难以辨认。

## 2026-09-20-pet-part-rig

**Decision: 宠物渲染改为「高清部件木偶（part rig）」**（`archived`） · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/archived/product/2026-09-20-pet-part-rig.md)

- Archived: 2026-09-20
- > Supersedes 2026-09-20-pet-live-head-states

## 2026-09-20-pet-live-head-states

**Decision: 姿势立绘改为「无头身体 + THA4 活体头」逐帧合成**（`archived`） · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/archived/product/2026-09-20-pet-live-head-states.md)

- Archived: 2026-09-20
- 同日早些时候的 `pet-states-regen` 把十个姿势换成了高清静态立绘，用户验收否决：静态贴图与 THA4 活体渲染画风/比例不一致，且「其他动作不只是一个画面，要跟常规状态一样灵动」。即需求实为两点：常态活体输出要更锐利（糊）；动作状态要是真动画而非贴纸。

## 2026-09-25-local-first-shortcut-bridge

**Decision: 本地优先快捷键桥（desktop shortcut bridge）**（`archived`） · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/archived/architecture/2026-09-25-local-first-shortcut-bridge.md)

- Archived: 2026-09-26
- 上游 0.1.7-rc.2 的快捷键体系由 `ctx.shortcuts` 注册表 + 官方 `apps/desktop` 键盘桥组成：native-priority 策略下 Electron `before-input-event` 拦截物理键、port 到 BrowserView 由注册表裁定。鲸屿的壳没有这套桥，且官方策略会让桌面绑定键压制终端/编辑区的本地语义（Ctrl+C/Ctrl+W）。直接 vendor 上游包无法激活桌面快捷键能力；不做桥则键帽、设置面板、命令
