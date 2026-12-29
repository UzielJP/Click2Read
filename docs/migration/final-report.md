# Informe final de migración — `Click2Read`

- **Origen congelado:** `d:\Users\Usuario\Desktop\stuff\college\Proyectos\GameHub\4ta_Parte\Click2Read` (`HEAD 9f40dd60fe2e6dd69e7ec07ec93ab0831655b229`, `git status --short` vacío)
- **Respaldo:** `Click2Read-9f40dd6.bundle`
- **Repositorio destino local:** `d:\Users\Usuario\Desktop\stuff\college\Proyectos\GameHub\4ta_Parte\Click2Read` (sin remoto configurado; listo para enlazar a `https://github.com/UzielJP/Click2Read`)
- **Fecha de verificación:** 2026-12-29

## Métricas verificadas

| Verificación | Resultado real |
| --- | --- |
| `gofmt -l .` | Vacío (OK) |
| `go build ./...` y `go vet ./...` (motor) | Exit 0 |
| `go test -count=1 ./...` (motor) | **11/11 paquetes con tests PASS** (`authutil`, `cli`, `daemon`, `doctor`, `explorer`, `packs`, `roomtunnel`, `scanner`, `secrets`, `state`, `share`) |
| `go build ./scripts/build-packages.go` | Compila limpio |
| `ui/`: `go build`, `go vet`, `go test -count=1 ./...` | **3/3 paquetes PASS** (`app`, `bridge`, `installer`) |
| `node scripts/gen-formats.mjs --check` | OK (`29` viewers, `117` extensiones) |
| `node mobile/scripts/sync-shared-web.js --check` | OK (`60` archivos sincronizados) |
| `node scripts/lint-js.mjs` | OK (`48` JS, `80` referencias HTML, `0` CDN, `0` `innerHTML` inseguro) |
| `node --test ui/app/frontend/*.test.js mobile/android/*.test.js` | **47/47 PASS** |
| Dependencias externas (`go.mod` / `ui/go.mod`) | `0` / `0` (stdlib puro) |
| Imports reales de `click2read/` en `*.go` | `0` (la única coincidencia textual está en el guard AST negativo de `ui/bridge/client_test.go:38`) |
| Violaciones BA-3 (`click2read/internal` en `ui/`) | `0` |
| Directorios de publicación presentes | `0` (`templates/`, `skills/`, `internal/{provider,vps,scaffold,mcp,server,release,supervisor,cloudflare,dns,autostart}`, `packs/web-studio@0.22.5`, `scripts/ci-vps-ssh-e2e.sh` eliminados) |
| Packs opcionales incluidos (`packs/`) | `7` (`audio-studio@7.8.11`, `code-studio@6.0.1`, `collab-yjs@13.6.20`, `diagram-studio@11.4.1`, `media-studio@0.12.10`, `ocr-studio@5.1.1`, `office-wasm@1.1.0`) — `97.81 MiB` |
| Librerías vendored (`ui/app/frontend/vendor/`) | `8.8 MiB` (`15` librerías offline) |
| Carpeta `prompts/` | Ausente |

## Checklist de aceptación (15/15)

