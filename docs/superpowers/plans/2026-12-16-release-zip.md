# PicGo 插件自动发布实现计划

> **面向 AI 代理的工作者：** 使用 executing-plans 逐任务实现此计划。步骤使用复选框跟踪进度。

**目标：** 推送与 manifest 一致的不带 v 的版本标签后，自动发布带安装包的 Release。

**架构：** 复用现有工作流，Python 标准库在新的 `dist/` 下准备并校验所有附件。公开仓库证明同一批文件的构建来源，GitHub CLI 一次创建带更新日志的正式 Release。

**技术栈：** GitHub Actions、pnpm、Python 3 zipfile/unittest、gh。

**规格：** `docs/superpowers/specs/2026-12-16-release-zip-design.md`

## 全局约束

不改版本、仓库可见性或 Hub，不推送标签或实际发布。不覆盖已有版本。私有 Free 仓库不支持 attestations。

## 审查重点（Review Focus）

- 标签前缀、格式或版本错误时不得产出包。
- ZIP 顶层只有 picgo/，不得携带 data.json。
- 有、无 styles.css 两种构建的 ZIP 与独立文件都准确匹配。
- 损坏、文件内容不一致、额外条目均拒绝发布。
- 缺少 main.js 或存在旧输出目录必须失败，不能混入旧版本。

## 文件结构

`scripts/release.py` 产出附件，`scripts/test_release.py` 做离线回归，`.github/workflows/{ci,release}.yml` 运行测试和发布。`README.md`、`README.zh-CN.md` 说明操作。

### 任务 1：打包校验和发布

- [ ] 用临时目录写 unittest，覆盖上述五项：`self.assertEqual(zip.namelist(), ['picgo/main.js', 'picgo/manifest.json'])`，并覆盖 CSS 和所有失败路径。
- [ ] 运行 `python3 scripts/test_release.py`，确认现有流程缺失打包及退错行为。
- [ ] 实现 `prepare(tag)`、`verify(archive, files)` 和命令行入口，接入 CI 和标签工作流，使用 `gh release create --verify-tag --generate-notes`，不再保留草稿。
- [ ] 运行 `python3 scripts/test_release.py`，预期通过；离线执行打包和发布步骤，核对 gh 参数及附件，验证 YAML。
- [ ] 提交 `ci: publish verified Obsidian installation archives on version tags`。

### 任务 2：安装说明和集成验证

- [ ] 两份 README 区分安装 ZIP 和源码、更新时保留配置、推送无 v 标签即发版。
- [ ] 运行 `pnpm build && pnpm lint && PICGO_HUB_DIR=$HOME/Project/picgo-hub timeout 180 pnpm test`、实际构建产物离线打包并解压比对；预期无失败。
- [ ] 提交 `docs: explain zip installation and automatic releases`。
