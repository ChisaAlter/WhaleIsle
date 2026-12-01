<div align="center">

<img src="assets/icon.png" width="84" height="84" alt="Wisle（鲸屿）" />

# Wisle

<p>
  <strong>鲸屿</strong> · 基于 <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> 的开源社区桌面客户端<br />
  对话、代码工作台、Project 协作、大肥鱼队友与多端远程，收纳于同一窗口。
</p>

<p>
  <strong>中文</strong> ·
  <a href="README.en.md">English</a> ·
  <a href="#下载安装">下载安装</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#从源码运行">从源码运行</a> ·
  <a href="https://github.com/ChisaAlter/Wisle/releases/latest">更新说明</a> ·
  <a href="https://github.com/ChisaAlter/Wisle/issues">问题反馈</a>
</p>

<p>
  <a href="https://github.com/ChisaAlter/Wisle/releases/latest"><img src="https://img.shields.io/github/v/release/ChisaAlter/Wisle?style=flat-square&color=4176E6&label=Release" alt="Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/ChisaAlter/Wisle?style=flat-square&color=64748B&label=License" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Windows-x64-0A66C2?style=flat-square" alt="Windows x64" />
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon-1F2937?style=flat-square" alt="macOS Apple Silicon" />
  <img src="https://img.shields.io/badge/Android-8.0%2B-22C55E?style=flat-square" alt="Android 8.0+" />
</p>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/v0.3.17/zh/hero-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/v0.3.17/zh/hero-light.png" />
  <img src="docs/images/v0.3.17/zh/hero-light.png" width="100%" alt="Wisle 0.3.17 主工作台：左侧大肥鱼队友与工作区，中间对话与代码高亮，右侧实时 Git 差异面板" />
</picture>

<p>
  <sub>社区独立维护，非 DeepSeek 官方产品。服务在本机启动，会话与配置均保存在本机。</sub>
</p>

</div>

---

## 核心特性

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>一体化开发工作台</strong><br />
      在对话旁直接浏览编辑工作区文件、审阅实时 Git 差异、切换分支并一键提交。底部内嵌终端抽屉，网页与 Whale UI 产物支持悬浮预览，并支持将 SSH 远程目录挂载为工作区。
    </td>
    <td width="50%" valign="top">
      <strong>Project 团队工作台</strong><br />
      单项目两栏协作布局搭配右侧「线程 / 资料 / 记忆」三段抽屉，支持 SSE 实时同步、共享记忆检索与本地化路径恢复；在主对话提出目标即可交由子智能体并行推进。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>大肥鱼队友与多智能体</strong><br />
      支持多位常驻大肥鱼队友、FTS5 长期记忆、9 渠道单人配对与群聊工作台，以及 Live2D 桌宠。内置 ACP 外部智能体开关与「允许作为子代理」开关，按需协同。
    </td>
    <td width="50%" valign="top">
      <strong>重设计的模型设置与订阅登录</strong><br />
      全新模型配置页支持 OpenAI Sign in with ChatGPT 订阅登录、DeepSeek 账号与自定义 API 提供商；行内模型选择器支持推理档位快选并自动收起。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>40% 毛玻璃材质与审批浮窗</strong><br />
      内置 DeepSeek、Codex、Claude、午夜、青瓷、宣纸等多套明暗皮肤，默认 40% 通透玻璃材质与轻磨砂胶囊 / Toast；窗口最小化时右下角弹出不抢焦点的审批浮窗并同步图标角标。
    </td>
    <td width="50%" valign="top">
      <strong>Wisle 启动器与多端远程</strong><br />
      独立启动器管理桌面版本、断点增量更新、CNB / GitHub 线路、官方配置导入与上游 <a href="docs/features/launcher-components.md">Magpie 组件</a>；手机端支持 WebRTC P2P 与零外服局域网端到端加密直连。
    </td>
  </tr>
</table>

---

