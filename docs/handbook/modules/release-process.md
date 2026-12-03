# 开发 CI 与自动发布

开发者在工作分支完成修改并提 PR，由用户确认合入 main。准备发布时在 PR 中更新 `package.json` 和锁文件的版本、更新 [.github/release-notes.md](../../../.github/release-notes.md) 及需要的译文。不修改版本的合并只产生开发反馈。

## 开发检查

[Development CI](../../../.github/workflows/test.yml) 在 PR 和 main 推送时运行。路径选择位于 `scripts/ci-scope.mjs`，按六个固定分组（`product`、`harness`、`vendor_plugins`、`whale_web`、`tools`、`motion`）与 `release` 输出控制各作业开关，不生成候选验收计划。除 Markdown 文档与 `*.test.(js|mjs)` 之外的 `.github/actions/`（含 [setup-whale](../../../.github/actions/setup-whale/action.yml)）改动会触发 `product`、`tools`、`harness` 与 `whale_web`。

- 纯文档与规则说明不启动产品构建。
- `windows` 作业在 `product=true` 时运行。它在 `npm ci` 之前先运行 `node --test src/shared/harness-css-invalidation.test.js` 提前拦截选择器失效退化，随后构建官方 profile、执行 `npm test`、运行 `Maturity eval harness`、按影响执行 `check-skip-compose-contract.js`、`check-built-shell.mjs` 与 `run-window-motion-qa.mjs`，再生成 NSIS 安装包并执行 `smoke:packaged` 启动 unpacked 应用。后者证明分发树能启动，不冒充已经验证所有安装和升级场景。`npm test` 仍保留完整桌面行为覆盖。
- `windows-harness` 作业在 `harness=true` 时于独立 `windows-latest` 运行器上与 `windows` 并行执行。它透传 `is-release` 与 `harness-changed` 以保持缓存隔离，先执行 `setup:harness` 与 `prepare:whale-ui` 准备官方 profile 与 Whale UI 宿主产物，再运行 `vendor/deepseek-harness` 的四组套件（`test:gui`、Core behavior 套件、`headless.snapshot.ts` 的 `replays malformed-tool-call-retry`、Hardening & maturity 套件）。
- `web` 作业在 `whale_web=true` 时运行。它在 `npm run setup:harness` 之后、安装 Playwright Chromium 之前先运行 `packages/client/ui-theme/tests/corner-shape-styles.client.spec.ts` 静态拦截圆角样式回归，随后执行 `run-whale-big-fish-qa.mjs` 与 web e2e 套件，不削减 `windows-harness` 中 `test:gui` 的完整覆盖。
- 手动运行（`workflow_dispatch`）会开启全部六个分组；`main` 推送且 `package.json` 版本号变化时置 `release=true`，强制开启 `harness`、`whale_web` 与 `motion` 并触发 `macos` 打包，同时按 `is-release` 关闭 `dsh-stages` 缓存恢复。普通推送下 `vendor_plugins` 和 `motion` 仅在相应改动时触发对应检查。
- 工具测试独立运行，不混入 `npm test`。
- [Flaky test detection](../../../.github/workflows/flaky.yml) 每周一 03:23 UTC 或手动在 Windows、Linux、macOS 上各运行三轮完整桌面行为测试。Job summary 分开列出间歇失败与持续失败，JUnit 原始结果保留 14 天；任一轮失败都会让检测失败，应修复根因，不以重试转绿。
- 版本号变化的 main 推送会同时构建 macOS 安装包，Release 把它和 Windows 安装包一起发布；Mac 构建失败时整次 CI 失败，这个版本不会发布。其他时候需要 macOS 包，手动运行 Development CI 并勾选 `include_macos`。
- `Release macOS single-file diagnosis` 的手动运行负责 Mac 打包与真实包内窗口验收。普通运行检查当前 ref；显式填写 `source_tag` 时检出该不可变产品标签，只覆盖两项已记录哈希的客户端构建工具，并输出产品提交与构建工具提交的来源记录。工作流本身不发布；新版本仍使用同次 main Development CI 原始附件，既有版本的 Mac 补发使用下述独立入口。
- 汇总检查名为 `CI`（`result` 作业），要求所有前置作业（含 `windows-harness`）结果为 `success` 或 `skipped`，失败或取消不会变成通过。main 的 GitHub 分支保护要求经 PR 合并，并要求 GitHub Actions 的 `CI` 检查通过；管理员同样受保护，禁止强推与删除。不强制第二位审查者批准，合并仍由用户决定。保护设置不要求分支必须追上最新 main，避免仅因无关合并重复构建。

