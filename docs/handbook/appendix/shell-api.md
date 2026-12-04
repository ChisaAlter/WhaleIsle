# 附录：`window.shell` 能力索引

来源：[`src/preload/index.js`](../../../src/preload/index.js)。角色由 `--dshd-shell-role=boot|harness|launcher|pet|pet-live2d` 决定；仅主 frame 暴露。

## 通用窗口与宿主属性（`windowApi`，Boot / Launcher / Harness 共用）

`boot`、`launcher`、`harness` 三个窗口角色共享 `windowApi`，在主 frame 暴露只读宿主标识与窗口控制/状态通道（`pet` 与 `pet-live2d` 不暴露这些字段）：

| 属性 / API | 来源 / IPC channel | 说明 |
| --- | --- | --- |
| `platform` | `process.platform` | 宿主操作系统标识（如 `win32`、`darwin`、`linux`） |
| `arch` | `process.arch` / `os.arch()` | 宿主 CPU 架构（如 `x64`、`arm64`） |
| `hostname` | `os.hostname()` 或环境变量回退 | 宿主主机名；沙箱 preload 无法加载 `os` 时回退 `COMPUTERNAME \|\| HOSTNAME \|\| HOST \|\| ''` |
| `windowAction` | `shell:window` (send) | 最小化 / 最大化 / 关闭等窗口动作 |
| `getWindowState` / `onWindowState` | `shell:window-state` | 获取与订阅窗口全屏/可见状态 |
| `onTheme` | `shell:theme` | 订阅原生主题更新 |

## Boot 角色

| API | IPC channel |
| --- | --- |
| `platform` / `arch` / `hostname` | 见上表 `windowApi` |
| `windowAction` | `shell:window` (send) |
| `getWindowState` | `shell:window-state` |
| `onWindowState` | `shell:window-state` |
| `onTheme` | `shell:theme` |
| `getConfig` | `shell:get-config` |
| `getState` | `shell:get-state` |
| `restart` | `shell:restart` |
| `cancelRestart` | `shell:cancel-restart` |
| `saveBootLog` | `shell:save-boot-log` |
| `onState` | `shell:state` |
| `onLog` | `shell:log` |
| `onPluginBoot` | `shell:plugin-boot` |

## Launcher 角色

窗口 API 同 boot 的 `windowApi`。配置只走 `saveLauncherConfig`（`quitAfterStart` / `autoStartDesktop` / `askOnUpdate`），不得写 renderer 补丁字段。

| API | Channel |
| --- | --- |
| `getConfig` | `shell:get-config` |
| `saveLauncherConfig` | `shell:save-launcher-config` |
| `launcherStatus` | `shell:launcher-status` |
| `checkUpdate` / `installUpdate` | `shell:check-update` / `shell:install-update` |
| `scanImport` / `runImport` / `cancelImport` / `pickImportSource` / `pickSkillDir` | `shell:scan-import` / `shell:run-import` / `shell:cancel-import` / `shell:pick-import-source` / `shell:pick-skill-dir` |
| `listReleases` / `installRelease` | `shell:list-releases` / `shell:install-release` |
| `pluginForensics` | `shell:plugin-forensics` |
| `disablePlugin` / `disablePlugins` / `enablePlugin` / `removePlugin` | `shell:disable-plugin` / `shell:disable-plugins` / `shell:enable-plugin` / `shell:remove-plugin` |
| `startDesktop` / `stopDesktop` / `uninstallApp` / `skipUserPlugins` / `retryFullPlugins` | `shell:start-desktop` / `shell:stop-desktop` / `shell:uninstall-app` / `shell:start-desktop-skipped` / `shell:retry-full-plugins` |

订阅：`onUpdateProgress`、`onImportProgress`（`shell:import-progress`）、`onPluginProgress`、`onDesktopFailed`、`onDesktopReady`、`onShowTab`、`onLauncherHint`。boot / harness 不得调用导入、装指定 Release、问诊。

## Harness 角色（含窗口 + 配置）

