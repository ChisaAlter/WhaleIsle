# 产品交互已落地决策账本

本文件合并归档原 `docs/decisions/implemented/product/` 下的已落地决策摘要。完整历史单文件可通过各条目标注的提交快照（`04584c4482e`）查阅。

## 2026-11-30-wisle-primary-brand

**Decision: 品牌名迭代简化为 Wisle，同步发行包文件名并保留 WhaleIsle 升级兼容**

- 原主商标 `WhaleIsle` 偏长，用户决定迭代简化为 `Wisle`（独立启动器为 `Wisle Launcher`）。
- 侧栏、启动器导航轨与手机端字标延续双色风格：`W` 使用主文字色、`isle` 使用品牌蓝（`--dsw-alias-state-business-primary`），下方保留 `BASED ON DEEPSEEK HARNESS`（启动器为 `LAUNCHER`）；中文辅助名「鲸屿」仍仅保留在设置「关于」（`Wisle（鲸屿）`）与 GitHub 介绍文档中。
- 新版发行包与 CI 产物名同步更新为 `Wisle-Setup-*`、`Wisle-*-mac-*`、`Wisle-Launcher-Setup-*`、`Wisle-*-android.apk`、`Wisle-delta-*`；保留 `appId`、GitHub/CNB 仓库名（`ChisaAlter/WhaleIsle`）、npm 包名与 userData 目录不变，并将 `WhaleIsle` / `WhaleIsle Launcher` 加入旧版兼容清单（`product-identity.js`、`build/installer.nsh`、NSIS 升级脚本及更新客户端识别），保障既有安装原地升级不丢数据。

## 2026-11-27-whaleisle-primary-english-brand

**Decision: 统一无空格英文主商标 WhaleIsle，收敛中文名出现范围** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-11-27-whaleisle-primary-english-brand.md)

- 此前界面与打包配置混用带空格的 `Whale Isle`、全大写 `WHALE ISLE`、无空格仓库名 `WhaleIsle` 以及中文名「鲸屿」：侧栏、启动器导航轨（188px 宽）和移动端连接页同时并列中英文双字标导致视觉拥挤且横向空间局促，而窗口标题、快捷方式、安装器、OAuth 客户端提示与仓库名又存在空格不一致。
- 1. **主商标统一为无空格英文名 `WhaleIsle`**（独立启动器为 `WhaleIsle Launcher`）：
- 桌面与 Web 侧栏、启动器导航轨、移动端连接/权限/抽屉字标统一使用透明鲸鱼娘头像加双色驼峰 `WhaleIsle`（`Whale` 使用主文字色，`Isle` 使用品牌蓝），下方保留 `BASED ON DEEPSEEK HARNESS`（启动器导航轨为 `LAUNCHER`），不再随语言切换或并列显示中文字标。

## 2026-09-29-mobile-native-chat

**Decision: Android 聊天主界面改为原生 Compose** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-29-mobile-native-chat.md)

- Android 的连接／扫码虽是 Compose，配对后仍显示 WebView 内的手机 SPA。用户明确要求 Android 聊天原生，且输入框比 Web 复刻更精致；浏览器 Web 端保持现状。此前共享 UI 的禁令已经不符合产品意图，但现有 Kotlin `:protocol` 仅处理配对链接，完整 ChisaCode E2EE、sticky 和 host RPC 在内置 JS 客户端中。
- Android 已配对主界面以 Kotlin + Compose 绘制会话列表、时间线、审批和输入卡；浏览器仍使用 `mobile/web`。
- APK 内置同源 Web 客户端暂在后台承担现有 E2EE／host RPC，保留配对密钥和 origin。只从可信 asset 主文档投影最小文本视图，原生向 JS 发送白名单动作；任何外部主文档、迟到的会话回调和未知动作均不获权限。

## 2026-09-29-direct-desktop-entry

**Decision: 桌面直接进入工作区** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-29-direct-desktop-entry.md)

