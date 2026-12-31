# Click2Read

> **Your files, one click away, opened to be understood.**
> *Open anything. It stays on your device. It makes sense.*

**Click2Read** is an offline-first file explorer and reader for PC and Android, with local previews, zero telemetry, zero CDN, and no external Go dependencies.

- **Local Explorer (`127.0.0.1`):** virtualized listings (tested up to 10,000 files), recursive search, external Trash/History/Tags outside user folders.
- **30 Built-in Viewers (+ safe `unsupported` fallback):** images (PNG/JPG/WebP/HEIC/TIFF/PSD), PDF (`pdf.js` + `pdf-lib` + pure Go PDF 1.5+ `/ObjStm`/`/XRef`), Office (`.xlsx`/`.xls`/`.ods`/`.docx`/`.pptx`/`.odt`/`.odp`/`.rtf`/`.pub`/`.doc`/`.ppt`), EPUB, CBZ/CBR/CB7, ZIP/TAR/GZ/RAR/7Z/XZ, APK AXML, SQLite, 3D models, Mermaid/Excalidraw diagrams, notebooks, diffs, audio/ID3, video/subtitles, EML, VCF/ICS, fonts, GPX, and sandboxed HTML/SVG.
- **On-demand viewers:** built-in viewers load from local `vendor/` assets. Optional catalog packs start disabled and require a signed package.
- **Android Native App (`mobile/android-app/`):** bundles `libclick2read.so` (`applicationId: app.click2read.android`) and shares synced frontend/viewer files with desktop.

The format list describes preview categories. Media playback depends on the codecs available to the host, and legacy Office previews may require a local LibreOffice installation on desktop. Android can open one file through the system picker before you grant full-device browsing access.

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
