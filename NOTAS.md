# NOTAS.md — Registro de decisiones, conflictos entre fuentes e inventario de migración

Este archivo concentra las notas técnicas y decisiones conservadoras tomadas al avanzar de **Click2Read** hacia **Click2Read** respetando la jerarquía de fuentes:

1. `plan-de-accion-click2read.md` (Plan de acción Click2Read, 14 dic 2026) — **fuente de verdad**.
2. `guiaDelProyecto.txt` — guía principal de visión.
3. Plan Pecera — solo consulta puntual de criterios `PEC-xxx` y límites técnicos (no se usa su vocabulario ni su nombre "Pecera", ni PWA en lugar de Android nativo/Capacitor).
4. `AGENTS.md` — reglas de ingeniería vigentes (Go solo stdlib, `127.0.0.1`, sin telemetría, sin IA en el producto, nada se publica sin confirmación).

---

## Conflictos entre fuentes resueltos

1. **Estabilidad de `internal/tunnel` (`PEC-002`) vs carreras en `server` y `daemon` (`H0-03` / B3, B4, B6):**
   - El Plan Pecera reportaba fallos en `TestQuickURLAndReady` y `TestQuickFallbackToHTTP2`. En Windows (`go1.27.3`), `go test -count=20 ./internal/tunnel` pasó **20/20** sin reproducir falla.
   - En cambio, `go test -race` sí reprodujo las carreras **B3** (`internal/server`: `s.ln`) y **B4** (`internal/daemon`: `d.port`) documentadas en `plan-de-accion-click2read.md`. Siguiendo Fuente #1, se corrigieron B3/B4 (verificadas 20× con `-race`) y se agregó `-race` al CI en `.github/workflows/ci.yml` (`H0-04` / B6).
2. **Mínimo de contraseña (`FG-002` / `H0-02` / B2):**
   - Además de `internal/server/auth.go`, se detectó el mínimo de 4 caracteres en `internal/vps/bcrypt.go` y en la etiqueta de `ui/app/frontend/index.html`. Se subió a 8 caracteres al crear en los tres puntos, manteniendo compatibilidad total al verificar contraseñas existentes (PBKDF2 100k con rehash automático a 600k al iniciar sesión y hashes bcrypt existentes).
3. **Retiro de MCP:**
   - Fuente #1 (sección 8) deja MCP mientras no frene cambios del motor; el prompt de ejecución pide dejar un commit aparte no mergeado. Se aplicó la opción conservadora: `main` conserva MCP intacto y la rama **`chore/remove-mcp`** contiene el retiro limpio listo para decidir.
4. **Orden de Android e iPhone (`H6` y `H8-03`) vs PWA (Plan Pecera):**
   - Gana Fuente #1: se descarta PWA como sustituto; la capa web desacopla la interfaz `FileAdapter` (`list/read/stat/save/search/trash`) para reutilizar los mismos visores en PC (Go HTTP) y móvil (Capacitor Android/iOS). En el orden oficial de hitos, **Android (`H6`)** va tras estabilizar el explorador, los visores y compartir (`H1–H4/H5`), e **iPhone (`H8-03`)** en H8 por las restricciones de sandbox de iOS (`Files`/document picker).
5. **Librerías JS de terceros (H5 documentos avanzados, OCR, ffmpeg.wasm, Capacitor npm):**
   - Por regla de no descargar ni introducir dependencias externas sin autorización explícita ni tocar internet, se implementó lectura y edición básica OOXML (`.xlsx`, `.docx`, `.pptx`) en Go stdlib + JS propio modificando únicamente los XML correspondientes y copiando intacto el resto del ZIP (Guía G), y se preparó la estructura `mobile/` de Capacitor sin descargar paquetes de red.
6. **Licencia y atribuciones (`H0-07`):**
   - `LICENSE` (Apache-2.0) y `NOTICE` se conservan intactos; todo el código nuevo usa exclusivamente stdlib de Go y APIs estándar del navegador sin dependencias externas.

---

## Inventario para futuro renombre seguro (Base Click2Read — sin renombrar aún)

> **Regla:** No hacer reemplazo global. Hay claves en llavero del SO, variables de entorno, carpetas de estado (`~/.click2read`, `%APPDATA%\click2read`), archivos de configuración (`.click2read.json`) y alias CLI que deben migrarse con compatibilidad dual (igual que `state.MigrateLegacyDir` hizo desde `click2read`).

### Apariciones de `click2read` (auditoría real en repo, excluyendo `.git/` y `dist/`)

| Ubicación | Menciones | Qué revisar al renombrar |
|---|---:|---|
| `internal/` | 449 | Módulo `go.mod`, estado (`CLICK2READ_DIR`, `~/.click2read`), headers (`X-Click2Read-Token`), llavero (`internal/secrets`), mensajes CLI, autostart |
| `ui/` | 134 | Módulo `ui/go.mod`, binarios `click2read-ui`/`-setup`/`-uninstall`, registro Windows `HKCU\...\Uninstall\Click2Read`, textos y títulos |
| `scripts/` | 108 | Scripts de build/empaquetado 3 SO y pruebas E2E |
| `skills/` | 41 | `skills/click2read-publish/` y `skills/click2read-make-page/` |
| `README.md` / `README.es.md` | 75 | Documentación pública y comandos |
| `docs/` | 28 | Guías y contratos (`CLI-JSON.md`, `DAEMON-API.md`, `PROGRESS.md`, etc.) |
| `install.ps1` / `install.sh` / `.goreleaser.yaml` | 61 | URLs de release, nombres de binarios y checksums |
| `cmd/` / `templates/` / `CITATION.cff` / `AGENTS.md` / `go.mod` | 18 | Entrypoints (`cmd/click2read` mantener como alias), metadatos |

### Restos heredados de `click2read` (`B7`, auditoría real)

| Ubicación | Menciones | Notas |
|---|---:|---|
| `internal/` | 195 | Compatibilidad intencional: `.click2read.json`, `CLICK2READ_DIR`, `X-Click2Read-Token`, migración de llavero y `state.MigrateLegacyDir` |
| `docs/` | 112 | Referencias históricas en `PROGRESS.md`, `DECISIONS.md`, `PLAN-INSTALADOR-DESKTOP-AERO.md` |
| `templates/` | 109 | Prefijos CSS/JS `p2s` / `window.P2S` y `.click2read.json` (no romper sitios existentes) |
| `ui/` | 39 | Compatibilidad legacy en puente/instalador |
| `cmd/`, `skills/`, legales (`NOTICE`, `SECURITY.md`, `PRIVACY.md`, etc.), scripts, instaladores | 36 | `cmd/click2read` (alias deprecado), avisos legales Apache-2.0 (`NOTICE` debe conservar atribución original) |

### Plan de migración cuando se confirme el nombre definitivo
1. Verificar marca y dominio.
2. Cambiar primero textos visibles, ícono y documentación (sin tocar claves de llavero ni rutas internas en el primer paso).
3. Mantener `click2read` como alias del comando durante al menos dos versiones.
4. Extender `state.MigrateLegacyDir` y `secrets` con fallback dual (`click2read` → `click2read` → `click2read`) para no perder sitios, releases ni credenciales.
