# 功能历史验证与演进归档

本文件合并归档 61 张功能卡的历史验证批次记录。原功能卡文档已在文档审计中退役并以可执行测试与回归闸门替代（原卡片快照见 [cdabbf2d0a0](https://github.com/ChisaAlter/WhaleIsle/tree/cdabbf2d0a0/docs/features)）。

## _kill-http-remote

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/_kill-http-remote.md)

- 自功能卡 docs/features/_kill-http-remote.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-17 — 治理迁移转正：负契约卡，防 HTTP 老栈复活

## account-browser-sign-in

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/account-browser-sign-in.md)

- 自功能卡 docs/features/account-browser-sign-in.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-24 — 账户插件 82/82、定向类型检查、治理 6/6、文档 8/8 通过；源码桌面重启后 CDP 确认 `shell.openExternal` 可用且 IPC 校验生效。当前账户已登录，未退出账号重做实机授权。

## account-settings-entry

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/account-settings-entry.md)

- 自功能卡 docs/features/account-settings-entry.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-23 — 账户菜单「远程」打开原配对弹窗，Esc 关闭后焦点回到账号按钮；源码应用 CDP 确认侧栏旧入口为 0。相关测试 76/76、两个插件类型检查、治理 6/6、文档 8/8 通过；完整官方构建被另一项未跟踪的 `titlebar-fit.e2e.ts` 导入 Host 脚手架挡住，客户端资源与 Web 已单独构建。此前 2026-09-23 — 隐藏深链触发点恢复 settings-jump 打开桌宠分区，设置壳

## background-gradient

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/background-gradient.md)

- 自功能卡 docs/features/background-gradient.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-23 — 弹窗预览复用画布光斑规则，草稿在无关主题发布期间保留；真实 Electron 窗口验证混沌 / 300% / 1 个的预览、保存、重开持久值，并恢复原设置；ui-theme 定向测试通过。此前 2026-09-17 — 轨迹页画布改透明，终端 pane 混色；2026-09-14 — 安装默认开（极光色板、190% 速度）

## boot-page

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/boot-page.md)

- 自功能卡 docs/features/boot-page.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (async links)**: 2026-09-29 — 链接恢复让出主线程，既有日志每五秒报告完成数/总数和耗时，取消不触发重新解压；定向 148/148，详见 QA。

## chat-cold-rows

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/chat-cold-rows.md)

- 自功能卡 docs/features/chat-cold-rows.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-11-01 — 隔离实例 + 假模型，对话在线增长到 156 行、约 2 万个 DOM 节点（总高约 15.4 万像素）。一次发送 1.8 秒窗口内的样式+布局耗时 862–1121ms → 357–392ms；单次样式重算波及的元素 约 2.1 万 → 约 1300；最长单任务 244–433ms → 60–83ms；对话总高与「全部强制渲染」完全相同（每行被跳过时的高度与真实高度相差 0.011px）；每次滚轮 400px

## close-behavior

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/close-behavior.md)

- 自功能卡 docs/features/close-behavior.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-27 — 首次隐藏改一次性系统 toast（指明设置入口），关窗路径零弹窗；`background-notice` + `close-behavior` 定向测试 4/4 + 3/3 通过

## composer-beam

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/composer-beam.md)

- 自功能卡 docs/features/composer-beam.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-23 — 合并回归恢复 InputBar 的 `.cardBody` 层级与纵向布局；beam 定向 6/6 通过，真实像素门禁待重跑。此前 2026-09-12 — 设置面板预览区改为 `.previewStage` sticky 置顶（不透明 layer-2 底 + 底部发丝线，滚动调色板/控件区时预览常驻可视）；调色板色条按 `draft.hue` 同步 `hue-rotate`，色条所示即偏移后的实际生效色，消除

## composer-dock-stability

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/composer-dock-stability.md)

