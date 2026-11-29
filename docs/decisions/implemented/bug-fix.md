# 缺陷修复与防回归根因账本

本文件合并归档原 `docs/decisions/implemented/bug-fix/` 下的 70 份已落地决策摘要。完整历史单文件可通过各条目标注的提交快照（`04584c4482e`）查阅。

## 2026-10-02-pet-feed-ledger

**Decision: 投喂余额与日志存量分离** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-10-02-pet-feed-ledger.md)

- [#120](https://github.com/ChisaAlter/Deepseek-Harness-Desktop/issues/120) 中累计已投喂量减去当前日志存量，导致清理日志后新增消费也不可投喂。真实压缩日志复现中，删除旧会话后新增 50 token，可投喂量仍为 0。原有测试只检查不出现负数，遗漏新增消费恢复。
- 成长状态保留既有等级、累计投喂、日志存量和初始水位，新增版本化 food 账本：可投喂余额与按会话身份、turn/step 用量桶摘要保存的最大已观察值。扫描继续在 worker 中执行，仅处理用量数字。新增用量增加余额；消费减少余额；删除日志不撤销已获得的余额，恢复同一用量桶不再次发放。
- 旧状态第一次升级保留原有可用余额并登记当前语料，不凭空退款、不发放历史积压。发生过失配的旧状态保留成长值和累计已投喂值，之后的新消费立即可用。账本和成长值通过现有 config 的同一次保存持久化。

## 2026-10-01-windows-taskbar-identity

**Decision: Windows 任务栏声明窗口身份并隔离源码通知注册** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-10-01-windows-taskbar-identity.md)

- 用户多次报告任务栏退回 Electron 原子图标。2026-09-29 清走同 AppUserModelID 的源码 Electron 快捷方式后曾恢复；2026-10-01 复现时，实际窗口三种 WM_GETICON 均为鲸鱼头像。真实工厂的同进程对照确认，未声明时 Shell 的 ID、重启图标、命令与名称属性为空；本机跨进程探针的空值不作为证据。开始菜单再次出现目标为源码 Electron、参数为空、图标取 EXE 的 Electron.lnk，带正式 AppID 和
- Electron 43.4.0 的系统通知 presenter 在初始化时注册 activator，按 EXE 的 PE 产品名生成快捷方式；源码 electron.exe 的产品名是 Electron，`app.setName` 不改变它。`Notification.isSupported` 也会初始化 presenter。浏览器通知授权是另一入口。因此一次移走快捷方式不能阻止再次创建，WM_GETICON 也不声明任务栏的重启图标。
- 同日安装原始 CI 候选 `36804159162` 后，用户再次看到原子图标。已安装 EXE 内嵌图标为鲸鱼，实际可见窗口声明了正式 ID、已安装 EXE 重启图标和 Whale Isle 名称；开始菜单却仍保留旧 Electron.lnk，与新 Whale Isle.lnk 共用正式 ID。前一批修复防止后续注册，但遗漏了已经存在的旧条目。此冲突的修复须同时覆盖存量恢复与未来注册边界。

## 2026-10-01-sidebar-files-guide-address

**Decision: Files 目录入口与旧查看器地址恢复** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-10-01-sidebar-files-guide-address.md)

- 右栏 guide 同时展示「文件」和「文件查看器」，但查看器入口没有具体文件。恢复或点击该入口后，`sidebar://desktop-file` 被传入文件读取，出现 ENOENT。用户要求只保留目录入口，并保持已有文件页签和草稿。
- 记录审计：单一右栏保留宿主与页签生命周期；DSHD 右栏外观保留视觉来源，其旧双栏方案由前者接管；项目审查修复保留有效文件的保存与草稿约束。三者均部分重叠，本次没有完全取代的记录。
- Files 只注册「文件」目录 guide；`desktop-file` 仍处理具体 Session 文件资源，不注册独立 guide。旧无文件查看器、Sidebar 内部地址、absolute 或畸形地址、空根资源不挂载文件编辑器、不执行文件读取，主体直接复用标准 `SidebarFilesPanel`。所属 Session 来自槽位的标准 share，不借用当前前台会话；同 key 的标题组件显示 Files 本地化标题，有效文件仍显示 `resourceTitle`。

## 2026-10-01-closing-overlay-paint-deadline

**Decision: 关闭遮罩绘制等待不得阻断正常退出** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-10-01-closing-overlay-paint-deadline.md)

- 原始 CI 候选 `36804159162` 的安装版完成任务保护并返回退出确认后，控制 peer 文件已移除，但主窗及 Harness Node 仍长时间存活。精确安装 EXE / CDP owner 绑定下，主窗 boot 页面已有关闭遮罩、document.hidden 为 true；500ms 与 700ms 两次只读探针均没有收到第一帧或第二帧。`finalizeQuit` 在正常 Harness 关停前等待 `showClosingOverlay`，而遮罩脚本返回
- 该问题补充 退出本地连接误报修复：检查和排空已完成，卡点属于关闭反馈绘制，不取代原任务保护决定。启动监听器注册迟到的假设经代码核对撤回；监听器在 whenReady Promise 之外同步注册。
- 保留遮罩主题、文案及正常双帧绘制路径。在主进程对整个 CSS 插入 / 脚本执行 / 帧等待设置 500ms 期限；完成、出错或超时后清理 timer 并继续正常关停。

## 2026-09-30-project-audit-fixes

**Decision: 项目审查中的文件、远程、更新与构建修复** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-30-project-audit-fixes.md)

- 全面审查发现十一项缺陷，用户授权全部修复：Files 适配层遗漏保存保护、选区入聊与统一路径导航；LAN 静态服务畸形请求逃出请求处理器、回环绑定被扩为全网卡、端口与 TLS 设置不兑现；预览 URL 未解码；差量安装失败仍报告成功并锁定退出协调器；归档与构建凭据漏掉内容身份或实际输入；macOS 选择 Windows 安装包。
- 既有决策审计：单一面板、安装恢复、差量更新、启动器收尾 均部分重叠，保留各自的面板、恢复、差量下载与离线快照理由，本记录补充适配边界和失败证据，没有完全取代的记录。视觉反馈先同步设计语言，再修改既有组件。
- Files 每次编辑立即保存浏览器草稿，文件页切换保留挂载；关闭由既有 Sidebar close handler 延迟，使用共享 Modal 保存或丢弃，失败保留编辑页与草稿。选区原文进入 composer，文件路径提及保持独立；树与搜索通过 Workspace 的统一 openPath 路由并保留 Session。

## 2026-09-29-whale-default-restart

**Decision: 鲸鱼娘默认开启与非阻塞重启** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-whale-default-restart.md)

- 用户要求鲸鱼娘默认开启，并报告打开开关后桌面卡住约半分钟。配置默认值为 false；重启先停止旧 Harness，之后才切回恢复页。Windows 进程查询和终止使用同步命令，阻塞 Electron 主线程。
- `whaleAssistantEnabled` 默认 true，已有显式 false 保留。桌宠形象开关保持独立。任务保护批准重启后，控制器先显示既有恢复画布，再停止旧服务。进程查询与终止改用有超时、隐藏窗口的异步 execFile；停止、残留清理和启动失败清理均等待终止完成，保留 PID 来源、进程名称白名单、自身进程排除和代际检查。
- 用户明确确认扩展修改 `src/main/dsh.js`。不改变 inspect/acquire/drain 或任务中断确认，不以缩短排空期限伪装加速。

## 2026-09-29-welcome-resource-closure

**Decision: 欢迎页资源闭包与渲染门禁** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-welcome-resource-closure.md)

- 入口策略已由桌面直接进入工作区取代：不再弹欢迎窗；本篇保留资源缺失的修复依据。
- 0.3.3 候选 b061501e5b4 安装后首次欢迎窗显示默认 HTML、破损品牌图，用户误以为启动页停住。移植只携带编译组件样式，遗漏上游独立页面 CSS、其 window-material 依赖和品牌 SVG。样式表加载成功并不代表页面布局完整。旧冒烟通过程序点击 API Key/稍后设置，未验证欢迎窗呈现，因此错误放行。
- 记录审计：桌面能力桥 的欢迎入口与凭据边界仍有效，本次补其资源闭包；GUI 回归对齐 的真实入口冒烟保持，但补齐点击前的呈现前提。

## 2026-09-29-usage-inherited-boundary

**Decision: 用量统计以宿主继承前缀判定计数边界** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-usage-inherited-boundary.md)

- 真实桌面会话显示 14,284 token，但统计页读到 4 个会话、0 个失败后仍为空。插件忽略投影初始化的 inheritedEventCount，等待 session/end-seed 才开始计数；恢复会话时该标记可以出现在已有回复之后。回退扫描预取最后一个标记，同样漏计。会话日志中的用量完好。
- 恢复非零统计后，连续刷新还复现了重复累计：deltaScan 把完整会话投影当增量合入上次聚合，缓存探针未命中或水位变化就会重复添加同一会话，总量从 52,146 翻为 104,292。
- 记录审计：0.1.7 插件契约漂移与本次部分重叠，但其决定是清单与设置 API 适配；修复解码器处理坏日志准入；运行时链接处理挂载，后两者与计数边界无关。proposed、implemented、rejected 未找到持有本边界修复的桌面记录，保留原决定。

## 2026-09-29-session-stats-live-toggle

**Decision: 会话统计开关与统计条共享即时状态** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-session-stats-live-toggle.md)

- 界面设置通过 ComposerSubmissionPolicy 立即更新开关，但 ui-chat 另外订阅 Host 配置维护统计条状态。配置写回期间，开关已关闭而底部数字仍显示；运行应用实测延迟超过一秒，跨插件回归也复现了此分歧。
- 三个 dock 开关的 policy 还会无条件接纳写入途中的整节配置推送。连续切换时，旧推送可覆盖尚未保存的新选择；同一开关的过期完成通知也不能代表最新点击。仅统一统计条来源不能消除这类反复跳变。
- 记录审计：现有界面可见性决定持有开关与保留行间距的产品语义，本次补齐跨插件即时状态的传递；不取代该决定。桌面 proposed、implemented、rejected 中未找到持有这条即时传递路径的决定。

