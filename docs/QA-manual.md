# Checklist de QA Manual — Click2Read (PC y Teléfono)

Este documento reúne **todo lo que no puede verificarse automáticamente en modo offline** (interacción visual real en escritorio, instaladores en SO limpios y pruebas en teléfonos físicos Android/iPhone). Cada prueba marca explícitamente cómo ejecutarla y qué resultado exige.

---

## 1. Registro de Ítems "No Verificados" Offline (Estado Actual)

| Área | Ítem no verificado | Motivo | Cuándo se verifica |
|---|---|---|---|
| **UI de escritorio** | Lectores con documentos reales, escalas de pantalla, Narrador y operaciones de recuperación interrumpidas | La prueba automatizada del candidato cubre un conjunto acotado de archivos de ejemplo | Prueba manual en §2 |
| **Instaladores 3 SO** | Instalación limpia y desinstalación en Windows (SmartScreen / `HKCU`), Linux y macOS (`Click2Read.app` / Gatekeeper) | Requiere máquinas limpias de cada SO | Prueba manual en §6 |
| **Android físico** | APK generado desde el AAB, motor nativo, permisos, TalkBack, carpetas con más de 1.000 fotos, rotación, Atrás y «Abrir con» con `content://` | Requiere SDK/NDK y dispositivos de prueba | Prueba manual en §7 y compilación Android en CI |
| **Paquetes opcionales Paso 9** | Descarga de binarios upstream (`pdf.js` 4.8.69, `SheetJS` 0.20.3, `Tesseract.js` 5.1.1, `ffmpeg.wasm` 0.12.10), cálculo de SHA-256 reales y medición de RAM en Android físico | Trabajo en modo estrictamente offline sin descargas de internet | Al autorizar descarga offline siguiendo `docs/THIRD-PARTY-PACKS.md` §3 |
| **iPhone físico (H8-03)** | Compilación Xcode, `Files` / Document Picker, `CFBundleDocumentTypes` y audio en segundo plano | Requiere macOS + Xcode + iPhone físico | Prueba manual en §8 |

---

## 2. QA Manual en PC — Explorador, 21 Visores, Modos y Herramientas

**Preparación:** ejecutar `dist/windows-amd64/click2read-ui.exe` (o `go run ./cmd/click2read-ui` desde `ui/`). Confirmar que:
- [ ] No aparece ninguna ventana negra de consola al abrir la app.
- [ ] El servidor local escucha solo en `127.0.0.1` (verificable con `netstat -ano` / `ss -tlnp`).

### 2.1 Explorador (`H1`)
- [ ] Tocar **Elegir carpeta** en la vista *Explorador*: el selector nativo aparece **por delante** de la ventana de la app.
- [ ] Abrir una carpeta de prueba y comprobar que **no se crea ningún archivo ni dotfile** dentro de ella (`FG-101`).
- [ ] Alternar vista **Lista / Cuadrícula** y navegar subcarpetas con breadcrumbs.
- [ ] Buscar por texto y por extensión en subcarpetas (`FG-103`) y ordenar por nombre, fecha, tamaño y tipo.
- [ ] Crear carpeta, renombrar, copiar y mover; verificar que ante un nombre existente avisa el conflicto sin pisar silenciosamente.
- [ ] Borrar un archivo, abrir **Papelera**, restaurarlo y comprobar que vuelve intacto; luego vaciar papelera.
- [ ] Abrir una carpeta con **1.000+ archivos** y comprobar desplazamiento fluido sin congelar la ventana.

