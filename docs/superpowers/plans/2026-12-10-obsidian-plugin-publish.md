# PicGo Obsidian 插件 · 第一阶段（登录与发布）实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 subagent-driven-development（推荐）或 executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 在 Obsidian（桌面端和手机端）里登录 PicGo Cloud，把当前笔记一键发布成 PicGo 页面：附件先私有上传，确认要公开的文件后发布，链接自动复制；再次发布更新同一页面。

**架构：** 插件分两层。纯逻辑层（`src/convert`、`src/api`、`src/auth`、`src/publish`、`src/i18n`）不导入 `obsidian`，用依赖注入接收网络、存储和界面，全部在 Node 里用 vitest 测试。Obsidian 胶水层（`src/main.ts`、`src/obsidian/*`）只做接线：`requestUrl`、SecretStorage、`processFrontMatter`、Modal、命令和菜单，用 build + lint + 手动验收把关。服务端不改，调用 Hub 已有接口（PR #234 提供登录和设备令牌）。

**技术栈：** TypeScript（strict）、Obsidian API 1.16 类型（`minAppVersion` 1.11.4）、esbuild、vitest、eslint-plugin-obsidianmd、pnpm。

**规格：** `docs/superpowers/specs/2026-12-10-obsidian-publish-plugin-design.md`（§5 插件设计，§6.5 页面功能未开放的处理，§7 留给建造者的部分）。服务端契约以 Hub 仓库 `openspec/changes/add-obsidian-plugin-auth` 和 `packages/worker/src/pages/page.routes.ts` 为准，本计划「服务端契约」一节已逐条摘录。

## 全局约束

- 插件 ID `picgo`，名称 `PicGo`，`minAppVersion` `1.11.4`，`isDesktopOnly` 为 `false`：不得使用 Node 或 Electron API。
- 纯逻辑层（`src/convert`、`src/api`（`transport-obsidian.ts` 除外）、`src/auth`、`src/publish`、`src/i18n`、`src/env.ts`、`src/device.ts`、`src/constants.ts`）**不得** `import 'obsidian'`；`obsidian` 包只有类型，没有运行时代码，导入后测试无法加载。
- 所有 HTTP 都通过 Obsidian `requestUrl`，并设 `throw: false`。发往 API 的请求带 `X-PicGo-Client: obsidian/<manifest.version>`，已登录时带 `Authorization: Bearer <token>`。**发往存储预签名地址的 PUT 只带预签名响应给出的 `headers`**，绝不带 `Authorization` 或 `X-PicGo-Client`。
- 环境固定两个：`production` 为 Portal `https://cloud.picgo.app`、API `https://api.picgo.app`；`staging` 为 Portal `https://dev-cloud.picgo.app`、API `https://dev-api.picgo.app`。默认 `production`。
- 令牌只存 `app.secretStorage`，ID 为 `picgo-token`；绝不写入 `data.json`、日志或通知。登录进行中的状态（`state`、`verifier`）和设备名存 `app.saveLocalStorage`（只在本设备），不进 `data.json`。
- 登录 URL：`<portal>/?callback=<cb>&state=<state>&challenge=<challenge>&source=obsidian`，`<cb>` 为精确的 `obsidian://picgo-auth`，手动登录时为 `<portal>/login/code`。登录进行中的状态 10 分钟后过期（服务端一次性 code 有效期 5 分钟）。
- 换令牌：`POST /api/tokens/exchange`，请求体 `{code, verifier, client: "obsidian", deviceName}`。设备名先去掉控制字符和格式字符、trim，再截断到 64 个字符；为空时用平台默认名。
- 插件对 vault 的写入只限当前笔记 frontmatter 的 `picgo-page` 和 `picgo-url` 两个键，只通过 `app.fileManager.processFrontMatter` 写入。
- 发送到服务端的草稿 frontmatter 只能包含 `lang`、`template`、`font`、`outline`，以及固定的 `picgo-client: obsidian`。`%%注释%%`、HTML 注释、其他属性、未被引用的附件一律不发送。
- 服务端限制，插件在本地先检查：正文 UTF-8 不超过 2 MiB（`2 * 1024 * 1024` 字节）；标题不超过 240 个字符（取 frontmatter `title`，否则用文件名）；单个附件不超过 100 MiB（插件自己的上限，因为手机端要把整个文件读进内存；服务端还有按套餐的单文件上限）。
- 附件只走单次 PUT（`/api/upload/private/presign` → PUT → `/api/upload/private/complete`），第一阶段不做分片上传。
- 界面文案提供英文和中文：`getLanguage()` 以 `zh` 开头用中文，否则用英文。文案用 sentence case（`eslint-plugin-obsidianmd` 的规则）。
- 不做客户端埋点；不在控制台打印笔记内容、令牌或 code。
- 每个任务结束前运行 `pnpm build && pnpm lint && pnpm test`，lint 允许的警告只有 `obsidianmd/settings-tab/prefer-setting-definitions`。提交信息只用英文 / ASCII。

## 服务端契约（已核对 Hub 代码，2026-12-10）

响应包裹：成功为 `{success: true, data}`（`/api/tokens/exchange` 例外，为 `{success: true, token}`）；失败为 `{success: false, code?, message, details?}`。路由层的 401 可能是纯文本 `Unauthorized`。

| 调用 | 请求 | 成功返回 | 需要处理的失败 |
|---|---|---|---|
| `POST /api/tokens/exchange`（无需令牌） | `{code, verifier, client, deviceName}` | `{token}` | 400 `Invalid code` / `Invalid verifier` / `Invalid request body` |
| `DELETE /api/tokens/current` | 无 | — | 401 |
| `GET /api/pages?limit=1` | — | `{items, total, pageLimit, publishingEnabled, …}` | 403 `FORBIDDEN`（账号未开通页面）；503 `PAGE_PUBLISHING_UNAVAILABLE` |
| `POST /api/pages`（幂等，可指定 ID） | `{id}` | `PageDetail` | 409 `PAGE_COUNT_LIMIT`（`details: {total, limit}`）；409 `DUPLICATE_ID`（ID 已被删除或属于别人） |
| `GET /api/pages/:id` | — | `PageDetail` | 404 `NOT_FOUND` |
| `PUT /api/pages/:id/draft` | `{markdown, coverPath: null, draftVersion, title, assets: [{path, publicId}], requireCompleteAssets: true}` | `PageDetail` | 409 `PAGE_DRAFT_CONFLICT`（`details: {draftVersion}`）；409 `PAGE_ASSET_UNAVAILABLE`（`details: {paths}`）；413 `PAGE_MARKDOWN_SIZE`；400 `PAGE_MARKDOWN_STRUCTURE` |
| `POST /api/pages/:id/preflight` | 空 | `{draftVersion, publicationVersion, privateAssets: [{publicId, fileName, affectedPageCount, affectedPages: [{id, title}]}], confirmation: string \| null}` | 同上 |
| `POST /api/pages/:id/publish` | `{key, publicationVersion, draftVersion, confirmation}` | `{id, online, publicUrl, publicationVersion, cacheWindowSeconds}` | 409 `PAGE_CONFIRMATION_REQUIRED`、`PAGE_PUBLICATION_CONFLICT`；403 `ACCOUNT_FROZEN`、`FORBIDDEN` |
| `POST /api/pages/:id/withdraw` | `{key, publicationVersion}` | `{id, online, publicationVersion, publicUrl}` | 409 `PAGE_PUBLICATION_CONFLICT` |
| `POST /api/upload/private/presign` | `{filename, contentType?, sizeBytes}` | `{objectKey, publicId, uploadUrl, method: "PUT", headers}` | 415 `FORBIDDEN_EXTENSION` / `UNSUPPORTED_MEDIA_TYPE`；413 `QUOTA_EXCEEDED`、`IMAGE_TOO_LARGE` / `VIDEO_TOO_LARGE` / `AUDIO_TOO_LARGE`；403 `ACCOUNT_FROZEN` |
| `POST /api/upload/private/complete` | `{objectKey, publicId, filename}` | `{publicId, visibility, previewUrl}` | 同上 |

