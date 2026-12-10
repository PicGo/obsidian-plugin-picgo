# PicGo for Obsidian

Publish Obsidian notes as web pages with [PicGo Cloud](https://cloud.picgo.app).

> Status: early development. Not yet available in the Obsidian community plugin directory.

## What it does

- Converts the current note (embeds, callouts, wikilinks) into Markdown that PicGo Cloud can render.
- Uploads the images, video and audio the note references as **private** files.
- Shows you which files will become public, then publishes the page and copies its link.
- Lets you update or withdraw the page later from the same note.

## Disclosures

- **Account required.** You need a PicGo Cloud account. Some features and higher limits require a paid plan.
- **Network use.** The plugin talks only to PicGo Cloud (`cloud.picgo.app` and its API and media hosts) to sign in, upload the files a note references and publish pages. Nothing is sent until you run a publish command.
- **What is sent.** The converted note body, its title and the files it references. `%%comments%%`, HTML comments and frontmatter properties other than the page options are never sent.
- **What is written to your vault.** After publishing, the plugin adds `picgo-page`, `picgo-url` and `picgo-client` to the note's frontmatter so the same page is updated next time. It does not touch any other file.
- **Credentials.** Your sign-in token is stored with Obsidian's secret storage, not in the plugin's `data.json`, so vault sync tools do not carry it to other devices.
- **No client-side telemetry.** The plugin collects no analytics. PicGo Cloud records server-side request metrics, including the plugin name and version sent in the `X-PicGo-Client` header. See the [privacy policy](https://picgo.app/privacy/).

## Development

Requires Node.js 22+ and pnpm.

```bash
pnpm install
pnpm dev        # watch build into main.js
pnpm build      # typecheck + production build
pnpm lint
pnpm test
```

Manual install for testing: copy `main.js` and `manifest.json` to `<Vault>/.obsidian/plugins/picgo/`, then enable **PicGo** in **Settings → Community plugins**.

## Release

Bump the version with `pnpm version <x.y.z>` (updates `manifest.json` and `versions.json`), push the tag without a `v` prefix, and the Release workflow drafts a GitHub release with `main.js` and `manifest.json`.

## License

[MIT](LICENSE)
