# Obsidian 发布插件（第一阶段）— 设计文档

- 日期：2026-12-10
- 作者：dmahacker（+ AI 协作）
- 状态：已批准；2026-12-11 按 Hub 新的页面媒体模型（`openspec/changes/adopt-url-page-media`，PR #236）修订发布与附件部分

## 1. 意图与背景

做一个自有的 Obsidian 社区插件，把 PicGo Cloud 已有的能力带进 Obsidian，用来**吸引新用户**。

长期路线是让插件成为 Obsidian 的增强层：先发布，再同步整个 vault。单做同步很难和官方 Obsidian Sync、Remotely Save、iCloud、Git 拉开差距；PicGo 独有的是「一键把笔记发布成网页」（对标每月 $8 的 Obsidian Publish）和「附件变成可分享的链接」。所以分两个阶段：

1. **第一阶段（本文）**：从 vault 一键发布单篇笔记为 PicGo 页面。这是拉新的钩子。
2. **后续阶段**：vault 同步、多篇笔记组成的站点、端到端加密。这些用于留存，另行设计。

第一阶段复用已有的页面发布能力（`/api/pages`，见 `docs/engineering/page-publishing.md`）。插件在本地把 Obsidian 写法转成页面支持的 Markdown，再走「确认要上传的文件 → 公开上传附件并改写为 https 链接 → 保存草稿 → 发布」流程（用户已选定方案 A）。

> 2026-12-11 修订：Hub 已改为「页面媒体用 URL 嵌入」（`adopt-url-page-media`）：客户端自己上传文件，把 Markdown 里的本地路径改写成 https URL；草稿只收 `{ draftVersion, title, markdown, coverUrl }`；`preflight` 和发布确认码已删除，发布不再改变文件可见性。原先「私有上传 → 预检 → 确认公开」的设计作废，本文已按新模型改写。

## 2. 目标、非目标、反目标

**目标**

- 在 Obsidian（桌面端和手机端）里，对当前笔记执行「发布到 PicGo」，拿到稳定的页面链接，链接自动复制。
- 同一篇笔记修改后再次发布，更新同一个链接；换一台设备也能更新同一篇页面。
- 笔记引用的图片、视频、音频自动上传到 PicGo Cloud，在笔记里改写为 https 链接。上传后的文件可以通过链接访问，所以**上传之前**列出将要上传的文件，由用户确认。
- 无法完整呈现的 Obsidian 写法，在发布前明确告诉用户会怎样退化。
- 通过服务端指标衡量插件带来的登录、新注册、首次发布和付费转化。

**非目标（第一阶段不做）**

- vault 同步、版本历史、冲突处理。
- 多篇笔记组成站点、站点导航（对标 Obsidian Publish 的完整功能）。
- 端到端加密。
- 把 Portal 上的修改同步回 vault。
- 粘贴图片自动上传、替换为链接。社区已有基于 PicGo 桌面端的插件（`renmu123/obsidian-image-auto-upload-plugin`，定价页也链接了它），第一阶段不与之重叠。
- 公式（MathJax）、Mermaid 图表、Dataview 查询的渲染。

**反目标（即使能用也算失败）**

- 用户没有在确认框里看到文件清单，附件就被上传（上传即可通过链接访问）。
- 用户没打算公开的笔记内容被发送到服务器：`%%注释%%`、与页面无关的 frontmatter 属性（properties）、未被引用的附件。
- 插件做客户端埋点，违反 Obsidian 开发者政策，导致被移出社区目录。
- 插件改坏了用户的笔记。插件对 vault 的写入只限于本文 §5.6 列出的 frontmatter 绑定字段。
- 登录令牌被 vault 同步工具（Git、云盘等）带出设备。

## 3. 约束

- **Obsidian 开发者政策**（社区目录上架要求）：
  - README 必须写明：需要账号、完整功能需要付费、会联网（列出 PicGo Cloud API 域名和上传用的存储域名，并说明用途）、链接隐私政策。
  - 不能做客户端埋点，不能内置自动更新，代码不能混淆。
  - 必须带 LICENSE。名称和 ID 不能让人误以为是官方出品，ID 不能包含 `obsidian`。
