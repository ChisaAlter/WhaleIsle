<div align="center">

<img src="assets/icon.png" width="84" height="84" alt="Wisle" />

# Wisle

<p>
  An open-source community desktop client built on <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a><br />
  Conversations, code workbench, Project collaboration, Whale Bots, and mobile remote in one window.
</p>

<p>
  <strong>English</strong> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="#download">Download</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#run-from-source">Run from source</a> ·
  <a href="https://github.com/ChisaAlter/Wisle/releases/latest">Release notes</a> ·
  <a href="https://github.com/ChisaAlter/Wisle/issues">Issues</a>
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
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/v0.3.17/en/hero-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/v0.3.17/en/hero-light.png" />
  <img src="docs/images/v0.3.17/en/hero-light.png" width="100%" alt="Wisle 0.3.17 workbench showing Whale Bots, workspaces, syntax-highlighted conversation, and live Git diff panel" />
</picture>

<p>
  <sub>Independently maintained by the community, not an official DeepSeek product. The service runs locally and your data stays on your machine.</sub>
</p>

</div>

---

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>All-in-one code workbench</strong><br />
      Browse and edit workspace files, inspect live Git diffs, switch branches, and commit right beside the conversation. Includes an integrated terminal drawer, floating Whale UI previews, and SSH remote workspaces.
    </td>
    <td width="50%" valign="top">
      <strong>Project team workbench</strong><br />
      Two-column project layout paired with a three-tab Threads / Library / Memory drawer, live SSE sync, pinned shared memory search, and localized error recovery while subagents advance goals in parallel.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Whale Bots and Agent Teams</strong><br />
      Create multiple resident Whale Bot teammates with FTS5 long-term memory, 9-channel single-owner pairing and group rooms, and a Live2D desktop companion. Includes built-in ACP external agent and subagent toggles.
    </td>
    <td width="50%" valign="top">
      <strong>Redesigned Models and subscription sign-in</strong><br />
      Configure providers from the redesigned Models settings page with OpenAI Sign in with ChatGPT subscription login, DeepSeek Account, custom APIs, vision model routing, and an inline reasoning-effort picker.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>40% frosted glass and approval popups</strong><br />
      Paired light/dark DeepSeek, Codex, Claude, Midnight, Celadon, and Paper themes with 40% default glass opacity, crisp frosted pills and toasts, Windows 11 acrylic, and unfocused minimized approval popups with icon badges.
    </td>
    <td width="50%" valign="top">
      <strong>Wisle Launcher and mobile remote</strong><br />
      A dedicated launcher manages desktop builds, resumable delta updates, CNB / GitHub routes, official config imports, and upstream <a href="docs/features/launcher-components.md">Magpie</a>. Mobile remote pairs via WebRTC P2P and serverless LAN E2EE.
    </td>
  </tr>
</table>

---

## Screenshots

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/en/showcase-project.png" width="100%" alt="Wisle 0.3.17 Project workbench showing frosted top pills, two-column layout, and the Threads / Library / Memory drawer" /><br />
      <strong>Project team workbench</strong><br />
      <sub>Two-column workspace with a Threads / Library / Memory drawer, instructions, and pinned shared memory.</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/en/showcase-bots.png" width="100%" alt="Wisle 0.3.17 Whale Bots workbench showing resident teammates in the sidebar and Home / Connectors / Chats / Files panel" /><br />
      <strong>Whale Bots teammates</strong><br />
      <sub>Resident teammates with dedicated home chats, long-term memory, scheduled look-arounds, and connectors.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/en/showcase-models.png" width="100%" alt="Wisle 0.3.17 redesigned Models settings page with ChatGPT subscription sign-in, DeepSeek Account, API providers, and Vision model" /><br />
      <strong>Redesigned Models settings</strong><br />
      <sub>Sign in with ChatGPT subscription credits, configure DeepSeek or custom API providers, and pick a vision model.</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/en/showcase-approval.png" width="100%" alt="Wisle 0.3.17 minimized approval popup in light and dark themes with taskbar and tray badges" /><br />
      <strong>Minimized approval popup and badges</strong><br />
      <sub>Approve, deny, or review plans without stealing focus, with queue paging and one-click session jump.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/en/showcase-appearance.png" width="100%" alt="Wisle 0.3.17 Appearance settings showing minimal mode, color schemes, and paired DeepSeek, Codex, Claude, and Midnight themes" /><br />
      <strong>Themes and native window materials</strong><br />
      <sub>Paired light and dark themes, wallpaper gallery, 40% default glass opacity, and Windows 11 acrylic.</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/v0.3.17/en/showcase-ecosystem.png" width="100%" alt="Wisle 0.3.17 desktop launcher and mobile remote QR connection screen" /><br />
      <strong>Wisle Launcher and mobile remote</strong><br />
      <sub>Manage versions, GitHub / CNB routes, and Magpie from the launcher; pair your phone with one scan.</sub>
    </td>
  </tr>
</table>

---

## Download