- 用户要求跳过 DeepSeek 原版首次欢迎页，直接进入桌面端。此前桌面桥接与欢迎页资源修复保留的凭据入口门禁不再符合产品路径；退出账号和凭据失效也会重开欢迎窗。
- 取消主进程欢迎窗创建、工作区延迟回调及退出/过期回流。启动器与 boot 恢复流程不变，Harness 就绪直接揭示工作区。账号观察与语言读取在后台初始化，不读凭据决定能否进入；保留设置登录、授权链接外开与 Platform 身份刷新。不写虚假密钥、不伪造已登录状态、不修改用户设置。
- 冒烟不再自动点击 API Key/稍后设置；检测到任何原版欢迎窗立即失败。保留欢迎资源及独立渲染测试作为非入口资源，不再将其通过描述为首次启动验收。

## 2026-09-28-whale-assistant-brand-head

**Decision: 鲸鱼娘助理统一使用项目头像** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-28-whale-assistant-brand-head.md)

- 鲸鱼娘助理的身份标记散落在多处：常驻会话标题在配置名前拼 `🐳`，侧栏面板使用 `IconSparkle16`，助理页空态与桌宠快捷对话卡也各用 emoji。它们都不等于应用侧栏使用的项目头像 `assets/whale-head.png`，因此用户看到的是一组相似的“普通鲸鱼”而不是鲸岛品牌。
- 宿主把 `presentation.title` 当纯文本渲染，不能直接塞入图片。若继续在标题里放 emoji，只能换成一个仍非项目 logo 的字符；若把标题改为 Markdown 或 HTML，则会污染会话名的语义、复制文本和搜索。
- 常驻会话的 `presentation.title` 只保存配置名（空名回退“鲸鱼娘”），不再包含任何 emoji 前缀。

## 2026-09-27-update-install-preconfirmed

**Decision: 安装/更新链全面预确认 + 启动器窗内确认桥** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-27-update-install-preconfirmed.md)

- 全量清点确认弹窗后，系统性问题有两类：
- 1. **同一动作被确认两次（最坏三次）**：启动器版本页点「更新/切换」→ `app-confirm` 已确认 → 下载校验后 `coordinate('update')` 又弹「将中断仍在运行的工作」；slim 更新询问（原生框）→ 完整性确认（原生框）→ peer `prepare-install` 桌面侧确认（无窗退原生框）。冷启动更新询问、设置「检查更新」、「在线安装」按钮同理——进入安装链的每个入口本身即用户显式同意，链内任务保护确认是纯重复。
- 2. **原生 messagebox 残留**：slim 的更新询问与完整性确认、完整包 `confirmUnverifiedInstall`、quit drain 失败兜底框、渲染崩溃恢复框全走 `dialog.showMessageBox`——明明有可见窗口却弹系统框，与启动器 `app-confirm` 卡/壳层 overlay 观感割裂。

## 2026-09-27-tray-close-once-toast

**Decision: 首次收进托盘改一次性 toast，关窗路径不弹框** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-27-tray-close-once-toast.md)

- `closeToTray` 本来就由设置控制（桌面「设置 → 通用 → 关闭窗口时」、启动器「关闭时最小化到托盘」），但上游移植来的 `TrayHideNotice` 用原生 `dialog.showMessageBox` 做首次关窗教学，既丑又打断关窗。曾换成壳层双选弹窗（最小化到托盘 / 直接退出、选择即持久化），结果选「直接退出」会立刻接任务保护确认——**一个关闭动作两个弹窗**，比原生框更打扰。关窗这条路径根本不该出现按钮式提示：设置已经表达了用户偏好，提示只需做到
- `TrayHideNotice` 收敛为「首次隐藏一次性 toast」：
- 关窗立即隐藏，不等待任何交互；

## 2026-09-27-shell-window-corner-radius-20

