# Evaluación de Motores Office para Click2Read (Fases 1–3)

Fecha: 2026-12-29 · Rama experimental: `exp/office-light-readers` (base `main` en `1151a5b`)

> **Alcance de la prueba de concepto (Fase 2):** `packs/office-wasm@1.1.0`, `PptxViewJS@1.2.0` y `SheetJS CE@0.20.3` permanecen intactos en esta rama únicamente para medición comparativa y fallback. `ui/app/frontend/file-adapter.js` no fue modificado.

---

## 1. Auditoría de la arquitectura actual (Fase 1)

### 1.1 Contenido exacto de `packs/office-wasm@1.1.0`

| Archivo | Tamaño en disco | Tamaño descomprimido |
|---|---|---|
| `soffice.wasm.br` | `36,279,250 B` (`34.60 MB`) | **`154.18 MB`** |
| `soffice.data.br` | `15,891,013 B` (`15.15 MB`) | **`94.91 MB`** |
| `soffice.js` | `858,124 B` (`0.82 MB`) | `0.82 MB` |
| `soffice.data.js.metadata` | `215,180 B` (`0.21 MB`) | `0.21 MB` |
| `zeta.js` | `42,939 B` (`0.04 MB`) | `0.04 MB` |
| `host.js` | `6,201 B` (`0.01 MB`) | `0.01 MB` |
| `office_thread.js` | `2,938 B` (`0.00 MB`) | `0.00 MB` |
| `manifest.json` | `1,315 B` (`0.00 MB`) | `0.00 MB` |
| `host.html` | `670 B` (`0.00 MB`) | `0.00 MB` |
| **Total `office-wasm@1.1.0`** | **`53,297,630 B` (`50.83 MB`)** | **`~250.17 MB`** |

Dentro de `dist/Click2Read-android-arm64-debug.apk` (`86,450,170 B` = `82.45 MB`), las 9 entradas de `office-wasm@1.1.0` ocupan **`52,260,523 B` (`49.84 MB`) comprimidos**, equivalentes al **60.4 %** del APK completo.

### 1.2 Compilación con pthreads y requisito real de memoria

Inspección directa de `packs/office-wasm@1.1.0/soffice.js`:

- Compilado con **Emscripten pthreads**: `48` referencias a `PThread`, `9` a `SharedArrayBuffer` y `3` a `Atomics`.
- `INITIAL_MEMORY`: **`Module["INITIAL_MEMORY"]||1073741824`** = **`1,024 MiB` (1 GiB)** contiguos de `SharedArrayBuffer` al arrancar.
  - Esto corrige la estimación previa de `~384 MiB` registrada en el plan inicial: el runtime exige **2.7× más memoria inicial** que la advertida al usuario.
- Licencias: `zetajs 1.1.0` (**MIT**) + runtime LibreOffice WASM / ZetaOffice (**MPL-2.0**).
- `needsCrossOriginIsolation: true`.

### 1.3 COOP / COEP: por qué funciona en PC y falla en Android WebView

- **Escritorio (PC):** `ui/app/server.go:300-302` envía `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: credentialless` y `Cross-Origin-Resource-Policy: same-origin`. `internal/packs/manager.go:1186-1188` añade `COOP: same-origin` + `COEP: require-corp` + `CORP: same-origin` sobre `/packs/serve/*`. Resultado medido en PC: `window.crossOriginIsolated === true`, `SharedArrayBuffer === true`.
- **Android WebView:** `MainActivity.kt:484` y `ViewerActivity.kt:243` cargan el documento raíz mediante `webView.loadDataWithBaseURL(base, injected, "text/html", "utf-8", null)`, sin cabeceras HTTP `COOP`/`COEP` en la respuesta del documento principal. Resultado: `window.crossOriginIsolated === false`, `SharedArrayBuffer` no disponible.
- **Aborto inmediato:** `packs/office-wasm@1.1.0/host.js:25-32` detecta `!window.crossOriginIsolated || typeof SharedArrayBuffer !== 'function'` y detiene el motor antes de cargar LibreOffice.

