# Línea base del repositorio fuente (`source-baseline.md`)

- **Repositorio origen congelado (archivo histórico):** `https://github.com/UzielJP/Click2Read.git` (anteriormente `https://github.com/UzielJP/Click2Read.git`)
- **Commit base (HEAD):** `9f40dd60fe2e6dd69e7ec07ec93ab0831655b229`
- **Respaldo previo:** `Click2Read-9f40dd6.bundle` y `Click2Read-pre-orphan-2fea336.bundle` (extracción sin alterar el repositorio origen ni copiar `prompts/`).
- **Historia Git de este repositorio:** inicia con un commit raíz limpio (`--orphan`) para no duplicar los 130 commits históricos de `Click2Read` ni falsos positivos de escaneo de secretos en fixtures de tests antiguos.
- **Destino de este repositorio:** `https://github.com/UzielJP/Click2Read` (`module click2read` / `module click2read-ui`).
- **Principios heredados e intactos:**
  - Motor y UI 100 % Go stdlib (sin dependencias externas en `go.mod` ni `ui/go.mod`).
  - Separación estricta BA-3 (`ui/` no importa `click2read/internal/*`).
  - Todo servidor escucha exclusivamente en `127.0.0.1` (anti-DNS-rebinding `Host`/`Origin`, tokens en tiempo constante, archivos sensibles `0600`).
  - Cero telemetría, cero CDN, cero tokens de suscripción de IA.
  - Carpeta `prompts/` excluida completamente.
