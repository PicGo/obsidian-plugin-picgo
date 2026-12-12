# PicGo Obsidian 插件 · 发布改为 URL 媒体 实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 subagent-driven-development（推荐）或 executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 让插件对接 Hub 新的页面媒体模型（`adopt-url-page-media`，Hub PR #236）：先确认、再公开上传附件、把 Markdown 改写成 https URL、保存草稿、发布；删除私有上传、预检和确认码。

**架构：** 转换器不再生成 `assets/<hash>-<name>` 合成路径，而是在附件位置写入不可能出现在正文里的占位符；发布编排在用户确认后逐个公开上传附件，拿到 `url` 后用纯函数替换占位符，再保存草稿、发布。确认框移到任何上传和写入之前。

**技术栈：** TypeScript、Obsidian API 1.11.4+、vitest、esbuild、pnpm。

**规格：** `docs/superpowers/specs/2026-12-10-obsidian-publish-plugin-design.md`（2026-12-11 修订版，§5.3–§5.5）。旧计划 `docs/superpowers/plans/2026-12-10-obsidian-plugin-publish.md` 中与此冲突的部分以本计划为准。

## 全局约束

- 沿用旧计划「全局约束」的全部条目，以下两条**替换**旧条目：
  - 附件只走单次 PUT：`POST /api/upload/presign` → PUT 到 `uploadUrl` → `POST /api/album-items/complete`。第一阶段不做分片上传。不再调用 `/api/upload/private/*`。
  - 发送到服务端的草稿请求体**只有** `{ draftVersion, title, markdown, coverUrl: null }`；发布请求体**只有** `{ key, publicationVersion, draftVersion }`。服务端是 zod `.strict()`，多一个字段即 400。
- 确认框在任何网络写入（建页面、写 frontmatter、上传、保存草稿）之前出现；用户取消时，除了 `GET /api/pages?limit=1` 探测之外不发生任何请求，也不写 vault。
- 占位符在替换之前绝不能被发送：`saveDraft` 之前断言 Markdown 中不含任何占位符，含则抛 `PublishError('error.convertFailed')`。
- 预签名 PUT 只带预签名响应给出的 `headers`，禁止 `Authorization` / `X-PicGo-Client`（大小写不敏感，命中则不发 PUT），与现状一致。
- 上传缓存 `data.json.assetCache` 的值从 `publicId` 改为公开 `url`（`https://` 开头）；读到不是 `https://` 开头的旧值一律丢弃（旧值是私有 `publicId`，在新模型下不可用）。
- `GET /api/pages?limit=1` 返回 `data.publishingEnabled === false` 时按「页面服务暂不可用」处理（`error.publishingUnavailable`），不继续。
- 每个任务结束前运行 `pnpm build && pnpm lint && pnpm test`（lint 只允许 `obsidianmd/settings-tab/prefer-setting-definitions` 一个警告），所有测试命令加 `timeout 180`。提交信息只用英文 / ASCII。

## 服务端契约（已核对 Hub `origin/main` 6d0143d，2026-12-11）

| 调用 | 请求 | 成功返回 | 需要处理的失败 |
|---|---|---|---|
| `GET /api/pages?limit=1` | — | `{items, total, pageLimit, limit, offset, publishingEnabled, matchedTotal}` | 403 `FORBIDDEN`（未开通）；503 `PAGE_PUBLISHING_UNAVAILABLE` |
| `POST /api/pages` | `{id}`（`sourceType` 省略即 markdown） | `PageDetail` | 409 `PAGE_COUNT_LIMIT`；409 `DUPLICATE_ID` |
| `PUT /api/pages/:id/draft` | `{draftVersion, title, markdown, coverUrl: null}` | `PageDetail` | 409 `PAGE_DRAFT_CONFLICT`（`details: {draftVersion}`）；413 `PAGE_MARKDOWN_SIZE`；400 `PAGE_MARKDOWN_STRUCTURE` |
| `POST /api/pages/:id/publish` | `{key, publicationVersion, draftVersion}` | `{id, online, publicUrl, publicationVersion, cacheWindowSeconds}` | 409 `PAGE_PUBLICATION_CONFLICT`；403 `ACCOUNT_FROZEN` |
| `POST /api/pages/:id/withdraw` | `{key, publicationVersion}` | 同 publish | 409 `PAGE_PUBLICATION_CONFLICT` |
| `POST /api/upload/presign` | `{filename, contentType?, sizeBytes}` | **顶层** `{success, objectKey, publicId, uploadUrl, url, method: "PUT", headers}`（没有 `data` 包裹） | 415 / 413 / 403，同旧私有接口 |
| `POST /api/album-items/complete` | `{objectKey, publicId, filename}` | `{data: {item}}`（插件只要求成功） | 同上 |

