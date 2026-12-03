# 附录：`src/main` 模块索引

非测试 `.js` 按职责分组（文件名即路径 `src/main/<name>.js`）。细节以源码为准。

## 生命周期与窗口

| 文件 | 职责 |
| --- | --- |
| `index.js` | 应用入口 |
| `harness-controller.js` | Harness 启停、揭示、恢复模式 |
| `dsh.js` | `dsh web` 子进程管理 |
| `window.js` | 主窗 / BrowserView / 启动器窗 |
| `launcher-gate.js` | 冷启动是否询问更新、自动启桌面、关启动器 |
| `data-import.js` | 只读扫描/拷贝官方 `~/.dsh` 会话与附件；插件名单重装 |
| `chrome.js` / `harness-chrome-inject.js` | 桌面 chrome 注入 |
| `closing-overlay.js` | 关闭遮罩 |
| `config.js` / `remote-patch.js` | 路径与壳配置；远程 IPC 补丁白名单 |
| `../shared/dsh-home.js` | 桌面 Harness 家目录：`userData/dsh-home`，不读 `~/.dsh`；章：[modules/dsh-home.md](../modules/dsh-home.md) |
| `local-url.js` | loopback URL 策略 |

## IPC 与权威

| 文件 | 职责 |
| --- | --- |
| `ipc.js` | IPC 路由 |
| `ipc-authorization.js` | sender / 角色鉴权 |
| `workspace-authority.js` | 工作区路径权威 |
| `workspace-fs.js` / `workspace-rpc.js` | FS 能力 |
| `editors.js` | 外部编辑器 |
| `settings-jump.js` | 设置深链 |
| `download-path.js` | 下载路径 |

## Git / PTY / Preview

| 文件 | 职责 |
| --- | --- |
| `git.js` + `git-*.js` | Git 门面与子能力 |
| `pty.js` | PTY |
| `preview.js` + `preview-*.js` | Browser 预览栈 |

## 市场 / 插件 / 预置

| 文件 | 职责 |
| --- | --- |
| `marketplace-catalog.js` / `marketplace-install.js` / `marketplace-spec.js` / `marketplace-allowbuilds.js` | 市场 |
| `usage-panel-preset.js` | 桌面内置模块：用量统计（dsh-im 模式，每轮都挂，不可禁用） |
| `plugins.js` / `plugin-runtime-files.js` | 插件列表、禁用 bundles、运行时文件 |
| `plugin-forensics.js` | 不启内核解析日志嫌疑包 |
| `plugin-tree-failure.js` / `plugin-recovery-actions.js` | 启动失败恢复 |
| `dsh-remote-desktop.js` | 桌面内置模块：SSH 远程工作区 overlay 与 profile junction |
| `legacy-dshbot-preset.js` | Bots 移除后清理旧桌面受管块、overlay 文件及可确认归属的 junction；保留用户数据 |
| `dsh-cloud-desktop.js` | 桌面内置模块：Wisle Cloud 插件（`vendor/dsh-cloud`）runtime 装配与 `--patch` overlay |
| `harness-extract.js` | 打包 harness 提取 |

## Wisle Cloud

桌面端云运行时、安全防线、双后端混排与内置插件（详细机制见 [Wisle Cloud 模块手册](../modules/wisle-cloud.md)）：

| 文件 | 职责 |
| --- | --- |
| `cloud/cloud-runtime-helpers.js` | 云运行时纯辅助（官方源解析、头像 URL、服务器偏好读写、档案与站立授权构造） |
| `cloud/cloud-runtime.js` | 桌面云运行时编排器（登录、隧道、模式 A 代理、Handoff、反向代理） |
| `cloud/cloud-ipc.js` | 挂载 `shell:cloud-*` IPC 通道并推送 `shell:cloud-state-changed` |
| `cloud/cloud-api.js` | Wisle-Cloud `/api/v1/*` HTTP REST 客户端与构建命令执行辅助 |
| `cloud/oauth-pkce.js` / `cloud/deep-link.js` | OAuth2 PKCE `S256`、`127.0.0.1` 回环与主包专属 `wisle://` 深链解析调度 |
| `cloud/session-store.js` | `cloud-session.json` DPAPI/`safeStorage` 加密用户会话存储（登出即删） |
| `cloud/device-store.js` / `cloud/device-store-codec.js` | `cloud-devices.json` 设备隔离存储与 Capy 六态生命周期（含不可逆 tombstone） |
| `cloud/device-trust.js` / `cloud/trust-policy.js` | `device-trust.json(.seal)` Fail-closed 封条与三级门禁、30 天 `standing-grant` |
| `cloud/crypto-envelope.js` | `safeStorage` 加密信封、只读无跟随文件读取与 URL/ID 校验工具 |
| `cloud/tunnel-client.js` / `cloud/tunnel-dispatch.js` | 出站 `WSS /api/v1/devices/tunnel` 客户端与 Worktree/Handoff/DevLoop/FS/进程派发 |
| `cloud/credential-broker.js` | 模式 A 短期 `access_token` 代理与三级模型路由策略 |
| `cloud/cloud-proxy.js` | `/cloud-proxy/<spaceId>/*` 受控回环反向代理（隐蔽附加 Bearer JWT） |
| `cloud/handoff-snapshot.js` / `cloud/handoff-git.js` / `cloud/cloud-handoff.js` | `refs/wisle/handoff/*` 无损 Git Packfile 快照捕捉、隔离还原与原生确认 |
| `cloud/portable-bundle.js` | 本机 `dsh-home` 会话与 Portable Session Bundle v1 双向打包/校验导入 |
| `../shared/cloud-multiplexer/*` | 双后端多路复用器（`__DSH_TRANSPORT__`、`__DSH_FILE_UPLOAD__`、`cloud::` `$events` 隔离） |
| `../../vendor/dsh-cloud/` | 内置 `dsh-cloud` 插件（客户端槽位 UI、模式 A 装饰器、`wisle_*` 云端执行工具） |

## 壁纸 / 远程 / 桌面壳

| 文件 | 职责 |
| --- | --- |
| `wallpaper-catalog.js` | 壁纸目录与下载 |
| `dshd-remote.js` / `dshd-daemon-runner.mjs` / `mobile-web-server.js` / `mobile-web.js` | 远程与手机（侧栏入口；默认关、开才监听） |
| `tray.js` / `tray-menu.js` / `menu.js` / `close-behavior.js` / `update.js` | 托盘菜单关闭更新 |
| `boot-log-dump.js` | 导出启动日志 |

## 其它

| 文件 | 职责 |
| --- | --- |
| `composer-official-qa.js` / `appendix-a-qa.js` / `release-ui-walk.js` | QA / 走查辅助 |

手册模块章应链接本索引或具体文件，避免再维护第二份文件清单。