- **手机端可用**：不能使用 Node/Electron API。网络请求用 Obsidian 的 `requestUrl`，它不受 CORS 限制，手机端也能用。
- **现有登录只接受 `http://localhost` 回调**（`openspec/specs/cli-auth`）。手机端插件无法开本地服务。
- **页面创作目前只对 `ADMIN_EMAILS` 开放**（`packages/worker/src/pages/page.availability.ts`）。第一阶段保持不变（§6.5）。
- **页面编译器的能力边界**（`packages/shared/src/page-markdown*.ts`）：
  - 提示框只认 GitHub 的 5 种类型，且标记后不能带标题。
  - 只认顶层提示框，没有高亮，也没有公式和图表。
  - 媒体（图片、视频、音频）只能来自 https URL，任意主机均可；还是本地或相对路径的，渲染为其文字。Hub 只把指向作者本人 PicGo Cloud 媒体的 URL 记为页面引用（用于相册删除保护）。
  - 只有 http(s) 链接和页内 `#` 锚点会保留为链接，其他链接（`.md` 相对链接、`obsidian://`、`mailto:`）只剩文字。外部 https 图片按原样作为图片显示。
  - 音视频只有「单独成段的普通链接」`[说明](https://…/x.mp4)` 才渲染为播放器；`![…](x.mp4)` 会被当成图片。另有经过净化的原始 `<img>`、`<video>`、`<audio>` 子集可用，第一阶段插件不使用。
  - 已支持 `::: details 标题` 折叠块。
  - 正文上限 2 MiB。
- 媒体沿用现有的单文件大小、总存储和页面数额度。
- 提交信息只用英文（Cloudflare 部署要求）。

## 4. 实现方案

| | 方案 | 取舍 |
|---|---|---|
| **A（已选）** | 插件在本地把 Obsidian 写法转成页面已支持的 Markdown，复用现有发布 API；页面编译器不改 | 上线最快，服务端改动最小。只有插件知道 `[[某笔记]]` 指向哪个文件、附件在哪里，转换放在插件里最自然。代价是部分写法会退化 |
| B | 服务端编译器原生支持 Obsidian 写法 | Portal 里能看到原始写法，在 Portal 和 vault 之间来回编辑不丢格式。但要改所有页面共用的编译器，笔记链接仍然得靠插件解析 |
| C | 整个文件夹发布成一个站点 | 与 Obsidian Publish 正面竞争，但第一阶段范围翻倍。留到后续阶段 |

用户选择 A。原计划同时补上 B 中成本低的部分，核实代码后发现插件端就能处理，第一阶段不改编译器（见 §6.2）。

## 5. 插件设计

### 5.1 形态与仓库

- 独立的公开 GitHub 仓库，社区目录要求如此：仓库根目录放 `manifest.json`，release 附带 `main.js`、`manifest.json`、`styles.css`。
- 插件名「PicGo」，ID `picgo`（用户 2026-12-10 确定），MIT 许可，开源。仓库 `PicGo/obsidian-plugin-picgo`。
- `minAppVersion` 设为 `1.11.4`，以便使用 SecretStorage（§5.2）。

### 5.2 登录

- 设置页提供「登录 PicGo Cloud」按钮。流程沿用现有的 PKCE：
  1. 插件生成 `state`、`verifier`、`challenge`，用系统浏览器打开 Portal 的 CLI 登录地址，回调为 `obsidian://picgo-auth`，并附带 `source=obsidian`，用于在服务端统计注册来源。
  2. 用户在浏览器登录或注册。Worker `/api/tokens/redirect` 签发一次性的 `code`，跳回 `obsidian://picgo-auth?code&state`。
  3. 插件用 `registerObsidianProtocolHandler("picgo-auth")` 接收回调，校验 `state` 后，调用 `/api/tokens/exchange` 换取令牌。
