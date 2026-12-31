# Click2Read para Android

La aplicación Android principal está en `android-app/`. Usa Kotlin, WebView y el motor Go local empaquetado para arm64-v8a. Soporta Android 8 (API 26) en adelante y apunta a API 36.

- **Abrir un archivo** inicia el selector de Android y entrega la URI seleccionada al visor de solo lectura. Cancelar conserva la pantalla. También se puede abrir un archivo desde otra app con «Abrir con Click2Read».
- **Explorar todo el dispositivo** explica el acceso antes de enviar a Ajustes. En Android 11 o superior usa el acceso a todos los archivos. Android 8–10 usa el permiso de lectura para el explorador. Los cambios de permiso se aplican al volver a la app.
- **Recientes y accesibilidad** están disponibles desde la navegación inferior. El explorador permite ajustar la letra y el tema desde Más. En los visores con varios archivos, las flechas quedan al pie para poder navegar también con teclado o lector de pantalla.

## Compilar

Usá Go 1.27+, Node.js, JDK 17+, Gradle 8.13, plataforma Android 36, Build Tools 35.0.0 y NDK 28.2.13676358. Configurá `ANDROID_HOME` y ejecutá desde la raíz del repositorio.

| Artefacto | Windows | Linux y macOS |
| --- | --- | --- |
| APK de depuración | `.\scripts\build-android-apk.ps1` | `bash scripts/build-android-apk.sh --debug` |
| AAB sin firma para validación | `.\scripts\build-android-apk.ps1 -Mode Bundle` | `bash scripts/build-android-apk.sh --bundle` |
| AAB firmado para Play | `.\scripts\build-android-apk.ps1 -Mode SignedBundle` | `bash scripts/build-android-apk.sh --signed-bundle` |

Los artefactos y sus checksums quedan en `dist/`. Los scripts comprueban la alineación de 16 KB de los segmentos del motor y la presencia del motor, las dos pantallas y el arte de bienvenida. CI construye el APK de depuración y el AAB sin firma en cada cambio.

Antes de firmar, definí `CLICK2READ_VERSION_NAME` y `CLICK2READ_VERSION_CODE` si necesitás apartarte de los valores iniciales 1.0.0 y 1. Play exige un código superior al de las versiones ya cargadas. La firma necesita estas variables de entorno, que deben configurarse en el entorno de ejecución y mantenerse fuera del repositorio.

- `CLICK2READ_KEYSTORE` con la ruta absoluta al almacén de la clave de carga.
- `CLICK2READ_STORE_PASSWORD`, `CLICK2READ_KEY_ALIAS` y `CLICK2READ_KEY_PASSWORD`.

El modo firmado deja `dist/Click2Read-android-arm64-release.aab`. Antes de subirlo, generá e instalá los APK desde ese AAB y verificá el arranque del motor con páginas de 16 KB. Probá permisos concedidos, denegados y revocados, cancelación del selector, navegación con Atrás, TalkBack, teclado y ambas Activities con barras de gestos y de tres botones. Completá en Play Console la ficha, el enlace público a la política de privacidad, Seguridad de los datos y la declaración de acceso a todos los archivos para el explorador completo.

El directorio `ios/` conserva las adiciones al Info.plist del prototipo iOS. La compilación Android usa `android-app/`.

[Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756) · [Páginas de 16 KB](https://developer.android.com/guide/practices/page-sizes) · [Declaración de acceso a todos los archivos](https://support.google.com/googleplay/android-developer/answer/10467955).
