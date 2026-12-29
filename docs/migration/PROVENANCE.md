# Procedencia de Extracción — Click2Read

- **Repositorio origen (congelado):** `https://github.com/UzielJP/Click2Read.git`
- **Commit base:** `9f40dd60fe2e6dd69e7ec07ec93ab0831655b229` (`main`)
- **Fecha de extracción:** `2026-12-29`
- **Módulos Go:** `click2read` (raíz) y `click2read-ui` (`ui/`) — separación estricta `BA-3`.
- **Android:** `applicationId = "app.click2read.android"`, librería nativa `libclick2read.so` (`./cmd/click2read`).

## Qué se extrajo a Click2Read
- `cmd/click2read` (canónico) + alias `cmd/click2read` y `cmd/click2read`.
- `internal/explorer` (sin `builder.go`), `internal/share`, `internal/packs` (7 packs de lectura/archivos).
- Extracciones desacopladas del monorepo para romper imports cruzados:
  - `internal/authutil` (PBKDF2-SHA256 600k + verificación legada 100k desde `internal/server/auth.go`).
  - `internal/scanner` (escáner de secretos en streaming + caché desde `internal/release/scanner.go`).
  - `internal/roomtunnel` (túnel efímero de salas QR con `confirm: true`, sin `named.go` ni `supervisor`).
- `internal/daemon` (97 endpoints autenticados: explorador, LibreOffice, salas en vivo, Yjs, herramientas batch, packs y QR; sin sitios/preview/proveedores/multiusuario de sitio).
- `internal/cli` (`explore` con 12 subcomandos, `doctor`, `daemon`, `version`).
- `internal/state` (migración selectiva e idempotente `MigrateLegacyReadDir`: solo `explorer-meta/` y packs de lectura distintos de `web-studio*`).
- `internal/secrets` (prefijo `click2read:`, sin leer tokens cloud de `click2read:`).
- `ui/` completo orientado a lectura (`ui/app/frontend/read-app.js`, `index.html`, `explorer*.js`, `viewers*.js`, `tools/`, `packs/` 7 suites, `openwith*.go` con ProgID `Click2Read.File`).
- `mobile/` completo (`android-app/`, `www/` sincronizado con 60 archivos compartidos, `ios/`).
- `formats/catalog.json` + `scripts/gen-formats.mjs` + `scripts/build-android-apk.{ps1,sh}`.

## Qué se excluyó (vive exclusivamente en Click2Read)
- `templates/` (49 plantillas), `skills/`, `internal/{inspect,templates,scaffold,server,release,supervisor,provider,cloudflare,dns,vps,mcp,autostart}`.
- `internal/explorer/builder.go` (movido a `Click2Read/internal/builder`).
- `packs/web-studio@0.22.5` (GrapesJS) y `ui/app/frontend/{app,sites,providers-modals,vps-dns-modals,editor*,thumbnails}.js`.
- Rutas `/sites/users*`, `/explorer/builder/*`, `/publish`, `/preview`, `/scaffold`, `/providers`.
