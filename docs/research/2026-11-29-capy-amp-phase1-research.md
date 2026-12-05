# Capy 与 AmpCode 实测调研及 WhaleIsle 端云架构校准报告

日期：2026-11-29

本文汇总对本机 `Capy.exe`（v0.10.0 实机只读 CDP 采样与 `app.asar` 静态拆解，对照 v0.9.2 源码）与 `Amp.exe`（v0.456.45880.0 及官方文档）的实测结论，作为 WhaleIsle「自有账号 + 独立轻量云端（路线 B）」第一期闭环的工程依据。对应架构裁定见 [历史架构裁定快照 (cdabbf2d0a0)](https://github.com/ChisaAlter/WhaleIsle/blob/cdabbf2d0a0/docs/decisions/proposed/2026-11-29-whaleisle-cloud-route-b.md)。

## 一、核心工程边界对比

| 维度 | Capy（v0.10.0 实测 + v0.9.2 源码） | Amp / AmpCode（v0.456 实测 + 官方文档） | WhaleIsle 第一期校准设计 |
| :--- | :--- | :--- | :--- |
| **未登录边界** | 强制登录门禁。未登录重定向至 `/welcome`，桌面端不含离线推理引擎。 | 强制登录门禁。主窗口托管远程站点，未登录时 `amp-executor.exe` 返回 `not_logged_in`。 | **保留零登录纯本地可用**。未登录继续直连本机 `dsh web` 离线可用；登录后解锁官方云或自建 `WhaleIsle-Cloud`。 |
| **登录协议流** | 主进程直连 Clerk Native FAPI（滚动 `clientJwt`），经 `capy://app/` 协议回调。 | 系统浏览器登录 + 自定义协议或 `127.0.0.1` 回调，CLI 使用 `sgamp_` 令牌。 | 系统浏览器 OAuth2 PKCE（`whaleisle://auth/callback` 或 loopback），自建服同时支持账密与 GitHub 登录。 |
| **Agent Loop 位置** | 100% 在云端。即使选中本机电脑，推理与编排均在服务端，本机仅作出站 WSS 工具隧道。 | 100% 在云端。本机 `amp-executor.exe` 仅通过出站连接执行工具原语。 | **按会话模式分流**。`local` 会话跑本机 `dsh web`；`cloud` 会话与云端常驻 Bot 跑 `WhaleIsle-Cloud`，通过 WSS 隧道按需调本机。 |
| **主账号与模型凭据** | 严格分家。左下角与 `/settings/profile`、`/settings/org/billing` 管身份与机时；`/settings/models` 管 BYOK 与订阅。 | 三层分家。`/settings` 与 `/settings/billing` 管账号算力；`/settings/model-selector` 选模型；`/settings/model-routing` 管优先级。 | **主账号外露、模型收束**。底栏与 `设置 -> 账户` 归鲸屿账号；`DeepSeek 账号` 与各家 Key/订阅统一收进 `设置 -> 提供方与模型`，支持按连接开启云同步。 |
| **凭据与封条机制** | `session-credential.json`（登出即删）与 `device-credentials.json`（登出保留，跨号标 `foreign`）分文件保存；0.10.0 引入 `device-trust.json.seal` 校验。 | 本机凭据与 Runner 状态分存，工作区按目录白名单授权。 | 物理分离 `cloud-session.json` 与 `cloud-devices.json`，主进程落地 DPAPI 加密封条 `device-trust.json.seal`，高危降级弹系统原生确认框。 |

## 二、Capy（v0.10.0 / v0.9.2）关键实证细节

1. **双凭据物理隔离**
   - `session-credential.json` 使用 Electron `safeStorage.encryptString`（Windows DPAPI）保存会话令牌，退出登录时立即删除。
   - `device-credentials.json` 按组织独立保存 `{ userId, deviceId, ciphertext }`。退出登录时只断开隧道并标记 `signed-out`，同账号重登免重配；切换为其他账号登录时标记 `foreign`，须用户在界面确认后才替换为 `{ tombstone }`。
2. **`device-trust.json.seal` 与三级隧道门禁**
   - `device-trust.json` 记录策略模式 `mode`（`"off" | "observe" | "enforce"`）与授信链；伴生 `device-trust.json.seal` 将 `{ mode, digest: sha256_base64url(JSON) }` 经 `safeStorage.encryptString` 加密落盘，写入采用 `.next` 临时文件、更新 `.seal`、原子重命名三步顺序。
   - 启动或读取时只要 `.seal` 缺失、解密失败、摘要不一致或 `mode` 冲突，立即丢弃授信配置并强制回退 `enforce` 模式。
   - 入站操作分为三级：免弹窗只读浏览白名单（`drive_status`、`folder_browse`、只读 `git`）、`run`（命令、文件写改、Git 写操作、PTY）与 `computer-use`（桌面截图、录屏、键鼠）。
   - 降低保护级别或向常驻 Captain 签发 30 天 `standing-grant` 时，主进程强制弹出原生 `dialog.showMessageBox`（默认焦点在取消按钮），渲染层与云端均无法静默放行。
3. **模型凭据探测边界**
   - 本地扫描仅调用 `claude auth status --json` 与 `codex login status` 读取枚举状态打标签，不静默读取或上传本地密钥文件；所有云端凭据均经用户显式操作提交，并在账单中拆分为平台计费与用户自带密钥两部分。

## 三、AmpCode（v0.456）关键实证细节

1. **双进程架构**：`Amp.exe`（Rust + WebView2）以子进程加 stdio NDJSON 管道拉起 `amp-executor.exe`，由后者主动向云端发起出站连接注册本机 Runner，并向页面注入 `dataset.ampWindowsRunnerId` 识别当前机器。
2. **模型选择与路由解耦**：`model-selector` 管交互偏好与子角色模型；`model-routing` 管凭据扣费顺序（个人连接 > 工作区连接 > 平台兜底），支持开关彻底阻断平台兜底计费。
3. **无沙箱协调者模式**：`Puck` 与 `Spaces` 作为纯云端协调者运行，自身不绑定重型虚拟机，按需唤醒子线程或通过持久化 Webhook 触发任务。

## 四、对 WhaleIsle 的直接工程结论

1. 不模仿 Capy/Amp 的未登录强门禁，保住 WhaleIsle 断网纯本地 `dsh web` 开箱即用体验。
2. 采用路线 B 新建独立轻量化 `WhaleIsle-Cloud` 服务端，支持单文件 SQLite 零配置自托管与 PostgreSQL 官方云部署，避免与历史单体服务耦合。
3. 模型连接提供每项独立的「同步到云端」开关（默认关闭）；当轮换式 OAuth 账号（如 DeepSeek 账号）开启云同步后，由 `WhaleIsle-Cloud` 担任唯一刷新权威，消除本机与云端并发抢刷 Refresh Token 导致的掉线问题。
