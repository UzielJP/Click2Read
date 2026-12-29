# Decisiones de propiedad (`Click2Read`)

Este documento resume la asignación de módulos tomada al dividir el monorepo `9f40dd60fe2e6dd69e7ec07ec93ab0831655b229` entre `Click2Read` y `Click2Site` (sin tercer repositorio compartido).

## Asignación de paquetes y subsistemas

| Subsistema / Paquete | Propiedad | Detalle técnico |
| --- | --- | --- |
| `internal/explorer` | **Click2Read** | Explorador universal offline virtualizado, metadatos externos en `explorer-meta/`, herramientas por lotes (duplicados SHA-256, cifrado `.suisoenc` AES-256-GCM, redact PNG, subtítulos SRT/VTT). `builder.go` pasó a `Click2Site`. |
| `internal/share` + `internal/share/qr.go` | **Click2Read** | Salas colaborativas efímeras en puerto separado, láser, control remoto QR, watch party, inbox, encuestas y relay Yjs CRDT. |
| `internal/authutil` | **Extraído en Click2Read** | `HashPassword`/`VerifyPassword` (PBKDF2) extraído de `internal/server` para eliminar dependencia de publicación de sitios. |
| `internal/scanner` | **Extraído en Click2Read** | Escaneo obligatorio de secretos (`ScanFilePath`/`Finding`, caché) extraído de `internal/release` para eliminar dependencia del motor de releases. |
| `internal/roomtunnel` | **Extraído en Click2Read** | Subconjunto efímero de `internal/tunnel` (`quick`/`pinggy`/`tunnl`/`ssh` con `confirm: true`). Sin `named.go`, sin supervisor de sitios, sin proveedores cloud ni VPS. |
| `internal/packs` (7 packs) | **Click2Read** | `ocr-studio@5.1.1`, `media-studio@0.12.10`, `audio-studio@7.8.11`, `code-studio@6.0.1`, `diagram-studio@11.4.1`, `collab-yjs@13.6.20`, `office-wasm@1.1.0`. (`web-studio@0.22.5` pasó a `Click2Site`.) |
| `formats/catalog.json` + `ui/app/frontend/vendor/` | **Click2Read** | 29 visores / 117 extensiones y 15 librerías JS/WASM vendored offline con SHA-256. |
| `ui/installer/openwith*` | **Click2Read** | Integración reversible "Abrir con Click2Read" (`Click2Read.File`, `HKCU` sin tocar `UserChoice`, `.desktop`, `Alternate`). |
| `mobile/` | **Click2Read** | App Android nativa (`applicationId = "app.click2read.android"`, binario nativo `libclick2read.so`, `namespace = "app.fischglas.android"` conservado para mantener rutas Kotlin y `manifest.test.js`). |
| `internal/state/migrate.go` | **Click2Read** | Migración selectiva e idempotente hacia `%APPDATA%\click2read` / `~/.click2read` copiando **únicamente** `explorer-meta/` y los 7 packs de lectura/media (sin `state.json`, `releases/`, `vps.json` ni `web-studio`). |
| `internal/secrets` | **Click2Read** | Prefijo `click2read:` para el almacén de credenciales. |
| `templates/`, `skills/`, `internal/{inspect,templates,scaffold,server,release,supervisor,provider,cloudflare,dns,vps,mcp,autostart}`, `web-studio@0.22.5` | **Excluido (Click2Site)** | No pertenecen a la experiencia de lectura/exploración offline. |