`/preflight`、`/inspect-source` 已删除；`PAGE_CONFIRMATION_REQUIRED`、`PAGE_ASSET_UNAVAILABLE` 不再存在。Hub 共享编译器已删除 `readPageSourceAssets`，用 `readPageMarkdownMediaUrls(markdown): string[]` 取页面里的 https 媒体 / 链接 URL。https 图片、单独成段的 https 音视频链接直接渲染；相对路径渲染为文字。

## 审查重点（Review Focus）

1. **占位符泄露**：上传失败、部分失败或替换遗漏时，含占位符或本地路径的 Markdown 被保存。由任务 3 的「unreplaced placeholder never reaches the server」钉住。
2. **取消后有副作用**：用户在确认框取消后，仍然写了 `picgo-page`、建了页面或上传了文件。由任务 3 的「cancel sends nothing but the probe」钉住。
3. **笔记内容出现与占位符相同的文本**（用户在正文里手写了占位符样式的字符串）被误替换。由任务 1 的「text that looks like a placeholder is not replaced」钉住。
4. **旧缓存把私有 `publicId` 当成 URL 写进页面**：升级后的第一次发布。由任务 2 的「drops cached values that are not https URLs」钉住。
5. **同一附件被引用多次 / 两个不同文件同名**：只上传一次，且各自替换到正确的 URL。由任务 1 的「same file twice → one asset, both replaced」与「same name in two folders → two assets」钉住。

## 文件结构

| 文件 | 变更 | 职责 |
|---|---|---|
| `src/convert/assets.ts` | 改 | `AssetRegistry` 为每个 vault 文件分配占位符；删除 `syntheticPath` / `markdownHref` |
| `src/convert/placeholders.ts` | 新 | 占位符的生成、识别、替换（纯函数） |
| `src/convert/types.ts` | 改 | `AssetRef` 用 `placeholder` 替代 `path`；`DegradationKind` 删除 `externalImage` |
| `src/convert/embeds.ts`、`src/convert/index.ts` | 改 | 嵌入改写为占位符；外部 https 图片保持 `![alt](url)` 不再计数 |
| `src/api/uploads.ts` | 改 | `uploadPublicFile` 取代 `uploadPrivateFile`，返回公开 `url` |
| `src/api/pages.ts` | 改 | 新草稿 / 发布请求体；删除 `preflightPage`、`PagePreflight`；`probePages` 读 `publishingEnabled` |
| `src/publish/state.ts` | 改 | `assetCache` 值为 URL，规范化时丢弃非 https 值 |
| `src/publish/flow.ts` | 改 | 新顺序：探测 → 转换 → 确认 → 绑定 → 上传并替换 → 保存 → 发布 |
| `src/publish/affected.ts` | 删 | 不再有受影响页面 |
| `src/obsidian/confirm-modal.ts` | 改 | 列出待上传文件 |
| `src/i18n/en.ts`、`zh.ts` | 改 | 新确认框文案；删除不再使用的键 |
| `README.md`、`README.zh-CN.md`、`AGENTS.md` | 改 | 披露改为「上传后可通过链接访问」 |
| `test/hub-contract.test.ts`、`test/fixtures/kitchen-sink.md` | 改 | 对接 `readPageMarkdownMediaUrls` |

---

### 任务 1：转换器输出占位符

**文件：**
- 创建：`src/convert/placeholders.ts`
- 修改：`src/convert/assets.ts`、`src/convert/types.ts`、`src/convert/embeds.ts`、`src/convert/index.ts`、`src/i18n/en.ts`、`src/i18n/zh.ts`
- 测试：`test/convert-placeholders.test.ts`；更新 `test/convert-embeds.test.ts`、`test/convert-final-fixes.test.ts`、`test/convert-fix2.test.ts` 中依赖 `assets/<hash>` 路径的断言

**Interfaces（后续任务使用）：**

```ts
// src/convert/types.ts
export interface AssetRef { placeholder: string; vaultPath: string; fileName: string; kind: AssetKind }
// src/convert/placeholders.ts
export function placeholderFor(index: number, nonce: string): string;           // 只含 [a-z0-9-]
export function findPlaceholders(markdown: string, nonce: string): string[];
export function replacePlaceholders(markdown: string, urls: ReadonlyMap<string, string>): string; // 未知占位符原样保留
// ConvertInput 新增 nonce: string（每次发布随机生成，测试传固定值）
```