**Decision: 壳层窗口剪影圆角回调到 20px** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-27-shell-window-corner-radius-20.md)

- > Supersedes 2026-09-27-shell-window-corner-radius-10
- > 20px 透明剪影继续有效；圆角与动画同时保留在 Windows 补回原生动画样式，撤销先前不透明窗口取舍。几何回退仅用于未启用原生桥的窗口。
- 剪影半径统一收敛到 10px 落地当天，用户实测反馈「启动器和桌面端的圆角太小」。复核 mac 参照系发现锚点本身在漂移：10pt 是 Big Sur–Sequoia（macOS 11–15）的标准窗角；现版 Tahoe（macOS 26）已把窗角加大到 16pt 起步、带工具栏/侧栏的窗更大且不再统一，理由是窗角与内部玻璃工具栏同心（concentricity）。10px 锚的是上一代 mac，在本产品桌面上读作偏紧。

## 2026-09-27-launcher-stop-preconfirmed

**Decision: 启动器侧「停止桌面端」改为预确认不再弹窗** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-27-launcher-stop-preconfirmed.md)

- slim 启动器点「停止桌面端」，桌面经 peer `stop-desktop` 跑 `coordinate('stop')`；检测到活跃远程连接后需要确认——但桌面侧窗口全部隐藏（应用驻托盘），`confirmTaskStop` 锚点落空退到原生 `dialog.showMessageBox`，弹出一个不属于任何产品窗口的原生框，观感与打扰感双差。用户判定：在启动器上点「停止」本身就是明确指令，任何二次确认都不该出现；且同类「显式动作被再确认」的弹窗已多次被否。
- `coordinate()` 新增 `preConfirmed: true` 选项：inspect→acquire→drain→复查→commit 的锁序照常运行，两道用户确认门（首查脏检查、锁内复查新工作）整体跳过。启动器发起的两条停止链——peer `onPeerStop`（slim 启动器）与 `launcher-service` `stopOp`（桌面自带启动器窗）——都改传 `preConfirmed`。附带修正 `confirmTaskStop` 锚点为首个**可
- **把确认路由回启动器窗内 `app-confirm`**（peer 往返携带检查清单，用户确认后再调 `confirmed`）— rejected：仍是给「用户刚点过的按钮」补一次确认；协议加双程往返只为多一次打扰，用户明确选择零确认。

## 2026-09-26-boot-sea-horizon-scene

**Decision: 启动页改海平线画布——深空/深海分界 + 底缘 ticker + 日志抽屉** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-26-boot-sea-horizon-scene.md)

- > Supersedes 2026-09-25-boot-page-responsive-instrument-canvas
- 用户明确要求重新设计启动页（「之前要求重新设计启动页，一点都没动」），仪器画布（扫描线/角轨/状态戳）需要整体退场。经过三轮方向原型（sonar / 深海极简 / 舷窗）与日志分区变体评审，定稿为 `docs/superpowers/prototypes/boot-redesign-b2-horizon.html`：62% 高度一条干净的交接线，线上深色是深空（星云三团 + 银河斜带 + 双层星场）、浅色是高空云气；线下是深海（整体调暗 + 表层透光软衰减 + 悬浮微粒 + 
- 启动页整体改为海平线画布，替代仪器画布与双页详情结构：

## 2026-09-25-whale-isle-application-name

**Decision: 对外应用名统一为 Whale Isle** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-25-whale-isle-application-name.md)

