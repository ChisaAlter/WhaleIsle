# 构建、钉版与发版

本章保存装配实现；开发与发布操作见[发布说明](release-process.md)，项目维护见[维护说明](../../maintenance/README.md)。

## 本地开发与构建

`npm ci` 安装根依赖，`npm run setup:harness` 准备锁定的上游并构建官方 profile，`npm start` 启动桌面。Windows 使用 `npm run dist`，macOS 使用 `npm run dist:mac`。这些是操作入口，不是每次修改必须顺序执行的清单。

Harness 来源由 `vendor/harness-upstream.json` 记录；同步用 `npm run sync:harness -- --ref … --sha …`。整合时查看[上游合并与差异保护](../../maintenance/README.md#上游合并与差异保护)，不要覆盖已经交付的桌面能力。

## 实际装配

`after-pack.js` 继续编排与校验装配；独立 Node 下载/校验及 Node/pnpm 拷贝在 `after-pack-node.js`。发布走查的注入页面 helper 字符串在 `src/main/release-ui-page-helpers.js`，由 `release-ui-walk.js` 使用。

- `scripts/setup-harness.js` 使用锁文件中的 pnpm 和官方 `build:official`。客户端修改后构建该 profile，随后重启桌面。
- `package.json` 保存 Electron、NSIS、DMG、资源和 afterPack 配置。根 `build.files` 是应用 ASAR 的唯一白名单；node-pty 平台排除放在该白名单中，`${platform}` 使用构建主机的平台。Windows 和 macOS 发布分别在对应平台原生构建。Windows 经 `scripts/run-electron-builder.cjs` 接入锁定上游的目录事务安装实现；安装器品牌与静默安装行为见[安装器资料](../../features/windows-installer.md)。
- `vendor/dsh-pad` 固定携带 MIT 许可的 dsh-pad 0.3.1 运行文件，经 `extraResources` 分发；profile 链接让 Harness 使用同一套 peer 实例，插件不携带独立依赖树。普通与恢复启动均挂载桌面 overlay，构建装配检查两份运行入口，实际启动验证宿主与悬浮入口。
- `dsh-acp/` 是独立 [dsh-acp-agents](https://github.com/ChisaAlter/dsh-acp-agents) 插件的随包快照，当前版本为 0.4.9。通过「设置 → 内置功能 → 外部智能体（ACP）」（`acpAgentsEnabled`，默认关闭）控制启用状态；开启后源码启动和安装版均通过 `dsh-acp-agents-desktop.js` 将它链接到活动 profile 并加载 Host + Client overlay，无需手动安装；关闭时移除 desktop overlay 并保留 Wisle 原生模型选择器。`extraResources` 只复制 manifest、patch、`lib/`、`client/` 和许可/使用说明；独立仓库的 Git 元数据、测试、诊断、账号夹具及构建依赖不进入安装包。
- 有状态 ACP 模型以 `contextManagement: 'provider'` 声明由原生 Agent 管理上下文。宿主模型归一化保留该标记，跳过这些路由的自动压缩并拒绝手动摘要，避免用宿主摘要替换原生会话；普通模型仍校验真实上下文容量并按原规则压缩。
- 根 `.nvmrc` 是 CI 构建 Node 版本来源。Windows 随包 Harness 与 Office 共用 `resources/runtime/primary-runtime/dependencies/node/bin/node.exe`，该独立 Node 由上游 primary-runtime 锁文件准备，不再额外复制构建进程的 Node；其它目标仍由 `afterPack` 复制独立 Node。
- `scripts/production-runtime.js` 从 `apps/cli` 与 `src/shared/harness-desktop-forks.js` 的 `DESKTOP_PACKAGES` 出发，选择生产依赖、已安装的 optional 与 peer 依赖闭包；不把所有已构建工作区包作为装配根。web 前端单独复制 `apps/web/dist`。生产依赖必须在 manifest 与锁文件中完整声明，实际装配保留消费者的依赖实例共享/隔离关系。实现与理由见[运行时实例布局](../../decisions/implemented/architecture.md#2026-09-28-runtime-instance-layout)。
- Codex / Claude provider 按其 README 通过 Harness 插件管理或 `dsh plugin --profile web add @deepseek-ai/dsh-subagent-codex` / `@deepseek-ai/dsh-subagent-claude-code` 安装到 profile，不再因复制整个工作区而预装 CLI / SDK。上游 rc.2 原生 Team 默认装配；桌面额外保留旧 managed Team optional profile（独立 `projectTeams` 服务）及 Project 所需宿主/客户端包，原有 voice、auto-review、inspector 也仍在生产闭包内。managed Team profile 启用时以自己的工具/UI 替代原生对应行，关闭后恢复原生 Team。旧配置若仅手写这两个 provider bundle 而没有独立安装，保留原选择并显示补装命令；临时通过现有 `skip-user-plugins` 路径恢复基础界面，补装后可重试完整插件启动。其它无法解析的失效 bundle 仍按原修复行为删除。此次不删除旧 userData 运行时缓存。
- 内置插件的暂存依赖树完成完整性检查后，删除生产闭包外的包；只处理 `node_modules` 中的包槽位，不把包内子路径当成独立依赖。运行时文件筛选保留 LICENSE、LICENCE、NOTICE、第三方许可说明，以及含独立许可证正文的 README。只裁剪分发副本中的声明、source map、已确认的插件开发目录/宣传图、Zod 的 `src`、node-pty 非目标 prebuild 和第三方 ConPTY 构建副本、domino 的测试/锁文件、web 的重复 public 树及移动端 map；目标 ConPTY 与包的 JS 子路径仍保留。
- 两份 pnpm 保持各自版本与调用入口，均剔除非目标平台的 reflink 原生包。桌面 pnpm 12 使用 `bin/pnpm.mjs`，复制 `package.json`、`bin`、`dist`、`native-binary.mjs` 及包中的许可证/第三方许可说明，再从同版本目标平台的 `@pnpm/exe.*` 复制一份 `pnpm-native`（Windows 为 `pnpm-native.exe`）；随包运行不需要首次联网下载，也不携带重复的别名可执行文件。
- `afterPack` 对 Harness 归档计算 SHA256。Windows Setup 在暂存安装目录运行 `scripts/install-harness.cjs`，核验大小和摘要、提取 Harness 并创建指向最终目录的 junction，随后删除 tar；目录晋级后应用直接使用安装目录内的运行时。`pack --dir`、macOS 和旧 tar 布局仍保留启动时提取与内容身份校验，不能用文件长度或版本号替代摘要。
- Harness `vendor/deepseek-harness/scripts/build-stage-credentials.mjs` 按 native/host/client/web 的输入与产物身份复用阶段，避免无变化时重复编译。`dsh-v0.2.2-rc.2` 的包编译与聚合检查依赖图保持（`build:lib:host` 先按引用顺序编译宿主库，再编译 host 聚合），Node 与浏览器 Client 分别构建；旧阶段缓存失效后重新生成。源码预启动优先直接使用 Harness 已安装的 pnpm 11.28.5，避免由桌面 pnpm 12 代管旧版工具。该缓存属于构建实现，不是人工验收凭据。
- Office runtime 通过 `prepare:office-runtime` 进入 Windows 安装包。`afterPack` 仅在分发副本中移除 Python 的 `test`、`tests`、`benchmarks` 目录及存在对应 `.py` 源码的字节码；`numpy.testing`、`pandas.testing`、`pandas._testing` 等公开 API 保留。暂存载荷按实际文件内容与版本元数据重新计算 `runtime.json.payloadDigest`，装配断言复算，避免复用旧的未裁剪载荷。其资源、依赖和能力边界见[Office runtime](../../features/office-runtime.md)。
- Windows 低完整性工作区下（由 `AclSandbox` 为工作区根目录写入 `Mandatory Label\Low Mandatory Level:(OI)(CI)(NW)`），构建与启动生产端通过 [`scripts/lib/windows-integrity.cjs`](../../../scripts/lib/windows-integrity.cjs) 在自有输出目录（`dist/`、`build/office-runtime/`、`node_modules/electron/dist/`、`conpty/`、`vendor/chisacode-remote/.tmp/`）建立显式 `Medium Mandatory Level:(OI)(CI)(NW)` 边界（当父目录仅继承 Modify 而无显式 `WRITE_OWNER` 时，在确认当前用户为目录所有者且存在非空 DACL 后仅增授 `WRITE_OWNER` 最小权限以写入 SACL）；单文件编译产物（`build/whale-bg-desktop-host.exe`、`build/whale-window-acrylic.dll`）只对目标文件本身提级，不改变 `build/` 目录标签（保持 `.nsh` 低完整性可写）。只读核验端（`afterPack`、`run-packaged-smoke.mjs`、`run-packaged-p0.mjs` 与 NSIS 安装器输出校验）只断言不改写，异常退出统一解码 `0xC0000142` / `0x80000003`；工作区常驻授权可通过 `npm run sandbox:revoke` 检查或回收。

## CI 产物与分发

CI 资产名称、自动分发、CNB 镜像与失败重试的操作流程见[发布说明](release-process.md)。装配侧保留三条事实：

- 资产与更新元数据由 `scripts/check-release-assets.mjs` 核对。
- 发布说明由 `.github/release-notes.md` 与 `.github/release-notes.en.md` 维护，正文保留主要用户变化和必要版本边界；GitHub 首屏展示中文，英文放入折叠区。
- `SHA512SUMS.txt` 是桌面更新器的实际输入，发布时必须包含同批资产的 SHA512。

## 体积核账与预算卡控（FP-00）

- 核账脚本 `scripts/measure-package-footprint.mjs`（零第三方运行期依赖）以只读方式遍历打包输出四层：`base:`（`resources/` 之外 Electron 基座）、`asar:`（仅统计非 `unpacked: true` 的逻辑叶子，防止 `asarUnpack` 双计，并校验磁盘 `app.asar.unpacked/` 无缺失）、`asar-unpacked:`、`tar:`（流式读取 `resources/vendor/deepseek-harness.tar` 512 B ustar/pax/GNU `L` 文件头）、`res:`（`resources/` 下其余真实文件），对 ≥ 256 KiB 文件计算 SHA-256 跨层查重。
- 规则清单由 `scripts/package-footprint-components.json` 按顺序首个命中归类（未命中落入 `unclassified`）；目标预算阈值见 `scripts/package-footprint-budgets.json`，Windows 基线保存在 `scripts/package-footprint-baseline.win32-x64.json`。
- 常用命令：
  - 本机核账：`node scripts/measure-package-footprint.mjs --input dist/win-unpacked --target win32-x64 --baseline scripts/package-footprint-baseline.win32-x64.json --budgets scripts/package-footprint-budgets.json --out tmp/footprint.json --markdown tmp/footprint.md`
  - 更新基线与收紧预算（ratchet）：瘦身 PR 合并后须在同一 PR 内通过 `--record-baseline` 更新对应基线，并同步下调 `scripts/package-footprint-budgets.json` 中对应组件的 `maxBytes`（一般为改后实测 +1%）与移除 `pendingSlimmingForbidden` 宽限项。