En resumen, en la plataforma prioritaria (Android) `office-wasm@1.1.0` aporta **49.84 MB al APK** y **no puede arrancar**.

---

## 2. Matriz comparativa real de tecnologías

Todos los tiempos y deltas de heap JS fueron medidos en vivo (ver sección 5), sin basarse en READMEs.

| Motor | Formatos | Licencia | Peso JS/CSS (raw / Brotli) | ¿`SharedArrayBuffer` / COOP? | Android WebView | Apertura PC / Móvil | Delta Heap JS PC / Móvil | Virtualización / DOM | Fidelidad y observaciones |
|---|---|---|---|---|---|---|---|---|---|
| **`docx-preview@0.4.1`** *(nuevo)* | `.docx` | Apache-2.0 | `73.8 KB` / `18.2 KB` | No | ✅ Sí | `45 ms` / `44 ms` | `+1.00 MB` / `+1.09 MB` | `<iframe sandbox="">` aislado, modo *Página real* / *Ajuste móvil* | Encabezados, pies, notas al pie, tablas combinadas, imágenes base64, saltos de página, 2 secciones y búsqueda. Solo lectura. |
| **`@meshesha/pptxjs@2.0.0`** *(nuevo, solo visor)* | `.pptx` | MIT (`fflate` MIT) | `253.9 KB` + `11.0 KB` CSS / `60.0 KB` + `2.3 KB` | No | ✅ Sí | `41 ms` / `43 ms` | `+2.34–4.11 MB` / `+2.34 MB` | Renderizado perezoso por diapositiva, LRU (`12` móvil / `24` PC) | HTML/SVG vectorial, texto seleccionable, tablas, imágenes, gradientes, sombras, gráficos SVG, SmartArt cacheado, notas y aspectos `16:9` / `4:3` / vertical. **Bug real upstream** cuando `<a:tbl>` omite `<a:tblPr>` (ver §4). |
| `PptxViewJS@1.2.0` + `Chart.js@4.6.3` *(legado)* | `.pptx` | MIT | `684.6 KB` + `217.1 KB` / `133.4 KB` + `63.3 KB` | No | ✅ Sí | `127 ms` / `100 ms` | `+3.48 MB` / `+3.45 MB` | `<canvas>` por diapositiva | 2.3–3.1× más lento al abrir; texto no seleccionable; 4.2× más pesado en JS. **Sí** tolera `<a:tbl>` sin `<a:tblPr>` sin fallar. |
| **`@office-kit/xlsx@0.28.1` + grilla virtualizada 2D propia** *(nuevo)* | `.xlsx`, `.xlsm` | MIT (`fflate` MIT, `saxes` ISC) | `276.5 KB` / `76.6 KB` | No | ✅ Sí | `515 ms` / `512 ms` | **`+13.08 MB` / `+12.84 MB`** | **183–417 celdas DOM** (de 150.000) al inicio; `396–740` en fila 4500 | Estilos reales (`fill`/`font`/`border`/alineación), `63–69` celdas con estilo visibles, combinadas, paneles congelados, moneda/porcentaje/fecha, barra de fórmula solo lectura, filtro, orden visual y búsqueda profunda fila 4500. |
| `SheetJS CE@0.20.3` *(fallback legado)* | `.xls`, `.xlsb`, `.ods`, `.fods` y fallback | Apache-2.0 | `929.6 KB` / `211.8 KB` | No | ✅ Sí | `481 ms` / `473 ms` (XLSX) · `7 ms` (ODS) | **`+38.22 MB` / `+38.24 MB`** (XLSX) | Tabla paginada `121` filas × `31` cols | **2.9×–3.0× más RAM** que `@office-kit/xlsx` en 150.000 celdas y `0` celdas con estilo visual. Indispensable solo como fallback perezoso para `.xls`/`.xlsb`/`.ods`/`.fods`. |
| `office-wasm@1.1.0` (LibreOffice WASM / ZetaOffice) | Office + ODF | MPL-2.0 + MIT | **`50.83 MB`** (`249.09 MB` decomp.) | **Sí (`1,024 MiB` + pthreads)** | ❌ **Abortado** | No medible en WebView móvil | **`≥ 1,024 MiB` `INITIAL_MEMORY`** | N/A | Mayor fidelidad teórica de suite completa, pero inviable como base en Android por peso, RAM inicial y falta de `crossOriginIsolated`. |

