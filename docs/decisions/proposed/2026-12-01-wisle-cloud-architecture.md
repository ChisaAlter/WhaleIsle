# Decision: Wisle 云端能力、双账号解耦与混合执行正式架构

Status: proposed
Date: 2026-12-01
Supersedes: [2026-11-29-whaleisle-cloud-route-b.md](2026-11-29-whaleisle-cloud-route-b.md)

## Problem

在 [2026-11-29-whaleisle-cloud-route-b.md](2026-11-29-whaleisle-cloud-route-b.md) 确立「独立轻量云端 + 保留纯本地模式 + 双账号分离 + `.seal` 防线」基本方向后，随着桌面混排传输、OAuth 刷新机制、云端多租户沙箱、本地编译移交、移动端云网关以及内置插件上云的细化落地，仍有九项关键架构边界与历史命名需要正式定案：

1. **品牌与协议命名冲突**：产品正式名称已收束为 `Wisle`，原提案中的 `WhaleIsle-Cloud` 与 `whaleisle://` 与现有产品标识不一致，且需要明确协议注册与 `Wisle Launcher` 之间的隔离边界。
2. **双账号 UI 与行为迁移细节缺失**：`vendor/deepseek-harness/packages/client/ui-settings-account/` 不仅占据 `settings.launcher`、`settings.notice` 与 `settings.section('account')`，还在 `AccountMenu.tsx` 内承载 `<SignInDialog>`、过期/需登录提示与余额刷新，并与 `src/main/app-account.js` 各自触发 `openExternal`；同时 `ui-settings-models` 在未登录时会隐藏 `deepseek-account` 行，且 `settings.models.provider-card` 是按 `settingsNs` 单占的 `keyed` 槽位，直接挂入云同步控件会发生槽位冲突。
3. **本机与云端单侧栏混排缺乏隔离边界**：如果为了呈现云端会话而直接加载服务端返回的 HTML/JS，会把远端脚本注入拥有 `window.shell` 的桌面渲染端引发 RCE 风险；同时本机 `dsh web` 与远端云端共用的五大聚合流、`$events` 交互审批、文件上传、附件代理与右栏 `shell:*` 面板需要无冲突路由与局部断连隔离。
4. **OAuth 模型凭据本地 5 分钟刷新崩溃**：`llm-pi-ai`（`auth.ts`）将 OAuth `grant` 交由 `pi-ai` 在本地 `modify()` 锁内托管，一旦本地持有 `refresh_token` 或看到过期窗口临近（`<= 5 min`），就会触发本地刷新，与云端并发抢刷轮换式 Refresh Token 或因缺锁崩溃；此外「关闭同步/本机移除」必须与「吊销上游授权」解耦，HTTP MCP 的 OAuth 亦需纳入统一托管模型。
5. **云端执行面隔离与本地编译移交缺失**：若在云端控制面同一 Node 进程内多租户运行 Cordis 插件与会话，会互相污染全局状态与文件系统；同时需要补齐完整的 GitHub App 代码沙箱及 Capy 式「云端对话 + 本地编译运行」三种执行形态。
6. **本机信任防线的强 Fail-closed 与退出保护闭环**：`device-trust.json(.seal)` 在无 Keychain 场景若允许回退明文将形同虚设；低权限降级与长期授权必须走原生系统确认框，隧道路径与本地编译回路必须纳入 `workspace-authority` 与 `task-protection.shellWork()`。
7. **移动端一期直连云端、跨端会话迁移及内置插件双活风险**：移动端需确定如何直连云端而不推翻原有协议栈；跨端同步不能依赖直接拷贝 SQLite 库文件；`dsh-whale` 与 `dsh-im` 上云必须从架构上彻底消除本机/云端双活写冲突与父目录配置泄漏。

## Decision

本决策正式取代 [2026-11-29-whaleisle-cloud-route-b.md](2026-11-29-whaleisle-cloud-route-b.md)，确立 Wisle 端云协同与混合执行的完整正式架构：

### 1. 统一命名与零登录纯本地可用红线

