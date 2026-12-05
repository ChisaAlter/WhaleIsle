# 发布与构建工作流入口

开发期 CI 与安装包构建定义见 [test.yml](../../../.github/workflows/test.yml)，发布分发工作流见 [release.yml](../../../.github/workflows/release.yml) 与 [publish-release.mjs](../../../scripts/publish-release.mjs)。
日常命令、验证门槛与环境约定见 [AGENTS.md](../../../AGENTS.md)。

## Mac 本地包前置步骤

修改 Harness 客户端源码后，先刷新生产客户端再打包（`dist:mac` 不会执行 `setup:harness`，直接运行会打入旧客户端产物）：

```sh
npm run setup:harness
npm run dist:mac
```

TypeScript 检查或 `app.asar` 摘要变化不足以证明新客户端已进入安装包；核对 `dist/mac-arm64/Wisle.app/Contents/Resources/vendor/deepseek-harness.tar` 与独立 `--user-data-dir` 下解压出的 `runtime/<桌面版本>/packages/client/*/lib/client.js` 是否匹配本次构建。
