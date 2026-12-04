# Feature: Wisle Cloud 端云协同与混合执行

| Field | Value |
| --- | --- |
| **id** | `wisle-cloud` |
| **status** | `active` |
| **last verified** | 2026-12-04 — 联邦 2A 自建节点目录与桌面端一键直连切换（详测见对应门禁） |

## User paths

1. **零登录纯本地可用**：未登录 Wisle 账号时，桌面端直接打开工作区，`dsh web`、本地工具、工作区与 Git、内置终端、BYOK 模型连接与本地插件保持 100% 完整可用，不设强制登录门禁。
2. **双账号分离、联邦自建节点目录与第三方 OAuth 登录**：
   - 主窗口侧栏底部 `settings.launcher`、`settings.notice` 与 `settings.section('account')`（`order: -10`）由内置 `dsh-cloud` 插件接管，支持在「Wisle 官方云 | 自建服务器」间切换，并提供 OAuth2 PKCE（含 `wisle://auth/callback` 深链与 `127.0.0.1` 回环回调）、自建服账密登录，以及基于 `/api/v1/auth/providers` 与 `/api/v1/auth/external/:provider/start|callback` 的第三方 OAuth/OIDC（GitHub / Google / 通用 OIDC）登录；在官方云下可登记并管理最多 20 个联邦自建节点（一次性返回 `oidcClientSecret` 与 `.env` 配置片段且不落盘密钥），切换连接至自建节点后仍可在本地非敏感目录缓存（`cloud-linked-servers.json`，登出即清除）下查看节点目录并一键切回官方云或直连任意关联节点。
   - DeepSeek 模型账号从全球身份槽位剥离，收束至模型设置页顶部 `settings.models.header`（`ui-settings-account`），与 Wisle 主账号彻底解耦。
3. **单侧栏混排与热切换**：登录后，`dsh-cloud` 引导 `src/shared/cloud-multiplexer` 接管 `window.__DSH_TRANSPORT__` 与 `window.__DSH_FILE_UPLOAD__` 并调用 `connection.reconnect()` 热切换，将本机 `local` 会话与 `cloud:<spaceId>:<id>` 云端会话混排在单侧栏内；云端图片/附件走本地受控代理 `/cloud-proxy/<spaceId>/*`，登出即还原纯本机传输。新会话 Hero 工作区行经 `conversation.hero.options` 挂载统一的机器切换器（`HeroTargetSelector`），下拉菜单按「机器」分组提供：「云端」（`cloud-sandbox`，未登录时点击跳转设置 → 账户）、本机条目（展示 `window.shell.hostname` 与「此 PC」及右侧「打开文件夹…」内联入口直接唤起工作区目录选择器）以及「其他设备」二级子菜单（汇集云端其它在线/离线设备、已保存 SSH 机器及底部的「管理远程工作区…」入口）。
4. **Device Trust `.seal` 与 Capy 六态管理**：主进程将用户登录态（`cloud-session.json`）与设备长效凭据（`cloud-devices.json`，按 `(serverOrigin, spaceId)` 隔离）物理分离并以 OS 密钥库加密；本机出站连接 `WSS /api/v1/devices/tunnel` 维护 `unpaired | signed-out | foreign | online | offline | revoked(tombstone)` 六态，并由 `device-trust.json(.seal)` 守卫三级入站权限（`read-only` / `run` / `computer-use`）。
5. **模型凭据可控同步与模式 A 代理**：`settings.models.provider-card.extras` 为每条模型连接提供默认关闭的「同步到云端」开关；`settings.models.footer` 在模型设置页底部挂载统一的全局「Wisle 云模型路由」（`CloudModelRoutingFooter`）行，使用 `SettingsGroup` / `SettingsRow` / `SettingsSelect` 选择三级回退策略（「个人连接 > Space 共享 > 服务端默认」等）。开启云同步的 OAuth 凭据由本机装饰器通过 `/desktop/cloud-credentials` 向云端申请剩余有效期 `> 5 min` 的短期 `access_token`（严格剥离 `refreshToken`），关闭云同步仅清除云端密文（`revokeUpstream=false`），绝不吊销上游授权。
6. **Capy 式本地编译 Handoff 与 DevLoop**：云端对话可通过工作区操作条「在本地编译运行 / 同步到本地 Worktree」（`handoffToLocal`）与「接力到云端沙箱」（`handoffToCloud`），以及在隔离云端执行面（`WISLE_RUNNER_ISOLATED=1`）经 `wisle_local_devices` / `wisle_local_exec` / `wisle_handoff_*` / `wisle_dev_loop_*` 8 个工具驱动已授权本机靶机在独立 Worktree 编译运行，不污染用户主工作树。
7. **Portable Session Bundle v1 双向迁移**：在桌面端或 `mobile/web` 可通过 `exportSessionToCloud` / `importSessionFromCloud` 将本机或云端会话打包为结构化 Bundle v1（`manifest.json` 逻辑仓库映射 + 压缩事件日志 + SHA-256 去重附件）迁移至云端 Space 或还原为独立可读会话，禁止直接拷贝 SQLite 数据库文件。
8. **订阅配额、兑换码与移动端直连**：桌面端与移动端均可查看账户钱包余额、周期配额及订阅方案（`Free` 含 0 分钟云端沙箱算力以防滥用，纯本地与自建服保持 100% 免费；`Pro` 18,000 分钟 / 1 并发；`Max` 45,000 分钟 / 3 并发），支持兑换码激活（`redeemSubscriptionCode`）与按工作空间切换云端沙箱规格（`s_1c2g` 1C/2G · 1x 与 `m_2c4g` 2C/4G · 2x，由 Space Owner/Admin 及团队 Space 拥有者订阅权限控制）；在订阅 `remainingComputeMinutes > 0` 时即使钱包余额为 `$0` 仍可启动与运行云端沙箱，超出套餐包含分钟数后的超额用量自动回落扣减钱包余额；当后端开启 `subscriptionEnforce` 开关时（`official` 模式默认开启），钱包写接口（`/api/v1/billing/topup`、`/api/v1/billing/usage`、`/api/v1/billing/quota`）仅对管理员开放（普通用户返回 `403 AUTH_FORBIDDEN`）；余额、算力分钟或方案限额不足时云端 Fail-Closed 返回 HTTP `402 QUOTA_EXCEEDED` / `402 SUBSCRIPTION_REQUIRED` / `403 PLAN_LIMIT_EXCEEDED`。`mobile/web` SPA 与 `mobile/android` 原生客户端在保留既有 ChisaCode E2EE 电脑连接的同时，经 `WSS /mobile/v2/ws`（Bearer JWT）直连云端 Space、切换多 Space、查看订阅/账单配额、兑换订阅码与切换沙箱规格。

