# 模块：手机远程

## 职责与非目标

**职责：** LAN / 中继远程、ChisaCode 配对、已配对后将浏览器 `mobile/web` SPA 与 Android 原生 Compose 聊天接到正在跑的 `dsh web`。Android 的协议、存储和界面均由 Kotlin 原生代码负责。
**入口已开放：** `REMOTE_FEATURE_ENABLED=true`，默认关闭配对；远程服务只在用户开启后启动。
**非目标：** 不把启动页仪器风或官方 CSS Modules 整树嵌进手机；不把 PTY、Browser、`writeFile`、`host.pickDirectory` 暴露给手机；保持 ChisaCode 认证和 E2EE wire 协议，不为 Git／文件画无效原生控件。

## 用户路径

见 [../flows/remote-pair.md](../flows/remote-pair.md)。契约以 [手机远程 Feature 卡](../../features/mobile-remote.md) 的 MUST 矩阵为准。

## 架构要点

- 配对与传输：vendored ChisaCode offer v2（兼容可选 `lan`、`iceServers` 与可空 `relay`）/ sticky / 端到端加密。短期二维码到期或已使用时自动补发；复制链接使用独立可撤销的长期凭证，不随二维码轮换失效，撤销不解除既有设备。成功握手的 `server_info.hostname` 作为可选 `computerName` 写入手机 sticky，供保存电脑行与已连接主机名称使用；旧 sticky 无此字段时显示「我的电脑」，不得展示内部 `serverId`。
  - **纯局域网模式（`remoteMode === 'lan'`，零外部服务器）**：桌面端不连 `ayase.cn`（`relayEnabled = false`），`mobile-web-server.js`（`:3180`，遵循 `remoteBindAddress`）同时分发静态 SPA 并桥接 `/ws` Upgrade 到 daemon loopback `/lan-ws` 专用 E2EE 入口（强制 Curve25519 E2EE + `requireDeviceAuth: true`，绝不暴露未认证 Express API）；客户端存在 `lan.endpoints` 时竞速直连（2500ms 超时），成功即 `lan` 模式，离线局域网无需等待外网中继即可扫码配对。
  - **公网模式（`remoteMode === 'relay'`，WebRTC P2P 优先 + Relay 兜底）**：QR 落地页为 `https://ayase.cn/dshd/`，先经 `ayase.cn:443` 的 `/ws` 建立 E2EE 并完成设备认证（初始 `relay` 模式），认证后自动在已认证 E2EE 通道内发起 WebRTC DataChannel（`dsh`，ordered）升级（Desktop Host 使用纯 JS `werift`，Web 使用浏览器原生 WebRTC，Android 使用 `stream-webrtc-android` 原生 WebRTC；二进制帧使用 `DSHU` 12B 头 + `RTCH` 8192B 分片与 `SequencedCiphertextReorderBuffer` 跨链重排）。升级成功后按 `getStats()` 权威判定 `lan | p2p | turn`，排空并关闭旧 Relay 数据 WS（`1000, "upgraded_to_webrtc"`），数据面直连不走中转；协商失败或超时无感保留 Relay WS 兜底。默认公共 STUN 为 Cloudflare / Google，支持三端配置可选自定义 STUN/TURN。
