# 2026-09 历史待评提案归档

本文件合并归档早期审计与流程阶段留存的 19 份历史提案。当前活跃新提案直接存放在 `docs/decisions/proposed/` 根目录。

## 2026-09-20-desktop-performance-measurement

**Decision: 桌面热路径性能以“先测量、后优化”的 C1 基线推进** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/testing/2026-09-20-desktop-performance-measurement.md)

- 审计修复计划把 Phase 6 定为“测量启动、主线程阻塞、IPC、内存、会话扫描、Files 搜索与打包，然后只优化被测量的热点”。此前项目没有任何性能测量脚本，也没有预登记的阈值，因此“哪里慢”只能靠代码阅读猜测。直接优化会把未经验证的假设固化进产品代码，而且无法证明改进不是回归。
- 引入一个**纯测量**的 C1 切片，只测三个主进程函数在**独立 Node 进程**中的行为：

## 2026-09-19-remote-workspace-live-acceptance-contract

**Decision: 远程工作区实时验收脚本的「非运行」契约** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/testing/2026-09-19-remote-workspace-live-acceptance-contract.md)

- `scripts/verify-remote-workspace-live.cjs` 是 `remote-workspace` 的 opt-in 实机验收门禁，但它当前把三类**非运行**状态当作验收通过：readiness 探测只判对象真值、不检查 `ok` 与 cookie；探测返回的 cookie 被丢弃后重新调用一次性 launch token 兑换；缺少 SSH 配置时打印 SKIP 并以 0 退出。
- 这让「没跑」「半跑」「探测失败」都可能落在绿色结论里，削弱了人工验收与自动报告之间的信任边界。同一脚本还带着与产品路由不一致的调用序列：`/home`、`/current`、`/machines`、`/mirror` 与 `/fs` 都只接受 POST，runner 却默认发 GET 并只看状态码；它创建的是 `dirName`，却把另一个 `mirrorName` 交给要求目标目录已存在的 `/mirror`；teardown 又在远端 fixture 清理**之前**清空

## 2026-09-22-nonblocking-startup-update

**Decision: 冷启动的更新检查退出自动启动关键路径** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/product/2026-09-22-nonblocking-startup-update.md)

- `runColdStartGate`（`src/main/launcher-gate.js`）一进入就 `await checkUpdate()`，直到拿到
- GitHub 结果才做本地恢复、导入 hold、上次失败与自动启动判定。`update.js` 给该请求的预算是

## 2026-09-22-packaging-plugin-reuse

**Decision: 打包装配复用已验证的插件依赖树** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/process/2026-09-22-packaging-plugin-reuse.md)

- `scripts/after-pack.js` 为内置插件准备运行期依赖时，`dsh-im` 走的是无条件重装：
- `defaultNpmInstall()` 先 `fs.rmSync(node_modules, { recursive: true })`，再同步跑 `npm ci` 或

## 2026-09-22-build-input-scan-dedup

**Decision: 构建输入按真实来源判定，每次运行只枚举一次** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/process/2026-09-22-build-input-scan-dedup.md)

- 源码启动在 Electron 进程创建前先跑 `scripts/prestart-ensure.mjs`，它有两类固定的浪费：
- 1. **整树遍历 + 事后过滤**。`newestMtime()` 递归整个 vendored Harness，然后按文件路径正则丢掉

## 2026-09-21-build-stage-credentials

**Decision: 官方构建按阶段验证输入-产物凭据，命中即复用** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/process/2026-09-21-build-stage-credentials.md)

- 根仓库的 prestart 门禁过去只有两种结局：`client-build-environment.json` 的四个公开值与当前
- checkout 一致就用上轮产物，否则整条 `build:official` 重跑。一个只改了 `src/main/**`、安装器

## 2026-09-20-release-asset-validation

**Decision: 晋级前由共享的只读校验器核对发布资产** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/process/2026-09-20-release-asset-validation.md)

- `publish.yml` 的晋级步骤此前只做两件事：数一数 `dist-out` 里有几个 `Setup`、`blockmap` 与 `latest.yml`，然后把 `Setup` 的 SHA256 与操作者传入的摘要比一次。它从不解析 `latest.yml`，因此三种坏候选都能被晋级：`latest.yml` 指向另一个安装包（更新器会把用户引向错误资产）、`blockmap` 的 stem 与 `Setup` 不匹配（差量更新会拿着错误的索引去补丁）、以及元数据里的
- 新增 `scripts/check-release-assets.mjs`：**只读、离线、不读 GitHub 凭据、有界**的发布资产校验器，并由 `publish.yml`、测试与本地排障共用同一份实现（workflow 不复制一套检查逻辑）。