## 2026-09-29-rounded-window-motion

**Decision: 同时保留 20px 透明圆角与 Windows 原生动画** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-rounded-window-motion.md)

- 修复最大化/最小化动画时，把 Windows 壳窗改为不透明并移除页面外缘圆角，导致既定 20px 圆角退化为系统小圆角。用户明确指出并否决这一退化。前次验证只证明了动画与原生状态，没有验收外观契约。
- 透明 Electron 窗口即使传入 `thickFrame: true`，实际 HWND 仍缺少 `WS_CAPTION | WS_THICKFRAME`。本机隔离实验验证：构造后补回这两个样式、刷新非客户区，可以同时保留透明剪影和 DWM 动画；二者并非只能选一个。
- 用户再次截图暴露了第二处遗漏：补样式让 DWM 在页面 alpha 之外绘制矩形非客户区。前次 `capturePage` 和局部截图没有验收完整桌面合成。桌面四角探针在旧实现稳定失败（角外像素偏离背景，甚至填白），禁用非客户区绘制后恢复透明；仅设置 `DWMWA_BORDER_COLOR=NONE` 无效。150% DPI 下原 1 CSS px 缘线占 1.5 物理像素，收细为一个物理像素以减轻边缘台阶感。

## 2026-09-29-quit-transport-false-positive

**Decision: 退出忽略本地连接且不再二次确认** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-quit-transport-false-positive.md)

- 空白工作区退出时误报三条远程连接。Host 直接统计 `upgradedSockets.size`，包含 UI、账号观察和后台服务的本地长连接。现场连接均为 127.0.0.1，来自桌面 Electron 进程。用户要求修复误计数并去掉退出二次确认。
- 连接计数排除已销毁 socket 和回环地址（127/8、::1、IPv4-mapped IPv6），使用 Node `BlockList`/`isIP`；外部和未知来源仍计数。本地发起的 agent/job/在途请求仍独立检查，准入与 drain 不变。
- 统一 `finalizeQuit` 传 `preConfirmed: true`，保留 inspect→acquire→drain→复查→cleanup→shutdown。主窗配置为退出、菜单/托盘及 before-quit 均覆盖；关闭到托盘设置不变。2026-10-12 按用户再次指出的「退出未完成：重试／强制退出／取消」补全原要求：显式退出也不再弹故障恢复确认。锁/排空或关停失败记录诊断，自动执行有时限的资源及组件清理后结束进程；更新/安装失败仍保留组件清理钩子，重启和

## 2026-09-29-pet-theme-transparency

**Decision: 主题切换保留桌宠透明背板** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-pet-theme-transparency.md)

- 选择深色后，鲸鱼娘所在整块屏幕被不透明深色覆盖。桌宠创建时虽然指定 `transparent:true` 和 `backgroundColor:'#00000000'`，但未登记到 chrome 的透明窗口集合；`applyAppTheme()` 遍历所有窗口时将背板改为 `#151517`。页面 CSS 仍然透明，GPU 无需崩溃即可复现。
- 既有记录审计：窗口 Chrome 自愈处理注入丢失与最大化语义，部分共享透明窗口背景，但不负责桌宠注册；保留其决定。本次不改变既有崩溃、显示器变化及唤醒时的窗口重建策略。
- 桌宠每次创建 BrowserWindow 后立即调用既有 `markWindowTransparent`，包含恢复重建。全局主题仍照常更新普通窗口，宠物原生背板始终透明；不改变全局主题分发、CSS、推理或用户配置。

## 2026-09-29-pet-native-regions

**Decision: 桌宠原生区域限定到绘制表面** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-pet-native-regions.md)

- 桌宠使用整块显示器大小的透明置顶窗口。切成可交互时，整窗接收鼠标；渲染器忙碌而尚未处理退出事件时，下层应用点击会被吞掉。另外，角色、聊天卡和菜单的命中盒取外接大矩形，把表面之间的透明空白也当成交互区。回归测试已复现后者。
- 既有记录审计：真实绘制几何部分重叠，保留身体变换、气泡锚点和拖拽守卫；本次补上原生区域边界和分离表面命中。主题透明背板处理不透明填充，是另一条故障路径，继续保留。proposed/rejected 中没有相同原生区域决定。
- Windows/Linux 通过既有、校验 sender 的交互 IPC 上报独立绘制矩形，主进程验证有限数值、限制数量、取整并裁到窗口边界，再用 `setShape` 设置原生区域。绘图坐标仍覆盖单显示器，避免恢复逐帧移动透明窗口的闪烁问题。区域包含角色、投喂、粒子、气泡、状态卡、聊天卡和菜单阴影；几何不变不重复发送或设置。初始空区域使用一个零面积矩形，不能用会恢复整窗的 `setShape([])`。macOS 不调用该 API。

## 2026-09-29-pet-canvas-density

**Decision: 鲸鱼娘状态卡按显示器像素密度绘制** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-pet-canvas-density.md)

- 150% Windows 缩放下，桌宠 Canvas 的像素缓冲仍等于 CSS 尺寸，状态卡文字被二次放大而模糊。投喂按钮紧贴统计文字，缺少组间留白。
- Canvas 缓冲按当前 devicePixelRatio 分配，以绝对 setTransform 保持绘制、清屏、屏幕限界与命中均使用 CSS 像素。resize 与分辨率媒体查询变化均重建缓冲，重新绑定当前密度查询，避免跨屏后残留旧密度。投喂按钮下移 8px，上方 12px 行框之后留 12px 空隙，绘制和命中共用几何常量。
- 既有命中与气泡几何决定涉及相邻的 CSS 坐标契约，继续有效；本次不改变身体命中范围。

## 2026-09-29-optional-import-startup

**Decision: 可选导入不抢占冷启动** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-optional-import-startup.md)

- 空桌面会话加上共享技能就触发导入 hold，新用户即使开启自动启动也会被送到导入页；上次启动失败的首页诊断也被此条件覆盖。用户要求直接进入桌面而非迁移引导。
- 冷启动不调用可选来源探针；正常自动启动直达桌面，关闭自动启动或上次失败时明确显示首页。中断导入恢复、恢复错误与未决 journal 仍强制停在导入页，手动导入和只读来源保护不变。
- 仅排除共享技能可减少误触，但官方来源中任何可选内容仍会抢占启动，不采用。

## 2026-09-29-native-window-motion

**Decision: Windows 壳窗恢复原生合成与动画门禁** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-native-window-motion.md)

- > 用户否决了不透明窗口/系统小圆角取舍；该部分由圆角与动画同时保留取代，HWND/IPC 门禁保留。前次验收只证明动画，漏掉了既定外框圆角的退化。
- 最大化、最小化动画反复消失。Git 记录显示 9 月 15 日的暂存 `3d22cd024d9` 已注明透明改造破坏 DWM 动画；9 月 23 日同步前保存本地改动的 `abe95b0dac3` 再次给主窗口与启动器引入 `transparent: true`。不是上游删除动画实现。旧门禁检查页面圆角和几何状态，未检查原生窗口样式；旧决策又要求保留透明剪影，使回归容易被当成正确设计。
- 本机 Electron 实测中，修复前系统动画开启，但两个壳窗缺少 `WS_CAPTION` / `WS_THICKFRAME`；原生最大化状态测试仍可能通过，证明只测尺寸或 `isMaximized()` 不足。`node scripts/run-window-motion-qa.mjs` 新增 HWND 样式检查后在旧实现报错，改用不透明窗口后通过。

## 2026-09-29-launcher-home-state

**Decision: 启动器首页使用单一启停入口** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-launcher-home-state.md)

- 启动请求等待期间只禁用被点击的按钮，另一处重试与插件恢复按钮仍可触发冲突操作。首页仍显示旧的未运行状态和重复的失败路径，让耗时启动看起来卡死。现场随后读取到 ready，不能把截图直接归因为永久挂起。
- 启动、关闭、跳过插件与恢复完整插件共享前端操作锁。点击立即显示本轮状态与真实等待秒数，直到真实请求完成；不伪造进度、不用超时宣布后台已停止。失败后刷新状态并解除操作锁，旧状态请求不能覆盖新请求。
- 首页只保留一个启动/关闭入口，失败时启动按钮改为重试。原始错误仅显示在默认折叠的启动诊断，插件恢复操作也收进该处；本轮启动中隐藏旧诊断，无插件时不显示空列表。

## 2026-09-29-installation-recovery

**Decision: 安装等待、下载与运行时解压的恢复边界** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-installation-recovery.md)

- 最初的安装卡住反馈没有现场日志。随后收到的 WER 记录 Whale Isle 0.3.3.0 在 Windows 10 19045 上发生 AppHangB1，但没有线程堆栈，不能将故障归因到某个调用。代码审查和故障注入确认：整包下载只有总超时，安装子进程失败仍等待注册表，同版本修复无法证明成功却等待八分钟，解压没有超时且会提前删除旧运行时。首次解压落在用户数据盘，安装目录所在盘的空间不能代表它的可用空间。
- 既有决策审计：独立分发 部分重叠，保留线路与校验权威；运行时实例布局 部分重叠，保留链接清单格式；差量更新 部分重叠，保留现有 updater 通道；启动器收尾 涉及插件安装，不能替代桌面 Setup 的恢复边界。没有完全取代或需要归档的记录。
- 整包下载使用连接 20 秒、无数据 45 秒和全程两小时的独立预算；暂态网络错误或指定 HTTP 错误最多三次，从头重试并清理半成品，等待重试期间也可取消。现有 electron-updater 通道保持十五分钟预算。

## 2026-09-29-hidden-agent-preset-regression

**Decision: 隐藏预置在显式注册契约下保持不可选** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-hidden-agent-preset-regression.md)