`PageDetail` = `{id, title, draftVersion, publicationVersion, lastPublishedDraftVersion, online, takenDown, publicUrl, updatedAt, draft: {title, markdown, coverPath, assets}, draftUrl, previewUrl}`。所有 `/api/pages` 写接口要求 `Content-Type: application/json`。页面里的素材路径：服务端对 Markdown 链接按段做 `decodeURIComponent`，解码后的段不能为空、不能是 `.` 或 `..`，不能包含 `\ / : ? #` 或控制字符；`draft.assets[].path` 必须是**解码后**的路径。音视频只有单独成段的普通链接 `[说明](x.mp4)` 才渲染为播放器。

## 审查重点（Review Focus）

1. **令牌泄露给存储**：上传时向预签名地址 PUT 的请求带上了 `Authorization` 或 `X-PicGo-Client`。由任务 7 的测试断言 PUT 请求头恰好等于预签名返回的 `headers`。
2. **私密内容被发送**：跨行的 `%%注释%%`、callout 里的注释、frontmatter 里的其他属性、未被引用的附件被发出去；反过来，代码块里的 `%%`、`![[x]]`、`==` 被当成语法改掉。由任务 4、5 的测试覆盖。
3. **素材路径对不上**：文件名含空格、`#`、`?`、`:`、`%`、`[`、中文，或两个不同文件夹里的同名附件、同一附件引用两次，导致 Markdown 里的链接和 `assets[].path` 不一致，发布时报 `PAGE_ASSET_UNAVAILABLE`。由任务 5 的测试和任务 10 的 Hub 契约测试覆盖。
4. **用户没看到的文件被公开**：预检之后草稿或素材变了（服务端返回 `PAGE_CONFIRMATION_REQUIRED` 或 `PAGE_PUBLICATION_CONFLICT`），插件拿旧的 `confirmation` 重试，或跳过确认框。必须重新预检并再次确认。由任务 8 的测试覆盖。
5. **手机端登录被打断**：在浏览器登录期间 Obsidian 被系统杀掉，回来后回调找不到 `verifier`；或回调的 `state` 不匹配、已过期、被重放。由任务 2 的测试覆盖（进行中的状态持久化在本设备，回调只能用一次）。

---

## 文件结构

| 文件 | 职责 |
|---|---|
| `src/constants.ts` | 全局常量（回调、键名、上限） |
| `src/env.ts`（替换 `src/hub-origin.ts`） | 两个环境的 Portal / API 地址 |
| `src/device.ts` | 平台默认设备名、设备名规范化 |
| `src/i18n/{index,en,zh}.ts` | `t()`、英文与中文文案 |
| `src/api/transport.ts` | `Transport` 接口（纯类型） |
| `src/api/transport-obsidian.ts` | 用 `requestUrl` 实现 `Transport`（唯一导入 `obsidian` 的 api 文件） |
| `src/api/errors.ts` | `HubError`、`describeError()`：错误码 → 文案键和入口链接 |
| `src/api/client.ts` | `HubClient`：拼地址、加头、解析包裹、401 回调 |
| `src/api/tokens.ts`、`src/api/pages.ts`、`src/api/uploads.ts` | 各接口的类型化调用 |
| `src/auth/pkce.ts` | verifier、challenge、state |
| `src/auth/login.ts` | 登录状态机（开始、回调、手动 code） |
| `src/auth/token-store.ts` | SecretStorage 封装 |
| `src/convert/*.ts` | Obsidian 写法 → 页面 Markdown（纯函数） |
| `src/publish/state.ts` | `data.json` 的结构与默认值 |
| `src/publish/flow.ts` | 发布与撤回编排（注入依赖） |
| `src/obsidian/*.ts` | 设置页、登录界面、确认框、命令与菜单、vault 适配 |
| `src/main.ts` | 生命周期接线 |
| `test/*.test.ts` | 纯逻辑层测试；`test/hub-contract.test.ts` 用本机 Hub 仓库校验转换结果 |

---

### 任务 0：准备工作区

- [ ] **步骤 1：** 在 `~/Project/obsidian-plugin-picgo` 的 `main` 上提交规格副本和本计划：`git add docs && git commit -m "docs: add phase 1 design spec and plan"`。
- [ ] **步骤 2：** 把 `.worktree/` 加进 `.gitignore` 并提交，然后 `git worktree add .worktree/publish-v1 -b feat/publish-v1`，在其中运行 `pnpm install --frozen-lockfile`。
- [ ] **步骤 3：** 运行 `pnpm build && pnpm lint && pnpm test`。预期：构建通过，lint 只有 1 个 `prefer-setting-definitions` 警告，测试 6 个通过。

### 任务 1：常量、环境、设备名和中英文文案

**文件：**
- 创建：`src/constants.ts`、`src/env.ts`、`src/device.ts`、`src/i18n/index.ts`、`src/i18n/en.ts`、`src/i18n/zh.ts`
- 删除：`src/hub-origin.ts`、`test/hub-origin.test.ts`
- 修改：`src/settings.ts`（改用 `environment` 设置，下拉框 `PicGo Cloud` / `Staging (developers)`）
- 测试：`test/env.test.ts`、`test/device.test.ts`、`test/i18n.test.ts`

**Interfaces：**

```ts
// constants.ts
export const PLUGIN_CLIENT = 'obsidian';
export const AUTH_ACTION = 'picgo-auth';
export const AUTH_CALLBACK = 'obsidian://picgo-auth';
export const MANUAL_CODE_PATH = '/login/code';
export const TOKEN_SECRET_ID = 'picgo-token';
export const LS_PENDING_LOGIN = 'picgo-pending-login';
export const LS_DEVICE_NAME = 'picgo-device-name';
export const FM_PAGE = 'picgo-page';
export const FM_URL = 'picgo-url';
export const PAGE_CLIENT_KEY = 'picgo-client';
export const MAX_MARKDOWN_BYTES = 2 * 1024 * 1024;
export const MAX_TITLE_CHARS = 240;
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
export const LOGIN_TTL_MS = 10 * 60 * 1000;

// env.ts
export type EnvironmentId = 'production' | 'staging';
export interface Environment { id: EnvironmentId; portalOrigin: string; apiOrigin: string }
export function getEnvironment(id: unknown): Environment; // 未知值回落到 production

// device.ts
export interface PlatformFlags { isIosApp: boolean; isAndroidApp: boolean; isMacOS: boolean; isWin: boolean; isLinux: boolean; isTablet: boolean }
export function defaultDeviceName(p: PlatformFlags): string; // 'iPad' | 'iPhone' | 'Android tablet' | 'Android' | 'Mac' | 'Windows' | 'Linux' | 'Device'
export function normalizeDeviceName(value: string, fallback: string): string;

// i18n/index.ts
export type MessageKey = keyof typeof en;
export function setLocale(language: string): void;
export function t(key: MessageKey, vars?: Record<string, string | number>): string; // {{name}} 占位符
```

