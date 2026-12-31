# Estrategia y Especificación Android — Click2Read

Este documento describe la arquitectura Android vigente en **Click2Read**, la paridad real de los visores con PC, la gestión de memoria en WebView y el estado de los paquetes opcionales.

---

## 1. Arquitectura Nativa Android

- **Motor unificado:** PC y Android comparten el mismo `FileAdapter` HTTP (`shared/file-adapter.js`), `viewer-common.js`, `viewers*.js` y `packs-ui.js` (sincronizados por `node mobile/scripts/sync-shared-web.js --check`).
- **Servicio local:** `Click2ReadEngineService.kt` ejecuta el binario Go (`libclick2read.so`, stdlib 100 % puro) en `127.0.0.1`, con `GOMEMLIMIT=192MiB`/`GOGC=50`, token privado `0600` y drenaje de `stdout/stderr`.
- **Dos Activities:**
  - `MainActivity.kt`: ofrece abrir un archivo con el selector del sistema desde la bienvenida. El explorador completo explica el permiso de almacenamiento antes de solicitarlo. Si se cancela el selector o se deniega el permiso global, sigue disponible la apertura de archivos individuales.
  - `ViewerActivity.kt` + `mobile/www/viewer.html`: visor standalone en pantalla completa para `ACTION_VIEW` / `ACTION_SEND` / `ACTION_SEND_MULTIPLE` sin pedir acceso global al almacenamiento.
- **Apertura externa segura:** `FileProvider` (`res/xml/file_paths.xml`, `FLAG_GRANT_READ_URI_PERMISSION`) valida contención dentro del directorio raíz y bloquea ejecutables/scripts (`.apk`, `.sh`, `.bat`, `.cmd`, `.exe`, `.ps1`, `.js`).
- **Seguridad WebView:** `LoopbackWebViewClient.kt` sirve `/shared/*`, `index.html` y `viewer.html` desde assets locales sin red, conserva COOP/COEP + Brotli para `/packs/serve/*` y bloquea navegación a orígenes externos.
- **Build de Play:** el proyecto apunta a API 36. Los pasos para generar un APK de prueba o un AAB de release firmado están en [Click2Read para Android](../mobile/README.md).

---

## 2. Matriz de Visores y Diferencias PC vs Android

| Área | PC | Android WebView |
|---|---|---|
| **PDF (`.pdf`)** | PDF.js 3.11.174 + TextLayer + búsqueda + Outline + miniaturas + `pdf-lib` + LRU canvas (14 págs) | Igual + LRU canvas más estricto (10 págs) para proteger RAM |
| **PPTX (`.pptx`)** | PptxViewJS 1.2.0 con miniaturas, notas y modo presentación. LibreOffice local cuando esté instalado. | PptxViewJS 1.2.0 |
| **DOCX / XLSX / ODT / ODP / RTF** | Visores web locales y puente a LibreOffice cuando esté instalado | Visores web locales para los formatos compatibles |
| **EPUB (`.epub`)** | epub.js 0.3.93 (TOC, marcadores, búsqueda, `%`, tipografía/márgenes/interlineado, temas) | Igual con swipe y pinch nativos |
| **CBZ / CBR / CB7** | Go stdlib (CBZ) + `libarchive.js` WASM (CBR/CB7) con LRU de `24` blobs | Igual con LRU de `12` blobs para evitar OOM en cómics largos |
| **Imágenes especiales (`.heic`/`.tif`/`.psd`)** | Decodificación lazy offline (`toBlob` + LRU de 6 páginas en TIFF) | Igual; `URL.revokeObjectURL` inmediato al desalojar o cerrar |
| **Código / JSON / YAML / XML / BibTeX / CSV / Diff / Notebook** | Visor liviano con líneas, búsqueda, árbol JSON/JSONL, CSV ordenado/paginado, Diff lado a lado | Igual (en móvil arranca con ajuste de línea activo) |
| **XPS / OXPS (`.xps`, `.oxps`)** | Parser stdlib Go + botón *Abrir externamente* | Igual |
| **Audio / Video** | Nativo `<audio>`/`<video>` (+ velocidad/posición audio y subtítulos `.srt`/`.vtt` video) | Audio y video se pausan cuando la app deja de estar visible |

---

## 3. Presupuesto de Memoria y Rendimiento

- Listados paginados (`limit ≤ 200`) y virtualización DOM (`≤ 30` filas visibles).
- Miniaturas de fotos vía `GET /explorer/file?thumb=1` (JPEG ≤160×160).
- `office-wasm` (`~384 MiB`), `media-studio` (`~256 MiB`) y `ocr-studio` (`~120 MiB`) permanecen **desactivados por defecto (0 MB de RAM al iniciar)** y muestran confirmación explícita antes de activarse/abrirse.
- `ViewerState` mantiene un índice LRU acotado a 200 entradas en `localStorage`.
- `sqlite` muestra advertencia y pide confirmación antes de abrir bases `> 32 MiB` en Android (`> 128 MiB` en PC).
