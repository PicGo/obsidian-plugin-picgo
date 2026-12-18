# PicGo for Obsidian

[English](README.md) | 简体中文

用 PicGo 管理 Obsidian 中的图片，用 [PicGo Cloud](https://cloud.picgo.app) 把笔记发布成网页。

## 功能

- 把当前笔记（嵌入、Callout、Wiki 链接）转换成 PicGo Cloud 能渲染的 Markdown。
- 在确认前列出需要上传的文件。上传到 PicGo Cloud 后，任何拿到文件链接的人都可以打开。
- 发布到 [PicGo Pages](https://docs.picgo.app/zh/cloud/pages) 并复制链接。
- 之后可以在同一篇笔记里更新，或从 PicGo Pages 撤回。

## 安装

推荐从社区插件市场安装：在 Obsidian 中打开 **设置 → 第三方插件**，按提示开启社区插件，点击 **浏览**，搜索 **PicGo**，点击 **安装** 后再点 **启用**。也可以打开 [PicGo 的社区插件页面](https://community.obsidian.md/plugins/picgo)，点击 **Add to Obsidian**。

其他安装方式：

- **BRAT**（用于安装测试版和开发版）：安装 [BRAT](https://github.com/TfTHacker/obsidian42-brat) 插件，选择 **Add beta plugin**，填入 `PicGo/obsidian-plugin-picgo`。
- **手动安装**：从 [Releases](https://github.com/PicGo/obsidian-plugin-picgo/releases) 下载 `picgo-<版本号>.zip`，不要下载 GitHub 自动生成的 **Source code (zip)**。解压到 `<Vault>/.obsidian/plugins/`，确认文件路径是 `plugins/picgo/main.js`，没有多套一层 `picgo/`。重启 Obsidian，在 **设置 → 第三方插件** 中启用 **PicGo**。

手动更新时，先停用 PicGo，用新 ZIP 里的插件文件覆盖旧文件，再重新启用。请保留 `data.json` 和 `picgo/` 下的其他本地文件。

## 上传方式

在插件设置里选择 **上传方式**，每台设备单独保存，登录或退出登录都不会改变它。

- **PicGo Cloud 账号**（默认）：图片上传到 PicGo Cloud 相册，PicGo Pages 用插件里登录的账号发布。
- **PicGo 桌面端**：图片上传到 PicGo 桌面端配置的图床。启动 PicGo 并开启 Server，填写 **PicGo Server 上传地址**（默认 `http://127.0.0.1:36677/upload`，参考文档：[Server 上传参数](https://docs.picgo.app/zh/gui/guide/advance#server-upload-options)）。加上 `?uploader=…&configName=…`（或 `configId`）可以指定 PicGo 默认图床以外的图床。未开启远程服务器模式时只接受本机地址。可选填写 Server 密钥，然后点 **检测连接**。PicGo 3.1+ 登录了 PicGo Cloud 时 PicGo Pages 通过桌面端发布，否则用插件账号发布。桌面端没有运行时，上传图片会直接提示，不会改传到别处；PicGo Pages 仍可用插件账号发布，确认框会写明文件上传到哪里。
- **远程服务器模式**（属于 **PicGo 桌面端**，手机上这一项叫 **远程 PicGo Server**）：PicGo Server 运行在另一台电脑上时，填写它的 `http://` 或 `https://` 上传地址，同样支持查询参数。图片以 multipart 表单（PicGo Server 读取的 `files` 字段）发送，单独保存的远程密钥放在 `X-PicGo-Secret` 中。插件不会向这台服务器发送任何其他请求：没有心跳、没有检测连接、也没有 PicGo Pages 请求，所以 PicGo Pages 用插件账号发布。使用 `http://` 时图片和密钥是明文传输，设置里会提示；不在自己局域网内请用 `https://`。电脑上从不跟随重定向；手机上 Obsidian 的请求接口会跟随重定向，请填写最终地址。
- **PicGo-Core**：图片由命令行 `picgo` 按它的配置文件上传（`picgo upload --format json`，3.0 以前的版本从普通输出里读取链接）。Obsidian 找不到 `picgo` 时请填写完整路径。PicGo Pages 用插件账号发布。

旧版本在这台电脑上保存过端口或密钥的，默认用 **PicGo 桌面端**，端口自动转成上传地址；其他设备都默认用 **PicGo Cloud 账号**。

需要 PicGo Cloud 账号但还没登录时（任何方式下发布到 PicGo Pages 或从中撤回，或用 Cloud 方式上传图片），会弹出对话框说明原因，并提供 **登录** 和 **用验证码登录**。浏览器登录完成并回到 Obsidian 后，发布会自动继续，仍然先显示确认框。自动上传不弹对话框，改为显示带 **登录** 按钮的通知，图片先保存在库内。传输已经开始后不会自动换服务重传。切换图床后请清空 PicGo Pages 发布缓存。

## 命令

在命令面板中运行，作用于当前笔记：

- **发布当前笔记到 PicGo Pages**：转换、上传文件、发布并复制链接。
- **复制 PicGo Pages 链接**
- **在浏览器打开 PicGo Pages**
- **在 PicGo Cloud 中编辑**：在 PicGo Cloud 编辑器中打开。
- **从 PicGo Pages 撤回**：下线后不再公开，笔记和其中的链接都会保留。

文件菜单（在文件列表中右键笔记）和编辑器菜单里也有 **发布到 PicGo Pages**。

### 图片管理

命令面板提供 **上传当前笔记中的图片**、**下载当前笔记中的图片**、**转存当前笔记中的网络图片** 和 **选择本地图片上传并插入**。右键库内图片可以上传并替换当前笔记里的引用，没有引用则复制链接。只替换传输成功的图片，不修改共用的引用定义。开启「上传后清理本地原图」后，手动上传库内本地图片（批量或单张）全部成功时，会询问是否删除不再被引用的原图，按 Obsidian「已删除的文件」设置处理（系统回收站、库内回收站或永久删除）。

自动操作默认关闭，按设备开启。启用粘贴、拖拽后不再逐图弹窗。每张图片会立刻显示为 `![PicGo 上传中… id]()` 占位，上传完成后替换为链接，期间可以继续写；上传失败的图片会改为保存在库内。「粘贴图文混合内容时也上传图片」和「是否自动转存网络图片」需单独开启。排除域名用逗号分隔，同时排除子域。笔记属性 `picgo-auto-upload: false` 可禁用自动处理，也依次兼容 `image-auto-upload-pro` 和 `image-auto-upload`，不影响手动命令。

使用 Web Clipper 时，同时开启网络转存和剪藏监听。创建或修改 `Clippings/` 下的笔记后等待 1500 毫秒，处理**整篇**的符合条件的网络图片，包括旧链接。目录和延迟可配置。批量转存默认使用 `picgo-temp/`（旧版本默认的 `image-auto-upload-temp/` 会自动改为 `picgo-temp/`），失败时可能留下本地副本。网络下载只接受无重定向的 HTTPS 栅格图片，手机上还需来源站允许跨域。自动处理不会发布到 PicGo Pages。

## 确认之前会发生什么

确认之前，插件会在本地转换笔记，并检查引用的图片、视频和音频中哪些需要上传。插件只会发出只读请求，检查 PicGo Pages 是否可用；如果笔记已关联 PicGo Pages，还会查询它的公开链接。此时不会发送笔记内容或附件，也不会向 PicGo Cloud 或 vault 写入任何内容。如果在这个确认框中取消，插件不会发布或上传任何内容。

确认后，插件才会在 PicGo Pages 新建或复用、上传未缓存的文件、保存草稿并发布。如果发布失败，或你在后续提示中取消，已上传到 PicGo Cloud 相册的文件仍会保留，任何拿到链接的人仍然可以打开。撤回发布也不会删除这些文件。你可以在 PicGo Cloud Portal 的相册中删除它们。如果文件仍被在线的 PicGo Pages 引用，请先撤回或移除引用，再删除文件。

在相册中删除已上传的文件后，请先在 PicGo 插件设置的 **PicGo Pages 发布缓存** 中点 **清空缓存**，再重新发布。

## 限制

- **PicGo Pages 可能暂时不可用。** PicGo Pages 对所有 PicGo Cloud 账号开放；服务不可用时，发布会提示「PicGo Pages 暂不可用，请稍后再试。」
- **文件大小。** 插件中单个文件最大 100 MiB（文件会整个读入内存，这在手机上尤其要注意）。你的套餐可能有更低的单文件上限，总存储空间也由套餐决定。
- **标题和语言。** Obsidian 会在笔记上方显示文件名，但 PicGo Pages 只显示 Markdown 内容。如果笔记不是以一级标题开头（也没有与标题文字相同的一级标题），PicGo Pages 开头会加上 `# 标题`，标题取 `title` 属性或文件名。笔记没有 `lang` 属性时，PicGo Pages 会根据正文文字（中文、日文、韩文）推断，否则使用 Obsidian 的界面语言。两者都不会写进笔记。
- **不支持的语法会被转换，不会被悄悄丢掉。** 高亮、数学公式、图表、Dataview 查询、图片尺寸、嵌入的笔记、PDF 及其他不支持的嵌入、指向未发布笔记或本笔记标题的链接，以及可折叠或嵌套的 Callout，会降级为纯文本、代码块或更简单的 Markdown。发布之前，确认框会列出 PicGo Pages 上会不同的地方，并列出未发布的链接笔记名（最多 5 个，其余显示总数）。注释本来就不会发布，不会列出；没有其他差异时整块不显示。

## 披露

- **账号。** 发布到 PicGo Pages 和插件直传需要 PicGo Cloud 账号，本地第三方图床和下载不需要。部分功能和更高的额度需要付费套餐。
- **网络使用。** 命令、检测连接及已授权的自动任务可能访问本地 PicGo、由 PicGo 配置的第三方图床、下载或转存的图片来源站以及 PicGo Cloud：
  - `cloud.picgo.app`：登录页；
  - `api.picgo.app`：API（登录、PicGo Pages，以及通过 `POST /api/upload/presign` 和 `POST /api/album-items/complete` 进行公开上传）；
  - API 为每个上传文件返回的存储地址（预签名 URL，文件直接发送到那里）。

  插件始终使用 PicGo Cloud，没有环境设置。仅供开发：关闭 Obsidian 后在插件的 `data.json` 中设置 `"environment": "staging"`，会改用 `dev-cloud.picgo.app` 登录、`dev-api.picgo.app` 作为 API，只通过该账号上传，并在设置中显示 **切换到 PicGo Cloud** 按钮用于切回。
- **发送的内容。** 确认后，插件会上传笔记引用且未缓存的文件，并发送笔记标题和转换后的 Markdown，其中包含媒体 URL。任何拿到已上传文件链接的人都可以打开该文件，即使你在上传后中止发布。PicGo Pages 草稿总会带上固定的 `picgo-client: obsidian` 标记（不会写进你的笔记）。登录时，你的设备名称（默认根据平台生成，可以修改）会随令牌交换请求（`POST /api/tokens/exchange`）发送给 PicGo Cloud，并显示在 PicGo Cloud Portal 的「已登录的设备」列表中。`%%注释%%`、HTML 注释和未被引用的文件不会被发送。笔记的 frontmatter 属性中，只会发送标题和 PicGo Pages 选项（`lang`、`template`、`font`、`outline`）。
- **写入 vault 的内容。** 图片命令与已授权的自动处理可插入或替换图片链接、创建附件。发布到 PicGo Pages 不改正文，确认后直连会在新建前写 `picgo-page`，本机发布则在桌面端保存草稿返回 ID 后写入。发布成功后再写 `picgo-url`。桌面端会在插件的 `staging/` 下暂存转换稿，可能被同步工具复制。若保存中断请先核对 PicGo Pages 列表再新建。撤回不删除已上传的图片，需到实际图床管理。
- **设备设置。** 可选的本地服务密钥与 Cloud 令牌分开存入 Obsidian 安全存储。上传方式、上传地址、PicGo-Core 命令和配置文件、自动处理偏好、最近上传的链接和待恢复的 PicGo Pages 任务 ID 存在本机。
- **凭据。** 登录令牌保存在 Obsidian 的安全存储（secret storage）中，而不是插件的 `data.json`，因此 vault 同步工具不会把它带到其他设备。进行中的登录和设备名称只保存在本机（Obsidian 本地存储），同样不在 `data.json` 中。`data.json` 只包含所选环境、已上传文件的缓存（vault 路径和内容哈希 → 公开 HTTPS URL）以及最近看到的 PicGo Pages 版本。包含旧私有文件 ID 的缓存条目会被丢弃。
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

如果还想用真正的 PicGo Pages 编译器检查转换结果，把 `PICGO_HUB_DIR` 指向包含 URL 媒体编译器且已安装依赖的 PicGo Hub 仓库。如果未设置该变量，这些测试会被跳过：

```bash
PICGO_HUB_DIR=$HOME/Project/picgo-hub timeout 180 pnpm vitest run test/hub-contract.test.ts
```

手动测试构建时，把 `main.js` 和 `manifest.json` 复制到 `<Vault>/.obsidian/plugins/picgo/`。

## 发布

在干净的 `main` 分支上运行 `pnpm release`（和 PicGo-Core 一样通过 `@picgo/bump-version` 选择版本；`-t minor`、`-t prerelease -a`、`--version 1.2.0`、`-y`、`-d`（演练）等参数会原样传过去）。它会同步 `package.json`、`manifest.json` 和 `versions.json`（版本 → `minAppVersion`）的版本号，提交 `chore: release X.Y.Z` 并创建附注标签 `X.Y.Z`。检查提交和标签后，先推送 `main`，再推送标签（`git push origin main`、`git push origin X.Y.Z`），也可以加 `--push` 一步完成。不生成 CHANGELOG 文件，更新日志由 GitHub 自动生成。

**推送新标签 `X.Y.Z` 即自动发布**，标签不带 `v` 前缀，且必须与 `manifest.json` 的版本完全一致。测试、构建和 ZIP 校验通过后，GitHub 自动生成更新日志并发布 `picgo-<版本号>.zip`，同时为 Obsidian 和 BRAT 提供独立的 `main.js`、`manifest.json` 和可选的 `styles.css`。不需要手动确认草稿。修正已发布版本时请使用新版本号。

预发布版使用 `X.Y.Z-alpha` 或 `X.Y.Z-beta`，可以带序号（`X.Y.Z-alpha.1`）。GitHub 会将其标记为预发布版，不替代最新稳定版。打包步骤（`scripts/package-release.mjs`）会拒绝与三个版本文件不一致的标签。

## 许可证

[MIT](LICENSE)