- [ ] **步骤 1：编写失败的测试**

```ts
expect(getEnvironment('staging')).toEqual({ id: 'staging', portalOrigin: 'https://dev-cloud.picgo.app', apiOrigin: 'https://dev-api.picgo.app' });
expect(getEnvironment('nope').id).toBe('production');
const none = { isIosApp: false, isAndroidApp: false, isMacOS: false, isWin: false, isLinux: false, isTablet: false };
expect(defaultDeviceName({ ...none, isIosApp: true, isTablet: true })).toBe('iPad');
expect(defaultDeviceName({ ...none, isAndroidApp: true })).toBe('Android');
expect(defaultDeviceName(none)).toBe('Device');
expect(normalizeDeviceName('  My\u0007 Phone\u200b ', 'Device')).toBe('My Phone');
expect(normalizeDeviceName('x'.repeat(80), 'D')).toHaveLength(64);
expect(normalizeDeviceName(' \t', 'Mac')).toBe('Mac');
expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
setLocale('zh-TW'); expect(t('settings.environment')).toBe(zh['settings.environment']);
setLocale('fr'); expect(t('settings.environment')).toBe(en['settings.environment']);
expect(t('confirm.publishFiles', { n: 3 })).toBe('Make 3 files public and publish');
```

- [ ] **步骤 2：** 运行 `pnpm test`，预期 FAIL（模块不存在）。
- [ ] **步骤 3：** 实现上述文件。`normalizeDeviceName` 去掉 `\p{Cc}\p{Cf}\p{Zl}\p{Zp}`，按码点截断。`zh.ts` 写成 `export const zh = {…} satisfies Record<MessageKey, string>`。`settings.ts` 的 `PicGoSettings` 改为 `{ environment: EnvironmentId }`。
- [ ] **步骤 4：** 运行 `pnpm build && pnpm lint && pnpm test`，预期 PASS。
- [ ] **步骤 5：** `git commit -m "feat: add environments, device names and en/zh strings"`

### 任务 2：HTTP 客户端与错误映射

**文件：**
- 创建：`src/api/transport.ts`、`src/api/transport-obsidian.ts`、`src/api/errors.ts`、`src/api/client.ts`
- 测试：`test/client.test.ts`、`test/errors.test.ts`

**Interfaces：**

```ts
// transport.ts
export interface HttpRequest { url: string; method: 'GET' | 'POST' | 'PUT' | 'DELETE'; headers: Record<string, string>; body?: string | ArrayBuffer; contentType?: string }
export interface HttpResponse { status: number; text: string; json: unknown } // json 解析失败时为 null
export type Transport = (request: HttpRequest) => Promise<HttpResponse>; // 网络失败时 reject

// errors.ts
export class HubError extends Error {
  constructor(readonly kind: 'http' | 'network', readonly status: number, readonly code: string | null, message: string, readonly details?: unknown);
}
export type HelpLink = 'pricing' | 'portalPages';
export function describeError(error: unknown): { key: MessageKey; vars?: Record<string, string | number>; links: HelpLink[] };

// client.ts
export interface HubClientOptions { apiOrigin: string; clientVersion: string; transport: Transport; getToken(): string | null; onUnauthorized(): void }
export class HubClient {
  constructor(options: HubClientOptions);
  request<T>(method: HttpRequest['method'], path: string, body?: unknown, opts?: { auth?: boolean }): Promise<T>; // 返回解析后的整个 JSON；auth 默认 true
}
```

`describeError` 的映射（文案键名由实现者按 `error.<name>` 命名，中英文都要）：网络错误 → 网络不可用；401 → 请重新登录；`FORBIDDEN` 且 status 403 且 message 为 `Pages are not available for this account` → 「账号暂未开通页面功能」；`PAGE_PUBLISHING_UNAVAILABLE` → 页面服务暂不可用；`PAGE_COUNT_LIMIT` → 「页面数已达上限（{total}/{limit}）」，链接 `pricing` 和 `portalPages`；`QUOTA_EXCEEDED` → 存储或文件数已满，链接 `pricing`；`IMAGE_TOO_LARGE` / `VIDEO_TOO_LARGE` / `AUDIO_TOO_LARGE` / `FILE_TOO_LARGE` → 文件超过套餐单文件上限，链接 `pricing`；`FORBIDDEN_EXTENSION` / `UNSUPPORTED_MEDIA_TYPE` / `CONTENT_TYPE_EXTENSION_MISMATCH` → 不支持的文件类型；`ACCOUNT_FROZEN` → 账号已冻结，链接 `pricing`；`PAGE_MARKDOWN_SIZE` → 笔记太大；`PAGE_MARKDOWN_STRUCTURE` → 笔记结构过于复杂；其他 → 通用错误并附服务端 message。

- [ ] **步骤 1：编写失败的测试**（`transport` 用记录请求的假函数）

```ts
// 认证请求
await client.request('GET', '/api/pages?limit=1');
expect(sent[0]).toMatchObject({ url: 'https://api.picgo.app/api/pages?limit=1', method: 'GET',
  headers: { Authorization: 'Bearer tok', 'X-PicGo-Client': 'obsidian/0.1.0' } });
// JSON 体
await client.request('POST', '/api/pages', { id: 'x' });
expect(sent[1]).toMatchObject({ body: '{"id":"x"}', contentType: 'application/json' });
// 不带认证
await client.request('POST', '/api/tokens/exchange', {}, { auth: false });
expect(sent[2].headers.Authorization).toBeUndefined();
// 401 纯文本 → onUnauthorized 被调用一次，抛 HubError(status 401, code null)
// 409 {success:false, code:'PAGE_COUNT_LIMIT', message, details:{total:3,limit:3}} → HubError 带 code 与 details
// transport reject → HubError kind 'network'
// 200 但 body 不是 JSON → HubError kind 'http'，status 200
expect(describeError(new HubError('http', 409, 'PAGE_COUNT_LIMIT', 'm', { total: 3, limit: 3 })))
  .toEqual({ key: 'error.pageLimit', vars: { total: 3, limit: 3 }, links: ['pricing', 'portalPages'] });
expect(describeError(new HubError('http', 403, 'FORBIDDEN', 'Pages are not available for this account')).key).toBe('error.pagesUnavailable');
```