- **按设备签发令牌**：登录时带上 `client=obsidian` 和设备名（取自 Obsidian 的设备名设置，用户可改），服务端为这台设备新建一个令牌，可在 Portal 查看和吊销（§6.6）。
- 【我的决定】令牌存入 `app.secretStorage`，**不写入 `data.json`**。`data.json` 在 `.obsidian` 目录下，会被 Git 或云盘同步带走。
- 【我的决定】后备方案：系统没有注册 `obsidian://` 处理程序（例如部分 Linux 环境）时，跳回会失败。设置页提供「手动登录」：回调改为 Portal 的 `/login/code` 页，该页显示一次性 `code`，用户复制后粘贴到插件，插件仍用自己的 verifier 换取令牌。PKCE 保护不变：别人的 code 换不出令牌。

### 5.3 发布流程（用户视角）

命令「发布到 PicGo」，入口有命令面板、文件右键菜单和编辑器菜单：

1. **转换**（本地完成，见 §5.4），得到待发送的 Markdown（附件位置暂用占位）、附件清单和退化统计。正文、单个附件超过本地上限时直接报错，不做任何写入。
2. **唯一的确认框（在任何上传和写入之前）**，内容包括：
   - 标题和页面链接（首次发布显示「发布后生成」）；
   - 将要上传到 PicGo Cloud 的文件清单（已上传过且内容没变的文件不列入，见 §5.5），并说明「这些文件上传后可以通过链接访问」；
   - 退化提示，按类别计数，例如「2 个指向未发布笔记的链接会显示为普通文字」「1 个 Mermaid 图会显示为代码」「已移除 3 处 `%%注释%%`」；
   - 按钮「上传 N 个文件并发布」。没有需要上传的文件时显示「发布」。
   - 用户取消时什么都不发生：不上传、不建页面、不写 frontmatter。
3. **绑定页面**：笔记还没有绑定页面时，插件在本地生成页面 UUID，**先写入 frontmatter 的 `picgo-page`**，再调用 `POST /api/pages`（该接口接受客户端指定 ID，且重复调用幂等）。这样之后失败、换设备时都能找回同一份草稿，不会因孤儿草稿耗尽页面额度（草稿也计入额度）。
4. **上传附件**：走公开上传 `/api/upload/presign`（返回 `url`）→ PUT 到预签名地址 → `/api/album-items/complete`，用返回的 https URL 替换 Markdown 里的占位。已上传过、内容没变的附件直接复用缓存的 URL（§5.5）。
5. **保存草稿**：`PUT /api/pages/:id/draft`，请求体只有 `{ draftVersion, title, markdown, coverUrl: null }`。
6. **发布**：`POST /api/pages/:id/publish`，请求体 `{ key, publicationVersion, draftVersion }`。版本变了（在 Portal 或别的设备改过）时服务端返回冲突，插件按 §5.6 处理。
7. **完成**：通知「已发布，链接已复制」，提供「在浏览器打开」，并按返回的 `cacheWindowSeconds` 提示更新生效时间。frontmatter 写入 `picgo-url`（§5.6）。

其他命令：「复制页面链接」「在浏览器打开页面」「在 Portal 中编辑」「撤回发布」。删除页面只在 Portal 进行。

失败处理：
- 配额不足（页面数、单文件、总存储）：按错误码展示原因和升级入口。
- 网络中断：可以重新执行同一命令。发布使用幂等键，重试沿用同一个键；已上传的附件在缓存里，重试时不会再传。
- 上传中途失败：已传完的文件保留（已在缓存里），不保存草稿、不发布，提示用户重试。

### 5.4 Obsidian 写法转换（本地）

