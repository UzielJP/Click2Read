# Arquitectura Técnica — Click2Read

Este documento describe la arquitectura vigente del repositorio independiente **Click2Read** (explorador y lector universal offline para escritorio y Android), separado completamente de **Click2Site** (publicación de sitios web) y sin un tercer repositorio compartido.

---

## 1. Principios de Diseño Innegociables

1. **Dos módulos Go independientes (`BA-3`):**
   - Módulo raíz (`go.mod`, `click2read`): motor CLI, demonio local, explorador, salas compartidas, escáner y gestor de packs. **Go stdlib 100 % puro (cero dependencias externas).**
   - Módulo UI (`ui/go.mod`, `click2read-ui`): aplicación de escritorio, puente HTTP (`ui/bridge`), acción segura `open-external`, instalador y desinstalador. **Nunca importa `internal/` del motor** (verificado en `ui/bridge/client_test.go`).
2. **Solo loopback (`127.0.0.1`):**
   - Demonio local, UI de escritorio y servidores de invitados en `internal/share` escuchan exclusivamente en `127.0.0.1`.
   - Toda petición al demonio y a `/api/*` valida `Host` loopback (anti DNS rebinding), `Origin` loopback o vacío (anti-CSRF) y token aleatorio `0600` comparado en tiempo constante (`subtle.ConstantTimeCompare`).
3. **Offline-first y cero CDN:**
   - Ningún visor ni pantalla descarga scripts, fuentes ni WASM desde internet en ejecución.
   - Sin telemetría ni tokens de proveedores de IA.
4. **Aislamiento y seguridad:**
   - HTML, SVG, DOCX y salidas HTML/SVG de Notebooks corren en `<iframe sandbox="">` sin scripts.
   - La acción `open-external` (PC y Android `FileProvider`) valida contención dentro de `root` y bloquea extensiones ejecutables/scripts.
   - Abrir, listar o buscar jamás escribe dotfiles dentro de la carpeta del usuario.

---

## 2. Mapa de Paquetes y Responsabilidades

### Motor (`internal/`)

| Paquete | Responsabilidad |
|---|---|
| `internal/explorer` | Cárcel de rutas segura (`explorer.go`), FS/papelera/historial (`fs_ops.go`, `trash_history.go`), ZIP/TAR/GZ/AXML APK (`archive.go`, `apk_axml.go`), OOXML quirúrgico (`ooxml_xlsx.go`, `ooxml_docx.go`, `ooxml_pptx.go` incl. notas y orientación), ODT/ODP/RTF/OLE2/XPS (`docs_extra.go`), puente LibreOffice local PC (`libreoffice.go`), PDF puro Go (`pdf_ops.go`), ID3+carátula (`audio_meta.go`), EPUB/CBZ (`ebook.go`), herramientas batch y mapas generados (`formats_generated.go`). |
| `internal/share` | Salas colaborativas de lectura/edición en puerto separado `127.0.0.1:0`, roles separados Ver/Editar, funciones en vivo y QR SVG/PNG puro Go. |
| `internal/daemon` | API HTTP local en `127.0.0.1` (`api.go`, `api_libreoffice.go`, `explorer_api_files.go`, `explorer_api_docs.go`, `explorer_share_api.go`, `api_packs_manage.go`, `thumb.go`). |
| `internal/packs` | Catálogo, verificación Ed25519 + SHA-256, lista de revocación y servicio aislado (con COOP/COEP cuando corresponde) de los 7 packs opcionales en `packs/`. |
| `internal/roomtunnel` | Túneles opcionales bajo confirmación explícita para salas compartidas (`quick`, `ssh`). |
| `internal/scanner` | Escáner de secretos local en streaming. |
| `internal/secrets` / `internal/state` / `internal/doctor` / `internal/cli` | Llavero del SO (`0600` solo con consentimiento), migración/persistencia de estado, diagnóstico y CLI `--json` (`schemaVersion: 1`). |

### Interfaz y Móvil (`ui/` y `mobile/`)