- [ ] **步骤 2：** 运行 `pnpm test test/client.test.ts test/errors.test.ts`，预期 FAIL。
- [ ] **步骤 3：** 实现。`transport-obsidian.ts` 调用 `requestUrl({ url, method, headers, body, contentType, throw: false })`，`json` 用 `try { JSON.parse(res.text) } catch { null }`，不要读 `res.json`（非 JSON 时会抛错）。`HubClient` 不带令牌时也不发 `Authorization` 头。
- [ ] **步骤 4：** 运行 `pnpm build && pnpm lint && pnpm test`，预期 PASS。
- [ ] **步骤 5：** `git commit -m "feat: add Hub client with error mapping"`

### 任务 3：PKCE、登录状态机与令牌存储

**文件：**
- 创建：`src/auth/pkce.ts`、`src/auth/login.ts`、`src/auth/token-store.ts`、`src/api/tokens.ts`
- 测试：`test/pkce.test.ts`、`test/login.test.ts`、`test/tokens.test.ts`

**Interfaces：**

```ts
// pkce.ts（用 globalThis.crypto）
export function createVerifier(): string;            // 32 随机字节的 base64url，43 个字符
export function challengeFor(verifier: string): Promise<string>; // base64url(SHA-256(verifier))，无填充
export function createState(): string;               // crypto.randomUUID()

// tokens.ts
export function exchangeCode(client: HubClient, input: { code: string; verifier: string; deviceName: string }): Promise<string>;
export function revokeCurrentToken(client: HubClient): Promise<void>;

// token-store.ts
export interface SecretBackend { getSecret(id: string): string | null; setSecret(id: string, secret: string): void }
export class TokenStore { constructor(backend: SecretBackend); get(): string | null; set(token: string): void; clear(): void } // clear 写入 ''，get 把 '' 当作没有

// login.ts
export type LoginMode = 'app' | 'manual';
export interface PendingLogin { state: string; verifier: string; mode: LoginMode; expiresAt: number }
export interface LoginDeps {
  loadPending(): PendingLogin | null; savePending(p: PendingLogin | null): void; // 本设备 localStorage
  openUrl(url: string): void; now(): number;
  exchange(code: string, verifier: string): Promise<string>; saveToken(token: string): void;
}
export function buildLoginUrl(portalOrigin: string, p: { callback: string; state: string; challenge: string }): string;
export type CallbackResult = 'ok' | 'no-pending' | 'expired' | 'state-mismatch' | 'missing-code';
export class LoginFlow {
  constructor(deps: LoginDeps);
  start(mode: LoginMode, portalOrigin: string): Promise<void>;
  handleCallback(params: Record<string, string>): Promise<CallbackResult>; // obsidian://picgo-auth?code&state
  submitManualCode(code: string): Promise<Exclude<CallbackResult, 'state-mismatch'>>;
}
```

- [ ] **步骤 1：编写失败的测试**

```ts
expect(createVerifier()).toMatch(/^[A-Za-z0-9_-]{43}$/);
expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'); // RFC 7636 附录 B
expect(buildLoginUrl('https://cloud.picgo.app', { callback: 'obsidian://picgo-auth', state: 's', challenge: 'c' }))
  .toBe('https://cloud.picgo.app/?callback=obsidian%3A%2F%2Fpicgo-auth&state=s&challenge=c&source=obsidian');
// start('app') 保存 pending（expiresAt = now + 10 分钟），openUrl 收到 callback 为 obsidian://picgo-auth 的地址
// start('manual') 的 callback 为 https://cloud.picgo.app/login/code
// handleCallback({action:'picgo-auth', code:'k', state:<相同>}) → 'ok'；exchange 收到 ('k', verifier)；saveToken('tok')；pending 被清空
// 同一回调再来一次 → 'no-pending'，exchange 只被调用一次
// state 不同 → 'state-mismatch'，pending 保留（用户还可以完成正确的回调）
// now 超过 expiresAt → 'expired'，pending 被清空
// 模拟 Obsidian 重启：新建一个 LoginFlow，loadPending 返回之前保存的值 → handleCallback 仍然 'ok'
// submitManualCode('  k  ') → exchange 收到 'k'；空字符串 → 'missing-code'
// exchangeCode 发送 {code, verifier, client:'obsidian', deviceName}，auth:false，返回 json.token
// exchange 失败（HubError）时 pending 被清空，错误向上抛出
```

- [ ] **步骤 2：** 运行 `pnpm test`，预期 FAIL。
- [ ] **步骤 3：** 实现。`state` 比较用严格相等；回调先读并清空 pending 再调用 exchange，保证一次性。
- [ ] **步骤 4：** 运行 `pnpm build && pnpm lint && pnpm test`，预期 PASS。
- [ ] **步骤 5：** `git commit -m "feat: add PKCE login flow and token storage"`

### 任务 4：转换（一）：分段、frontmatter、注释与行内清理

**文件：**
- 创建：`src/convert/types.ts`、`src/convert/segments.ts`、`src/convert/frontmatter.ts`、`src/convert/cleanup.ts`、`src/convert/index.ts`
- 测试：`test/convert-basics.test.ts`

**Interfaces：**

```ts
// types.ts
export type DegradationKind =
  | 'commentRemoved' | 'highlight' | 'math' | 'diagram' | 'dataview'
  | 'imageSize' | 'mediaSplit' | 'unsupportedEmbed' | 'missingEmbed' | 'noteEmbed' | 'externalImage'
  | 'unpublishedLink' | 'otherProtocolLink' | 'calloutFoldable' | 'calloutNested';
export type AssetKind = 'image' | 'video' | 'audio';
export interface AssetRef { path: string; vaultPath: string; fileName: string; kind: AssetKind } // path 为解码后的合成路径
export interface ResolvedFile { vaultPath: string; name: string; extension: string } // extension 小写、不带点
export interface ResolvedNote { vaultPath: string; publishedUrl: string | null }
export interface LinkResolver {
  file(linkpath: string): ResolvedFile | null;   // 已对应 metadataCache.getFirstLinkpathDest
  note(linkpath: string): ResolvedNote | null;   // 目标是 .md 笔记时；publishedUrl 来自其 picgo-url
}
export interface ConvertInput { text: string; fileBasename: string; properties: Record<string, unknown>; resolver: LinkResolver }
export interface ConvertResult { markdown: string; title: string; assets: AssetRef[]; degradations: Partial<Record<DegradationKind, number>> }

// segments.ts
export type Segment = { type: 'text'; lines: string[] } | { type: 'fence'; info: string; lines: string[] }; // fence 原样保留，含首尾行
export function splitSegments(body: string): Segment[];
// frontmatter.ts
export function stripFrontmatter(text: string): string;  // 去掉开头的 --- … ---，未闭合时原样返回
export function pageFrontmatter(properties: Record<string, unknown>): string; // 返回 '---\n…\n---\n'
export function pageTitle(properties: Record<string, unknown>, fileBasename: string): string;
// index.ts
export function convertNote(input: ConvertInput): ConvertResult;
```

