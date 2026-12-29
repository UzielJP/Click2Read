# Arquitectura Técnica — Fischglas / Click2Site

Este documento describe la arquitectura vigente, los límites entre paquetes, la separación de módulos (`BA-3`), el flujo de datos entre PC y móvil, los errores tipados y el contrato JSON único.

---

## 1. Principios de Diseño Innegociables

1. **Dos módulos Go independientes (`BA-3`):**
   - Módulo raíz (`go.mod`, `click2site`): motor CLI, demonio local, servidor estático, explorador, salas compartidas, publicación y proveedores. **Go stdlib 100 % puro (cero dependencias externas).**
   - Módulo UI (`ui/go.mod`, `click2site-ui`): aplicación de escritorio, puente HTTP (`ui/bridge`), instalador y desinstalador. **Nunca importa `internal/` del motor** (verificado en `ui/bridge/client_test.go`).
2. **Solo loopback (`127.0.0.1`):**
   - Demonio local, interfaz de escritorio, servidor de sitios locales y servidor de invitados de salas escuchan exclusivamente en `127.0.0.1`.
   - Toda petición al demonio y a `/api/*` de la UI valida `Host` loopback (anti DNS rebinding), `Origin` loopback o vacío (anti-CSRF desde webs ajenas) y token aleatorio `0600` comparado en tiempo constante (`subtle.ConstantTimeCompare`).
3. **Aislamiento de puertos dueño vs. invitados:**
   - El dueño opera contra `ui/app` → `internal/daemon`.
   - Cada sala compartida abre un puerto independiente en `internal/share` (`127.0.0.1:0`), donde jamás se asume rol de dueño por llegar desde `127.0.0.1`.
4. **Cero contaminación de carpetas de usuario:**
   - Abrir, listar o buscar no crea archivos ni dotfiles dentro de la carpeta del usuario.
   - Papelera e historial viven fuera, en `<stateDir>/explorer-meta/<sha256(root)[:8]>/`.

---

## 2. Mapa de Paquetes y Responsabilidades

### Motor (`internal/`)

| Paquete | Responsabilidad única |
|---|---|
| `internal/explorer` | Capa segura de archivos local: cárcel de rutas (`explorer.go`), operaciones FS (`fs_ops.go`), papelera/historial/guardado atómico (`trash_history.go`), ZIP/TAR/GZ seguro (`archive.go`), AXML binario APK (`apk_axml.go`), OOXML quirúrgico (`ooxml.go`, `ooxml_xlsx.go`, `ooxml_docx.go`, `ooxml_pptx.go`), PDF puro Go (`pdf_ops.go`), ID3+carátula (`audio_meta.go`), EPUB/CBZ (`ebook.go`), herramientas por subdominio (`tools_rename.go`, `tools_duplicates.go`, `tools_tags.go`, `tools.go`), mapas generados (`formats_generated.go`) y Constructor Modular (`builder.go`). |
| `internal/share` | Motor de salas colaborativas: ciclo de vida y sesiones (`share.go`), endpoints HTTP de invitados (`handlers.go`), features en vivo divididas (`live_features.go`, `live_laser.go`, `live_remote.go`, `live_inbox.go`, `live_polls.go`), UI mínima de invitado (`guest_ui.go`) y generador QR ISO/IEC 18004 SVG/PNG (`qr.go`). |
| `internal/daemon` | Servicio residente en `127.0.0.1` con sub-gestores aislados (`managers.go`: `siteManager`, `previewManager`, `shareManager`): routing/auth (`api.go`), sitios (`api_sites.go`), preview/wizard (`api_preview.go`), proveedores (`api_providers.go`), explorador (`explorer_api_files.go`, `explorer_api_docs.go`), salas (`share_api.go`, `api_share_live.go`) y helpers HTTP (`http_helpers.go`). |
| `internal/server` | Servidor HTTP estático de sitios publicados con `Range`/`ETag`/SPA/cleanUrls (`server.go`) y puerta de contraseña PBKDF2 600k + rate limit anti-spoofing (`auth.go`). |
| `internal/release` | Congelamiento inmutable de releases (`r-*`), exclusiones de seguridad y escáner de secretos en streaming (`scanner.go`). |
| `internal/scaffold` / `internal/inspect` / `internal/templates` | Detección determinista de contenido, 20 plantillas embebidas cero-CDN y generación/sincronización no destructiva de `site/`. |
| `internal/tunnel` / `internal/supervisor` | Túneles `quick`, `named` y `ssh` con respaldo automático y supervisión de salud. |
| `internal/provider` / `internal/cloudflare` / `internal/dns` / `internal/vps` | Publicación en Netlify, Vercel, Cloudflare Workers Static Assets y VPS Linux (SSH + Caddy + `basic_auth` bcrypt). |
| `internal/secrets` / `internal/state` / `internal/autostart` / `internal/doctor` / `internal/packs` | Llavero del SO (`0600` solo con consentimiento), persistencia de estado/migración, arranque de sesión, diagnóstico y verificación SHA-256 de paquetes locales. |
| `internal/cli` | Interfaz de línea de comandos con `--json` (`schemaVersion: 1`), `--json-stream` y códigos de salida estables `0` (éxito), `1` (error), `2` (requiere confirmación). |