- 「鲸鱼娘助理」本应是仅由插件与 IM 按 id 使用的内部预置，却在模式选择器重新出现。旧修复把 `hidden: true` 写在 `.agent-presets/whale-girl/preset.yml`，当时的 Harness 会扫描目录并在 roster 输出前过滤该标记；0.1.7 把预置改成插件显式 `agentPresets.register()` 后，迁移代码只搬了 `id/name/description/order/plugins`，`hidden` 既
- 在 vendored `agent-preset-registry` 的公开预置契约中恢复 `hidden?: boolean`：`PresetDefinition`、`AgentPreset`、`list()` 与 `resolve()` 都保留该事实。
- `remoteExportList()` 过滤健康隐藏预置；损坏的隐藏预置仍保留在名单中，使其诊断与删除路径可见。按 id 的 `resolve()`、`mount()`、会话创建与 IM 绑定完全不受影响。

## 2026-09-29-desktop-plugin-links

**Decision: 内置插件链接的幂等准备** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-desktop-plugin-links.md)

- 实装启动先后报告 task-control、platform-session 和 usage-panel 链接 EEXIST。有效链接被反复删建，且存在性探测吞掉所有读取错误，可能把原始故障掩盖成创建冲突。独立重建压力测试未复现用户环境触发条件；不能把本次防御修复等同于已解释所有现场故障。
- 共用链接准备逻辑复用已解析到同一目录的 junction；目录身份比较兼容 Windows 路径大小写。只将 ENOENT 视为缺失，其余错误原样传播。
- 仅替换符号链接，不递归删除占位普通目录或文件；usage-panel 原有已识别旧副本的隔离与回滚协议保留。

## 2026-09-29-boot-window-controls

**Decision: 启动页窗控对齐主界面** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-29-boot-window-controls.md)

- 启动页直接继承共享窗控的 30px / 999px 圆角，主界面与启动器已使用 32px / 8px 方钮，进入工作区时形状与位置跳变。真实 Electron 探针在明暗两态复现。
- 启动页以限定 `data-boot-theme` 的选择器对齐主界面的尺寸、圆角、零间距与 12px 8px 4px 内边距，确保优先于后加载的共享样式。保留共享图标、交互色、no-drag 和动作绑定。海平线场景 不变，画布例外不包含窗控形状。
- 修改共享默认并移除启动器覆盖可消除重复，但扩展到本次请求之外的页面。本次局部恢复主界面既有视觉，不改其他入口。

## 2026-09-28-titlebar-crowding-opt-in-and-overflow

**Decision: 会话日志默认收起 + 次级 Agent 操作溢出按钮** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-28-titlebar-crowding-opt-in-and-overflow.md)

- 实机窗口里会话标题行经常余量不足：`Session 日志` 胶囊、`Git` 胶囊与终端/右栏开关组成的尾簇本就吃掉约 500px，再叠加窗口控件避让后，「N 个子智能体」「智能体团队」「标准模式」这些 `conversation.session.header.actions` 徽章在 `cozy`/`compact` 密度及 520px 容器断点下被整体 `display:none`——挤没之后没有任何入口能把它们找回来。同时 Session 日志按钮对大多数会话是低频次级
- 两处分头处理：
- 1. **Session 日志胶囊改为界面设置 opt-in**。`session-log-download` 设置段的 `titlebarAction` 默认从 `true` 翻为 `false`；`ChromeVisibility` 增加初始默认参数（本插件传 `false`），并在 `initial === false` 时把判定收紧为 `value[field] === true` 才显示，保证加载中/远端记忆快照也不会闪出按钮。`shell.titlebar.tra

## 2026-09-28-release-gui-contract-reconciliation

**Decision: 发布前 GUI 与核心回归契约对齐** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-28-release-gui-contract-reconciliation.md)

- 发布检查暴露退场 DOM 与立即卸载断言不一致、关闭弹窗覆盖调用方焦点、禁用入口仍被选作返回目标、桌面设置测试漏提供 shortcuts，以及桌面样式绕过 token。核心测试另依赖不存在的运行时 const enum、对非法工具调用仍要求成功组装，并意外继承临时目录外层包身份。
- 记录审计：焦点与退场修复 保留停用退场层的契约，本次补有效焦点与禁用入口；单一右栏 保留容器所有权，本次不改变布局架构。
- 关闭弹窗尊重调用方已聚焦的有效存活控件；原入口禁用或退场时选父层自动焦点控件。新前景层仍拥有焦点，不允许旧恢复抢占。

## 2026-09-28-packaging-identity-gates-and-ws

**Decision: 打包实例门禁恢复与账户运行时依赖补齐** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-28-packaging-identity-gates-and-ws.md)

- 0.3.3 发布预检复现三个装配门禁缺陷：同源实例无法收拢时被当作可接受重复，字节相同的不同源实例被允许合并，仅删除副本的成功收拢却因复制计数未增加而被拒绝。真实模块状态反例证明前两种布局分别破坏共享和隔离。另发现主进程账户启动链加载 `ws`，但根生产清单、锁文件和 asar 均未包含它，本机额外安装掩盖了缺失。
- 记录审计：局部回退决定 已规定身份错误必须阻断，本次恢复其门禁而不解除实际布局阻断；清单契约 保留字段完整性的理由，本次补一项运行时闭包缺口；插件复用 的深度闭包复用与本次模块身份判定不同，不被取代。用户在审查后明确要求修复上述三项及 ws 清单、锁文件。
- 1. 任意两个不同源实例映射到同一目标实例均失败，文件相同不再豁免；无法收拢的同源拆分也必须失败，并输出来源、目标和收拢条件。

## 2026-09-28-modal-focus-and-retained-exit-deactivation

**Decision: 退休退场帧失活与跨层 modal 焦点交接** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-28-modal-focus-and-retained-exit-deactivation.md)

- 两组相互关联的焦点/可达性缺口，都在 presence 退场（retained exit）路径上：
- 保留退场帧的弹层（`Menu`、`MenuView`、`HoverCard`、`DisclosureRow`、`Tooltip`）在逻辑关闭后仍留在 DOM 播退场 recipe，但没有 `aria-hidden`/`inert` 标记——屏幕阅读器与键盘遍历仍把它们当作可交互内容，焦点会停进一个正在消失的容器里。
- `useModalLayer` 只记直接 opener：嵌套弹层（父→子）一次提交里同时退休时，子层退役先跑，记录的 opener 落在随后也要退休的父层里，焦点被带进已隐藏父层而外部真实 opener 丢失。

## 2026-09-28-launcher-audit-closeout-fixes

**Decision: 启动器收尾审计的数据保全、恢复取消与界面可达性修复** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-28-launcher-audit-closeout-fixes.md)

- 2026-09-28 外部 `audit-closeout/REPORT.md` 确认 A1–A6、U1–U2：MCP/设置/凭据的读取错误被当成空数据、文件发布可部分覆盖或跟随链接；旧插件恢复可在停止或导入后复启；Electron 错误日志被过滤且单行可超过缓存预算；插件覆盖安装验证失败会删掉原安装；缩放压扁导入列表，恢复标题偏离角色字号。U3 是长确认框压力风险。
- 前置决策审计：导入事务整改 与本次部分重叠，保留其目录事务和维护槽设计；桌面能力桥 保留诊断采集架构，本次修正事件契约和容量边界。两篇均不被取代；其余市场和恢复产品路径保持现行契约。
- 1. MCP、设置、凭据的目标读取仅将 ENOENT 视为空；其余错误中止对应写入。文件发布使用同目录随机独占临时文件、完整写入后原子替换，拒绝文件链接及父路径链接；发布失败保留原字节并清理本次临时文件。

## 2026-09-28-import-transaction-and-launcher-remediation

**Decision: 导入事务化、保护区间与启动器审计整改（F1–F10）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-28-import-transaction-and-launcher-remediation.md)

- 后续文件导入、恢复取消与安装回滚缺陷见收尾审计修复；本篇目录事务与维护槽决定继续有效。
- 启动器全面审查（Codex with ChatGPT 联合审计，报告见 `docs/qa/results/2026-09-28-launcher-audit/REPORT.md`）确认：附件导入在 `overwrite=false` 下删除目标独有文件；目录替换非崩溃安全（先删 dest 再改名 staging，恢复时把唯一副本清掉）；导入绕过 task-protection 直接 `dsh.stop()`；同名技能跨根静默覆盖；slim「恢复完整插件」不清粘性跳过标记；`w
- 1. **journaled 三段式替换（F2）**：新增 `src/main/import-transaction.js`，`replaceDirJournaled`/`commitStagedDir` 按 staging→journal(`staged`)→dest→bak(`replacing`)→tmp→dest(`committed`)→清 bak 执行；恢复按 journal 状态调和，**不删除**无 journal 的 `.import-tmp`/`.impo

## 2026-09-28-clean-ci-portability

**Decision: 干净 CI 的构建前提与物理路径一致性** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-28-clean-ci-portability.md)

- 候选 89850d10de0 的远端测试暴露本机已有产物掩盖的问题：快捷键与插件兼容性测试需要上游 lib，但桌面 job 未构建；macOS 临时目录的 /var 与 /private/var 别名使实例检查误判、相对链接失效，并使导入故障夹具提前触发父链接拒绝。另有跨平台入口路径和未保持事件循环的 drain 定时器缺陷。
- 记录审计：实例布局 的一源一目录契约保持，本次补物理路径归一；任务保护 的 drain 结果必须兑现，不改变确认策略；GUI 回归对齐 保留检查强度，本次声明干净 runner 所需前提。
- CI 桌面矩阵显式安装上游依赖并构建桥接 lib，预算覆盖构建；不跳过依赖真实桥接的测试。纯源码圆角断言仍不读产物，编译后断言在 vendor 构建后执行。

## 2026-09-27-transparent-window-os-corner-mask

**Decision: 透明自绘剪影窗禁用 OS 圆角遮罩** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-27-transparent-window-os-corner-mask.md)

- > 20px 透明剪影继续有效；圆角与动画同时保留在 Windows 补回原生动画样式，撤销先前不透明窗口取舍。几何回退仅用于未启用原生桥的窗口。
- 剪影半径回调到 20px 后窗角出现明显锯齿。根因不在页面裁切：`windowChrome` 一直默认 `roundedCorners: true`，Windows 11 的 DWM 对透明窗仍套用约 8px 的 OS 圆角遮罩——页面把更大圆弧之外画成透明，DWM 再按自己的弧度硬裁一次，两条不同曲线交界呈阶梯状锯齿（该遮罩对透明窗不做 alpha 混合）。半径 10px 时两条曲线接近、缺陷被掩盖；放大到 20px 后明显。事实上此前外框视觉半径一直被 OS 遮罩吃掉一截
- 凡页面自绘剪影或内容必须抵达窗缘的透明窗一律 `roundedCorners: false`：`windowChrome` 对 `transparent` 覆盖项自动关闭（覆盖 main 与 launcher 两个壳窗，slim 启动器复用同一 `window.js` 路径），不透明窗保留 OS 圆角默认；update-overlay 弹窗与 live2d 全屏宠物层显式关闭。welcome 窗把整窗铺满不透明内容、自身不画剪影，圆角恰由 OS 提供，保持不变。`shell-