占位符形如 `https://picgo-pending.invalid/<nonce>/<index>`：是合法的 https URL，嵌入图片、单独成段链接都能保持原有 Markdown 结构（视频/音频单独成段的规则不变）；`.invalid` 保证它永远不会被当真解析；`nonce` 由 `crypto.randomUUID()` 去掉连字符后取 16 位小写十六进制，使笔记正文几乎不可能恰好包含同一字符串。

- [ ] **步骤 1：编写失败的测试** `test/convert-placeholders.test.ts`
  - `it('same file twice → one asset, both replaced')`：`![[a.png]]` 出现两次，`result.assets.length === 1`，`replacePlaceholders(result.markdown, new Map([[result.assets[0].placeholder, 'https://m.example/a.png']]))` 后正文含两次 `![a.png](https://m.example/a.png)`，且 `findPlaceholders(..., nonce)` 为 `[]`。
  - `it('same name in two folders → two assets')`：`![[dir1/x.png]]`、`![[dir2/x.png]]` 得到两个不同占位符。
  - `it('text that looks like a placeholder is not replaced')`：正文已有 `https://picgo-pending.invalid/other/0`，使用不同 nonce 时 `findPlaceholders` 不返回它，替换后原样保留。
  - `it('video and audio stay standalone links')`：`![[v.mp4]]` 变为单独一段 `[v.mp4](<placeholder>)`。
  - `it('external https images are kept as images')`：`![x](https://e.example/x.png)` 原样保留，`degradations` 中没有 `externalImage`。
- [ ] **步骤 2：运行** `timeout 180 pnpm vitest run test/convert-placeholders.test.ts`，预期 FAIL（模块不存在 / 断言失败，记录输出）。
- [ ] **步骤 3：实现** `placeholders.ts`；`AssetRegistry.add(file, kind)` 返回带 `placeholder` 的 `AssetRef`（同一 `vaultPath` 只注册一次）；`embeds.ts` 用 `ref.placeholder` 作为链接目标（不再 `markdownHref`）；外部 https 图片保持原样；删除 `syntheticPath`、`markdownHref`、`externalImage` 及其 i18n 键 `degradation.externalImage`。
- [ ] **步骤 4：更新** 现有转换测试中断言 `assets/<hash>-…` 的地方为断言占位符（用固定 `nonce: '0123456789abcdef'`）；删除只测试合成路径命名规则的用例（安全文件名、FNV 碰撞编号），在报告中列出被删用例名。
- [ ] **步骤 5：运行** `timeout 180 pnpm test`，预期全部 PASS（`hub-contract` 在任务 4 前保持跳过，不设 `PICGO_HUB_DIR`）。
- [ ] **步骤 6：Commit** `git commit -m "feat: mark attachments with placeholders instead of synthetic paths"`

### 任务 2：公开上传与新的页面接口

**文件：**
- 修改：`src/api/uploads.ts`、`src/api/pages.ts`、`src/publish/state.ts`、`src/api/errors.ts`（如有引用已删除的错误码）
- 测试：`test/uploads-api.test.ts`、`test/pages-api.test.ts`、`test/state.test.ts`（新建或并入现有 state 测试）

**Interfaces：**

```ts
// src/api/uploads.ts
export async function uploadPublicFile(c: HubClient, transport: Transport,
  f: { fileName: string; bytes: ArrayBuffer; contentType: string | null }): Promise<string>; // 返回 https url
// src/api/pages.ts
export interface DraftInput { markdown: string; title: string; draftVersion: number }
export async function saveDraft(c: HubClient, id: string, d: DraftInput): Promise<PageDetail>;
export async function publishPage(c: HubClient, id: string,
  p: { key: string; publicationVersion: number; draftVersion: number }): Promise<PagePublishResult>;
export async function probePages(c: HubClient): Promise<void>; // publishingEnabled === false → HubError('http', 503, 'PAGE_PUBLISHING_UNAVAILABLE', …)
```