| Obsidian 写法 | 第一阶段处理 |
|---|---|
| `![[图片.png]]`、`![](相对路径)` | 用 `metadataCache.getFirstLinkpathDest` 解析到 vault 内文件，上传后改写为 `![文件名](https://…)`；解析不到的显示为文件名文字，退化提示 |
| `![[图片.png\|300]]` 尺寸 | 去掉尺寸，退化提示 |
| `![[视频.mp4]]`、`![[音频.mp3]]` | 上传后改写为**单独成段**的普通链接 `[文件名](https://…)`，服务端渲染为播放器。夹在一段文字中间的嵌入，拆出来放到该段之后，单独成段，计入退化提示 |
| `![[文件.pdf]]` 及其他类型的嵌入 | 显示为文件名文字，退化提示 |
| `![[另一篇笔记]]` 笔记嵌入 | 按 `[[另一篇笔记]]` 处理，退化提示 |
| `[[笔记]]`、`[[笔记\|别名]]`、`[[笔记#标题]]` | 目标笔记已发布（其 frontmatter 有绑定链接）时，转为指向它的页面链接，标题锚点去掉，链接到页面顶部；未发布时只显示文字（别名优先），退化提示 |
| 指向 vault 内 `.md` 的标准 Markdown 链接 | 按 `[[笔记]]` 处理 |
| http(s) 链接 | 保持不变 |
| 其他协议链接（`obsidian://`、`mailto:` 等） | 服务端只保留文字，计入退化提示 |
| 外部 URL 图片 `![alt](https://…)` | 保持不变，服务端直接显示。`http://` 等非 https 图片服务端只显示文字 |
| `> [!类型]`、`> [!类型] 标题` | 类型映射到 5 种页面类型（见下）。有自定义标题时，标题作为提示框内第一行的粗体文字 |
| `> [!类型]-`、`> [!类型]+` 可折叠 | 改写为 `::: details 标题`（无标题时用类型名），失去提示框颜色。`+` 也按折叠处理，计入退化提示 |
| 嵌套提示框 | 内层退化为普通引用块 |
| `==高亮==` | 去掉标记，保留文字，退化提示 |
| `%%注释%%`、`<!-- -->` | **删除**，计入提示 |
| `^块引用ID` | 删除 |
| `#标签` | 保持为文字 |
| `$公式$`、`$$…$$`、```` ```mermaid ````、```` ```dataview ```` | 原样作为代码显示，退化提示 |
| frontmatter | 只保留页面使用的键：`title`（作为页面标题）、`lang`、`template`、`font`、`outline`。**其他属性一律不发送** |

提示框类型映射：
- `note`、`info`、`todo`、`abstract`、`summary`、`tldr`、`quote`、`cite`、`example` → `note`
- `tip`、`hint`、`success`、`check`、`done`、`question`、`help`、`faq` → `tip`
- `important` → `important`
- `warning`、`attention` → `warning`
- `caution`、`danger`、`error`、`failure`、`fail`、`missing`、`bug` → `caution`
- 未知类型 → `note`

转换器做成纯函数（输入笔记文本和一个解析函数，输出带占位的 Markdown、附件清单和退化统计；上传完成后再用一个纯函数把占位替换为 URL），便于单元测试，不依赖 Obsidian 运行时。

### 5.5 附件去重

- 插件在 `data.json` 中保存「vault 路径 + 内容哈希 → 公开 URL」的映射，这部分不是机密（URL 本来就会出现在公开页面上）。
- 再次发布时，内容没变的附件直接复用 URL，不重复上传，也不重复占用存储。
- 映射丢失（换设备、重装插件）时会重新上传，产生重复素材。第一阶段接受这一点。
- 缓存的 URL 对应的文件可能已在相册里被删除。第一阶段不探测；用户可以在设置里清空上传缓存后重新发布。

### 5.6 笔记与页面的绑定，以 vault 为准

- 插件用 `app.fileManager.processFrontMatter` 在笔记 frontmatter 写入 `picgo-page`（页面 ID，**建草稿前**写入，见 §5.3）和 `picgo-url`（线上链接，首次发布成功后写入）。这两个键不发送到服务端。
- 笔记改名、移动后绑定不变。frontmatter 随笔记同步到其他设备，所以换设备也能更新同一页面。
- **以 vault 为准**：
  - 发布时带上插件上次记录的 `draftVersion`。
  - 如果服务端返回版本冲突（说明在 Portal 或别的设备改过），提示「这篇页面在别处被修改过，发布会用本笔记覆盖」，用户确认后，以最新版本号覆盖。
  - 只记录在插件本地、而这台设备没有记录时（例如换了设备），先取一次页面的当前版本号再发布，不提示冲突。
