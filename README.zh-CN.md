# PicGo for Obsidian

[English](README.md) | 简体中文

用 [PicGo Cloud](https://cloud.picgo.app) 把 Obsidian 笔记发布成网页。

> 状态：早期开发中，尚未上架 Obsidian 社区插件目录。

## 功能

- 把当前笔记（嵌入、Callout、Wiki 链接）转换成 PicGo Cloud 能渲染的 Markdown。
- 在确认前列出需要上传的文件。上传到 PicGo Cloud 后，任何拿到文件链接的人都可以打开。
- 发布页面并复制链接。
- 之后可以在同一篇笔记里更新或撤回页面。

## 安装

插件还没有上架社区目录，目前有两种安装方式：

- **BRAT**：安装 [BRAT](https://github.com/TfTHacker/obsidian42-brat) 插件，选择 **Add beta plugin**，填入 `PicGo/obsidian-plugin-picgo`。仓库目前是私有的，需要有访问权限。
- **手动安装**：从 GitHub Release 下载 `main.js` 和 `manifest.json`（需要仓库访问权限），复制到 `<Vault>/.obsidian/plugins/picgo/`，然后在 **设置 → 第三方插件** 中启用 **PicGo**。

装好后打开插件设置，用 PicGo Cloud 账号登录。

## 命令

在命令面板中运行，作用于当前笔记：

- **发布当前笔记**：转换、上传文件、发布并复制链接。
- **复制页面链接**
- **在浏览器打开页面**
- **在 Portal 中编辑**：在 PicGo Cloud 编辑器中打开该页面。
- **撤回发布**：让页面下线，笔记和其中的链接都会保留。

文件菜单（在文件列表中右键笔记）和编辑器菜单里也有 **发布到 PicGo**。

## 确认之前会发生什么

确认之前，插件会在本地转换笔记，并检查引用的图片、视频和音频中哪些需要上传。插件只会发出只读请求，检查页面服务是否可用；如果笔记已绑定页面，还会查询该页面的公开链接。此时不会发送笔记内容或附件，也不会向 PicGo Cloud 或 vault 写入任何内容。如果在这个确认框中取消，插件不会发布或上传任何内容。

确认后，插件才会创建或复用页面、上传未缓存的文件、保存草稿并发布页面。如果发布失败，或你在后续提示中取消，已上传到 PicGo Cloud 相册的文件仍会保留，任何拿到链接的人仍然可以打开。撤回发布也不会删除这些文件。你可以在 PicGo Cloud Portal 的相册中删除它们。如果文件仍被在线页面引用，请先撤回页面或移除引用，再删除文件。

在相册中删除已上传的文件后，请先在 PicGo 插件设置中使用 **清空上传缓存**，再重新发布。

## 限制

- **页面服务可能暂时不可用。** 页面功能对所有 PicGo Cloud 账号开放；服务不可用时，发布会提示「页面服务暂不可用，请稍后再试。」
- **文件大小。** 插件中单个文件最大 100 MiB（文件会整个读入内存，这在手机上尤其要注意）。你的套餐可能有更低的单文件上限，总存储空间也由套餐决定。
- **不支持的语法会被转换，不会被悄悄丢掉。** 高亮、数学公式、图表、Dataview 查询、图片尺寸、嵌入的笔记、PDF 及其他不支持的嵌入、指向未发布笔记的链接，以及可折叠或嵌套的 Callout，会降级为纯文本、代码块或更简单的 Markdown。发布之前，确认框会显示每一类受影响的数量。

## 披露

- **需要账号。** 你需要一个 PicGo Cloud 账号。部分功能和更高的额度需要付费套餐。
- **网络使用。** 在你登录或执行命令之前不会发送任何内容。之后插件只与 PicGo Cloud 通信：
  - `cloud.picgo.app`：登录页面；
  - `api.picgo.app`：API（登录、页面，以及通过 `POST /api/upload/presign` 和 `POST /api/album-items/complete` 进行公开上传）；
  - API 为每个上传文件返回的存储地址（预签名 URL，文件直接发送到那里）。

  开发者可以在插件设置中切换到 staging 环境，它使用 `dev-cloud.picgo.app` 登录、`dev-api.picgo.app` 作为 API。除非在测试，请保持 PicGo Cloud。
- **发送的内容。** 确认后，插件会上传笔记引用且未缓存的文件，并发送笔记标题和转换后的 Markdown，其中包含媒体 URL。任何拿到已上传文件链接的人都可以打开该文件，即使你在上传后中止发布。页面草稿总会带上固定的 `picgo-client: obsidian` 标记（不会写进你的笔记）。登录时，你的设备名称（默认根据平台生成，可以修改）会随令牌交换请求（`POST /api/tokens/exchange`）发送给 PicGo Cloud，并显示在 PicGo Cloud Portal 的「已登录的设备」列表中。`%%注释%%`、HTML 注释和未被引用的文件不会被发送。笔记的 frontmatter 属性中，只会发送标题和页面选项（`lang`、`template`、`font`、`outline`）。
- **写入 vault 的内容。** 首次发布时，插件会在你确认之后、创建页面之前，把 `picgo-page` 写入该笔记的 frontmatter。页面发布成功后再写入 `picgo-url`。插件不会改动其他任何文件或键。
- **凭据。** 登录令牌保存在 Obsidian 的安全存储（secret storage）中，而不是插件的 `data.json`，因此 vault 同步工具不会把它带到其他设备。进行中的登录和设备名称只保存在本机（Obsidian 本地存储），同样不在 `data.json` 中。`data.json` 只包含所选环境、已上传文件的缓存（vault 路径和内容哈希 → 公开 HTTPS URL）以及最近看到的页面版本。包含旧私有文件 ID 的缓存条目会被丢弃。
- **没有客户端遥测。** 插件不收集任何分析数据。PicGo Cloud 会在服务端记录请求指标，其中包括 `X-PicGo-Client` 请求头里的插件名称和版本。详见[隐私政策](https://picgo.app/privacy/)。

## 开发

需要 Node.js 22+ 和 pnpm。

```bash
pnpm install
pnpm dev        # 监听并构建到 main.js
pnpm build      # 类型检查 + 生产构建
pnpm lint
pnpm test
```

如果还想用真正的页面编译器检查转换结果，把 `PICGO_HUB_DIR` 指向包含 URL 媒体编译器且已安装依赖的 PicGo Hub 仓库。如果未设置该变量，这些测试会被跳过：

```bash
PICGO_HUB_DIR=$HOME/Project/picgo-hub timeout 180 pnpm vitest run test/hub-contract.test.ts
```

手动测试构建时，把 `main.js` 和 `manifest.json` 复制到 `<Vault>/.obsidian/plugins/picgo/`。

## 发布

用 `pnpm version <x.y.z>` 升级版本（会同时更新 `manifest.json` 和 `versions.json`），推送不带 `v` 前缀的标签，Release 工作流会创建一个附带 `main.js` 和 `manifest.json` 的 GitHub Release 草稿。

## 许可证

[MIT](LICENSE)