**Peso total del nuevo stack Office ligero de solo lectura:** `629,996 B` (**`615.2 KB` raw / `157.1 KB` Brotli**), frente a:

- Stack JS Office legado (`docx-preview 0.3.3` `70.6 KB` + `PptxViewJS 1.2.0` `684.6 KB` + `Chart.js 4.6.3` `217.1 KB` + `SheetJS CE 0.20.3` `929.6 KB` = `1,947,525 B` / `1,901.9 KB`): **−67.7 %**.
- Pack `office-wasm@1.1.0` (`53,297,630 B` / `50.83 MB`): **−98.8 %**.

---

## 3. Inventario de dependencias y licencias

Todos los bundles nuevos fueron generados vía `esbuild` en un directorio scratch externo al repo (cero `node_modules` dentro de Click2Read), en formato browser IIFE, **cero CDN**, **cero `SharedArrayBuffer`**, **cero `require()` de Node** y **solo lectura** (sin escritores ni editores). Los hashes coinciden con `ui/app/frontend/vendor/MANIFEST.json`.

| Archivo en `vendor/` | Paquete y versión | Licencia (incl. transitivas bundled) | Exclusiones tree-shaken (solo lectura) | SHA-256 |
|---|---|---|---|---|
| `docx-preview.min.js` | `docx-preview@0.4.1` | Apache-2.0 | Sin funciones de escritura | `c4a133c65a112799e35b143c572dfff9e923a3bf39b5fd3b07a06aa0f8f530c2` |
| `pptxjs-v2.min.js` | `@meshesha/pptxjs@2.0.0` | MIT (`fflate` MIT) | Sin `PptxEditor`, `exportPptx` ni `exportOdp` | `deda15cf859221ca34316a9d1279836847fec4bbbbc6b00b838a3c7b268f7684` |
| `pptxjs-v2.css` | `@meshesha/pptxjs@2.0.0` | MIT | Estilos base de solo visualización | `3cd3bd07f0d3607b6bf0c78e3fcc673ca3cfdea9e19fbe3b824bc662a828bbab` |
| `office-kit-xlsx.min.js` | `@office-kit/xlsx@0.28.1` | MIT (`fflate` MIT, `saxes` ISC) | Sin `saveWorkbook`, `createWriteOnlyWorkbook` ni `stylesheet-writer` | `dc59e70a5e6cdddef88446588bb1959dd73bc98a9379517db429cf8960b0ea43` |
| `xlsx.full.min.js` *(fallback)* | `xlsx` (SheetJS CE `0.20.3`) | Apache-2.0 | Cargado perezosamente solo en `.xls`/`.xlsb`/`.ods`/`.fods` o error | `cc015130aa8521e7f088f88898eba949ccdcbfb38df0bd129b44b7273c3a6f41` |
| `PptxViewJS.min.js` *(retenido Fase 2)* | `pptxviewjs@1.2.0` | MIT | Sin fallback `cdnjs.cloudflare.com` | `d983f3666b1d98be34e4dd12a838487e40bfef60e8c47842da86114ac58ed304` |
| `chart.umd.min.js` *(retenido Fase 2)* | `chart.js@4.6.3` | MIT | Solo usado por `PptxViewJS@1.2.0` | `aa7281a46b2bee72d57d87f710ff7d4e085b6c44681b0eb79556dd2513c96ea8` |