- 侧栏已经使用「鲸屿 / Whale Isle」，但窗口、安装器、启动器、托盘和 Web 仍显示 Deepseek-Harness-Desktop 或 DeepSeek Harness，用户会误以为它们是不同产品。直接更改 Electron 的 `productName` 又会改变默认 userData 路径和可执行文件名，影响已有安装及会话。
- 对外主名称统一为 **Whale Isle**，中文「鲸屿」作为辅助名称；仅在品牌来源说明中保留 **DeepSeek Harness**。侧栏字标沿用已定稿的「鲸屿 / WHALE ISLE」顺序和字号；桌面窗口、启动器、安装器、快捷方式、托盘、Web/PWA 和手机伴侣界面采用英文主名称。
- 保留 `ai.deepseek.harness.gui`、`ai.deepseek.harness.launcher`、仓库名、npm 包名、协议及 `DSHD_*` 配置键等内部标识。桌面与独立启动器继续使用原来的 userData 路径，避免改名后丢失配置、会话或单实例锁。新版发行资产使用 Whale Isle 名称；更新与安装探测同时接受旧版资产、旧可执行文件及旧安装记录，以支持原地升级。

## 2026-09-25-usage-heatmap-graph-repair-codec

**Decision: 用量热力图改贡献图、会话修复解码器内置** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-25-usage-heatmap-graph-repair-codec.md)

- 用量统计的月历热力图被用户判定为整体不可用：24px 大格月历在 520px 设置页内视觉笨重，月份下拉 + 起止日期输入框控件占比超过图形本体，且热力等级按当月四分位重算——同一天在不同月份颜色不一致，无法横向比较。
- 「修复会话」按钮在桌面运行时必失败：`runtimeCodec()` 动态 `import('@deepseek-ai/dsh-session')` 取 `decodeStorageRecord`，而该导出在 vendored pin（dsh-v0.1.7-rc.2）中已被移除（解码移入 persistence format catalog）；插件自身 `^0.1.0-rc.6` 依赖规范可解析到新版号段，混合树还会让 rc.6 的 session 包撞上只导出 `ToolC
- 实机复验还发现第二类"读取失败"与字节损坏无关：本机唯一失败会话 `session-whale-12d39638-…` 的工件是 v3 格式（`session.v3.jsonl.zstd`，94 个 zstd 帧全部完好、seq 连续）。当前构建只能通过迁移链读 v3，而迁移在 `format v3 contains unknown event type` 处硬性拒绝：该日志含 `session/presentation`（鲸鱼插件写入）与 `user-questions/a

## 2026-09-24-whale-single-conversation-settings

**Decision: 鲸鱼娘使用唯一常驻会话并重排设置** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-24-whale-single-conversation-settings.md)

- 鲸鱼娘同时出现在主窗、桌面快捷对话和 IM。此前 IM 按聊天绑定会话，可能把同一个角色拆成多条记录；设置页把助理能力埋在桌面行为设置之后，导航仍叫「桌宠」。她的桌面管理工具也不能修改宠物行为和自身资料。
- `data/whale/settings.json` 的 `sessionId` 是唯一鲸鱼娘会话身份。主窗和桌面快捷对话继续使用它；dsh-im 在每次 IM 发问和模型命令前读取它，验证会话存在后直接复用。`/new` 清除聊天映射后再次发问仍进入这条会话；常驻会话不存在时返回错误，不按聊天新建。显式选择其他预设的 bot 保持原有独立会话。鲸鱼娘自己的新会话工具不能创建 `whale-girl`，分叉工具不能分叉她的会话。
- 鲸鱼娘启用时 IM 默认接入此会话；用户仍可在鲸鱼娘设置中关闭。IM 发话资格沿用各渠道现有访问规则，不另设一层身份规则。

## 2026-09-24-whale-chat-floating-picker

**Decision: 鲸鱼娘聊聊选择器沿用桌面端浮层** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-24-whale-chat-floating-picker.md)

- > Supersedes 2026-09-24-whale-chat-model-picker
- 在 248px 对话卡内展开模型列表会把聊天线程和输入框推开，卡片高度突然变化。桌面端输入栏已有一枚模型入口和两级浮层，鲸鱼娘的卡内列表与它的操作方式不一致。
- 线程下方保留单枚紧凑入口，同时显示模型和思考档位。以独立于卡片排版的浮层承载两级菜单：首层选择「模型」或「思考」，次级显示分组模型或可用档位。浮层从入口上方定位，贴合桌面端模型选择器的圆角、行高、勾选、悬停和主题 token；显示器边缘钳制。浮层打开时单独加入透明窗交互范围，不改变卡片高度。Escape 逐层返回，再关卡。目录 id、会话写入和重复选择不重置档位的语义保持不变。