- 自功能卡 docs/features/composer-dock-stability.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-11-03 — 队列卡可拖动排序：真实 Host + 真实 Chromium 的 `apps/web/tests/queue-reorder.e2e.ts` 通过（拖到最后一行下半部、方向键上移，Host 各只记一条 `agent/inbox/spliced`，没有新开轮次，焦点留在把手上）；`ui-conversation` 队列卡 44 项、`agent-loop` inbox 8 项、`session-controlle

## composer-draft-transition

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/composer-draft-transition.md)

- 自功能卡 docs/features/composer-draft-transition.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-10-18：滑动改为在发送那次提交内直接开始，不再由定时器放行；会话标题与对话内容以 swap 淡入；上一条回复的操作行保持到新回复完成。首次发送几何回归 5/5、草稿滚动 e2e、ui-chat / ui-conversation 1953 项测试通过；真实 Web 逐帧截图确认不再停在半空、操作行不随发送消失。更早记录见 Git 历史。

## composer-family-width

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/composer-family-width.md)

- 自功能卡 docs/features/composer-family-width.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-10-18 — 宽度联动 e2e（composer-resize-dock）改用上游已迁移的 `snapshots/web/live-interactions/session.v3.jsonl`，并按当前脚手架使用认证地址与 `[data-composer-input]`，重新通过；删除只被它使用的旧 v2 fixture。此前 2026-09-10 — 同步 `dsh-v0.1.5-rc.1`：统计行随上游 StatsLin

## composer-stats-peak-valley

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/composer-stats-peak-valley.md)

- 自功能卡 docs/features/composer-stats-peak-valley.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-29 — 三开关并发修复：144 项定向测试、正式构建通过；实机全部 8 组合 / 24 次连续交错切换无回跳，保存重载一致（连续切换、重载）。此前同日即时开关修复：109 项定向测试通过，正式构建（含类型检查）通过；桌面重启后关闭 9ms / 开启 13ms，重新加载分别保留关闭 / 开启状态（实机结果）。此前 2026-09-10 — 同步 `dsh-v0.1.5-rc.1`：峰谷 dock/settings 行与注

## composer-typing-fx

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/composer-typing-fx.md)

- 自功能卡 docs/features/composer-typing-fx.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-13 — IME 提交也播 echo + 回显/光标颜色设置（主题/6 内置配色/自定义双色）；typing-fx 相关 4 个 spec 55 全绿

## cursor-effects

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/cursor-effects.md)

- 自功能卡 docs/features/cursor-effects.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-15 — ui-theme 相关 specs 159 pass（含 legacy slug `pixel-trail`/`splash-cursor` 迁移断言）+ `tsc -p packages/client/ui-theme` 无错；slug 改名 `trail`/`splash` 后实机未复验

## custom-instructions

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/custom-instructions.md)

- 自功能卡 docs/features/custom-instructions.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-16 — 首验通过：694 项 ui-conversation 测试 + host/client typecheck 通过；真实 Electron + 真实模型两轮请求，session 日志确认 system prompt 末尾含指令原文（`{{tone}}` 字面保留），模型两轮均以 `{{tone}} FOX` 结尾；settings.yaml 持久化确认

## data-import

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/data-import.md)

- 自功能卡 docs/features/data-import.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (optional entry)**: 2026-09-29 — 可选来源不再阻断自动启动或覆盖首页；中断恢复与不可读 journal 仍 fail-closed。启动门禁和恢复定向 75/75；导入扫描与迁移逻辑未改变。2026-09-29 实机复测：隔离空桌面在有 72 个可导入 `~/.agents/skills` 技能时仍直接进入工作区并记录 `ok:true`，未跳导入页。见 `docs/qa/results/2026-09-29-four-fix-live/`。

## desktop-branding

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/desktop-branding.md)

- 自功能卡 docs/features/desktop-branding.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (window icon)**: 2026-10-01 — 属性顺序与通知定向测试 23/23；`36839675533` 安装版单变量 A/B/A 证实 `SHCNE_DELETE`（旧路径,NULL）首启为鲸鱼而 `SHCNE_RENAMEITEM` 为白色文档。正式候选 `36864734935`（`3af7fb6c`）安装版实测：迁移精确执行（原字节备份、DELETE 通知、源码侧不再生成 Electron.lnk），干净 Explorer 会话下任务栏为鲸鱼头

## desktop-build-runtime

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/desktop-build-runtime.md)

- 自功能卡 docs/features/desktop-build-runtime.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (release process)**: 2026-10-02 — 固定源码 SHA、CI 前置和原包晋级定向验证、文档门禁通过，详见 发布流程验证记录。未重建正式发行包，未运行新的 GitHub Actions。

## desktop-launcher

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/desktop-launcher.md)

- 自功能卡 docs/features/desktop-launcher.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (no failure popups)**: 2026-11-08 — 失败不再弹窗：渲染崩溃、无响应、加载失败不再弹「界面异常」确认，改为自动重载（2 分钟内最多 3 次，依次等 1、3、8 秒；无响应满 30 秒才重载），仍失败则在该界面内显示失败页（诊断路径 +「重新加载」）；启动器进程的致命错误只写日志与崩溃报告后退出，不再弹原生错误框；组件操作失败写在组件行、更新检查失败写在检查按钮下；启动失败后迟到的新版本只出现在首页更新卡，不再弹询问。`renderer-recove