安装或升级行为发生变化时，在开发阶段验证相应实际操作，并在 PR 说明结果。没有固定的每版人工验收全表。

Windows x64 打包使用现有 Visual Studio C++ Build Tools 和 Windows SDK 编译窗口毛玻璃桥；缺编译器时构建失败，不生成缺少功能的正式包。源码版开发不用先编译此桥；要测试窗口毛玻璃，先运行 `node scripts/build-window-acrylic.cjs`。

## Mac 本地包验证

修改 Harness 客户端源码后，在仓库根目录先刷新生产客户端，再打包：

```sh
npm run setup:harness
npm run dist:mac
```

`setup:harness` 执行 Harness 的 `build:official`；`dist:mac` 不包含这一步，会使用已有客户端产物。仅 TypeScript 检查通过或 `app.asar` 摘要变化，不能说明新的客户端代码已进入安装包。

- 当前应用名是 `Wisle.app`。安装新 DMG 时确认实际挂载卷，避免从仍挂载的同名旧卷复制。核对安装副本与本次 `dist/mac-arm64/Wisle.app` 的 `Contents/Resources/app.asar`、`Contents/Resources/vendor/deepseek-harness.tar` 是否一致。
- 同版本回归使用新的专用 `--user-data-dir=<绝对路径>`，不要删除真实用户配置或运行时缓存。正常退出上一轮测试实例后，确认新进程的应用路径和实际 userData，避免把旧实例当作新包。
- Mac 的解压运行时位于该 userData 的 `runtime/<桌面版本>`，复用受归档身份校验控制。核对实际运行时中受影响的 `packages/client/*/lib/client.js` 与本次构建产物，而不是只看源码或 ASAR；例如文件与终端修复分别检查 `ui-files`、`ui-user-terminal`。
- 分别记录本地安装版、互联网下载版与签名/Gatekeeper 结果。本地包没有 quarantine 时能启动，不代表下载后的首次启动通过；不要清除 quarantine 或关闭安全验证来代替测试。

## 自动分发

[Release](../../../.github/workflows/release.yml) 在 main 的 Development CI 成功后自动运行，发布实现位于 `scripts/publish-release.mjs`。

它使用同一次 CI 的 `Wisle-windows-x64`（及存在时的 macOS）资产，核对版本、Setup、blockmap 和 latest.yml，生成更新器需要的 `SHA512SUMS.txt`，上传至 draft release，上传完成后公开。tag 指向产生资产的源码提交。不会运行产品测试、重新构建或要求验收 JSON。

同版本已发布、版本不高于 latest、或该 CI 只有文档/工具而没有安装包时不发布。PR 和 fork 的构建不能进入自动分发。现有正式版本与 tag 不覆盖。

新版本默认需要同一次 CI 的 macOS 包，缺失时 Release 拒绝发布。确需先发 Windows 时，手动运行 Release，填写 `run_id` 与 `windows_only_tag`（必须等于该版本 tag）；该入口只放行这一个 tag，不影响自动路径。之后 macOS 包走下面「既有正式版本补发 Mac」流程。

### 既有正式版本补发 Mac