## 2026-09-27-surfaces-cross-session-seat-ownership

**Decision: 经典右栏跨会话打开按座位归属路由** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-27-surfaces-cross-session-seat-ownership.md)

- `workspaces.openPath` 的调用方（聊天文件提及、终端链接）会显式携带发起 Session。经典 surfaces 轨道恢复后，`openClassicSurfaces` 拿着宿主 inject 捕获的唯一一份 store 动作响应所有会话的请求：给会话 B 的文件会写进当前挂载座位（会话 A）的 store 实例里一个以 B 命名的桶——座位既不渲染也不持久化它，打开右栏却看不到新内容，持久化时该页签被丢弃。后续补的归属守卫又暴露更深的缺陷：`entry.
- `live` 改为按座位 binding key 存写器的 `actionsBySeat` Map：inject 每 binding 只跑一次，Map 天然获得每个座位各自会话的写器且不因重访过期；「当前座位」改由 main-view 留存会话判定（与拦截器 `currentSessionId` 同一来源）。请求按目标会话取写器：
- 目标是 main-view 会话：写入该桶并抬开 surfaces 列（同时收起原生栏）。

## 2026-09-27-no-directory-pick-during-workspace-load

**Decision: 工作区列表加载中也可选择无工作目录** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-27-no-directory-pick-during-workspace-load.md)

- 启动桌面端后，空会话 Hero 的工作区芯片菜单在 Workspace 列表仍显示「正在加载工作区…」时就能展开，「无工作目录」也在其中。用户此时点它会看到菜单关闭、芯片回到「选择工作区」，输入框保持惰性——一次点击表现为完全失效。
- 实机排查发现两层原因叠在一起，必须分开修：
- 1. **环境侧（本次实测的致命层）**：`$DSH_HOME/sessions/_no-cwd/preset-keep/session.v3.jsonl` 是明文 JSONL，而会话后端配置为 `zstd`；`WorkspaceRegistry` 启动时扫描会话头即抛 `uses .jsonl, but this backend is configured for compression "zstd"`，`workspace` 插件整条挂载失败，`workspaceCont

## 2026-09-27-motion-fork-regressions

**Decision: 恢复合并丢失的桌面动效** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-27-motion-fork-regressions.md)

- `dsh-v0.1.7-alpha.2` 与 `dsh-v0.1.7-rc.2` 两次上游合并把桌面 fork 的动效调用点解析成了上游版本，而没有任何门禁发现：
- 模型/推理触发器从 `FlipText` 退回普通 `<span>`，选择后文案直接闪切。
- `Menu`、`MenuView`、`Tooltip`、`HoverCard`、`DisclosureRow` 丢掉 `data-dsh-motion` / `usePresence` recipe 标记，弹层不再淡入淡出、展开体直接跳变。

## 2026-09-27-launcher-stop-controls

**Decision: 启动器停止失效与控件互斥修复** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-27-launcher-stop-controls.md)

- 用户报告两处启动器缺陷：「关闭桌面端」点击后桌面端仍在运行；运行态下「打开桌面端窗口」与「关闭桌面端」两按钮同时存在，而非按状态互斥。实机追因发现停止链路叠着三个独立 bug，任何一个都足以让停止失效或行为异常：
- 1. **控制面 URL 被 token 查询串吞掉**：`dsh web` 就绪行打印的是带认证查询的 URL（`http://127.0.0.1:3080/?token=…`），`dsh.js` 原样存入 `baseUrl`（BrowserView 加载与会话 cookie 也依赖该串）。`task-protection.js` 的 `controlOp` 直接拼接路径，实际请求变成 `GET /?token=…/dshd-task-control/inspect`——路
- 2. **升级 socket 终身占用 pending 使 drain 永远超时**：`gateUpgradeHandler` 把准入从 accept 一直持有到 socket close。Web UI 常驻两条 `/api/remote.mux` WebSocket，acquire 的 drain 等这两条永远不 settle 的 promise，40 秒后返回 `dshd/drain-timeout`。修复 405 后 stop 实际走到这里才失败——真实死因，日志表现是

## 2026-09-27-dialog-scrim-silhouette-radius

**Decision: 壳层确认弹窗的压暗层跟随窗口剪影圆角** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-27-dialog-scrim-silhouette-radius.md)

- `ShellConfirmDialog` 的压暗层 `body::before` 是铺满透明子窗的方形 sheet。子窗与父窗同 bounds，四角缺口（壳层剪影 20px 圆角之外的透明区）也被一并压暗：暗色壁纸一侧的缺口被压到与窗内底色几乎同亮度，圆角边界在视觉上消失——任务保护确认、更新询问等壳层弹窗弹出时，暗壁纸一侧的右上/右下角读作直角（用户报障「右上和右下的圆角没了」）。截图像素逐行比对证实剪影曲线其实仍在，是缺口被压暗后与窗内失去对比。
- 压暗层裁剪到与壳层剪影一致的 20px 圆角：`update-dialog.css` 的 `body::before` 加 `border-radius: 20px`，角部缺口保持透明透出桌面，与无弹窗时是同一组像素。父窗「有效最大化」时剪影为直角：`show()` 用 `chrome.js` 的 `isEffectivelyMaximized(parent)` 在 `view` 载荷下发 `maximized`，渲染层置 `html[data-window-maximize
- **压暗层保持方形、四角缺口之上叠一条剪影描边** — rejected：描边能让曲线重新可寻，但缺口仍是压暗态，亮壁纸下窗缘矩形暗边依旧可辨，角部像素与正常态不一致，只是遮羞。

## 2026-09-27-browser-float-close-release

**Decision: 悬浮预览关闭后释放原生 guest** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-27-browser-float-close-release.md)

- 点悬浮预览的关闭键后，顶部窄条与圆角外壳消失，网页内容仍留在聊天区原处。外壳是 renderer 节点，网页是主进程 `BrowserView`：原生视图永远画在 renderer 之上，关闭外壳不会让它消失。
- 交付卡片路径先开浮层、右栏保持关闭。用户点关闭时，`ui-surfaces` 的 Browser 面板仍挂在隐藏的 occupant 里：它自己的 effect 局部变量 `visible` 在每次依赖变化时重置为 `false`，于是既没有可用宿主矩形去接管 guest，也没有任何一任表面发出 `previewHide`。原生视图停在浮层最后一次 `previewSetBounds` 的矩形上，直到该 guest 被别处重新导航才会离开。
- 浮层关闭仍保持“由右栏面板重新接管”的既有交接语义：离任表面不发 `previewHide`，避免与新所有者的 `previewShow` 竞争。缺的是“浮层曾经真正呈现过这个 guest”的跨表面事实，因此面板补一个 `floatOwnedGuestRef`：浮层打开且 `previewId` 相同时置位，浮层关闭后的首次同步读取并清零它。

## 2026-09-26-whale-persona-identity-root-fix

**Decision: 鲸鱼娘人格身份绑定预设而非会话快照** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-26-whale-persona-identity-root-fix.md)

- 「设置没生成在她的灵魂里」多次复发，根因不止一处：
- 人格 section 以 `sessionId === settings.sessionId` 门控：常驻会话 ID 一旦轮换或丢失（9/23 一天内就产生了 10 个孤儿 `session-whale-*`），用户打开旧会话或新会话时她的人格静默归零；首轮组装与 `sessionId` 落盘之间的时序也能产生空人格首轮。
- `scope.get()` 在组装回调里直读 `settings.json`——文件损坏时 `JSON.parse` 抛错会打穿每一轮提示词组装，不只人格，整个 turn 都失败。

## 2026-09-25-window-silhouette-edge-ring

**Decision: 透明窗圆角剪影用嵌边发丝环锚定边缘** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-25-window-silhouette-edge-ring.md)

- > 20px 透明剪影继续有效；圆角与动画同时保留在 Windows 补回原生动画样式，撤销先前不透明窗口取舍。几何回退仅用于未启用原生桥的窗口。
- 圆角/窗控恢复后用户仍反馈「圆角很糊」。主窗口是 `frame:false + transparent:true` 分层窗，圆角剪影完全由页面自绘的 alpha 边缘构成（`harness-chrome-inject.js` 给 `body` 加 20px 圆角 + `overflow:hidden` 裁切）。像素实测直边/弧边过渡只有 ~1.5–2 物理像素（150% DPI），接近正常抗锯齿——但裸 alpha AA 边缘没有锚定线，在桌面壁纸映衬下读作发糊；同架构的 l
- 注入脚本新增专用元素 `#dshd-frame-ring`（`ensureFrameRing`，挂到 `document.body`——`--dsw-alias-*` token 定义在 body 上，挂到 documentElement 会永远只命中 fallback 色）作为剪影的发丝环：`position:fixed; inset:0; border-radius:20px; box-shadow: inset 0 0 0 1px var(--dsw-alias-bor