## desktop-live2d-pet

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/desktop-live2d-pet.md)

- 自功能卡 docs/features/desktop-live2d-pet.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-10-21 — 用量口径改为 Magpie 定义（token = 未缓存 input + output，缓存读写单列），存在 `usage.jsonl` 时优先聚合 `agent==='dsh'`，日志回退跳过 fork 继承前缀，`growth` 迁移到 `accountingVersion: 2`（保留 points，重置计数与账本）；`pet-growth.test.js` 38/38、相关既有套件全绿。此前 2026-

## desktop-pet

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/desktop-pet.md)

- 自功能卡 docs/features/desktop-pet.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-18 — fallback 图换鲸鱼娘徽标：`pet.html` 的 `pet__image` 由 `assets/whale.svg` 改 `assets/pet-head.png`（白底圆角方块 + 全身立绘，`pet.css` 加 `object-fit:cover`+`border-radius:50%` 贴进圆形按钮）；`whale.svg` 无引用已删。旧记录：2026-09-13 — `DESKTOP_PE

## desktop-welcome

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/desktop-welcome.md)

- 自功能卡 docs/features/desktop-welcome.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-29 — first-run opt-out: 27 account client tests + 27 preload/smoke tests passed; official client rebuild and fresh-profile source smoke passed without automatic dismissal (workspace, PTY, titlebar hits). Packagin

## directory-picker-drives

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/directory-picker-drives.md)

- 自功能卡 docs/features/directory-picker-drives.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-15 — host 侧 `volumeListing`/`probeDrive` 落地并重建 `lib/`；vendor focused spec 103 项通过（browse service 15、seam 2、client browser 83、flow 10、workspace-controller 8 中相关项），`node --test src/shared/harness-desktop-forks.test

## dsh-home

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/dsh-home.md)

- 自功能卡 docs/features/dsh-home.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-08-25 — `dsh web` / `dsh plugin` 子进程环境的公共部分（DSH_HOME 覆盖、Electron 变量清理、DEEPSEEK_* 门禁、PATH extras）合并为单实现 `src/shared/child-spawn-env.js`；行为不变，`spawnEnv` / `pluginEnv` 只保留各自的 PATH 顺序与附加项

## dsh-tools

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/dsh-tools.md)

- 自功能卡 docs/features/dsh-tools.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-19 — 核心集合 192 文件 / 4462 通过 / 5 跳过；畸形工具调用 keyless dsh 回放通过；修正 compact tool-call fixture 的合法 id/name，保持严格校验与持久化记录契约。真实 API、安装包、双 SDK 快照与逐文件覆盖率未作本次验收。

## git-titlebar

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/git-titlebar.md)

- 自功能卡 docs/features/git-titlebar.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (session menu)**: 2026-10-06 — 会话头部恢复「…」中的下载日志与反馈；4 个定向测试文件 18/18 通过。Windows 源码桌面在标题栏快捷按钮默认关闭、窄窗隐藏 trailing 区的情况下完成 ZIP 下载，ZIP 内包含该示例会话日志；反馈只打开现有草稿表单，未提交。