- **统一命名**：独立轻量云端仓库与服务端统一命名为 **`Wisle-Cloud`**（TypeScript + Hono + 原生 WebSocket + Drizzle ORM，支持零外部依赖的单文件 SQLite 自托管与多租户 PostgreSQL 官方云部署）；自定义深链与 OAuth 回调协议统一命名为 **`wisle://`**（如 `wisle://auth/callback`）。
- **零登录纯本地 `dsh web` 完整可用红线**：Wisle 坚决拒绝模仿 Capy / Amp 的强制登录门禁。未登录鲸屿账号（Wisle Account）时，桌面端启动直达工作区，本机 `dsh web`、离线对话、本地工具、工作区与 Git、内置终端、BYOK 模型连接与本地插件保持 100% 完整可用；仅当用户显式登录 `Wisle-Cloud`（官方云或自建服务器）后，才按 Space 激活云端会话、凭据云同步、设备隧道与云端执行能力。

### 2. 双账号精细解耦与槽位重构

坚持「鲸屿账号管平台主身份、模型连接与 DeepSeek 账号收束进模型设置」原则，并对上游前端与桌面主进程完成精细剥离：

- **`ui-settings-account` 职责剥离与状态迁移**：
  - 撤除 `ui-settings-account` 对 `settings.launcher`（侧栏底栏菜单）、`settings.notice`（侧栏底栏通知区）及 `settings.section('account')`（原账户设置分区）的占用，将上述全局身份槽位完整让渡给鲸屿账号模块（内置 `Wisle 官方云 | 自建服务器` 服务器切换器）。
  - 将原先隐藏在 `AccountMenu.tsx` 中的 `<SignInDialog>` 登录弹窗、会话过期提示（`deepseek-account/session-expired`）、模型需登录提示（`deepseek-account/model-sign-in-required`）以及设置打开/充值返回后的账户资料与余额刷新（`refreshAccount`）能力，完整迁移至 `ui-settings-models` 的 `DeepSeek 账号` 行与卡片内，使 DeepSeek 模型账号在解耦后仍保留完整闭环交互。
  - **收口双端 `openExternal`**：统一收敛 `ui-settings-account` 渲染侧（`shell?.openExternal`）与桌面主进程 `src/main/app-account.js`（`openExternalHttp`）在 `waiting-browser` 阶段重复调起外部浏览器的双轨实现，确保每次登录尝试由单一权威路径按 `attempt.id` 幂等拉起系统浏览器。
- **`ui-settings-models` 常驻可见与列表扩展槽**：
  - 解除 `ui-settings-models/src/client/store.ts` 中对 `deepseek-account` 行的条件隐藏过滤，使未登录状态下的 `DeepSeek 账号` 与其他模型提供方同样常驻显示于 `设置 -> 提供方与模型` 供用户随时授权或管理；同时将输入区右下角 `ui-model-selection` 中的「账号」标签统一更名为「DeepSeek 账号」。
  - 在 `ui-settings-models/src/client/slot-contract.ts` 与 `ModelsSection.tsx` 中新增 `kind: 'list'` 的云同步扩展槽（挂载在每条模型连接卡片操作区），与既有按 `settingsNs` 单占的 `kind: 'keyed'` 槽位 `settings.models.provider-card` 彻底解耦，杜绝插件/宿主扩展在同一命名空间下的单占覆盖冲突。

### 3. 单侧栏混排本机与云端会话（Trusted Local Renderer + 双后端多路复用）

桌面主窗口必须在单一左侧栏内无缝混排本机 `local` 会话与多个云端 Space 的 `cloud` 会话，同时守住渲染端安全与状态隔离边界：

