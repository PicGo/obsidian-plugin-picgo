# PicGo for Obsidian：推送版本标签后自动发布

日期：2026-12-16 · 方案 A 已选，细节待确认

## 目标与边界

测试者只下载一个安装包，解压到 `<Vault>/.obsidian/plugins/` 后就能启用 PicGo。仍提供独立资源给 Obsidian 和 BRAT。GitHub 自动生成的源码 ZIP 不能代替安装包。

## 实现方案

用户选择 A：复用 `.github/workflows/release.yml`，推送版本标签代表授权发布。B 保留草稿并由维护者手动发布，能增加一次检查，但不符合自动发布目标。

- 标签为不带 `v` 的 `x.y.z`，必须与 `manifest.json` 版本完全一致。普通分支推送不发布。
- 通过测试和生产构建后，打包 `picgo-<version>.zip`。只含 `picgo/main.js`、`picgo/manifest.json` 和存在时的 `picgo/styles.css`，不包含本机配置或源码。
- 校验 ZIP 完整性、路径和内容与独立资源一致。保留构建来源证明；确认私有仓库可用的权限。校验失败不发布，不覆盖已有版本。
- 同一个 GitHub Release 自动生成更新日志并发布独立文件和 ZIP，无需人工确认。同步中英文 README 的安装、更新与发布说明。

## 非目标与实现自由度

这次不改插件版本、不推送标签、不实际发版、不改变仓库可见性、不修改 Hub。打包工具和校验脚本的组织方式由实现者决定。用有/无样式表、错误标签和损坏的包做离线验证，不为测试创建真实 Release。
