# Política de Paquetes Opcionales y Auditoría WASM — Click2Read

Este documento refleja las librerías offline efectivamente vendoreadas en **Click2Read** (`ui/app/frontend/vendor/` + `mobile/www/shared/vendor/`), los **7 paquetes opcionales incluidos de fábrica** en `packs/` (sin `web-studio` / GrapesJS, que pertenece exclusivamente a **Click2Read**) y la auditoría técnica de uso de WebAssembly.

---

## 1. Reglas obligatorias

1. **Cero CDN:** Ningún visor, herramienta ni pack descarga código ni modelos desde internet en tiempo de ejecución.
2. **Motor Go 100 % stdlib:** `go.mod` y `ui/go.mod` tienen cero dependencias externas.
3. **Carga perezosa real:** `vendor-loader.js` carga cada librería solo al abrir un archivo de su formato.
4. **Packs pesados firmados y desactivados por defecto:** todos viven fuera del binario Go en `packs/<id>@<version>/`, arrancan en `enabled: false` (**0 MB RAM al iniciar**) y se verifican con **Ed25519** (`packs/factory-pubkey.txt`) + **SHA-256**.

---

## 2. Librerías de Visores Vendoreadas (`vendor/`, carga perezosa)

| Librería | Versión | Licencia | Tamaño crudo | Uso real en Click2Read |
|---|---:|---|---:|---|
| **PDF.js** (`pdfjs-dist`) | `3.11.174` | `Apache-2.0` | `1,34 MiB` | Render Canvas, **TextLayer seleccionable**, **búsqueda**, **Outline/marcadores**, **miniaturas**, prompt de contraseña y evicción LRU |
| **pdf-lib** | `1.17.1` | `MIT` | `513 KiB` | Reordenar, extraer, rotar y anotar PDFs guardando siempre copia nueva |
| **JSZip** | `3.10.1` | `MIT` | `95 KiB` | Descompresión para `docx-preview` y extracción offline de notas del presentador en `.pptx` |
| **docx-preview** | `0.3.3` | `Apache-2.0` | `71 KiB` | Render Word `.docx` en `<iframe sandbox="">` con modos *Página real* y *Ajuste móvil*, headers/footers/footnotes/endnotes |
| **SheetJS CE** (`xlsx`) | `0.20.3` | `Apache-2.0` | `930 KiB` | Lectura `.xlsx`/`.xls`/`.ods`/`.xlsm`/`.xlsb` con paginación virtualizada, columnas completas, freeze, sort, filtro por columna e inspector de fórmulas |
| **PptxViewJS** + **Chart.js** | `1.2.0` / `4.6.3` | `MIT` | `902 KiB` | Render Canvas `.pptx` con dimensiones reales, zoom HiDPI, miniaturas visuales perezosas, modo presentación y gráficos (sin fallback `cdnjs`) |
| **epub.js** | `0.3.93` | `BSD-2-Clause` | `219 KiB` | Lectura `.epub` aislada (`allowScriptedContent: false`) con TOC, marcadores, búsqueda, progreso `%`, tipografía/interlineado/márgenes y temas |
| **sql.js** *(WASM)* | `1.12.0` | `MIT` | `685 KiB` | Exploración SQL de solo lectura sobre `.sqlite`/`.sqlite3`/`.db` con paginación, esquema y guardia de tamaño |
| **libarchive.js** *(WASM)* | `2.0.2` | `MIT`/`BSD-2` | `1,02 MiB` | Extracción offline de `.rar`/`.7z`/`.xz`/`.cbr`/`.cb7` (ZIP/TAR/GZ/CBZ siguen en Go stdlib) |
| **Three.js** | `0.147.0` | `MIT` | `751 KiB` | Visor WebGL PBR para `.glb`/`.gltf`/`.stl`/`.obj` (con aviso explícito si cae a Canvas 2D) |
| **heic2any** *(WASM embebido)* | `0.0.4` | `MIT` | `1,29 MiB` | Decodificación offline `.heic`/`.heif` |
| **pako** + **utif2** | `2.1.0` / `4.1.0` | `MIT`/`Zlib` | `114 KiB` | Decodificación `.tif`/`.tiff` multipágina con `toBlob` + LRU |
| **ag-psd** | `34.2.8` | `MIT` | `988 KiB` | Vista compuesta y selector de capas `.psd` con `toBlob` |

---

## 3. Paquetes Opcionales de Fábrica en `Click2Read` (`packs/`, 7 packs)

| ID | Librería y versión | Licencia | Tamaño | RAM Android est. | COOP/COEP |
|---|---|---|---:|---:|---|
| `ocr-studio` | **tesseract.js** `5.1.1` + datos `spa`/`eng` | `Apache-2.0` | `12,51 MiB` | `~120 MB` | No |
| `media-studio` | **@ffmpeg/ffmpeg** `0.12.10` + core `0.12.6` monohilo | `MIT` / `LGPL-2.1` | `30,76 MiB` | `~256 MB` | Sí |
| `audio-studio` | **wavesurfer.js** `7.8.11` | `BSD-3-Clause` | `40 KiB` | `~64 MB` | No |
| `code-studio` | **CodeMirror 6** `6.0.1` | `MIT` | `831 KiB` | `~55 MB` | No |
| `diagram-studio` | **Mermaid** `11.4.1` + **Fabric** `6.5.4` + **Rough** `4.6.6` | `MIT` | `2,78 MiB` | `~150 MB` | No |
| `collab-yjs` | **Yjs** `13.6.20` | `MIT` | `83 KiB` | `~48 MB` | No |
| `office-wasm` | **zetajs** `1.1.0` + **LibreOffice WASM / ZetaOffice** (`*.br`) | `MPL-2.0` | `50,83 MiB` | `~384 MB` | Sí |

---

## 4. Auditoría de Arquitectura WASM (Fase 5)

- **WASM necesarios (mantener perezosos):** `sql-wasm.wasm` (no hay SQLite nativo en JS), `libarchive.wasm` (RAR/7z/XZ no soportados por Go stdlib), `heic2any` (HEIC no soportado nativamente en Chromium/Android WebView).
- **WASM pesados opcionales (desactivados por defecto + confirmación RAM cuando aplica):** `office-wasm` (`~384 MiB`, confirmación explícita `confirmHeavyWasm`), `media-studio` (`~256 MiB`, solo transcodificación), `ocr-studio` (`~120 MiB`, OCR local).
- **Cero WASM en formatos ligeros/nativos:** PNG/JPG/WebP/GIF/AVIF, audio/video nativos, TXT, Markdown, Rmd/Qmd, JSON/JSONL, YAML, XML, BibTeX, CSV/TSV, fuentes (`FontFace`), VCF/ICS, GPX, Diff, Notebooks y XPS/OXPS.