- [ ] **步骤 1：编写失败的测试**
  - uploads：`it('presigns publicly and returns the url')`——请求依次为 `POST /api/upload/presign`（体为 `{filename, contentType, sizeBytes}`）、PUT（头与预签名 `headers` 完全相等）、`POST /api/album-items/complete`（体为 `{objectKey, publicId, filename}`），返回值等于预签名响应顶层 `url`。`it('rejects a presign url that is not https')`：`url` 为 `http://…` 时抛 `HubError`，不发 PUT。保留现有的禁止头、完成接口网络重试（同体最多 2 次）、文件名截断用例，改为调用 `uploadPublicFile`。
  - pages：`it('sends exactly the draft fields')`——请求体 `toEqual({ draftVersion: 3, title: 't', markdown: 'm', coverUrl: null })`；`it('sends exactly the publish fields')`——`toEqual({ key, publicationVersion: 1, draftVersion: 3 })`；`it('treats publishingEnabled false as unavailable')`；删除 preflight 用例。
  - state：`it('drops cached values that are not https URLs')`——`normalizePluginData({ assetCache: { a: 'uuid-like', b: 'https://m.example/b.png' } })` 只保留 `b`。
- [ ] **步骤 2：运行** `timeout 180 pnpm vitest run test/uploads-api.test.ts test/pages-api.test.ts test/state.test.ts`，预期 FAIL。
- [ ] **步骤 3：实现**：`uploadPublicFile` 读取**顶层**预签名字段（`objectKey`、`publicId`、`uploadUrl`、`url`、`method`、`headers`），`url` 必须以 `https://` 开头；完成接口改为 `/api/album-items/complete`；删除 `uploadPrivateFile`、`preflightPage`、`PagePreflight`；`DraftInput` 去掉 `assets`；`saveDraft` / `publishPage` 按上面的确切字段构造请求体；`normalizePluginData` 过滤非 https 缓存值。
- [ ] **步骤 4：运行** 同步骤 2，预期 PASS。
- [ ] **步骤 5：Commit** `git commit -m "feat: upload attachments publicly and send the new page bodies"`

### 任务 3：发布编排与确认框

**文件：**
- 修改：`src/publish/flow.ts`、`src/obsidian/confirm-modal.ts`、`src/obsidian/publish-command.ts`（如需）、`src/i18n/en.ts`、`src/i18n/zh.ts`
- 删除：`src/publish/affected.ts` 及其测试用例
- 测试：`test/flow.test.ts`、`test/flow-helpers.ts`、`test/final-fixes-session.test.ts`

**Interfaces：**

```ts
export interface PublishSummary {
  title: string;
  url: string | null;            // 已绑定页面时取 data.pages / 笔记 picgo-url 不可靠，统一为：已绑定则 GET /api/pages/:id 的 publicUrl，未绑定为 null
  uploads: { fileName: string; size: number }[];   // 只列缓存中没有的文件
  degradations: ConvertResult['degradations'];
}
// PublishDeps 新增 nonce(): string
```

新顺序（替换 `publishNote`）：
1. `probePages`；
2. 转换（`nonce` 来自 `deps.nonce()`），本地大小检查；
3. 计算每个附件的 sha256，查缓存，得到 `uploads`（缓存未命中的文件）；
4. 若笔记已绑定页面，`GET /api/pages/:id` 取 `publicUrl`（404 视为未发布，`url: null`）；
5. `ui.confirmPublish(summary)`，取消 → `cancelled`，此前不得有任何写请求或 vault 写入；
6. 绑定与建页面（沿用现有 `bindAndCreate`：重复绑定选择、`DUPLICATE_ID` 重建、`setPageId` 在 `POST /api/pages` 之前）；
7. 远端版本检查与覆盖确认（沿用 `approveRemoteVersion` 规则）；
8. 逐个 `uploadPublicFile`，每成功一个立即写缓存并 `saveData()`；
9. `replacePlaceholders`，再用 `findPlaceholders` 断言为空，否则抛 `PublishError('error.convertFailed')`；
10. `saveDraft`（`PAGE_DRAFT_CONFLICT` 按现有规则确认后重试一次）；
11. `publishPage`，同一 `key` 网络重试最多 2 次；`PAGE_PUBLICATION_CONFLICT` 时重新保存并发布，最多 2 轮，每轮新 `key`；
12. `setUrl(publicUrl)`，返回 `published`。