## Invariants

- **协议单一真相源（防膨胀边界）**：REST `/api/v1/*` 契约、设备隧道原语字段、Portable Session Bundle Schema、Cloud Mobile Gateway v2 帧规范与 Cloud Confirmation 协议以 `Wisle-Cloud/docs/protocol/`（`rest-api-v1.md`、`device-tunnel-v1.md`、`portable-session-bundle-v1.md`、`mobile-gateway-v1.md`、`cloud-confirmation-v1.md`）为唯一真相源，本仓文档不重复拷贝协议全表。
- **Trusted Local Renderer**：桌面渲染进程永不直接挂载或执行 `Wisle-Cloud` / 自建服返回的 HTML/JS，所有云端会话经多路复用器与 `/cloud-proxy/<spaceId>/*` 数据代理呈现；单 Space 断连只清理该 Space 增量与带 `cloud::` 前缀的 `$events` 映射，严禁触发本机 `connection/reset`。
- **Fail-closed `.seal` 与原生确认**：缺少 OS 密钥库或 `.seal` 缺失、解密失败、摘要篡改、模式冲突时一律锁定 `enforce` 并禁止降级或签发 `standing-grant`；信任降级与最长 30 天 `standing-grant` 必须经主进程 `presentNativeMessageBox`（默认焦点在取消）确认；`computer-use` 禁止走 `standing-grant`；所有本机路径与编译任务纳入 `workspace-authority` 与 `task-protection.shellWork()`。
- **`wisle://` 协议边界**：`wisle://` 深链注册仅限 Wisle 主包，严禁污染 `Wisle Launcher`（`src/launcher/` / `electron-builder.launcher.yml`）；非 `wisle://` 或含路径穿越/控制符 URL 一律丢弃。
- **零静默密钥读取与零上游误吊销**：严禁静默扫描 `~/.claude` / `~/.codex` 等本机密钥；模式 A 响应与 `/desktop/cloud-credentials` 严格剥离 `refreshToken`；关闭云同步固定传 `revokeUpstream: false`。
- **云端执行面与移动端安全边界**：`dsh-cloud` 远端工具仅在 `WISLE_RUNNER_ISOLATED=1` 且控制 URL/Space ID 完备时注册，纯本地 `dsh web` 零激活；移动端 Web/Android 绝不将 JWT 放入 WebSocket 查询串，Android 跳转外部第三方登录严格限制 `http://` / `https://` 协议。
- **联邦节点目录并发与账号隔离**：`cloud-linked-servers` 的列表查询与增改轮换删除操作按入队时的会话快照（`serverOrigin + accessToken + userId`）串行执行；字段参数校验先于登录态与队列入队执行，在出队发送前与成功响应落缓存前复核同一会话快照（不主动中断已在途的 HTTP 请求，不一致时以 `CLOUD_SESSION_CHANGED` 拒绝），登出清缓存通过 epoch 防止在途响应回写。