### 2.2 Los 21 Visores y Casos Borde (`H2`, `H5`, `H7`, `H9`)
Probar abrir al menos un archivo real de cada grupo:
- [ ] **Imagen** (`.png`/`.jpg`/`.webp`): zoom, rotación, editor Canvas (guardar genera respaldo en historial), ver metadatos EXIF y limpiar metadatos **sin modificar el original**.
- [ ] **Texto / Markdown / JSON / CSV:** abrir, editar, guardar y comprobar que aparece versión previa en historial y se puede restaurar.
- [ ] **PDF clásico:** se visualiza sin internet; rotar, separar páginas y unir 2 PDFs crean archivos nuevos **sin pisar el original**.
- [ ] **PDF no soportado (encriptado / ObjStm complejo):** muestra mensaje claro sin corromper ni pisar el original.
- [ ] **OOXML (`.xlsx`, `.docx`, `.pptx`):** leer y editar una celda/párrafo/diapositiva; abrir el archivo resultante en LibreOffice/Office y verificar que estilos, imágenes y gráficos originales se conservaron intactos. En `.xlsx` con fórmulas, comprobar que se avisa que no se recalculan y se conservan las fórmulas.
- [ ] **Audio** (`.mp3` con etiquetas ID3 y carátula): muestra título, artista, álbum y portada en la barra persistente; crear/reproducir `.m3u`.
- [ ] **Video** (`.mp4`/`.webm`): reproducción fluida + cargar subtítulos `.srt` y `.vtt` sincronizados.
- [ ] **HTML / SVG aislado:** abrir un `.html` con `<script>alert(1)</script>` y comprobar que **no ejecuta JS ni accede a cookies/token** (`iframe sandbox` + `CSP: sandbox`).
- [ ] **ZIP / TAR / GZ:** listar contenido, extraer a subcarpeta nueva y crear un ZIP nuevo.
- [ ] **APK:** abrir un `.apk` real y comprobar que muestra paquete, versión y permisos decodificados del `AndroidManifest.xml`.
- [ ] **EPUB y CBZ:** avanzar capítulos/páginas, cerrar y volver a abrir verificando que recuerda la última posición.
- [ ] **EML, VCF, ICS, TTF/WOFF2, GPX:** previsualizar cada formato; en `.eml`, extraer un adjunto a la carpeta.
- [ ] **Formato no soportado (`.bin` o `.exe`):** muestra metadatos reales (nombre, tamaño, fecha, tipo) y aviso claro sin intentar ejecutarlo (`FG-104`).

### 2.3 Navegación y accesibilidad

- [ ] Recorrer Explorador, Lectura, Fotos, Audio y Video con teclado. Comprobar que el foco es visible y vuelve al control que abrió cada diálogo.
- [ ] Probar tema Aero y Noche con zoom al 200 %. Los nombres largos conservan espacio y las acciones siguen accesibles.
- [ ] Probar con Narrador una lista vacia, una busqueda sin coincidencias y una operacion de Papelera.
## 4. QA Manual — "Abrir con Click2Read" (Paso 4B)

- [ ] **Windows (instalador `HKCU` + desinstalador):**
  - [ ] En el Paso 3 del instalador, desplegar *Opción «Abrir con Click2Read»* y confirmar que **todos los grupos vienen desactivados por defecto (No)**.
  - [ ] Marcar solo 1 grupo (p. ej. *Imágenes*), instalar sin privilegios de administrador y comprobar en el Paso 5 que el botón **Abrir Configuración › Aplicaciones predeterminadas** abre `ms-settings:defaultapps`.
  - [ ] Clic derecho en un `.png` → *Abrir con* → aparece Click2Read sin haberse vuelto predeterminado.
  - [ ] Al abrirlo, se carga directo en el visor en **modo solo lectura** con aviso y botón explícito *Habilitar edición…*; intentar escapar de la carpeta contenedora es rechazado (`403`).
  - [ ] Abrir un `.exe` con *Abrir con* → muestra solo metadatos (`FG-104`) y jamás lo ejecuta.
  - [ ] Ejecutar `click2read-uninstall.exe` y verificar con `reg query HKCU\Software\Classes\Click2Read.File` y `reg query HKCU\Software\RegisteredApplications` que **no queda ninguna clave huérfana** y que `UserChoice` no fue modificada.
- [ ] **Linux:** instalar `.desktop`, comprobar `Exec="…" %F` y `MimeType=` de los 21 visores, y verificar que aparece en "Abrir con" del gestor de archivos sin cambiar la app predeterminada del usuario.
- [ ] **macOS:** clic derecho → *Abrir con* muestra la app como opción secundaria (`LSHandlerRank=Alternate`) y soporta documentos en sitio (`LSSupportsOpeningDocumentsInPlace`).
- [ ] **Instancia única PC:** con la app abierta, ejecutar `click2read-ui "ruta con espacios/foto.png"`: reutiliza la ventana existente mediante `127.0.0.1` + token sin abrir una segunda instancia.
- [ ] **Android (`content://`):** abrir un `.png`, un `.pdf` y un archivo desconocido desde *Archivos* / *WhatsApp* eligiendo Click2Read; verificar que no solicita `MANAGE_EXTERNAL_STORAGE`, solicita permiso persistente cuando el proveedor lo ofrece y no expone el resto del almacenamiento.

---

## 6. QA Manual — Instaladores Limpios (3 SO)

