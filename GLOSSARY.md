# WhaleIsle 产品领域

这些术语区分用户目标、执行过程、账户身份与端云协同边界。Project 下一版目标见 [简化与 Super Agent 设计](docs/superpowers/specs/2026-11-13-project-superagent-redesign.md)（当前开发方向）；[旧设计归档](docs/superpowers/ARCHIVE.md#2026-10-08-project-product-redesign) 保留为历史参考。端云架构决策见 [路线 B 决策记录](docs/decisions/proposed/2026-11-29-whaleisle-cloud-route-b.md)。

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

**鲸屿账号（WhaleIsle Account）**：
用户在 WhaleIsle 官方云或自建 `WhaleIsle-Cloud` 服务器上的主身份，承载跨端会话、常驻 Bot、配对设备与云同步凭据归属；入口固定在侧栏底栏与 `设置 -> 账户`。未登录鲸屿账号时桌面端保持纯本地完整可用。
_Avoid_: 与模型推理供应商账号（如 DeepSeek 账号）混为一谈

**模型连接与 DeepSeek 账号（Model Connection & DeepSeek Account）**：
供 Agent 推理调用的模型凭据（各家 API Key、DeepSeek 账号及第三方订阅），统一收束在 `设置 -> 提供方与模型` 管理，不充当桌面应用主身份。
_Avoid_: 把模型供应商登录态当作鲸屿云端身份

**空间（Space）**：
云端资源（会话、常驻 Bot、云同步凭据、配对设备）的隔离与归属容器。单人用户默认拥有 `personal` 空间，所有执行记录显式分离 `execution_owner_id` 与 `actor_user_id`，供后续小团队共享空间平滑演进。
_Avoid_: 把云端资源散挂在裸 `user_id` 下导致多人协作重构

**本地模式 / 云端模式（Local Mode / Cloud Mode）**：
按会话或常驻 Bot 选择的运行宿主归属。`local` 会话的 Agent Loop 跑在本机 `dsh web`（支持完全离线）；`cloud` 会话与云端常驻 Bot 的 Agent Loop 跑在 `WhaleIsle-Cloud`，即使关闭本机桌面窗口仍可持续运行。
_Avoid_: 同一会话在本地宿主与云端宿主之间双写分叉

**凭据云同步（Credential Cloud Sync）**：
用户在某条模型连接上显式开启的跨端托管开关（默认关闭）。开启后密文存储于所连云端且永不回传明文，关闭即物理清除；轮换式 OAuth 模型账号开启云同步后，由云端担任唯一刷新权威。
_Avoid_: 静默扫描上传本机密钥文件，或本机与云端各自并发刷新同一轮换令牌

**设备隧道（Device Tunnel）**：
桌面端主动向 `WhaleIsle-Cloud` 建立的持久出站 WSS 通道，供云端会话或常驻 Bot 在授权范围内访问本机工作区与工具。设备令牌存放在 `cloud-devices.json`，与用户登录会话 `cloud-session.json` 物理隔离。
_Avoid_: 要求本机暴露公网入站端口，或退出账号时误删本机设备配对记录

**本机信任封条（Device Trust Seal）**：
桌面主进程使用系统密钥库（DPAPI）对 `device-trust.json` 生成的防篡改校验文件（`device-trust.json.seal`）。校验失败即强制回退 `enforce` 模式；降低保护等级或签发常驻 Bot 长期本机授权必须经过原生系统弹窗确认。
_Avoid_: 无条件信任云端下发的权限位或未签封的本地配置文件