## 2026-09-19-workflow-action-sha-pinning

**Decision: 发布与晋级工作流使用不可变 action 版本** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/process/2026-09-19-workflow-action-sha-pinning.md)

- `.github/workflows/test.yml` 的 `actions/checkout` 与 `actions/setup-node` 已钉到 commit SHA，但同一仓库的 `release.yml` 使用可变 tag `@v4`（checkout、setup-node、upload-artifact），`publish.yml` 的 checkout 也仍是 `@v4`。发布链是唯一生成用户安装包与正式 Release 资产的路径：它比测试链更需要可复现的构
- 把 `release.yml` 与 `publish.yml` 的每个 `uses:` 钉到与 `test.yml` 相同的 commit SHA（`actions/checkout@11d5960a326750d5838078e36cf38b85af677262`、`actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020`、`actions/upload-artifact@ea165f8d65b6e75b540

## 2026-09-20-workspace-path-containment

**Decision: 工作区路径包含判定按段解析，`.git` 按解析后路径判定** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/bug-fix/2026-09-20-workspace-path-containment.md)

- 桌面工作区把「路径是否在授权根内」交给 `path.relative()` 的结果做前缀判断，并在多处写成 `rel.startsWith('..')`。该判断把两类完全不同的输入混为一谈：
- **真穿越**：`..`、`../outside.txt`、`sub/../../outside.txt`，`path.relative()` 返回 `..` 或 `..\\…`。

## 2026-09-19-remote-home-identity-isolation

**Decision: 远端 CLI 身份文件回落到绝对 home** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/bug-fix/2026-09-19-remote-home-identity-isolation.md)

- `packages/cli/src/utils/client-id.ts` 用 `process.env.CHISACODE_HOME ?? join(homedir(), ".chisacode")` 计算会话身份文件路径。`??` 只把 `null` / `undefined` 视为缺省，因此 `CHISACODE_HOME=''` 会把 `cli-client-id` 写到当前工作目录；相对值虽然不会直接落到 CWD 根，但仍把身份状态绑到进程 cwd，同一环境在不同目
- 把 home 解析抽成可从模块导出的纯函数 `resolveCliClientIdDirectory(env)`，在每次读取或创建身份文件时惰性调用。`CHISACODE_HOME` 经 `trim()` 后为空或不是绝对路径时，一律回落到 `join(homedir(), ".chisacode")`；语法有效的绝对路径原样保留，不规范化、不限制内容。`getOrCreateCliClientId()` 的公开 API 与缓存语义保持不变。根目录 `.gitignore` 

## 2026-09-19-preview-permission-origin-scope

**Decision: 预览权限按 session、origin 与 frame 收紧** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/bug-fix/2026-09-19-preview-permission-origin-scope.md)

- `configurePreviewSession` 的权限处理器曾只看权限名：请求处理器 `callback(ALLOWED_PREVIEW_PERMISSIONS.has(permission))`，检查处理器同样如此，都忽略 `webContents`、请求方 origin 与 frame。预览面板允许打开任意 http(s) 文档，因此 `https://evil.example` 的主 frame 能拿到 `clipboard-read`，来自同一站点的 iframe
- 审计修复先采用 **deny-by-default**：`ALLOWED_PREVIEW_PERMISSIONS` 置空，不引入审批 UI，四类旧授权与未知权限全部拒绝。保留的授权判定 seam `isPreviewPermissionAllowed(ses, webContents, permission, origin, details)` 也必须 fail closed：`webContents` 必须明确属于本 session、非 destroyed，顶层与请求 fr

## 2026-09-19-harness-readiness-cancellation

**Decision: Harness 就绪探测的取消信号贯穿嵌套 token 兑换** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/bug-fix/2026-09-19-harness-readiness-cancellation.md)

- `probeHarnessReady` 用同一个 `AbortController` 守卫首次探测与 origin 重试，但当首次响应是 401/302/303 且没有 `Set-Cookie` 时，它会调用 `redeemBrowserSession(url, { fetchImpl })` 完成一次性 token 兑换——这次调用既没有拿到 signal，`redeemBrowserSession` 自己也没有把 signal 传给 `fetch`。结果是：一个卡住的兑换
- `redeemBrowserSession` 接受可选的 `signal` 并原样传给 `fetch`，`probeHarnessReady` 在嵌套调用处传入自己的 `controller.signal`。readiness 的 `finally` 继续清理计时器，使 signal 与 timeout 共用同一生命周期。`probeHarnessReady` 另外接受可选的**调用方 signal**，并与自身的超时 controller 合成：调用方在进入前已 abort

