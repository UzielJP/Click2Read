# Contrato JSON de la CLI

Los comandos con salida estructurada incluyen `schemaVersion: 1`. Este número identifica el formato JSON de los comandos y es independiente de la versión de la API del motor.

| Comando | Datos principales |
| --- | --- |
| `fider version --json` | `product` y `version`. |
| `fider status --json` | `running: true` cuando el motor responde. Lo inicia si hace falta y usa `daemon_unavailable` si no logra conectarse. |
| `fider doctor --json` | `checks` con `name`, `status` y `detail`, más un resultado general `ok`. Revisa la escucha en loopback y el acceso al directorio de estado. |
| `fider explore <subcomando> --json` | Resultado de la operación local. Consultá `fider explore --help` para ver subcomandos y argumentos. |

Cuando la CLI devuelve un error estructurado, incluye `error.code` y `error.message`.

```json
{"schemaVersion":1,"error":{"code":"unknown_command","message":"fider: comando desconocido \"ejemplo\""}}
```

Los códigos de salida son `0` para éxito, `1` para error y `2` para una operación que requiere confirmación.

## Progreso

`fider doctor --json-stream` emite un objeto compacto por línea con `schemaVersion`, `step`, `status` y `message`.