- 已配对 host：daemon 白名单 unary 转发 loopback `dsh web`（剥 Origin / sec-fetch，Host 钉 loopback）。当前 Gateway 审批从 `$events` waterfall 转换为手机审批帧，回复保留 clientId/eventId 经 `/api/$events/result` 返回；旧格式 rpcId 仍走原 `/api/respond`。
- Android 使用 `session.projections` 读取完整模型、权限及 Plan 投影；历史页不携带这些状态。原生 Files、MCP、技能、插件与账户设置使用已配对管理白名单和正式服务；密钥只写不读、配置带 revision、文件读取保留会话作用域。图片预览有 2 MiB 界限，OAuth 回调经 E2EE 送到 Host 的固定端点。具体方法与权限边界由 Feature 卡维护。
- 会话与工作区：`session.list` / `workspace.list` 是目录真相，`session.history` 供时间线；新会话走 `session.create`，目录浏览/创建/登记走 `host.listDirectory` / `host.createDirectory` / `workspace.create`。模型/思考走 `session.models` / `session.selectModel`，权限、Plan 和斜杠走 Typert `commands/execute`，不回退 ACP agents。
- 已配对 Git：daemon 回调 Electron `git.js`（`dshd-git-dispatch.js`），同一套 `workspace-authority.js`。不在 daemon 里再实现一套 git CLI。
- Git 用户路径：分支搜索/切换/远端跟踪、创建并检出分支、Commit/Push/PR 组合动作与 Publish 均走 `shell:git-*` 白名单；不是「创建分支请到电脑端」。修复已进入当前本地候选，构建通过不代替整轨行为验收。
- Web：`mobile/web` + `--dsw-alias-*` tokens。贴边直角侧栏直接呈现工作区分组会话，品牌使用同源鲸鱼娘头像和双色 `Wisle` 字标；22px 无外投影输入卡适配竖屏与软键盘。模型、思考、权限及附件来源跟随触发按钮展开菜单，优先向上并右对齐，视口、输入卡及键盘变化时重新定位；下钻在同一菜单切页，无居中模态遮罩。重命名、新会话选择与简短设置使用紧凑弹窗，长目录、搜索和复杂 Git 任务保留任务面。短面板与长任务复用 `ui/surfaces.js` 的头部/正文和焦点范围；`ui/navigation.js` 协调网页与原生返回。按钮忙碌反馈由 `ui/button-busy.js` 保留原内容占位，加载圈固定，完整短状态文案溢出时在按钮内部往返滚动，减弱动态时静止；纯图标控件保留图标语义，调用者负责禁用与恢复。文件、更改、MCP、技能、插件与会话用量使用正式 Host 服务（数据整理在 `host/desktop.js`、`host/projections.js`）；时间线的轮询合并在 `host/history.js`，行节点复用在 `ui/keyed-list.js`，待确认发送在 `conversation/outbox.js`。
- Android：`mobile/android` 的 Kotlin `protocol` 模块实现 offer、挑战凭据认证、中继/WebRTC 升级与 Wisle 云端空间 Gateway 连接（`CloudGatewayClient`、`WisleCloudDialogs`）；Compose 负责聊天、分页/增量历史、审批、工作区/会话/目录、Scheme 03 分组模型选择、`subagent.list` 子智能体切换与 `agentPreset.list` 预设创建、虚拟化 Git、Diff/Files 增强、统一 `NativeToast`、全屏 Edge-to-Edge 与自适应图标。加密存储按电脑/会话保留凭据与文字草稿（KeyStore 损坏时自动安全重置并提示），系统媒体请求校验归属与 EXIF 方向，Markwon 单例缓存池与共享图片 LruCache 降低内存与滚动分配，IME 返回先收键盘，前台恢复同步目录和连接；一次性 offer 不用于重连。
- Android 升级：包名保持稳定，已发布 0.3.10 / versionCode 4（旧 Web 覆盖升级基线）与 0.3.11 / versionCode 5（2026-10-28，`android-v0.3.11`）；当前候选版本为 **0.3.17 / versionCode 6**。不再打包 Web SPA，改为在 `:app:verifyWhaleUiAssets` / `:app:syncWhaleUiAssets` 门禁校验后仅打入离线 Whale UI 渲染资源（`viewer.html` 与 `echarts-core.js` 等）。唯一临时 WebView 在原 asset origin 的空白页读取旧 localStorage 后销毁，禁止网络，不执行 SPA 或协议，旧数据不删除。迁移完成前不写成功标记。同正式证书升级与迁移仍须在最终签名候选 APK 上验证。

## 实现入口