## 2026-09-25-window-chrome-self-heal

**Decision: 透明无边框窗口的注入式窗控自愈与几何最大化判定** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-25-window-chrome-self-heal.md)

- > 20px 透明剪影继续有效；圆角与动画同时保留在 Windows 补回原生动画样式，撤销先前不透明窗口取舍。几何回退仅用于未启用原生桥的窗口。
- 用户报告：修改插件并重启几次之后，主窗口圆角消失、右上角最小化/最大化/关闭按钮丢失、视口最右边出现一条黑线。主窗口是 `frame:false + transparent:true`，圆角剪影与窗控按钮全部由 `harness-chrome-inject.js` 注入 Harness BrowserView 页面绘制，三个症状同源——注入脚本没生效或注入后节点被抹掉。
- 排查确认两个独立缺陷：

## 2026-09-25-vendored-plugins-017-contract-drift

**Decision: 上游 0.1.7 后内置插件契约漂移的统一修复与回归闸门** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-25-vendored-plugins-017-contract-drift.md)

- 0.1.7-rc.2 上游合并引入两条新契约，vendored 一方插件各自漏迁了不同部分：其一，Loader 新增兼容门，按每个插件 `package.json` 里 `@deepseek-ai/dsh-*` peerDependencies 校验运行时版本，`dsh-whale` 与 `dshbot` 仍钉精确 `0.1.5-rc.2`，可选行被 warn-and-continue 静默禁用（鲸鱼娘设置槽清空、插件路由未挂载的实发故障）；其二，`SettingsForms
- 放宽 `vendor/dsh-whale` 与 `vendor/dshbot` 的 peer 钉为 `^0.1.5-rc.2`（兼容门 `includePrerelease` 下覆盖 0.1.x 后续线），并在桌面测试内用 vendored `app-boot` 的真实 `evaluatePluginCompatibility` 对两份 manifest 建回归。`dsh-usage-panel` 的设置读写移植到新模型：读走 `describe()`（ns 为 profil
- 保持既有 dshbot 开关契约：随包交付但 `dshbotEnabled` 默认 false；设置 → 界面设置的「机器人（Bots）」（「测试中」）启用后自动重启 Harness，正常及 skip 启动均挂载内置 overlay。关闭时只清旧受管块 / overlay，不校验 vendor、不阻断启动，数据保留；开启时源、声明入口或依赖缺损属于内置组件损坏且阻断启动，skip 不可绕过。

## 2026-09-25-remote-stale-bind-address

**Decision: 远程失效监听地址的人话错误与下拉标注** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-25-remote-stale-bind-address.md)

- 「监听范围」持久化单块网卡地址（`remoteBindAddress`）。网卡地址是易失的——WSL `vEthernet` 每次重建换子网、DHCP 换租、网卡停用。保存值过期后，任何远程保存都会触发 `listen(3180, <stale-ip>)` → `EADDRNOTAVAIL` 原始错误穿过 `shell:save-remote` IPC 直抛设置页（`Error invoking remote method …`），用户看不懂也无从恢复；弹窗侧 `humani
- `ensureMobileWebServer` 把 `EADDRNOTAVAIL` 翻译为「监听地址 X 已失效…请在『监听范围』改选其他地址」，同批覆盖 `EACCES`（Windows 保留端口段），沿用 `EADDRINUSE` 的人话模式。配置不被改写；任何字段的保存都会重跑 sync，改选有效地址即恢复。
- 设置页把不在当前网卡扫描结果里的已存地址标注为「已失效」，失效选择在下拉里自解释。

## 2026-09-24-whale-hover-bubble-geometry

**Decision: 鲸鱼娘命中与气泡共用真实绘制几何** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-24-whale-hover-bubble-geometry.md)

- 鲸鱼娘使用覆盖整块显示器的透明窗口。窗口进入交互态时，透明像素也会挡住下方应用的点击。主进程在身体轮廓外再加 24px 热区；渲染器在 live 姿态渐入后把用于清除残影的宽大方框当成身体命中范围。长按拖起后，同一方框还使气泡远离头部或错误地翻到下方。
- 主进程的即时交互余量与渲染器退出迟滞都收至 8px。live 模型的命中盒按 `drawLive` 的足部或抓取点、旋转、缩放和镜像变换计算实际 alpha 盒；用于清除残影的方框只用于清屏。气泡以身体盒定位，状态卡或聊天卡不改变它的头部锚点。拖拽期间仍保持交互态，保证松手事件能到达。
- **只缩小主进程余量** — rejected：睡觉、拖拽等 live 姿态仍会向主进程上报宽大的清屏方框，气泡位置也不变。

## 2026-09-24-whale-configured-name-in-prompt

**Decision: 助理配置名必须进入实际提示词** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-24-whale-configured-name-in-prompt.md)

- 用户把助理改名后，侧栏和会话标题显示新名字，但她回答「你叫什么」时仍自称鲸鱼娘。配置读取与标题同步正常；`whale-girl` 预设却把空白 persona prefix 标为 `complete:true`。Harness 的提示词组装器遇到 complete section 后只保留该节，因此运行时 `dsh-whale:persona` 被丢弃。旧对话和家目录中保留的「鲸鱼娘」进一步诱导了旧自称。
- 预设的空白 prefix 只用于遮蔽部署默认人格，不再标记为 complete。运行时 `dsh-whale:persona` 继续从 catalog 读取当前名字、性格、称呼与用户追加人设，并明确要求自我介绍及被问名字时使用配置名；旧对话中的自称和「鲸鱼娘」角色类型不覆盖名字。不改写用户的会话历史或家目录 AGENTS.md、MEMORY.md。
- **只加强动态人格文案** — rejected：complete 空白节仍会丢弃整段文案，无法改变实际模型输入。

## 2026-09-24-launcher-update-import-ownership

**Decision: 启动器更新确认与导入任务归属** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-24-launcher-update-import-ownership.md)

- 冷启动提示版本 A 后，安装操作再次读取 `/releases/latest`，可能转而安装版本 B。可见启动器在确认框期间关闭时，更新结果已从内存队列取走，却没有重新入队。自动启动返回 `{ok:false}` 仍被冷启动闸门报告为桌面成功。两个并发导入请求会覆盖同一个取消控制器并写同一个 journal；空选择也会创建完成 journal。
- 更新确认传递同一份 release 快照给安装路径；该路径不再重复查询 latest，也不调用指向可变 `latest.yml` 的 updater 通道，而是下载快照指定的完整 Setup 并沿用 SHA512 校验。窗口代际失效造成的放弃将更新结果重新停放；自动启动失败时闸门报告启动器结果，已显示的启动器消费迟到更新。主进程在停止内核之前就占用导入任务锁，第二个请求返回 `import-in-progress`，完成或异常均释放锁。空选择保留结果和进度事件，但不写 jou
- **确认后再查 latest 并比较版本号**：同一 tag 的资产仍可能变化；第二次网络失败也会让已确认的操作改变结果。

## 2026-09-24-header-jobs-popover-clipping

**Decision: 会话头部后台任务菜单避开标题栏裁切** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-24-header-jobs-popover-clipping.md)

- 后台任务按钮在会话标题栏内，任务菜单也作为该按钮的后代绘制。标题栏操作容器使用 `overflow: hidden` 收拢窄窗口内容，菜单随之被裁掉，点击按钮后用户看不到任务列表。
- 任务菜单挂到 `document.body`，使用共享的锚点定位与视口边距规则跟随按钮。按钮仍在标题栏原位；菜单和按钮共同参与外部点击关闭判定，菜单本身从窗口拖拽区扣除。
- **移除标题栏操作容器的裁切**：会让窄窗口中本应收拢的其他操作溢出，并且不能解决上层裁切。

## 2026-09-24-composer-folder-intake

**Decision: 输入栏拒绝文件夹后只提交普通文件** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-24-composer-folder-intake.md)

- 输入栏识别粘贴或拖放中的文件夹后会显示拒绝提示，但仍把原始文件列表交给 `addFiles`。因此文件夹可能继续进入附件处理；混合批次中的普通文件也无法可靠地独立处理。
- 输入栏按目录元数据把文件夹从批次中剔除，保留现有文件夹拒绝提示，只把普通文件交给 `addFiles`。纯文件夹批次不调用附件入口；混合批次仍处理普通文件，并可在同一提示中呈现文件夹与普通文件的拒绝原因。附件入口维持单参数文件列表接口。
- **把文件夹及目录集合传给 `addFiles`**：将输入栏已经判定的拒绝责任转移给附件入口，且现行接口只接收文件列表。

## 2026-09-24-browser-preview-surface-handoff

**Decision: Browser 预览在右栏与聊天浮层间交接** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-24-browser-preview-surface-handoff.md)

- HTML 交付卡片原先直接展开右栏 Browser，用户无法通过卡片先看到聊天区悬浮预览。T3 Code 的 Browser 自动预览路径先打开 mini player，再由 mini player 的按钮打开右栏。Files 页还把另一个置顶原生文件窗口也称为“悬浮预览”，容易让用户混淆。实机点击另发现，从聊天浮层恢复到右栏后，guest 有时仍停留在浮层的 280×152 视口：离任浮层的异步 `previewHide` 与右栏的 `previewShow` 发生竞争。
- Browser 浮在聊天区的入口明确称“悬浮预览”；Files 的原生只读窗口入口称“独立窗口预览”。交付卡片对 HTML / HTM / XHTML / PDF 优先取得受保护的 Browser URL，先打开聊天区悬浮预览；点浮层“在右侧栏打开”才展开右栏 Browser。无法取得 URL 时退回 Files；其他文件保持 Files 路径。普通文件提及和工具路径维持现有右栏路径。两个呈现表面交接同一个 guest 时，离任表面不再发 `previewHide`；新所有者
- 悬浮窗外观以 T3 Code 的 mini player 为参照：默认右上 12px、320×200、网页铺满主体。原生 BrowserView 会覆盖 renderer 控件，故保留顶部窄操作条，文件名取 URL 的最后路径段，普通网址显示主机名。顶部遵循 DSHD 语义色与幽灵图标按钮，只保留右栏和关闭动作，不放装饰性状态点。移除四周 20px 留白、常驻边框与八向外露刻线；缩放使用网页矩形外侧的透明四边和四角命中区，避开 BrowserView 对 renderer 指

