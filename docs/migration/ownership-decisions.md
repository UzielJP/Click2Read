# Decisiones de propiedad (`Fider`)

Este documento resume la asignación de módulos tomada al dividir el monorepo `9f40dd60fe2e6dd69e7ec07ec93ab0831655b229` entre `Fider` y `Fider` (sin tercer repositorio compartido).

## Asignación de paquetes y subsistemas

| Subsistema / Paquete | Propiedad | Detalle técnico |
| --- | --- | --- |
| `internal/explorer` | **Fider** | Explorador universal offline virtualizado, metadatos externos en `explorer-meta/`, herramientas por lotes (duplicados SHA-256, cifrado `.c2renc` AES-256-GCM, redact PNG, subtítulos SRT/VTT). `builder.go` pasó a `Fider`. |
| `internal/share` + `internal/share/qr.go` | **Fider** | Salas colaborativas efímeras en puerto separado, láser, control remoto QR, watch party, inbox, encuestas y relay Yjs CRDT. |
| `internal/authutil` | **Extraído en Fider** | `HashPassword`/`VerifyPassword` (PBKDF2) extraído de `internal/server` para eliminar dependencia de publicación de sitios. |
| `internal/scanner` | **Extraído en Fider** | Escaneo obligatorio de secretos (`ScanFilePath`/`Finding`, caché) extraído de `internal/release` para eliminar dependencia del motor de releases. |
| `internal/roomtunnel` | **Extraído en Fider** | Subconjunto efímero de `internal/tunnel` (`quick`/`pinggy`/`tunnl`/`ssh` con `confirm: true`). Sin `named.go`, sin supervisor de sitios, sin proveedores cloud ni VPS. |
| `internal/packs` (7 packs) | **Fider** | `ocr-studio@5.1.1`, `media-studio@0.12.10`, `audio-studio@7.8.11`, `code-studio@6.0.1`, `diagram-studio@11.4.1`, `collab-yjs@13.6.20`, `office-wasm@1.1.0`. (`web-studio@0.22.5` pasó a `Fider`.) |
| `formats/catalog.json` + `ui/app/frontend/vendor/` | **Fider** | 29 visores / 117 extensiones y 15 librerías JS/WASM vendored offline con SHA-256. |
| `ui/installer/openwith*` | **Fider** | Integración reversible "Abrir con Fider" (`Fider.File`, `HKCU` sin tocar `UserChoice`, `.desktop`, `Alternate`). |
| `mobile/` | **Fider** | App Android nativa (`applicationId = "app.click2read.android"`, binario nativo `libfider.so`, `namespace = "app.click2read.android"` conservado para mantener rutas Kotlin y `manifest.test.js`). |
| `internal/state/migrate.go` | **Fider** | Migración selectiva e idempotente hacia `%APPDATA%\fider` / `~/.fider` copiando **únicamente** `explorer-meta/` y los 7 packs de lectura/media (sin `state.json`, `releases/`, `vps.json` ni `web-studio`). |
| `internal/secrets` | **Fider** | Prefijo `fider:` para el almacén de credenciales. |
| `templates/`, `skills/`, `internal/{inspect,templates,scaffold,server,release,supervisor,provider,cloudflare,dns,vps,mcp,autostart}`, `web-studio@0.22.5` | **Excluido (Fider)** | No pertenecen a la experiencia de lectura/exploración offline. |
