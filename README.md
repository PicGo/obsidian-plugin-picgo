# PicGo for Obsidian

English | [简体中文](README.zh-CN.md)

Upload and manage images in Obsidian with PicGo, and publish notes directly to [PicGo Pages](https://docs.picgo.app/cloud/pages) on [PicGo Cloud](https://cloud.picgo.app).

## Features

- **Auto-upload images**: Automatically upload pasted or dropped images, or batch-upload, download, and rehost images in a note.
- **One-click PicGo Pages**: Convert your note (embeds, callouts, wikilinks), upload its media, publish to [PicGo Pages](https://docs.picgo.app/cloud/pages), and copy the link—then update or withdraw anytime.
- **Flexible upload backends**: Works with PicGo Cloud, the PicGo desktop app (local or remote server), and PicGo-Core CLI.

## Installation

### Obsidian Community Plugins (Recommended)

Open **Settings → Community plugins → Browse**, search for **PicGo**, click **Install**, and enable it—or open the [PicGo community plugin page](https://community.obsidian.md/plugins/picgo) and click **Add to Obsidian**.

### Alternative Methods

- **BRAT** (beta / dev builds): Install [BRAT](https://github.com/TfTHacker/obsidian42-brat), choose **Add beta plugin**, and enter `PicGo/obsidian-plugin-picgo`.
- **Manual**: Download `main.js`, `manifest.json`, and `styles.css` (if present) from the [latest release](https://github.com/PicGo/obsidian-plugin-picgo/releases) into `<Vault>/.obsidian/plugins/picgo/`, then restart Obsidian and enable **PicGo**.

## Upload Methods

Choose **Upload images with** in plugin settings (saved per device):

| Method | Platform | Best for | Setup |
| --- | --- | --- | --- |
| **PicGo Cloud** *(default)* | Desktop & Mobile | Out-of-the-box image uploads and PicGo Pages | Sign in to your [PicGo Cloud](https://cloud.picgo.app) account in settings. |
| **PicGo app** | Desktop *(Remote mode also on Mobile)* | Using image hosts configured in the PicGo desktop app | Enable PicGo Server (default `http://127.0.0.1:36677/upload`; supports query params like `?uploader=…&configName=…`, see [Server upload options](https://docs.picgo.app/gui/guide/advance#server-upload-options)). Enable **Remote server mode** if the server runs on another machine. |
| **PicGo-Core** | Desktop | Uploading via the `picgo` CLI and its config | Ensure `picgo` is in your `PATH` or enter its full path in settings. |

> **Tip:** Publishing to PicGo Pages uses a PicGo Cloud account (either signed in via PicGo 3.1+ desktop app or directly in the plugin). Clear **PicGo Pages publish cache** in settings after changing your image host or deleting files from your album.

## Usage

### Images

- **Auto-upload on paste or drop**: Off by default. Enable it per device in settings—images show an `![PicGo Uploading… id]()` placeholder right away and swap to the uploaded link once done, so you can keep writing. You can also opt in to mixed pastes, remote image rehosting, Web Clipper folder watching (`Clippings/`), and cleaning up unreferenced local originals after manual uploads.
- **Commands** (from the command palette):
  - **Upload images in this note** / **Download images in this note** / **Rehost remote images in this note**
  - **Insert uploaded images from files**
  - Right-click any image in the vault to upload it and update references or copy its link.
- **Per-note opt-out**: Add `picgo-auto-upload: false` to a note's frontmatter to disable automatic uploads for that note (manual commands still work).

### PicGo Pages

Run from the command palette (or right-click a note and choose **Publish to PicGo Pages**):

- **Publish current note to PicGo Pages** — Preview files to upload and formatting differences, confirm to publish or update, and copy the link.
- **Copy PicGo Pages link** / **Open PicGo Pages in browser** / **Edit in PicGo Cloud**
- **Withdraw from PicGo Pages** — Take the published note offline while keeping your local note and link intact.

> **Note:** Max single file size is 100 MiB (subject to your PicGo Cloud plan limits). Unsupported Obsidian syntax (such as math, Mermaid, Dataview, highlights, or embedded notes) is converted cleanly and summarized before you confirm.

## Privacy & Network

- **No telemetry**: The plugin collects no analytics or tracking data.
- **Explicit network use**: Files and notes are only sent when you confirm a publish, run a command, or enable auto-upload—to your chosen image host / PicGo server, or to PicGo Cloud (`cloud.picgo.app`, `api.picgo.app`, and its upload storage URLs). Anyone with an uploaded file's link can open it; withdrawing from PicGo Pages does not delete uploaded files from your album.
- **Accounts & credentials**: PicGo Pages and Cloud uploads require a PicGo Cloud account (some features and higher limits require a paid plan). Tokens and server secrets are stored in Obsidian's secret storage, never in `data.json`. See the [PicGo Privacy Policy](https://picgo.app/privacy/).

## Contributing & License

Contributions and bug reports are welcome—see [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Licensed under [MIT](LICENSE).