## 2026-09-24-whale-animation-identity-review

**Decision: 鲸鱼娘动作扩展以待机母版为身份门槛** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-24-whale-animation-identity-review.md)

- 原有动作与表情数量少。以 `avatar/character.png` 为参考生成的 24 动作、12 表情候选关键姿态，缩到桌面约 130px 高后仍出现头眼放大、笔触变锐、服装和鲸尾形状变化；部分吃饭图集有裁切或帧间漂移。直接切换到这些图会让用户看到不同的角色。
- 同日补齐待机闭眼：睡眠专用隔离未覆盖清醒时的眨眼。最终姿态在全部写入者之后按每眼的自然闭合程度，逐渐减弱同侧其他眼形；共享瞳向只随双眼共同闭合退出。这样避免随机笑眼、困倦和动作表情重新污染闭眼，同时保留另一只睁眼、眉毛和嘴部，不扩大为待机全面部清零。
- 2026-09-25 睡眠眼形修复：熟睡表情独占模型的面部 0–38 通道，只保留 12/13 自然闭眼；入睡期间渐退其他面部形态和视线，醒来释放控制。此前 `stepPose` 的困倦、随机笑眼和光标视线仍叠加在闭眼上，实测会使眼线扩大、偏移和出现残留眼形。头身运动与呼吸保持实时，母版和模型文件不变。

## 2026-09-24-mobile-remote-claude-structure

**Decision: 手机远程改用 Claude 式页面结构** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-24-mobile-remote-claude-structure.md)

- 手机远程 Web 与 Android 内置 SPA 过去被规定为桌面 Harness 的窄屏重排：顶栏、抽屉、InputBar、popover 菜单都照搬桌面几何，并明令禁止贴底大圆角面板和分组卡片。结果是手机端读起来像被压窄的桌面页：抽屉同时承担导航、搜索和完整目录，输入区是桌面工具行，模型与权限选择是悬在输入框上的小菜单。用户要求参照 Claude 移动端重做 Web 与 Android 页面，同时保留 DSHD 的浅色／深色配色。
- 设计语言「手机远程交互」改为：**页面结构**参照 Claude 移动端，**颜色、字体栈与明暗**仍只取 `--dsw-alias-*` / `--dsw-specific-*` 同值表。桌面端不受影响。
- 结构要点：48px 顶栏（菜单／Git 胶囊或标题／新会话）；空白草稿居中显示鲸标与问候；常驻输入为 20px 圆角浮动卡，32px 圆钮与胶囊；抽屉只放一级导航（会话／工作区／设置）、「最近」单行会话、电脑头像与「新会话」主胶囊；完整会话列表改为从「会话」进入的全屏任务；设置为分组卡片，顶部是电脑卡和工作区卡。

## 2026-09-23-usage-calendar-repair

**Decision: 用量统计紧凑月历与会话修复身份** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-23-usage-calendar-repair.md)

- 设置面板宽度约 520px 时，旧热力图以「周为列、星期为行」且列宽弹性铺满，31 天会膨胀成约 90px 的日方块，竖向延伸到视口外。月份只能前后翻，不能指定日期范围。
- 修复 RPC 把扫描返回的会话 ID 限为十六进制与连字符，但实际桌面会话还有 `session-whale-<uuid>`；请求在定位工件之前就被拒绝为 `invalid session id`。
- 热力图改为固定 24px 日格的月历，星期为列、周为行；月份用设置页现有 `SettingsSelect`，UTC 起止日期用 `Input`，显示所选日期的 Token 和活跃天数。筛选只作用于这张月历；全历史 KPI、会话排行与另一张独立的每日图沿用各自原有统计范围。