## 2026-09-19-desktop-manifest-runtime-contract

**Decision: 桌面清单保留完整脚本、运行时依赖与打包资源契约** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/bug-fix/2026-09-19-desktop-manifest-runtime-contract.md)

- 当前工作树的 `package.json` 只剩名称、版本、engines、optionalDependencies 与 overrides：`scripts`、`devDependencies`、`build`、`dependencies` 全部消失。文档记载的 `npm start` / `npm test` / `npm run dist` 因此不存在，打包配置（NSIS 品牌、extraResources、asarUnpack、electronDist）也随之丢失；`
- 以 HEAD 清单为基准重建 `package.json`：恢复完整 `scripts`、`devDependencies`、`dependencies`、`build`（NSIS、asarUnpack、electronDist、afterPack、publish、win/mac、installerLanguages、extraMetadata），保留 `0.3.2`、engines、overrides 与现有依赖版本，并在 `build.extraResources[0].

## 2026-09-25-upstream-capability-adoption

**Decision: 在鲸屿 Web 运行时内接入上游任务保护、快捷键、Office 与 Diff** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/architecture/2026-09-25-upstream-capability-adoption.md)

- 当前 vendor 已钉 DSH 0.1.7-rc.2，但鲸屿运行的是独立 Node 的 Web profile，不是官方 Desktop Host。包已进入源码并不意味着对应桌面能力已装配。旧接入计划遗漏部分停止/安装入口，把普通请求拦截等同全部生产者冻结，并把 Office 降级当作完整出口，缺少可执行的恢复与验证要求。
- 2026-09-25 的只读核实还纠正了一个关键诊断：从业务包解析 native engine 失败，但从实际 libreoffice-kit 的 importer 可解析 Windows x64 0.1.1。不能据前者断言引擎缺失或转换必失败。完整步骤、具名源码证据及官方版本时间戳由修订计划持有；本记录只保留选择理由，不声称已实施。

## 2026-09-24-launcher-standalone-distribution

**Decision: 启动器独立分发架构（双线路、独立增量包与组件平台）** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/architecture/2026-09-24-launcher-standalone-distribution.md)

- 现有启动器与完整 DSHD 共用同一 Electron 进程、appId、安装目录与 Setup：它不能在自身常驻时可靠地覆盖安装桌面端，也没有承载可选工具/服务的边界。分发只有 GitHub 一条线路，国内网络下检查与下载没有兜底；每次升级经 `downloadFile` 拉完整 Setup，虽已接入 electron-updater blockmap 差量（2026-09-17），但那是已安装应用的自更新通道，无法作为启动器对外分发的独立增量制品。Gitee 的附件容量、
- 把现有启动器重构为独立轻量产品并承担分发职责，按 `docs/superpowers/plans/2026-09-24-launcher-refactor.md` 的批次执行：

## 2026-09-22-usage-panel-runtime-link

**Decision: 用量统计面板改挂运行时链接，不再维护 profile 副本** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/architecture/2026-09-22-usage-panel-runtime-link.md)

- `src/main/usage-panel-preset.js::ensureDesktopUsagePanel` 每次启动都把
- `vendor/dsh-usage-panel` 复制到 `profiles/web/desktop-plugins/dsh-usage-panel`，再把

## 2026-09-22-pty-output-coalescing

**Decision: PTY 输出按 burst 合并后再跨 IPC** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/architecture/2026-09-22-pty-output-coalescing.md)

- `src/main/pty.js` 的 `onData` 回调对每一个 backend chunk 立即 `publish('shell:pty-data')`，
- `registerPtyIpc` 再对 owner 的 webContents 逐条 `send`。renderer 侧

## 2026-09-22-git-refresh-read-context

**Decision: Git 标题栏一次刷新只读一次工作树上下文** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/architecture/2026-09-22-git-refresh-read-context.md)

- 标题栏的 `refresh()` 在同一次用户可见动作里连发三条 IPC：`shell:git-status`、
- `shell:git-fetch-status`、`shell:git-read-pr`。三条各自独立地走

## 2026-09-21-syntax-highlight-scheduling

**Decision: 语法高亮按需调度，并把初始化拆成受预算约束的切片** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/proposed/architecture/2026-09-21-syntax-highlight-scheduling.md)

- `ui-primitives/src/markdown/highlight.ts` 在**模块加载**时无条件执行
- `setTimeout(() => highlighter(), 0)`。只要 Markdown renderer 被导入——也就是每个会话——