- 复制笔记会导致两篇笔记共享同一个 `picgo-page`。插件在本地记录「页面 ID → 文件路径」。发现另一篇笔记声称拥有同一个 ID 时，询问用户：作为新页面发布，还是更新原页面。
- 草稿 Markdown 的 frontmatter 带来源标记 `picgo-client: obsidian`。服务端原样保存，Portal 据此显示提示（§6.3），不需要数据库迁移。

### 5.7 统计（不做客户端埋点）

插件所有请求带 `X-PicGo-Client: obsidian/<插件版本>`，服务端据此分维度统计。安装量无法直接得到，以「通过插件完成登录的账号数」代替。

## 6. Hub 侧改动

### 6.1 登录支持 `obsidian://` 回调

- Portal 和 Worker 的回调白名单，在 `http://localhost`、`http://127.0.0.1` 之外，**只额外允许精确的 `obsidian://picgo-auth`**，其他 `obsidian://` 地址仍然拒绝。
- PKCE 和一次性 code 的要求不变。即使被别的应用截获，没有 verifier 也换不到令牌。
- Portal 新增 `/login/code` 后备页（§5.2）。回调白名单同时允许精确的 `<Portal 地址>/login/code`。
- 令牌改为按设备签发，见 §6.6。
- 同步更新 `openspec/specs/cli-auth/spec.md` 的相关条目。
- 注册来源：仿照邀请码的做法（`auth.invite.ts`：登录前写短期 cookie，在 `createUser` 时读取），把 `source=obsidian` 写入 `users.extra`，不需要迁移。目前 Portal 跳转 `/api/tokens/redirect` 时只透传 `callback`、`state`、`challenge`，要补上来源的传递。
- 登录页文案说明「正在登录 Obsidian 插件」。

### 6.2 页面编译器：第一阶段不改

【我的决定】核实代码后，可折叠提示框可以退化为已有的 `::: details`，带标题的提示框可以把标题写成粗体首行，这些插件端都能完成。给提示框新增标题、折叠字段，需要改动所有页面共用的已存储结构、校验和渲染，风险与收益不成比例。第一阶段不改编译器；如果用户反馈强烈，再单独提案。

### 6.3 Portal 提示来源

- 草稿带有 Obsidian 来源标记的页面，Portal 编辑器顶部显示：「这篇页面来自 Obsidian，在这里的修改会被下次从 Obsidian 发布时覆盖」。

### 6.4 指标

- `api_metrics` 增加客户端来源维度，读取 `X-PicGo-Client`。
- 注册来源存入 `users.extra`（§6.1）。
- 漏斗：插件登录 → 新注册 → 首次发布 → 第二次发布（更新）→ 付费。注册与付费从数据库统计，登录与发布从 `api_metrics` 统计。

### 6.5 页面功能开放：暂不改

- 第一阶段保留 `ADMIN_EMAILS` 限制。确认没有问题后，再单独改为所有人可用，不在本文范围内。
- 因此，插件先用手动安装（或 BRAT）内测，**开放前不提交社区目录**。
- 插件必须正确处理「页面功能未开放」：登录后用 `GET /api/pages` 的 `publishingEnabled` 或 403 响应判断，显示「账号暂未开通页面功能」，不要报未知错误。
- 免费版页面额度（3 篇，草稿也计入）不调整。插件在额度耗尽时说明原因，并给出升级和「在 Portal 删除不用的页面」两个入口。

### 6.6 按设备签发的登录令牌

现状：`/api/tokens/exchange` 对每个账号只返回同一个 `type="login"` 令牌，没有令牌列表和吊销接口。用户选定按设备签发。

- **签发**：`/api/tokens/exchange` 的请求体增加可选的 `client`（取值白名单，第一阶段只有 `obsidian`）和 `deviceName`（截断到 64 字符）。
  - 带 `client` 时，每次登录都新建一行 `type="device"`、`name="Obsidian · <设备名>"` 的令牌。
  - 不带 `client` 时，保持现有 CLI 行为不变。
  - `api_tokens.type` 是没有约束的 text 列，已有 `name`、`lastUsedAt`、`revokedAt`，预计**不需要迁移**。实现时如果发现需要迁移，先按数据库规范审批。
