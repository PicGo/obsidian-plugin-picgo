# PicGo for Obsidian

[English](README.md) | 简体中文

用 PicGo 在 Obsidian 中自动上传和管理图片，并一键将笔记发布到 [PicGo Cloud](https://cloud.picgo.app) 的 [PicGo Pages](https://docs.picgo.app/zh/cloud/pages)。

## 核心功能

- **自动上传图片**：粘贴或拖拽图片时自动上传，也支持批量上传、下载和转存笔记中的图片。
- **一键发布到 PicGo Pages**：自动转换笔记格式（嵌入、Callout、Wiki 链接），上传附件并发布到 [PicGo Pages](https://docs.picgo.app/zh/cloud/pages) 且复制链接，后续可随时更新或撤回。
- **多种上传方式**：支持 PicGo Cloud、PicGo 桌面端（本机或远程服务器）以及 PicGo-Core 命令行。

## 安装

### Obsidian 社区插件市场（推荐）

在 Obsidian 中打开 **设置 → 第三方插件 → 浏览**，搜索 **PicGo** 并安装启用；也可以直接打开 [PicGo 社区插件目录](https://community.obsidian.md/plugins/picgo)，点击 **Add to Obsidian**。

### 其他方式

- **BRAT**（测试版 / 开发版）：安装 [BRAT](https://github.com/TfTHacker/obsidian42-brat) 插件，选择 **Add beta plugin**，填入 `PicGo/obsidian-plugin-picgo`。
- **手动安装**：从 [最新 Release](https://github.com/PicGo/obsidian-plugin-picgo/releases) 下载 `main.js`、`manifest.json` 和 `styles.css`（如有），放入 `<Vault>/.obsidian/plugins/picgo/` 目录，重启 Obsidian 后启用 **PicGo**。

## 上传方式

在插件设置中选择 **上传方式**（每台设备独立保存）：

| 方式 | 支持平台 | 适用场景 | 配置说明 |
| --- | --- | --- | --- |
| **PicGo Cloud**（默认） | 桌面端 & 移动端 | 开箱即用，图片上传与 PicGo Pages 一站搞定 | 在设置中登录 [PicGo Cloud](https://cloud.picgo.app) 账号即可。 |
| **PicGo 桌面端** | 桌面端（远程模式也支持移动端） | 使用 PicGo 桌面端里已配置的各类图床 | 启动 PicGo 并开启 Server（默认地址 `http://127.0.0.1:36677/upload`，支持 `?uploader=…&configName=…` 等参数，详见 [Server 上传参数](https://docs.picgo.app/zh/gui/guide/advance#server-upload-options)）。Server 在其他电脑时，开启**远程服务器模式**。 |
| **PicGo-Core** | 桌面端 | 通过 `picgo` 命令行及其配置上传 | 确保 `picgo` 在 `PATH` 中，或在设置里填写完整路径。 |

> **提示：** 发布到 PicGo Pages 需要 PicGo Cloud 账号（使用已登录的 PicGo 3.1+ 桌面端，或在插件内登录）。切换图床或从相册删图后，请在设置中清空 **PicGo Pages 发布缓存**。

## 使用方法

### 图片管理

- **粘贴 / 拖拽自动上传**：默认关闭，按设备在设置中开启。上传时会先插入 `![PicGo 上传中… id]()` 占位，完成后自动替换为链接，不打断写作。还可在设置中按需开启图文混合粘贴上传、网络图片自动转存、Web Clipper 剪藏目录监听（`Clippings/`），以及手动上传后清理无引用本地原图。
- **常用命令**（通过命令面板运行）：
  - **上传当前笔记中的图片** / **下载当前笔记中的图片** / **转存当前笔记中的网络图片**
  - **选择本地图片上传并插入**
  - 在文件列表右键库内图片，可直接上传并更新引用或复制链接。
- **单篇禁用自动上传**：在笔记 frontmatter 中添加 `picgo-auto-upload: false` 即可（不影响手动命令）。

### PicGo Pages

在命令面板中运行（也可右键笔记选择 **发布到 PicGo Pages**）：

- **发布当前笔记到 PicGo Pages** — 确认待上传文件和格式差异后发布或更新，并自动复制链接。
- **复制 PicGo Pages 链接** / **在浏览器打开 PicGo Pages** / **在 PicGo Cloud 中编辑**
- **从 PicGo Pages 撤回** — 下线公开访问，同时保留本地笔记和原链接。

> **说明：** 单文件上传上限为 100 MiB（同时受 PicGo Cloud 套餐限制）。数学公式、Mermaid、Dataview、高亮、嵌入笔记等暂不支持的语法会自动降级转换，并在发布确认框中提前列出。

## 隐私与网络

- **无客户端遥测**：插件不收集任何统计或追踪数据。
- **明确的网络请求**：仅在你手动执行命令、确认发布或主动开启自动上传时，才会向所选图床 / PicGo Server 或 PicGo Cloud（`cloud.picgo.app`、`api.picgo.app` 及上传存储地址）发送数据。上传后的文件拥有链接即可访问，从 PicGo Pages 撤回不会删除相册中的文件。
- **账号与凭据**：发布到 PicGo Pages 和使用 PicGo Cloud 上传需要 PicGo Cloud 账号（部分功能及更高额度需付费套餐）。登录令牌和 Server 密钥保存在 Obsidian 安全存储中，不会写入 `data.json`。详见 [PicGo 隐私政策](https://picgo.app/privacy/)。

## 参与贡献与许可证

欢迎提交 Issue 和 Pull Request，详见 [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md) 与 [SECURITY.md](SECURITY.md)。本项目基于 [MIT](LICENSE) 许可证开源。
