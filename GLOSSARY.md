# Wisle 产品领域

这些术语区分用户目标、执行过程、账户身份与端云协同边界。Project 下一版目标见 [简化与 Super Agent 设计](docs/superpowers/specs/2026-11-13-project-superagent-redesign.md)（当前开发方向）；[旧设计归档](docs/superpowers/ARCHIVE.md#2026-10-08-project-product-redesign) 保留为历史参考。端云架构决策见 [Wisle 云端架构决策](docs/decisions/proposed/2026-12-01-wisle-cloud-architecture.md)。

## 项目与执行（Project & Workstream）

**工作区（Workspace）**：
用户登记的本地目录及其文件访问范围。普通会话和 Project 可以使用同一目录。
_Avoid_: 把工作区当成一轮任务

**项目（Project）**：
围绕一个本地目录保留主对话、用户要求、持续工作和成果的长期工作空间。归档表示收纳，一次执行结束不决定项目永久完成。
_Avoid_: 任务板，单次执行

**要求（Request）**：
用户希望完成的一个目标及其有效约束、完成条件和后续补充。一个要求可以涉及多项工作，也可以在交付后继续修订。
_Avoid_: 把每句话都视为新要求，把最后一句话等同于全部授权

**工作（Workstream）**：
为满足用户要求而持续推进的一件事。它可以承接多轮修订，历史成果不会因继续工作而消失。
_Avoid_: 成员的一次启动，整个项目

**成员报告（Member report）**：
执行成员对本次工作给出的结论、成果、验证和遗留事项。它描述成员工作，不自动代表整个用户目标已经满足。
_Avoid_: 最终交付，独立验收

**交付（Delivery）**：
主对话针对一个要求版本交给用户的结果，说明满足了什么、依据和成果是什么、仍缺少什么。交付可以完整或部分完成，不等同于后台已经空闲。
_Avoid_: 读过报告，进度通知，进程退出

**成果适用性（Applicability）**：
一份成果对当前要求和前置依据是否仍然适用。后续依据变化不改写它曾经取得的结果，但可能使它需要重新评估。
_Avoid_: 把历史完成等同于当前有效

## 账户与端云协同（Account & Cloud）

**鲸屿账号（Wisle Account）**：
用户在 Wisle 官方云或自建 `Wisle-Cloud` 服务器上的主身份（经主包 `wisle://` 协议回调或自建服登录，不污染 `Wisle Launcher`），承载跨端会话、常驻 Bot、配对设备与云同步凭据归属；入口固定在侧栏底栏（`settings.launcher` / `settings.notice`）与 `设置 -> 账户`（`settings.section('account')`）。未登录鲸屿账号时桌面端保持纯本地 `dsh web` 完整可用。
_Avoid_: 与模型推理供应商账号（如 DeepSeek 账号）混为一谈

**模型连接与 DeepSeek 账号（Model Connection & DeepSeek Account）**：
供 Agent 推理调用的模型凭据（各家 API Key、DeepSeek 账号、第三方 OAuth 订阅与 HTTP MCP OAuth），统一收束在 `设置 -> 提供方与模型`（`ui-settings-models`）管理，未登录时仍常驻可见，不充当桌面应用主身份。
_Avoid_: 把模型供应商登录态当作鲸屿云端身份

**空间（Space）**：
云端资源（会话、常驻 Bot、云同步凭据、配对设备、代码沙箱）的隔离与归属容器。单人用户默认拥有 `personal` 空间，所有执行记录显式分离 `execution_owner_id` 与 `actor_user_id`，供后续小团队共享空间平滑演进；云端执行面按 Space 独立容器/MicroVM（官方云）或独立 OS 子进程（自建服）隔离运行。
_Avoid_: 把云端资源散挂在裸 `user_id` 下导致多人协作重构，或在控制面单 Node 进程内多租户混跑

**本地模式 / 云端模式（Local Mode / Cloud Mode）**：
按会话或常驻 Bot 选择的运行宿主归属。`local` 会话的 Agent Loop 跑在本机 `dsh web`（支持完全离线）；`cloud` 会话（路由 ID `cloud:<spaceId>:<id>`）与云端常驻 Bot 的 Agent Loop 跑在 `Wisle-Cloud`，即使关闭本机桌面窗口仍可持续运行。
_Avoid_: 同一会话在本地宿主与云端宿主之间双写分叉，或让 `dsh-whale`/`dsh-im` 在本机与云端双活冲突

**凭据云同步（Credential Cloud Sync）**：
用户在某条模型连接或 HTTP MCP 上显式开启的跨端托管开关（默认关闭，位于 `kind: 'list'` 扩展槽）。开启后由 `Wisle-Cloud` AES-256-GCM 密文托管且永不回传明文；轮换式 OAuth 模型账号开启云同步后由 `Wisle-Cloud` DB 互斥/租约锁担任唯一刷新权威，本机经模式 A 云代理 `CredentialProvider` 装饰器按需拉取剩余有效期 `> 5 min` 的短期 `access_token`（避开 `pi-ai` 5 分钟本地刷新崩溃）；关闭同步与本机移除均不自动吊销上游令牌。
_Avoid_: 静默扫描上传本机密钥文件、本机与云端并发抢刷同一轮换令牌，或把退同步误等同于吊销上游授权

**设备隧道（Device Tunnel）**：
桌面端主动向 `Wisle-Cloud` 建立的持久出站 WSS 通道，供云端会话或常驻 Bot 在授权范围内访问本机工作区与工具。设备令牌按 Capy 六态状态机（`unpaired` / `active` / `signed-out` / `foreign` / `revoked` / `tombstone`）存放在 `cloud-devices.json`，与用户登录会话 `cloud-session.json` 物理隔离。
_Avoid_: 要求本机暴露公网入站端口，或退出账号时误删本机设备配对记录

**本机信任封条（Device Trust Seal）**：
桌面主进程使用系统密钥库（`safeStorage` / DPAPI）对 `device-trust.json` 生成的防篡改校验文件（`device-trust.json.seal`）。系统无可用密钥库时严禁明文回退，校验失败或缺失即 Fail-closed 锁定 `enforce` 模式；入站按 `read-only` / `run` / `computer-use` 三级门禁受 `workspace-authority` 约束，降低保护等级或签发长期 `standing-grant` 必须经系统原生 `presentNativeMessageBox` 弹窗确认。
_Avoid_: 无条件信任云端下发的权限位、无密钥库时回退明文落盘，或由渲染层自弹可控遮罩替代原生确认框

**执行靶机与本地编译移交（Execution Target & Local Build Handoff）**：
云端会话或沙箱将本机已授权工作区作为执行靶机的三种混合协同形态：云脑本机靶机（云端推理经设备隧道直驱本机运行）、云沙箱 ⇄ 本机 Worktree 无损快照移交编译（经 `handoff_capture/probe/restore/release` 与 `worktree_*` 在隔离 Worktree 编译验证而不污染当前 `HEAD` 与主工作树）以及云沙箱实时镜像本机构建（经 `dev_loop_start/stop/status` 与 `ports` 维持增量同步与构建回流），并纳入 `task-protection.shellWork()` 退出保护。
_Avoid_: 把整套本机重型编译工具链强搬上云端，或直接向用户当前主工作树与 `HEAD` 覆盖写入云端中间产物

**双后端混排多路复用（Dual-Backend Session Multiplexing）**：
在永不加载远端 HTML/JS 的 Trusted Local Renderer 内，通过 `window.__DSH_TRANSPORT__` 与 `__DSH_FILE_UPLOAD__` 注入双后端多路复用器，按 `cloud:<spaceId>:<id>` 路由表合并本机 `dsh web` 与远端 `Wisle-Cloud` 的五大聚合流（`session/control`、`workspace/follow`、`sessionStatus/follow`、`remoteAccess/follow`、`$events`），保持云端断连不触发本机 `connection/reset`、以 `cloud::` 前缀精确路由 `$events/result` 审批、经 `/cloud-proxy/<spaceId>/*` 代理远端资源，并按会话归属受 `.seal` 保护切换右栏 `shell:*` 原生能力的端云聚合架构。
_Avoid_: 让桌面主窗加载远端网页脚本导致 RCE 暴露，或让云端断连连带重置本机宿主状态
