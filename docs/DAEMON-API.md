# API HTTP local del motor

El motor escucha en el puerto efímero de `127.0.0.1` que figura en `<estado>/daemon.json`. El mismo archivo contiene el token privado de la sesión.

## Acceso

Las solicitudes a la API deben enviar `X-Click2Read-Token` o `Authorization: Bearer <token>`. Un token inválido devuelve 401. Los encabezados `Host` y `Origin` se restringen a loopback y devuelven 403 cuando se rechazan. Los recursos del visor que se sirven desde `/shared/vendor/` y el icono admiten lecturas sin token. El streaming y la carga de packs también disponen de cookies acotadas a sus rutas de lectura.

## Rutas principales

| Ruta | Uso |
| --- | --- |
| `GET /health` | Comprueba que el motor está activo. |
| `GET /version` | Devuelve `version`, `apiVersion` y `schemaVersion`. La versión de la API es 2 y el esquema JSON sigue en 1. Escritorio usa `apiVersion` para reconocer un motor compatible. |
| `GET /logs` | Lee los eventos del motor. |
| `POST /shutdown` | Detiene el motor local. |
| `GET /explorer/list`, `/explorer/search`, `/explorer/stat` | Lista, busca e inspecciona rutas locales. |
| `GET /explorer/file` | Lee archivos, incluidas solicitudes de rango para medios compatibles. |
| `POST /explorer/mkdir`, `/explorer/copy`, `/explorer/move`, `/explorer/rename`, `/explorer/trash` | Ejecuta operaciones sobre archivos y carpetas. |
| `/explorer/history`, `/explorer/archive/*`, `/explorer/tools/*` | Rutas de historial, archivos comprimidos y herramientas. |
| `/packs/*` | Consulta el catálogo y administra packs opcionales verificados. |

La distribución estándar registra las rutas locales del explorador y sus visores. Las rutas experimentales de colaboración se habilitan únicamente en pruebas del motor. Podés comprobar el arranque desde la terminal con `click2read status --json`.
