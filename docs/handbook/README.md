# Wisle 产品手册

中文产品与架构综合视图，记录当前态蓝图、流程、模块入口与验证方式，供开发者与 Agent 定向定位代码；长期用户行为契约以 [功能资料](../features/README.md) 为准，开发与防回归流程以 [维护说明](../maintenance/README.md) 为准。

## 读者路径

| 你想… | 先读 |
| --- | --- |
| 搞清进程与表面怎么拼起来 | [blueprint.md](blueprint.md) |
| 搞清会话/插件目录在哪、是否读 `~/.dsh` | [modules/dsh-home.md](modules/dsh-home.md) |
| 跟一条端到端用户路径 | [flows/](flows/boot-to-ready.md)（冷启动先进启动器） |
| 改某一能力、找文件与验证入口 | [modules/](modules/overview.md) |
| 查 `window.shell` / 设置 id / main 文件 | [appendix/](appendix/shell-api.md) |
| 修改已有功能并防止 Bug 回归 | [../features/README.md](../features/README.md) 与 [Bug 修复防回归闭环](../maintenance/README.md#bug-修复防回归闭环) |
| 发版与构建校验 | [发布操作流程](modules/release-process.md)；历史验收步骤参考 [用例库](../qa/production-acceptance-test-cases.md) |

## 与其他文档的分工

| 层 | 职责 | 本手册是否替代 |
| --- | --- | --- |
| 本手册 `docs/handbook/` | 蓝图、流程、模块当前态 | 否（自身） |
| [docs/features/](../features/README.md) | 长期用户行为契约、桌面差异与关联验证入口 | 否 |
| [docs/design-language.md](../design-language.md) / [motion.md](../motion.md) | 视觉与动效强制规则 | 否；模块只链接 |
| [docs/decisions/](../decisions/README.md) | 决策记录（为什么这样做及被否方案） | 否；手册只写当前态 |
| [docs/superpowers/ARCHIVE.md](../superpowers/ARCHIVE.md) | 历史设计与施工归档索引（活跃方案保留在 `specs/`） | 否；定稿事实收进手册与功能卡 |
| [docs/qa/production-acceptance-test-cases.md](../qa/production-acceptance-test-cases.md) | 历史实机验收操作步骤参考 | 否 |
| [vendor/deepseek-harness/docs/architecture.md](../../vendor/deepseek-harness/docs/architecture.md) | Harness 上游 agent-loop / Cordis 架构 | 否；不抄上游百科 |

## 目录

### 蓝图

- [系统蓝图](blueprint.md)

### 流程

- [冷启动到就绪](flows/boot-to-ready.md)
- [设置壁纸](flows/wallpaper-set.md)
- [市场安装插件](flows/marketplace-install.md)
- [插件启动恢复](flows/plugin-recovery.md)
- [手机远程配对](flows/remote-pair.md)
- [添加 SSH 远程工作区](flows/remote-workspace.md)

### 模块

- [产品总览](modules/overview.md)
- [桌面 Harness 家目录](modules/dsh-home.md)
- [启动与 Harness 生命周期](modules/boot-lifecycle.md)
- [窗口与 Chrome](modules/window-chrome.md)
- [Preload 与 IPC](modules/ipc-preload.md)
- [工作区与文件系统](modules/workspace-fs.md)
- [Git 标题栏](modules/git-titlebar.md)
- [Surfaces 工作环](modules/surfaces.md)
- [终端](modules/terminal.md)
- [设置导航](modules/settings.md)
- [插件市场](modules/marketplace.md)
- [用量统计](modules/usage-stats.md)
- [桌面宠物（Live2D 鲸鱼娘）](modules/desktop-pet.md)
- [壁纸与外观桥接](modules/wallpaper.md)
- [鲸鱼娘助理（dsh-whale）](modules/whale-assistant.md)
- [托盘、关闭与更新](modules/tray-update.md)
- [远程设置](modules/remote-settings.md)
- [SSH 远程工作区](modules/remote-workspaces.md)
- [手机远程](modules/mobile-remote.md)
- [Wisle Cloud 端云协同](modules/wisle-cloud.md)
- [插件启动恢复](modules/plugin-recovery.md)
- [构建、钉版与发版](modules/build-release.md)
- [设计语言与 Feature Spine](modules/design-and-spine.md)
- [安全模型（威胁模型）](modules/security-model.md)

### 附录

- [`window.shell` 能力索引](appendix/shell-api.md)
- [设置 section id](appendix/settings-sections.md)
- [`src/main` 模块索引](appendix/main-modules.md)

## 章节写法约定

章节按理解当前实现所需的内容组织，通常包含职责、用户路径、架构、实现入口与验证方式，不设页数或空章节要求。事实以仓库代码与现行契约为准；历史链接到提交、决定或 QA 归档索引，不在手册正文累积。维护操作见 [维护说明](../maintenance/README.md)。
