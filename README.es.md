# Click2Read

> **Tus archivos, en un clic, abiertos para entender.**
> *Abrí lo que sea. Se queda en tu dispositivo. Se entiende.*

**Click2Read** es el explorador universal offline-first y lector multi-formato extraído de la base histórica `UzielJP/Click2Read` (commit `9f40dd6`). Existe con un propósito claro: **mirar hacia adentro** — abrir, recorrer y comprender tus archivos locales en PC y Android sin subirlos a la nube, sin telemetría, sin CDN y sin dependencias externas en el motor Go.

## Qué hace Click2Read

- **Explorador local (`127.0.0.1`):** navegación rápida y virtualizada (probada con 10.000 archivos), búsqueda recursiva, ordenamientos, copiar/mover/renombrar con aviso de conflictos, papelera e historial externos (`<estado>/explorer-meta/`) sin crear dotfiles en tus carpetas.
- **30 visores integrados (+ fallback seguro `unsupported`):**
  - **Imágenes y medios:** PNG/JPG/WebP/GIF/BMP/ICO/AVIF/HEIC/TIFF/PSD, Audio (+ ID3v2/v1 y carátula), Video (+ `.srt`/`.vtt`).
  - **Documentos y oficina:** PDF (`pdf.js` + `pdf-lib` + operaciones Go puras PDF 1.5+ `/ObjStm`/`/XRef`), Excel/Calc (`.xlsx`/`.xls`/`.ods`), Word (`.docx`), PowerPoint (`.pptx`/`.ppt`), LibreOffice (`.odt`/`.odp`/`.rtf`), Office legado (`.pub`/`.doc` + puente LibreOffice local en PC).
  - **Libros, cómics y archivos:** EPUB, CBZ/CBR/CB7, ZIP/TAR/GZ/RAR/7Z/XZ (WASM + anti Zip-Slip), APK (decodificador binario AXML), Markdown, JSON, CSV/TSV, SQLite (`sql.js`), diagramas Mermaid/Excalidraw (`mermaid.min.js`/`rough.min.js` en `vendor/`), modelos 3D (`three.js`), Jupyter `.ipynb`, `.diff`/`.patch`, EML, VCF/ICS, fuentes, GPX y HTML/SVG en sandbox aislado.
- **«Abrir con Click2Read»** sin imponerse como app predeterminada: `HKCU` reversible en Windows (sin tocar `UserChoice`), `.desktop` `%F` en Linux, `Alternate` en macOS/iOS y `ViewerActivity` en Android (`content://` sin `MANAGE_EXTERNAL_STORAGE`).
- **Salas colaborativas locales + QR (PC):** puerto separado de invitados en `127.0.0.1`, escaneo obligatorio de secretos antes de compartir, roles Ver/Editar, láser efímero, control remoto QR, cine sincronizado, buzón, encuestas y túnel efímero opcional solo con `confirm: true` (`internal/roomtunnel`).
- **Sin paquetes opt-in que habilitar:** se eliminaron los packs pesados (`office-wasm`, `media-studio`, `ocr-studio`, `collab-yjs`). Todas las librerías incluidas se cargan bajo demanda directamente desde `vendor/`.
- **Android nativo (`mobile/android-app/`):** empaqueta `libclick2read.so` (`applicationId: app.click2read.android`) compartiendo los mismos módulos frontend/visores con escritorio.

## Qué NO hace Click2Read

- No es un publicador de sitios web (ese producto es **Click2Read**).
- No contiene Netlify, Vercel, Cloudflare Workers, GitHub Pages, VPS/Caddy ni las 49 plantillas web.
- No incluye `web-studio` (GrapesJS) ni editor visual de sitios.

## Compilar y probar

```bash
go build ./cmd/click2read
go test -count=1 ./...
(cd ui && go build ./... && go test -count=1 ./...)
node scripts/gen-formats.mjs --check
node mobile/scripts/sync-shared-web.js --check
node scripts/lint-js.mjs
node --test ui/app/frontend/*.test.js mobile/android/*.test.js
```

## Migración de estado

Al iniciar, Click2Read lee `~/.click2read` (`%APPDATA%\click2read`, sobrescribible con `CLICK2READ_DIR`). Si no existe estado previo allí, migra de forma selectiva, atómica e idempotente **únicamente** `explorer-meta/` y packs de lectura (excluyendo `web-studio*`, sitios, releases, VPS y credenciales cloud) desde `click2read` / `click2read` / `click2read`, sin modificar ni borrar el directorio origen.

Ver [docs/migration/PROVENANCE.md](docs/migration/PROVENANCE.md). Licencia **Apache-2.0**.