Módulos propios agregados (cero dependencias externas, cero acoplamiento a `FileAdapter`, sincronizados a `mobile/www/shared/office/`):

- `ui/app/frontend/office/zip-guard.js` (`Click2ReadZipGuard`): inspecciona EOCD y Central Directory sin descomprimir (límites Android: `2,500` entradas / `48 MiB` por entrada / `128 MiB` acumulados; PC: `5,000` / `96 MiB` / `256 MiB`; ratio máximo `100×` para entradas ≥ 1 MiB; bloquea ZIP64 y `..` path traversal).
- `ui/app/frontend/office/office-readers.js` (`OfficeReaderRegistry`): interfaz común `open`, `close`, `metadata`, `search`, `currentPosition`, `restorePosition`.
- `ui/app/frontend/office/unified-viewer.js` (`Click2ReadUnifiedViewer`): barra unificada de solo lectura, búsqueda `Ctrl+F`, zoom, salto de diapositiva, notas, modo presentación, filtro de filas, inmovilización de fila 1, avisos explícitos, `Abrir externamente` y persistencia de posición vía `ViewerState`.

---

## 4. Pruebas funcionales y hallazgos reales

Fixtures generados en `scratch/office-bench-fixtures/` (`gen_office_bench.py`) y ejecutados con `bench-office-poc.mjs` sobre el motor Go real y `click2read-ui`:

1. **DOCX (`informe-complejo.docx`, `47.6 KB`):** renderizado en `<iframe sandbox="">` con CSP `default-src 'none'`. Verificados encabezado, pie de página, nota al pie, tabla con celdas combinadas, imagen PNG embebida (`data:image/png;base64,`), salto de página (`2` secciones), búsqueda (`1` coincidencia), solo lectura estricto y cero desbordamiento horizontal en PC y móvil.
2. **PPTX complejo (`presentacion-compleja.pptx`, `63.1 KB`, 10 diapositivas):** `@meshesha/pptxjs@2.0.0` validó tabla en diapositiva 1, imagen embebida, gradiente/sombra, gráfico SVG nativo en diapositiva 2, SmartArt cacheado (`drawing1.xml`) en diapositiva 3, búsqueda de texto en diapositiva 7 (`1` coincidencia), notas del presentador y `warnings: []`. Aspectos adicionales verificados: `4:3` (`960×720`, ratio `1.33`) y vertical (`720×1280`, `portrait: true`).
3. **Bug real upstream descubierto en `@meshesha/pptxjs@2.0.0` (`presentacion-sin-tblpr.pptx`, `3.6 KB`, y `deck-16x9.pptx` de la suite E2E):**
   - Ubicación: `dist/editor-CFXYDNzo.js:2487`. La función que parsea tablas comprueba `if (s !== void 0)` para el elemento opcional `<a:tblPr>` y luego lee `s.attrs.firstRow` fuera del `if`, lanzando `TypeError: Cannot read properties of undefined (reading 'attrs')` y abortando esa diapositiva.
   - PowerPoint siempre emite `<a:tblPr>`, pero generadores OOXML mínimos de terceros pueden omitirlo: **se confirmó en vivo que la presentación `deck-16x9.pptx` preexistente de nuestra propia suite E2E también omite `<a:tblPr>` en `ppt/slides/slide1.xml`**, lo que demuestra que el defecto es real y relevante.
   - **Comparativa medida y mitigación en Click2Read:** `PptxViewJS@1.2.0` sí dibujó la diapositiva (`nonWhite: true`, sin error). En Click2Read, `@meshesha/pptxjs@2.0.0` se conserva intacto (SHA-256 sin parches ad-hoc) y **no falla en silencio**: `createPptxV2Reader` captura `entry.error`, escapa el mensaje dentro del `srcdoc` aislado y `unified-viewer.js` muestra el banner `Aviso de renderizado en diapositiva` con botón explícito de 1 clic **`Abrir con PptxViewJS`** (más `Abrir externamente`).