用户明确要求补发时，先在 `Release macOS single-file diagnosis` 填写既有 `source_tag`，完成该标签的 Mac 打包、原生按钮及窗口检查，并实际审阅普通、窄窗、侧栏和全屏截图。产品源码保持标签提交；构建来源附件记录两项编译工具的原始哈希。工具提交须经评审合入 main。

随后在 main 手动运行 `CNB mirror`，同时填写 `tag` 和成功的 `macos_run_id`。该入口核验同仓库成功运行、不可变产品提交、已合入 main 的工具提交和唯一原始 ARM64 DMG，复用原包向 GitHub 与 CNB 补发。保留已发布 Windows EXE、blockmap、latest.yml 的字节及资产 ID，保留 release/tag/latest；唯一可扩展的旧附件是 `SHA512SUMS.txt`，原条目逐字不变，只增加该 DMG 一行。先扩展清单，再新增 DMG，完成后匿名校验镜像。普通镜像的缺失或变更保护保持不变，不使用补发入口重传 Windows。

Mac 更新走完整 DMG 下载并使用 `SHA512SUMS.txt` 校验，不生成 `latest-mac.yml`。当前提供 Apple Silicon arm64 包，未签名、未公证。

### Android 独立发布

[Release Android](../../../.github/workflows/release-android.yml) 手动构建原生 Android APK；`publish=false` 可检查工作分支，`publish=true` 只允许 main。执行协议与应用 JVM 测试、release lint、正式签名和模拟器安装/启动/连接入口检查，再记录 APK 版本、来源提交、摘要及签名证书。