## 2026-09-24-account-browser-sign-in

**Decision: 桌面账户登录自动打开浏览器** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-24-account-browser-sign-in.md)

- DSHD 复用 Harness 的账户插件，但没有复用 Harness 原生桌面主进程的账户状态监听器。Host 创建登录尝试后会提供授权链接，弹窗提示等待浏览器登录，却没有窗口负责自动打开该链接。用户只能复制链接手动访问。
- 账户插件在 DSHD 的 `window.shell.openExternal` 存在时，首次收到带授权链接的 `waiting-browser` 状态便打开系统浏览器。链接附带当前桌面生效的明暗主题，与弹窗复制链接一致。按登录尝试 id 去重，避免状态流重复通知时多次弹出。打开失败由现有复制链接入口回退，不取消 Host 登录尝试。Harness 原生桌面仍由自身主进程负责打开浏览器。
- **只保留复制链接**：不满足点击登录自动打开网页的用户路径。

## 2026-09-23-whale-pet-settings-recovery

**Decision: 鲸鱼娘与桌宠设置在 Harness 0.1.7 上的恢复** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-23-whale-pet-settings-recovery.md)

- 升级后的设置客户端需要显式注入 `remote.session`；缺失时设置分区渲染抛错，桌宠页显示空白。鲸鱼娘插件仍调用已移除的 `settings.register`，并在未激活的注入子上下文里登记 Web 路由，导致插件启动失败和 `/dsh-whale/assistant/ensure` 返回 405。新版 Agent preset 不再扫描 `.agent-presets` 目录。
- 设置客户端声明 `remote.session` 依赖，保留账户菜单内可见的设置入口，同时提供隐藏的 DOM 深链触发点供桌面 `settings-jump` 使用。
- 桌面通过 `--patch` 注入鲸鱼娘插件，SettingsForms 拒绝写入该插件的 Config。可编辑设置改存 `data/whale/settings.json`，以快照冲突检查和临时文件原子替换写入。首次读取从旧 `settings.yaml.imported` 迁移用户字段；保留旧文件，旧会话 ID 不自动复用，因为当前 Harness 无法重放部分旧会话。新会话 ID 写入新文件并跨重启复用。

## 2026-09-23-visible-explorer-reveal

**Decision: 文件定位以可见的 Explorer 窗口完成** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-23-visible-explorer-reveal.md)

- 交付卡片的“显示文件位置”通过 Host 调用 `explorer.exe /select,`。通用 `runNativeCommand` 设置 `windowsHide: true`，因此 Windows 会创建已选中文件的 Explorer 窗口，但窗口不可见。Host 把 Explorer 的委托退出码 1 视为成功，卡片显示完成状态，用户却看不到文件管理器。文件卡片本体的点击已能打开 DSHD 右栏的 Files 与 HTML Browser 页签。
- 仅 Explorer 的 GUI 启动使用 `windowsHide: false` 的命令运行器；`wslpath` 等非 GUI 命令继续隐藏窗口。Windows `/select,` 保留已验证的文件 URL 参数，以编码空格、逗号等特殊字符；WSL 先用 `wslpath -w` 转换。保留 Explorer 委托退出码 1 的处理，并以运行器参数测试锁定可见性。
- **把所有原生命令改为可见**：PowerShell、路径查询和其他后台命令会弹出控制台窗口。

## 2026-09-23-v3-session-import-gate

**Decision: v3 会话日志参与桌面导入闸门** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-23-v3-session-import-gate.md)

- Harness 已将当前会话写成 `session.v3.jsonl` 或 `session.v3.jsonl.zstd`，桌面导入器却只识别旧的 `session.jsonl` 名称。已有 v3 会话的桌面 home 被误判为空；官方来源中的 v3 会话也被漏扫。只要官方 home 有可导入数据，开启「自动启动桌面端」仍会在每次冷启动被导入闸门拦下。
- 导入器在同一组文件名判定中识别旧名与 v3 名称。`probeImportHold`、`scanImport`、冲突检测和会话元数据读取共用该判定；v3 压缩日志仍按现有 zstd 读取路径处理。冷启动探针保持只看文件名，不解压或迁移会话。
- **只在冷启动闸门把 v3 文件视为已有数据** — rejected：导入页仍会把同一目录判为空，也会漏掉官方来源的当前会话，两个入口对同一 home 得出相反结论。

## 2026-09-23-titlebar-click-regions

**Decision: 标题栏控件从窗口拖拽区扣除** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-23-titlebar-click-regions.md)

- `AppFrame` 在窗口顶部 48px 声明拖拽区。Windows 会把与之重叠、却未声明 `no-drag` 的会话头部控件当成拖拽区域：Agent Team、打开目录和更多打开方式在视觉上是按钮，原生鼠标点击却无法到达它们。原先仅为 macOS 声明的交互元素排除规则没有覆盖 Windows。
- 会话头部的层级导航、操作区、工具区和角落入口在所有平台都声明 `-webkit-app-region: no-drag`；Web 基础样式中的原生按钮及自定义交互元素排除规则同样适用于所有平台。覆盖拖拽带的固定浮层自身也声明 `no-drag`。拖拽仅留给控件之间的空白。当前会话标题与 Agent 预设名称保持只读语义。
- **只给已报障的三个按钮逐一加排除规则** — rejected：同一会话头部还会由插件插入导航和操作，逐个补丁无法保护新增入口；头部座位和通用交互元素是更稳定的边界。

## 2026-09-23-surface-titlebar-fit

**Decision: 右栏展开时按标题行余量收起会话操作** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-23-surface-titlebar-fit.md)

- 打开 DSHD 右栏会压窄会话列，但 `AppFrame` 的 `full/cozy/compact` 只按整列宽度选档。实机 1440px 窗口中，会话列仍高于 720px，保持 `full`；Session 日志与 Git 尾簇占去约 500px 后，标题行仅余 225px。`Agent Team` 到 x≈482，而打开目录按钮从 x≈471 开始，两者重叠约 11px，标题被挤到 16px。已有静态 CSS 测试与尾簇内部间距测试没有检查头部两组控件之间的真实边界。
- 会话标题行以扣除尾簇预留后的自身内容宽度为 CSS 查询容器。在宽度不超过 520px 时收起次级 `header.actions`，保留标题、打开方式与尾簇。动作组在其余宽度也允许收缩，并把溢出裁在自己的盒子内，不得画到 utilities 上。密度仍按整列宽度决定尾簇标签，避免标签宽度与密度相互触发振荡。`AppFrame` 将尾簇的实测小数像素向上取整后写入预留宽度；四舍五入会在实机中把 8px 安全间隔缩成 7.7px。新增 Electron/CDP 几何门禁：打开右
- **只改整列的 720px 密度阈值**：右栏、侧栏、窗口控件和插件按钮宽度都会变化，固定整列阈值仍无法保证实际标题余量。

## 2026-09-23-scratch-cwd-document-tab-read

**Decision: 让文档页读取 scratch 会话文件** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-23-scratch-cwd-document-tab-read.md)

- 无工作目录会话的 cwd 由 Host 固定为 `$DSH_HOME/no-workspace`（scratch）。用户在该会话里让模型生成 HTML 后，对话里的文件卡片提供「打开」；点击后右侧文档页经 `shell:read-file` / `shell:list-dir` 读取，却得到 `Path is outside the workspace.`，页面渲染该错误而不是文件内容。同一文件经由 Browser 面板的 `previewWorkspaceFile` 或悬浮
- 根因：两条 IPC 走 `workspace-fs` 的惰性生产 authority，而它调用 `loadWorkspaceAuthority()`（不带 `allowScratchCwd`）；`preview.js` 用的是 `loadWorkspaceAuthority({ allowScratchCwd: true })`。上游修复 `5c789fcba53` 只补了 preview 侧的授权，文档页这一侧没有同批更新。
- 通道: scratch cwd 下的结果

## 2026-09-23-hide-unavailable-git-titlebar

**Decision: Git 状态不可用时隐藏标题栏操作组** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-23-hide-unavailable-git-titlebar.md)

- 会话没有工作目录，或 Git 状态读取尚未完成、返回 `null`、抛错时，标题栏仍绘出禁用的 Commit、空分支和可打开的下拉。下拉没有可执行内容，窄窗口里还会留下细白条；整组占位也加重右栏展开后的拥挤。
- `ui-git` 仅在当前会话有工作目录、该目录的状态已载入且状态对象有效时绘制 Git 标题栏操作组。载入完成状态绑定到 cwd，切换目录的第一帧也不会短暂绘出前一个仓库的控件。已确认 `isRepo:false` 仍绘制「初始化 Git」。有效仓库即使当前快速动作禁用，也保留分支和菜单，因为其中仍可查看状态或执行其他动作。状态读取失败仍由既有的窗口焦点和工作区登记信号重试，恢复后自动显示控件；进度反馈不依赖标题栏是否可见。
- **只隐藏禁用的 Commit**：空分支、分隔线和下拉仍会留下无用占位及细白条。

## 2026-09-23-composer-enter-hold

**Decision: 草稿发送稳定等待与合成层位移** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-23-composer-enter-hold.md)

