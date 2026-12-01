# 文档语言

内部维护资料、架构决策、研究报告与功能卡片统一使用中文维护，不再保留 `.i18n.yaml` 摘要文件或 `docs/**/*.en.md` 内部双语副本（由 `npm run check:guards` 自动守卫，防止废弃伴生文件回流）。

面向外部读者与发版渠道的公开文档保持双语：根目录 `README.md` 默认使用英文并提供 `README.zh-CN.md` 中文版，`CONTRIBUTING.en.md` 与 `.github/release-notes.en.md` 随对应公开内容变化按需更新。
