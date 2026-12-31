# Fider · Files and Reader

**English** · [Español](README.es.md)

Offline file manager and universal viewer for Android and Windows. Browse folders, preview 130+ file extensions and make quick code edits. Built with Go and Kotlin. No telemetry.

Looking for a presentation but forgot where you saved it? Choose **Docs → PowerPoint** to narrow the list. Open the slides, zoom in on a figure and return to your files without switching apps.

<p align="center">
  <img src="docs/fider-android-filtros.png" width="29%" alt="Android file filters">
  <img src="docs/fider-windows-dia.png" width="67%" alt="Windows explorer view">
</p>

## What you can do

- **Browse**. Search a folder or your device, filter by format and return to favorites and recent files.
- **Read**. Open PDFs, EPUBs, comics, documents, spreadsheets and slides. Preview photos, audio, video, archives, Markdown and SQLite databases.
- **Organize**. Copy, move or rename files, find duplicates and recover items from Fider’s trash.
- **Edit code**. Open a supported file from its folder. Quick edit handles UTF-8 text up to 1 MiB and saves a backup.

The [format catalog](formats/catalog.json) lists 30 viewers and 139 extensions. Playback depends on available codecs. Some legacy Office previews require a local LibreOffice installation on desktop.

## Language and privacy

Choose **English** or **Español** under **More → Settings** on Android or **Settings → Appearance and accessibility** on Windows. Changing languages reloads the interface and saves your choice on the device.

On Android, use the system picker to open a single file. Browsing shared storage requires additional access that you can revoke in Android settings. The viewer may create a temporary copy of the selected file.

The Go engine listens on `127.0.0.1`. Viewers load local assets without a CDN or telemetry. Manual update checks require a connection.

## Run from source

Use Go 1.27 and Node.js. In Windows PowerShell, start at the repository root

```powershell
go build -o fider.exe ./cmd/fider
Set-Location ui
go run ./cmd/fider-ui -engine "$PWD\..\fider.exe"
```

The [Android app](mobile/android-app/) bundles the Go engine with a Kotlin host. After editing the shared frontend, run this from the repository root

```sh
node mobile/scripts/sync-shared-web.js
```

## Verification

```sh
gofmt -l .
go vet ./...
go test ./...
go -C ui vet ./...
go -C ui test ./...
node scripts/gen-formats.mjs --check
node mobile/scripts/sync-shared-web.js --check
node scripts/lint-js.mjs
node --test
```

[Apache-2.0](LICENSE) · [Project history](docs/migration/PROVENANCE.md)