- 首次发送把输入卡暂留在草稿位置，等待会话结构稳定后再滑到底部。用于抵消布局漂移的 `--dsh-composer-enter-offset` 写在被观察的输入区内；`MutationObserver` 把这次样式写入也当作外部结构变化，重置 80ms 静默计时。布局变化越多，输入卡越可能等到 450ms 上限才启动。放行后的相对定位 `top` 动画每帧仍要在主线程重算布局；有界面浏览器在滑行尾段实测出现 33/52/100ms 绘制空档和约 40px 的末段跳动。
- 输入区仍观察会话结构变化和尺寸变化，以便保持草稿位置并延后滑动；观察器忽略输入卡栈自身的 `style` 属性变化。实际子节点或外部布局变化仍延长静默期。放行后只对首次发送的输入卡栈做 `transform: translateY()` 动画，让合成层独立推进；结束或取消时清除 transform。内置 fixed 浮层通过页面 portal 挂载，Hero 静止布局不使用 transform；减少动态效果直接落位。
- **取消发送后的停留** — rejected：转录挂载和运行态控件仍会与逐帧定位动画竞争主线程，重现中途突跳。

## 2026-09-23-background-effect-preview

**Decision: 背景特效预览复用画布规则** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-23-background-effect-preview.md)

- 「背景特效」弹窗的预览曾是固定的三层圆形渐变，只读取配色，不读取速度、光斑数量或形态。接入真实光斑后，弹窗又把每次父组件渲染新建的 `values` 对象列为草稿重置依赖：无关的主题状态发布会把刚选的速度、数量和形态覆盖回旧值。用户在弹窗里看到的仍可能是光球，也无法可靠保存草稿。
- 弹窗用独立的预览 ID 绘制五个 `[data-blob]`，与固定画布共用 `wallpaper.css` 的几何、形态和动画选择器。草稿把配色、速度、数量、形态直接写到预览 DOM；速度、数量或形态编辑将方案标为自定义。弹窗只在关闭后重新打开时从最新持久值初始化草稿，开启期间的父组件重渲染不覆盖编辑。预览的模糊半径在小画布内缩小，四种形态仍使用同一组关键帧；保存一次性写入 Host，取消不落盘。
- **维持静态预览并只显示配色** — 结构简单，但标题和功能契约承诺实时预览，形态与数量变化仍无法判断。

## 2026-09-22-ptc-produced-file-mentions

**Decision: PTC 产出的文件纳入收尾正文的点击词表** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-22-ptc-produced-file-mentions.md)

- 收尾正文里的行内代码文件名只有在 `ui-deliverables` 的产出词表中存在时才会变成可点击的代码芯片。该词表此前只记录根级 `tool/call` 中成功的 `write`、`edit` 与有修改作用的 `str_replace_editor`。当文件实际由 `run_code`/PTC 子调用创建时，聊天界面会展示子调用的工具行，但 `pelican-bike.html` 这类行内代码找不到对应路径，于是保持惰性，点击没有任何反应。
- 真实 `tool/ptc-dispatch` 与 `tool/ptc-dispatch-start` 事件没有 `turn` 字段。此前的测试夹具人为加入了 `turn: 1`，掩盖了这一契约差异；同时 `ConversationNodeDefinition.match` 只能看到事件本身，无法把无坐标的 PTC 事件归入正确轮次。
- 另一处限制在桌面打开漏斗：当 Session 客户端摘要暂时没有 `cwd` 时，`ui-surfaces` 会在解析绝对路径之前直接返回，使一个本可按 Session 绝对文件资源安全预览的路径退回 Host 打开器。

## 2026-09-22-packaged-node-self-contained

**Decision: 打包运行时 Node 自包含化与拍平拷贝按目标路径去重** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-22-packaged-node-self-contained.md)

- macOS 0.3.2 候选包实测两处发布级缺陷。其一：`copyBundledNode` 直接拷贝 `process.execPath`——Homebrew 安装的 node 是约 50KB 的瘦二进制，运行时依赖 `libnode.137.dylib` 与十余个 `/opt/homebrew/opt/*` 库，装到没有 Homebrew 前缀库的机器上 dsh 子进程直接 SIGABRT，桌面端起不来。其二：`collectFiles` 拍平模式把多个真实目录映射到同一个
- 修复全部落在 `scripts/after-pack.js`：新增 `pickCopyWinners`，在 `copyFiles` 入口按解析后的 dest 取唯一胜者——`.pnpm` store 路径输给顶层 hoisted 副本（与 pnpm 选定的顶层版本一致），同为非 store 路径则先来者赢；拍平收集、版本隔离修复、deploy 组装三条调用链统一受保护。`assertHarnessRuntime` 末尾追加 `assertNodeModulesManifest
- **把 Homebrew 依赖库一并拷入包内并以 install_name_tool 重写 rpath** — rejected：依赖闭包随 Homebrew 配方版本漂移，要递归搬运并改写每一条加载路径；官方独立构建自包含、版本与 `.nvmrc` 钉版对齐，复杂度低一个量级。

## 2026-09-22-large-file-commit-warning

**Decision: 提交前告警超出托管上限的大文件** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-22-large-file-commit-warning.md)

- GitHub 拒绝单文件超过 100 MiB 的推送。用户在工作区放入大产物（构建输出、模型权重、录屏）后，提交对话框只列出路径与增删行数，看不到字节数，于是「Commit, push & PR」会一直走到 push 才失败；失败点离原因很远，且此时大文件已经在本地历史里。对话框需要在不改变提交语义的前提下，在用户点下提交前告诉他是哪个文件、多大。
- 主进程新增 `gitCheckLargeFiles(cwd)`：对 `git status --porcelain=v1 -z --untracked-files=all` 给出的路径取 `lstat` 尺寸，返回严格大于 100 MiB（`100 * 1024 * 1024`）的 `{ path, size }` 列表。它只读元数据：不调用 `git add`、不写索引，因此打开对话框不会把用户没打算提交的内容留在暂存区；用 `lstat` 而非 `stat`，符号链接不跟
- 路径按仓库根解析：`--porcelain` 即使从子目录调用也输出仓库相对路径，所以用 `rev-parse --show-prefix` 从已授权的 cwd 反推出仓库根，而不是再信任一个来自 git 输出的新根。反推出的根若本身已授权就扫描整个仓库（对齐从子目录执行的 `git add -A` 会暂存整棵树的行为）；未授权则只扫描已授权的 cwd 子树，其上的候选路径跳过。列出的路径在 `status` 与 `lstat` 之间消失时跳过，不报错。

## 2026-09-21-dsh-whale-open-session-016

**Decision: dsh-whale 会话打开迁移到 uiWorkspace.openSession（0.1.6 客户端契约）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-21-dsh-whale-open-session-016.md)

- `vendor/dsh-whale` 的客户端插件写于 0.1.5 时代，三条「打开她的会话」路径（侧栏面板重定向、底栏兜底入口、桌宠 `__dshWhaleOpen` 跳转桥）都调 `sessions.open()`。运行时升到 0.1.6 后，视图选择职责从 Session Controller 搬走，`sessions` 服务只剩目录/引用管理、不再有 `open()`——面板报 `打开失败：sessions service unavailable`，底栏与桌宠跳转静默
- 三处入口统一走 `apply` 里解析出的 `openSession(sessionId)`：优先 `ctx.uiWorkspace.openSession(id)`（0.1.6+，兼清当前选中面板），回退 `sessions.open(id)`（≤0.1.5），两者都没有才抛 `sessions service unavailable`。依赖声明两层补齐：`exports.inject` 加 `"uiWorkspace"`，`package.json` 的 `dsh.cli
- **只留 `uiWorkspace.openSession`，删掉回退** — rejected：插件经 junction 进 `profiles/web/node_modules`，运行时降级或旧 profile 复制会让它落在 0.1.5 宿主上；回退只有几行且错误契约不变。

## 2026-09-21-chat-file-sidebar-resource-route

**Decision: 聊天文件预览迁移到右侧 Sidebar 资源路由** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-21-chat-file-sidebar-resource-route.md)

- 当前客户端同时挂载新版 `ui-sidebar-right` 和桌面旧 surfaces 列，但聊天文件、工具路径与产物芯片仍统一调用 `workspaces.openPath`。`ui-surfaces` 接管该调用后只写入旧 surfaces store：新版右侧 Sidebar 已显示在界面上，却从未收到文件打开意图，因此点击文件不会出现右侧文档或浏览器预览。发起点击的 Session 也不能由“当前主视图 Session”推断，因为 token 或异步预览生成期间可能
- 桌面 `workspaces.openPath` 接管层保持为唯一漏斗，并在旧 surfaces 之前优先调用 `sidebarRight`。Chat 在调用该漏斗时显式携带当前 Session；接管层优先使用它，缺失时才回退到主视图 Session：
- 工作区根目录调用 `sidebarRight.openTabIn(sessionId, 'files')`。

## 2026-09-19-mobile-web-server-security-headers

**Decision: mobile-web-server 纵深防御安全响应头** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-19-mobile-web-server-security-headers.md)

- 全代码库安全审查把 LAN 配对页服务器（`src/main/mobile-web-server.js`，`:3180`）标为「明文 HTTP + 无鉴权 + 无 CSP」的高危暴露面。但深入核实后，该判断被**降级**：这个服务器是 LAN 模式下纯静态 SPA 托管，**不代理 `/api`、不发 cookie、不跑 mux**；聊天/会话/git 全部走 ChisaCode E2EE 隧道（DaemonClient），配对密语走 `#offer=` fragment（永
- 给静态响应加**普遍安全**的响应头（纯增益、行为兼容、不改协议）：
- `X-Content-Type-Options: nosniff`

## 2026-09-19-main-panel-titlebar-row

**Decision: 非会话 main 面板收进标题栏之下的内容行** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-19-main-panel-titlebar-row.md)

