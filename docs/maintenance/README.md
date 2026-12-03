# Wisle 开发与维护

维护资料帮助找到代码、理解用户行为和保护桌面差异。开发反馈由 CI 提供，发布由成功构建自动完成。本文是仓库开发、验证与文档治理的唯一流程真相源；历史记录保留事实，不再规定执行步骤。

## 开发

在工作分支实现需求，使用现有的相关验证，然后提 PR。PR 按模板说明原需求、根因、防回归锁与实际验证结果；由用户决定合入 main。代理不能擅自缩减需求、吞掉错误、削弱有效断言，或输出任何临时绕过与止血补丁方案。遇到不能完成的部分直接说明。

本地用能回答当前问题的检查；开发 CI 提供共享环境、回归与装配反馈，不要求先在本机复制完整 CI。失败先查具体原因，修正后只重跑相关检查。已经通过的验证不因提交、推送或“不放心”重复执行。

新环境执行一次 `npm run setup` 即可搭好本地开发环境。它校验 engines 的 Node 版本、按锁文件装根依赖、跑 `setup:harness` 并准备 Whale UI 与远程 DSHD；已就绪的步骤会快速跳过，可重复执行。

`npm test` 运行桌面和移动端行为测试；`npm run test:tools` 运行构建、发布及维护工具测试；`npm run check:guards` 校验防回归守卫与文档规则不退化；`npm run docs:check` 校验文档与规则相对链接及标题锚点。定向验证直接调用现有测试文件。新增测试应能发现实际故障，不用测试数量或覆盖率目标替代用户结果。

自有生产 JavaScript 的行数和复杂度规则为 `whaleisle/max-lines`（800 行，含注释与空行）和 `whaleisle/complexity`（函数圈复杂度 20，沿用 ESLint 计法）。`scripts/structure-baseline.json` 逐文件、逐函数记录存量上限（当前存量为 25 个超长生产文件、273 个复杂函数）。新文件和同文件中的新函数使用默认值，既有预算也不允许继续增长。匿名回调用源内容哈希标识，修改后需按当前函数复核。拆分后应删除消失条目、下调对应上限，不能用通配文件豁免或抬高全局限制。

依赖 Harness 构建产物、vendor 插件运行时、真实 Electron 或打包产物的用例经 `scripts/lib/test-prerequisites.cjs` 检测前提；缺失时按写明补齐命令的原因跳过，`WHALE_REQUIRE_TEST_PREREQS=1`（跑 `npm test` 的 CI 作业均设置）时改为失败，避免环境缺失被误读为真实回归或被跳过掩盖。

在 Linux 上启动真实 Electron 的测试进程会自动处理沙箱：chrome-sandbox 不是 root 所有或缺少 4755（以及测试本身以 root 运行）时，共享辅助 `scripts/lib/electron-sandbox.cjs` 给测试子进程加 `ELECTRON_DISABLE_SANDBOX=1`；`npm start` 与打包产物不受影响。

## Bug 修复防回归闭环

每次修复缺陷或纠正代理重复犯错，必须在同一个 PR 内按以下四层防线从高到低落下持久锁，防止后续重构或上游同步再次回归：

1. **第一层（静态规则与契约阻断）**。凡能消除整类缺陷的约束，优先写成自定义 ESLint 规则（`eslint.config.mjs` / `scripts/eslint-rules/`，报错信息写明历史根因与替代写法，并同步在 `scripts/eslint-rules/*.test.mjs` 补齐正反用例）、集中 IPC 契约（`src/shared/ipc-contract.js`）或 `checkJs` 类型收紧（修复后执行 `npm run typecheck -- --update-baseline` 单向收紧基线）。修掉存量问题后用 `npx eslint . --prune-suppressions` 收缩豁免文件。
2. **第二层（先红后绿的行为回归测试）**。针对用户可感知的故障路径编写最小行为测试（`src/**/*.test.js`、`mobile/web/**/*.test.js` 或 `vendor/**/tests/`），先在未修复代码上复现预期失败，再应用根因修复验证转绿；测试描述标明对应议题或缺陷场景，断言用户可观测结果而非内部私有分支。
3. **第三层（上游合并差异锁）**。凡修改 `vendor/deepseek-harness/` 内的桌面行为或缺陷修复，必须在 `src/shared/harness-desktop-forks*.js` 登记非空 `includes`/`excludes` 标记或装配条目，并在 `src/shared/harness-desktop-forks.test.js` 验证，杜绝下次 `npm run sync:harness` 三方合并时被上游静默覆盖。
4. **第四层（功能契约与自动门禁）**。修复改变了长期用户行为不变量时，同步更新 `docs/features/` 对应功能卡（新卡须登记进 `docs/features/README.md`）。PR 提交后由 `.github/workflows/test.yml` 的 `scope` 与 `tools` 门禁自动执行 `npm run docs:check` 与 `npm run check:guards`，校验自定义 ESLint 规则单测覆盖、功能卡索引同步、Cursor 规则作用域及上游差异锁非空。确实无法添加自动回归锁的场景，必须在 PR 的 `## Regression guard` 段写明技术原因。