Android 使用 `android-v<版本>` 独立标签，已发布的首版为 0.3.10 / versionCode 4，前序正式版为 0.3.11 / versionCode 5，当前工作候选为 0.3.17 / versionCode 6，包名 `ai.deepseek.harness.mobile`，最低 Android 8.0。[Gradle 应用配置](../../../mobile/android/app/build.gradle.kts) 是当前 Android 版本与 versionCode 的唯一源码；构建与发布工作流先执行 `npm run prepare:whale-ui` 并由 `:app:verifyWhaleUiAssets` / `scripts/record-android-release.mjs` 的 `validateAndroidApkAssets` 强制校验 `assets/whale-ui/viewer.html` 与 `assets/whale-ui/assets/echarts-core.js` 已打入 APK；`scripts/android-version.mjs` 供工作流文件名、smoke 默认路径、APK manifest 记录与发布校验读取，Android 版本不推导桌面版本。发布校验保留首版 code 4 的历史约束。当前候选状态见[手机远程模块](mobile-remote.md#架构要点)。发布脚本只上传 APK、`android-release.json` 和独立 `SHA512SUMS.txt`，GitHub 与 CNB 均不设为桌面 latest，不改原桌面附件或校验清单。CNB 先预发布，匿名下载校验后公开；上传失败复用匹配原字节的未完成版本，冲突失败。

正式私钥由 `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` Actions secrets 提供；`ANDROID_KEY_ALIAS` / `ANDROID_SIGNING_CERT_SHA256` 为公开配置。私钥不进 Git，更新须保留同签名并递增 versionCode；历史 debug 签名不等于正式签名。先集成原生功能，再以 `publish=false` 运行工作分支构建，下载 `Wisle-android` artifact 中的已签名候选。正式同签升级使用已发布的原生 0.3.10 / code 4 APK，核对两包证书相同及 code 递增后用 `adb install -r` 保留数据升级；不要卸载或清数据。历史 Web 迁移另用真实旧版源码与相同签名的隔离包验证，并分别记录来源与结果；不能把原生 code 4 当作旧 Web。连接入口 smoke 不等于升级或迁移通过，须另行确认重启及数据保留。模拟器结果不证明真机相机、扫码配对或公网流式对话，实际未测范围写在 Android 发布说明中。

## CNB 国内镜像

[CNB mirror](../../../.github/workflows/cnb-mirror.yml) 在 main 推送后同步 main 与标签；正式 GitHub Release 发布后同步原始附件。自动 Release 使用 GitHub 内置 token，其发布事件不会启动第二个工作流，因此也监听 Release 的成功完成。手动运行 CNB mirror，可指定已有正式版本（例如 `v0.3.3`），留空同步 GitHub latest。实现为 `scripts/sync-cnb.mjs`，不重新编译。

仓库 Actions variable `CNB_REPO` 设为 `ayasealter/WhaleIsle`。Actions secret `CNB_TOKEN` 使用仅限此仓库的访问令牌，开启 `repo-code:rw` 与 `repo-release:rw`，必须具有 `ayasealter/WhaleIsle` 的 Git 推送和 Release 写权限。缺凭据、分支或标签冲突、CNB 容量限制、上传或校验失败会使镜像工作流失败；不强推、不覆盖已有正式版本。GitHub 分发不因 CNB 故障回滚。

附件包括安装包、blockmap、latest.yml、SHA512SUMS.txt 和 GitHub Release 的其他附件。下载时核对 GitHub 的资产摘要及更新校验清单；CNB 先创建预发布版本，附件上传后逐个匿名下载核对原始字节的 SHA512，再转为正式版。中断版本保持预发布，重新运行会校验已有附件并补上传缺项。启动器只展示 CNB 正式版本，使用 `cnb.cool` 公共 JSON 接口（`Accept: application/vnd.cnb.api+json`，`page_size=30`，无需用户登录）获取最近版本并按版本号选择最新项，避免选中未完成镜像或后补上传的旧版。

实际可用性以 CNB main/tag、正式 Release 与匿名附件下载结果为准；仅合并工作流或设置 secret 不代表同步成功。

## Magpie 组件

Wisle 不再自行维护 Go 分叉仓库或构建组件二进制，而是直接分发官方上游 [yetone/magpie](https://github.com/yetone/magpie) 的 `magpie-cli` 预编译产物（覆盖 Windows amd64/arm64、macOS arm64/amd64、Linux amd64/arm64）。

- **GitHub 线路**：启动器通过上游 `/releases/latest` 重定向确定版本并下载 `SHA256SUMS` 与对应平台二进制，不依赖易受限的 REST API 配额；校验字节大小和 SHA256 后投入使用。
- **CNB 国内镜像**：[Magpie CNB mirror](../../../.github/workflows/magpie-cnb-mirror.yml) 定时或手动运行 `scripts/sync-magpie-cnb.mjs`，从上游拉取 `SHA256SUMS` 与全部 6 平台二进制、逐个核验 SHA256，并以 `magpie-v<版本>` 标签上传至 CNB Release（保持 `make_latest: 'false'`，不覆盖桌面 latest）。
- **版本约束**：桌面安装包仍不含组件二进制；`scripts/publish-release.mjs` 仅按 `^v\d+\.\d+\.\d+$` 过滤并推进桌面版本（忽略 `magpie-v*`、`android-v*` 与历史 `whalebridge-v*`），`scripts/sync-cnb.mjs` 已移除 `whalebridge-v*` 镜像分支、仅同步桌面 `^v\d+\.\d+\.\d+$` 并分页扫描全部正式桌面发布计算最高版本以判定 `make_latest`（避免非桌面 `/releases/latest` 误覆写）。

## 失败处理

开发检查失败时修复对应问题；需要重跑时使用 GitHub 的失败 job 重跑。发布上传失败保留 draft，手动运行 Release 并提供原 Development CI 的 `run_id`，复用原包完成分发。artifact 保留 30 天；过期后需要新的开发构建，不从另一个版本补包。

历史候选和验收报告保留原结果，不作为新流程的输入。没有人工签署、发布审批状态机或按文件路径扩张的人工检查表。

发布完成以实际 GitHub Release、资产和更新入口为准；仅修改配置不代表已发布。当前账号权限与 main 保护属于 GitHub 设置，不能从本文件推断已经生效。