## harness-upstream-sync

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/harness-upstream-sync.md)

- 自功能卡 docs/features/harness-upstream-sync.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (release catalog)**: 2026-09-29 — 会话统计 dock 的 `statsLine` 注入同步到官方生成的 slot catalog；`gen-client-catalog --check` 与 `gen-third-party-notices --check` 通过。仅生成产物补齐，见 候选记录。

## keyboard-shortcuts

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/keyboard-shortcuts.md)

- 自功能卡 docs/features/keyboard-shortcuts.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-26 — 上游优先拦截落地；`src/main/shortcuts.test.js` 13/13；真机 Ctrl+B 右栏切换验证通过。

## launcher-components

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/launcher-components.md)

- 自功能卡 docs/features/launcher-components.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-28 — 跨平台拒绝 Windows 绝对/驱动器相对入口，registry 定向回归通过；2026-09-25 — 组件平台已落地：`src/launcher/components/`（catalog 扫描 + 安装/启停/更新/回滚/卸载 + pid 存活探测 + orphan 接管 + `before-quit` 回收），`main/ipc-components.js` 经共享表注册，`launcher-compo

## launcher-distribution

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/launcher-distribution.md)

- 自功能卡 docs/features/launcher-distribution.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-24 — 计划与拟议契约已立；功能尚未交付，未运行产品测试。

## marketplace-settings

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/marketplace-settings.md)

- 自功能卡 docs/features/marketplace-settings.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-30 — Windows 普通用户的安装快照保留目录 junction，不再经 `fs.cp` 转成需额外权限的目录 symlink；pnpm 实体文件和包链接失败恢复、成功清理时外部目录保护、快照目标被未知普通目录占据时拒绝覆盖均通过。`marketplace-install.test.js` + `plugins.test.js` 共 85 项通过，无跳过；未运行真实联网 pnpm 或活跃 profile。2026-

## message-edit

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/message-edit.md)

- 自功能卡 docs/features/message-edit.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-19 — 同步 `dsh-v0.1.5-rc.1` 后保留同会话编辑语义并修复一处合并引入的静默失败：surface replace op 随上游改 `startSeq/endSeq`、busy guard 改 `inbox.nextTurn/nextStep`；rc.1 把系统提示词移上表面节点 0 且受保护（仅 system/message 单节点事件可改写），编辑走影回溯曾把节点 0 卷入替换范围导致 turn 静

## metallic-paint

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/metallic-paint.md)

- 自功能卡 docs/features/metallic-paint.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-18 — 默认翻转为关：`metallicPaintEnabled` schema/DEFAULT 默认 `false`，缺席即关；ui-theme 5 个客户端 spec 138 项全绿。此前：2026-09-17 — ui-theme 客户端 specs + tsc client face + 源码审查

## mobile-remote

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/mobile-remote.md)

- 自功能卡 docs/features/mobile-remote.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (project audit)**: 2026-09-30 — LAN 静态页畸形请求 400、后续正常请求 200；仅本机/指定网卡/通配监听的实参、快照和落地 URL 对齐；编译后 remote/mobile/preview、daemon runner 与 stdio guard 合计 Node 74 项（71 pass / 3 skip：Windows 不支持 POSIX SIGTERM、dist 已存在时缺失 dist 分支、文件 symlink 权限），其中真实 

## no-directory-sessions

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/no-directory-sessions.md)

- 自功能卡 docs/features/no-directory-sessions.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-27 — 修复「工作区加载中选无工作目录失效」：`connectScratchCwd` 在 Workspace baseline 未到时排队等待而非抛错，ready 但缺 cwd 时以可见 `createFailed` 失败，owner 销毁立即中止；`openNoDirectory` 与 `openWorkspace` 的提示语义对齐。真机复现另暴露宿主侧故障——残留的 `sessions\_no-cwd\preset

## office-runtime

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/office-runtime.md)

- 自功能卡 docs/features/office-runtime.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-25 — office-runtime 装配 + overlay + kit 闭包 + 预览路由落地；office-runtime.test.js 13/13、harness-controller +3、ui-files/ui-surfaces spec 各增用例全绿；打包 payload（primary-runtime 生成）与格式矩阵实机验收进行中。

