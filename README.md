# PicGo for Obsidian

English | [简体中文](README.zh-CN.md)

Publish Obsidian notes as web pages with [PicGo Cloud](https://cloud.picgo.app).

> Status: early development. Not available in the Obsidian community plugin directory yet.

## What it does

- Converts the current note (embeds, callouts, wikilinks) into Markdown that PicGo Cloud can render.
- Shows which files need uploading before you confirm. Once uploaded to PicGo Cloud, anyone with the file link can open them.
- Publishes the page and copies its link.
- Lets you update or withdraw the page later from the same note.

## Install

The plugin is not in the community directory yet. Two ways to install it:

- **BRAT.** Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin, choose **Add beta plugin** and enter `PicGo/obsidian-plugin-picgo`. The repository is currently private, so you need access to it.
- **Manually.** Download `main.js` and `manifest.json` from a GitHub release (you need access to the repository), copy them to `<Vault>/.obsidian/plugins/picgo/`, then enable **PicGo** in **Settings → Community plugins**.

Then open the plugin settings and sign in with your PicGo Cloud account.

## Commands

Run these from the command palette; they apply to the current note.

- **Publish current note**: convert, upload files, publish and copy the link.
- **Copy page link**
- **Open page in browser**
- **Edit in portal**: open the page in the PicGo Cloud editor.
- **Withdraw publication**: take the page offline; the note and its link are kept.

**Publish to PicGo** is also in the file menu (right-click a note in the file explorer) and in the editor menu.

## What happens before you confirm

Before you confirm, the plugin converts the note locally and checks which referenced images, videos and audio files need uploading. It only makes read-only requests to check whether the pages service is available and, if the note is already linked to a page, to look up its public URL. No note content or attachments are sent, and nothing is written to PicGo Cloud or your vault. If you cancel this dialog, nothing is published or uploaded.

Only after you confirm does the plugin create or reuse the page, upload files that are not already cached, save the draft and publish the page. Files already uploaded to your PicGo Cloud album stay there and remain accessible to anyone with their links if publishing fails or you cancel at a later prompt. Withdrawing the page does not remove the files either. You can delete them from your album in the PicGo Cloud portal. If an online page still references a file, withdraw the page or remove the reference before deleting the file.

After deleting uploaded files from the album, use **Clear upload cache** in the PicGo plugin settings before publishing again.

## Limitations

- **The pages service can be unavailable.** Pages are open to every PicGo Cloud account; if the service is down, publishing shows "The pages service is temporarily unavailable. Try again later."
- **File size.** A single file can be at most 100 MiB in the plugin (the whole file is read into memory, which matters on mobile). Your plan may set a lower single-file limit, and total storage is limited by plan.
- **Unsupported syntax is converted, not dropped silently.** Highlights, math, diagrams, Dataview queries, image sizes, embedded notes, PDFs and other unsupported embeds, links to unpublished notes, and foldable or nested callouts degrade to plain text, code or simpler Markdown. The confirmation dialog shows how many of each were affected before anything is published.

## Disclosures

- **Account required.** You need a PicGo Cloud account. Some features and higher limits require a paid plan.
- **Network use.** Nothing is sent until you sign in or run a command. After that the plugin talks only to PicGo Cloud:
  - `cloud.picgo.app` for the sign-in page;
  - `api.picgo.app` for the API (sign-in, pages, and public uploads via `POST /api/upload/presign` and `POST /api/album-items/complete`);
  - the storage address the API returns for each file you upload (a pre-signed URL; the file is sent there directly).

  Developers can switch to a staging environment in the plugin settings; it uses `dev-cloud.picgo.app` for sign-in and `dev-api.picgo.app` for the API. Leave it on PicGo Cloud unless you are testing.
- **What is sent.** After you confirm, the plugin uploads the referenced files that are not already cached and sends the note title and converted Markdown, which contains the media URLs. Anyone with the link to an uploaded file can open it, even if you stop publishing after upload. The page draft always carries a fixed `picgo-client: obsidian` marker (it is not written to your note). When you sign in, your device name (by default generated from the platform, and you can change it) is sent to PicGo Cloud with the token exchange (`POST /api/tokens/exchange`) and shown in the list of signed-in devices in the PicGo Cloud portal. `%%comments%%`, HTML comments and unreferenced files are not sent. The only frontmatter properties from the note that are sent are the title and page options (`lang`, `template`, `font`, `outline`).
- **What is written to your vault.** After you confirm the first publication, `picgo-page` is written to the note's frontmatter before the page is created. `picgo-url` is added after the page is published. The plugin does not touch any other file or key.
- **Credentials.** Your sign-in token is stored with Obsidian's secret storage, not in the plugin's `data.json`, so vault sync tools do not carry it to other devices. A sign-in in progress and the device name are kept on this device only (Obsidian local storage), also outside `data.json`. `data.json` holds only the environment, a cache of uploaded files (vault path and content hash → public HTTPS URL) and the last page versions seen. Old cache entries containing private file IDs are discarded.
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

To also check converted notes against the real page compiler, point `PICGO_HUB_DIR` at a PicGo Hub checkout with the URL media compiler and its dependencies installed. If the variable is unset, these tests are skipped:

```bash
PICGO_HUB_DIR=$HOME/Project/picgo-hub timeout 180 pnpm vitest run test/hub-contract.test.ts
```

For a manual test build, copy `main.js` and `manifest.json` to `<Vault>/.obsidian/plugins/picgo/`.

## Release

Bump the version with `pnpm version <x.y.z>` (updates `manifest.json` and `versions.json`), push the tag without a `v` prefix, and the Release workflow drafts a GitHub release with `main.js` and `manifest.json`.

## License

[MIT](LICENSE)