- **Trusted Local Renderer 安全边界（永不加载远端 HTML/JS 防 RCE）**：桌面主窗口与受信任前端页始终只加载随安装包校验交付的本地静态前端产物；**严禁**将 `Wisle-Cloud` 或任意自建服务器返回的 HTML/JS 注入或挂载到拥有 `window.shell` / preload 桥的渲染上下文中，从架构上阻断远端页面篡改引发的桌面 RCE 风险。
- **双后端多路复用器（`__DSH_TRANSPORT__` & `__DSH_FILE_UPLOAD__`）**：
  - 在宿主预加载/壳层注入统一的双后端多路复用器，接管 `window.__DSH_TRANSPORT__`（`rpc` / `fetch` / `openStream` / `createWebSocket`）与 `window.__DSH_FILE_UPLOAD__`（`fetch`），向上层 React 插件生态暴露单套透明的 `ctx.remote` 与 `ctx.connection` 接口。
  - **路由表与 ID 命名空间**：本机会话沿用原生会话 ID；云端会话统一以 **`cloud:<spaceId>:<id>`** 编码进入多路复用路由表，所有会话 RPC、历史流、控制与文件上传按前缀精确分发至本机 `dsh web` 或对应的 `Wisle-Cloud` Space 端点，彻底消除 ID 碰撞。
  - **5 大聚合流合并**：多路复用器在前端视图之下将本机宿主与已连接云端 Space 的五大全局/聚合流合并投影为统一视图：
    1. `session/control`（会话目录与控制态快照/增量）；
    2. `workspace/follow`（工作区列表与分组映射）；
    3. `sessionStatus/follow`（跨会话已读/未读状态）；
    4. `remoteAccess/follow`（资源访问与操作权限投影）；
    5. `$events`（应用转发事件与交互式审批总线）。
  - **`$events` 局部断连隔离与 `cloud::` `eventId` 路由**：任意云端 Space 的连接丢失、认证失效或流中断，只清理/标记该 Space 所属会话与远端聚合增量并局部重连，**严禁**向宿主广播本机物理连接层的 `connection/reset`（避免连带清空本机正在进行的会话、缓存与流订阅）。来自云端的 scoped waterfall 审批事件（如 `approval/request`、`user-questions/request`）统一注入带 **`cloud::`** 前缀的 `eventId` 并绑定来源 Space / `clientId` 映射，用户作答后经 `$events/result` 精确路由回原云端 Space，不与本机审批混线。
  - **跨端资源代理 `/cloud-proxy/<spaceId>/*`**：云端会话产生的图片、附件或安全预览资产统一通过本地受控代理 `/cloud-proxy/<spaceId>/*` 经已鉴权云连接获取，保留同源加载安全策略并按 `spaceId` 隔离访问边界。
  - **右栏 `shell:*` 按会话归属受 `.seal` 保护切换**：右侧工作区文件、Git 标题栏、终端 PTY 等依赖 `window.shell`（`shell:*`）的能力严格绑定当前激活会话的宿主归属：激活 `local` 会话时直连本机工作区；激活 `cloud:<spaceId>:<id>` 会话时，仅当该 Space 已配对当前电脑且通过主进程 `device-trust.json(.seal)` 与三级门禁校验后，才允许通过受控隧道/靶机工作区接通本机 `shell:*` 视图，未配对或 `.seal` 校验失败一律 Fail-closed 隔离。

### 4. 模型凭据可控云同步与模式 A 单点 OAuth 刷新

- **默认关闭，永不静默扫本地密钥**：每条模型连接的「同步到云端」开关（经上述 `kind: 'list'` 扩展槽渲染）默认关闭；**严禁**静默扫描、读取或上传本机 `~/.claude`、`~/.codex` 等第三方目录或本机环境变量中的明文密钥（仅允许通过只读状态命令识别已登录标签）。
- **AES-256-GCM 零明文保险箱与三级模型路由**：用户显式开启同步后，凭据经 HTTPS 提交至 `Wisle-Cloud`，服务端使用独立主密钥以 AES-256-GCM 加密存储，任何读取或列表接口**永不回传** API Key 原文或 OAuth `refresh_token`。云端推理按「个人连接 > Space 共享连接 > 服务端默认额度」三级优先级解析（可显式关闭服务端默认额度）。
- **模式 A（云代理 `CredentialProvider` 装饰器）防 `pi-ai` 5 分钟本地刷新崩溃**：
  - 针对带轮换式 Refresh Token 的 OAuth 模型凭据（如 `llm-pi-ai` 托管的第三方订阅账号与 DeepSeek 账号），开启云同步后本机不再保留与轮换 `refresh_token`，而是通过云同步 **`CredentialProvider` 装饰器**接管 `readRecord()` 等读取路径：按需向 `Wisle-Cloud`（`/api/v1/credentials/:id/access-token`）申请短期 **`access_token`（剩余有效期严格 `> 5 min`）**，从源头避免触发 `pi-ai` 在本地检测到过期窗口不足 5 分钟时尝试自刷而导致的崩溃或并发抢刷。
  - **`Wisle-Cloud` DB 互斥/租约锁唯一刷新**：云端是已同步 OAuth 凭据的唯一刷新权威，在数据库层以**互斥/租约锁（DB Mutex / Lease Lock）**保障同一凭据在任意并发请求下仅执行一次上游刷新与密文轮换，其余并发调用等待锁释放后共享最新有效 `access_token`。
