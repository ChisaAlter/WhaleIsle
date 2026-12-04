# 模块：Wisle Cloud 端云协同与混合执行

## 职责与非目标

**职责：** 为桌面端提供可选的 Wisle Cloud 登录运行时（官方云与自建服）、OS 密钥库隔离存储与 Fail-closed `.seal` 设备信任防线、出站 WSS 设备隧道、模式 A 短效 OAuth 凭据代理、本地可控反向代理、Capy 式 Worktree/Handoff/DevLoop 编译接力、Portable Session Bundle v1 迁移、内置插件 `vendor/dsh-cloud` 装配、`src/shared/cloud-multiplexer` 单侧栏混排，以及 `mobile/web`、`mobile/android` 经 `WSS /mobile/v2/ws` 直连云端 Space。  
**非目标：** 不强制登录（未登录保持纯本地 `dsh web` 100% 可用）；不在桌面渲染进程挂载远端 HTML/JS；不直接拷贝本机 `dsh-home` SQLite 数据库；不在本仓重复维护 `Wisle-Cloud/docs/protocol/` 的完整 REST/隧道/Bundle/网关协议表。

## 用户路径

- **账号与空间管理**：侧栏底部 `settings.launcher`、告警横幅 `settings.notice` 与「设置 → 账户」（`settings.section('account')`, `order: -10`）由 `vendor/dsh-cloud` 承载，支持切换「官方云 | 自建服务器」、管理官方账号下的联邦自建节点目录并一键经 `wisle` OIDC 直连或切回官方云、OAuth2 PKCE、自建服账密及 GitHub/Google/OIDC 第三方 OAuth 登录；登录态可切换 Space、查看账户余额与周期配额、订阅方案（`Free`/`Pro`/`Max`）、剩余算力分钟数（含 `1C/2G` 与 `2C/4G` 折合小时数）与并发沙箱上限、使用兑换码激活订阅、为当前 Space 配置云端沙箱规格（`1C/2G · 1x` / `2C/4G · 2x`），并管理设备六态与 `.seal` 信任策略或 30 天 `standing-grant`。DeepSeek 模型账号收束于「设置 → 提供方与模型」顶部（`ui-settings-account`）。
- **单侧栏混排与混合执行**：登录且本地代理就绪后，`dsh-cloud` 客户端通过 `src/shared/cloud-multiplexer` 接管 `window.__DSH_TRANSPORT__` 与 `window.__DSH_FILE_UPLOAD__`，并调用 `ctx.connection.reconnect()` 热切换；本机会话沿用原 ID，云端会话以 `cloud:<spaceId>:<id>` 混排展示，支持会话目标选择（本机 / 云端沙箱 / 云端·挂本机 Worktree）、`handoffToLocal` / `handoffToCloud` 与 Portable Session Bundle 导出导入。
- **移动端直连**：`mobile/web` 与 `mobile/android` 连接页并列展示「Wisle 云端空间（24/7 在线）」与「已保存的电脑 / 扫码配对」，支持多 Space 切换、第三方 OAuth 登录、账户余额/配额展示与会话 Bundle 迁移。

## 架构要点

### 1. 桌面主进程运行时（`src/main/cloud/`）

