# Click2Read

> **Your files, one click away, opened to be understood.**
> *Open anything. It stays on your device. It makes sense.*

**Click2Read** is the private, offline-first universal file explorer and 29-format viewer/reader extracted from the historical `UzielJP/Click2Read` monorepo (commit `9f40dd6`). Its purpose is inward-facing: browse, open, and understand your local files on PC and Android without uploading them to third-party services, with zero telemetry, zero CDN, and zero external Go dependencies.

- **Local Explorer (`127.0.0.1`):** virtualized listings (tested up to 10,000 files), recursive search, external Trash/History/Tags outside user folders.
- **30 Built-in Viewers (+ safe `unsupported` fallback):** images (PNG/JPG/WebP/HEIC/TIFF/PSD), PDF (`pdf.js` + `pdf-lib` + pure Go PDF 1.5+ `/ObjStm`/`/XRef`), Office (`.xlsx`/`.xls`/`.ods`/`.docx`/`.pptx`/`.odt`/`.odp`/`.rtf`/`.pub`/`.doc`/`.ppt`), EPUB, CBZ/CBR/CB7, ZIP/TAR/GZ/RAR/7Z/XZ, APK AXML, SQLite, 3D models, Mermaid/Excalidraw diagrams, notebooks, diffs, audio/ID3, video/subtitles, EML, VCF/ICS, fonts, GPX, and sandboxed HTML/SVG.
- **Collaborative Folder Rooms & QR:** separate guest port on `127.0.0.1`, mandatory secret scan (`internal/scanner`), View/Edit roles, live laser/remote/watch-party/inbox/polls, and optional ephemeral room tunnel (`internal/roomtunnel`, always requires `confirm: true`).
- **Self-contained, zero opt-in packs:** heavy WASM opt-in packs (`office-wasm`, `media-studio`, `ocr-studio`, `collab-yjs`) were removed; lightweight `mermaid.min.js` and `rough.min.js` load lazily straight from `vendor/` with no enable gate.
- **Android Native App (`mobile/android-app/`):** bundles `libclick2read.so` (`applicationId: app.click2read.android`) and shares synced frontend/viewer files with desktop.

Publishing websites (`templates/`, providers, VPS, named tunnels, visual page editor) lives exclusively in **Click2Read**.

```bash
go build ./cmd/click2read
go test -count=1 ./...
(cd ui && go build ./... && go test -count=1 ./...)
node scripts/gen-formats.mjs --check
node mobile/scripts/sync-shared-web.js --check
node scripts/lint-js.mjs
node --test ui/app/frontend/*.test.js mobile/android/*.test.js
```

Licensed under **Apache-2.0**. See [README.es.md](README.es.md) and [docs/migration/PROVENANCE.md](docs/migration/PROVENANCE.md).