规则：`pageFrontmatter` 只输出 `lang`、`template`、`font`（非空字符串）和 `outline`（布尔），值用 `JSON.stringify` 写成 YAML 双引号字符串，最后固定一行 `picgo-client: obsidian`。`%%…%%` 可跨行（包括空行），但不跨代码块；未闭合的 `%%` 从该处删到所在 text 段末尾；`<!-- … -->` 同理。行内代码 `` `…` `` 里的内容不改。`==x==` → `x`。行尾块 ID `^[A-Za-z0-9-]+$`（前面有空白）删除。`$…$`、`$$…$$` 包成代码（行内 `` `$x$` ``，块级 ```` ```latex ````）计入 `math`；`mermaid` 代码块计入 `diagram`，`dataview` / `dataviewjs` 代码块计入 `dataview`，这三种代码块原样保留。

- [ ] **步骤 1：编写失败的测试**（resolver 用返回 null 的假实现）

```ts
const r = convertNote({ text: '---\ntitle: Hello\nsecret: x\nlang: zh-CN\noutline: false\n---\nA %%hide\nme%% B\n', fileBasename: 'note', properties: { title: 'Hello', secret: 'x', lang: 'zh-CN', outline: false }, resolver });
expect(r.title).toBe('Hello');
expect(r.markdown).toBe('---\nlang: "zh-CN"\noutline: false\npicgo-client: obsidian\n---\nA  B\n');
expect(r.markdown).not.toContain('secret');
expect(r.degradations.commentRemoved).toBe(1);
expect(convertNote({ text: '```\n%%keep%% ==x== ![[a.png]]\n```\n', … }).markdown).toContain('%%keep%% ==x== ![[a.png]]');
expect(convertNote({ text: 'use `%%a%%` and ==b== ok ^abc-1\n', … }).markdown).toContain('use `%%a%%` and b ok\n');
expect(convertNote({ text: 'x <!-- a\nb --> y\n', … }).markdown).toContain('x  y');
expect(convertNote({ text: 'E=$mc^2$\n', … }).markdown).toContain('E=`$mc^2$`');
expect(pageTitle({}, 'my note')).toBe('my note');
expect(pageTitle({ title: 'x'.repeat(300) }, 'n')).toHaveLength(240);
expect(pageTitle({ title: 42 }, 'n')).toBe('n');
// properties 里 template: 123、font: ['a'] 这类非字符串值不输出
```

- [ ] **步骤 2：** 运行 `pnpm test test/convert-basics.test.ts`，预期 FAIL。
- [ ] **步骤 3：** 实现上述函数。`convertNote` 此时只串起 frontmatter、分段和清理；嵌入、链接、callout 留给任务 5、6，按原文输出。
- [ ] **步骤 4：** 运行 `pnpm build && pnpm lint && pnpm test`，预期 PASS。
- [ ] **步骤 5：** `git commit -m "feat: convert frontmatter, comments and inline marks"`

### 任务 5：转换（二）：附件嵌入与合成路径

**文件：**
- 创建：`src/convert/media-types.ts`、`src/convert/assets.ts`、`src/convert/embeds.ts`
- 修改：`src/convert/index.ts`
- 测试：`test/convert-embeds.test.ts`

**Interfaces：**

```ts
// media-types.ts（扩展名列表照抄 Hub packages/shared/src/media.ts，见下）
export function assetKind(extension: string): AssetKind | null;
export function contentTypeFor(extension: string): string | null;
// assets.ts
export function syntheticPath(vaultPath: string, fileName: string): string; // `assets/<fnv1a32(vaultPath) 8 位十六进制>-<安全文件名>`
export class AssetRegistry { add(file: ResolvedFile, kind: AssetKind): AssetRef; list(): AssetRef[] } // 同一 vaultPath 只登记一次；路径冲突时在扩展名前加 -2、-3
export function markdownHref(path: string): string; // 每段 encodeURIComponent
// embeds.ts
export function convertEmbeds(line: string, ctx: { resolver: LinkResolver; assets: AssetRegistry; count(kind: DegradationKind): void }): { line: string; trailing: string[] };
```

扩展名（与 Hub 一致）：图片 `apng avif bmp gif heic heif ico jfif jpe jpeg jpg pjp pjpeg png svg tif tiff webp`；视频 `3g2 3gp avi m1v m2ts m2v m4v mkv mov mp2t mp4 mpeg mpg ogv qt webm`；音频 `aac aif aiff flac m3u m4a mp3 oga ogg opus wav weba`。安全文件名：把 `\ / : ? # %` 和控制字符替换为 `-`，去掉开头的 `.`，为空时用 `file`。

规则（规格 §5.4）：
- `![[x.png]]`、`![[x.png|300]]`、`![alt](相对路径)`（路径先 `decodeURI`）→ `![<文件名>](<href>)`，图片 alt 里的 `[`、`]` 加反斜杠；有尺寸时计 `imageSize`。
- `![[x.mp4]]` / 音频 → 单独成段的 `[<文件名>](<href>)`。整行只有这个嵌入时原地替换（前后保证空行）；夹在文字中间时从原行删除，放进 `trailing`，由调用方在当前段落结束后作为独立段落输出，计 `mediaSplit`。
- 解析不到文件 → 显示文件名文字，计 `missingEmbed`；其他类型（pdf 等）→ 文件名文字，计 `unsupportedEmbed`；`![[某笔记]]`（解析为 .md）→ 交给任务 6 的链接规则，计 `noteEmbed`。
- `![alt](https://…)` → `[alt](https://…)`，计 `externalImage`。

- [ ] **步骤 1：编写失败的测试**（resolver 用内存表：`a.png → attachments/a.png`，`dir1/x.png`、`dir2/x.png`，`v.mp4`，`doc.pdf`，`My #1: photo?.png`）

```ts
const r = convertNote({ text: '![[a.png|300]]\n\n![[a.png]]\n', … });
expect(r.assets).toHaveLength(1);
expect(r.markdown).toMatch(/!\[a\.png\]\(assets\/[0-9a-f]{8}-a\.png\)/);
expect(r.degradations.imageSize).toBe(1);
// 同名不同目录 → 两个不同 path
// 'My #1: photo?.png' → path 为 assets/<hash>-My -1- photo-.png，href 为 encodeURIComponent 后的段，且 decodeURIComponent(href 的最后一段) === path 的最后一段
const v = convertNote({ text: 'see ![[v.mp4]] here\n', … });
expect(v.markdown).toMatch(/\nsee  here\n\n\[v\.mp4\]\(assets\/[0-9a-f]{8}-v\.mp4\)\n$/);
expect(v.assets[0]).toMatchObject({ kind: 'video', fileName: 'v.mp4' });
expect(r2.degradations.mediaSplit).toBe(1);
expect(convertNote({ text: '![[doc.pdf]]\n', … }).markdown).toContain('doc.pdf');
expect(convertNote({ text: '![x](https://e.com/a.png)\n', … }).markdown).toContain('[x](https://e.com/a.png)');
// 未被引用的附件不出现在 assets 里；代码块中的 ![[a.png]] 不产生 asset
```

- [ ] **步骤 2：** 运行 `pnpm test test/convert-embeds.test.ts`，预期 FAIL。
- [ ] **步骤 3：** 实现并接入 `convertNote`（嵌入处理在任务 4 的清理之后、只对 text 段、跳过行内代码）。FNV-1a 32 位按 UTF-8 字节计算。
- [ ] **步骤 4：** 运行 `pnpm build && pnpm lint && pnpm test`，预期 PASS。
- [ ] **步骤 5：** `git commit -m "feat: convert attachment embeds into page assets"`