- [ ] **Windows (`dist/Click2Read-setup-windows-amd64.exe`):** instalar en usuario estándar (sin admin), comprobar acceso directo, entrada en *Aplicaciones instaladas* (`HKCU`) y desinstalación limpia con `click2read-uninstall.exe`.
- [ ] **Linux (`dist/Click2Read-setup-linux-amd64`):** instalar y lanzar desde menú/terminal.
- [ ] **macOS (`dist/Click2Read-app_macos_arm64.tar.gz`):** abrir `Click2Read.app` y verificar funcionamiento.

### 6.1 Candidato para Microsoft Store

- [ ] Probar el instalador Win32 en Windows limpio con usuario estándar. Abrir, actualizar, desinstalar y comprobar que «Abrir con» se registra y se revierte correctamente.
- [ ] Si se distribuye el EXE actual, firmar con Authenticode los ejecutables que se incluyen en el instalador antes de empaquetarlos. Firmar también el instalador final y verificar las firmas y sus sellos de tiempo. Probar `-silent` como parámetro de instalación en Partner Center y proporcionar una URL HTTPS directa y versionada al instalador firmado.
- [ ] Si se adopta MSIX, validar el paquete con Windows App Certification Kit y probar las asociaciones de archivos en ese formato. Microsoft firma el MSIX tras la certificación de la tienda.

[Requisitos de paquetes MSI/EXE](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/app-package-requirements) · [Opciones de firma](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options).

---

## 7. QA Manual — Teléfono Android Físico (tras Pasos 6 y 7)

- [ ] **Arranque en frío y tamaño APK (Paso 6):** anotar tamaño del APK, tiempo hasta primera pantalla y consumo de RAM en dispositivo real.
- [ ] **Primer uso y permisos:** «Abrir un archivo» abre el selector sin pedir acceso global. Cancelar conserva la bienvenida. «Explorar todo el dispositivo» explica el permiso antes de abrir Ajustes. Denegarlo o revocarlo vuelve a dejar disponible la apertura individual.
- [ ] **Rendimiento 1.000+ fotos (`H6-01`):** abrir carpeta de cámara real con >1.000 imágenes; verificar scroll fluido, miniaturas perezosas y sin OOM.
- [ ] **Usabilidad táctil:** botones con área táctil ≥ 44 px, rotación vertical/horizontal sin perder estado, botón **Atrás** físico navega dentro de carpetas/visores antes de salir (`H6-05`).
- [ ] **Audio y video:** reproducir un archivo y bloquear la pantalla. Comprobar que se pausa sin mostrar una notificacion de servicio. Volver a la app y verificar que se puede reanudar manualmente.
- [ ] **"Abrir con" / "Compartir con" (`content://`):** abrir imagen, PDF y archivo no soportado desde WhatsApp/Archivos/Descargas; verificar que abre sin pedir `MANAGE_EXTERNAL_STORAGE` y sin exponer el resto del disco.

### 7.1 Verificaciones específicas en teléfono físico (Visor limpio, video rápido, botón Atrás, notificación opt-in y salida)
- [ ] **Doble toque del botón Atrás:** entrar a subcarpeta → pestaña *Recientes* → tocar Atrás rápido dos veces y comprobar que vuelve paso a paso sin cerrar la app de golpe (`navStack` + antirrebote de 550 ms).
- [ ] **Streaming y seek de video:** abrir un `.mp4`/`.webm`/`.mkv` pesado y saltar al medio/final; verificar arranque rápido y seek inmediato sobre el stack HTTP nativo de Chromium (`click2read_media_tok` + `Range 206`).
- [ ] **Visor limpio estilo Fotos/Videos (`☰` + `⚙`):** abrir foto, video, PDF, EPUB y HTML aislado tanto desde el explorador como desde *"Abrir con Click2Read"* (`ViewerActivity`). Comprobar que no hay bordes ni barras sobre el archivo, que todas las herramientas están dentro del cajón `☰` y que `⚙` permite ocultar la barra superior (modo inmersivo) y cambiar fondo Automático/Oscuro/Claro.
- [ ] **Popup de salida y Configuración:** al volver atrás desde la raíz, comprobar que aparece *"Estás saliendo de la app. ¿Deseás mantenerla abierta en segundo plano?"* con **Sí, mantener en segundo plano** / **No, cerrar** y casilla **Conservar decisión y no volver a preguntar**. Luego entrar a *Más › Configuración* y cambiar la preferencia (`Preguntar siempre` / `Mantener en segundo plano` / `Cerrar completamente`), tema (`Aero`/`Menta`/`Grafito`/`Noche`), densidad, extensiones y archivos ocultos.
- [ ] **Anterior/Siguiente universal y «Visualizar todos los tipos»:** abrir un `.epub` en una carpeta con varios formatos; comprobar que por defecto las flechas `‹`/`›` saltan al siguiente `.epub`, y que al activar el switch **Visualizar todos los tipos** dentro de `☰` las flechas recorren imágenes, EPUB, Excel, Word, PDF, video y audio en orden.
- [ ] **Pantalla completa nativa de `<video>`:** reproducir un video, tocar el botón fullscreen nativo del reproductor y girar el teléfono; comprobar que oculta barras del sistema, rota en horizontal y vuelve atrás con el botón físico sin cerrar el visor (`FullscreenWebChromeClient`).