- **彻底分离「取消同步 / 本机移除」与「吊销上游令牌」**：关闭「同步到云端」开关（仅物理擦除 `Wisle-Cloud` 密文保险箱记录并撤回本地云代理绑定）以及在本机「移除连接」（仅清理本地记录），均**不**触发上游 OAuth 提供方的令牌吊销；仅当用户显式点击「退出该模型账号 / 吊销上游授权」时才向发行方提交吊销请求，避免单端退同步导致其他端已授权会话集体掉线。
- **统一 HTTP MCP 云端 OAuth**：`Streamable HTTP` 类型的 MCP 服务（`mcp-client`）采用相同的云端 OAuth 授权与加密托管流程：授权获得的凭据由 `Wisle-Cloud` 统一加密落库与单点续期，支持跨桌面端与云端 Space 安全共享 HTTP MCP 工具能力。

### 5. 完整云端代码开发沙箱与 Capy 式「云端对话 + 本地编译运行」

- **控制面与执行面强分离（严禁单 Node 进程多租户）**：`Wisle-Cloud` 控制面只负责鉴权、Space/设备/凭据管理、账本存储与协议路由；Agent Loop 与工具执行必须在完全隔离的执行面运行，**严禁**在控制面同一个 Node.js 进程内为多个 Space 或租户混跑 Cordis 插件树。
  - **官方云模式**：严格遵循 **1 个活跃 Space / 沙箱 = 1 个独立容器或 MicroVM**，绑定持久块存储卷（Block Volume），支持空闲自动休眠快照与请求到达时秒级唤醒恢复状态。
  - **自建服务器模式**：按 Space 为每个活跃空间拉起**独立的操作系统级子进程（per-Space OS subprocess）**并分配隔离家目录与运行环境，兼顾单机零容器部署体验与租户边界隔离。
- **代码仓库与前端复用**：云端代码沙箱通过 **GitHub App** 完成仓库克隆、分支操作与 PR 创建，避免向沙箱注入用户个人高权限长效 PAT；云端运行时直接复用上游 `@deepseek-ai/dsh-web-frontend` 静态前端包与 `--public-url` / `--trusted-host` 机制承载 Web 访问能力（桌面端仍严格经多路复用通道对接而非内嵌远端脚本）。
- **Capy 式「云端对话 + 本地编译运行」三种协同形态**：
  1. **云脑本机靶机（Cloud Brain, Local Target）**：推理循环与对话账本运行在 `Wisle-Cloud`，通过出站 WSS 设备隧道将本机已授权工作区作为执行靶机，直接驱动本机文件编辑、Git 与本地 PTY 执行测试（受 `.seal` 与 `workspace-authority` 约束）。
  2. **云沙箱 ⇄ 本机 Worktree 无损快照移交编译**：当重计算与多轮推理在云端代码沙箱完成后，无需把重型编译链（如 Windows SDK、Xcode、Android Gradle、本地原生依赖）搬上云端；桌面端与云端通过独立 Git Worktree 原语（`worktree_ensure/list/archive/restore/delete`）与无损移交原语（**`handoff_capture` / `handoff_probe` / `handoff_restore` / `handoff_release`**）将云端沙箱的工作区增量（含基线 Commit、暂存/未跟踪变更快照）校验后还原至本机独立 Worktree 中编译运行——**全程不污染用户主工作树的 `HEAD` 与未提交修改**，验证结束后通过 `handoff_release` 清理临时移交状态。
  3. **云沙箱同步镜像本机构建（`dev_loop_*`）**：针对高频编码-编译-热重载回路，云沙箱通过 **`dev_loop_start` / `dev_loop_status` / `dev_loop_stop`** 与本地设备建立增量镜像同步及端口映射（`ports`），将云端修改实时镜像至本机靶机目录触发增量构建，并把本机编译诊断与端口服务回馈给云端 Agent。

### 6. 本机安全防线与 `wisle://` 协议注册边界