4. **XLSX grande (`planilla-grande.xlsx`, `603.9 KB`, `5,000 × 30 = 150,000` celdas, 3 hojas):**
   - `@office-kit/xlsx@0.28.1` + grilla virtualizada 2D mantuvo solo **`417` celdas DOM** en PC (`183` en móvil) arriba y `740` (`396` en móvil) al saltar a la fila `4500`, preservando estilos (`69` PC / `63` móvil con color/negrita), celdas combinadas (`A1:D1`), paneles congelados (`xSplit=1, ySplit=1`), formato moneda, búsqueda profunda (`AgujaEnFila4500`, visible al instante) y barra de fórmula solo lectura.
5. **Fallback ODS (`legacy.ods`, `1.0 KB`):** con `META-INF/manifest.xml` + `styles.xml` válidos, `OfficeReaderRegistry` derivó perezosamente a `SheetJS CE@0.20.3` (`1` hoja, `hasText: true`, `7 ms`, `0` avisos). *(Durante la prueba se corrigió también que `office-readers.js` asigna `meta.engine = 'SheetJS CE'` antes de invocar `XLSX.read`, evitando reportar `'office-kit/xlsx'` si un `.ods` corrupto falla.)*
6. **Protección anti-ZIP-bomb (`zip-bomb.xlsx`, `5.1 KB → 5 MiB` de ceros, ratio `1,026×`):** `ZipGuard` bloqueó la apertura **antes de descomprimir** en `5–6 ms` con delta de `+0.03–0.04 MB` y banner claro (`Posible bomba ZIP bloqueada: ratio de compresión extremo (1026× > 100×)`).

---

## 5. Comparación de rendimiento: PC vs Móvil

Entorno de medición (Chromium headless vía CDP sobre motor Go real):
- **PC:** `1366×840`, DPR `1`, `crossOriginIsolated=true`, `SharedArrayBuffer=true`.
- **Móvil:** `390×844`, DPR `2`, táctil, **sin cabeceras COOP/COEP** (replica exactamente `loadDataWithBaseURL` de Android WebView: `crossOriginIsolated=false`, `SharedArrayBuffer=false`).
- *(Limitación honesta: no hay un teléfono Android físico conectado por ADB en este entorno; los valores móviles corresponden a emulación Chromium Android headless.)*

| Caso | Apertura PC | Heap JS PC (antes → pico → tras cerrar) | Apertura Móvil | Heap JS Móvil (antes → pico → tras cerrar) | Overflow |
|---|---|---|---|---|---|
| `docx_0.4.1_unified` | `45 ms` | `1.41 → 2.41 → 2.41 MB` | `44 ms` | `1.17 → 2.26 → 2.26 MB` | No |
| `pptx_v2_html_svg` (10 slides) | `41 ms` | `2.41 → 6.52 → 4.75 MB` | `43 ms` | `2.26 → 4.60 → 4.60 MB` | No |
| `pptx_legacy_pptxviewjs` (10 slides) | `127 ms` | `4.75 → 8.23 → 8.23 MB` | `100 ms` | `4.60 → 8.05 → 8.05 MB` | No |
| `pptx_v2_4x3` | `12 ms` | `8.23 → 8.14 → 8.14 MB` | `12 ms` | `8.05 → 8.04 → 8.04 MB` | No |
| `pptx_v2_vertical` | `11 ms` | `8.14 → 8.57 → 8.57 MB` | `11 ms` | `8.04 → 8.43 → 8.44 MB` | No |
| `pptx_v2_missing_tblpr` (aviso) | `11 ms` | `8.57 → 8.99 → 9.00 MB` | `14 ms` | `8.44 → 8.87 → 8.87 MB` | No |
| `pptx_legacy_missing_tblpr` | `12 ms` | `9.00 → 9.59 → 9.59 MB` | `12 ms` | `8.87 → 9.43 → 9.43 MB` | No |
| `xlsx_office_kit_virt` (150k celdas) | `515 ms` | `9.59 → 22.67 → 22.67 MB` | `512 ms` | `9.43 → 22.26 → 22.27 MB` | No |
| `xlsx_legacy_sheetjs` (150k celdas) | `481 ms` | `22.67 → 60.89 → 60.89 MB` | `473 ms` | `22.27 → 60.51 → 60.51 MB` | No |
| `ods_fallback_unified` | `7 ms` | `60.89 → 61.12 → 61.12 MB` | `7 ms` | `60.51 → 60.74 → 60.74 MB` | No |
| `zip_bomb_guard` (`1,026×`) | `6 ms` | `61.12 → 61.16 → 61.16 MB` | `5 ms` | `60.74 → 60.77 → 60.77 MB` | No |

