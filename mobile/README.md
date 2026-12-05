# 手机远程

中文 · 扫桌面 **远程** 弹窗里的二维码。浏览器运行 `mobile/web` SPA；Android 使用 Kotlin 协议客户端与 Jetpack Compose 原生界面，扫码、聊天、工作区、Git、设置与媒体选择均由原生代码负责。它们都不是官方四栏 `dsh web`。

**0.3.0 发布范围：** 默认交付 Windows x64 桌面安装包，不发布 Android APK。本文是源码能力说明，Web 第二客户端与 Android 未纳入本次实机放行范围，不能据此视为手机全流程验收通过。见仓库内的[中文发布说明](../.github/release-notes.md)和[英文发布说明](../.github/release-notes.en.md)。

**后续交互改造（2026-09-06，本地候选已构建，验收未完成）：** 上述发布范围保留为历史记录，不豁免本轮 T1 公网 Web、适用 T2 LAN 与 T3 Android 验收。当前修订的 debug APK 已构建，JVM 测试与源码资源审计通过，但不能记为真机 Pass。历史规则卡快照见 [cdabbf2d0a0 feature card](https://github.com/ChisaAlter/WhaleIsle/blob/cdabbf2d0a0/docs/features/mobile-remote.md)（现行行为以 `mobile/web`、`mobile/android` 源码与测试为准），候选身份见[打包记录](../tools/mobile-web-qa/results/2026-09-06-interaction/packaging.md)。

**浏览器证据边界：** 早期候选的 60/60 受控 DOM 检查覆盖六种尺寸，动画 snap 状态只证明当时的 DOM/几何，不是动效时序或真机证据。之后源码已修改，最终源复测因 T3 Code preview 的 evaluate/snapshot/navigate 工具超时未完成，**不得宣称最新修订 60/60 Pass**；公网与物理设备也未验收。详见[本轮证据](../tools/mobile-web-qa/results/2026-09-06-interaction/README.md)。

## Web

1. 手动开启桌面远程。未配置时默认「服务器」，「局域网」可手动选择；已保存的模式和地址保持不变。页面地址以桌面生成的配对链接为准，offer 内的中继端点只承载 dshd WebSocket，不是 SPA 页面。
2. 用系统相机扫码，或在 SPA 内用 `BarcodeDetector` + `getUserMedia` 扫码/粘贴完整 `#offer=` URL。
3. SPA 解析 offer v2 后创建浏览器版 `DaemonClient`，通过中继与桌面 daemon 端到端加密通信。首次配对取得的 `deviceSecret` 保存在该 SPA origin 的 localStorage；没有 hash 的后续启动会 sticky 重连。
4. 配对后是桌面 `dsh web` 的同协议第二客户端：daemon 白名单 host 隧道转发 `session.list` / `workspace.list` / `session.history` / `session.prompt` / `session.cancel`，审批走 `respond` → `POST /api/respond`。新会话走 `session.create`，支持已有工作区、无工作目录，以及 `host.listDirectory` / `host.createDirectory` / `workspace.create` 浏览和登记目录；不是 ACP `fetchAgents` / `createAgent`。
5. 模型与思考档走 `session.models` / `session.selectModel`；权限、Plan 与斜杠命令走 Typert `commands/execute`，不能作为聊天文本发送。草稿、附件与异步结果保留设备/会话归属。
6. Git 走 daemon 隧道 `shell:git-*` 到桌面 Electron Git dispatch，不是 ACP checkout/file RPC。支持 Init、分支搜索/切换/跟踪、**创建并检出分支**、Commit/Push/PR 组合动作、Pull、Publish 与 View PR；具体白名单与恢复边界见 [dshd-git-dispatch.js](../src/main/dshd-git-dispatch.js)。文件（`workspaceFiles.*`，按会话作用域只读预览）、更改（`git-diff`）、MCP（启停/重连/测试/删除）、技能（详情/调用开关/删除）与插件（启停）走与 Android 相同的正式 Host 服务；读取失败显示原因，不画假列表。MCP/技能的新增编辑与插件安装目前只在电脑端和 Android 提供；打开电脑路径与受限设置不开放。
   - 时间线：运行中的轮询只取最新 6 条消息并与已加载历史按 seq 合并（断档时回退整页），用户向上加载的旧消息不会被刷新丢弃；页面隐藏时暂停轮询。行节点按 id + 内容签名复用；离开底部时显示「回到最新」及新消息提示。发送带稳定 `requestId`（确认丢失后重试不会重复），立即显示待确认气泡；回复进行中按手机偏好排到下一轮或转入当前回复。`session.projections` 提供待发送队列（编辑/删除/转入当前回复）、会话用量、权限、Plan 与模型；历史中仅带附件引用的图片经 `session.attachment` 按需读取。
7. 侧栏贴边直角，使用桌面 Wisle 头像与双色字标，直接显示工作区分组目录；输入卡以 22px 圆角、细边和无外投影适配竖屏与软键盘。权限、模型、思考及附件来源用跟随触发按钮的锚定菜单，菜单随窗口和软键盘可视区域变化避让；重命名、新会话选择和简短设置用紧凑弹窗，目录浏览和复杂 Git 表单保留长任务面。屏幕返回、浏览器返回共用网页导航决策；视觉令牌以 `src/shared/dsh-webui-tokens.css` 与 `mobile/web/tokens.css`、`mobile/web/app.css` 源码及回归测试为准。
8. 开发测试：`node --test "mobile/web/**/*.test.js"`；构建资源与 QA 服务测试：`node --test tools/mobile-web-qa/server.test.mjs tools/mobile-web-qa/runtime-assets.test.mjs`。命令从仓库根目录执行。

应用内扫码的降级（如实呈现，不 vendor 第三方解码库）：

- LAN `http://192.168.x.x:3180` 不是 secure context，取不到相机——按钮不渲染，提示用系统相机扫码或粘贴链接。应用内扫码只在安全 origin（例如 Android asset origin）可用。
- iOS Safari / Firefox 没有 `BarcodeDetector`——同样降级为粘贴。
- 相机权限被拒（`NotAllowedError`）→ 权限说明屏，指引浏览器站点设置，可改用粘贴。
- 扫到异 origin 的配对码 → `location.replace` 整页跳转到二维码里的本机 SPA 地址，token 留在 `#offer=`，不进查询串。

中继能看到连接元数据，但会话内容由 daemon/client 密钥端到端加密。服务器模式使用应用配置的默认地址或用户显式保存的地址；不要把任意公共服务当成可信替代端点。

## Android

工程在 `mobile/android/`（包名 `ai.deepseek.harness.mobile`，minSdk 26，compileSdk/targetSdk 36，当前候选 `0.3.17` / `versionCode 6`）。历史模块说明见 [cdabbf2d0a0 快照](https://github.com/ChisaAlter/WhaleIsle/blob/cdabbf2d0a0/docs/handbook/modules/mobile-remote.md#架构要点)，构建和发布工具统一读取 `app/build.gradle.kts` 的版本。CameraX 扫码、粘贴与系统 VIEW handoff 解析同一条 offer v2 URL；也可在入口登录 Wisle 账号直连云端 Workspace Gateway。

Kotlin `protocol` 模块以 OkHttp WebSocket、TweetNaCl Java 的 Curve25519 / XSalsa20-Poly1305、HMAC-SHA256 实现现有桌面 wire 协议与云端网关，校验消息认证、salt、序号与非本地环境 HTTPS/WSS 约束；`AndroidWebRtcPeerFactory` 串行化 JNI 生命周期并用单帧上限与 DataChannel 水位防抖保障直连稳定。首次配对保存设备凭据，后续连接用新挑战证明，不重放一次性 token；凭据 KeyStore 损坏时自动重置并通知。

Android 主界面固定竖屏。Compose 提供全屏 Edge-to-Edge 与自适应图标、统一顶部 `NativeToast`、可分组折叠抽屉（隐藏子智能体主列表并在父会话展示计数徽章）、Markdown 缓存与删除线/任务列表渲染、Scheme 03 分组模型选择与内联思考档位、按需 `agentPreset.list` 与 `subagent.list`、虚拟化 Git 操作及一键跳 Diff、Files 面包屑/行号/一键复制及路径插入聊天，以及完整的 MCP/技能/插件/电脑设置与 DeepSeek 账户管理。APK 构建包含 `:app:verifyWhaleUiAssets` 门禁，确保 Whale UI 离线渲染资源随包同步打入。

原生 Markdown 支持表格、单/双美元数学公式，表格与代码块分别水平滚动，正文自然换行；保持明暗主题和文字选择。侧栏话题比目录轻缩进，固定状态槽显示运行转圈或审批提醒，底部有独立「设置」入口。完整设置提供搜索、电脑配对/切换/移除、外观和消息字号、思考过程与工具详情、Enter 发送、运行中排队或发送到当前回复、当前会话模型/权限/Plan、归档和会话 token 用量。阅读与发送偏好仅存手机；模型选择显式不修改电脑默认模型。待发队列有数据才展示，可编辑非空纯文本、移除，或在当前回复进行时转入；含附件不允许只编辑文字，失败不先清空本地列表。

连接页在软键盘显示时让出品牌区，将“连接”固定在可滚动内容之外。首次扫码/粘贴及手动从入口重连保持在连接页，等待认证、目录和所选会话历史及控制项全部就绪后才进入聊天；进度、中文错误提示、重试和取消都在连接页处理。启动自动重连在对应已保存电脑或云空间行内显示「连接中…」，超时或失败只在该行后提示「连接不上」（或授权/登录失效状态）而不弹出全局红框，用户仍可直接扫码、粘贴、登录或重连；移除电脑或退出云账号会一并清除残留错误提示。取消或首连失败不会自动连接旧电脑，也不会移除已保存配对和草稿。已有聊天的同电脑断线恢复继续保留任务和草稿。

系统状态栏与导航栏使用透明背景，由根布局在安全区 padding 外绘制当前主题底色；两类系统图标随应用浅色/深色或跟随系统的结果一同切换。API 29+ 关闭系统额外的导航栏对比遮罩，兼容 Android 15+ 强制 edge-to-edge；内容仍使用现有 safeDrawing/IME insets。系统栏回归可构建 `:app:assembleDebugAndroidTest`，在指定测试设备安装应用与测试 APK 后运行 `adb -s <serial> shell am instrument -w -e systemBars true ai.deepseek.harness.mobile.test/ai.deepseek.harness.mobile.NativeUpgradeInstrumentation`；该入口检查浅色/深色的系统栏 Window 属性并恢复原外观设置，不执行旧数据迁移测试。还需分别检查浅色/深色横竖屏的三键按钮与状态栏图标截图，Android 15+ 另查手势导航；JVM 测试不能代替这些设备操作。

APK 不内嵌 SPA、JavaScript bundle 或 WebView 传输桥。覆盖升级首次启动时，唯一临时 WebView 只在原稳定 asset origin 的空白页读取旧 localStorage 凭据和文字草稿，禁用网络后迁移至原生加密存储，随后销毁；不运行旧 SPA、不清除旧数据。迁移失败显示错误，不标记成功。

```text
cd mobile/android/protocol/test-support
npm ci --ignore-scripts
node build.mjs
cd ../..
./gradlew :protocol:test :app:testDebugUnitTest
./gradlew :app:assembleDebug
```

需要 Java 17 和 Android SDK。协议互通测试调用仓库 vendored JavaScript NaCl/加密通道作为独立桌面端观察器，因此开发测试还需要 Node 与 `protocol/test-support` 的锁定依赖；观察器从 vendored relay 源码独立构建，不要求安装整套桌面开发依赖，Android 构建及运行不依赖 Node。JVM 测试覆盖配对解析、真实 WebSocket 加密互通、错误凭据/重放/篡改、历史分页、草稿与迟到附件归属、数据迁移；它们不代替真机操作。

锚定菜单的 Compose 运行时回归使用独立的显式 runner：先运行 `./gradlew :app:assembleDebug :app:assembleDebugAndroidTest -PdshTestRunner=ai.deepseek.harness.mobile.NativeAnchoredMenuInstrumentation`，安装生成的 debug 与 androidTest APK 后，再运行 `adb -s <测试设备> shell am instrument -w -r ai.deepseek.harness.mobile.test/ai.deepseek.harness.mobile.NativeAnchoredMenuInstrumentation`。测试仅在 debug 空白 Activity 注入本地聊天状态，不读配对存储或连接网络；覆盖紧凑/普通输入区切换后的菜单实时位置、权限选择、返回键及可见触发按钮的焦点恢复。它直接改变可用高度模拟 IME 收起后的约束变化，并用键盘输入模式检查按钮焦点，不代替系统键盘或真机验收。默认的存储迁移与系统栏 instrumentation 独立保留。

正式 APK 使用独立 `android-v<版本>` 标签，由 [Release Android](../.github/workflows/release-android.yml) 手动构建和发布到 GitHub/CNB，发布不会替换桌面 latest。签名从 Actions secrets 注入，证书指纹在 `android-release.json` 中公开，私钥不进仓库。工作分支 `publish=false` 可仅验证；main `publish=true` 会在 JVM、lint、正式 APK 签名与模拟器启动检查后发布。

覆盖升级必须同签名且 versionCode 递增；使用 `adb install -r` 保留数据。历史 debug APK 与首次正式签名不同，不能据此声称可直接覆盖升级；不通过卸载或清数据伪造升级通过。模拟器检查不等于真机相机、扫码配对和公网 AI 对话验收，实际验证范围和未测项在 PR 和 Android 发布说明中如实记录。