- [ ] **步骤 1：编写失败的测试**（`flow.test.ts`，沿用 `flow-helpers.ts` 的脚本化传输）
  - `it('cancel sends nothing but the probe')`：确认返回 false，记录到的请求只有 `GET /api/pages?limit=1`（以及已绑定时的 `GET /api/pages/:id`），`note.setPageId` / `setUrl` 未被调用。
  - `it('lists only files that are not cached')`：两个附件、其中一个已缓存，`summary.uploads` 只有另一个。
  - `it('uploads, replaces and saves https urls')`：保存草稿的请求体 `markdown` 含预签名 `url`，不含 `picgo-pending.invalid`，且体的键集合恰为 `draftVersion,title,markdown,coverUrl`。
  - `it('unreplaced placeholder never reaches the server')`：让替换映射缺一项（例如上传返回后缓存写入被测替身丢弃），期望抛 `PublishError('error.convertFailed')` 且没有 `PUT /api/pages/:id/draft` 请求。
  - `it('an upload failure stops before saving and keeps finished uploads cached')`：第二个文件预签名返回 413 `QUOTA_EXCEEDED`，第一个文件的 URL 已在 `data.assetCache`，没有保存草稿请求，错误原样抛出。
  - `it('publishes with exactly key, publicationVersion and draftVersion')` 与 `it('same key on network retry')`。
  - `it('retries a publication conflict with a fresh save and key')`，最多 2 轮。
  - 删除所有 preflight / `PAGE_CONFIRMATION_REQUIRED` / `PAGE_ASSET_UNAVAILABLE` / `privateAssets` 用例，在报告中列出。
- [ ] **步骤 2：运行** `timeout 180 pnpm vitest run test/flow.test.ts`，预期 FAIL。
- [ ] **步骤 3：实现** `flow.ts` 新顺序；`confirm-modal.ts` 渲染：标题、链接（或「发布后生成」）、`confirm.uploadsHeading` + 文件名列表 + `confirm.uploadsNote`、退化统计；按钮 `confirm.uploadAndPublish`（有上传）或 `confirm.publish`。新增 i18n 键（英 / 中）：
  - `confirm.uploadsHeading`: `Files to upload to PicGo Cloud` / `将上传到 PicGo Cloud 的文件`
  - `confirm.uploadsNote`: `Anyone with the link can open these files once they are uploaded.` / `这些文件上传后，任何拿到链接的人都可以打开。`
  - `confirm.uploadAndPublish`: `Upload {{n}} files and publish` / `上传 {{n}} 个文件并发布`
  删除 `confirm.filesHeading`、`confirm.affectedCount`、`confirm.examples`、`confirm.andMore`、`confirm.publishFiles`；`test/i18n.test.ts` 的中英键集合一致性断言保持通过。
- [ ] **步骤 4：运行** `timeout 180 pnpm test`，预期 PASS；`grep -rn "preflight\|privateAssets\|PAGE_ASSET_UNAVAILABLE\|PAGE_CONFIRMATION_REQUIRED\|upload/private" src` 无输出。
- [ ] **步骤 5：Commit** `git commit -m "feat: confirm uploads before publishing with URL media"`

### 任务 4：Hub 契约测试与文档

**文件：**
- 修改：`test/hub-contract.test.ts`、`test/fixtures/kitchen-sink.md`（如需）、`README.md`、`README.zh-CN.md`、`AGENTS.md`

- [ ] **步骤 1：改写契约测试**：`HubCompiler` 改为 `{ compilePageMarkdown(m: string): unknown; readPageMarkdownMediaUrls(m: string): string[] }`；转换后用 `https://media.example/<index>` 替换全部占位符，断言：`compilePageMarkdown` 不抛错；`readPageMarkdownMediaUrls(replaced)` 包含每个替换 URL；替换前的 Markdown 中 `readPageMarkdownMediaUrls` 只返回占位符和笔记里本来就有的 https URL（证明本地路径不会被当成媒体）；保留「私有属性和注释不出现」「无 `obsidian://` / `mailto:` 链接」「页面选项一致」三个用例。
- [ ] **步骤 2：运行** `PICGO_HUB_DIR=$HOME/Project/picgo-hub timeout 180 pnpm vitest run test/hub-contract.test.ts`（Hub 主仓库需在 `origin/main` 6d0143d 或更新），预期 PASS；不设变量时全部跳过。
- [ ] **步骤 3：改文档**：README（中英）「确认之前会发生什么」改为「确认之前什么都不会发送；确认后才建页面、上传、保存草稿、发布」；「功能」与「发送的内容」改为附件上传到 PicGo Cloud 后**任何拿到链接的人都能访问**，取消发布不会撤销已上传的文件（可在 Portal 相册删除）；网络使用里上传请求改为公开上传接口。AGENTS.md 中的上传接口与「私有」字样同步修改。
- [ ] **步骤 4：运行** `pnpm build && pnpm lint && timeout 180 pnpm test`，预期通过。
- [ ] **步骤 5：Commit** `git commit -m "docs: describe public uploads and test against the URL media compiler"`