- **双凭据物理分离与 Capy 六态设备状态机**：
  - `userData/cloud-session.json`（OS 密钥库加密）：保存当前用户的云端登录会话令牌，退出登录立即删除；
  - `userData/cloud-devices.json`（OS 密钥库加密）：按 `(serverOrigin, spaceId)` 持久化存储本机设备身份与持久设备令牌，完整实现 **Capy 六态状态机**：`unpaired`（未配对）、`active`（已激活运行）、`signed-out`（登出仅断开隧道而保留配对，同号重登无感恢复）、`foreign`（换号登录时标为异号设备，须用户显式确认清理或接管）、`revoked` / `tombstone`（服务端或本机明确吊销后落墓碑记录，永久禁止静默重连）。
- **Fail-closed `device-trust.json(.seal)`（无 Keychain 禁明文回退）**：
  - 主进程使用 `device-trust.json` 维护设备信任模式（`enforce | observe | off`）及授权链，伴生 `device-trust.json.seal` 经 `safeStorage.encryptString` 加密保存 `{ mode, digest }` 并按 `.next` → `.seal` → 原子重命名顺序提交。
  - **无 Keychain 禁明文回退**：如果当前系统缺少可用密钥库（Keychain / DPAPI 不可用），或 `.seal` 缺失、解密失败、摘要篡改与 `mode` 冲突，主进程一律 **Fail-closed** 锁定为 `enforce`（高危动作全部拒绝或拦截），**严禁**降级为明文持久化。
- **三级入站门禁与原生系统弹窗**：
  - 隧道入站按风险划分为 **`read-only`**（免弹窗只读浏览与只读 Git）、**`run`**（文件写改、命令、Git 写操作、Worktree/Handoff/DevLoop、PTY）与 **`computer-use`**（桌面截图与键鼠操控）；
  - 凡降低保护模式（如 `enforce` 降为 `observe`/`off`）或向云端常驻 Bot 签发 30 天无人值守 `standing-grant` 时，必须经过主进程 **`presentNativeMessageBox`**（`src/main/app-dialogs.js`，系统原生对话框且默认焦点在取消）显式确认，渲染层与云端均无权静默放行。
- **本机路径与退出保护接入**：
  - 所有经隧道或 Handoff/Worktree 触达本机文件系统的路径必须经 `src/main/workspace-authority.js`（`resolveAuthorizedCwd` / `resolveInside`）完成真实路径与 `.git` 隔离校验；
  - 本机承载的活跃设备隧道调用、`handoff` / `dev_loop` 编译回路须纳入 `src/main/task-protection.js` 的 **`shellWork()`** 检查清单，防止应用在退出、重启或安装更新时直接强杀正在执行的本机任务。
- **`wisle://` 协议注册边界**：`wisle://` 自定义协议的操作系统注册（`setAsDefaultProtocolClient` 与主安装包注册表）**仅限 Wisle 主包**，**严禁**在 `Wisle Launcher`（`src/launcher/`）中注册或争抢 `wisle://`，保持启动器与主应用身份及卸载体系的严格隔离。

### 7. 一期移动端直连云端（Cloud Mobile Gateway）

- 浏览器端 `mobile/web` 与原生 Android 端 `mobile/android` 在保留原有本机 LAN / WebRTC P2P / 中继 E2EE 直连桌面能力的同时，一期正式接入 `Wisle-Cloud` 的 **Cloud Mobile Gateway**（`WSS /mobile/v2/ws`）。
- 手机端使用 **Wisle Bearer JWT** 完成云网关鉴权后，传输帧协议**直接复用 ChisaCode v2 的 `host` / `git` / `mux` 帧语义**直连用户所选云端 Space（含该 Space 关联的云端会话、代码沙箱及已绑定的本机靶机投影），复用现有手机端对话状态机、时间线折叠与 Git 视图，避免维护第二套异构移动端协议。

### 8. 跨端数据同步与 `dsh-whale` / `dsh-im` 上云根治