### 任务 6：转换（三）：笔记链接与 callout

**文件：**
- 创建：`src/convert/links.ts`、`src/convert/callouts.ts`
- 修改：`src/convert/index.ts`
- 测试：`test/convert-links.test.ts`、`test/convert-callouts.test.ts`

**Interfaces：**

```ts
export function convertLinks(line: string, ctx: { resolver: LinkResolver; count(kind: DegradationKind): void }): string;
export const CALLOUT_TYPE_MAP: Record<string, 'note' | 'tip' | 'important' | 'warning' | 'caution'>;
export function convertCallouts(lines: string[], count: (kind: DegradationKind) => void): string[];
```

链接规则：`[[n]]`、`[[n|别名]]`、`[[n#标题]]`、`![[n]]`（笔记）、指向 vault 内 `.md` 的 `[文字](相对路径.md)`：目标有 `publishedUrl` → `[显示文字](publishedUrl)`（去掉标题锚点）；否则只输出显示文字（别名优先，其次 `n`，`#标题` 部分去掉），计 `unpublishedLink`。`[[#标题]]`（本笔记内）→ 标题文字，计 `unpublishedLink`。`http(s)` 链接不变；`obsidian://`、`mailto:` 等其他协议 → 只保留文字，计 `otherProtocolLink`。`#标签` 不变。

Callout 规则：类型映射照抄规格 §5.4（`note info todo abstract summary tldr quote cite example`→note；`tip hint success check done question help faq`→tip；`important`→important；`warning attention`→warning；`caution danger error failure fail missing bug`→caution；未知→note，大小写不敏感）。`> [!type] 标题` → `> [!NOTE]`（大写），标题作为下一行 `> **标题**`。`> [!type]-` / `+` → `::: details <标题或类型名>`、去掉 `> ` 的正文、`:::`，计 `calloutFoldable`。嵌套 `> > [!x]` → 去掉内层标记行（有标题时保留为粗体），计 `calloutNested`。

- [ ] **步骤 1：编写失败的测试**

```ts
// resolver.note: 'Pub' → publishedUrl 'https://p.picgo.app/p/abc/1'，'Draft' → null
expect(conv('See [[Pub|here]] and [[Draft#Sec]] and [[Pub#Sec]]')).toContain('See [here](https://p.picgo.app/p/abc/1) and Draft and [Pub](https://p.picgo.app/p/abc/1)');
expect(conv('[x](Draft.md) [m](mailto:a@b.c) [o](obsidian://open?x)')).toContain('x m o');
expect(convertNote({ text: 'a [[Draft]] [m](mailto:a@b.c) [o](obsidian://open?x)\n', … }).degradations).toMatchObject({ unpublishedLink: 1, otherProtocolLink: 2 });
expect(conv('> [!info] Read this\n> body')).toContain('> [!NOTE]\n> **Read this**\n> body');
expect(conv('> [!bug]\n> x')).toContain('> [!CAUTION]\n> x');
expect(conv('> [!faq]- Why?\n> because')).toContain('::: details Why?\nbecause\n:::');
expect(conv('> [!tip]+\n> y')).toContain('::: details tip\ny\n:::');
expect(conv('> [!note]\n> > [!warning] Inner\n> > z')).toContain('> > **Inner**\n> > z');
expect(conv('> [!whatever]\n> q')).toContain('> [!NOTE]');
```

- [ ] **步骤 2：** 运行 `pnpm test test/convert-links.test.ts test/convert-callouts.test.ts`，预期 FAIL。
- [ ] **步骤 3：** 实现并接入 `convertNote`：callout 先于嵌入和链接处理（作用于 text 段的行）；笔记嵌入在嵌入阶段交给 `convertLinks` 的规则。
- [ ] **步骤 4：** 运行 `pnpm build && pnpm lint && pnpm test`，预期 PASS。
- [ ] **步骤 5：** `git commit -m "feat: convert note links and callouts"`

### 任务 7：页面与上传接口

**文件：**
- 创建：`src/api/pages.ts`、`src/api/uploads.ts`
- 测试：`test/pages-api.test.ts`、`test/uploads-api.test.ts`

**Interfaces：**

```ts
// pages.ts（类型按「服务端契约」一节）
export interface PageDetail { id: string; draftVersion: number; publicationVersion: number; online: boolean; publicUrl: string | null; draftUrl: string | null }
export interface PagePreflight { draftVersion: number; publicationVersion: number; confirmation: string | null; privateAssets: { publicId: string; fileName: string; affectedPageCount: number; affectedPages: { id: string; title: string }[] }[] }
export interface PagePublishResult { id: string; online: boolean; publicUrl: string | null; publicationVersion: number; cacheWindowSeconds?: number }
export interface DraftInput { markdown: string; title: string; draftVersion: number; assets: { path: string; publicId: string }[] }
export function probePages(c: HubClient): Promise<void>;                 // GET /api/pages?limit=1，只关心是否抛错
export function createPage(c: HubClient, id: string): Promise<PageDetail>;
export function getPage(c: HubClient, id: string): Promise<PageDetail>;
export function saveDraft(c: HubClient, id: string, d: DraftInput): Promise<PageDetail>; // coverPath: null, requireCompleteAssets: true
export function preflightPage(c: HubClient, id: string): Promise<PagePreflight>;
export function publishPage(c: HubClient, id: string, p: { key: string; publicationVersion: number; draftVersion: number; confirmation: string | null }): Promise<PagePublishResult>;
export function withdrawPage(c: HubClient, id: string, p: { key: string; publicationVersion: number }): Promise<PagePublishResult>;
// uploads.ts
export function uploadPrivateFile(c: HubClient, transport: Transport, f: { fileName: string; bytes: ArrayBuffer; contentType: string | null }): Promise<string>; // 返回 publicId
```

- [ ] **步骤 1：编写失败的测试**

```ts
await saveDraft(client, 'p1', { markdown: 'm', title: 't', draftVersion: 2, assets: [{ path: 'assets/a.png', publicId: 'u' }] });
expect(JSON.parse(sent.at(-1).body)).toEqual({ markdown: 'm', title: 't', draftVersion: 2, coverPath: null, assets: [{ path: 'assets/a.png', publicId: 'u' }], requireCompleteAssets: true });
expect(sent.at(-1)).toMatchObject({ method: 'PUT', url: 'https://api.picgo.app/api/pages/p1/draft' });
// preflight：POST，无 body；页面 ID 经 encodeURIComponent
// 上传：presign 返回 {success:true, data:{objectKey:'k', publicId:'u', uploadUrl:'https://r2.example/put?sig', method:'PUT', headers:{'Content-Type':'image/png'}}}
const put = sent.find((r) => r.url.startsWith('https://r2.example'));
expect(put.headers).toEqual({ 'Content-Type': 'image/png' });   // 审查重点 1：不带 Authorization、X-PicGo-Client
expect(put.body).toBe(bytes);
expect(JSON.parse(completeRequest.body)).toEqual({ objectKey: 'k', publicId: 'u', filename: 'a.png' });
// presign 请求体含 sizeBytes = bytes.byteLength；PUT 返回 403 → HubError，不调用 complete
```