## pinned-section

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/pinned-section.md)

- 自功能卡 docs/features/pinned-section.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-11-01 — 隔离实例 + 假模型：「工作区」与「无工作目录」各置顶一个会话，两行同时出现在侧栏最上面的「已置顶」区（最近置顶在前，行内淡色标出所属工作区），原分组里不再重复；折叠/展开该区、取消置顶（回到原分组）、归档置顶会话（离开该区）、重启后保留，都按预期。vendor ui-workspace 13 个文件 560 项通过（含新增 7 项），`tsc --noEmit` 过，`harness-desktop-fork

## plugin-session-navigation

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/plugin-session-navigation.md)

- 自功能卡 docs/features/plugin-session-navigation.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-18 — Host-authoritative blank reuse passed 25 boundary tests, 272 workspace tests, and both real-browser New Session/first-send/reload flows; old logs stayed unchanged. 2026-09-17 — alpha.1 post-merge drift remed

## projects

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/projects.md)

- 自功能卡 docs/features/projects.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Runtime and UI: plugin documentation. Desktop composition: `src/main/dsh-project-desktop.js`. Directory, Git and file authority: `project-environment.js` and `workspace-authority.js`. Native integration uses the existing Team, continuable s
- The stable-header change is covered by `apps/web/tests/project-composer-stability.e2e.ts` through the actual Loader, Project Host, native Team, todo projection and owned Jobs. Nine Host states at 1680, 800 and 390 pixels recorded zero compo

## remote-settings

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/remote-settings.md)

- 自功能卡 docs/features/remote-settings.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (project audit)**: 2026-09-30 — HTTP 畸形 URL/Host 返回 400 且后续请求仍 200；监听实参与快照/配对 URL 对齐；daemon 端口修改触发真实测试子进程重启；TLS 假控件改为只读协议说明。编译后 remote/mobile/preview、daemon runner 与 stdio guard 合计 Node 74 项（71 pass / 3 skip：Windows 不支持 POSIX SIGTERM、dist 

## remote-workspace

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/remote-workspace.md)

- 自功能卡 docs/features/remote-workspace.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-29 — 远程 picker 布局修复：真实组件 Chromium 检查覆盖浅色/深色/窄窗、加载/空机器/机器加载失败/目录失败/正常列表、重试/取消/切换保活，见 `docs/qa/results/2026-09-29-remote-picker/`；另有实机复测：真实桌面弹窗从「本机」切到「远程」后内容区留白、底栏独立、取消按钮可见，失败态保留重试。真实 SSH 未运行。此前：2026-09-20 — B3 持久化

## running-spinner-cost

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/running-spinner-cost.md)

- 自功能卡 docs/features/running-spinner-cost.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-11-01 — 隔离实例 + 假模型，对话在线增长到约 250 行、约 3 万个 DOM 节点，一轮运行中且左栏有一个转圈。改前（248 行/3.1 万节点）页面每秒帧数 40，事件循环延迟（8ms 定时器实际晚多少）中位数 39.0ms、p95 52.5ms；改后真实构建（252 行/2.9 万节点）155 帧，中位数 4.3ms、p95 13.0ms。转圈在 7 个动画时刻（含非 90° 倍数）与旧实现逐像素比较，每通道最

## session-archive

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/session-archive.md)

- 自功能卡 docs/features/session-archive.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (archive filters)**: 2026-10-06 — 恢复列表与搜索的三态归档筛选；5 个现有定向测试文件 297/297 通过，筛选动画重置调整后仅重跑浏览器文件 110/110。Windows 源码桌面实际切换三态、对照相同关键字搜索、从搜索菜单取消归档；归档项点击不恢复、不打开，取消归档不跳转。安装版尚未替换验证。

## session-cost-display

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/session-cost-display.md)

- 自功能卡 docs/features/session-cost-display.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-29 — 三开关并发修复：144 项定向测试、正式构建与实机 8 组合 / 24 次连续切换通过；费用门控和峰谷自动检测符合原契约，保存重载一致（实机结果）。此前 2026-09-13 — **卡片宽度改为按内容撑开、只受视口边距限制**：`.panel` 去掉 440px 固定上限，只剩 `width: max-content` + `min-width: min(300px, calc(100vw - 24px))`

## session-idle-release

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/session-idle-release.md)

- 自功能卡 docs/features/session-idle-release.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-10-30 — 隔离测试实例 + 用户会话副本（910 个会话、1.56 GB）实测，见下方 Gates

## settings-select

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/settings-select.md)

- 自功能卡 docs/features/settings-select.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-23 — 同步 `dsh-v0.1.7-alpha.2` 后，ModelsSection 的 Add provider 值选择恢复 `SettingsSelect variant="block"`；模型设置与插件设置定向 Vitest 共 340/340 通过，官方构建和桌面源码冒烟通过，ui-primitives 全套 1226/1226 通过。此前 2026-09-10 — 同步 `dsh-v0.1.5-rc.1`：

## sidebar-mask

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/sidebar-mask.md)

- 自功能卡 docs/features/sidebar-mask.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-14 — 安装默认改为开（`sidebarMaskHidden` 默认 true）；vendor ui-theme 定向 specs（theme / settings-store / appearance-section / boot-theme）+ ui-layout theme-presenter spec

## skills-groups

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/skills-groups.md)

- 自功能卡 docs/features/skills-groups.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-08-29 — vendor 51/51（含乐观回显/不折叠用例）+ fork 门禁 10/10，运行时已部署

## surfaces-work-loops

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/surfaces-work-loops.md)

- 自功能卡 docs/features/surfaces-work-loops.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (Files guide)**: 2026-10-01 — 真实 Guide / registry / controller / keyed body 与持久布局恢复 9/9，既有 adapter / apply 16/16；窄 lint、ui-files 类型构建与 client catalog 检查通过。唯一目录 guide、旧查看器兼容目录标题、所属 Session 与隐藏/浮窗状态、有效草稿边界通过。

## task-protection

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/task-protection.md)

- 自功能卡 docs/features/task-protection.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (job registration)**: 2026-10-02 — 固定安装候选 36912364842 的真实模型命令轮出现 `unknown job [object Promise]`。任务准入包装器错误改变 `JobRegistry.start` 的同步合同；旧实现三条行为回归均失败，修复后插件定向 16/16 通过。当前源码隔离 CLI Host 挂载同一任务保护 overlay，真实 pwsh 执行 `Write-Output` 返回字符串 `pwsh-1`，输出匹配

## terminal-drawer

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/terminal-drawer.md)

- 自功能卡 docs/features/terminal-drawer.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-20 — Checkpoint B2 PTY 负路径覆盖：`registerPtyIpc` 以 sender 代际表替代“创建后即记账”，`shell:pty-create` 在 `await` 之后复检 `isCurrent`（sender 表身份 + 代际 + 未销毁）；renderer 在创建未完成时**销毁**或**跨文档导航**，迟到 PTY 立即 `kill` 并抛 `ERR_DSH_IPC_SENDER`，

## tool-result-images

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/tool-result-images.md)

- 自功能卡 docs/features/tool-result-images.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-10-17 — focused `ui-tool` specs; source-app `read_image` metadata, gallery/lightbox and history at normal and minimum window sizes

## transparent-theme

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/transparent-theme.md)

- 自功能卡 docs/features/transparent-theme.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-17 — 终端 pane 改为独立 `terminalOpacity` 设置（40–100，默认 75 = `TERMINAL_PANE_MIN_SOLIDITY`），不再跟随玻璃滑杆；低于 75 时设置页提示 TUI 选中行可读性而不钳制。`ui-theme` 定向 spec（wallpaper / theme / settings-store / appearance-section）全绿。此前同日 — 终端 pan

## update-center

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/update-center.md)

- 自功能卡 docs/features/update-center.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-10-29 — 隔离 profile 的源码应用 + 本地假发布源（Range/ETag、限速）端到端：检查后自动后台下载、暂停（7.76 MB 落盘）、退出并重启后恢复为「已暂停」、继续时服务器收到 `bytes=7759462-`、整体 SHA512 一致、进入「已准备好」、安装命令启动安装程序；浮层截图核对下载中 / 已暂停 / 已准备好三态。增量规划用 CNB 真实 0.3.10→0.3.11 blockmap 算得 

## usage-stats

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/usage-stats.md)

- 自功能卡 docs/features/usage-stats.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-10-21 — **总量改 Magpie 口径 + 可选账本数据源**：`total` = 未缓存输入 + 输出（缓存读写仅独立成桶展示，绝不并入），`totalsFrom`/`sortedModels`/`buildDayWindow`/`recentTotals`/会话排行/环形图/CSV 导出同一规则；新增 `src/host/magpie-usage.ts` 折叠 `agent=dsh` 账本（模型键 = 网关 `re