窗口与配置同 boot 的 `windowApi` + `configApi`（含 `saveConfig`），并增加：

### 壳 / 设置 / 更新 / 插件

| API | Channel |
| --- | --- |
| `openExternal` | `shell:open-external` |
| `openSettings` | `shell:open-settings` |
| `reloadPage` | `shell:reload-page` |
| `retryFullPlugins` | `shell:retry-full-plugins` |
| `checkUpdate` / `installUpdate` | `shell:check-update` / `shell:install-update` |
| `onUpdateProgress` | `shell:update-progress` |
| `reportChrome` | `shell:chrome-metrics` (send) |
| `listMarketplace` / `refreshMarketplace` | `shell:list-marketplace` / `shell:refresh-marketplace` |
| `listWallpaperCatalog` / `downloadWallpaper` | `shell:list-wallpaper-catalog` / `shell:download-wallpaper` |
| `listInstalledPlugins` | `shell:list-installed-plugins` |
| `installPlugin` / `installMarketplacePlugin` / `uninstallPlugin` | `shell:install-plugin` / `shell:install-marketplace-plugin` / `shell:uninstall-plugin` |
| `openMarketplace` | `shell:open-marketplace` |
| `onPluginProgress` | `shell:plugin-progress` |

### 手机远程

仅远程功能开启且角色为 Harness 时暴露：`getRemote` / `saveRemote`、`rotateRemoteToken`（`shell:rotate-remote-token`，刷新短期二维码）、`revokeRemotePairingLink`（`shell:revoke-remote-pairing-link`，撤销长期配对链接）、`unbindRemoteDevice` / `renameRemoteDevice`。撤销链接不解除既有设备配对。

### Git

`gitStatus`、`gitFetchForStatus`、`gitReadPullRequest`、`gitInit`、`gitDiff`、`gitCommit`、`gitPush`、`gitPull`、`gitCreateChangeRequest`、`gitPublishRepository`、`gitStage`、`gitUnstage`、`gitDiscard`、`gitStatusEntries`、`gitBranchList`、`gitSwitchBranch`、`gitCreateBranch`、`onGitProgress`、`onGitWorkspacesChanged` — channel 前缀 `shell:git-*` / `shell:git-progress` / `shell:git-workspaces-changed`（主进程监视 `dsh-home/storages/workspace.json`，登记变更后推送，标题栏据此立即刷新状态）。

### 工作区 FS

`openWorkspacePath`、`listDir`、`readFile`、`readFileMedia`、`writeFile`、`listEditors`、`openInEditor`、`showItemInFolder`、`openWithSystemDefault`。

`pickWorkspaceDirectory(options?: { defaultPath?: string; title?: string }): Promise<string | null>` → `shell:pick-workspace-directory`。仅向 Harness 主 frame 暴露；main 按可信 Harness BrowserView sender、主 frame 和 origin 鉴权，原生目录对话框由 `getMainWindow()` 返回的 BrowserWindow 持有，使用 `['openDirectory', 'createDirectory']`，不支持多选。同一窗口只保留一个未完成的对话框，采用首次请求的选项并仅向首次调用返回选择；后来的并发调用等待该窗口结束后返回 `null`，避免新建或重挂载的选择流程收养旧结果。完成或失败后释放，失败向调用方 reject，之后可再次调用。

`options` 可省略，传入时须为普通对象；`title` 若提供须为字符串，`defaultPath` 若提供须为不含 NUL 的绝对路径。未指定 `defaultPath` 时使用 `loadConfig().workspace || app.getPath('home')`。选中后只返回第一个目录路径；取消、无选择或等待结果期间所属窗口已销毁时返回 `null`。打开前主窗口不存在或已销毁则 reject。此 API 不写配置、不切换或登记工作区，也不重启 Harness；调用方收到路径后自行处理。

### PTY

`ptyCreate`、`ptyWrite`、`ptyResize`、`ptyKill`、`onPtyData`、`onPtyExit`。

### Preview（Browser surface / Files 悬浮预览）