- **统一编排器与状态机**：`cloud-runtime.js`（协同 `cloud-phase2-ops.js`、`cloud-linked-servers.js` 与 `cloud-runtime-helpers.js`）整合会话、联邦节点目录（`cloud-linked-servers.json` 仅缓存非敏感元数据且登出即清）、设备、信任策略、OAuth PKCE、深链、设备隧道、模式 A 凭据代理、反向代理、账单订阅/兑换码、Space 沙箱规格（保留 `sandboxMachineSize`）与 Handoff，并通过 `cloud-ipc.js` 挂载 30 个 `shell:cloud-*` invoke 通道及状态事件到 `window.shell.cloud`（完整签名见 [`window.shell` 能力索引](../appendix/shell-api.md#wisle-cloud)）。
- **双凭据物理分离与 `.seal`**：
  - `session-store.js`：`cloud-session.json` 经 `safeStorage` 加密存储用户登录令牌，登出即删除；缺乏可用密钥库时 Fail-closed 拒写明文。
  - `device-store.js` + `device-store-codec.js`：`cloud-devices.json` / `cloud-device-ids.json` 按 `(serverOrigin, spaceId)` 持久化设备身份，实现 `unpaired | signed-out | foreign | online | offline | revoked(tombstone)` 六态机；`tombstone` 不可逆，换号触发 `foreign` 需确认清理。
  - `device-trust.js` + `trust-policy.js`：维护 `device-trust.json` 与伴生 `device-trust.json.seal`（`.next` → `.seal` → 原子重命名）；密钥库缺失或 `.seal` 校验异常一律回退 `enforce` 锁定；降级与最长 30 天 `standing-grant` 须经 `app-dialogs.js` 的 `presentNativeMessageBox` 原生确认（默认焦点在取消）。
- **OAuth2 PKCE、深链与出站隧道**：
  - `oauth-pkce.js` + `deep-link.js`：生成 RFC 7636 `S256` 挑战与抗重放 `state`，接收 `http://127.0.0.1:<port>/auth/callback` 或主包专属 `wisle://auth/callback`（冷启动 `argv`、`second-instance` 与预就绪 `open-url` 缓冲）；`isLauncherPackage()` 时绝不消费深链。
  - `tunnel-client.js` + `tunnel-dispatch.js`：主动出站连接 `WSS /api/v1/devices/tunnel`，处理 `tombstone`/`stopped(update-required)`，所有入站调用强制经 `device-trust` 三级门禁、`workspace-authority` 路径校验与 `redactAuditSecrets` 脱敏审计，在途任务接入 `task-protection.js:shellWork()`。
- **模式 A 代理、反向代理与本地迁移**：
  - `credential-broker.js`：向 `/api/v1/credentials/:id/access-token` 申领剩余有效期 `> 5 min` 的短期 `access_token` 供本地模型通道使用，严格剥离 `refreshToken` 避免触发 `pi-ai` 5 分钟本地刷新竞态；关闭云同步固定传 `revokeUpstream=false`。主进程内部控制通道（`src/main/desktop-install-control.js`）额外提供受 `DSH_DESKTOP_INSTALL_TOKEN` 保护的 `POST /desktop/cloud-credentials` 与 `POST /desktop/cloud-status`。
  - `cloud-proxy.js`：Loopback HTTP 反向代理 `/cloud-proxy/<spaceId>/*`，在主进程自动附加当前用户的 Wisle Bearer JWT 转发至云端，剥离敏感 Cookie/Authorization 回传头，防止向渲染层泄露明文令牌。
  - `handoff-snapshot.js` + `handoff-git.js` + `cloud-handoff.js`：使用独立临时索引将 `HEAD + index + worktree + untracked` 捕捉为隐藏 `refs/wisle/handoff/<snapshotId>` 增量 Packfile，在隔离 Worktree 还原编译而不触碰用户主工作树。
  - `src/main/cloud/portable-bundle.js`：实现本机 `dsh-home` 会话记录与 Portable Session Bundle v1 双向打包/校验导入（含 SHA-256 校验与路径防穿越，严禁拷贝 SQLite）。

### 2. 双后端多路复用与内置插件（`src/shared/cloud-multiplexer/` & `vendor/dsh-cloud/`）

- `src/shared/cloud-multiplexer/`（`index.js`、`id-routing.js`、`wire-rewriter.js`、`events-mux.js`、`workspace-aggregator.js`、`aggregators.js`、`transport-mux.js`、`upload-mux.js`、`stream-utils.js`）：聚合 `session/control`、`workspace/follow`、`sessionStatus/follow`、`remoteAccess/follow` 与 `$events` 五大流，将云端 `$events` 审批重写为 `cloud::` 前缀隔离路由并在单 Space 断连时局部隔离重连；与 `vendor/deepseek-harness/packages/client/connection` 的动态 `__DSH_TRANSPORT__` 委托配合，支持登录/切换 Space/登出时热重连切换。
- `src/main/dsh-cloud-desktop.js`：通过 `stageDesktopPluginRuntime` / `stageDesktopPluginRuntimeAsync` 装配 `vendor/dsh-cloud`，输出 `desktop-plugins/dsh-cloud/desktop-dsh-cloud.patch.yml` 经 `--patch` 挂载，不写用户 `cordis.patch.yml`。门禁登记于 `vendor/provenance.json`、`scripts/package-footprint-components.json` 与 `scripts/check-skip-compose-contract.js`。
- `vendor/dsh-cloud/`：
  - `lib/index.js`、`lib/cloud-credential-decorator.js`（当存在 `DSH_DESKTOP_INSTALL_URL` 与内部令牌时热装饰宿主 `credentials` 实现模式 A 注入，卸载还原）、`lib/remote-device-tools.js`（严格在 `WISLE_RUNNER_ISOLATED === '1'` 且控制 URL / `WISLE_SPACE_ID` 非空时才注册 `wisle_local_devices`、`wisle_local_exec`、`wisle_handoff_capture`、`wisle_handoff_restore`、`wisle_handoff_release`、`wisle_dev_loop_start`、`wisle_dev_loop_status`、`wisle_dev_loop_stop` 8 个工具，同步登记于 `src/shared/model-tool-effects.js`）。
  - `client-src/`（构建产出 `client/client.js`）：挂载 `settings.launcher`、`settings.notice`、`settings.section('account')`、`settings.models.provider-card.extras`、`sidebar.session.row.badge`、`conversation.hero.options`、`conversation.session.header.actions` 与 `multiplexer-boot.js`。

### 3. 移动端直连云端（`mobile/web/cloud/` & `mobile/android/`）

- **Mobile Web**：`mobile/web/cloud/`（`cloud-store.js`、`cloud-api.js`、`cloud-frames.js`、`cloud-panels.js`、`cloud-client.js`）与 `mobile/web/app/cloud-connect.js` 实现 `/api/v1/server-info`、账密/Token/第三方 OAuth 登录、`WSS /mobile/v2/ws` 鉴权（子协议或首帧 `mobile.auth`）、空间余额与周期配额展示以及会话 Bundle 导出/导入。
- **Mobile Android**：`mobile/android/protocol/.../remote/CloudGatewayClient.kt` 实现 `MobileSessionTransport`（`TransportMode.CLOUD`）及 `OkHttpCloudGatewayApi`（服务器探测、账密/Token、第三方 OAuth 供应商查询、账单配额摘要）；`DshViewModel.kt`、`ui/WisleCloudDialogs.kt` 与 `ui/NativeSettingsScreen.kt` 将 `wisle-account` 与 `account`（DeepSeek 账号）分离呈现，并在安全 `http/https` 校验下跳转外部浏览器完成第三方登录。

## 实现入口

- 主进程与共享多路复用：[`src/main/cloud/cloud-runtime.js`](../../../src/main/cloud/cloud-runtime.js)、[`src/main/dsh-cloud-desktop.js`](../../../src/main/dsh-cloud-desktop.js)、[`src/shared/cloud-multiplexer/index.js`](../../../src/shared/cloud-multiplexer/index.js)；模块分表见 [`src/main` 模块索引](../appendix/main-modules.md#wisle-cloud)
- 壳 API 与设置分区：[window.shell 能力索引](../appendix/shell-api.md#wisle-cloud)、[设置 section id](../appendix/settings-sections.md)
- 插件与移动端：[`vendor/dsh-cloud/package.json`](../../../vendor/dsh-cloud/package.json)、[`mobile/web/cloud/cloud-client.js`](../../../mobile/web/cloud/cloud-client.js)、[`mobile/web/app/cloud-connect.js`](../../../mobile/web/app/cloud-connect.js)、[`CloudGatewayClient.kt`](../../../mobile/android/protocol/src/main/kotlin/ai/deepseek/harness/mobile/remote/CloudGatewayClient.kt)、[`WisleCloudDialogs.kt`](../../../mobile/android/app/src/main/java/ai/deepseek/harness/mobile/ui/WisleCloudDialogs.kt)
- 协议规范（跨仓唯一真相源）：`Wisle-Cloud/docs/protocol/`

## 不变量与验证入口

- 行为契约与安全红线见 [Wisle Cloud Feature 卡](../../features/wisle-cloud.md)。
- 静态与单测验证入口见 Feature 卡 `Gates` 表及 [安全模型](security-model.md)。