- [x] Los dos repositorios existen y tienen identidad independiente (`Click2Read` y `Click2Read-repo`, origen intacto).
- [x] Cada aplicación tiene su propio entrypoint (`./cmd/click2read`, `ui/cmd/click2read-ui`).
- [x] No hay importaciones internas entre `Click2Read` y `Click2Read` (`0` imports cruzados).
- [x] Ambos motores Go compilan independientemente (`go build ./...`, `go vet ./...`, stdlib puro).
- [x] Ambos frontends tienen sus propios puntos de entrada (`ui/app/frontend/index.html` + `read-app.js`).
- [x] `Click2Read` publica sin depender de los viewers de `Click2Read` (verificado en `Click2Read-repo`).
- [x] `Click2Read` lee sin depender del stack de publicación de `Click2Read` (sin `provider`, `vps`, `cloudflare`, `dns`, `server`, `release`, `supervisor`, `scaffold`, `templates`, `skills`, `mcp`, `web-studio`).
- [x] Android está integrado y alineado con `Click2Read` (`app.click2read.android`, `libclick2read.so`, `manifest.test.js` y sync de 60 archivos en verde).
- [x] CLI y binarios están separados (`click2read`, aliases `click2read`/`click2read`, `click2read-{ui,setup,uninstall}`).
- [x] CI/CD y releases son independientes (`.goreleaser.yaml`, `.github/workflows/ci.yml`, `.github/workflows/release.yml` sin `vps-ssh-e2e`).
- [x] La migración de estado está probada (`internal/state/migrate_test.go`, migración selectiva de `explorer-meta/` y 7 packs hacia `%APPDATA%\click2read` / `~/.click2read`).
- [x] Las credenciales y los datos históricos se preservan (`internal/secrets` con prefijo `click2read:`, migración selectiva no destructiva).
- [x] Los controles de seguridad originales se mantienen (loopback `127.0.0.1`, BA-3, tokens constantes, `internal/scanner`, `internal/authutil`, `0600`, `0` CDN, `security_table_test.go` en verde).
- [x] La documentación y los README cuentan historias diferentes (`README.md`, `README.es.md`, `NOTICE`, `AGENTS.md`, `docs/migration/*`).
- [x] Las pruebas de regresión y aislamiento pasan (motor, UI, JS, Android manifest, catálogo y lint).

## Pase de identidad visual, UI, instalador y builds cruzados

- **Ícono propio:** `assets/click2read/` (pez de vidrio azul; `ui/app/frontend/icon-256.png` SHA-256 `F94203DB4D04E8596FE37FD473AA701B6E633BB49FE51080D73C82C60B65C610`), con `scripts/gen-win-resources.go` apuntando a `ui/cmd/click2read-*` y manifiesto Win32 `dev.click2read.desktop`.
- **Paleta visual:** `Aero Zafiro` de lectura (`--blue: #1b63b8`, `--navy: #102e52`, `--panel: rgba(252, 254, 255, 0.96)`), sincronizada a `mobile/www/shared/` (`60` archivos).
- **UI y metadatos limpios:** `click2read-shell.js` sin vistas ni acciones de `Click2Read` (`designs`, `builder`, `editor`, `publish`; `Ctrl+K` enfoca la búsqueda; `7` suites en el Centro de Packs), `manifest.webmanifest` (`Click2Read`), `i18n/es.json` (`appTitle: Click2Read`), `AppClass: "Click2Read"` y candidatos de motor limitados a `click2read`/`click2read`/`click2read`.
- **Instalador aislado:** `ui/installer/server.go`, `payload.go` y `os_{windows,linux,darwin}.go` actualizados a `Click2Read`, sin bloque de publicación web (`cloudflared`/skills), sin tocar jamás procesos, accesos directos ni datos de `Click2Read`.
- **Compilación cruzada verificada (motor + `ui/`):** `windows/amd64` OK, `linux/amd64` OK, `darwin/arm64` OK (tras corregir `internal/secrets/backend_darwin.go`).

## Notas de entorno

- En Windows local (`CGO_ENABLED=0`) los tests corren con `go test -count=1 ./...`. La verificación `-race` está configurada en Linux dentro de `.github/workflows/ci.yml`.
- La compilación nativa del APK Android (`libclick2read.so`) requiere Android NDK/SDK/Gradle (configurado en `.github/workflows/ci.yml` y `release.yml`, y `scripts/build-android-apk.{sh,ps1}`).
- No se ejecutó `git push`. Para publicar cuando el usuario lo apruebe explícitamente:

```bash
git remote add origin https://github.com/UzielJP/Click2Read.git
git push -u origin main
```