- **Portable Session Bundle 替代 SQLite 拷库**：跨端（桌面 ↔ 云端 ↔ 其他设备）同步或导出会话历史时，**彻底禁止**直接复制、同步或拼接底层 SQLite 数据库文件；统一采用结构化的 **Portable Session Bundle** 归档规范（`manifest.json` 使用逻辑 `repo` / `branch` / `space` 映射替代脆弱的本机绝对 `cwd` + `events.jsonl.zstd` 事件日志 + 基于 SHA-256 去重的附件清单），从数据结构层消除跨端 schema 差异与绝对路径失效。
- **白名单配置同步**：仅同步与机器环境解耦的白名单配置——包括通用 Settings、用户 Rules、Skills 清单及 HTTP MCP 配置（含云端 OAuth 授权绑定）；本机私有路径、明文凭据与本地工具链配置不同步。
- **并行推进 `dsh-whale` 与 `dsh-im` 上云根治**：
  - **环境与配置根隔离**：云端执行面以 `DSH_CLOUD_ISOLATED_HOME=1` 强制锁定独立家目录，严禁在缺省配置或降级时回退读取父目录 `config.json`；
  - **鲸鱼娘常驻会话单活**：`dsh-whale` 明确 `hosted-in-cloud` 归属状态机，一旦鲸鱼娘托管上云即在架构上阻断本机与云端同时运行写入同一人格记忆；
  - **IM 渠道多端防越权**：`dsh-im` 引入严格的会话与轮次归属守卫（如 `isNonOwnerImTurn` 永不越权放行，无可用 model provider 时严格 Fail-Closed），从协议与状态机层面根治双活冲突与未授权触发，绝不使用临时开关或手动回退方案。

### 9. 双仓防膨胀边界

严格遵守 [维护说明](../../maintenance/README.md#双仓协同与文档防膨胀边界)：本仓 ADR、术语表与后续功能卡只记录架构裁定、本机状态机、多路复用边界及 `.seal` 信任策略；端云完整 `/api/v1/*` REST 契约、设备隧道原语字段表、Portable Session Bundle Schema、Cloud Mobile Gateway v2 帧规范与 Cloud Confirmation 协议以 **`Wisle-Cloud/docs/protocol/`** 为唯一真相源，不在本仓重复拷贝协议全表。

## Alternatives considered

- **维持早期路线 B 提案（未细化渲染层隔离、OAuth 模式 A、Worktree/Handoff 与 Mobile Gateway）**：会导致渲染侧 RCE 隐患、`pi-ai` 5 分钟本地刷新崩溃、多租户单进程污染以及移动端与 `dsh-whale`/`dsh-im` 双活缺陷在施工期反复返工，拒绝。
- **让桌面 Electron 直接加载云端 Web 页面（类似 Amp 托管远程站点）**：一旦自建服或远端前端被篡改，拥有 `window.shell` 能力的桌面渲染端将直接暴露 RCE 风险，且破坏纯本地离线启动体验，拒绝。
- **云端直接拷贝同步本机 `dsh-home` SQLite 数据库与本地 OAuth `refresh_token`**：会导致数据库锁死/schema 撕裂、绝对路径 `cwd` 失效以及双端并发抢刷作废轮换令牌，拒绝。
- **在控制面单 Node.js 进程内通过上下文切换多租户托管 Cordis 插件**：无法隔离全局状态、环境变量与原生崩溃半径，存在跨 Space 越权与稳定性灾难风险，拒绝。
- **在无 Keychain 时回退明文落盘或跳过 `.seal` 校验的降级方案**：会直接击穿本机安全防线与多租户隔离前提，拒绝。

## Consequences

- **端云分仓并进、契约单源收敛**：桌面端（`ui-settings-account`/`ui-settings-models` 解耦、双后端多路复用、`cloud-session.json` / `cloud-devices.json` / `.seal` 防线、`handoff_*` / `dev_loop_*` 本地工作区靶机、`dsh-whale`/`dsh-im` 上云隔离）与 `Wisle-Cloud`（5 大服务端模块 + `Wisle-Cloud/docs/protocol/` 5 份权威协议文档）可按统一契约并行研发与独立验证。
- **渲染器与本地控制面安全基线显著抬高**：Trusted Local Renderer 配合 Fail-closed `.seal`、`presentNativeMessageBox`、`workspace-authority` 与 `task-protection.shellWork()`，使本机在配对云端后仍保持与纯本地模式一致的最小权限与防篡改能力。
- **后续文档演进约束**：各模块落地后，长期用户行为契约需按实际实现同步更新至 [功能资料](../../features/README.md) 与 [产品手册](../../handbook/README.md)，本 ADR 作为架构裁定依据保留决策上下文。
