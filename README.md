# PicGo for Obsidian

English | [简体中文](README.zh-CN.md)

Manage images in Obsidian with PicGo and publish notes to [PicGo Pages](https://docs.picgo.app/cloud/pages) on [PicGo Cloud](https://cloud.picgo.app).

## What it does

- Converts the current note (embeds, callouts, wikilinks) into Markdown that PicGo Cloud can render.
- Shows which files need uploading before you confirm. Once uploaded to PicGo Cloud, anyone with the file link can open them.
- Publishes the note to PicGo Pages and copies its link.
- Lets you update it or withdraw it from PicGo Pages later from the same note.

## Install

Install PicGo from the community plugins directory. In Obsidian, open **Settings → Community plugins**, turn on community plugins if asked, choose **Browse**, search for **PicGo** and select **Install**, then **Enable**. You can also open the [PicGo page in the community directory](https://community.obsidian.md/plugins/picgo) and choose **Add to Obsidian**.

Other ways to install it:

- **BRAT**, for test and development builds. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin, choose **Add beta plugin** and enter `PicGo/obsidian-plugin-picgo`.
- **Manually.** Download `picgo-<version>.zip` from [Releases](https://github.com/PicGo/obsidian-plugin-picgo/releases), not GitHub’s **Source code (zip)**. Extract it into `<Vault>/.obsidian/plugins/`. Check that `main.js` is at `plugins/picgo/main.js`, not `plugins/picgo/picgo/main.js`. Restart Obsidian and enable **PicGo** under **Settings → Community plugins**.

To update manually, disable PicGo, replace the plugin files with the files from the new ZIP, and enable it again. Keep `data.json` and the rest of your existing `picgo/` folder.

## Upload method

Choose **Upload images with** in the plugin settings. Each device keeps its own choice, and signing in or out never changes it.

- **PicGo Cloud account** (default): images go to your PicGo Cloud album and pages are published with the account you sign in to in the plugin.
- **PicGo app**: images go to the image host configured in the PicGo desktop app. Start PicGo with its server enabled and set the **PicGo server upload route** (default `http://127.0.0.1:36677/upload`; see [Server upload options](https://docs.picgo.app/gui/guide/advance#server-upload-options)). Add `?uploader=…&configName=…` (or `configId`) to use an image host other than PicGo's default. Only addresses on this computer are accepted, unless remote server mode is on. Set the optional server secret and use **Check connection**. Pages are published through PicGo 3.1+ when it is signed in to PicGo Cloud, otherwise through the plugin account. If the app is not running, image uploads stop with a message instead of going elsewhere; a page can still be published with the plugin account, and the confirmation shows where its files go.
- **Remote server mode** (part of **PicGo app**; on mobile, the method is called **Remote PicGo server**): when the PicGo server runs on another computer, enter its upload route, `http://` or `https://`, with the same query parameters. Images are sent to it as multipart form data (the `files` field PicGo's server reads), with the separate remote server secret in `X-PicGo-Secret`. The plugin sends that server nothing else: no heartbeat, no connection check and no page request, so pages are published with the plugin account. Over `http://` images and the secret travel unencrypted, and the settings say so; use `https://` outside your own network. On desktop redirects are never followed; on mobile Obsidian's request API follows them, so enter the final address.
- **PicGo-Core**: images are uploaded by the `picgo` command line with its configuration file (`picgo upload --format json`; versions before 3.0 are read from their normal output). Enter the full path of `picgo` if Obsidian cannot find it. Pages are published with the plugin account.

A desktop where an earlier version had a saved server port or secret starts with **PicGo app**, and that port becomes the upload route; every other device starts with **PicGo Cloud account**.

When something needs the PicGo Cloud account and you are not signed in (publishing or withdrawing a page in any method, or uploading with the Cloud method), a dialog explains why and offers **Sign in** or **Sign in with a code**. After the browser sign-in returns to Obsidian, the publish continues by itself and still shows its confirmation. Automatic uploads show a notice with a **Sign in** button instead, and keep the image in the vault. Once a transfer starts it is never silently replayed elsewhere. Clear the PicGo Pages publish cache after changing the image host.

## Commands

Run these from the command palette; they apply to the current note.

- **Publish current note to PicGo Pages**: convert, upload files, publish and copy the link.
- **Copy PicGo Pages link**
- **Open PicGo Pages in browser**
- **Edit in PicGo Cloud**: open it in the PicGo Cloud editor.
- **Withdraw from PicGo Pages**: take it offline; the note and its link are kept.

**Publish to PicGo Pages** is also in the file menu (right-click a note in the file explorer) and in the editor menu.

### Images

Use **Upload images in this note**, **Download images in this note**, **Rehost remote images in this note**, or **Insert uploaded images from files**. Right-click a vault image to upload it and update references in the active note or copy the link. Only successful transfers replace references; shared definitions are not rewritten. With **Clean up local images after upload** on, a manual upload of vault images (a batch or a single image) that fully succeeds asks whether to delete original files that are no longer referenced, following the **Deleted files** setting in Obsidian (system trash, vault trash or permanent).

Automatic actions default to off and are enabled per device. Enable paste or drop to upload without a per-file dialog. Each image appears as an `![PicGo Uploading… id]()` placeholder at once and is replaced by its link when the upload finishes, so you can keep writing; an image that cannot be uploaded is saved in the vault instead. **Upload images in mixed pastes** and **Automatically re-upload remote images** are separate opt-ins. Exclude domains using commas; subdomains are included. Use `picgo-auto-upload: false` in frontmatter to opt a note out (also accepts `image-auto-upload-pro` and `image-auto-upload`, in that order). Explicit commands remain available.

For Web Clipper, enable remote rehosting and the clipping watcher. Creating or editing a note under `Clippings/` processes **all** eligible remote images after 1500 ms, including old links. Configure the folder and delay in settings. Batch rehosting stages downloads in `picgo-temp/` (earlier versions used `image-auto-upload-temp/`; that default moves to `picgo-temp/` automatically); failed transfers may leave local copies. Downloads require supported raster images over HTTPS without redirects. On mobile, sites must also permit cross-origin access. Automatic actions never publish a page.

## What happens before you confirm

Before you confirm, the plugin converts the note locally and checks which referenced images, videos and audio files need uploading. It only makes read-only requests to check whether the pages service is available and, if the note is already linked to a page, to look up its public URL. No note content or attachments are sent, and nothing is written to PicGo Cloud or your vault. If you cancel this dialog, nothing is published or uploaded.

Only after you confirm does the plugin create or reuse the page, upload files that are not already cached, save the draft and publish the page. Files already uploaded to your PicGo Cloud album stay there and remain accessible to anyone with their links if publishing fails or you cancel at a later prompt. Withdrawing the page does not remove the files either. You can delete them from your album in the PicGo Cloud portal. If an online page still references a file, withdraw the page or remove the reference before deleting the file.

After deleting uploaded files from the album, use **Clear cache** under **PicGo Pages publish cache** in the PicGo plugin settings before publishing again.

## Limitations

- **The pages service can be unavailable.** Pages are open to every PicGo Cloud account; if the service is down, publishing shows "The pages service is temporarily unavailable. Try again later."
- **File size.** A single file can be at most 100 MiB in the plugin (the whole file is read into memory, which matters on mobile). Your plan may set a lower single-file limit, and total storage is limited by plan.
- **Title and language.** Obsidian shows the file name above a note, but a page shows only its Markdown. When the note does not start with a level-one heading (and has none with the same text as the title), the page starts with `# <title>`, using the `title` property or the file name. When the note has no `lang` property, the page gets one inferred from its text (Chinese, Japanese, Korean) or else from the Obsidian language. Neither is written to your note.
- **Unsupported syntax is converted, not dropped silently.** Highlights, math, diagrams, Dataview queries, image sizes, embedded notes, PDFs and other unsupported embeds, links to unpublished notes or to headings, and foldable or nested callouts degrade to plain text, code or simpler Markdown. Before anything is published, the confirmation dialog lists what will look different, and names the linked notes that are not published (up to five, then how many more). Removed comments are not listed: they are private by design. Without other differences the section is not shown.

## Disclosures

- **Accounts.** A Cloud account is needed for Pages and direct uploads, not for local third-party uploads or downloads. Some features and higher limits require a paid plan.
- **Network use.** Commands, connection checks and enabled automatic actions can contact your local PicGo server, its configured third-party host (via PicGo), remote image hosts for downloads and rehosting, and PicGo Cloud:
  - `cloud.picgo.app` for the sign-in page;
  - `api.picgo.app` for the API (sign-in, pages, and public uploads via `POST /api/upload/presign` and `POST /api/album-items/complete`);
  - the storage address the API returns for each file you upload (a pre-signed URL; the file is sent there directly).

  The plugin always uses PicGo Cloud; there is no environment setting. For development only, setting `"environment": "staging"` in the plugin's `data.json` (with Obsidian closed) switches to `dev-cloud.picgo.app` for sign-in and `dev-api.picgo.app` for the API, uploads only through that account, and shows a **Switch to PicGo Cloud** button in the settings to go back.
- **What is sent.** After you confirm, the plugin uploads the referenced files that are not already cached and sends the note title and converted Markdown, which contains the media URLs. Anyone with the link to an uploaded file can open it, even if you stop publishing after upload. The page draft always carries a fixed `picgo-client: obsidian` marker (it is not written to your note). When you sign in, your device name (by default generated from the platform, and you can change it) is sent to PicGo Cloud with the token exchange (`POST /api/tokens/exchange`) and shown in the list of signed-in devices in the PicGo Cloud portal. `%%comments%%`, HTML comments and unreferenced files are not sent. The only frontmatter properties from the note that are sent are the title and page options (`lang`, `template`, `font`, `outline`).
- **Vault changes.** Image commands and enabled automation can insert or replace image links and create attachments. Publishing does not rewrite the body. After confirmation, direct publishing writes `picgo-page` before page creation; the desktop app provides the ID after saving a draft. `picgo-url` is added after publishing. The desktop integration temporarily writes a converted Markdown file under the plugin's `staging/` directory, which sync tools may copy. If a save is interrupted, check My pages before creating another page. Withdrawing does not delete uploaded files; manage those at the actual image host.
- **Device settings.** The optional server secret uses Obsidian secret storage separately from Cloud. Local storage holds the upload method, the upload route, the PicGo-Core command and configuration file, automation preferences, recent uploaded URLs and pending page recovery IDs.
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

On a clean `main`, run `pnpm release` (the same version prompt as PicGo-Core, through `@picgo/bump-version`; options such as `-t minor`, `-t prerelease -a`, `--version 1.2.0`, `-y` and `-d` for a dry run are passed on). It sets the version in `package.json`, `manifest.json` and `versions.json` (version → `minAppVersion`), commits `chore: release X.Y.Z` and creates the annotated tag `X.Y.Z`. Check the commit and the tag, then push `main` first and the tag second (`git push origin main`, `git push origin X.Y.Z`), or add `--push` to do both. No changelog file is written; GitHub generates the release notes.

**Pushing a new `X.Y.Z` tag publishes automatically.** The tag must match `manifest.json` exactly, with no `v` prefix. After tests, build and ZIP verification, GitHub publishes generated release notes, `picgo-<version>.zip`, and separate `main.js`, `manifest.json` and optional `styles.css` assets for Obsidian and BRAT. No draft approval is needed. Use a new version for corrections.

Pre-releases use `X.Y.Z-alpha` or `X.Y.Z-beta`, optionally numbered (`X.Y.Z-alpha.1`). GitHub marks them as pre-releases, not the latest stable release. The packaging step (`scripts/package-release.mjs`) refuses a tag that does not match all three version files.

## License

[MIT](LICENSE)