| Módulo / Archivo | Responsabilidad |
|---|---|
| `ui/bridge/client.go` | Cliente HTTP puro hacia el demonio + proxy streaming `ProxyDaemon` (garantiza `BA-3`). |
| `ui/app/` | Servidor de escritorio, proxy `/api/explorer/*` y `POST /api/explorer/open-external` (`explorer_proxy.go`, `open_external_*.go`), sesiones *Abrir con* (`standalone.go`), selector nativo y ventana dedicada. |
| `ui/app/frontend/viewer-common.js` | Base transversal compartida PC + Android: `ViewerState` (LRU ≤200), `computeSlideRenderPlan`, `extractPptxNotesFromZip`, `showFallbackNotice`, `confirmHeavyWasm`, `createPresentationController`, `openExternalAction` y helpers puros de CSV/YAML/BibTeX/Diff/PDF LRU. |
| `ui/app/frontend/office/` | Lectores Office ligeros de solo lectura (`zip-guard.js` anti-ZIP-bomb, `office-readers.js` con `OfficeReaderRegistry`, `unified-viewer.js` con interfaz común `open`/`close`/`metadata`/`search`/`currentPosition`/`restorePosition`). Totalmente desacoplado de `FileAdapter` y sin requisito de `SharedArrayBuffer`. Ver [OFFICE-ENGINE-EVALUATION.md](./OFFICE-ENGINE-EVALUATION.md). |
| `ui/app/frontend/viewers*.js` | 30 visores sobre `formats/catalog.json` (121 extensiones): núcleo/código/JSON/YAML/XML/BibTeX/Markdown/CSV (`viewers.js`), PDF.js+TextLayer+Outline+búsqueda+LRU+`pdf-lib` (`viewers-pdf.js`), imagen/audio/video/web aislada/`unsupported` (`viewers-media.js`), archivos/EPUB/CBZ LRU/XLSX/DOCX/PPTX delegando a `UnifiedViewer` (`viewers-docs.js`) y ODT/ODP/RTF/XPS/OLE2/Diff/Notebook/3D/SQLite/Diagramas (`viewers-extra.js`). |
| `ui/app/frontend/packs/` | Cliente, Centro de Packs y 7 suites `packs/suite-*.js` cargadas bajo demanda. |
| `ui/app/frontend/tools/` | Suite de utilidades locales offline (`batch-rename`, `duplicates`, `crypto`, `redact`, `subtitles`, `recorder`, `tags`, `devtools`). |
| `mobile/` | Capa Android (`MainActivity.kt`, `ViewerActivity.kt`, `LoopbackWebViewClient.kt`, `Click2ReadEngineService.kt`, `FileProvider`) compartiendo 67 archivos web con PC (`mobile/scripts/sync-shared-web.js --check`). |

---

## 3. Flujo de Datos (PC y Android)

```text
[PC]
  WebView/Edge (127.0.0.1:uiPort, X-UI-Token)
    -> ui/app/explorer_proxy.go (Host/Origin/Token, open-external seguro)
    -> ui/bridge.ProxyDaemon (127.0.0.1:daemonPort, X-Click2Read-Token)
    -> internal/daemon -> internal/explorer | internal/share | internal/packs

[Android]
  MainActivity / ViewerActivity WebView (127.0.0.1:enginePort)
    -> Mismo FileAdapter HTTP + mismos visores y viewer-common.js
    -> Motor Go nativo (libclick2read.so) en 127.0.0.1
```

---

## 4. Contrato de Formatos y Errores

- **Fuente única de formatos:** `formats/catalog.json` (30 visores, 121 extensiones). `node scripts/gen-formats.mjs --check` y `TestFormatsCatalogParity` garantizan paridad entre Go, JS, `standalone.go` y Android.
- **Cero degradaciones silenciosas:** toda caída de motor (PptxViewJS, docx-preview, SheetJS, epub.js, LibreOffice, WebGL, PDF.js) muestra un banner explícito con causa y acciones de respaldo.