- `src/main/dshd-remote.js`、`dshd-daemon-runner.mjs`、`dshd-daemon-hooks.mjs`、`dshd-git-tunnel.js`、`mobile-web-server.js`、`remote-patch.js`
- `vendor/chisacode-remote/packages/{protocol,relay,server,client}/src/` 下的 `webrtc-signaling.ts`、`rtc-chunking.ts`、`rtc-leg.ts`、`lan-e2ee-transport.ts`、`webrtc-host.ts`、`daemon-client-adaptive-transport.ts`
- `src/shared/dshd-host-tunnel.js`、`src/main/dshd-git-dispatch.js`
- `mobile/web/app.js`、`mobile/web/app/connection-details.js`、`mobile/web/chisacode/{session,controller,entry}.js`、`mobile/web/native-bridge.js`、`mobile/web/host/`、`mobile/web/git/`
- `mobile/web/ui/navigation.js`、`mobile/web/ui/surfaces.js`；交互动效见 [motion 手机 inventory](../../motion.md#手机交互-inventory)
- `mobile/android/app/src/main/java/ai/deepseek/harness/mobile/` 下的 `DshViewModel.kt`、`webrtc/AndroidWebRtcPeerFactory.kt`、`ui/NativeChatScreen.kt`、`ui/NativeDrawer.kt`、`ui/NativeTimeline.kt`、`ui/NativeComposer.kt`、`ui/NativeModelPicker.kt`、`ui/NativeGitScreen.kt`、`ui/NativeToast.kt`、`ui/NativeHistory.kt`、`ui/NativeRemoteScreen.kt`、`ui/NativeSettingsScreen.kt`、`ui/WisleCloudDialogs.kt`、`NativeImagePicker.kt`、`LegacyStorageMigration.kt`；`mobile/android/protocol/src/main/kotlin/ai/deepseek/harness/mobile/remote/`（含 `RtcChunkCodec.kt`、`AdaptiveUpgradeController.kt`、`CloudGatewayClient.kt`、`WebRtcPeer.kt`、`TransportMode.kt`）；`mobile/android/app/build.gradle.kts`
- `tools/mobile-web-qa/server.mjs`（支持动态端口与 `/dshd/` 的本地 fixture）、`runtime-assets.mjs`（资源清单/审计）
- 全量启动内容搜索 overlay：`src/main/session-search-overlay.js`（`--patch`，产品契约见 desktop-launcher）
- [mobile/README.md](../../../mobile/README.md)

## 不变量

- 手机页是文档化例外：语义色一致，不挂官方插件树，不用 `--boot-*`。
- 配对后产品真相是桌面 `dsh web` 会话，不是 ACP `chisacode-home/agents`。
- `workspace.create` 的 id 在嵌套 `workspace` 视图里；活列表仍隐藏 blank，但当前打开的 blank 必须能当 `currentRow`，否则顶栏和抽屉会丢行。
- 不给 daemon 注入 `DSH_HOME`、不双写 `dsh-home`。
- Host / Git 白名单见 Feature 卡；白名单外拒绝转发。
- history 只存安全视图标记，不序列化凭证/草稿或在返回时重放写请求；迟到返回回调和附件结果必须仍属于当前请求/会话。
- Android 包名与 asset origin 保持稳定；生产覆盖升级必须核对同签名及递增 versionCode，不通过卸载、清数据或更换 debug 签名绕过验证。

## 安全边界（LAN 模式）

LAN 配对静态页使用 HTTP 3180，分发 `mobile/web` 应用文件并通过 `/ws` 1:1 桥接到 daemon loopback `/lan-ws` E2EE 入口；offer 留在 URL fragment，LAN 直连与公网 WebRTC/Relay 会话均强制使用 Curve25519 E2EE 与设备认证（`requireDeviceAuth: true`），绝不暴露未认证 Express API。中继传输默认 TLS，自定义中继的 TLS 由中继主机配置决定。HTTP 静态页本身没有 TLS，仍只适合可信网络；不可信网络使用 HTTPS 公网页或原生 Android 客户端。

- **监听范围**（`remoteBindAddress`）：全部网卡 / 仅本机 `127.0.0.1`（默认）/ 指定网卡 IPv4。仅本机不得转换成通配地址；配对 URL 使用 loopback、所选 NIC 或通配监听下的可达 LAN IP，快照与监听一致。
- **监听端口**（`remotePort`）：loopback daemon 端口，默认 6767；更改后重启 daemon，静态页仍用 3180。静态页监听范围不会开放无鉴权 daemon。
- **传输加密**：网关显示上述端到端加密、中继 TLS 和 LAN HTTP 边界，不提供未实现的自签 LAN TLS 按钮；旧 `remoteLanTls` 配置不改变当前 offer v2 链路。
- 静态页的无效 URL、Host 和百分号编码返回 400，不影响 Electron 主进程或后续正常请求。

## 门槛

- 以 [手机远程 Feature 卡](../../features/mobile-remote.md) 与 [实机全量用例](../../qa/mobile-remote-live-acceptance.md) 为准；改 UI 遵守 design-language 手机 / Android 例外段。
- 2026-09-06 本轮不继承旧 T3 Deferred 豁免。当前本地 APK 已构建且 JVM/资源审计通过，不等于 T1/T2/T3 实机 Pass。早期候选的 60/60 六尺寸受控 DOM 检查不认证最新修订，snap 状态也不是动效、软键盘或真机证据；最终源复测因 T3 Code preview 的 evaluate/snapshot/navigate 工具超时未完成，公网与物理设备未验收。详见[本轮证据](../../../tools/mobile-web-qa/results/2026-09-06-interaction/README.md)及[候选打包记录](../../../tools/mobile-web-qa/results/2026-09-06-interaction/packaging.md)。

## 延伸阅读

- [../superpowers/specs/2026-08-20-mobile-web-client-design.md](../../superpowers/ARCHIVE.md#2026-08-20-mobile-web-client-design)
- [../superpowers/specs/2026-08-23-mobile-android-client-design.md](../../superpowers/ARCHIVE.md#2026-08-23-mobile-android-client-design)
- [../superpowers/plans/2026-08-25-mobile-web-scan-android-parity.md](../../superpowers/ARCHIVE.md#2026-08-25-mobile-web-scan-android-parity)（Web 扫码 + 与 Android 对齐）
- [security-model.md](security-model.md)（安全模型/威胁模型一页，含 LAN 模式风险与 E2EE 边界）
