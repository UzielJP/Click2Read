# Descargas de Fider

La página estática se empaqueta aparte de la aplicación. Los instaladores se incluyen solo en el resultado, fuera de Git. No hay servicios de terceros en tiempo de ejecución.

## GitHub Pages

1. Subí los commits a la rama `main`.
2. En **Settings → Pages → Build and deployment → Source**, elegí **GitHub Actions**.
3. En **Actions → CI → Run workflow**, seleccioná `main` y marcá **Publicar la web y los instaladores de prueba en GitHub Pages**.
4. Cuando terminen las pruebas y la compilación, abrí la URL que devuelve el trabajo `download-page`. La dirección prevista es https://uzieljp.github.io/Fider/.

Cada publicación empaqueta los instaladores del mismo flujo de CI. Un push común no reemplaza las descargas públicas. Repetí el paso 3 para actualizar el sitio.

El APK de CI es de depuración. La firma puede variar al cambiar de runner, por lo que Android puede rechazar una actualización sobre una instalación anterior. Antes de ofrecer actualizaciones estables, reemplazá el APK de prueba por uno de producción con firma persistente y actualizá el aviso de beta.

## Prueba local

Desde la raíz del repositorio, colocá en `dist/` los archivos `Fider-setup-windows-amd64.exe`, `Fider-setup-linux-amd64` y `Fider-android-arm64-prueba-desde-aab.apk`. Ejecutá `node marketing/site/build.mjs` y abrí `dist/site/index.html`. Para otro APK, pasá su nombre dentro de dist como primer argumento.

El directorio completo `dist/site` contiene las imágenes, la presentación, los tres instaladores y sus sumas SHA-256. La compilación se interrumpe si falta un archivo o si su cabecera es incorrecta. Al cambiar el video de presentación, actualizá también la copia optimizada `demo.mp4`.