## Allowed touch

- `src/main/cloud/**`、`src/main/dsh-cloud-desktop.js`、`src/main/desktop-install-control.js`、`src/shared/cloud-multiplexer/**`、`src/shared/ipc-contract.js`、`src/preload/index.js` — 主进程云运行时、双后端混排、模式 A 宿主桥与 IPC 契约。
- `vendor/dsh-cloud/**` — 内置云端桌面插件与云端执行面工具（遵循 `vendor/provenance.json` 与 `scripts/package-footprint-components.json`）。
- `vendor/deepseek-harness/packages/client/{connection,ui-settings-account,ui-settings-models}/` — 动态传输代理、DeepSeek 模型账号解耦与扩展槽（受 `src/shared/harness-desktop-forks-wave5.js` 差异锁保护）。
- `mobile/web/cloud/**`、`mobile/web/app/{cloud-connect,connect,connection-details,settings,sheets}.js`、`mobile/android/protocol/.../remote/CloudGatewayClient.kt`、`mobile/android/app/.../{DshViewModel.kt,ui/WisleCloudDialogs.kt,ui/NativeSettingsScreen.kt}` — 移动端直连云网关、第三方登录、配额展示与 Bundle 迁移。
- 本卡、`docs/features/README.md`、`docs/handbook/modules/wisle-cloud.md` 及相关手册附录。

## Do not touch

- `src/launcher/**` 与 `electron-builder.launcher.yml`（禁止注册 `wisle://` 或混入主包协议）。
- 未授权直接读取 `~/.dsh` 或跨端拷贝 `dsh-home` SQLite 数据库文件。
- 未经授权将任意远端网页脚本挂入持有 `window.shell` 的桌面渲染器。

## Gates

| Kind | What |
| --- | --- |
| Automated | `node --test src/main/cloud/*.test.js src/main/dsh-cloud-desktop.test.js src/main/desktop-install-control.test.js src/main/model-tool-effects.test.js src/shared/cloud-multiplexer/*.test.js src/shared/ipc-contract.test.js src/preload/shell-api.test.js src/shared/harness-desktop-forks.test.js vendor/dsh-cloud/tests/*.test.* mobile/web/**/*.test.js` |
| Static & Docs | `npm run docs:check`、`npm run check:guards`、`npm run check:vendor`、`npm run typecheck`、`npm run lint`、`node scripts/check-skip-compose-contract.js` |
| Android | `mobile/android`: `./gradlew.bat :protocol:test :app:testDebugUnitTest --no-daemon --console=plain` |
| Cross-repo (`Wisle-Cloud`) | `C:\AI\Wisle-Cloud`: `npm run typecheck && npm test`（覆盖 Docker 沙箱、PG 迁移、Billing 402、External OAuth、Bundle v1、Device Tunnel、Mobile Gateway） |

## Sources

- Decision: [Wisle 云端能力、双账号解耦与混合执行正式架构](../decisions/proposed/2026-12-01-wisle-cloud-architecture.md)
- Handbook: [Wisle Cloud 端云协同模块手册](../handbook/modules/wisle-cloud.md)
- Protocol truth (`Wisle-Cloud`): `Wisle-Cloud/docs/protocol/{rest-api-v1,device-tunnel-v1,portable-session-bundle-v1,mobile-gateway-v1,cloud-confirmation-v1}.md`
- Implementation entries: [cloud-runtime.js](../../src/main/cloud/cloud-runtime.js)、[dsh-cloud-desktop.js](../../src/main/dsh-cloud-desktop.js)、[cloud-multiplexer/index.js](../../src/shared/cloud-multiplexer/index.js)、[vendor/dsh-cloud/package.json](../../vendor/dsh-cloud/package.json)、[mobile/web/cloud/cloud-client.js](../../mobile/web/cloud/cloud-client.js)