## 2026-09-23-right-sidebar-dshd-guide

**Decision: 恢复 DSHD 原有右栏** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-23-right-sidebar-dshd-guide.md)

- 2026-09-22 的单右栏改造把 DSHD 原有的右栏整体换成 DSH 原生 `ui-sidebar-right`。变化不止“开始”页：右栏宽度、顶部位置、页签、内容导航和入口布局都与用户熟悉的 DSHD 不同。只给原生 Guide 换两列 CSS 无法恢复旧版。
- 重新启用 DSHD 原有的 `ui-surfaces` 轨道、`SurfacesRoot`、`SurfaceTabs` 和 `EmptyState`。Files、Browser、Terminal、Diff、Agents 重新注册到 `surfaces.*`，工作区路径在发起 Session 的旧版页签中打开。`Ctrl+\` 与标题栏右面板按钮开合这条轨道。桌面启动时迁移此前原生 Sidebar 的展开状态，让旧右栏显示。没有 cwd 的文件路径交回 Host 打开；原生栏只
- 只调整 DSH Guide 的胶囊入口为方形瓷砖：无法恢复顶部页签、栏宽与文件树的原有布局，已被用户明确否定。

## 2026-09-23-remote-account-menu

**Decision: 远程入口收束到账户菜单** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-23-remote-account-menu.md)

- 官方账户菜单接管设置入口后，桌面侧栏底部仍单列「远程」。设置与远程都是低频的桌面配置动作，分置两行使底部导航变长。远程行已拥有配对、设备管理和 QR 闸门，移动入口时不能复制弹窗实现或改变配对协议。
- `ui-settings-account` 在账户菜单内声明可选的 `settings.launcher.action` 子槽位；`ui-settings-remote` 只有在桌面预加载提供完整远程 API 时贡献「远程」菜单项。菜单项沿用现有菜单原语与手机图标，打开远程插件原有配对弹窗。
- 账户入口存在时隐藏独立远程行；账户入口缺席时保留原侧栏远程行。两条路径共用远程组件和桌面 API，避免装配顺序或账户插件缺席时失去配对入口。

## 2026-09-22-tool-result-images

**Decision: Tool result images are visible through one shared gallery** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-22-tool-result-images.md)

- The user can see the model read an image only when the tool is `read_image`.
- Browser screenshots and MCP tools can return the same durable image blocks, but
- the generic Tool card flattens them into JSON, so the user cannot verify what

## 2026-09-21-whale-sticker-replies

**Decision: 鲸鱼娘会话表情包（whale_sticker 工具 + 内置贴纸库）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-21-whale-sticker-replies.md)

- 鲸鱼娘助理在会话里只能发文字，情绪表达单薄；社区已有现成的鲸鱼娘表情包开放档案（蓝色大肥鱼.com，EDMOK/blue-fish-archive，205 张逐张核对过名称/标签），用户希望她在聊天里偶尔甩一张表情包。
- 把表情包做成「她自己挑、自己贴」的能力，而不是宿主注入的图片消息：
- `vendor/dsh-whale/stickers/` 内置贴纸库：fork 仓 `ChisaAlter/blue-fish-archive` 的 `previews/` webp 缩略图（201 张，约 7.6MB）+ `index.json`（`{file,name,tags}`，名称标签取自档案站人工核对数据）；附 README 记录出处与版权归属。

## 2026-09-20-pet-states-regen

**Decision: 桌宠静息立绘全套重绘（AI 生成管线）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-20-pet-states-regen.md)

- > 更新（2026-09-20）：主渲染已由部件木偶接管（见 2026-09-20-pet-part-rig），本文所述 states 立绘降级为 ONNX fallback 路径的渲染资产，管线记录仍然有效。
- `src/renderer/pet-live2d/states/` 的十张静息立绘来自社区 dsh-whale-musume 素材集（512×512）。`tail-swing.webp` 与 `react-head.webp` 右侧带整幅绿色矩形残块（chroma 底未清干净），其余八张虽造型完整但分辨率偏低，用户判定「不够高清、非默认姿势变形」。
- 不再沿用外部素材集，改为以 `avatar/character.png`（THA4 底图、身份基准）为唯一参考图，用 `imagegen25.py` 的 `edit` 模式（gpt-image-2.5）逐姿势重绘全部十张：pick-up / running / eat / sleep / react-head / angry / celebrate / star / greet / tail-swing。产物 1254² RGBA，经 PIL 校验 alpha 直方图后转 w

## 2026-09-20-pet-live-first-dual-engine

**Decision: 宠物渲染回归 THA4 活体引擎 + Anime4K 实时超分（live-first 双引擎）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-20-pet-live-first-dual-engine.md)

- > Supersedes 2026-09-20-pet-part-rig
- `pet-part-rig` 的高清部件木偶在用户实机验收中被否决：刚性部件变换（整图旋转/缩放/位移）在结构上是「纸片人」——尾巴偏短、身体没有变形感，「还不如最开始那个模糊的本地训练版本灵动」。期间多轮修缝（羽化衬底、壳件融合、茎部埋入）只解决了接缝可见性，改变不了刚性变换的本质；用户明确要求换方案：灵动感的来源是 THA4 模型逐帧变形渲染，不是任何贴图方案能模拟的。
- **渲染器改回「活体优先」双引擎**：

## 2026-09-19-remote-workspace

**Decision: SSH 远程工作区以代码级合并为桌面内置功能** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-19-remote-workspace.md)

- 用户需要把 SSH 远程目录作为 Agent 工作区：多台机器、凭据管理、镜像同步、远程文件与命令工具。桌面现状无此能力；上游 `packages/ssh/*` 是部署级方案（POSIX-only、OpenSSH alias + 远端 helper 二进制、BatchMode 单主机），不是产品面功能。第三方插件 `flymysql/dsh-remote`（v0.8.21）已实现完整方案并经社区验证，但插件安装形态不满足目标：不在包内、不可开关、UI 不符设计语言、凭据安全边
- 目录选择器的远程页复用本机标题与底栏的几何：内容有独立留白和滚动区域，取消在加载、空机器及失败时仍可用。机器清单失败显示错误与重试，设为当前机器失败不继续读取旧机器目录；不能用只给整个 pane 加 padding 的方式修复，因为短窗仍会把操作按钮挤出可见区域。对应 Chromium 组件回归覆盖三类状态及窄窗，真实 SSH 可用性另行验收。
- 把 `dsh-remote` 代码级合并为桌面内置，分四层落地：

## 2026-09-18-whale-brand-assets

**Decision: 统一鲸鱼品牌资源** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-18-whale-brand-assets.md)

- 用户指定了新的透明头像和旋转加载动画。应用图标原由宠物立绘生成器拥有，单独替换产物会在下次生成时恢复旧图。现有决策目录中没有同主题的资源归属记录。
- `assets/whale-head.png` 是窗口、任务栏、托盘与安装器的品牌源图。`icon.svg` 在白色圆角方形底板上包装源图（圆角半径为边长 22%，头像四边各内缩 4%），既有命令生成 PNG、ICO；安装器直接读取生成的 PNG 再输出 BMP，避免重复构图。桌面与 Web 侧栏共用源图的透明头像副本：头像在左，右侧首行保持「鲸屿 / WHALE ISLE」的既有比例与顺序，下一行是「BASED ON DEEPSEEK HARNESS」；「屿」使用品牌蓝。侧
- 只替换生成的 icon.png/ICO 最省改动，但下次生成会回退。覆盖 pet-head.png 能复用旧路径，却会把应用品牌与宠物回退立绘继续耦合，因此使用独立源图并保留现有消费入口。

## 2026-09-18-pet-default-off

**Decision: 桌宠默认关闭** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-18-pet-default-off.md)

- 用户反馈桌面启动后卡顿掉帧。桌宠默认启动透明窗口和神经动画，不能假设每台电脑都有充足的渲染余量；尚未实测确认它是全部卡顿的唯一原因。
- 配置默认值与管理器归一化统一为仅 `enabled === true` 才开启。缺失或畸形值关闭，保留已有明确开启的配置、设置和托盘入口。关闭时清除成长扫描定时器，沿用已有窗口关闭、光标轮询停止与日志尾随停止路径；在途扫描允许完成。
- 全局关闭功能旗标可彻底隐藏功能，但会移除用户主动开启的入口，故不采用。

## 2026-09-18-metallic-paint-default-off

**Decision: 按钮悬停金属漆默认关闭** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-18-metallic-paint-default-off.md)

- 2026-09-17-metallic-paint-toggle 落地「按钮悬停光泽」开关时把 schema 默认定为 `true`，并在备选分析里明确拒绝了默认关（理由：扫光是验收过的默认视觉，默认关等于替存量用户撤回）。用户现在明确要求该特效默认关闭——此前的拒绝理由被用户本人的产品取向推翻：附加动效不应出厂强加，想要的人点一次即可。
- `metallicPaintEnabled` 出厂默认翻转为 `false`：`theme-settings.ts` 的 `DEFAULT_THEME_SETTINGS` 与 zod schema `.default()` 同步改 false；`applyAppearanceDocumentExtras` 的缺席语义从 `!== false`（缺席即开）改为 `=== true`（缺席即关），与默认关保持一致。存量用户中显式开过开关的保留 `true` 持久化值不受影响；从未
- **保持默认开，仅提供开关** — rejected：用户已明确要求默认关；上一记录中「默认关等于替存量用户撤回」的顾虑在原作者提出相反需求时不再成立。

## 2026-09-17-metallic-paint-toggle

**Decision: 按钮悬停金属漆增加界面设置开关** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-17-metallic-paint-toggle.md)

- > 默认 `true` 的出厂值已由 2026-09-18-metallic-paint-default-off 翻转为 `false`；其余开关链路仍然有效。
- 金属漆扫光自上线起在主 Web UI 全局常开，feature 卡曾把「为扫光新增设置开关」列入 Do not touch。用户明确要求能关掉悬停扫光——附加动效属于个人偏好，原先「常开」的产品约束需要反转。
- 新增持久化布尔设置 `metallicPaintEnabled`（`ui-theme` 命名空间，schema 默认 `true`，保住出厂行为），Appearance 页新增「按钮悬停光泽 / Button sheen」开关行（`MetallicPaintRow`），经 `ThemeRuntime.setMetallicPaint` 写入。`applyAppearanceDocumentExtras` 把该标志镜像为 document root 的 `data-dsh-me

## 2026-09-17-electron-updater-differential-updates

**Decision: 最新版更新接入 electron-updater 差量通道** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/product/2026-09-17-electron-updater-differential-updates.md)

- 2026-10-09 调整：更新确认改为用户选择「增量更新」或「完全下载」；差量失败不再自动转整包，缓存或元数据不足时说明不可用原因。下文记录最初方案；当前行为与完整校验、任务保护约定见托盘、关闭与更新。
- 桌面端每次升级都要经 `downloadFile` 全量下载约 636 MB 的 NSIS Setup——即便相邻版本间绝大多数分块未变。electron-builder 打包时本就生成 `.exe.blockmap` 分块清单且已随 Release 资产上传，但没有任何客户端消费它；用户端体验上「改一行代码也要下载完整安装包」。
- 「更新到最新版」路径接入 `electron-updater`（pin `6.8.9`）做 blockmap 差量下载，原有全量下载 + SHA512SUMS 校验路径完整保留为回退：