- **Peticiones externas:** `0` en PC y `0` en Móvil.
- **Errores de consola y excepciones JS:** `0` en PC y `0` en Móvil.

---

## 6. Tamaño final del paquete

| Artefacto | Tamaño actual (con `office-wasm@1.1.0`) | Proyección sin `office-wasm@1.1.0` | Ahorro estimado |
|---|---|---|---|
| `Click2Read-android-arm64-debug.apk` | `86.51 MB` (`90,714,075 B`, Fase 2 tras auditoría pre-compilación; pre-PoC: `82.45 MB`) | **`~36.7 MB`** *(desde APK Fase 2)* | **`−49.84 MB` (−57.6 %)** |
| `packs/office-wasm@1.1.0/` en disco (PC) | `50.83 MB` | `0 MB` | `−50.83 MB` |
| `Click2Read-setup-windows-amd64.exe` | `90.86 MB` (`95,276,032 B`, con `office-wasm@1.1.0`) | **`~40 MB`** | `~−50 MB` |
| `Click2Read-setup-linux-amd64` | `89.95 MB` (`94,322,848 B`, con `office-wasm@1.1.0`) | **`~39 MB`** | `~−50 MB` |
| Nuevo stack JS/CSS Office (`docx-preview 0.4.1` + `pptxjs-v2` + `office-kit-xlsx`) | `615.2 KB` raw (`157.1 KB` br) | `615.2 KB` raw (`157.1 KB` br) | Incluido arriba |

Desglose medido del APK Fase 2 (`86.51 MB` totales en archivo, suma de entradas comprimidas `82.54 MB` antes de alineación zip/firma debug):
- `office-wasm@1.1.0` (`assets/packs/`): **`49.84 MB`** comprimidos (**57.6 %** del APK Fase 2; `60.4 %` del APK pre-PoC de `82.45 MB`)
- Resto de packs opcionales (`assets/packs/`): `20.57 MB`
- Otros assets / clases / recursos Android: `4.64 MB`
- `libclick2read.so` (arm64 Go nativo): `4.09 MB` comprimido (`9.68 MB` sin comprimir)
- `assets/shared/vendor/` completo (incluye bundles nuevos + legados en Fase 2): `3.40 MB`

*SHA-256 del APK Fase 2 final (`86.51 MB` / `90,714,075 B`):* `319e5bf8db896b66a239f24decc3ead9da78c2a7c093e4437d82f2b148bf8d13` (tras la auditoría pre-compilación de 17 bugs reales corregidos: bypass EOCD de `ZipGuard`, formatos numéricos/fecha con literales en XLSX, tope de filas dispersas, cabeceras de columnas congeladas, limpieza de capas en hoja vacía/filtro 0 resultados, merges verticales al ordenar, zoom `< 100 %` + resaltado `<mark>` + `layoutMode` en DOCX, limpieza de banner de error entre diapositivas + gestos swipe/pinch + `getActiveSlideInfo` en PPTX, API real de `createPresentationController` en «Presentar», doble avance de diapositiva en captura `keydown`, `Escape` bloqueado en `click2read-shell.js`, reintento en fallo transitorio de CSS `pptxjs-v2`, auto-cierre de cajón `☰`, contraste oscuro/táctil y `CLICK2READ_VENDOR_DIR` en Android/daemon).

