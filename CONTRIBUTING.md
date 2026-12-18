# Contributing to PicGo for Obsidian

English | [简体中文](CONTRIBUTING.zh-CN.md)

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Issues

- **Bugs.** Open an [issue](https://github.com/PicGo/obsidian-plugin-picgo/issues) with the plugin version, the Obsidian version, the platform (Windows, macOS, Linux, iOS or Android), the upload method (PicGo Cloud, PicGo app, remote PicGo server or PicGo-Core) and the steps to reproduce. Leave out tokens, server secrets and private notes.
- **Security problems.** Do not open a public issue. Follow [SECURITY.md](SECURITY.md).
- **Ideas.** Describe the problem you want solved before the solution, so we can find the right place for it.

## Development

Requires Node.js 22+ and pnpm.

```bash
pnpm install
pnpm dev        # watch build into main.js
pnpm build      # typecheck + production build
pnpm lint
pnpm test
```

Run `pnpm build`, `pnpm lint` and `pnpm test` before you open a pull request. CI runs the same three on Node.js 22 and 24.

To also check converted notes against the real page compiler, point `PICGO_HUB_DIR` at a PicGo Hub checkout with the URL media compiler and its dependencies installed. If the variable is unset, these tests are skipped. Run them after any change to `src/convert`:

```bash
PICGO_HUB_DIR=$HOME/Project/picgo-hub timeout 180 pnpm vitest run test/hub-contract.test.ts
```

For a manual test build, copy `main.js` and `manifest.json` to `<Vault>/.obsidian/plugins/picgo/`.

## Code guidelines

[AGENTS.md](AGENTS.md) holds the full rules. In short:

- Keep `src/main.ts` to the plugin lifecycle; features live in modules.
- Logic that does not need Obsidian (`src/convert`, `src/api`, `src/auth`, `src/publish`, `src/i18n` and a few more) must not `import 'obsidian'`, so it stays testable under `test/`.
- Mobile must keep working. Node built-ins load only through `src/obsidian/node-modules.ts`, behind `Platform.isDesktop`. `test/mobile-load.test.ts` must stay green.
- Tokens and secrets go to Obsidian secret storage and device settings to local storage, never to `data.json`.
- No telemetry, remote code, self-update or obfuscation.
- Every user-facing message goes through `src/i18n` in English and Simplified Chinese.
- Commit messages in English, following [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`, …).

## Release

Maintainers only. On a clean `main`, run `pnpm release` (the same version prompt as PicGo-Core, through `@picgo/bump-version`; options such as `-t minor`, `-t prerelease -a`, `--version 1.2.0`, `-y` and `-d` for a dry run are passed on). It sets the version in `package.json`, `manifest.json` and `versions.json` (version → `minAppVersion`), commits `chore: release X.Y.Z` and creates the annotated tag `X.Y.Z`. Check the commit and the tag, then push `main` first and the tag second (`git push origin main`, `git push origin X.Y.Z`), or add `--push` to do both. No changelog file is written; GitHub generates the release notes.

**Pushing a new `X.Y.Z` tag publishes automatically.** The tag must match `manifest.json` exactly, with no `v` prefix. After tests and the build, GitHub publishes generated release notes with `main.js`, `manifest.json` and optional `styles.css` as assets, and attests the build provenance of `main.js`. Nothing else is attached: the community directory reports other release files as unsupported. No draft approval is needed. Use a new version for corrections.

Pre-releases use `X.Y.Z-alpha` or `X.Y.Z-beta`, optionally numbered (`X.Y.Z-alpha.1`). GitHub marks them as pre-releases, not the latest stable release. The packaging step (`scripts/package-release.mjs`) refuses a tag that does not match all three version files.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
