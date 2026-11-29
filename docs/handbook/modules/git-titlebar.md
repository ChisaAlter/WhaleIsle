# 模块：Git 标题栏

## 职责与非目标

**职责：** 标题栏 Git 状态、分支、暂存/提交、推拉、变更请求等。  
**非目标：** 不替代完整 IDE Git UI；不伪造无仓库能力。

## 用户路径

- 看状态与分支菜单 → 切换/创建分支 → stage/commit → push/pull → 开变更请求（若配置允许）。  
- Diff surface 与工作区一致。

## 架构要点

- `git.js` 门面 + `git-exec.js`、`git-diff.js`、`git-remotes.js`、`git-pullrequest.js` 等。  
- 进度事件 `shell:git-progress`。
- 登记刷新事件 `shell:git-workspaces-changed`：`git-workspace-watch.js` 在主进程 watch `dsh-home/storages/`（目录级、防抖、缺失重试；武装成功且注册文件已存在时补发一次，覆盖重试间隙的单次写入），`workspace.json` 变更后推给 harness 窗口；ui-git 订阅（注入 `onWorkspacesChanged`）并即刻 `refresh`，消除首载「登记未落盘 → 状态不可用直到重新聚焦」的空窗。

## 实现入口

原生文件监听可能漏掉启动或目录替换窗口中的写入，因此每 2 秒对登记文件做一次元数据核对。两路共用防抖与 inode/大小/纳秒时间戳去重，不读取会话内容，停止时同时释放轮询。

- `src/main/git.js` 及同前缀模块
- Preload：`gitStatus`、`gitCommit`、`gitPush` 等

## 不变量

- 行为对齐桌面已定 T3/标题栏契约；非仓库时降级而非假成功。
- `shell:git-*` handler 抛错经 `git-ipc-guard.js` 兜底为该通道失败载荷（状态/diff → `null`，其余 → `{ok:false,message}`），renderer invoke 不 reject；进度 toast 不卡 loading。`shell:open-workspace-path` 也在兜底内。
- renderer 侧 `refresh()`/`settleStatus()` 后台 status/fetch/PR 刷新拒绝时按 `null`/`ok:false` 降级、保留上一份快照，不产生 unhandled rejection。
- 标题栏 Git 组只在当前会话有 cwd 且已读到有效状态时呈现；无 cwd、加载中、`null` 或拒绝都不留禁用 Commit / 空下拉。明确非仓库时仍显示「初始化 Git」，登记完成的状态刷新会让控件自动出现。
- 切换到无本地同名的远端行走 `checkout --track --ignore-other-worktrees`，建本地跟踪分支而非 detached HEAD。
- 分支列表 IPC 失败在菜单内区分错误与空列表（vendor ui-git `branch.listFailed`）。
- `safeRefName` 白名单不放宽：白名单外的名字 `gitBranchList` 标 `switchable:false`，picker 禁用该行并提示；拒绝文案说明字符不可安全传递。
- Windows 超时/输出超量用 `taskkill /PID /T /F` 杀 git 子进程树（`git-exec.js killProcessTree`），POSIX 用默认 `child.kill()`；taskkill 缺失/spawn 失败/非零退出一律回退 `child.kill()`。
- Android 工作区胶囊走同一套 git IPC：已登录 `POST /__remote__/shell/git*`，不把 PTY / `writeFile` 暴露给手机。
- 提交前大文件警告由 `gitCheckLargeFiles(cwd)` 提供：读 `git status --porcelain=v1 -z --untracked-files=all` 的路径并 `lstat` 取尺寸，只返回严格超过 100 MiB 的行；不调 `git add`、不写索引，符号链接不跟随，忽略项不出现。`--porcelain` 输出仓库相对路径，故用 `rev-parse --show-prefix` 从已授权 cwd 反推仓库根（不外信第二个根）：根已授权则覆盖整仓（对齐 `git add -A` 暂存整棵树），未授权则只覆盖该 cwd 子树。客户端在对话框打开时扫描，按当前选中路径收窄（未跟踪目录折叠成 `dir/` 时按前缀匹配），关闭对话框作废在途结果；扫描失败降级为无警告。
- PR 目标遵循 gh 的仓库选择，并在查询、创建和创建后查询中显式固定；跨 Fork 的来源与实际目标比较，创建使用 `owner:branch`。自动描述使用目标远程的已拉取基线，缺失时提示先拉取，不回退到 Fork 的基线。
- Git cwd 授权读桌面 `dsh-home` 的工作区登记，允许启动目录的兄弟项目；拒绝把盘符根（`C:\`、`/`）写入白名单。

## 门槛

- QA：`TC-GIT-001` … `TC-GIT-007`

## 延伸阅读

- Feature：[../../features/git-titlebar.md](../../features/git-titlebar.md)
- [../superpowers/specs/2026-08-18-t3-git-tool-verbatim-leftovers-design.md](../../superpowers/ARCHIVE.md#2026-08-18-t3-git-tool-verbatim-leftovers-design)