- 侧栏「插件」打开的插件管理页与桌面标题栏冲突：页面内容画进 48px 拖拽带 / 标题栏尾簇区域，且插件列表卡片点击无效。根因在 `AppFrame` 的中列网格契约——桌面合并给 `.frame` 引入多行网格（标题栏 `auto` 行 + 内容 `minmax(0, 1fr)` 行 + 终端抽屉行），`conversation` 面板靠 `grid-row: 1 / -1` 加内嵌 subgrid 独占整个中列；而 `main` slot 的其他 keyed 面板（插件管
- `AppFrame` 的 `MainPanel` 按解析后的面板 key 分流：`conversation`（含 `activePanelId` 为 `null` 的默认态）保持直渲，继续拥有整列 subgrid；其余 key 一律包进新的 `.mainPanel` 容器——占据中列第 2 行、约束宽高、允许页面自身滚动。`main` slot 的契约注释同步写明「`conversation` 为保留的全会话 key，其余 key 是经由 mainPanel 容器渲染的全局面
- **让每个全局面板各自声明 grid-row / 约束** — rejected：契约由 `AppFrame` 拥有才不漏面板；逐面板重复会在下一个 main 面板接入时重现同一缺陷。

## 2026-09-19-fork-pr-target

**Decision: Fork PR 使用显式目标仓库** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-19-fork-pr-target.md)

- 当 origin 指向用户 Fork，而 gh 选择上游作为 PR 目标时，旧逻辑将来源仓库与 origin 比较，误判为同仓库。创建命令传入无账号限定的 head，GitHub 无法解析来源分支。描述生成也错误地使用 origin 的基线。已审计现有决策目录，未发现持有该行为的记录；涉及其他模块 Fork 的记录与本问题无关。
- 每次 PR 查询通过 gh 解析目标仓库 URL 和默认分支。一次创建操作复用同一目标，查询、创建及创建后查询显式传递目标仓库。来源仓库与实际目标比较，跨仓库创建使用 owner:branch；列表查询使用分支名，再核对返回项的来源仓库身份。
- 显式 gh-merge-base 配置保留优先级；否则同仓库保留已有跟踪分支规则，跨仓库使用目标默认分支。自动描述取与目标 URL 匹配的本地远程分支，缺少已拉取的目标基线时明确失败，不静默改用 Fork 基线。成功解析出不同目标时旧 PR 缓存失效；暂时无法解析目标时仍遵循既有短暂失败保留徽标策略。

## 2026-09-18-tray-pet-checkbox-resync

**Decision: 托盘桌宠勾选随真实开关状态重建** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-18-tray-pet-checkbox-resync.md)

- 托盘「桌面宠物」复选框的 `checked: petEnabled()` 只在 `createTray` 一次性 `Menu.buildFromTemplate` 时求值，是构建期快照。宠物面板「🌙 隐藏」（`shell:live2d-hide` → `setEnabled(false)`）与主窗设置页开关都绕过托盘菜单，勾选停留在旧值——用户右键托盘看到仍亮着的勾，须先点一次把它拨掉（实际是一次重复 disable），再点一次才真正重新召唤。
- `setEnabled` 是所有开关面（宠物面板、设置页、托盘复选框自身）汇聚的唯一漏斗：管理器新增 `options.onEnabledChange` 回调，每次翻转后携带新值触发；`index.js` 将其接线到 `tray.js` 新增的 `refreshTrayMenu()`——`createTray` 把模板参数存档为 `trayMenuParams`，回调到来时以最新 `petEnabled()` 重新 `buildFromTemplate` + `setCont
- **点击时按 `petEnabled()` 真值取反，不重建菜单** — rejected：能修「点两次」的语义，但勾选显示仍旧说谎（宠物已隐藏仍亮勾）——显示态与真值脱节本身就是要修的 bug。

## 2026-09-18-packaged-cli-commander-range

**Decision: 打包 CLI 的 commander 按声明范围嵌套到 apps/cli/node_modules** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-18-packaged-cli-commander-range.md)

- alpha.2 发布候选在 afterPack 的 skip compose 契约失败：`dump-config` 退出码 1。根因不是契约断言，而是真实 CLI 起不来——拍平把 commander@9.5 放上顶层 `node_modules`，它带 `exports.import` 通过了 ESM 探针，却没有 `helpCommand`（^15 才提供）。源码树能过是因为 pnpm 按 `apps/cli/package.json` 的 `^15.0.0` 给它单独链
- `repairFlattenedCommanderEsm` 在原有「顶层必须是 ESM」检查之后追加「CLI 声明范围」检查：读 apps/cli（deploy 目录为包根本身）`package.json` 的 `dependencies.commander`，用 `resolvePackageFrom` 按 Node 解析规则求 `apps/cli` 实际解析到的 commander，不满足声明范围就从 `.pnpm` store 取满足范围的最高版本复制到 `apps/c
- **顶层换成满足范围的版本** — rejected：版本隔离嵌套在 commander 修复之前已按旧顶层计算，换顶层会让需要 9.x 的包无嵌套兜底、静默解析到不兼容版本。

## 2026-09-18-dshd-remote-narrow-server-api

**Decision: 远程配对主进程只窄 import server 模块，不再加载全量 barrel** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-18-dshd-remote-narrow-server-api.md)

- 装机包点「开启」远程（或弹窗自愈、轮询补码、刷新配对码、启动恢复任一入口）都汇聚到 `DshdRemote.ensureApi()` → `loadServerApi()`，原实现在 Electron **主进程** `import()` 整个 `exports.js` barrel——vendored 全量 daemon 依赖图（express、MCP SDK、全部 provider、speech 链）。ESM 加载是调用线程上的同步文件 I/O + 编译 + 顶层求值：实
- `loadServerApi()` 改为只 `import()` `exports.js` 同目录的两个窄入口：`pairing-offer.js` 与 `relay-device-credential-store.js`（实测合计 ~600 次模块加载、<100ms 热缓存），返回 `{ generateLocalPairingOffer, RelayDeviceCredentialStore, DSH_VENDOR_PACKAGES }` 窄面。`DSH_VENDOR_P
- **保留 barrel import、只在首次后缓存** — rejected：`serverApi` 本来就缓存，问题在首次加载那一次就足以让装机首点「开启」冻结数十秒；缓存不消除冷路径成本。

## 2026-09-18-blank-session-reuse

**Decision: 展示释放后的 Host 权威空白 Session 复用** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-18-blank-session-reuse.md)

- 插件展示释放后，New Session 可能选中旧的空白 dshbot Session。持久化的用户标题仍保持 pin 状态，仅读摘要会把这一行误判成普通草稿，即使其历史曾带有插件展示元数据。Workspace 与无工作目录导航还需要对冷日志、陈旧摘要和并发创建竞争采用同一决定。
- Host 提供只读 `session.blankReuse({ sessionId })` RPC，返回 `{ reusable: boolean }`；Client 暴露 `ISessions.canReuseBlank(sessionId, signal?)`。Host 在不激活 Agent 的前提下检查当前挂载的历史或持久化历史。缺失 Session 返回 `reusable: false`；其他读取失败与取消继续作为错误抛出。
- `blank` 仍表示尚未开始任何 turn。历史包含任意 `session/title` 时，Session 不符合 New Session 复用条件；用户显式打开时旧 pin 保持不变。若当前或历史展示元数据非 null，或历史包含 `system/message`、`user/message`、`assistant/message`、`tool/result` 或 `turn/start`，Session 便不符合条件；seed、fork、继承和 subagent 身份

## 2026-09-17-vendor-alpha1-merge-drift-remediation

**Decision: dsh-v0.1.6-alpha.1 合并漂移按「上游契约优先、桌面特性保真」裁定** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-17-vendor-alpha1-merge-drift-remediation.md)

- alpha.1 合入后 vendor GUI 套件 16 处失败——这批 spec 自合入起未在 CI 跑过，失败混着三种性质：上游已改契约而本地实现滞后、桌面有意特性把 spec 的旧断言顶破、以及真正的代码缺陷。逐处拍脑袋会把真回归和上游演进混为一谈，需要一条统一裁定规则。
- 按「上游契约优先、桌面特性保真」裁定每一处失败：上游已改的契约跟上游，桌面有意引入的特性保留实现并改 spec 到等价断言，真缺陷修真缺陷。
- 持久键 `dsh.workspace.view` 回到上游 `v5`（丢弃桌面遗留 `v6`，接受一次性视图偏好重置）；`WorkspaceBrowser` 手动排序换回上游 summary 感知的 `reconcileManualOrder(…, list.byId)`，恢复到达序与迟来空会话语义。

## 2026-09-17-pet-growth-scan-off-main-thread

**Decision: 宠物成长值语料扫描移出 Electron 主线程** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/bug-fix/2026-09-17-pet-growth-scan-off-main-thread.md)

- `scanSessionTokens` 由 60s `rescanGrowth` 定时器与 `shell:live2d-feed`/`shell:live2d-growth` IPC 同步触发，在 Electron **主进程**对每个 size+mtime 变化的会话日志执行 `fs.readFileSync` + 逐帧 `zstdDecompressSync` + 逐行 `JSON.parse`。活跃会话的日志随每次落盘批次（~200ms）变化，60s tick 必然 m
- 语料扫描原样移入 `worker_threads`：`pet-growth-scan-worker.js` 持有逐文件解码缓存并在工作线程跑同一份 `scanSessionTokens`；主侧 `createScanWorker()` 封装消息往返（惰性 spawn、`unref()`、崩溃后下次 scan 重 spawn、`close()` 终态拒绝）。`createGrowthTracker.refresh()` 改 async，tracker 内合并并发调用（in-fl
- **复用 `pet-dsh-watch` 的增量尾随做 growth** — rejected：watcher 有持久化字节游标，但 growth 要的是 per-(turn,step) last-wins 用量表；把那张表持久化要么撑大 config.json、要么新增落盘格式，且语料回填完成前必须先闸住 feedable（否则历史存量变成口粮、违反 baseline 契约）——状态机与迁移成本远大于进程边界。