`previewOpen` … `previewClose`、`previewOpenFileWindow`、订阅 `onPreviewStateChange` / `onOpenPreviewUrl` / `onPreviewRecordingFrame` — 详见 preload 同文件列表。`previewOpenFileWindow` 只接收 `cwd + relativePath`，由 main 复用 workspace authority 与 token URL 打开单实例只读置顶窗。曾有的 `previewAutomation*`（含 evaluate / CDP 输入注入）因零消费者、暴露面过大已整链删除（2026-08-25）；恢复须新 feature 卡 + 权限模型。

### Wisle Cloud

仅向 Harness 主 frame 暴露 `window.shell.cloud` 命名空间（30 个 invoke 通道 + 1 个事件通道），用于账号登录、联邦自建节点目录与一键切换、设备六态与 `.seal` 信任、模式 A 凭据同步、Handoff 编译接力、账单订阅配额与 Portable Bundle 迁移：

| API | Channel | 说明 |
| --- | --- | --- |
| `getState()` | `shell:cloud-get-state` | 获取云运行时状态（`signedIn`, `serverOrigin`, `serverMode`, `user`, `activeSpaceId`, `spaces` 含 `sandboxMachineSize`, `deviceState`, `trustMode`, `standingGrants`, `tunnelConnected`, `activeTunnelTasks`, `proxyBaseUrl`） |
| `setServer(payload)` | `shell:cloud-set-server` | 切换官方云 / 自建服（`{ mode, serverOrigin? }`） |
| `signInOAuth(opts?)` | `shell:cloud-sign-in-oauth` | 发起 OAuth2 PKCE 系统浏览器登录（`wisle://` / loopback） |
| `cancelSignIn()` | `shell:cloud-cancel-sign-in` | 取消进行中的 OAuth2 浏览器登录流程并重置待授权状态 |
| `signInPassword(payload)` | `shell:cloud-sign-in-password` | 自建服账密登录或注册 |
| `signOut()` | `shell:cloud-sign-out` | 登出并删除 `cloud-session.json`（保留设备槽位为 `signed-out`） |
| `confirmForeignDevice(payload)` | `shell:cloud-confirm-foreign-device` | 确认替换或取消 `foreign` 异号设备槽位 |
| `listDevices(opts?)` | `shell:cloud-list-devices` | 列出 Space 设备及状态 |
| `revokeDevice(payload)` | `shell:cloud-revoke-device` | 吊销设备并写入不可逆 `tombstone` |
| `setTrustMode(payload)` | `shell:cloud-set-trust-mode` | 切换 `enforce \| observe \| off`（降级须原生确认） |
| `grantStanding(payload)` | `shell:cloud-grant-standing` | 签发不超过 30 天 `standing-grant`（须原生确认） |
| `revokeStanding(payload)` | `shell:cloud-revoke-standing` | 吊销指定 `standing-grant` |
| `listSyncedCredentials(opts?)` | `shell:cloud-credential-sync-list` | 列出已同步凭据元信息（零明文） |
| `setCredentialSync(payload)` | `shell:cloud-credential-sync-set` | 启停某模型连接云同步（关闭固定 `revokeUpstream: false`） |
| `setModelRouting(payload)` | `shell:cloud-credential-routing-set` | 设置三级模型路由（`personal > space > server_default`） |
| `handoffToLocal(payload)` | `shell:cloud-handoff-to-local` | 拉取云端 packfile 还原至本机独立 Worktree 并可选构建 |
| `handoffToCloud(payload)` | `shell:cloud-handoff-to-cloud` | 捕捉本机增量 packfile 上传云端 Handoff |
| `onStateChanged(listener)` | `shell:cloud-state-changed` (event) | 订阅云运行时状态快照变更 |
| `listAuthProviders(opts?)` | `shell:cloud-auth-providers` | 查询服务端启用的第三方 OAuth/OIDC 供应商 |
| `signInExternalOAuth(payload)` | `shell:cloud-sign-in-external` | 发起第三方 OAuth（GitHub / Google / OIDC）PKCE 登录 |
| `getBillingSummary(opts?)` | `shell:cloud-billing-summary` | 获取当前账户余额、周期配额、归一化 `subscription` 订阅摘要与近期账本流水 |
| `redeemSubscriptionCode(payload)` | `shell:cloud-subscription-redeem` | 兑换 Wisle Cloud 订阅激活码（`{ code, spaceId? }`）并返回最新订阅摘要 |
| `setSpaceSandboxConfig(payload)` | `shell:cloud-space-sandbox-config` | 配置指定 Space 云端沙箱规格（`{ spaceId?, machineSize: 's_1c2g' \| 'm_2c4g' }`）并同步状态 |
| `exportSessionToCloud(payload)` | `shell:cloud-session-export` | 将本机 `dsh-home` 会话打包为 Bundle v1 导出至云端 Space |
| `importSessionFromCloud(payload)` | `shell:cloud-session-import` | 从云端导入 Bundle v1 并安全校验还原为本机独立会话 |
| `listLinkedServers()` | `shell:cloud-linked-servers-list` | 获取官方账号关联的联邦自建节点目录（在线拉取或自建节点连接时回读非敏感本地缓存） |
| `createLinkedServer(payload)` | `shell:cloud-linked-server-create` | 在官方账号下登记自建节点并一次性返回 `oidcClientSecret` 与 `oidcEnvSnippet`（不落盘明文密钥） |
| `updateLinkedServer(payload)` | `shell:cloud-linked-server-update` | 更新关联节点的 `name`、`serverId` 或 `allowAnyWisleUser` 访问策略 |
| `rotateLinkedServerSecret(payload)` | `shell:cloud-linked-server-rotate-secret` | 轮换关联节点 `oidcClientSecret` 并返回最新 `.env` 片段（不落盘明文密钥） |
| `deleteLinkedServer(payload)` | `shell:cloud-linked-server-delete` | 从官方节点目录删除关联节点并清理本地目录缓存 |
| `switchLinkedServer(payload)` | `shell:cloud-linked-server-switch` | 一键切换至已关联的自建节点（触发 `wisle` OIDC PKCE 授权）或切回官方云 |