### 运行应用

`npm start` 先重建过期的 client 产物再启动 Electron；宿主环境若设有 `ELECTRON_RUN_AS_NODE`，需从启动环境中移除。产品运行时改动后重启仓库应用；文档和工具改动不需要启动。

源码 Electron 接受 `--background`：显示首个 main/launcher 窗口但不抢激活，随后用户进入仍保持正常焦点行为；恢复、更新确认和正常退出仍可要求注意。旧版已在运行的 owner 不支持该旗标，先正常退出该实例再启动新源码。

vendor web 构建对 `apps/web` 之外的包报 TS6059/TS6307 时，先在 vendor 目录执行 `node node_modules/typescript/bin/tsc -b apps/web --clean` 清除过期增量状态再重建；不要改 web 项目的文件列表掩盖错误。

Windows 工作区若曾由桌面端 ACL 沙箱写入常驻 `Low Mandatory Level` 与 `S-1-4-*` capability SID，可执行 `npm run sandbox:revoke -- --status` 只读查看状态与残留 SID；需撤销当前工作区或曾改名目录遗留的全部授权时，使用 `npm run sandbox:revoke`（可加 `--all`、`--write-sid <sid>`、`--dir <path>`、`--json`）。

## 定期全面审查

每个大版本或每季度安排一次全面审查：按安全、生命周期、模块边界、构建发布与用户路径分路检查，先用 `npm run health` 保存可比较的指标（含 ESLint 豁免、`structure-baseline.json` 生产复杂度预算、超长文件与 `typecheck-baseline.json` 分级诊断数），再由未参与实现的审查者独立复核。发现的问题进入 GitHub Issues，写明用户影响、复现方法和实际验证；先约定本轮收尾范围，新的低优先级问题留待后续，不因审查持续扩张任务。指标变化用于定位问题，不替代真实应用走查，也不宣称达到指标就没有缺陷。

`npm run typecheck` 保留 strict checkJs，并按 Node、独立 DOM 模块及两个经典脚本页面分别检查。启动器和桌宠的分文件脚本在各自页面内共享词法变量，检查项目使用同样的页面作用域；剩余类型诊断按实际位置记录在 `scripts/typecheck-baseline.json` 中，基线只减不增。

## 错误与诊断

可恢复失败沿现有结果或状态返回给发起操作的界面，说明失败的操作与下一步（例如检查应用数据目录写入权限、解锁系统密钥库、从启动器重试）。后台失败使用已有日志；主进程的启动与恢复诊断走 `DshManager.log`，格式为 `[source] message`，由启动器日志及导出启动日志入口读取。SSH 插件使用 Cordis logger；页面和独立 QA 工具使用带组件前缀的 console，保留在对应进程的诊断输出。不同进程的日志不汇总到新的全局文件，不把完整凭据写入错误提示。主进程和 renderer 崩溃报告位于 Electron `app.getPath('logs')/crash`，源码启动器自身的紧急日志位于其 logs 目录。

ESLint 的 `no-empty` 禁止未说明的空 catch，`whaleisle/no-empty-promise-catch` 同样检查 Promise 的内联空处理器。取消、释放已关闭资源、只观察已返回给调用方的 Promise 等情况可在块内写明具体原因；注释豁免仍需代码审查，lint 不能判断理由是否真实。不要为了消除诊断把用户操作改成成功结果。

## CI 与发布

### 性能调查

`node scripts/measure-desktop-runtime.mjs --out <新结果目录>` 在已执行 `npm run setup` 的源码环境中启动真实 Electron，用独立配置与 Git 工作区测量首次启动至工作台、经 `shell:restart` 重启至工作台、主线程 25 ms 心跳的最大延迟，以及 Electron 进程工作集的采样峰值总和（不含独立 Harness Node 进程）。首次启动保留操作系统缓存，不等同于清空磁盘缓存的冷启动。`--previous <report.json>` 对比同平台与架构的上次成功结果；源码快照可用 `--source-root <已准备目录>` 只读复用。正常或失败退出后先等待子进程结束，再回收临时配置；日志、原始采样和摘要留在结果目录。报告同时保留总峰值那一刻的进程 PID、Electron 类型和工作集分解，不能把不同时间的各进程峰值相加当作总峰值。

调查预算在 `scripts/desktop-runtime-budgets.json`：启动与重启各 30 秒、主线程最大延迟 200 ms、Electron 工作集峰值 1024 MiB。预算在测量前登记，超出时发出 CI 警告并显示实测值；它们是定位问题的线索，不是产品服务承诺，也不作为普通测试的时间断言。`Desktop performance trend` 每周一与手动在三平台运行，保存 90 天原始报告并与上次成功结果比较。超预算项以报告、平台和源码身份进入 Issue 后再做优化。