---

## 7. Recomendación definitiva (Fase 3)

1. **Retirar `packs/office-wasm@1.1.0` de la distribución base (Android y PC):**
   - Pesa `49.84 MB` comprimidos en el APK (`60.4 %`) y `50.83 MB` en disco en PC, exige `1,024 MiB` iniciales de `SharedArrayBuffer` con pthreads y **no funciona** en Android WebView (`crossOriginIsolated === false`).
   - En PC, para casos extremos de fidelidad de escritorio, ya existe el puente local opcional con LibreOffice nativo (`internal/explorer/libreoffice.go`) sin inflar el instalador.
2. **Adoptar `docx-preview@0.4.1` (Apache-2.0)** como lector único ligero de `.docx` en solo lectura.
3. **Adoptar `@office-kit/xlsx@0.28.1` (MIT) + grilla virtualizada 2D propia** como lector principal de `.xlsx`/`.xlsm` (reduce **~3× el consumo de heap** frente a SheetJS CE en 150.000 celdas y añade estilos reales, paneles congelados y combinadas), **conservando `SheetJS CE@0.20.3` (Apache-2.0) en carga perezosa** solo para `.xls`, `.xlsb`, `.ods`, `.fods` y fallback explícito.
4. **Adoptar `@meshesha/pptxjs@2.0.0` (MIT) como visor principal HTML/SVG para `.pptx`**, pero **mantener `PptxViewJS@1.2.0` + `Chart.js@4.6.3` hasta mitigar el bug real upstream `<a:tblPr>`** (`dist/editor-CFXYDNzo.js:2487`): opciones viables son esperar/aplicar parche upstream o activar fallback automático explícito hacia `PptxViewJS` cuando `sl.error` contenga ese fallo.

---

## 8. Plan de migración seguro a `main`

1. **Probar en dispositivo Android físico vía ADB** los 3 lectores ligeros (`docx`, `pptx`, `xlsx` de 150.000 celdas), rotación y apertura externa (`ViewerActivity` + `MainActivity`), confirmando fluidez real y ausencia de OOM.
2. **Mantener `FileAdapter` desacoplado:** no introducir dependencias de adaptador en `ui/app/frontend/office/`.
3. **Retirar `packs/office-wasm@1.1.0` de la base:**
   - Mover/eliminar `packs/office-wasm@1.1.0/` (y su entrada en `NOTICE`, `scripts/build-packages.go` y `scripts/build-android-apk.ps1` si deja de empaquetarse).
   - Evaluar simplificar las cabeceras `COOP`/`COEP` de `ui/app/server.go:300-302` y `internal/packs/manager.go:1186-1188` una vez verificado que ningún otro pack las requiere (`needsCrossOriginIsolation`).
4. **Mitigar `<a:tblPr>` en `@meshesha/pptxjs@2.0.0`:**
   - Incorporar parche o fallback automático explícito a `PptxViewJS@1.2.0` ante `sl.error`.
   - Una vez resuelto y validado con un corpus más amplio de presentaciones reales (SmartArt complejo, animaciones, fuentes faltantes, EMF/WMF), retirar `PptxViewJS.min.js` (`684.6 KB`) y `chart.umd.min.js` (`217.1 KB`), liberando `901.7 KB` adicionales.
5. **Conservar `SheetJS CE@0.20.3`** únicamente como ruta perezosa para `.xls`/`.xlsb`/`.ods`/`.fods` (o evaluar reemplazo si en el futuro aparece un parser ODF/BIFF más ligero).
6. **Recompilar instaladores PC y APK arm64** y verificar tamaños finales (`~33 MB` APK / `~40 MB` instalador Windows) y checksums SHA-256 antes de mergear.