## Pet 角色（Codex BrowserView 宠物，feature 默认关闭）

| API | Channel |
| --- | --- |
| `getState` | `shell:pet-state` |
| `commitDrag` | `shell:pet-drag-commit` |
| `openMenu` | `shell:pet-menu` |

订阅：`onState`（`shell:pet-state`，主→渲染推送宠物负载）、`onTheme`。主进程按精确 pet BrowserView sender + `pet.html` 主 frame 校验；不暴露其它 shell API。

## Pet-live2d 角色（Live2D 透明窗宠物）

| API | Channel |
| --- | --- |
| `setInteractive` | `shell:live2d-interactive` |
| `dragStart` / `dragMove` / `dragCommit` | `shell:live2d-drag-start` / `shell:live2d-drag-move` / `shell:live2d-drag-commit` |
| `relocate` | `shell:live2d-relocate` |
| `hidePet` | `shell:live2d-hide` |
| `getGrowth` / `feedTokens` / `care` | `shell:live2d-growth` / `shell:live2d-feed` / `shell:live2d-care` |
| `getSettings`（只读） | `shell:live2d-settings-get` |
| `openSettings`（⚙ 格跳主窗 `pet` 分区） | `shell:live2d-open-settings` |

订阅：`onMove`（`shell:live2d-move`）、`onLayout`（`shell:live2d-layout`）、`onCursor`（`shell:live2d-cursor`，主进程 ~30Hz 轮询推送穿透态光标）、`onGrowth`（`shell:live2d-growth` 推送）、`onSettings`（`shell:live2d-settings`）。页面仅经特权 `pet://` scheme 加载；校验 sender 属于宠物窗，不暴露其它 shell API。设置写入只走主窗侧 `shell:live2d-pet-settings`（HARNESS_ONLY）。

## 维护

增删 API 时同步本附录与 `shell-api.test.js`；手册模块章只链到本页，不复制全表。