## 界面预览

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/zh/showcase-project.png" width="100%" alt="Wisle 0.3.17 Project 工作台：顶部轻量毛玻璃胶囊、两栏协作与右侧线程/资料/记忆三段抽屉" /><br />
      <strong>Project 协作工作台</strong><br />
      <sub>两栏布局搭配「线程 / 资料 / 记忆」三段抽屉，规则与置顶共享记忆随项目实时同步。</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/zh/showcase-bots.png" width="100%" alt="Wisle 0.3.17 大肥鱼队友工作台：左侧多队友列表，右侧概览/连接器/对话/文件面板" /><br />
      <strong>大肥鱼队友工作台</strong><br />
      <sub>多位常驻队友各自拥有独立工作区、长期记忆、巡视计划与连接器面板。</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/zh/showcase-models.png" width="100%" alt="Wisle 0.3.17 重设计的模型设置页：支持 ChatGPT 订阅登录、DeepSeek 账号、DeepSeek API 与识图模型" /><br />
      <strong>重设计的模型设置页</strong><br />
      <sub>支持 ChatGPT 订阅直接登录、DeepSeek 内置目录、自定义模型提供商与独立识图模型。</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/zh/showcase-approval.png" width="100%" alt="Wisle 0.3.17 最小化审批浮窗（浅色工具审批与深色计划审阅）及任务栏、托盘同步角标" /><br />
      <strong>最小化审批浮窗与图标角标</strong><br />
      <sub>不抢焦点处理后台工具审批与计划审阅，支持队列翻页、直接决策或跳转原会话。</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/zh/showcase-appearance.png" width="100%" alt="Wisle 0.3.17 外观设置：深浅色模式、极简模式与 DeepSeek、Codex、Claude、午夜等多套双色皮肤" /><br />
      <strong>多主题皮肤与原生玻璃材质</strong><br />
      <sub>多套明暗配对皮肤、壁纸图库、40% 默认玻璃透明度与 Windows 11 原生窗口毛玻璃。</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/zh/showcase-ecosystem.png" width="100%" alt="Wisle 0.3.17 桌面启动器与手机远程海天画布扫码连接页" /><br />
      <strong>Wisle 启动器与手机远程</strong><br />
      <sub>启动器统一管理版本、CNB / GitHub 线路与 Magpie 组件；手机端扫码建立端到端加密连接。</sub>
    </td>
  </tr>
</table>

---

## 下载安装

