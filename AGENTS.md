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
- All HTTP goes through Obsidian's `requestUrl` (mobile CORS; the Hub does not allow `X-PicGo-Client` cross-origin). Every Hub API request sends `X-PicGo-Client: obsidian/<manifest version>`, and only Hub API requests carry it and `Authorization`. The presigned storage PUT carries only the headers the presign response lists (never `Authorization` or `X-PicGo-Client`; the upload code rejects a presign that asks for them).
- Attachments are uploaded as public files only after confirmation: `POST /api/upload/presign` → one presigned storage PUT → `POST /api/album-items/complete`. Replace all attachment placeholders with public HTTPS URLs before saving a draft. Anyone with a file link can open the file.
- Tokens live in `app.secretStorage` (id `picgo-token`), never in `data.json`. A pending login (`state`, `verifier`) and the device name live in `app.saveLocalStorage` (this device only), also never in `data.json`. `data.json` holds only the environment, the asset cache (vault path and content hash → public HTTPS URL) and page versions. Old file IDs are discarded from the asset cache.
- No client-side telemetry, no remote code, no self-update, no obfuscation (Obsidian developer policies). Vault writes are exactly the note's `picgo-page` and `picgo-url` frontmatter keys, written with `processFrontMatter`, and nothing else.
- Mobile must keep working: no Node/Electron APIs unless `isDesktopOnly` changes.
- Commit messages in English/ASCII.