## vendor-notes

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/vendor-notes.md)

- 自 vendor/README.md 迁入（2026-11-17，议题 #458）；以下为该文件原有的历史修复说明段落，原样保留（相对链接按新位置调整前缀）。
- The desktop audit repairs Files draft/close protection, verbatim selection transfer and Session-aware path routing; remote settings now reflect effective binding/daemon ports and disclose LAN HTTP; macOS update feedback describes manual DMG
- The desktop session-statistics strip consumes the Interface switch's live preference through its composer dock, so hiding figures does not wait for Host persistence. See the live toggle repair.

## vision-fallback

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/vision-fallback.md)

- 自功能卡 docs/features/vision-fallback.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-23 — 适配 0.1.7 配置表单：识图路由 live 字段、Models 控件写入条目与旧 `settings.yaml` 导入恢复；实机发现并修复模型目录读取缺少 `remote.session` 注入。显式 profile override 优先于旧备份的 5 个定向用例、settings 包 tsc 通过。真实 API 和安装包待验收。此前 2026-09-05 核心集合 173 文件 / 3668 通过 / 

## wallpaper-gallery

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/wallpaper-gallery.md)

- 自功能卡 docs/features/wallpaper-gallery.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-01 — pin 提交误截 UTF-8 后已从 `6e91ea69` 恢复 `appearance-section.client.spec.tsx`（保留 0.1.2 store/session 导入）；定向 vitest 31/31。此前 2026-08-25 — `qa:source` 首次云端全绿（出网 Linux + xvfb，英文局点）：`appearance.localCrop`/`gallery.confi

## whale-assistant

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/whale-assistant.md)

- 自功能卡 docs/features/whale-assistant.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-29 — 默认启用（显式关闭保留），缺省配置实机确认侧栏入口与助理字段加载；获准重启先显恢复页，Windows 进程清理异步；324 项定向测试通过，隔离实机切换无超过 500ms 主线程停顿（总重启仍约 25s）。2026-09-29 实机复测：真实模式选择器无隐藏预置；缺省配置经真实 IPC 返回 `whaleAssistantEnabled:true`，侧栏入口与助理开关可见。见 `docs/qa/results/

## window-motion

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/window-motion.md)

- 自功能卡 docs/features/window-motion.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified**: 2026-09-29 — 44 定向通过；全量 2823 通过/2 跳过。真实工厂四角桌面像素（激活/失焦/resize/还原）、DWM 非客户区关闭、Win32 IsZoomed 与实际 IPC 通过；1px 物理描边与 alpha AA；100%/125%/150%/200% Electron 缩放检查通过。slim 打包/ASAR 原生桥通过；真实多屏和系统动画关闭矩阵未重跑

## windows-installer

[完整历史记录 (04584c4482e)](https://github.com/ChisaAlter/WhaleIsle/blob/04584c4482e/docs/history/windows-installer.md)

- 自功能卡 docs/features/windows-installer.md 迁入（2026-11-17，议题 #458）；以下为该卡原有的历史验证与变更记录，原样保留。
- Field: Value
- **last verified (release process)**: 2026-10-02 — 原始包身份、验收校验和单次 smoke 工作流接线定向验证通过，详见 发布流程验证记录。本机 3 项符号链接测试受 EPERM 限制；未生成或安装新候选。