| 平台 | 版本 | GitHub Releases | 国内镜像（CNB） |
| --- | --- | --- | --- |
| **Windows 10 / 11**（x64） | `v0.3.17` | [Wisle-Setup-0.3.17.exe](https://github.com/ChisaAlter/Wisle/releases/download/v0.3.17/Wisle-Setup-0.3.17.exe) | [CNB 下载](https://cnb.cool/ayasealter/WhaleIsle/-/releases/download/v0.3.17/Wisle-Setup-0.3.17.exe) |
| **macOS 14+**（Apple Silicon） | `v0.3.17` | [Wisle-0.3.17-mac-arm64.dmg](https://github.com/ChisaAlter/Wisle/releases/download/v0.3.17/Wisle-0.3.17-mac-arm64.dmg) | [CNB 下载](https://cnb.cool/ayasealter/WhaleIsle/-/releases/download/v0.3.17/Wisle-0.3.17-mac-arm64.dmg) |
| **Android 8.0+**（独立发布） | `v0.3.11` | [Whale-Isle-0.3.11-android.apk](https://github.com/ChisaAlter/Wisle/releases/download/android-v0.3.11/Whale-Isle-0.3.11-android.apk) | [CNB 下载](https://cnb.cool/ayasealter/WhaleIsle/-/releases/download/android-v0.3.11/Whale-Isle-0.3.11-android.apk) |

> [!NOTE]
> 桌面安装包当前未签名；macOS 首次打开请右键应用并选择「打开」。所有正式发布页均附 `SHA512SUMS.txt` 校验清单。Windows 11 窗口毛玻璃需要 22H2 或更新版本。旧版 `Whale Isle` 覆盖升级自动保留全部会话与配置。

### 快速开始

1. 安装并启动 Wisle 桌面端（可通过启动器管理版本、更新线路、配置导入与 Magpie 组件）。
2. 打开 **设置 → 模型** 登录 ChatGPT 订阅或配置模型 API 服务，模型调用费用由所选服务商收取。
3. 选择本机目录（或通过 SSH 挂载远程目录），新建会话即可开始协作。
4. 按需启用扩展能力：**设置 → 界面设置 / 插件管理** 开启 Project、大肥鱼队友与 ACP 外部智能体，**设置 → 远程** 开启手机扫码配对。

---

## 快捷键与常见问题

<details>
<summary><strong>常用快捷键</strong></summary>

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+N` / `Cmd+N` | 新建会话 |
| `Ctrl+\` / `Cmd+\` | 展开或收起右侧工作台栏 |
| `` Ctrl+` `` / `` Cmd+` `` | 展开或收起底部终端抽屉 |
| `Ctrl+Alt+,` / `Cmd+,` | 打开设置 |
| `Esc` | 关闭弹窗或静默收起审批浮窗（不拒绝审批） |

</details>

<details>
<summary><strong>常见问题（FAQ）</strong></summary>

- **软件是否收费？**
  Wisle 基于 MIT 协议免费开源；模型 API 费用由你自行配置的模型服务商收取。
- **数据保存在哪里，从旧版升级会丢失吗？**
  Windows 位于 `%APPDATA%\Deepseek-Harness-Desktop`，macOS 位于 `~/Library/Application Support/Deepseek-Harness-Desktop`，覆盖安装保留全部数据与历史路径兼容。桌面端不读取官方 `~/.dsh`，可在启动器「导入」页只读导入其中的技能、MCP 与设置。
- **和官方 `dsh web` 有什么区别？**
  核心会话与运行时与上游钉版一致；桌面端额外提供启动器、增量更新、工作区文件与 Diff、Git 标题栏操作、内嵌终端、SSH 远程工作区、Project 与大肥鱼队友、最小化审批浮窗、手机远程、内置插件市场、外观主题与用量统计。
- **如何升级？**
  更新中心在后台检查并下载新版，自动选择增量或完整包并支持断点续传；准备就绪后在 **设置 → 关于**、系统托盘或启动器点击「安装并重启」。更新下载支持在设置中单独配置 HTTP 代理。

</details>

---

## 从源码运行

需要 Git 与 Node.js 24.9+（CI 固定版本见 [.nvmrc](.nvmrc)）。源码启动前请先退出已安装版本及其托盘进程，两者共用单实例锁。

```shell
git clone https://github.com/ChisaAlter/Wisle.git
cd Wisle
npm ci
npm run setup:harness
npm start
```

<details>
<summary><strong>仓库目录结构</strong></summary>

| 目录 | 职责 |
| --- | --- |
| `src/main`、`src/preload`、`src/renderer` | Electron 主进程、沙箱预加载、启动器、启动页与审批浮窗 |
| `src/whale-ui` | Whale UI 交互页面运行时与组件库 |
| `vendor/deepseek-harness` | 上游 DeepSeek Harness（钉版同步） |
| `vendor/dsh-project`、`vendor/dsh-whale` 等 | 内置第一方插件（Project、大肥鱼队友、SSH 远程、悬浮面板、用量与 IM） |
| `dsh-acp` | 内置 ACP 0.4.9 与 Agent Teams 适配包 |
| `mobile/` | 原生 Android 客户端与移动端远程网页 |
| `scripts/` | 构建、校验、打包与发布脚本 |
| `docs/` | 产品手册、功能卡片、设计语言与维护文档 |

</details>

---

## 文档与社区

- [产品手册](docs/handbook/README.md) · [功能索引](docs/features/README.md) · [设计语言](docs/design-language.md)
- [维护与开发文档](docs/maintenance/README.md) · [发布流程](docs/handbook/modules/release-process.md) · [贡献指南](CONTRIBUTING.md)

<div align="center">
  <img src="assets/wechat-group.png" width="168" alt="Wisle（鲸屿）微信交流群二维码" /><br />
  <sub>扫码加入 Wisle（鲸屿）社区交流群</sub>
  <br /><br />
  <sub>
    致谢 <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> ·
    <a href="https://github.com/yetone/magpie">yetone / Magpie</a> ·
    <a href="https://linux.do">Linux.do</a> 社区 ·
    <a href="LICENSE">MIT License</a>
  </sub>
</div>
