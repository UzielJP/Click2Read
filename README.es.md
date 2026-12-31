# Fider · Files and Reader

[English](README.md) · **Español**

Explorador de archivos y lector sin conexión para Android y Windows. Navegá por carpetas, abrí archivos de más de 130 extensiones y hacé cambios rápidos en código. Desarrollado con Go y Kotlin, sin telemetría.

¿Guardaste una presentación y no te acordás dónde? Elegí **Docs → PowerPoint** para acotar la búsqueda. Abrí las diapositivas, ampliá una figura y volvé a la lista desde el mismo visor.

<p align="center">
  <img src="docs/fider-android-filtros.png" width="29%" alt="Filtros en Android">
  <img src="docs/fider-windows-dia.png" width="67%" alt="Explorador de Windows">
</p>

## Qué podés hacer

- **Explorar**. Buscá en una carpeta o en el dispositivo, filtrá por formato y volvé a tus favoritos y recientes.
- **Leer**. Consultá PDF, EPUB, cómics, documentos, planillas y presentaciones. También podés abrir fotos, audio, video, archivos comprimidos, Markdown y bases SQLite.
- **Organizar**. Copiá, mové o renombrá archivos, buscá duplicados y recuperá elementos de la papelera de Fider.
- **Editar código**. Abrí un archivo compatible desde su carpeta. La edición rápida admite texto UTF-8 de hasta 1 MiB y guarda una copia de respaldo.

El [catálogo de formatos](formats/catalog.json) incluye 30 visores y 139 extensiones. La reproducción depende de los códecs disponibles. Algunos documentos de Office antiguos requieren LibreOffice instalado en la PC.

## Idioma y privacidad

Elegí **Español** o **English** en **Más → Configuración** en Android o **Ajustes → Aspecto y accesibilidad** en Windows. El cambio recarga la interfaz y se guarda en el dispositivo.

En Android podés abrir un archivo con el selector del sistema. Para explorar todo el almacenamiento compartido necesitás conceder acceso adicional. Podés revocarlo en los ajustes de Android. El visor puede crear una copia temporal del archivo elegido.

El motor de Go escucha en `127.0.0.1`. Los visores se cargan desde recursos locales, sin CDN ni telemetría. La comprobación manual de actualizaciones requiere conexión.

## Ejecutar desde el código fuente

Usá Go 1.27 y Node.js. Desde la raíz del repositorio, en PowerShell para Windows

```powershell
go build -o fider.exe ./cmd/fider
Set-Location ui
go run ./cmd/fider-ui -engine "$PWD\..\fider.exe"
```

La [app Android](mobile/android-app/) integra el motor de Go con Kotlin. Si modificás la interfaz compartida, ejecutá desde la raíz

```sh
node mobile/scripts/sync-shared-web.js
```

## Verificación

```sh
gofmt -l .
go vet ./...
go test ./...
go -C ui vet ./...
go -C ui test ./...
node scripts/gen-formats.mjs --check
node mobile/scripts/sync-shared-web.js --check
node scripts/lint-js.mjs
node --test
```

[Apache-2.0](LICENSE) · [Origen del proyecto](docs/migration/PROVENANCE.md)
