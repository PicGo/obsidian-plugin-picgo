# 本地优先的图片管理与页面发布实现计划

> **面向 AI 代理的工作者：** 使用 executing-plans 亲自实现，不派 worker。每组按复选框记录。

**目标：** 把本机图床、Cloud 和图片管理接到同一个 Obsidian 插件。

**架构：** 在操作开始时冻结上传和页面通道；发布使用现有转换器，图片命令只改引用范围。传输、文件事务、弹窗均可替换为测试适配器。

**技术栈：** TypeScript、Obsidian ≥1.11.4、Vitest、pnpm。
**规格：** `docs/superpowers/specs/2026-12-15-local-first-images-design.md`。

## 全局约束

- 本地仅桌面生产环境，默认 `127.0.0.1:36677`，不把任一端密钥交给另一端。自动操作仅限本机明确授权。单文件 100 MiB。无外部进程，无遥测。
- 首次确认前无写入；失败不换图床补发。图片操作不改无关文字，页面发布不改正文。不用真实账号做自动化验证。中英文文案同步。

## 审查重点（Review Focus）

1. 心跳成功但未登录 → `local upload, cloud pages`。
2. 响应丢失 → `uncertain save never creates twice`。
3. 代码、注释和同名图 → `only actual image ranges`。
4. 上传期间修改笔记 → `snapshot mismatch leaves text untouched`。
5. 剪藏反复触发或外链跳转 → `ignore own writes`、`reject unsafe remote images`。

## 文件与任务

### 任务 1：路由与上传
- [ ] 写 `test/local.test.ts`：`expect(route).toMatchObject({upload:'local',pages:'cloud'})`，模拟旧版、密钥、手机、无服务、multipart 字节和头部。
- [ ] `timeout 180 pnpm vitest run test/local.test.ts` 确认失败。
- [ ] `src/api/local.ts` 实现 `LocalServer` 和独立路由，`src/obsidian/providers.ts` 创建按操作的传输、设置和缓存命名空间。检查真实桌面 requestUrl 的 Origin 和重定向行为。
- [ ] 同命令通过后提交 `feat: select local upload and page services independently`。

### 任务 2：发布
- [ ] 写 `test/local-pages.test.ts`：`expect(saveCount).toBe(1)`、拒绝额外附件、取消零写入、绑定冲突与撤回。
- [ ] `timeout 180 pnpm vitest run test/local-pages.test.ts test/flow.test.ts` 确认新增测试失败。
- [ ] `src/publish/flow.ts` 注入通道，`src/publish/local-pages.ts` 负责本机扫描、保存、恢复与版本；`src/obsidian/{publish-command,confirm-modal,staging}.ts` 接线、暂存和展示。
- [ ] 同命令通过后提交 `feat: publish converted notes through PicGo Server`。

### 任务 3：图片命令
- [ ] 写 `test/images.test.ts`：`expect(refs.map(r=>r.target)).toEqual(['a.png'])`、失败保留引用、旧快照不覆盖、下载过滤、同图一次传输。
- [ ] `timeout 180 pnpm vitest run test/images.test.ts` 确认失败。
- [ ] `src/images/` 实现图片范围、选项、转存与批处理；`src/obsidian/` 接入附件目录、编辑器或 vault 对比写回、右键、选择器、手动命令和源图回收站确认。
- [ ] 同命令通过后提交 `feat: manage local and remote images in notes`。

### 任务 4：自动处理与设置
- [ ] 写 `test/automation.test.ts`：`expect(process).toHaveBeenCalledTimes(1)`，覆盖 1500 ms 防抖、自身更新、目录边界、混合剪贴板和单篇禁用。
- [ ] `timeout 180 pnpm vitest run test/automation.test.ts` 确认失败。
- [ ] `src/obsidian/` 接入 editor-paste/drop 和剪藏队列；`src/main.ts` 注册并卸载，`src/settings.ts`、`src/i18n/` 添加设置与连接检测。
- [ ] 同命令通过后提交 `feat: automate paste, drop and clipping on opted-in devices`。

### 任务 5：验证
- [ ] 同步 README、README.zh-CN、AGENTS 的账号/传输/写入披露。运行 `pnpm build && pnpm lint && PICGO_HUB_DIR=$HOME/Project/picgo-hub timeout 180 pnpm test` 和 `git diff --check`。记录真实设备覆盖与缺口，提交 `docs: explain upload routing and consent`。
