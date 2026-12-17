# PicGo for Obsidian — agent guide

Obsidian community plugin (TypeScript → `main.js` via esbuild). Plugin id `picgo`, display name `PicGo`. Never change the id after the first release.

## Source of truth

- Design and plan of this plugin: `docs/superpowers/specs/` and `docs/superpowers/plans/` in this repo. The original design also lives in the PicGo Hub repo, `docs/superpowers/specs/2026-12-10-obsidian-publish-plugin-design.md` (§5 is the plugin).
- Server contract: PicGo Hub `openspec/changes/add-obsidian-plugin-auth` (login, device tokens) and the Pages API (`packages/worker/src/pages/page.routes.ts`).

## Rules

- Commands: `pnpm build` (typecheck + bundle), `pnpm lint`, `pnpm test`. Run all three before reporting done.
- Pure logic layer must not `import 'obsidian'` (the package has types only, no runtime code, so tests could not load it): `src/convert`, `src/api` (except `transport-obsidian.ts`), `src/auth`, `src/publish`, `src/i18n`, `src/env.ts`, `src/device.ts`, `src/constants.ts`. Obsidian glue lives in `src/obsidian/`, `src/main.ts`, `src/settings.ts` and `src/api/transport-obsidian.ts`.
- Hub contract test: `PICGO_HUB_DIR=$HOME/Project/picgo-hub timeout 180 pnpm vitest run test/hub-contract.test.ts` runs the converted `test/fixtures/kitchen-sink.md` through the Hub's real URL media compiler (skipped when the variable is unset). Run it after any change to `src/convert`.
- Keep `src/main.ts` to lifecycle only; feature logic lives in modules. Conversion and other logic that does not need Obsidian APIs stays pure and is unit-tested under `test/`.
- Hub and presigned requests use Obsidian `requestUrl`. Only Hub API requests carry `X-PicGo-Client: obsidian/<manifest version>` and Cloud authorization. A presigned PUT carries only the prescribed storage headers. Local PicGo and desktop remote images use lazily loaded Node HTTP(S) without redirects. Only loopback gets the local `X-PicGo-Secret`; a remote PicGo server (remote server mode, chosen by the user) gets only its own separately stored secret and only upload requests, never a heartbeat, probe or `/page/*`; remote image downloads get no credentials. Mobile image downloads require CORS and reject redirects.
- Choose upload and Pages routes independently before any writes. Never silently retry through a different host. Publishing requires confirmation and replaces all placeholders with HTTPS URLs. Direct upload: presign, PUT, complete. Local Pages receives only a staged converted file, never the original note.
- Tokens live in `app.secretStorage` (id `picgo-token`), never in `data.json`. A pending login (`state`, `verifier`) and the device name live in `app.saveLocalStorage` (this device only), also never in `data.json`. `data.json` holds only the environment (production; staging only when a developer sets it by hand, there is no UI to choose it), the asset cache (vault path and content hash → public HTTPS URL) and page versions. Old file IDs are discarded from the asset cache.
- Web pages (sign-in, portal, published pages, notice links) open through `openExternal` in `src/obsidian/notices.ts`: Electron `shell.openExternal` on desktop so Obsidian's Web viewer never takes them, `window.open` on mobile or as fallback. Only http(s) addresses are opened.
- No client-side telemetry, remote code, self-update or obfuscation. Publishing writes only `picgo-page` and `picgo-url` via `processFrontMatter`, plus a short-lived staged file. Image operations may edit exact references, add attachments and clean up owned temporary files. Original attachments require explicit confirmation and an unreferenced check before vault trash.
- Keep mobile Cloud support. Guard desktop imports with Platform.isDesktop. Store the local secret separately in SecretStorage; device automation consent, upload mode (PicGo Cloud unless chosen; sign-in never changes it), PicGo server upload route (loopback, or any http(s) address in remote server mode), PicGo-Core command and config, recovery state and recent URLs stay in device local storage. Upload modes (`cloud`, `app`, `core`) are chosen in `src/upload-mode.ts` and `selectRoutes`; pages always end up on PicGo Cloud. See `docs/superpowers/specs/2026-12-15-local-first-images-design.md`.
- Commit messages in English/ASCII.