| Platform | Version | GitHub Releases | CNB mirror |
| --- | --- | --- | --- |
| **Windows 10 / 11** (x64) | `v0.3.17` | [Wisle-Setup-0.3.17.exe](https://github.com/ChisaAlter/Wisle/releases/download/v0.3.17/Wisle-Setup-0.3.17.exe) | [CNB](https://cnb.cool/ayasealter/WhaleIsle/-/releases/download/v0.3.17/Wisle-Setup-0.3.17.exe) |
| **macOS 14+** (Apple Silicon) | `v0.3.17` | [Wisle-0.3.17-mac-arm64.dmg](https://github.com/ChisaAlter/Wisle/releases/download/v0.3.17/Wisle-0.3.17-mac-arm64.dmg) | [CNB](https://cnb.cool/ayasealter/WhaleIsle/-/releases/download/v0.3.17/Wisle-0.3.17-mac-arm64.dmg) |
| **Android 8.0+** (separate release) | `v0.3.11` | [Whale-Isle-0.3.11-android.apk](https://github.com/ChisaAlter/Wisle/releases/download/android-v0.3.11/Whale-Isle-0.3.11-android.apk) | [CNB](https://cnb.cool/ayasealter/WhaleIsle/-/releases/download/android-v0.3.11/Whale-Isle-0.3.11-android.apk) |

> [!NOTE]
> Desktop installers are currently unsigned. On macOS, right-click the app and select Open on first launch. Every release ships with a `SHA512SUMS.txt` checksum manifest. Windows 11 window acrylic requires Windows 11 22H2 or later. Upgrading in place from previous `Whale Isle` releases keeps all sessions and settings intact.

### Quick start

1. Install and launch Wisle (use the launcher to manage versions, download routes, imports, and Magpie).
2. Open **Settings → Models** to sign in with ChatGPT or configure your API provider. Model usage is billed by your chosen provider.
3. Pick a local folder or mount an SSH remote workspace, then start a new conversation.
4. Enable optional capabilities as needed: **Settings → Interface / Plugins** for Project, Whale Bots, and ACP external agents, and **Settings → Remote** for QR pairing.

---

## Shortcuts and FAQ

<details>
<summary><strong>Common shortcuts</strong></summary>

| Shortcut | Action |
| --- | --- |
| `Ctrl+N` / `Cmd+N` | New session |
| `Ctrl+\` / `Cmd+\` | Toggle right workbench sidebar |
| `` Ctrl+` `` / `` Cmd+` `` | Toggle bottom terminal drawer |
| `Ctrl+Alt+,` / `Cmd+,` | Open settings |
| `Esc` | Close dialog or snooze the approval popup without rejecting |

</details>

<details>
<summary><strong>Frequently asked questions</strong></summary>

- **Does Wisle cost money?**
  The app is free and open source under the MIT license. Your model provider charges for API usage.
- **Where is my data stored, and do upgrades keep it?**
  Data lives in `%APPDATA%\Deepseek-Harness-Desktop` on Windows and `~/Library/Application Support/Deepseek-Harness-Desktop` on macOS, and stays intact across in-place upgrades. Wisle does not read the official `~/.dsh` directory; use the launcher's Import tab to bring over skills, MCP servers, and settings read-only.
- **How is it different from the official `dsh web`?**
  Core conversation and runtime behavior match the pinned upstream release. The desktop client adds the launcher, resumable delta updates, workspace files and diffs, titlebar Git controls, an integrated terminal, SSH remote workspaces, Project and Whale Bots, minimized approval popups, mobile remote, a built-in marketplace, themes, and usage statistics.
- **How do I update?**
  The update center checks and downloads releases in the background, picks incremental or full packages automatically, and resumes interrupted transfers. Click Install and restart from **Settings → About**, the tray menu, or the launcher. You can also configure a dedicated HTTP proxy for update downloads.

</details>

---

## Run from source

Requires Git and Node.js 24.9+ (CI pins the exact version in [.nvmrc](.nvmrc)). Quit the installed app and its tray process before running from source because both share a single-instance lock.

```shell
git clone https://github.com/ChisaAlter/Wisle.git
cd Wisle
npm ci
npm run setup:harness
npm start
```

<details>
<summary><strong>Repository layout</strong></summary>

| Path | Responsibility |
| --- | --- |
| `src/main`, `src/preload`, `src/renderer` | Electron main process, sandboxed preloads, launcher, boot page, and approval popup |
| `src/whale-ui` | Whale UI interactive page runtime and component library |
| `vendor/deepseek-harness` | Upstream DeepSeek Harness (pinned and synced) |
| `vendor/dsh-project`, `vendor/dsh-whale`, etc. | Bundled first-party plugins (Project, Whale Bots, SSH remote, live panels, usage, IM) |
| `dsh-acp` | Bundled ACP 0.4.9 and Agent Teams integration |
| `mobile/` | Native Android client and mobile web SPA |
| `scripts/` | Build, verification, packaging, and release scripts |
| `docs/` | Product handbook, feature cards, design language, and maintenance docs |

</details>

---

## Documentation and community

- [Product handbook](docs/handbook/README.md) · [Feature index](docs/features/README.md) · [Design language](docs/design-language.md)
- [Development guide](docs/maintenance/README.md) · [Release process](docs/handbook/modules/release-process.md) · [Contributing](CONTRIBUTING.en.md)

<div align="center">
  <img src="assets/wechat-group.png" width="168" alt="Wisle WeChat community QR code" /><br />
  <sub>Scan to join the Wisle WeChat community</sub>
  <br /><br />
  <sub>
    Thanks to <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> ·
    <a href="https://github.com/yetone/magpie">yetone / Magpie</a> ·
    <a href="https://linux.do">Linux.do</a> ·
    <a href="LICENSE">MIT License</a>
  </sub>
</div>
