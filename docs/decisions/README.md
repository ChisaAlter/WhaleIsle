# 决策记录

这些资料保存重要取舍、缺陷根因教训和架构演进背景。当前开发与防回归工作方式由 [维护说明](../maintenance/README.md) 负责。

## 目录结构

- **活跃提案（`proposed/*.md`）**：当前待落地或正在推进的重大架构与产品决策：
  - [proposed/2026-12-01-wisle-cloud-architecture.md](proposed/2026-12-01-wisle-cloud-architecture.md)：Wisle 云端能力、双账号解耦、单侧栏混排与混合执行正式架构（取代 [2026-11-29-whaleisle-cloud-route-b.md](proposed/2026-11-29-whaleisle-cloud-route-b.md)）
  - 历史未推进提案已合并归档至 [proposed/ARCHIVE-2026-09.md](proposed/ARCHIVE-2026-09.md)
- **已落地决策分类账本（`implemented/`）**：按领域合并索引历次架构、产品、流程与缺陷修复根因，完整原始单文件可通过各条目标注的 Git 历史提交查阅：
  - [implemented/architecture.md](implemented/architecture.md)
  - [implemented/bug-fix.md](implemented/bug-fix.md)
  - [implemented/product.md](implemented/product.md)
  - [implemented/process.md](implemented/process.md)
- **已归档与被否决记录（[archived.md](archived.md)）**：已被新设计替代或明确拒绝的历史方案索引。

## 维护原则

只有以后确实需要知道“为什么这样做”的长期决定才值得新增记录（可参考 [_template.md](_template.md)）；普通实现与日常修复直接写在 PR 与对应回归测试中。新增文档统一使用中文，不做格式门槛或双语配对。