- [ ] **步骤 2：** 运行 `pnpm test test/pages-api.test.ts test/uploads-api.test.ts`，预期 FAIL。
- [ ] **步骤 3：** 实现。PUT 直接用传入的 `transport`（不经 `HubClient`），状态码不是 2xx 时抛 `HubError('http', status, null, 'Upload failed')`。
- [ ] **步骤 4：** 运行 `pnpm build && pnpm lint && pnpm test`，预期 PASS。
- [ ] **步骤 5：** `git commit -m "feat: add page and private upload API calls"`

### 任务 8：发布编排

**文件：**
- 创建：`src/publish/state.ts`、`src/publish/flow.ts`
- 测试：`test/flow.test.ts`

**Interfaces：**

```ts
// state.ts（data.json）
export interface PluginData {
  environment: EnvironmentId;
  assetCache: Record<string, string>;                                   // `${vaultPath}\n${sha256}` → publicId
  pages: Record<string, { draftVersion: number; publicationVersion: number }>; // 本设备上次记录的版本
}
export const DEFAULT_DATA: PluginData;
export function assetCacheKey(vaultPath: string, sha256: string): string;

// flow.ts
export interface PublishSummary { title: string; url: string | null; privateAssets: PagePreflight['privateAssets']; degradations: ConvertResult['degradations'] }
export interface PublishUi {
  confirmPublish(s: PublishSummary): Promise<boolean>;
  confirmOverwrite(): Promise<boolean>;                            // 页面在别处被修改过
  chooseDuplicate(otherPath: string): Promise<'new' | 'update' | 'cancel'>; // 另一篇笔记也绑定了这个页面
  confirmRecreate(): Promise<boolean>;                            // 页面已被删除，作为新页面发布？
  progress(key: MessageKey, vars?: Record<string, string | number>): void;
}
export interface NoteAccess {
  read(): Promise<ConvertInput>; path: string;
  binding(): { pageId: string | null; url: string | null };
  setPageId(id: string): Promise<void>; setUrl(url: string | null): Promise<void>;
  otherNotesWithPage(pageId: string): string[];
  readAsset(vaultPath: string): Promise<ArrayBuffer>; assetSize(vaultPath: string): number; // TFile.stat.size
}
export interface PublishDeps {
  client: HubClient; transport: Transport; note: NoteAccess; ui: PublishUi;
  data: PluginData; saveData(): Promise<void>; newId(): string; sha256(b: ArrayBuffer): Promise<string>;
}
export type PublishOutcome = { kind: 'published'; url: string; cacheWindowSeconds: number } | { kind: 'cancelled' };
export function publishNote(deps: PublishDeps): Promise<PublishOutcome>;
export function withdrawNote(deps: Pick<PublishDeps, 'client' | 'note' | 'data' | 'saveData' | 'newId'>): Promise<'withdrawn' | 'not-published'>;
export class PublishError extends Error { constructor(readonly key: MessageKey, readonly vars?: Record<string, string | number>) }
```

`publishNote` 的顺序（规格 §5.3、§5.5、§5.6）：
1. `probePages`（未开通时由 `describeError` 给出「账号暂未开通页面功能」）。
2. `convertNote`；正文 UTF-8 超过 `MAX_MARKDOWN_BYTES` → `PublishError('error.noteTooLarge')`；任一附件的 `assetSize` 超过 `MAX_UPLOAD_BYTES` → `PublishError('error.fileTooLargeLocal', {name})`（用文件大小判断，不读取内容）。这两项都在任何网络写入之前检查。
3. 绑定：已有 `pageId` 且 `otherNotesWithPage` 非空 → `chooseDuplicate`：`new` 时换新 ID，`cancel` 时返回 cancelled。没有 `pageId` → `newId()`，**先 `setPageId` 再 `createPage`**。
4. `createPage(id)`；收到 `DUPLICATE_ID` → `confirmRecreate`，同意则换新 ID、`setUrl(null)`、`setPageId`，重试一次。
5. 版本：`data.pages[id]` 存在且与服务端 `draftVersion` 不同 → `confirmOverwrite`，不同意返回 cancelled；不存在时直接用服务端版本，不提示。
6. 上传：逐个附件读取、算哈希，命中 `assetCache` 就复用，否则 `uploadPrivateFile` 后写入缓存并 `saveData`。
7. `saveDraft`；`PAGE_ASSET_UNAVAILABLE` → 删掉 `details.paths` 对应附件的缓存，重新上传，重试一次；`PAGE_DRAFT_CONFLICT` → `confirmOverwrite` 后用 `details.draftVersion` 重试一次。成功后记录 `data.pages[id]`。
8. `preflightPage` → `confirmPublish`；取消 → cancelled（草稿和私有附件保留）。
9. `publishPage`，`key` 由 `newId()` 生成，网络错误时用**同一个 key** 最多重试 2 次；`PAGE_CONFIRMATION_REQUIRED` 或 `PAGE_PUBLICATION_CONFLICT` → 回到第 7 步重新保存草稿、预检并再次确认（最多 2 轮）。
10. `setUrl(publicUrl)`，记录版本，返回 published。

- [ ] **步骤 1：编写失败的测试**（`client` 用假 transport 按路由返回脚本化响应；`ui` 记录调用）

```ts
it('first publish writes picgo-page before creating the page', …) // setPageId 的调用早于 POST /api/pages
it('reuses cached assets without uploading', …)                    // 第二次发布没有 presign 请求
it('cancel at confirmation leaves nothing public', …)              // 没有 publish 请求；返回 cancelled
it('re-preflights and asks again after PAGE_CONFIRMATION_REQUIRED', …) // confirmPublish 被调用 2 次；第二次 publish 带新的 confirmation
it('retries publish with the same key on network errors', …)       // 两次 publish 请求体的 key 相同
it('asks before overwriting a page edited elsewhere', …)           // data.pages 记录 draftVersion 3，服务端 5 → confirmOverwrite；拒绝则没有 PUT draft
it('does not ask on a new device', …)                              // data.pages 无记录 → 不调用 confirmOverwrite
it('re-uploads assets the server reports unavailable', …)          // 第一次 PUT draft 返回 PAGE_ASSET_UNAVAILABLE {paths:['assets/…-a.png']} → 该附件重新 presign
it('offers a new page when the bound page was deleted', …)         // createPage 返回 DUPLICATE_ID → confirmRecreate → 新 ID，setUrl(null)
it('asks which note owns a copied page id', …)                     // otherNotesWithPage 返回 ['b.md'] → chooseDuplicate
it('rejects oversized notes before any request that writes', …)    // 只有 GET /api/pages 请求
it('withdraw reports not-published for offline pages', …)
```

- [ ] **步骤 2：** 运行 `pnpm test test/flow.test.ts`，预期 FAIL。
- [ ] **步骤 3：** 实现 `state.ts` 和 `flow.ts`。
- [ ] **步骤 4：** 运行 `pnpm build && pnpm lint && pnpm test`，预期 PASS。
- [ ] **步骤 5：** `git commit -m "feat: orchestrate publish and withdraw"`

### 任务 9：Obsidian 接线（设置、登录、确认框、命令）

