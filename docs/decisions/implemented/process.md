# 工程与发布流程已落地决策账本

本文件合并归档原 `docs/decisions/implemented/process/` 下的 11 份已落地决策摘要。完整历史单文件可通过各条目标注的提交快照（`04584c4482e`）查阅。

## 2026-10-02-release-convergence

**Decision: 以固定候选和影响范围收敛发布** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/process/2026-10-02-release-convergence.md)

- 执行顺序、自动 CI 和治理前置约定已由本地 QA 优先决定替代；以下保留原决定的理由、原包身份约束与历史证据，不作为旧执行方式的授权。
- 0.3.3 多次构建成功后仍未放行；候选不断替换，整表验收、工具误判和环境状态混在同一循环。仅凭源码绿灯遗漏安装问题，而每次局部修复重做全部场景又无法稳定结束。发布需要可执行的范围、真实质量和明确的责任签字。
- 发布操作流程成为唯一当前执行规则。开发期按风险做定向验证，稳定候选执行完整自动矩阵；生成目录和治理前置。候选构建检查最新同 SHA main push 的共享与目标平台 CI，以最近正式版为基线生成不可变计划；Windows 不因非交付 macOS job 失败阻塞，DMG 交付仍要求其测试与安装验收。

## 2026-10-02-maintenance-feedback

**Decision: 维护以当前事实和防复发证据为中心** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/process/2026-10-02-maintenance-feedback.md)

- Hooks 执行约定已由本地 QA 优先决定替代；本文保留维护记录取舍和当时的验证边界。
- 维护系统的格式检查能通过，但近期任务栏问题仍在真实 Shell 会话中出现。记录中的属性、迁移与构建成功没有覆盖可见结果。与此同时，普通行为修复会触发决策三件套、提案评审和多层同步，维护成本与防复发能力不匹配。规则引用校验漏检实际链接；本地 hooks 也不能仅凭安装说明假定已启用。
- 维护总览成为当前执行入口。只为长期架构、兼容性、数据或流程取舍记录决定；普通修复使用现有测试、提交和 QA 证据。已授权工作可直接实施，新内部决定默认单语；已有双语记录和对外配对继续检查。备选只记录真实权衡，不设数量要求。

## 2026-10-02-local-qa-first-release

**Decision: 先完成实现和本地实际 QA，再进行最终 CI** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/process/2026-10-02-local-qa-first-release.md)

- 自动 push/PR CI、文档 hooks、默认全量门禁和三遍相同 GUI 测试把诊断、开发、维护格式和交付混成一条长链。本地锁文件错误也被推到 CI 才发现；文档绿灯没有证明原失败场景已修复。用户明确要求停止这一工作方式。
- 以WhaleIsle 唯一维护准则为执行权威，发布操作说明只细化原包交付，先完成实际实现，再准备并完成必要本地测试、严格 QA 和真实操作，最后才手动 CI。禁止提前准备测试和为假想风险增加产品防御。保持原包身份、实际安装、受影响行为和真实失败边界检查。
- 撤销 push/PR 自动 CI；所有最终测试 job 检出明确候选 SHA。macOS 只在交付 DMG 时选择。删除 fast-checks 与 desktop 测试集的重复回归、hooks 中自动文档检查、默认全量门禁和三遍相同 GUI 执行；相关结构/配对工具保留为按变动手动使用，已有行为测试不删除。

## 2026-10-02-ai-executable-maintenance

**Decision: 维护准则改写为 AI 可直接执行的形式** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/process/2026-10-02-ai-executable-maintenance.md)

- 维护准则的主要读者是 AI 代理，但旧版大多是抽象原则和成串的禁止句，缺少触发条件和例子，代理容易按字面误用或漏用。项目经常合并上游，准则却只有合并原则：没有可照做的步骤，没有从上游改动推出验证范围的方法。准则还规定上游差异记在功能卡里，但当时没有一张卡这样记录，实际起作用的差异索引是 `harness-desktop-forks.js`。
- 另有三处需要澄清：诊断时执行已有命令与新编写复现测试的边界；其他代理不可见的 Codex 本机规则与仓库规则的职责；主要给 AI 阅读的英文配对带来的双侧维护成本。“实现完成前不写测试”与“修复后保留复现”可以顺序执行，并不矛盾。
- 准则开头增加“触发 → 动作”速查表，末尾增加常见错误对照表；正文保留权威、阶段、证据、风险选择和 CI 停止规则，并把会变的当前事实（核心场景数量、Node 钉版迁移、线上工作流迁移状态、hook 细节）移回发布操作说明和 CONTRIBUTING，准则只链接。

