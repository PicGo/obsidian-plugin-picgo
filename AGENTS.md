# PicGo for Obsidian — agent guide

Obsidian community plugin (TypeScript → `main.js` via esbuild). Plugin id `picgo`, display name `PicGo`. Never change the id after the first release.

## Source of truth

- Design: PicGo Hub repo, `docs/superpowers/specs/2026-12-10-obsidian-publish-plugin-design.md` (§5 is the plugin).
- Server contract: PicGo Hub `openspec/changes/add-obsidian-plugin-auth` (login, device tokens) and the Pages API (`packages/worker/src/pages/page.routes.ts`).

## Rules

- Commands: `pnpm build` (typecheck + bundle), `pnpm lint`, `pnpm test`. Run all three before reporting done.
- Keep `src/main.ts` to lifecycle only; feature logic lives in modules. Conversion and other logic that does not need Obsidian APIs stays pure and is unit-tested under `test/`.
- All HTTP goes through Obsidian's `requestUrl` (mobile CORS; the Hub does not allow `X-PicGo-Client` cross-origin). Every request sends `X-PicGo-Client: obsidian/<manifest version>`.
- Tokens live in `app.secretStorage`, never in `data.json`.
- No client-side telemetry, no remote code, no self-update, no obfuscation (Obsidian developer policies). Vault writes are limited to the note's `picgo-*` frontmatter keys.
- Mobile must keep working: no Node/Electron APIs unless `isDesktopOnly` changes.
- Commit messages in English/ASCII.