**文件：**
- 创建：`src/obsidian/vault-adapter.ts`（`LinkResolver`、`NoteAccess` 的 Obsidian 实现）、`src/obsidian/login-ui.ts`（手动 code 输入框）、`src/obsidian/confirm-modal.ts`（`PublishUi` 的 Modal 实现）、`src/obsidian/commands.ts`
- 修改：`src/settings.ts`、`src/main.ts`

要点：
- `main.ts`：`setLocale(getLanguage())`；`registerObsidianProtocolHandler(AUTH_ACTION, …)` 调用 `LoginFlow.handleCallback` 并按结果通知；`HubClient` 的 `onUnauthorized` 清除令牌并提示重新登录；`clientVersion` 取 `this.manifest.version`。
- 设置页：环境下拉框；设备名输入框（存 `saveLocalStorage(LS_DEVICE_NAME)`，默认 `defaultDeviceName(Platform)`）；未登录时显示「登录」和「手动登录」按钮；已登录时显示「退出登录」（先 `revokeCurrentToken`，失败也清除本地令牌，并提示到 Portal「已登录的设备」吊销）和「管理设备」（打开 `<portal>/profile`）。
- 命令（ID 和名称不含插件名，遵守 lint 规则）：`publish-note`「发布当前笔记」、`copy-page-link`「复制页面链接」、`open-page`「在浏览器打开页面」、`edit-in-portal`「在 Portal 中编辑」（打开 `<portal>/pages/<id>`）、`withdraw-page`「撤回发布」（先用 Modal 确认）。都用 `checkCallback`：当前是 Markdown 文件，且后四个还要求有 `picgo-page`。不设默认快捷键。
- `file-menu`（仅 `.md` 文件）和 `editor-menu` 各加一项「发布到 PicGo」。
- 确认框展示：标题、链接（首次为「发布后生成」）、将公开的文件（文件名，及受影响的其他在线页面标题）、退化统计（每种一行，用 `t()`）、按钮「公开这 N 个文件并发布」或「发布」、取消。
- 发布成功：复制链接，`Notice` 显示「已发布，链接已复制」并带「在浏览器打开」；`cacheWindowSeconds` 大于 0 时附一句「更新可能需要约 N 分钟生效」。失败：`describeError` 的文案，链接 `pricing` → `<portal>/pricing`，`portalPages` → `<portal>/pages`。
- 未登录时执行发布 → 提示先登录并打开设置页。
- `vault-adapter.ts`：`resolver.file` 用 `metadataCache.getFirstLinkpathDest(linkpath, sourcePath)`；`resolver.note` 读目标文件 frontmatter 的 `picgo-url`；`otherNotesWithPage` 遍历 `vault.getMarkdownFiles()` 的 `metadataCache` frontmatter；`setPageId` / `setUrl` 只改这两个键（`setUrl(null)` 时删除键）。

- [ ] **步骤 1：** 实现上述文件。
- [ ] **步骤 2：** 运行 `pnpm build && pnpm lint && pnpm test`，预期 PASS（lint 只允许全局约束里那一个警告）。
- [ ] **步骤 3：** 检查 `src/` 中只有 `main.ts`、`settings.ts`、`api/transport-obsidian.ts` 和 `obsidian/*` 导入了 `obsidian`：`grep -rln "from 'obsidian'" src`，预期恰好是这些文件。
- [ ] **步骤 4：** `git commit -m "feat: wire login, publish commands and settings into Obsidian"`

### 任务 10：Hub 契约测试与文档

**文件：**
- 创建：`test/hub-contract.test.ts`、`test/fixtures/kitchen-sink.md`
- 修改：`README.md`、`AGENTS.md`

- [ ] **步骤 1：编写测试**：只在环境变量 `PICGO_HUB_DIR` 指向的目录下存在 `packages/shared/src/page-markdown.ts` 时运行，否则 `describe.skip`（不设默认值，因为工作区路径不固定）。用 `import(pathToFileURL(...).href)` 加载 Hub 的 `compilePageMarkdown` 和 `readPageSourceAssets`（Hub 的 `node_modules` 需已安装）。用 `kitchen-sink.md`（包含任务 4–6 的所有写法，以及审查重点 3 的各种文件名）跑 `convertNote`，断言：`compilePageMarkdown(result.markdown)` 不抛错；`readPageSourceAssets(result.markdown).references` 的路径集合等于 `result.assets` 的 `path` 集合，且每个 kind 一致。
- [ ] **步骤 2：** 运行 `PICGO_HUB_DIR=$HOME/Project/picgo-hub pnpm test test/hub-contract.test.ts`，预期 PASS；不设变量时预期 skipped。
- [ ] **步骤 3：** 更新 `README.md`：「What is written to your vault」改为只写 `picgo-page` 和 `picgo-url`（`picgo-client` 是发给服务端的草稿标记，不写进笔记）；「Network use」改为「登录或执行命令前不会发送任何内容」，并列出 `cloud.picgo.app`（登录页）、`api.picgo.app`（接口）、附件上传使用的存储地址；补充 BRAT / 手动安装说明，以及「页面功能目前仅对受邀账号开放」。`AGENTS.md` 补充纯逻辑层不导入 `obsidian` 的规则和契约测试命令。
- [ ] **步骤 4：** 运行 `pnpm build && pnpm lint && pnpm test`，预期 PASS。
- [ ] **步骤 5：** `git commit -m "test: check converted notes against the Hub page compiler"`

### 任务 11：全量验证与手动验收

- [ ] **步骤 1：** 运行 `pnpm build && pnpm lint && pnpm test` 和 `PICGO_HUB_DIR=$HOME/Project/picgo-hub pnpm test test/hub-contract.test.ts`，全部 PASS。
- [ ] **步骤 2：** 确认 `main.js` 中不包含 `console.log`：`grep -c "console.log" main.js` 预期 0。
- [ ] **步骤 3（需要用户）：** 前提是 Hub PR #234 已合并并部署到 staging，且测试账号在 staging 的 `ADMIN_EMAILS` 中。把 `main.js`、`manifest.json` 复制到测试 vault 的 `.obsidian/plugins/picgo/`，环境选 Staging，按下表逐项验收并记录结果：

| 场景 | 预期 |
|---|---|
| 桌面端登录 | 浏览器打开 dev-cloud，登录后跳回 Obsidian，设置页显示已登录；Portal「已登录的设备」出现 `Obsidian · <设备名>` |
| 手动登录 | `/login/code` 显示 code，粘贴后登录成功 |
| 发布含图片、视频、callout、`%%注释%%` 的笔记 | 确认框列出将公开的文件和退化统计；发布后链接已复制；页面显示正常，注释不在页面源码里 |
| 再次发布 | 链接不变，附件没有重复上传 |
| 在 Portal 改草稿后从 Obsidian 发布 | 提示「在别处被修改过」 |
| 撤回发布 | 页面下线，再次发布恢复同一链接 |
| 退出登录 | Portal 设备列表中该设备消失 |
| 未开通页面功能的账号 | 显示「账号暂未开通页面功能」 |
| 手机端（iOS 或 Android）登录与发布 | 同桌面端；在浏览器登录期间切走再回来也能完成登录 |

- [ ] **步骤 4：** 推送分支，按 finishing-a-development-branch 处理。
