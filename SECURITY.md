# Política de seguridad (Security Policy)

## Modelo de seguridad de Click2Read (alias `click2read` / `click2read` / `click2read`)

- **Solo loopback:** tanto el servidor estático por sitio como la API local del demonio, la interfaz de escritorio y el origen aislado de vista previa del Editor visual escuchan exclusivamente en `127.0.0.1` (nunca en `0.0.0.0`).
- **Autenticación local con tokens acotados:** la API del demonio exige un token aleatorio por sesión almacenado en `daemon.json` (`0600` en POSIX y DACL NTFS exclusiva del usuario vía `icacls` en Windows). Las cookies de streaming (`click2read_media_tok`) y de packs (`click2read_pack_tok`) usan sub-tokens HMAC-SHA256 acotados a lectura `GET`/`HEAD` (`click2read-media-v1`, `click2read-pack-v1`), verifican `Origin`/`Sec-Fetch-Site` y devuelven `401` en endpoints administrativos o de escritura.
- **Aislamiento de contenido activo (default-deny):** todo archivo que no sea estrictamente pasivo (`.html`, `.svg`, `.xml`, `.xhtml`, `.xht`, `.xsl`, `.xslt`, `.mhtml`, `.swf`, `.gpx`) se sirve con `Content-Security-Policy: sandbox` tanto en el demonio como en sesiones de archivo suelto y salas compartidas. Las vistas previas `.docx` se montan dentro de `<iframe sandbox="">` con `srcdoc`, y el Editor visual usa un puerto efímero aislado con `postMessage` fijado a origen exacto.
- **Packs Ed25519 y cero CDN:** la clave pública de fábrica (`DefaultFactoryPublicKeyBase64`) está embebida en el binario; el cliente HTTP por defecto exige `https://` y bloquea IPs privadas, loopback, link-local/metadata y CGNAT (anti-SSRF). Tanto `/packs/serve/` como `/explorer/packs/file` exigen firma Ed25519, estado habilitado, no revocación y CSP estricta.
- **Aislamiento WebView en Android:** los enlaces externos se abren en el navegador del sistema (`Intent.ACTION_VIEW`), nunca dentro de la WebView privilegiada; `allowBackup="false"`, bloqueo de `file://` hacia directorios privados/`/proc/`, límite de 15 min de caché temporal y limpieza de cookies al detener el motor.
- **Confirmación explícita y fail-closed:** revisar una publicación (`publish` sin `--yes` o `publish_site` con `confirm: false`) prepara la release en `pending/` sin modificar lo publicado. Las salas compartidas fallan cerradas si el escáner de secretos falla o se trunca.
- **Exclusiones y escáner ampliado:** se excluyen `.git`, `node_modules`, `.env*`, `.click2read*`, `.click2read*`, dotfiles y symlinks; el escáner de secretos decodifica UTF-16 BOM, bloquea extensiones sensibles (`.pfx`, `.p12`, `.kdbx`, `.jks`, `.ppk`, `.pem`, `.key`), detecta URIs de bases de datos con credenciales, claves `sk-ant-` y PuTTY, redactando los valores como `[OCULTO]`.
- **Protección de credenciales y túneles:** los tokens de túneles `named` se pasan mediante archivo temporal `0600` (`--token-file`). En modo multiusuario se desactiva el fallback a la contraseña compartida legada; las cookies de sesión fuerzan `Secure` en todos los modos de túnel público HTTPS; las respuestas de cuentas revocadas igualan costo PBKDF2 y devuelven mensaje genérico.

## Cómo reportar una vulnerabilidad

Si encontrás una vulnerabilidad de seguridad en `click2read`:

1. **No abras un issue público** con detalles explotables.
2. Reportala de forma privada mediante **GitHub Security Advisories** en el repositorio oficial (`https://github.com/UzielJP/click2read/security/advisories/new`).
3. Incluí pasos claros para reproducirla, versión afectada, sistema operativo y el impacto estimado.

Revisaremos el reporte a la mayor brevedad posible (teniendo en cuenta que se trata de un proyecto open source mantenido sin garantía ni SLA comercial).