## 2026-10-01-release-ui-walk-contract

**Decision: 源码发布验收跟随现行入口与可访问名称** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/process/2026-10-01-release-ui-walk-contract.md)

- 源码发布验收仍观察独立远程侧栏行、未登录账户的旧反馈文案和凭据状态的可见文字。现行产品将远程收束到账户菜单，未登录状态使用「联系我们」，会话日志开关用 `aria-labelledby`，已配置凭据用带可访问名称的图标。旧观察点使真实路径无法通过验收。技能探针在目标页未就绪时也返回对象；第二次推理切换前的停止等待超时又被当作成功，掩盖了实际未就绪状态。
- `release-ui-walk` 解析标准 `aria-labelledby` 名称，开关状态同时支持原生复选框的 `checked` 与受控按钮的 `aria-checked`，未知状态不能当作关闭；继续要求未登录菜单同时提供登录与联系我们。
- 保留 required 步骤 `remote.footerPresent`，其含义按现行账户入口契约解释：账户存在时必须没有独立远程行，点击账户菜单远程项后必须打开原配对弹窗；账户缺席时必须通过侧栏回退打开同一弹窗。

## 2026-09-29-remove-doc-word-limits

**Decision: 取消桌面仓库文档字数门禁** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/process/2026-09-29-remove-doc-word-limits.md)

- 维护系统为四份核心文档设置固定字数上限，必要的契约补充也会导致 `doc-sync` 失败。用户明确要求取消此限制。
- 既有记录审计：透明窗口 OS 圆角遮罩修复部分重叠，曾将设计语言上限提高到 14400；该产品修复继续有效，其字数上限由本决定取消。历史计划和验收日志保留当时事实。
- 移除桌面仓库 `doc-sync` 中的字数门禁，删除对应校验脚本、预算清单和专用测试。四份文档均不再受固定字数限制；维护总览、检查技能与 hook 注释同步更新。此维护流程变更不改变产品契约，不新增 feature 卡，也不修改 vendor 的上游治理。

## 2026-09-29-node24-release-runtime

**Decision: 发布构建使用 Node 24 LTS** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/process/2026-09-29-node24-release-runtime.md)

- `.nvmrc` 自 2026-08-25 保留 22.22.2。用户要求取消旧版本约束，为当前安装包选择合适版本。桌面和 Harness 的 engines 均支持 `^22.19.0 || >=24.0.0`，无需为了兼容性固定在 22。
- `.nvmrc` 更新为 24.21.0。按 2026-09-29 的 [Node 官方发行索引](https://nodejs.org/dist/index.json)和[支持周期](https://github.com/nodejs/Release/blob/main/schedule.json)，这是最新的 Node 24 LTS；Node 26 尚未进入 LTS。使用官方 Windows x64 压缩包，并与同版本 SHASUMS256.txt 核验后构建和测试。本机
- 审计：干净 CI 可移植性修复部分重叠，其依赖准备与测试门禁继续有效。此次仅更新桌面构建及随包 Harness Node 基线；Electron 内置 Node 和 Office 独立锁定的运行时仍由各自版本管理。

## 2026-09-19-feature-card-path-existence-gate

**Decision: Feature 卡 Allowed touch 路径存在性门禁** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/process/2026-09-19-feature-card-path-existence-gate.md)

- `verify-feature-cards` 只校验卡的字段结构（id/status/last verified/必需小节），**从不校验 `## Allowed touch` 里列出的路径是否真实存在**。这造成一个结构性盲区：卡可以引用已被删除或改名的文件而门禁全绿，卡↔代码漂移只能人工撞见。全代码库审查实际发现 3 处此类漂移：`desktop-live2d-pet` 卡列了不存在的 `src/main/pet-dsh-mux.js`、`message-edit` 卡引
- 在 `verify-feature-cards.mjs` 的 `collect()` 中新增 Allowed touch 路径存在性校验，范围刻意收窄：
- **只校验桌面自有文件**（`src/`、`scripts/`、`mobile/`、`tools/`、`assets/`、`build/`、`.github/` 下的具体文件）。vendor 路径已由 `harness-desktop-forks` 的 marker 机制以更强的方式守护，不重复校验。

