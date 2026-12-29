# AGENTS.md — Click2Read

Instrucciones para agentes que trabajen en **Click2Read**.

## Identidad del producto
- Click2Read es el **explorador universal offline-first y lector de archivos locales** (PC + Android).
- **NO** agregar publicación de sitios web, proveedores cloud, VPS/Caddy, plantillas web ni editor visual de páginas (eso vive en **Click2Read**).

## Reglas técnicas
- Go stdlib únicamente en `go.mod` (`click2read`) y `ui/go.mod` (`click2read-ui`).
- **BA-3:** `ui/` jamás importa `click2read/internal/*`.
- Todo servidor escucha exclusivamente en `127.0.0.1` con token en tiempo constante y bloqueo de `Host`/`Origin` no loopback.
- Sin telemetría, sin CDN, sin IA integrada.
- Los 7 packs en `packs/` arrancan apagados por defecto (`enabled: false`, `0 MB` RAM) y verificados con Ed25519 + SHA-256.
- Cerrar hitos con `gofmt -l .` vacío, `go vet ./...`, `go test ./...` (raíz y `ui/`), `node scripts/gen-formats.mjs --check`, `node mobile/scripts/sync-shared-web.js --check`, `node scripts/lint-js.mjs` y `node --test`.