### 7.2 Verificaciones de seguridad y UX de producción (`v1.5.0`)
- [ ] **Enlaces externos aislados en Android:** abrir un enlace externo desde un documento desde la app y comprobar que se abre en el navegador del sistema (Chrome/default), nunca dentro de la WebView principal.
- [ ] **Selector de archivos y descargas en Android:** probar `<input type="file">` en un visor/herramienta (`ACTION_OPEN_DOCUMENT`) y descargar un archivo desde el explorador confirmando que se guarda en `Descargas/Click2Read/` con toast.
- [ ] **Teclado y objetivos táctiles ≥ 44 px:** enfocar búsqueda/campos de texto y verificar que `.m-bottom-nav` se oculta automáticamente y reaparece al cerrar el teclado; comprobar breadcrumbs clicables y persistencia de *Recientes* al cerrar y reabrir.
- [ ] **Documentos aislados en PC:** comprobar que las vistas previas de `.docx` no permiten ejecución de scripts (`<iframe sandbox="">`), que `.xhtml`/`.gpx`/`.xml` aplican `CSP: sandbox`.
- [ ] **Cierre de modales con `Escape`:** abrir un visor (ej. PDF), abrir un diálogo encima y presionar `Escape`; comprobar que se cierra únicamente el diálogo superior y el visor permanece abierto.

### 7.3 Verificaciones táctiles y de lectores universales en teléfono físico
- [ ] **Markdown y código:** abrir archivos `.md`, `.mdx`, `.zig`, `.tf`, `Dockerfile` y un archivo de texto UTF-8 con extensión desconocida desde el explorador y vía *"Abrir con Click2Read"* (`content://`); verificar renderizado limpio, ajuste de líneas y links seguros.
- [ ] **Estética full-bleed en todos los lectores:** abrir PDF, DOCX, PPTX, XLSX, EPUB, CBZ, Markdown e Imagen y confirmar que no quedan barras fijadas en modo lectura (herramientas en `☰` y pastilla flotante de página).
- [ ] **Pinch-to-zoom con 2 dedos y doble toque:** pellizcar para acercar/alejar y hacer doble toque en imagen, PDF, DOCX, PPTX, CBZ, XLSX y Markdown; verificar paneo suave con 1 dedo sin cambiar de página/archivo por accidente.
- [ ] **Swipe con el dedo:** deslizar izquierda/derecha para pasar páginas/diapositivas en PDF (continuo y página única), PPTX, ODP, CBZ y EPUB, y para saltar al archivo siguiente/anterior en los bordes o en archivos de una sola página.
- [ ] **Autoajuste automático al abrir y al rotar en todos los formatos:** abrir y rotar vertical ↔ horizontal en imágenes (`.png`/`.heic`/`.tiff`/`.psd`), texto/código/Markdown/diff/notebook, tablas (`.csv`/`.xlsx`/`.sqlite`/`.zip`/`.apk`), documentos (`.pdf`/`.docx`/`.odt`/`.rtf`/`.pub`/`.doc`/`.epub`), presentaciones (`.pptx`/`.odp`/`.ppt`), cómics (`.cbz`/`.cbr`/`.cb7`), multimedia (audio/video), web aislada (`.html`/`.svg`), `.eml`, `.vcf`/`.ics`, fuentes, `.gpx`, modelos 3D y diagramas; confirmar que encajan completos sin desbordes ni recortes, que `.html`/`.svg`/`.eml` siguen aislados en `sandbox=""` y que los botones `Ajustar tabla` / `Ajuste: Sí/No` responden al toque.

---

## 8. QA Manual — iPhone Físico (cuando haya macOS + Xcode, `H8-03`)

- [ ] Compilar desde `mobile/` con `npx cap add ios` + fusión de `Info.plist.additions.xml`.
- [ ] Abrir carpeta/archivos mediante la app *Archivos* (`Files` / Document Picker) y verificar visores.
- [ ] Probar reproducción de audio en segundo plano y "Abrir en..." desde otra app con los UTI declarados.