原有 `scripts/measure-desktop-lifecycle.mjs --profile c1` 继续只测隔离 Node 进程中的导入与目录列举热路径；其结果不能替代真实 Electron 启动、重启或主线程测量。

`test.yml` 在 PR、main 推送及手动运行时提供开发反馈。`scope` 作业对所有变更快速执行 `verify-md-links.mjs` 与 `check-regression-guards.mjs`，纯文档修改不触发重型产品构建。产品改动在 Windows 上构建实际分发 profile、运行行为测试、生成安装包并启动打包后的应用；上游行为与原生窗口检查按影响选择。版本号变化的 main 推送会同时构建 macOS 安装包，其他时候按需手动启用。

main 的开发 CI 成功后，`release.yml` 使用该次构建的原始资产。package.json 的版本高于已发布版本时自动发布；版本未增加则不发版。上传失败重试分发，不重编译。具体操作见[发布说明](../handbook/modules/release-process.md)。

不再要求候选计划、固定人工全表、验收 JSON、签字字段、验证日期刷新或累计失败计数表。真实缺陷、数据与权限边界仍按用户影响处理；测试记录只能证明实际执行过的行为。

## 项目知识

- [产品手册](../handbook/README.md)：模块、架构和操作入口。
- [功能资料](../features/README.md)：需要长期保持的用户行为与桌面差异。
- [领域词汇表](../../GLOSSARY.md)：桌面与端云协同统一术语。
- [设计语言](../design-language.md)：视觉规范。
- [历史决定](../decisions/README.md)：重要取舍原因与归档索引。

同一个事实只在负责位置维护。AGENTS、rules 和技能只负责按作用域导航，不能再各自增加一套流程，禁止在功能型 `.cursor/rules/*.mdc` 上开启全局 `alwaysApply: true`。普通修复写在 PR 中；产品契约改变时更新对应资料，不要求先建卡才能开发。内部资料统一使用中文维护，不再保留 `.i18n.yaml` 或内部 `.en.md` 副本（由 `npm run check:guards` 守卫）；面向外部读者的双语说明（根目录 `README.md` 英文默认、`README.zh-CN.md` 中文版，以及 `CONTRIBUTING.en.md`、`.github/release-notes.en.md`）按需更新。

### 双仓协同与文档防膨胀边界

Wisle 桌面端（本仓库）与独立轻量云端（`Wisle-Cloud`）采用双仓分治（架构决策见 [Wisle 云端架构决策](../decisions/proposed/2026-12-01-wisle-cloud-architecture.md)），共同遵守三条文档治理红线：

1. **协议单一真相源**。端云共用的 `/api/v1/*` REST 契约、WSS 设备隧道消息、Portable Session Bundle、Cloud Mobile Gateway v2、Cloud Confirmation 与错误码在 `Wisle-Cloud/docs/protocol/` 维护唯一定义；桌面端只在 [产品手册](../handbook/README.md) 与对应功能卡记录本机状态机、OS 密钥库凭据隔离（`cloud-session.json` / `cloud-devices.json`）及 Fail-closed `.seal` 信任边界，不跨仓复制整份接口表。
2. **当前态与过程记录隔离**。仓库只长期保留当前态契约（`GLOSSARY.md`、`docs/handbook/`、`docs/features/`）和高信噪比 ADR（`docs/decisions/`）。阶段性施工计划、单次 QA 跑批输出与截图贴在对应 Issue 或 PR 中，不再向仓库堆积碎片化过程文件。
3. **跨仓变更联动检查**。涉及端云鉴权、凭据云同步或隧道权限分级的修改，需在各自仓库补齐协议边界单测并在 Issue 中互链追踪（遵循 [议题追踪规范](../agents/issue-tracker.md)）。

## 上游合并与差异保护

先查看 `vendor/harness-upstream.json` 和 `src/shared/harness-desktop-forks.js`，识别本地桌面差异；位置标记不能证明功能仍然正常。

1. 对照旧 pin 到目标版本的上游变化，以及当前 vendor 相对旧 pin 的本地修改；`npm run sync:harness -- --dry-run --ref <ref> --sha <sha>` 可预演。
2. 查看交集及受影响的配置消费者、生成资源和实际装配。没有 Git 冲突也要理解行为变化。
3. 保持已交付能力、用户数据和权限约定。上游提供等价实现时可替换本地补丁；涉及功能删减或产品取舍时由用户决定。
4. 验证本次影响的用户路径，更新 pin、差异位置和相关资料。上游带回的治理、hooks 和测试惯例不自动成为本项目流程。

## 验证结果

区分产品故障、测试工具错误和环境缺失；不能把未执行说成通过。UI、安装、数据保存等行为需要对应的实际观察，单测不能证明所有操作。报告实际改动、已观察结果和剩余问题即可，不建立第二套审批或证据平台。截图和录屏贴在 PR 或 Issue 里，不提交进仓库；历史 QA 汇总索引见 [docs/qa/results/README.md](../qa/results/README.md)。