## 2026-09-19-audit-repair-evidence-gates

**Decision: 审计修复以证据门禁收口** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/process/2026-09-19-audit-repair-evidence-gates.md)

- 本文保留当时的审计证据和副作用边界。自动治理/文档门禁、固定阶段记录和测试准备顺序已由维护系统及本地 QA 优先决定替代；下文不能授权提前准备测试、重复全量检查或为普通修复强制建立决策/证据台账。
- 2026-09-19 的只读审计在脏工作树上运行，无法为每个脏文件建立逐字节的改动前基线；同时它发现的多数缺陷（清单丢失、取消传播缺失、权限策略过宽、验收脚本空转）都属于「本地检查全绿却仍然出事」的类型。若修复只以「测试通过」收口，就无法区分环境失败、既有失败、本轮回归与并发工作造成的阻塞，也无法阻止同一个缺陷以同样的方式再次逃逸。
- 真实运行还有两个同类维护风险。部分验收脚本为了构造测试工作区会执行 `git init` / `add` / `commit`，这与明确的 no-commit 任务约束冲突；为了跑 smoke 临时放宽约束，会让验收过程主动改变自己的前置环境。脏工作树中的并发任务也可能让后续门禁失败；若当前任务为了「把计划跑完」而修复或回滚别人的未提交修改，就越过了改动所有权边界。此时既不能把未执行的后续门禁记成 PASS，也不能在用户已经明确停止工作线后仍把它无限保持为「待完成」。

## 2026-09-17-governance-rules-adoption

**Decision: 移植上游 DSH 治理机制为 DSHD 规则** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/process/2026-09-17-governance-rules-adoption.md)

- 本记录保存最初的官方 DSH 移植来源和取舍。全量配对、自动 hooks、每项非琐碎修改新增记录及机械条款全部进门禁等执行约定已由WhaleIsle 唯一维护准则替代，不作为现行指令；原始理由和历史结果保留。
- DSHD 已有 feature 卡（现行契约）与 `.cursor/rules`（短不变量），但决策的动机与被否方案散落在 `docs/superpowers/` 工作稿里随时间腐烂；规则没有可机检的格式约束；文档无双语一致性机制；外部贡献者入口（PR/issue 模板、CONTRIBUTING、label 分类）缺失。
- 按 计划 移植上游 `vendor/deepseek-harness`（dsh-v0.1.5-rc.2）治理机制：`docs/decisions/` 决策记录树（本目录，生命周期+分类编码进路径）、feature 卡 `status` 枚举化、`scripts/verify-*` 门禁族 + `run-gates.mjs` 聚合（`npm run doc-sync` / `npm run check:governance`）、卡 `## Sources` 必含 `Decisi

## 2026-09-17-bilingual-pairing-contract

**Decision: 全量双语配对机制与迁移棘轮** · [历史原文 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/decisions/implemented/process/2026-09-17-bilingual-pairing-contract.md)

- 本文保留原配对迁移决定的历史理由。当前语言范围以配对规则为准，自动 hooks/CI 与验证顺序已由本地 QA 优先决定替代；下文的全量配对与 pre-commit 迁移要求不再作为当前执行约束。
- `docs/` 下已有 4 对 `.en.md` 副本（README、design-language、motion、release-notes），但没有任何机制保证副本与正本同步——漂移无声发生，英文读者与英文 agent 读到的可能是过期契约。
- 配对三件套：`foo.md` 中文正本 + `foo.en.md` 英文副本 + `foo.i18n.yaml` 确认记录（双方 git blob hash）。`verify-translation-pairing` 机检：三件套齐全、hash 与记录一致、语言切换行（中文侧 `中文 | English` 紧跟 H1；英文侧 `中文 | English`）、结构签名（标题深度序、表行列数、列表种类与条数、code fence 序列字节等值、相对文档链接各指各语言侧）。`--w
