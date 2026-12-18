# 参与贡献 PicGo for Obsidian

[English](CONTRIBUTING.md) | 简体中文

感谢你的帮助！欢迎提交问题反馈、功能建议和 Pull Request。

## 问题反馈

- **Bug**：请提交 [issue](https://github.com/PicGo/obsidian-plugin-picgo/issues)，写明插件版本、Obsidian 版本、平台（Windows、macOS、Linux、iOS 或 Android）、上传方式（PicGo Cloud、PicGo 桌面端、远程 PicGo Server 或 PicGo-Core）以及复现步骤。不要附上令牌、服务器密钥或私人笔记。
- **安全问题**：不要公开提交 issue，请按 [SECURITY.md](SECURITY.md) 私下报告。
- **功能建议**：先描述你想解决的问题，再说想要的方案，方便我们找到合适的做法。

## 开发

需要 Node.js 22+ 和 pnpm。

```bash
pnpm install
pnpm dev        # 监听并构建到 main.js
pnpm build      # 类型检查 + 生产构建
pnpm lint
pnpm test
```

提交 Pull Request 前请运行 `pnpm build`、`pnpm lint` 和 `pnpm test`。CI 会在 Node.js 22 和 24 上运行同样的三项检查。

如果还想用真正的 PicGo Pages 编译器检查转换结果，把 `PICGO_HUB_DIR` 指向包含 URL 媒体编译器且已安装依赖的 PicGo Hub 仓库。如果未设置该变量，这些测试会被跳过。修改 `src/convert` 后请运行：

```bash
PICGO_HUB_DIR=$HOME/Project/picgo-hub timeout 180 pnpm vitest run test/hub-contract.test.ts
```

手动测试构建时，把 `main.js` 和 `manifest.json` 复制到 `<Vault>/.obsidian/plugins/picgo/`。

## 代码约定

完整规则见 [AGENTS.md](AGENTS.md)，要点如下：

- `src/main.ts` 只负责插件生命周期，功能放在各自的模块里。
- 不需要 Obsidian 的逻辑（`src/convert`、`src/api`、`src/auth`、`src/publish`、`src/i18n` 等）不得 `import 'obsidian'`，以便在 `test/` 下测试。
- 必须保持移动端可用。Node 内置模块只能通过 `src/obsidian/node-modules.ts` 在 `Platform.isDesktop` 判断之后加载，`test/mobile-load.test.ts` 必须保持通过。
- 令牌和密钥存入 Obsidian 密钥存储，设备设置存入本地存储，都不写进 `data.json`。
- 不做遥测，不加载远程代码，不自更新，不混淆。
- 所有面向用户的文案都通过 `src/i18n` 提供英文和简体中文。
- 提交信息使用英文，遵循 [Conventional Commits](https://www.conventionalcommits.org/)（`feat:`、`fix:`、`docs:`、`chore:` 等）。

## 发布

仅限维护者。在干净的 `main` 分支上运行 `pnpm release`（和 PicGo-Core 一样通过 `@picgo/bump-version` 选择版本；`-t minor`、`-t prerelease -a`、`--version 1.2.0`、`-y`、`-d`（演练）等参数会原样传过去）。它会同步 `package.json`、`manifest.json` 和 `versions.json`（版本 → `minAppVersion`）的版本号，提交 `chore: release X.Y.Z` 并创建附注标签 `X.Y.Z`。检查提交和标签后，先推送 `main`，再推送标签（`git push origin main`、`git push origin X.Y.Z`），也可以加 `--push` 一步完成。不生成 CHANGELOG 文件，更新日志由 GitHub 自动生成。

**推送新标签 `X.Y.Z` 即自动发布**，标签不带 `v` 前缀，且必须与 `manifest.json` 的版本完全一致。测试和构建通过后，GitHub 自动生成更新日志，并以 `main.js`、`manifest.json` 和可选的 `styles.css` 作为附件发布，同时为 `main.js` 生成构建来源证明。不附带其他文件：社区插件目录会把其他发布文件标为不受支持。不需要手动确认草稿。修正已发布版本时请使用新版本号。

预发布版使用 `X.Y.Z-alpha` 或 `X.Y.Z-beta`，可以带序号（`X.Y.Z-alpha.1`）。GitHub 会将其标记为预发布版，不替代最新稳定版。打包步骤（`scripts/package-release.mjs`）会拒绝与三个版本文件不一致的标签。

## 许可证

提交贡献即表示你同意以 [MIT 许可证](LICENSE) 授权你的贡献。