- **数量上限**【我的决定】：每个账号最多 10 个有效的设备令牌。超出时自动吊销最久未使用的那一个，防止重装插件留下的废令牌无限增长。
- **接口**（OAuth 凭据一律拒绝；`requiredOAuthScope` 对未登记路由本就返回拒绝，保持即可）：
  - `GET /api/tokens`：**只接受浏览器登录会话**，列出本账号未吊销的令牌。只返回 `id`、`name`、`type`、`createdAt`、`lastUsedAt`，**绝不返回令牌明文或密文**。
  - `DELETE /api/tokens/:id`：**只接受浏览器登录会话**（并校验可信 Origin），吊销指定令牌。拿到某个令牌的人不能用它去吊销同账号的其他设备。
  - `DELETE /api/tokens/current`：**只接受令牌**，吊销发起请求的这个令牌，供插件「退出登录」使用。
- **吊销必须立即生效**：令牌认证用 KV 缓存（`createTokenAuthCache`，60 秒后才异步重新校验）。吊销时除了写 `revokedAt`，还要删除该令牌哈希对应的缓存项。否则被吊销的令牌在边缘节点上还能再用一次。KV 跨边缘传播有延迟，这一点在规格中如实写明。
- **Portal**：在 Profile 页新增「已登录的设备」卡片（统一的玻璃卡片样式），列出名称、登录时间、最近使用时间，可逐个吊销。CLI 的登录令牌也列在这里，名称显示为「命令行」。
- **插件**：设置页「退出登录」先调用 `DELETE /api/tokens/current`，再清除 SecretStorage。任何请求收到 401 时，清除本地令牌并提示重新登录。
- 为后续 vault 同步做准备：那时需要的「按设备吊销」「设备数量限制」「异常设备告警」都建立在这套机制上。

### 6.7 规格与文档

这是新功能，且改变登录令牌的契约。按仓库规则，实现时新建一个 OpenSpec change，覆盖：

- `cli-auth`：`obsidian://` 回调、手动粘贴 code 的后备、按设备令牌、列出与吊销。
- 注册来源。

插件本身位于独立仓库，不写入 Hub 的规格。

## 7. 留给建造者决定的部分

- 插件内部的代码结构、构建工具（按 Obsidian 官方 sample plugin 的惯例即可）。
- 附件占位的具体形式。只要求上传前不会被发送，且替换时不会误伤正文。
- 大文件上传在手机端的内存处理方式。
- 来源标记在 frontmatter 中的具体键名。
- 确认框和通知的具体样式、文案（需 i18n：至少中文、英文）。

## 8. 用户已定（2026-12-10）

1. 令牌：按设备签发，并提供列表与吊销（§6.6）。
2. 页面功能开放：第一阶段不改，仍只对 `ADMIN_EMAILS` 开放；确认没有问题后，再改为所有人可用（§6.5）。
3. 免费版页面额度：不调整。

## 9. 我自己做的决定（供核对）

- 插件名「PicGo」、ID `picgo`、MIT 许可、开源（名称已由用户确认，原定「PicGo Cloud」/`picgo-cloud`）。
- 令牌存入 Obsidian SecretStorage，因此最低支持 Obsidian 1.11.4。
- 页面标题：优先取 frontmatter 的 `title`，否则用笔记文件名。
- `%%注释%%`、HTML 注释和非页面用的 frontmatter 属性一律不发送。
- 回调白名单只放开精确的 `obsidian://picgo-auth`；跳回失败时用 Portal 显示 code、手动粘贴作为后备。
- 页面 ID 在建草稿前就写入笔记 frontmatter；确认框在任何上传和写入之前弹出（2026-12-11 用户确认）。
- 第一阶段不改页面编译器：可折叠提示框退化为 `::: details`，提示框标题写成粗体首行，音视频拆成单独段落。
- 注册来源写入 `users.extra`，不做迁移。
- 换设备后附件可能重复上传，第一阶段接受。附件一旦上传即可通过链接访问（Hub 已不再提供「发布时才公开」）。
- 删除页面只能在 Portal 进行，插件只提供撤回。
