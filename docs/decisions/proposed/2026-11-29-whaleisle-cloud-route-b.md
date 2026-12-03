# Decision: WhaleIsle 端云架构路线 B、双账号解耦与本机信任模型

Status: superseded by [2026-12-01-wisle-cloud-architecture.md](2026-12-01-wisle-cloud-architecture.md)
Date: 2026-11-29

## Problem

WhaleIsle 需要补齐自有账号体系、端云双模会话与常驻 Bot、跨设备模型凭据同步及自托管服务器支持，体验对标 Capy 与 AmpCode（实测依据见 [调研报告](../../research/2026-11-29-capy-amp-phase1-research.md)）。当前存在四项核心架构约束需要提前拍板：

1. 桌面端现有账号入口直接绑定 DeepSeek 官方模型账号（`ui-settings-account` 占据侧栏底栏与 `account` 设置分区），若直接叠加鲸屿平台账号会导致双重身份混淆。
2. 若在历史单体仓库 `ChisaBot` 上直接改造后端，需要背负 60 余个既有业务模块与旧网关兼容负担，个人用户自建部署成本过高。
3. 用户希望模型凭据（API Key 与 OAuth 订阅账号）可按需开启云同步并在任意设备使用；但轮换式 OAuth Refresh Token 若在本机与云端各自刷新，会互相顶掉令牌导致频繁掉线。
4. 本机配对云端后，一旦云端凭据泄露或 `userData` 配置文件被本地恶意脚本篡改，不能允许静默越权执行命令或操控桌面。

## Decision

1. **采用路线 B，新建独立轻量化服务端 `WhaleIsle-Cloud`**
   - 保持本仓库（`WhaleIsle`）作为唯一桌面端母体，新建平级独立仓库 `WhaleIsle-Cloud`（TypeScript + Hono + 原生 WebSocket + Drizzle ORM）。
   - 默认支持单文件 SQLite 实现零外部依赖自托管，同时兼容 PostgreSQL 驱动供官方云多租户部署使用。
   - 第一期收敛为 5 个职责清晰的核心模块：`identity`（用户与个人默认 `Space`，分离 `execution_owner_id` 与 `actor_user_id` 为 10 人小团队预留边界）、`auth`（`GET /api/v1/server-info`、OAuth2 PKCE 与自建服登录）、`credentials`（云同步加密保险箱与模型路由）、`devices`（持久设备登记与出站 WSS 隧道）、`runtime`（云端 DSH 宿主与 SSE 事件账本）。

2. **保留零登录纯本地模式，按会话归属一刀切分推理循环**
   - 未登录用户启动直达工作区，纯本地对话与功能零退化。
   - `local` 会话与本地 Bot 完全运行在本机 `dsh web`；`cloud` 会话与云端常驻 Bot 完全运行在 `WhaleIsle-Cloud`，关掉桌面端窗口后云端继续完成推理与工具账本落库，重开桌面端经 SSE 无缝恢复；云端会话绑定当前电脑时，文件树、Diff 与本地 PTY 走桌面主进程本地通道加速。

3. **主账号与模型凭据从 UI 槽位彻底解耦**
   - 撤下 `ui-settings-account` 对 `settings.launcher`、`settings.notice`、`settings.section('account')` 与首次引导的占用。
   - 通过 `settings.models.provider-card` 将 `DeepSeek 账号` 的登录、余额与充值入口收束进 `设置 -> 提供方与模型`，并将输入框右下角 `ui-model-selection` 标签从「账号」更名为「DeepSeek 账号」。
   - 由鲸屿自有账号模块接管侧栏底栏与常驻 `设置 -> 账户`，内置 `鲸屿官方云 | 自建服务器` 切换器。

4. **模型凭据支持按连接可控云同步，OAuth 凭据单点刷新**
   - 在 `设置 -> 提供方与模型` 的每条模型连接上提供「同步到云端」开关（默认关闭，绝不静默扫描上传本机 `~/.claude` 或 `~/.codex` 密钥文件）。
   - 开启后经 HTTPS 提交至当前连接的 `WhaleIsle-Cloud`，服务端使用独立主密钥以 AES-256-GCM 加密存储，任何读取接口永不回传明文；关闭开关时立即物理删除云端密文。
   - 针对带轮换 Refresh Token 的 OAuth 模型凭据（如 DeepSeek 账号），开启云同步后由 `WhaleIsle-Cloud` 作为唯一刷新权威，桌面端按需获取短期访问令牌或经云端网关调用，从根源消除双端并发刷新互踢。
   - 云端模型路由固定按「个人连接 > Space 共享连接 > 服务端默认额度」三级优先级解析。

5. **双凭据物理分离与 `device-trust.json.seal` 三级本机防线**
   - 桌面端 `userData` 物理拆分为 `cloud-session.json`（用户会话令牌，DPAPI 加密，登出即删）与 `cloud-devices.json`（按 `(serverOrigin, spaceId)` 存储持久设备令牌，DPAPI 加密，登出仅暂停隧道不删令牌，同号重登无感恢复，异号登录标为 `foreign` 待确认清理）。
   - 桌面主进程落地 `device-trust.json` 与 DPAPI 加密的 `device-trust.json.seal`（保存 `{ mode, digest }`）；启动或读取时校验失败立即 Fail-closed 回退 `enforce` 模式并记录篡改事件。
   - 设备隧道入站调用划分为「免弹窗只读浏览」「`run`（文件写改、命令与 Git 写操作）」「`computer-use`（截图与键鼠操控）」三级；降低保护模式或授予云端常驻 Bot 30 天无人值守 `standing-grant` 必须弹出系统原生 `dialog.showMessageBox`（默认焦点在取消）。

## Alternatives considered

- **路线 A（原地改造 `ChisaBot` 单体仓库）**：虽可复用现成宿主代码，但自托管部署沉重且容易在 6,889 行入口中引入回归；改为独立新建 `WhaleIsle-Cloud`，只按需摘取已验证的隧道协议实现。
- **模仿 Capy / Amp 强制登录门禁**：会破坏 WhaleIsle 既有的离线可用与隐私友好优势，拒绝。
- **单一登录文件混存用户会话与设备令牌**：登出即丢设备配对与目录白名单，跨号登录易串号，拒绝。
- **本机与云端各自刷新已同步的 OAuth 模型令牌**：会导致轮换式 Refresh Token 互相失效，拒绝。

## Consequences

- 桌面端与云端各守独立仓库，端云协议以 `WhaleIsle-Cloud/docs/protocol/` 为唯一真相源（见 [维护说明](../../maintenance/README.md#双仓协同与文档防膨胀边界)）。
- 第一期分四个可独立验证的阶段推进：`WhaleIsle-Cloud` 骨架与协议冻结、鲸屿端账号 UI 解耦、双凭据与 `.seal` 隧道联调、端云双模会话与凭据同步闭环。