### Interfaz y Móvil (`ui/` y `mobile/`)

| Módulo / Archivo | Responsabilidad única |
|---|---|
| `ui/bridge/client.go` | Cliente HTTP puro hacia el demonio en `127.0.0.1` + streaming proxy `ProxyDaemon` (garantiza `BA-3`). |
| `ui/app/` | Servidor de escritorio (`server.go`, `server_sites.go`, `server_wizard.go`, `server_providers.go`, `http_helpers.go`), proxy de explorador/salas/QR (`explorer_proxy.go`), editor visual (`editor.go`, `editor_media.go`, `editor_save.go`), selector nativo de carpetas (`picker_*.go`) y ventana dedicada (`window_*.go`). |
| `ui/app/frontend/ui-kit.js` + `storage-keys.js` | Base compartida PC + Android: namespace único `window.Suiso` + `register()`, `$`, `esc`, `el`, `fmtSize`, `bytesToBase64`, `downloadBlob`, `toast`, pila LIFO única `modalStack` (`Escape`) y claves centralizadas de `localStorage`. |
| `ui/app/frontend/tokens.css` + `viewers.css` | Tokens visuales Frutiger Aero 2007 y estilos únicos de visores compartidos entre escritorio (`suiso.css`, ya consolidado sin `style.css`) y móvil (`mobile.css`). |
| `ui/app/frontend/formats-generated.js` + `explorer-core.js` | Mapa base generado desde `formats/catalog.json` (`scripts/gen-formats.mjs --check`) y lógica pura libre de DOM testeada con `node --test`. |
| `ui/app/frontend/viewers*.js` | Registro único de visores: núcleo/gestos/autoajuste/texto (`viewers.js`), PDF/pdf-lib (`viewers-pdf.js`), imagen/audio/video/web aislada/`unsupported` (`viewers-media.js`), archivos/oficina/libros (`viewers-docs.js`) y extra/3D/SQLite/diagramas (`viewers-extra.js`). |
| `ui/app/frontend/packs-ui.js` + `packs/` | Fachada fina + `packs-client.js` + `packs-center.js` + **8 suites `packs/suite-*.js` con carga perezosa real** al abrir cada suite. |
| `ui/app/frontend/tools-suite.js` + `tools/` | Fachada fina + 9 módulos independientes (`tool-common`, `batch-rename`, `duplicates`, `crypto`, `redact`, `subtitles`, `recorder`, `tags`, `devtools`). |
| `ui/app/frontend/app.js` + `sites.js` + `vps-dns-modals.js` + `providers-modals.js` + `editor-presets.js` | Interfaz de escritorio modularizada con presets compartidos entre `editor.js` y `suiso-editor.js`. |
| `ui/app/frontend/explorer.js` + `explorer-viewer-bar.js` + `explorer-modes.js` | Navegación/CRUD/papelera (`explorer.js`), barra del visor fullscreen (`explorer-viewer-bar.js`) y modos especiales (`explorer-modes.js`). |
| `mobile/` | Capa Android/iOS con `mobile-app.js` extraído de `index.html`, `EngineActivityHelper.kt` compartido (`createEngineServiceConnection`, `configureSafeWebView`, `buildEngineJson`, `createLocalDownloadListener`) y 61 archivos sincronizados (`sync-shared-web.js --check` + `scripts/lint-js.mjs` en CI). |

---

## 3. Flujo de Datos (PC y Móvil)

```text
[PC]
  UI WebView/Edge (127.0.0.1:uiPort, X-UI-Token)
    -> ui/app/explorer_proxy.go (valida Host/Origin/Token)
    -> ui/bridge.ProxyDaemon (127.0.0.1:daemonPort, X-Click2Site-Token)
    -> internal/daemon -> internal/explorer | internal/share

[Android — Plan A evaluado en Paso 6]
  WebView (127.0.0.1:enginePort, token en almacenamiento privado)
    -> Mismo FileAdapter HTTP + mismos visores (explorer-core.js, viewers.js, viewers-docs.js)
    -> Binario motor Go local (libfischglas.so) en 127.0.0.1
```

---

## 4. Errores Tipados y Contrato JSON Único

- **Motor `internal/explorer`:** errores centinela explícitos (`ErrOutsideRoot`, `ErrNotFound`, `ErrConflict`, `ErrVersionConflict`, `ErrInvalidName`, `ErrIsDir`, `ErrUnsupportedPDF`, `ErrFormulaProtected`, `ErrArchiveLimitExceeded`, `ErrArchiveUnsafeEntry`).
- **API HTTP del demonio (`writeExplorerStatus`):** toda respuesta de error devuelve JSON estructurado `{"error": "<mensaje humano>", "code": "<código estable>"}` con código HTTP semántico (`400`, `401`, `403`, `404`, `409`, `422`).
- **CLI (`--json`):** toda salida exitosa incluye `schemaVersion: 1`; todo error devuelve `{"schemaVersion": 1, "error": {"code": "...", "message": "..."}}` y código de proceso `0`, `1` o `2`.
