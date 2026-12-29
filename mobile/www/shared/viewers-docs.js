/* Visores modulares de archivos comprimidos, APK, libros EPUB/CBZ, OOXML
 * (.xlsx/.docx/.pptx) y formatos especializados (.vcf/.ics/.eml/fuentes/.gpx).
 * Se registran sobre window.FischglasViewers sin duplicar lógica del núcleo.
 */
(function (global) {
  'use strict';
  const V = global.FischglasViewers;
  if (!V) return;
  const { register, el, fmtSize } = V;

  // 6. ARCHIVOS COMPRIMIDOS ZIP/TAR/GZ/RAR/7Z/XZ (Go + libarchive.js WASM) Y APK (H2-06, H7-06)
  const WASM_ARCHIVE_EXTS = new Set(['.rar', '.7z', '.xz']);
  const COMIC_IMG_RE = /\.(?:jpe?g|png|webp|gif|bmp|avif)$/i;

  function safeArchiveRelPath(rawPath) {
    const s = String(rawPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!s || s.includes('\0') || /^[a-zA-Z]:/.test(s)) return null;
    if (global.FischglasCore && typeof global.FischglasCore.normalizeRelPath === 'function') {
      try {
        return global.FischglasCore.normalizeRelPath(s);
      } catch {
        return null;
      }
    }
    const parts = s.split('/').filter((p) => p && p !== '.');
    if (!parts.length || parts.some((p) => p === '..' || p.includes(':'))) return null;
    return parts.join('/');
  }

  function guessImageMime(name) {
    const low = String(name || '').toLowerCase();
    if (low.endsWith('.png')) return 'image/png';
    if (low.endsWith('.webp')) return 'image/webp';
    if (low.endsWith('.gif')) return 'image/gif';
    if (low.endsWith('.bmp')) return 'image/bmp';
    if (low.endsWith('.avif')) return 'image/avif';
    return 'image/jpeg';
  }

  async function openArchiveWithWasm(contenedor, archivo, ctx) {
    contenedor.textContent = 'Cargando motor libarchive.js (WASM offline)…';
    const [{ Archive }, buf] = await Promise.all([
      global.SuisoVendor.loadLibArchive(),
      V.fetchFileBuffer(archivo, ctx)
    ]);
    const fileObj = new File([buf], archivo.name || 'archivo.rar', { type: 'application/octet-stream' });
    const archive = await Archive.open(fileObj);

    try {
      const encrypted = await archive.hasEncryptedData().catch(() => false);
      if (encrypted) {
        const pw = (global.SuisoShell && typeof global.SuisoShell.promptDialog === 'function')
          ? await global.SuisoShell.promptDialog('Archivo protegido', 'Este archivo comprimido pide contraseña:', '')
          : global.prompt('Este archivo comprimido pide contraseña:', '');
        if (pw) await archive.usePassword(pw);
      }
    } catch {}

    const rawEntries = await archive.getFilesArray();
    const items = [];
    let totalBytes = 0;
    let unsafeCount = 0;
    rawEntries.forEach((en) => {
      if (!en || !en.file || typeof en.file !== 'object') return;
      const rawName = en.file._path || ((en.path || '') + (en.file.name || ''));
      const cleanRel = safeArchiveRelPath(rawName);
      const size = Number(en.file.size || 0);
      totalBytes += size;
      if (!cleanRel) unsafeCount++;
      items.push({
        rawName,
        cleanRel,
        name: en.file.name || rawName,
        size,
        safe: !!cleanRel,
        warning: cleanRel ? '' : 'ruta peligrosa o fuera de carpeta',
        compressedFile: en.file
      });
    });

    contenedor.textContent = '';
    const ext = String(archivo.ext || '').toLowerCase().replace(/^\./, '') || 'archivo';
    const head = el('div', { className: 'v-toolbar' });
    head.appendChild(el('strong', {}, ext.toUpperCase() + ' (libarchive WASM) · ' + items.length + ' archivo(s) · ' + fmtSize(totalBytes)));

    const canExtractToFolder = !ctx.standalone && ctx.puedeGuardar !== false && ctx.adapter && typeof ctx.adapter.saveBinary === 'function' && typeof ctx.adapter.mkdir === 'function';
    if (canExtractToFolder && items.some((it) => it.safe)) {
      const btnExt = el('button', { className: 'pill-btn green sm', type: 'button' }, 'Extraer en carpeta nueva');
      const progLbl = el('span', { className: 'muted-note' });
      btnExt.onclick = async () => {
        const MAX_FILES = 500;
        const MAX_FILE_BYTES = 32 * 1024 * 1024;
        const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
        const safeItems = items.filter((it) => it.safe).slice(0, MAX_FILES);
        const destBase = archivo.relPath.replace(/\.[^/.]+$/, '') + '-extraido';
        btnExt.disabled = true;
        let extractedCount = 0;
        let extractedBytes = 0;
        const createdDirs = new Set();
        try {
          await ctx.adapter.mkdir(ctx.root, destBase).catch(() => {});
          createdDirs.add(destBase);
          for (let i = 0; i < safeItems.length; i++) {
            const it = safeItems[i];
            if (it.size > MAX_FILE_BYTES || extractedBytes + it.size > MAX_TOTAL_BYTES) continue;
            progLbl.textContent = 'Extrayendo ' + (i + 1) + ' / ' + safeItems.length + '…';
            const extractedFile = await it.compressedFile.extract();
            const ab = await extractedFile.arrayBuffer();
            if (ab.byteLength > MAX_FILE_BYTES || extractedBytes + ab.byteLength > MAX_TOTAL_BYTES) continue;
            const targetRel = destBase + '/' + it.cleanRel;
            const slash = targetRel.lastIndexOf('/');
            if (slash > 0) {
              const parentDir = targetRel.slice(0, slash);
              if (!createdDirs.has(parentDir)) {
                await ctx.adapter.mkdir(ctx.root, parentDir).catch(() => {});
                createdDirs.add(parentDir);
              }
            }
            const dataUrl = V.bytesToBase64(new Uint8Array(ab), 'application/octet-stream');
            await ctx.adapter.saveBinary(ctx.root, targetRel, dataUrl, { note: 'extraído con libarchive.js WASM' });
            extractedBytes += ab.byteLength;
            extractedCount++;
          }
          progLbl.textContent = 'Listo (' + extractedCount + ' archivos).';
          ctx.notificar('Extraídos ' + extractedCount + ' archivos en ' + destBase + ' (original intacto).');
          if (ctx.onRefresh) ctx.onRefresh();
        } catch (err) {
          progLbl.textContent = 'Error: ' + (err && err.message || err);
          ctx.notificar('Error al extraer: ' + (err && err.message || err));
        } finally {
          btnExt.disabled = false;
        }
      };
      head.append(btnExt, progLbl);
    }
    contenedor.appendChild(head);

    if (unsafeCount > 0) {
      contenedor.appendChild(el('div', { className: 'aero-callout-red' }, 'Aviso: se bloquearon ' + unsafeCount + ' entrada(s) con rutas peligrosas (anti Zip-Slip).'));
    }

    const tbl = el('table', { className: 'v-table' });
    const th = el('tr');
    ['Entrada', 'Tamaño', 'Estado', 'Acción'].forEach((t) => th.appendChild(el('th', {}, t)));
    tbl.appendChild(th);

    items.slice(0, 500).forEach((it) => {
      const tr = el('tr');
      const tdAct = el('td');
      if (it.safe && typeof it.compressedFile.extract === 'function') {
        const bDl = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Extraer');
        bDl.onclick = async () => {
          bDl.disabled = true;
          try {
            const f = await it.compressedFile.extract();
            V.downloadBlob(f, it.name || 'entrada');
          } catch (e) {
            ctx.notificar('No se pudo extraer: ' + (e && e.message || e));
          } finally {
            bDl.disabled = false;
          }
        };
        tdAct.appendChild(bDl);
      } else {
        tdAct.textContent = '—';
      }
      tr.append(
        el('td', {}, it.cleanRel || it.rawName),
        el('td', {}, fmtSize(it.size)),
        el('td', {}, it.safe ? 'OK' : ('Bloqueado: ' + it.warning)),
        tdAct
      );
      tbl.appendChild(tr);
    });
    const wrap = el('div', { className: 'v-table-wrap' });
    wrap.appendChild(tbl);
    contenedor.appendChild(wrap);
    const arcFit = V.attachTableAutoFit ? V.attachTableAutoFit(wrap, { minScale: 0.56 }) : { setUserScale() {}, destroy() {} };
    const arcPinch = V.attachPinchZoom ? V.attachPinchZoom(wrap, wrap, {
      minScale: 0.85, maxScale: 2.5, doubleTapScale: 1.5,
      onLiveScale: (s) => arcFit.setUserScale(s),
      onCommit: (s) => arcFit.setUserScale(s)
    }) : { destroy() {} };

    return {
      irA() {},
      cerrar() {
        arcPinch.destroy();
        arcFit.destroy();
        try { archive.close(); } catch {}
      }
    };
  }

  async function openArchiveOrAPK(contenedor, archivo, ctx) {
    const ext = String(archivo.ext || '').toLowerCase() || (String(archivo.name || '').match(/\.[^.]+$/) || [''])[0].toLowerCase();
    if (WASM_ARCHIVE_EXTS.has(ext) && global.SuisoVendor && typeof global.SuisoVendor.loadLibArchive === 'function') {
      return openArchiveWithWasm(contenedor, archivo, ctx);
    }
    contenedor.textContent = 'Leyendo contenido comprimido...';
    let data;
    try {
      data = await ctx.adapter.archiveList(ctx.root, archivo.relPath);
    } catch (err) {
      if (ext !== '.apk' && global.SuisoVendor && typeof global.SuisoVendor.loadLibArchive === 'function') {
        return openArchiveWithWasm(contenedor, archivo, ctx);
      }
      throw err;
    }
    contenedor.textContent = '';
    const head = el('div', { className: 'v-toolbar' });
    head.appendChild(el('strong', {}, data.format.toUpperCase() + ' · ' + data.totalFiles + ' archivo(s) · ' + fmtSize(data.totalBytes)));
    if (data.format === 'zip') {
      const btnExt = el('button', { className: 'pill-btn green sm', type: 'button' }, 'Extraer en carpeta nueva');
      btnExt.onclick = async () => {
        const dest = archivo.relPath.replace(/\.zip$/i, '') + '-extraido';
        try {
          const out = await ctx.adapter.archiveExtract(ctx.root, archivo.relPath, dest, false);
          ctx.notificar('Extraídos ' + (out.extracted || []).length + ' archivos en ' + out.destRelDir);
          if (ctx.onRefresh) ctx.onRefresh();
        } catch (e) {
          ctx.notificar('Extracción bloqueada: ' + e.message);
        }
      };
      head.appendChild(btnExt);
    }
    contenedor.appendChild(head);
    if (data.apkSummary) {
      const a = data.apkSummary;
      const card = el('div', { className: 'v-subpanel', style: { overflowWrap: 'anywhere', maxWidth: '100%' } });
      if (a.packageName) {
        card.appendChild(el('strong', {}, 'Paquete: ' + a.packageName + (a.versionName ? ' (v' + a.versionName + ')' : '')));
      }
      card.append(
        el('p', {}, 'AndroidManifest.xml: ' + (a.hasManifest ? 'Presente' : 'Ausente') + ' · DEX: ' + a.dexCount + ' · ABIs nativas: ' + ((a.nativeAbis || []).join(', ') || 'ninguna')),
        el('p', { className: 'muted-note' }, a.note)
      );
      if ((a.permissions || []).length) {
        card.appendChild(el('strong', {}, 'Permisos declarados (' + a.permissions.length + '):'));
        const ul = el('ul', { style: { margin: '6px 0 0 18px', fontSize: '12.5px' } });
        a.permissions.forEach((p) => ul.appendChild(el('li', {}, p)));
        card.appendChild(ul);
      }
      contenedor.appendChild(card);
    }
    (data.warnings || []).forEach((w) => contenedor.appendChild(el('div', { className: 'aero-callout-red' }, 'Aviso: ' + w)));
    const tbl = el('table', { className: 'v-table' });
    const th = el('tr');
    ['Entrada', 'Tamaño', 'Estado'].forEach((t) => th.appendChild(el('th', {}, t)));
    tbl.appendChild(th);
    (data.entries || []).slice(0, 500).forEach((it) => {
      const tr = el('tr');
      tr.append(
        el('td', {}, it.name),
        el('td', {}, it.isDir ? 'carpeta' : fmtSize(it.size)),
        el('td', {}, it.safe ? 'OK' : ('Bloqueado: ' + it.warning))
      );
      tbl.appendChild(tr);
    });
    const wrap = el('div', { className: 'v-table-wrap' });
    wrap.appendChild(tbl);
    contenedor.appendChild(wrap);
    const arcFit = V.attachTableAutoFit ? V.attachTableAutoFit(wrap, { minScale: 0.56 }) : { setUserScale() {}, destroy() {} };
    const arcPinch = V.attachPinchZoom ? V.attachPinchZoom(wrap, wrap, {
      minScale: 0.85, maxScale: 2.5, doubleTapScale: 1.5,
      onLiveScale: (s) => arcFit.setUserScale(s),
      onCommit: (s) => arcFit.setUserScale(s)
    }) : { destroy() {} };
    return {
      irA() {},
      cerrar() {
        arcPinch.destroy();
        arcFit.destroy();
      }
    };
  }
  register({ id: 'archive', nombre: 'Comprimidos (ZIP / RAR / 7Z / TAR / XZ)', extensiones: ['.zip', '.tar', '.gz', '.tgz', '.rar', '.7z', '.xz'], puedeEditar: false, abrir: openArchiveOrAPK });
  register({ id: 'apk', nombre: 'Inspector APK', extensiones: ['.apk'], puedeEditar: false, abrir: openArchiveOrAPK });

  // 6b. LECTOR EPUB REAL (epub.js BSD-2-Clause con CSS/tipografía/TOC/temas + respaldo Go readEPUB)
  register({
    id: 'epub',
    nombre: 'Libro EPUB',
    extensiones: ['.epub'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      let activeCleanup = () => {};
      let activeIrA = () => {};
      let closed = false;

      async function openFallbackGoReader(allowBackToRich) {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Abriendo libro EPUB (modo lectura simple)…';
        const book = await ctx.adapter.readEPUB(ctx.root, archivo.relPath);
        if (closed) return;
        contenedor.textContent = '';
        const memKey = 'fg_epub_' + archivo.relPath;
        let chIdx = Math.max(0, Math.min((book.chapters || []).length - 1, Number(localStorage.getItem(memKey) || '0')));
        let fontPx = 16;
        let theme = 'light';
        try { theme = localStorage.getItem('fg_epub_theme') || 'light'; } catch {}

        const bar = el('div', { className: 'v-toolbar' });
        const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Anterior');
        const sel = el('select', { className: 'aero-select sm', style: { maxWidth: '240px' } });
        (book.chapters || []).forEach((ch, i) => sel.appendChild(el('option', { value: String(i) }, (i + 1) + '. ' + ch.title)));
        const bNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Siguiente ›');
        const bDec = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Reducir letra' }, 'A−');
        const bInc = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Agrandar letra' }, 'A+');
        const bLight = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-epub-theme': 'light' }, '☀ Claro');
        const bSepia = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-epub-theme': 'sepia' }, '📜 Sepia');
        const bDark = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-epub-theme': 'dark' }, '🌙 Oscuro');
        bar.append(el('strong', {}, book.title + (book.author ? ' — ' + book.author : '')), bPrev, sel, bNext, bDec, bInc, bLight, bSepia, bDark);
        if (allowBackToRich) {
          const bRich = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Vista editorial (EPUB.js)');
          bRich.onclick = () => { openEpubJSReader().catch(() => {}); };
          bar.appendChild(bRich);
        }

        const reader = el('div', { className: 'v-epub-reader', style: { fontSize: fontPx + 'px', overflowWrap: 'anywhere' } });
        function applyTheme() {
          reader.className = 'v-epub-reader' + (theme === 'sepia' ? ' theme-sepia' : (theme === 'dark' ? ' theme-dark' : ''));
          bLight.className = 'pill-btn ' + (theme === 'light' ? 'blue' : 'silver') + ' sm';
          bSepia.className = 'pill-btn ' + (theme === 'sepia' ? 'blue' : 'silver') + ' sm';
          bDark.className = 'pill-btn ' + (theme === 'dark' ? 'blue' : 'silver') + ' sm';
          try { localStorage.setItem('fg_epub_theme', theme); } catch {}
        }
        bLight.onclick = () => { theme = 'light'; applyTheme(); };
        bSepia.onclick = () => { theme = 'sepia'; applyTheme(); };
        bDark.onclick = () => { theme = 'dark'; applyTheme(); };
        function showChapter(i) {
          if (!book.chapters || !book.chapters.length) { reader.textContent = 'Libro sin capítulos legibles.'; return; }
          chIdx = Math.max(0, Math.min(book.chapters.length - 1, i));
          sel.value = String(chIdx);
          bPrev.disabled = chIdx <= 0;
          bNext.disabled = chIdx >= book.chapters.length - 1;
          try { localStorage.setItem(memKey, String(chIdx)); } catch {}
          reader.textContent = '';

          if (chIdx === 0 && book.coverDataUri) {
            reader.appendChild(el('img', { src: book.coverDataUri, alt: 'Portada de ' + book.title, style: { maxHeight: '340px', marginBottom: '18px' } }));
          }
          const ch = book.chapters[chIdx];
          const firstHeading = Array.isArray(ch.blocks) && ch.blocks.length && (ch.blocks[0].kind === 'h1' || ch.blocks[0].kind === 'h2' || ch.blocks[0].kind === 'h3')
            ? String(ch.blocks[0].text || '').trim().toLowerCase()
            : '';
          if (ch.title && firstHeading !== String(ch.title).trim().toLowerCase()) {
            reader.appendChild(el('h2', { style: { marginTop: '0' } }, ch.title));
          }
          if (Array.isArray(ch.blocks) && ch.blocks.length) {
            ch.blocks.forEach((b) => {
              if (b.kind === 'img' && b.dataUri) {
                reader.appendChild(el('img', { src: b.dataUri, alt: b.alt || '' }));
              } else if (b.kind === 'h1' || b.kind === 'h2' || b.kind === 'h3') {
                reader.appendChild(el(b.kind, {}, b.text));
              } else if (b.kind === 'quote') {
                reader.appendChild(el('blockquote', { className: 'v-quote' }, b.text));
              } else if (b.kind === 'li') {
                reader.appendChild(el('div', { className: 'v-md-li' }, '• ' + b.text));
              } else if (b.text) {
                reader.appendChild(el('p', {}, b.text));
              }
            });
          } else {
            (ch.text || '').split('\n\n').forEach((para) => reader.appendChild(el('p', {}, para)));
          }
          reader.scrollTop = 0;
          if (ctx.informarPosicion) ctx.informarPosicion('chapter=' + chIdx);
        }
        bPrev.onclick = () => showChapter(chIdx - 1);
        bNext.onclick = () => showChapter(chIdx + 1);
        sel.onchange = () => showChapter(Number(sel.value));
        bDec.onclick = () => { fontPx = Math.max(12, fontPx - 2); reader.style.fontSize = fontPx + 'px'; };
        bInc.onclick = () => { fontPx = Math.min(28, fontPx + 2); reader.style.fontSize = fontPx + 'px'; };

        const unbindSwipe = V.attachSwipe ? V.attachSwipe(reader, () => {
          if (!book.chapters || chIdx >= book.chapters.length - 1) return false;
          showChapter(chIdx + 1);
          return true;
        }, () => {
          if (chIdx <= 0) return false;
          showChapter(chIdx - 1);
          return true;
        }) : null;
        const epubFallbackPinch = V.attachPinchZoom ? V.attachPinchZoom(reader, reader, {
          minScale: 0.75,
          maxScale: 2.2,
          doubleTapScale: 1.3,
          getScale: () => fontPx / 16,
          onLiveScale: (s) => {
            fontPx = Math.max(12, Math.min(32, Math.round(16 * s)));
            reader.style.fontSize = fontPx + 'px';
          },
          onCommit: (s) => {
            fontPx = Math.max(12, Math.min(32, Math.round(16 * s)));
            reader.style.fontSize = fontPx + 'px';
          }
        }) : { destroy() {} };
        const keyHandler = (ev) => {
          const tag = (ev.target && ev.target.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
          if (ev.key === 'ArrowRight') { ev.preventDefault(); showChapter(chIdx + 1); }
          else if (ev.key === 'ArrowLeft') { ev.preventDefault(); showChapter(chIdx - 1); }
        };
        document.addEventListener('keydown', keyHandler);
        const unbindEpubFallbackFit = V.observeAutoFit ? V.observeAutoFit(reader, () => {
          reader.querySelectorAll('img').forEach((im) => { im.style.maxWidth = '100%'; im.style.height = 'auto'; });
        }) : () => {};
        contenedor.append(bar, reader);
        applyTheme();
        showChapter(chIdx);
        activeIrA = (pos) => { if (String(pos).startsWith('chapter=')) showChapter(Number(String(pos).slice(8)) || 0); };
        activeCleanup = () => {
          unbindEpubFallbackFit();
          epubFallbackPinch.destroy();
          if (unbindSwipe) unbindSwipe();
          document.removeEventListener('keydown', keyHandler);
        };
      }

      async function openEpubJSReader() {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Renderizando libro EPUB (epub.js offline)…';
        const [ePub, buf] = await Promise.all([
          global.SuisoVendor.loadEpubJS(),
          V.fetchFileBuffer(archivo, ctx)
        ]);
        if (closed) return;

        const book = ePub(buf);
        await book.ready;
        if (closed) { try { book.destroy(); } catch {} return; }

        const meta = await book.loaded.metadata.catch(() => ({}));
        const nav = await book.loaded.navigation.catch(() => ({ toc: [] }));
        if (closed) { try { book.destroy(); } catch {} return; }

        let fontPx = 105; // %
        let theme = 'light';
        let flowMode = (global.innerWidth && global.innerWidth <= 720) ? 'paginated' : 'scrolled-doc';
        try { theme = localStorage.getItem('fg_epub_theme') || 'light'; } catch {}
        const cfiKey = 'fg_epub_cfi_' + archivo.relPath;
        let savedCfi = '';
        try { savedCfi = localStorage.getItem(cfiKey) || ''; } catch {}

        contenedor.textContent = '';
        const bar = el('div', { className: 'v-toolbar' });
        const titleTxt = (meta && meta.title) ? (meta.title + (meta.creator ? ' — ' + meta.creator : '')) : archivo.name;
        const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Anterior');
        const tocSel = el('select', { className: 'aero-select sm', style: { maxWidth: '240px' }, 'aria-label': 'Índice de capítulos' });
        const bNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Siguiente ›');
        const bDec = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Reducir letra' }, 'A−');
        const bInc = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Agrandar letra' }, 'A+');
        const bLight = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-epub-theme': 'light' }, '☀ Claro');
        const bSepia = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-epub-theme': 'sepia' }, '📜 Sepia');
        const bDark = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-epub-theme': 'dark' }, '🌙 Oscuro');
        const bFlow = el('button', { className: 'pill-btn silver sm', type: 'button' }, flowMode === 'scrolled-doc' ? 'Modo: Continuo' : 'Modo: Paginado');
        const bSimple = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Cambiar al lector de texto Go' }, 'Modo simple');
        bar.append(el('strong', {}, titleTxt), bPrev, tocSel, bNext, bDec, bInc, bLight, bSepia, bDark, bFlow, bSimple);

        // Aplanar TOC respetando niveles anidados usando textContent seguro.
        const flatToc = [];
        function walkToc(list, depth) {
          (list || []).forEach((it) => {
            if (it && it.href) {
              flatToc.push({ href: it.href, label: (depth > 0 ? '  '.repeat(Math.min(3, depth)) + '↳ ' : '') + String(it.label || it.href).trim() });
            }
            if (it && Array.isArray(it.subitems) && it.subitems.length) {
              walkToc(it.subitems, depth + 1);
            }
          });
        }
        walkToc(nav && nav.toc, 0);
        if (!flatToc.length && book.spine && Array.isArray(book.spine.spineItems)) {
          book.spine.spineItems.forEach((sp, i) => flatToc.push({ href: sp.href, label: 'Sección ' + (i + 1) }));
        }
        flatToc.forEach((it) => tocSel.appendChild(el('option', { value: it.href }, it.label)));

        const stageWrap = el('div', {
          className: 'v-epub-reader',
          style: { flex: '1 1 auto', minHeight: '320px', height: '100%', padding: '0', overflow: 'hidden', position: 'relative' }
        });
        contenedor.append(bar, stageWrap);

        function measureStageHeight() {
          const measured = Math.floor(stageWrap.clientHeight || 0);
          if (measured >= 280) return measured;
          const isDocked = !bar.parentNode || (bar.closest && bar.closest('.ex-viewer-tools-drawer, .m-viewer-tools-drawer'));
          const barRect = bar.getBoundingClientRect ? bar.getBoundingClientRect() : { bottom: 0, height: 0 };
          if (isDocked || !barRect.height) {
            return Math.max(320, Math.floor((global.innerHeight || 720) - 52));
          }
          const avail = Math.floor((global.innerHeight || 720) - Math.max(barRect.bottom || 110, 100) - 24);
          return Math.max(320, avail);
        }

        let rendition = null;
        function applyThemeAndFont() {
          stageWrap.className = 'v-epub-reader' + (theme === 'sepia' ? ' theme-sepia' : (theme === 'dark' ? ' theme-dark' : ''));
          stageWrap.style.background = theme === 'sepia' ? '#f5eedc' : (theme === 'dark' ? '#171c22' : '#ffffff');
          bLight.className = 'pill-btn ' + (theme === 'light' ? 'blue' : 'silver') + ' sm';
          bSepia.className = 'pill-btn ' + (theme === 'sepia' ? 'blue' : 'silver') + ' sm';
          bDark.className = 'pill-btn ' + (theme === 'dark' ? 'blue' : 'silver') + ' sm';
          try { localStorage.setItem('fg_epub_theme', theme); } catch {}
          if (rendition && rendition.themes) {
            rendition.themes.select(theme);
            rendition.themes.fontSize(fontPx + '%');
          }
        }

        async function mountRendition(targetLoc) {
          if (rendition) {
            try { rendition.destroy(); } catch {}
            rendition = null;
          }
          stageWrap.textContent = '';
          const stageH = measureStageHeight();
          rendition = book.renderTo(stageWrap, {
            width: '100%',
            height: stageH + 'px',
            flow: flowMode,
            manager: flowMode === 'scrolled-doc' ? 'continuous' : 'default',
            allowScriptedContent: false,
            allowPopups: false
          });
          rendition.themes.register('light', {
            body: { background: '#ffffff !important', color: '#1b2733 !important', 'line-height': '1.65', padding: '16px 24px !important', 'overflow-wrap': 'anywhere' },
            'a, a:link': { color: '#0d6ec2 !important' },
            'img, svg, table, pre': { 'max-width': '100% !important', 'box-sizing': 'border-box' },
            img: { height: 'auto !important' }
          });
          rendition.themes.register('sepia', {
            body: { background: '#f5eedc !important', color: '#3b2f1e !important', 'line-height': '1.65', padding: '16px 24px !important', 'overflow-wrap': 'anywhere' },
            'a, a:link': { color: '#8a5219 !important' },
            'img, svg, table, pre': { 'max-width': '100% !important', 'box-sizing': 'border-box' },
            img: { height: 'auto !important' }
          });
          rendition.themes.register('dark', {
            body: { background: '#171c22 !important', color: '#e4edf5 !important', 'line-height': '1.65', padding: '16px 24px !important', 'overflow-wrap': 'anywhere' },
            'a, a:link': { color: '#6ec1ff !important' },
            'img, svg, table, pre': { 'max-width': '100% !important', 'box-sizing': 'border-box' },
            img: { height: 'auto !important' }
          });
          rendition.on('relocated', (loc) => {
            if (loc && loc.start && loc.start.cfi) {
              savedCfi = loc.start.cfi;
              try { localStorage.setItem(cfiKey, savedCfi); } catch {}
              if (ctx.informarPosicion) ctx.informarPosicion('cfi=' + savedCfi);
            }
            if (loc && loc.start && loc.start.href) {
              const match = flatToc.find((it) => it.href === loc.start.href || it.href.split('#')[0] === loc.start.href);
              if (match) tocSel.value = match.href;
            }
          });
          // Reenviar teclado y gestos swipe desde el iframe interno de epub.js
          rendition.on('keydown', (ev) => {
            if (ev && ev.key === 'ArrowRight') { ev.preventDefault(); bNext.click(); }
            else if (ev && ev.key === 'ArrowLeft') { ev.preventDefault(); bPrev.click(); }
          });
          let epubTx = 0, epubTy = 0, epubPinchD = 0, epubPinchFont0 = fontPx;
          rendition.on('touchstart', (ev) => {
            if (ev && ev.touches && ev.touches.length === 2) {
              epubPinchD = Math.hypot(ev.touches[0].clientX - ev.touches[1].clientX, ev.touches[0].clientY - ev.touches[1].clientY);
              epubPinchFont0 = fontPx;
              return;
            }
            const t = ev && ev.changedTouches && ev.changedTouches[0];
            if (t) { epubTx = t.clientX; epubTy = t.clientY; epubPinchD = 0; }
          });
          rendition.on('touchmove', (ev) => {
            if (ev && ev.touches && ev.touches.length === 2 && epubPinchD > 10) {
              if (ev.preventDefault) ev.preventDefault();
              const d = Math.hypot(ev.touches[0].clientX - ev.touches[1].clientX, ev.touches[0].clientY - ev.touches[1].clientY);
              fontPx = Math.max(75, Math.min(200, Math.round(epubPinchFont0 * (d / epubPinchD))));
              if (rendition && rendition.themes) rendition.themes.fontSize(fontPx + '%');
            }
          });
          rendition.on('touchend', (ev) => {
            if (epubPinchD > 0) {
              if (!ev.touches || ev.touches.length === 0) epubPinchD = 0;
              return;
            }
            const t = ev && ev.changedTouches && ev.changedTouches[0];
            if (!t) return;
            const dx = t.clientX - epubTx;
            const dy = t.clientY - epubTy;
            if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
              if (dx < 0) bNext.click(); else bPrev.click();
            }
          });
          applyThemeAndFont();
          await rendition.display(targetLoc || undefined).catch(() => rendition.display());
          if (!closed && rendition && typeof rendition.resize === 'function') {
            const h2 = measureStageHeight();
            try { rendition.resize('100%', h2 + 'px'); } catch {}
          }
          const ifr = stageWrap.querySelector('iframe');
          if (!ifr) {
            throw new Error('epub.js no pudo montar el iframe de lectura');
          }
        }

        const unbindEpubFit = V.observeAutoFit ? V.observeAutoFit(stageWrap, ({ width }) => {
          if (closed || !rendition || typeof rendition.resize !== 'function') return;
          const rw = Math.max(240, Math.floor(width || stageWrap.clientWidth || global.innerWidth || 360));
          const rh = measureStageHeight();
          try { rendition.resize(rw, rh); } catch {}
        }) : () => {};

        bPrev.onclick = () => { if (rendition) rendition.prev(); };
        bNext.onclick = () => { if (rendition) rendition.next(); };
        tocSel.onchange = () => { if (rendition && tocSel.value) rendition.display(tocSel.value); };
        bDec.onclick = () => { fontPx = Math.max(75, fontPx - 10); applyThemeAndFont(); };
        bInc.onclick = () => { fontPx = Math.min(180, fontPx + 10); applyThemeAndFont(); };
        bLight.onclick = () => { theme = 'light'; applyThemeAndFont(); };
        bSepia.onclick = () => { theme = 'sepia'; applyThemeAndFont(); };
        bDark.onclick = () => { theme = 'dark'; applyThemeAndFont(); };
        bFlow.onclick = () => {
          flowMode = flowMode === 'scrolled-doc' ? 'paginated' : 'scrolled-doc';
          bFlow.textContent = flowMode === 'scrolled-doc' ? 'Modo: Continuo' : 'Modo: Paginado';
          mountRendition(savedCfi).catch(() => openFallbackGoReader(false));
        };
        bSimple.onclick = () => { openFallbackGoReader(true); };

        const unbindSwipe = V.attachSwipe ? V.attachSwipe(stageWrap, () => bNext.click(), () => bPrev.click()) : null;
        const keyHandler = (ev) => {
          const tag = (ev.target && ev.target.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
          if (ev.key === 'ArrowRight') { ev.preventDefault(); bNext.click(); }
          else if (ev.key === 'ArrowLeft') { ev.preventDefault(); bPrev.click(); }
        };
        document.addEventListener('keydown', keyHandler);

        activeIrA = (pos) => {
          const s = String(pos || '');
          if (rendition && s.startsWith('cfi=')) rendition.display(s.slice(4));
          else if (rendition && s.startsWith('chapter=')) {
            const idx = Number(s.slice(8)) || 0;
            if (flatToc[idx]) rendition.display(flatToc[idx].href);
          }
        };
        activeCleanup = () => {
          unbindEpubFit();
          if (unbindSwipe) unbindSwipe();
          document.removeEventListener('keydown', keyHandler);
          if (rendition) { try { rendition.destroy(); } catch {} rendition = null; }
          try { book.destroy(); } catch {}
        };

        await mountRendition(savedCfi);
      }

      try {
        if (!global.SuisoVendor || typeof global.SuisoVendor.loadEpubJS !== 'function') {
          throw new Error('epub.js no disponible');
        }
        await openEpubJSReader();
      } catch (_) {
        if (!closed) await openFallbackGoReader(false);
      }

      return {
        irA(pos) { activeIrA(pos); },
        cerrar() {
          closed = true;
          activeCleanup();
        }
      };
    }
  });

  // 6c. CÓMICS CBZ / CBR / CB7 (Go streaming rápido para CBZ + libarchive.js WASM offline para CBR RAR4/RAR5 y CB7 7z)
  register({
    id: 'cbz',
    nombre: 'Cómic CBZ / CBR / CB7',
    extensiones: ['.cbz', '.cbr', '.cb7'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = 'Abriendo cómic…';
      const ext = String(archivo.ext || '').toLowerCase() || (String(archivo.name || '').match(/\.[^.]+$/) || [''])[0].toLowerCase();
      let mode = 'go';
      let pageCount = 0;
      let wasmArchive = null;
      let wasmPages = []; // [{ name, compressedFile }]
      const blobUrlCache = new Map();
      let destroyed = false;

      async function openComicWithWasm() {
        contenedor.textContent = 'Extrayendo índice de cómic (libarchive WASM offline)…';
        const [{ Archive }, buf] = await Promise.all([
          global.SuisoVendor.loadLibArchive(),
          V.fetchFileBuffer(archivo, ctx)
        ]);
        const fObj = new File([buf], archivo.name || 'comic.cbr', { type: 'application/octet-stream' });
        wasmArchive = await Archive.open(fObj);
        const entries = await wasmArchive.getFilesArray();
        const imgs = [];
        entries.forEach((en) => {
          if (!en || !en.file || typeof en.file !== 'object' || typeof en.file.extract !== 'function') return;
          const rawName = en.file._path || ((en.path || '') + (en.file.name || ''));
          const cleanRel = safeArchiveRelPath(rawName);
          if (!cleanRel || !COMIC_IMG_RE.test(cleanRel)) return;
          if (cleanRel.startsWith('__MACOSX/') || cleanRel.split('/').pop().startsWith('._')) return;
          imgs.push({ name: cleanRel, compressedFile: en.file });
        });
        imgs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
        wasmPages = imgs;
        pageCount = imgs.length;
        mode = 'wasm';
      }

      if ((ext === '.cbr' || ext === '.cb7') && global.SuisoVendor && typeof global.SuisoVendor.loadLibArchive === 'function') {
        try {
          await openComicWithWasm();
        } catch (err) {
          if (ext === '.cbr' && ctx.adapter && typeof ctx.adapter.listCBZ === 'function') {
            const cb = await ctx.adapter.listCBZ(ctx.root, archivo.relPath);
            pageCount = cb.pageCount || 0;
            mode = 'go';
          } else {
            throw err;
          }
        }
      } else {
        try {
          const cb = await ctx.adapter.listCBZ(ctx.root, archivo.relPath);
          pageCount = cb.pageCount || 0;
          mode = 'go';
        } catch (err) {
          if (global.SuisoVendor && typeof global.SuisoVendor.loadLibArchive === 'function') {
            await openComicWithWasm();
          } else {
            throw err;
          }
        }
      }

      async function getPageSrc(idx) {
        if (mode === 'go') {
          return ctx.adapter.cbzPageURL(ctx.root, archivo.relPath, idx);
        }
        if (blobUrlCache.has(idx)) return blobUrlCache.get(idx);
        const entry = wasmPages[idx];
        if (!entry) return '';
        const extracted = await entry.compressedFile.extract();
        if (destroyed) return '';
        const typedBlob = new Blob([await extracted.arrayBuffer()], { type: guessImageMime(entry.name) });
        const url = URL.createObjectURL(typedBlob);
        blobUrlCache.set(idx, url);
        return url;
      }

      contenedor.textContent = '';
      const memKey = 'fg_cbz_' + archivo.relPath;
      let page = Math.max(0, Math.min(Math.max(0, pageCount - 1), Number(localStorage.getItem(memKey) || '0')));
      let cascade = false;
      let zoomPct = 0; // 0 = ajustar

      const bar = el('div', { className: 'v-toolbar' });
      const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Anterior');
      const lbl = el('strong');
      const bNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Siguiente ›');
      const slider = el('input', { type: 'range', min: '1', max: String(Math.max(1, pageCount)), value: String(page + 1), style: { width: '110px' }, 'aria-label': 'Ir a página' });
      const bZoomOut = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Alejar' }, '−');
      const zoomLbl = el('span', { className: 'muted-note' }, 'Ajustar');
      const bZoomIn = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Acercar' }, '+');
      const bMode = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Modo cascada');
      bar.append(bPrev, lbl, bNext, slider, bZoomOut, zoomLbl, bZoomIn, bMode);
      if (mode === 'wasm') {
        bar.appendChild(el('span', { className: 'muted-note' }, 'WASM offline'));
      }

      const stage = el('div', { className: 'v-comic-stage' });
      const floatPill = V.createFloatingIndicator ? V.createFloatingIndicator(contenedor) : { show() {}, destroy() {} };
      let observer = null;

      function applyImgSize(img) {
        stage.classList.toggle('v-comic-single', !cascade);
        if (zoomPct <= 0) {
          if (cascade) {
            img.style.width = '100%';
            img.style.height = 'auto';
            img.style.maxWidth = '100%';
            img.style.maxHeight = 'none';
            img.style.objectFit = 'contain';
          } else {
            img.style.width = 'auto';
            img.style.height = 'auto';
            img.style.maxWidth = '100%';
            img.style.maxHeight = Math.max(220, Math.floor(stage.clientHeight || (global.innerHeight || 640) - 48)) + 'px';
            img.style.objectFit = 'contain';
          }
        } else {
          img.style.maxWidth = 'none';
          img.style.maxHeight = 'none';
          img.style.height = 'auto';
          img.style.objectFit = '';
          img.style.width = zoomPct + '%';
        }
      }

      function loadImgElement(imgEl, idx) {
        if (!imgEl || imgEl.dataset.loaded === '1') return;
        imgEl.dataset.loaded = '1';
        getPageSrc(idx).then((src) => {
          if (destroyed || !src) return;
          imgEl.setAttribute('src', src);
          imgEl.style.minHeight = '';
        }).catch(() => {
          imgEl.dataset.loaded = '0';
        });
      }

      function draw() {
        if (observer) { observer.disconnect(); observer = null; }
        stage.textContent = '';
        zoomLbl.textContent = zoomPct <= 0 ? 'Ajustar' : (zoomPct + ' %');
        if (!pageCount) { stage.textContent = 'No se encontraron páginas de imagen en el cómic.'; return; }
        lbl.textContent = 'Pág. ' + (page + 1) + ' / ' + pageCount;
        floatPill.show((page + 1) + ' / ' + pageCount);
        slider.value = String(page + 1);
        bPrev.disabled = !cascade && page <= 0;
        bNext.disabled = !cascade && page >= pageCount - 1;
        try { localStorage.setItem(memKey, String(page)); } catch {}

        if (cascade) {
          const imgs = [];
          for (let i = 0; i < pageCount; i++) {
            const img = el('img', {
              alt: 'Página ' + (i + 1),
              className: 'v-comic-img',
              loading: 'lazy',
              'data-pg': String(i),
              style: { minHeight: '280px' }
            });
            applyImgSize(img);
            stage.appendChild(img);
            imgs.push(img);
          }
          if (typeof IntersectionObserver !== 'undefined') {
            observer = new IntersectionObserver((entries) => {
              entries.forEach((en) => {
                if (en.isIntersecting) {
                  const im = en.target;
                  const p = Number(im.getAttribute('data-pg') || '0');
                  loadImgElement(im, p);
                  page = p;
                  lbl.textContent = 'Pág. ' + (p + 1) + ' / ' + pageCount;
                  slider.value = String(p + 1);
                  try { localStorage.setItem(memKey, String(p)); } catch {}
                }
              });
            }, { root: stage, rootMargin: '600px 0px' });
            imgs.forEach((im) => observer.observe(im));
          } else {
            imgs.forEach((im, i) => loadImgElement(im, i));
          }
          if (imgs[page]) {
            loadImgElement(imgs[page], page);
            if (page > 0) imgs[page].scrollIntoView({ block: 'start' });
          }
        } else {
          const img = el('img', {
            alt: 'Página ' + (page + 1),
            className: 'v-comic-img',
            style: { cursor: 'pointer' }
          });
          applyImgSize(img);
          img.onclick = (ev) => {
            const rect = img.getBoundingClientRect();
            const relX = (ev.clientX - rect.left) / Math.max(1, rect.width);
            if (relX < 0.3) { if (page > 0) { page--; draw(); } }
            else { if (page < pageCount - 1) { page++; draw(); } }
          };
          stage.appendChild(img);
          stage.scrollTop = 0;
          loadImgElement(img, page);
          // Precargar página siguiente en caché para paso instantáneo.
          if (page + 1 < pageCount) {
            getPageSrc(page + 1).then((nextUrl) => {
              if (!destroyed && nextUrl) {
                const pre = new Image();
                pre.src = nextUrl;
              }
            }).catch(() => {});
          }
        }
        if (ctx.informarPosicion) ctx.informarPosicion('page=' + page);
      }

      bPrev.onclick = () => { if (page > 0) { page--; draw(); } };
      bNext.onclick = () => { if (page < pageCount - 1) { page++; draw(); } };
      slider.onchange = () => { page = Math.max(0, Math.min(pageCount - 1, Number(slider.value) - 1)); draw(); };
      bZoomIn.onclick = () => { zoomPct = zoomPct <= 0 ? 120 : Math.min(240, zoomPct + 20); draw(); };
      bZoomOut.onclick = () => { zoomPct = zoomPct <= 60 ? 0 : Math.max(0, zoomPct - 20); draw(); };
      bMode.onclick = () => { cascade = !cascade; bMode.textContent = cascade ? 'Modo página' : 'Modo cascada'; draw(); };

      const cbzPinch = V.attachPinchZoom ? V.attachPinchZoom(stage, stage, {
        mode: 'callback',
        minScale: 1,
        maxScale: 3.5,
        doubleTapScale: 1.9,
        getScale: () => (zoomPct <= 0 ? 1 : zoomPct / 100),
        onLiveScale: (s) => {
          const imgs = stage.querySelectorAll('img.v-comic-img');
          imgs.forEach((im) => {
            if (s <= 1.03) { im.style.width = ''; im.style.maxWidth = '100%'; }
            else { im.style.maxWidth = 'none'; im.style.width = Math.round(s * 100) + '%'; }
          });
        },
        onCommit: (s) => {
          zoomPct = s <= 1.03 ? 0 : Math.min(350, Math.round(s * 100));
          zoomLbl.textContent = zoomPct <= 0 ? 'Ajustar' : (zoomPct + ' %');
          stage.querySelectorAll('img.v-comic-img').forEach((im) => applyImgSize(im));
        }
      }) : { destroy() {} };

      const unbindSwipe = V.attachSwipe ? V.attachSwipe(stage, () => {
        if (cascade) return false;
        if (page < pageCount - 1) { page++; draw(); return true; }
        return false;
      }, () => {
        if (cascade) return false;
        if (page > 0) { page--; draw(); return true; }
        return false;
      }) : null;
      const keyHandler = (ev) => {
        if (cascade) return;
        const tag = (ev.target && ev.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea') return;
        if (ev.key === 'ArrowRight' || ev.key === 'PageDown' || ev.key === ' ') { ev.preventDefault(); if (page < pageCount - 1) { page++; draw(); } }
        else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); if (page > 0) { page--; draw(); } }
      };
      const unbindComicFit = V.observeAutoFit ? V.observeAutoFit(stage, () => {
        stage.querySelectorAll('img.v-comic-img').forEach((im) => applyImgSize(im));
      }) : () => {};
      document.addEventListener('keydown', keyHandler);
      contenedor.append(bar, stage);
      draw();
      return {
        irA(pos) { if (String(pos).startsWith('page=')) { page = Math.max(0, Math.min(pageCount - 1, Number(String(pos).slice(5)) || 0)); draw(); } },
        cerrar() {
          destroyed = true;
          unbindComicFit();
          cbzPinch.destroy();
          floatPill.destroy();
          if (observer) { observer.disconnect(); observer = null; }
          if (unbindSwipe) unbindSwipe();
          document.removeEventListener('keydown', keyHandler);
          blobUrlCache.forEach((url) => { try { URL.revokeObjectURL(url); } catch {} });
          blobUrlCache.clear();
          if (wasmArchive) { try { wasmArchive.close(); } catch {} wasmArchive = null; }
        }
      };
    }
  });

  // 7. OFFICE Y PLANILLAS (EXCEL .xlsx/.xls/.ods con SheetJS + edición quirúrgica Go,
  //    WORD .docx con docx-preview + edición quirúrgica Go, POWERPOINT .pptx pantalla completa)
  register({
    id: 'xlsx',
    nombre: 'Hoja de cálculo (.xlsx/.xls/.ods)',
    extensiones: ['.xlsx', '.xls', '.ods', '.xlsm', '.xlsb', '.fods'],
    puedeEditar: true,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = 'Leyendo hoja de cálculo…';
      const isXlsx = String(archivo.ext || archivo.name || '').toLowerCase().endsWith('.xlsx');
      const canSurgicalEdit = isXlsx && ctx.puedeGuardar !== false && !ctx.standalone && ctx.adapter && ctx.adapter.readXLSX;

      let editMode = false;
      let activeCleanup = () => {};
      let closed = false;

      async function renderSheetJSView() {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Cargando planilla con SheetJS offline…';
        const [XLSX, buf] = await Promise.all([
          global.SuisoVendor.loadSheetJS(),
          V.fetchFileBuffer(archivo, ctx)
        ]);
        if (closed) return;
        const wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: true, cellFormula: true });
        contenedor.textContent = '';

        const bar = el('div', { className: 'v-toolbar' });
        const sheetTabs = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '5px', alignItems: 'center' } });
        const searchInp = el('input', { type: 'search', className: 'aero-input', placeholder: 'Filtrar filas…', style: { maxWidth: '190px', minHeight: '34px', padding: '4px 8px' } });
        const bFitSheet = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Ajustar tabla');
        const metaLbl = el('span', { className: 'muted-note' });
        bar.append(sheetTabs, searchInp, bFitSheet, metaLbl);
        if (canSurgicalEdit) {
          const btnEdit = el('button', { className: 'pill-btn blue sm', type: 'button' }, '✎ Editar celdas (.xlsx)');
          btnEdit.onclick = () => { editMode = true; renderSurgicalEditor(); };
          bar.appendChild(btnEdit);
        }
        let hasFormulas = false;
        (wb.SheetNames || []).forEach((sn) => {
          const ws = wb.Sheets[sn];
          if (!ws) return;
          Object.keys(ws).forEach((k) => { if (!k.startsWith('!') && ws[k] && ws[k].f) hasFormulas = true; });
        });
        const formulaNotice = hasFormulas
          ? el('div', { className: 'info-note', style: { margin: '6px 0' } }, 'ℹ️ Esta planilla tiene fórmulas: se muestran los valores cacheados y las fórmulas originales se conservan intactas al guardar.')
          : null;

        const host = el('div', { className: 'v-table-wrap' });
        if (formulaNotice) contenedor.append(bar, formulaNotice, host);
        else contenedor.append(bar, host);
        const sheetFit = V.attachTableAutoFit ? V.attachTableAutoFit(host, {
          minScale: 0.56,
          onChange: (on) => {
            bFitSheet.textContent = on ? 'Ajustar tabla' : 'Tabla 100 %';
            bFitSheet.className = 'pill-btn ' + (on ? 'blue' : 'silver') + ' sm';
          }
        }) : { refit() {}, setAutoFit() {}, setUserScale() {}, isAutoFit: () => false, destroy() {} };
        bFitSheet.onclick = () => sheetFit.setAutoFit(!sheetFit.isAutoFit());
        const sheetPinch = V.attachPinchZoom ? V.attachPinchZoom(host, host, {
          minScale: 0.85,
          maxScale: 2.5,
          doubleTapScale: 1.5,
          onLiveScale: (s) => sheetFit.setUserScale(s),
          onCommit: (s) => sheetFit.setUserScale(s)
        }) : { destroy() {} };
        activeCleanup = () => {
          sheetPinch.destroy();
          sheetFit.destroy();
        };

        let activeName = (wb.SheetNames && wb.SheetNames[0]) || '';
        let rowLimit = 400;

        function drawSheet(name, filterText) {
          activeName = name;
          sheetTabs.querySelectorAll('button').forEach((b) => {
            b.className = 'pill-btn ' + (b.dataset.sheet === name ? 'blue' : 'silver') + ' sm';
          });
          host.textContent = '';
          const ws = wb.Sheets[name];
          if (!ws || !ws['!ref']) {
            host.appendChild(el('p', { className: 'muted-note', style: { padding: '14px' } }, 'Esta hoja está vacía.'));
            metaLbl.textContent = '0 filas';
            return;
          }
          const range = XLSX.utils.decode_range(ws['!ref']);
          const totalRows = range.e.r - range.s.r + 1;
          const totalCols = Math.min(range.e.c - range.s.c + 1, 80);

          // Mapa de celdas combinadas (!merges)
          const mergeStart = Object.create(null);
          const mergeCovered = Object.create(null);
          (ws['!merges'] || []).forEach((m) => {
            const k0 = m.s.r + ':' + m.s.c;
            mergeStart[k0] = { rowSpan: m.e.r - m.s.r + 1, colSpan: m.e.c - m.s.c + 1 };
            for (let r = m.s.r; r <= m.e.r; r++) {
              for (let c = m.s.c; c <= m.e.c; c++) {
                if (r !== m.s.r || c !== m.s.c) mergeCovered[r + ':' + c] = true;
              }
            }
          });

          const tbl = el('table', { className: 'v-table' });
          const needle = (filterText || '').trim().toLowerCase();
          let shown = 0;
          const maxR = Math.min(range.e.r, range.s.r + rowLimit - 1);

          // Encabezado de columnas (A, B, C...)
          const hdrRow = el('tr');
          hdrRow.appendChild(el('th', { style: { width: '38px', textAlign: 'center', color: '#587890' } }, '#'));
          for (let c = range.s.c; c < range.s.c + totalCols; c++) {
            hdrRow.appendChild(el('th', {}, XLSX.utils.encode_col(c)));
          }
          tbl.appendChild(hdrRow);

          for (let r = range.s.r; r <= maxR; r++) {
            const rowTexts = [];
            for (let c = range.s.c; c < range.s.c + totalCols; c++) {
              const cell = ws[XLSX.utils.encode_cell({ r, c })];
              const txt = cell ? (cell.w != null ? String(cell.w) : (cell.v != null ? String(cell.v) : '')) : '';
              rowTexts.push(txt);
            }
            if (needle && !rowTexts.join(' ').toLowerCase().includes(needle)) continue;
            const tr = el('tr');
            tr.appendChild(el('td', { style: { background: '#f1f8fd', color: '#587890', textAlign: 'center', fontWeight: '700' } }, String(r + 1)));
            for (let c = range.s.c; c < range.s.c + totalCols; c++) {
              const key = r + ':' + c;
              if (mergeCovered[key]) continue;
              const cell = ws[XLSX.utils.encode_cell({ r, c })];
              const txt = cell ? (cell.w != null ? String(cell.w) : (cell.v instanceof Date ? cell.v.toLocaleDateString('es-AR') : (cell.v != null ? String(cell.v) : ''))) : '';
              const td = el('td', {}, txt);
              if (mergeStart[key]) {
                if (mergeStart[key].rowSpan > 1) td.rowSpan = mergeStart[key].rowSpan;
                if (mergeStart[key].colSpan > 1) td.colSpan = mergeStart[key].colSpan;
              }
              if (cell && cell.f) {
                td.className = 'v-cell-formula';
                td.title = 'Fórmula: =' + cell.f;
              }
              if (cell && cell.t === 'n') td.style.textAlign = 'right';
              tr.appendChild(td);
            }
            tbl.appendChild(tr);
            shown++;
          }
          host.appendChild(tbl);
          sheetFit.refit();
          metaLbl.textContent = shown + ' de ' + totalRows + ' filas · ' + totalCols + ' col.';
          if (range.s.r + rowLimit <= range.e.r && !needle) {
            const moreBtn = el('button', { className: 'pill-btn silver sm', type: 'button', style: { margin: '10px' } }, 'Mostrar más filas (+400)');
            moreBtn.onclick = () => { rowLimit += 400; drawSheet(activeName, searchInp.value); };
            host.appendChild(moreBtn);
          }
        }

        (wb.SheetNames || []).forEach((nm) => {
          const b = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-sheet': nm }, nm);
          b.onclick = () => { rowLimit = 400; drawSheet(nm, searchInp.value); };
          sheetTabs.appendChild(b);
        });
        searchInp.oninput = () => drawSheet(activeName, searchInp.value);
        if (activeName) drawSheet(activeName, '');
      }

      async function renderSurgicalEditor() {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Cargando editor quirúrgico (.xlsx)…';
        const wb = await ctx.adapter.readXLSX(ctx.root, archivo.relPath);
        if (closed) return;
        contenedor.textContent = '';
        if (wb.hasFormulas || wb.formulaNote) {
          contenedor.appendChild(el('div', { className: 'aero-callout-blue' }, wb.formulaNote || 'Excel no recalcula fórmulas: se muestran los valores cacheados y las fórmulas se conservan intactas.'));
        }
        const pendingEdits = new Map();
        const tabs = el('div', { className: 'v-toolbar' });
        const btnView = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Volver a vista');
        btnView.onclick = () => { editMode = false; openMain(); };
        const btnSave = el('button', { className: 'pill-btn green sm', type: 'button' }, 'Guardar celdas editadas');
        tabs.appendChild(btnView);
        const sheetHost = el('div', { className: 'v-table-wrap' });
        const editFit = V.attachTableAutoFit ? V.attachTableAutoFit(sheetHost, { minScale: 0.62 }) : { refit() {}, destroy() {} };
        activeCleanup = () => editFit.destroy();
        let activeIdx = 0;

        function renderSheet(idx) {
          activeIdx = idx;
          sheetHost.textContent = '';
          const sh = wb.sheets[idx];
          if (!sh) return;
          const tbl = el('table', { className: 'v-table' });
          (sh.rows || []).forEach((row) => {
            const tr = el('tr');
            row.forEach((cell) => {
              const td = el('td', { title: cell.ref + (cell.hasFormula ? ' (fórmula protegida: =' + cell.formula + ')' : '') });
              const inp = el('input', {
                className: 'v-cell-input' + (cell.hasFormula ? ' v-cell-formula' : ''),
                value: cell.value
              });
              if (cell.hasFormula) {
                inp.readOnly = true;
                td.appendChild(el('span', { className: 'muted-note' }, 'fx '));
              } else {
                inp.onchange = () => pendingEdits.set(idx + ':' + cell.ref, { sheetIndex: idx, cellRef: cell.ref, value: inp.value });
              }
              td.appendChild(inp);
              tr.appendChild(td);
            });
            tbl.appendChild(tr);
          });
          sheetHost.appendChild(tbl);
          editFit.refit();
        }

        (wb.sheets || []).forEach((sh, i) => {
          const b = el('button', { className: 'pill-btn silver sm', type: 'button' }, sh.name || ('Hoja ' + (i + 1)));
          b.onclick = () => renderSheet(i);
          tabs.appendChild(b);
        });
        btnSave.onclick = async () => {
          if (!pendingEdits.size) { ctx.notificar('No modificaste ninguna celda.'); return; }
          await ctx.adapter.editXLSX(ctx.root, archivo.relPath, Array.from(pendingEdits.values()), wb.version);
          pendingEdits.clear();
          ctx.notificar('Celdas guardadas conservando estilos, gráficos e imágenes (con respaldo en historial).');
        };
        tabs.appendChild(btnSave);
        contenedor.append(tabs, sheetHost);
        if (wb.sheets.length) renderSheet(activeIdx);
      }

      async function openMain() {
        if (editMode && canSurgicalEdit) {
          await renderSurgicalEditor();
          return;
        }
        try {
          if (!global.SuisoVendor || !global.SuisoVendor.loadSheetJS) throw new Error('SheetJS no disponible');
          await renderSheetJSView();
        } catch (err) {
          if (isXlsx && ctx.adapter && ctx.adapter.readXLSX) {
            await renderSurgicalEditor();
          } else {
            contenedor.textContent = 'No se pudo abrir la planilla: ' + (err && err.message || err);
          }
        }
      }

      await openMain();
      return { irA() {}, cerrar() { closed = true; activeCleanup(); } };
    }
  });

  register({
    id: 'docx',
    nombre: 'Word (.docx)',
    extensiones: ['.docx'],
    puedeEditar: true,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = 'Abriendo documento Word…';
      const canEdit = ctx.puedeGuardar !== false && !ctx.standalone && ctx.adapter && ctx.adapter.readDOCX;
      let activeCleanup = () => {};
      let closed = false;

      async function renderFaithfulDocx() {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Renderizando documento Word (docx-preview offline)…';
        const [docxLib, buf] = await Promise.all([
          global.SuisoVendor.loadDocxPreview(),
          V.fetchFileBuffer(archivo, ctx)
        ]);
        if (closed) return;
        contenedor.textContent = '';

        let zoomPct = 100;
        const bar = el('div', { className: 'v-toolbar' });
        const bOut = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Alejar' }, '−');
        const lblZ = el('span', { className: 'muted-note' }, '100 %');
        const bIn = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Acercar' }, '+');
        bar.append(bOut, lblZ, bIn, el('span', { className: 'muted-note' }, 'Vista fiel Word offline'));
        if (canEdit) {
          const btnEdit = el('button', { className: 'pill-btn blue sm', type: 'button' }, '✎ Editar párrafos');
          btnEdit.onclick = () => renderParagraphEditor();
          bar.appendChild(btnEdit);
        }

        const stage = el('div', { className: 'v-docx-render' });
        const scratch = el('div', { style: { display: 'none' } });
        const frame = el('iframe', {
          className: 'v-docx-frame',
          sandbox: '',
          title: 'Vista previa de Word (aislada)',
          style: { width: '100%', flex: '1 1 auto', minHeight: '78dvh', height: '100%', border: '0', background: '#ffffff', borderRadius: '0' }
        });
        stage.append(frame);
        contenedor.append(bar, stage);

        await docxLib.renderAsync(buf, scratch, null, {
          inWrapper: true,
          ignoreWidth: true,
          ignoreHeight: true,
          ignoreFonts: false,
          breakPages: true,
          useBase64URL: true
        });
        // M-12: montar el HTML/CSS generado por docx-preview dentro de iframe sandbox=""
        // (sin scripts, sin allow-same-origin, sin acceso a tokens ni DOM principal)
        // con autoajuste responsive vertical inyectado directamente en srcdoc.
        const extractedStyles = [];
        scratch.querySelectorAll('style').forEach((s) => {
          extractedStyles.push(s.textContent || '');
          s.remove();
        });
        const cleanMarkup = scratch.innerHTML.replace(/<script\b[\s\S]*?<\/script>/gi, '');
        scratch.textContent = '';
        const responsiveCss =
          'html,body{margin:0;padding:0;width:100%;max-width:100%;overflow-x:hidden;background:#fff;color:#1a2430;font-family:system-ui,-apple-system,sans-serif;-webkit-text-size-adjust:100%}' +
          '#doc-zoom{width:100%;max-width:100%;box-sizing:border-box}' +
          '.docx-wrapper{background:transparent!important;padding:0!important;margin:0!important;width:100%!important;min-width:0!important;display:block!important}' +
          '.docx-wrapper>section.docx{width:100%!important;max-width:100%!important;min-width:0!important;min-height:auto!important;margin:0 auto 10px!important;padding:clamp(12px,4vw,36px) clamp(12px,4.5vw,44px)!important;box-sizing:border-box!important;box-shadow:none!important;overflow-wrap:anywhere!important;word-break:break-word!important}' +
          '.docx-wrapper p,.docx-wrapper span,.docx-wrapper li,.docx-wrapper div{max-width:100%!important;overflow-wrap:anywhere}' +
          '.docx-wrapper table{max-width:100%!important;width:100%!important;display:block;overflow-x:auto;border-collapse:collapse}' +
          '.docx-wrapper img,.docx-wrapper svg{max-width:100%!important;height:auto!important}' +
          '@media (min-width:900px){body{background:#eef3f8;padding:12px 0}.docx-wrapper>section.docx{max-width:860px!important;box-shadow:0 3px 14px rgba(14,52,84,0.12)!important}}';
        frame.srcdoc = '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width,initial-scale=1">' +
          '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'; font-src data:;">' +
          '<style>' + extractedStyles.join('\n') + '\n' + responsiveCss + '</style></head><body><div id="doc-zoom">' + cleanMarkup + '</div></body></html>';

        function applyZoom() {
          lblZ.textContent = zoomPct + ' %';
          const stageH = Math.max(240, Math.floor(stage.clientHeight || (global.innerHeight || 640) - 56));
          frame.style.width = zoomPct > 100 ? (zoomPct + '%') : '100%';
          frame.style.minHeight = Math.round(stageH * Math.max(1, zoomPct / 100)) + 'px';
        }
        const unbindDocxFit = V.observeAutoFit ? V.observeAutoFit(stage, () => applyZoom()) : () => {};
        const docxPinch = V.attachPinchZoom ? V.attachPinchZoom(stage, frame, {
          mode: 'callback',
          minScale: 1,
          maxScale: 3,
          doubleTapScale: 1.85,
          getScale: () => zoomPct / 100,
          onCommit: (s) => {
            zoomPct = s <= 1.03 ? 100 : Math.min(300, Math.round(s * 100));
            applyZoom();
          }
        }) : { destroy() {} };
        activeCleanup = () => {
          unbindDocxFit();
          docxPinch.destroy();
        };
        bIn.onclick = () => { zoomPct = Math.min(300, zoomPct + 20); applyZoom(); };
        bOut.onclick = () => { zoomPct = Math.max(100, zoomPct - 20); applyZoom(); };
      }

      async function renderParagraphEditor() {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Cargando editor rápido de párrafos…';
        const doc = await ctx.adapter.readDOCX(ctx.root, archivo.relPath);
        if (closed) return;
        contenedor.textContent = '';
        const edits = new Map();
        const bar = el('div', { className: 'v-toolbar' });
        const btnBack = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Volver a vista Word');
        btnBack.onclick = () => openMain();
        const btnSave = el('button', { className: 'pill-btn green sm', type: 'button' }, 'Guardar correcciones');
        bar.append(btnBack, el('span', { className: 'muted-note' }, (doc.paragraphs || []).length + ' párrafo(s) · ' + (doc.tables || []).length + ' tabla(s)'), btnSave);
        contenedor.appendChild(bar);

        const bodyWrap = el('div', { className: 'v-text-pane v-wrap-on' });
        const tblFits = [];
        (doc.paragraphs || []).forEach((p) => {
          const ta = el('textarea', { className: 'v-docx-para', rows: Math.max(1, Math.min(6, Math.ceil((p.text || '').length / 90))) });
          ta.value = p.text;
          ta.onchange = () => edits.set(p.index, { index: p.index, text: ta.value });
          bodyWrap.appendChild(ta);
        });
        (doc.tables || []).forEach((tb) => {
          const tw = el('div', { className: 'v-table-wrap', style: { flex: 'none', marginTop: '10px', minHeight: '0' } });
          const table = el('table', { className: 'v-table' });
          (tb.rows || []).forEach((r) => {
            const tr = el('tr');
            r.forEach((c) => tr.appendChild(el('td', {}, c)));
            table.appendChild(tr);
          });
          tw.appendChild(table);
          bodyWrap.appendChild(tw);
          if (V.attachTableAutoFit) tblFits.push(V.attachTableAutoFit(tw, { minScale: 0.58 }));
        });
        (doc.images || []).forEach((im) => {
          bodyWrap.appendChild(el('img', { src: im.dataUri, alt: im.name, className: 'v-image-preview', style: { marginTop: '10px' } }));
        });
        contenedor.appendChild(bodyWrap);
        activeCleanup = () => { tblFits.forEach((c) => { try { c.destroy(); } catch {} }); };

        btnSave.onclick = async () => {
          if (!edits.size) { ctx.notificar('No hay cambios en párrafos.'); return; }
          await ctx.adapter.editDOCX(ctx.root, archivo.relPath, Array.from(edits.values()), doc.version);
          edits.clear();
          ctx.notificar('Documento guardado conservando formato, tablas e imágenes (con respaldo).');
        };
      }

      async function openMain() {
        try {
          if (!global.SuisoVendor || !global.SuisoVendor.loadDocxPreview) throw new Error('docx-preview no disponible');
          await renderFaithfulDocx();
        } catch (_) {
          await renderParagraphEditor();
        }
      }

      await openMain();
      return { irA() {}, cerrar() { closed = true; activeCleanup(); } };
    }
  });

  register({
    id: 'pptx',
    nombre: 'PowerPoint (.pptx)',
    extensiones: ['.pptx'],
    puedeEditar: true,
    async abrir(contenedor, archivo, ctx) {
      const canEdit = ctx.puedeGuardar !== false && !ctx.standalone && ctx.adapter && typeof ctx.adapter.readPPTX === 'function';
      let loAvailable = false;
      const isAndroid = !!(global.__FG_ENGINE__ && global.__FG_ENGINE__.platform === 'android');
      if (!isAndroid && ctx.adapter && typeof ctx.adapter.officeCapabilities === 'function') {
        try {
          const caps = await ctx.adapter.officeCapabilities();
          loAvailable = !!(caps && caps.available);
        } catch {}
      }

      let closed = false;
      let activeCleanup = () => {};
      let activeIrA = () => {};
      let currentSlideIdx = 0;

      async function openLibreOfficeMode() {
        activeCleanup();
        activeCleanup = () => {};
        const btnCanvas = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Vista Canvas (PptxViewJS)');
        btnCanvas.onclick = () => { openCanvasMode().catch(() => openSurgicalGoMode(false)); };
        const extraBtns = [btnCanvas];
        if (canEdit) {
          const btnEdit = el('button', { className: 'pill-btn blue sm', type: 'button' }, '✎ Editar textos');
          btnEdit.onclick = () => { openSurgicalGoMode(true); };
          extraBtns.push(btnEdit);
        }
        const handle = await V.renderPDFViewer(contenedor, archivo, ctx, {
          loadingText: 'Convirtiendo presentación con LibreOffice local…',
          badgeText: 'Fidelidad LibreOffice local',
          memKey: 'fg_pptx_lo_' + archivo.relPath,
          extraButtons: extraBtns,
          enablePdfLibStudio: false,
          loadBuffer: () => ctx.adapter.fetchOfficePdfBuffer(ctx.root, archivo.relPath),
          fallbackUrl: ctx.adapter.officePdfURL ? ctx.adapter.officePdfURL(ctx.root, archivo.relPath) : archivo.url,
          onError: async () => {
            if (!closed) await openCanvasMode().catch(() => openSurgicalGoMode(false));
            return { irA() {}, cerrar() {} };
          }
        });
        if (closed) { if (handle && handle.cerrar) handle.cerrar(); return; }
        activeIrA = (pos) => { if (handle && handle.irA) handle.irA(pos); };
        activeCleanup = () => { if (handle && handle.cerrar) handle.cerrar(); };
      }

      async function openSurgicalGoMode(openEditorInitially) {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Leyendo presentación PowerPoint (editor quirúrgico Go)…';
        const pres = await ctx.adapter.readPPTX(ctx.root, archivo.relPath);
        if (closed) return;
        contenedor.textContent = '';
        const edits = new Map();
        let idx = Math.max(0, Math.min(Math.max(0, (pres.slides || []).length - 1), currentSlideIdx));
        let showEditor = !!openEditorInitially;

        const bar = el('div', { className: 'v-toolbar' + (showEditor ? ' v-toolbar-pinned' : '') });
        const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Anterior');
        const lbl = el('strong');
        const bNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Siguiente ›');
        const bBackCanvas = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Vista fiel Canvas');
        bBackCanvas.onclick = () => { openCanvasMode().catch(() => {}); };
        bar.append(bPrev, lbl, bNext, bBackCanvas);

        const bToggleEdit = el('button', { className: 'pill-btn silver sm', type: 'button' }, showEditor ? 'Ocultar editor' : '✎ Editar textos');
        const bSave = el('button', { className: 'pill-btn green sm' + (showEditor ? '' : ' hidden'), type: 'button' }, 'Guardar textos');
        if (canEdit) bar.append(bToggleEdit, bSave);
        if (loAvailable) {
          const bLO = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Fidelidad LibreOffice');
          bLO.onclick = () => { openLibreOfficeMode(); };
          bar.appendChild(bLO);
        }

        const stageWrap = el('div', { className: 'v-pptx-wrap' });
        const stage = el('div', { className: 'v-pptx-stage' });
        const slideAR = (pres.aspectRatio && pres.aspectRatio > 0.5 && pres.aspectRatio < 3) ? pres.aspectRatio : (16 / 9);
        stage.style.aspectRatio = slideAR.toFixed(4);
        stageWrap.appendChild(stage);

        function fitGoSlide() {
          const pad = (stageWrap.clientWidth || 0) <= 560 ? 0 : 12;
          const rect = V.computeContainRect
            ? V.computeContainRect(Math.max(0, (stageWrap.clientWidth || 0) - pad), Math.max(0, (stageWrap.clientHeight || 0) - pad), slideAR)
            : { width: 0, height: 0 };
          if (rect.width > 0 && rect.height > 0) {
            stage.style.width = rect.width + 'px';
            stage.style.height = rect.height + 'px';
          }
        }

        const floatPill = V.createFloatingIndicator ? V.createFloatingIndicator(contenedor) : { show() {}, destroy() {} };
        const thumbs = el('div', { className: 'v-pptx-thumbs' });
        const editList = el('div', { className: 'v-subpanel' + (showEditor ? '' : ' hidden') });
        contenedor.append(bar, stageWrap, thumbs, editList);

        function renderThumbs() {
          thumbs.textContent = '';
          (pres.slides || []).forEach((_, i) => {
            const b = el('button', { className: 'v-pptx-thumb' + (i === idx ? ' active' : ''), type: 'button' }, String(i + 1));
            b.onclick = () => { idx = i; currentSlideIdx = i; renderSlide(); };
            thumbs.appendChild(b);
          });
        }

        function renderSlide() {
          const s = pres.slides[idx];
          lbl.textContent = 'Diapositiva ' + (idx + 1) + ' / ' + pres.slides.length;
          floatPill.show((idx + 1) + ' / ' + pres.slides.length);
          bPrev.disabled = idx <= 0;
          bNext.disabled = idx >= pres.slides.length - 1;
          stage.textContent = '';
          stage.style.background = (s && s.bgColorHex) ? s.bgColorHex : '#ffffff';
          editList.textContent = '';
          renderThumbs();
          if (!s) return;

          if (s.placedImages && s.placedImages.length) {
            s.placedImages.forEach((im) => {
              const imgEl = el('img', { src: im.dataUri, alt: im.name, className: 'v-pptx-img' });
              if (im.wPercent > 0 && im.hPercent > 0) {
                Object.assign(imgEl.style, {
                  position: 'absolute',
                  left: im.xPercent + '%',
                  top: im.yPercent + '%',
                  width: im.wPercent + '%',
                  height: im.hPercent + '%'
                });
              }
              stage.appendChild(imgEl);
            });
          } else if (s.images && s.images.length) {
            s.images.forEach((im) => stage.appendChild(el('img', { src: im.dataUri, alt: im.name, className: 'v-pptx-img', style: { maxWidth: '45%', maxHeight: '45%', margin: '8px' } })));
          }

          const stageW = parseFloat(stage.style.width) || stage.clientWidth || 960;
          const scaleFactor = Math.max(0.45, Math.min(1.2, stageW / 960));
          (s.boxes || []).forEach((bx) => {
            const boxEl = el('div', { className: 'v-pptx-box' }, bx.text);
            if (bx.wPercent > 0) {
              Object.assign(boxEl.style, {
                position: 'absolute',
                left: bx.xPercent + '%',
                top: bx.yPercent + '%',
                width: bx.wPercent + '%',
                minHeight: bx.hPercent + '%'
              });
            }
            if (bx.fillHex) {
              boxEl.style.background = bx.fillHex;
              boxEl.style.borderRadius = '6px';
            }
            if (bx.colorHex) boxEl.style.color = bx.colorHex;
            if (bx.bold) boxEl.style.fontWeight = '700';
            if (bx.align) boxEl.style.textAlign = bx.align;
            if (bx.fontPt) boxEl.style.fontSize = Math.max(10, Math.round(bx.fontPt * 1.15 * scaleFactor)) + 'px';
            stage.appendChild(boxEl);

            const inp = el('textarea', { className: 'v-docx-para', rows: 2 });
            inp.value = bx.text;
            inp.onchange = () => {
              bx.text = inp.value;
              boxEl.textContent = inp.value;
              edits.set(idx + ':' + bx.index, { slideIndex: idx, boxIndex: bx.index, text: inp.value });
            };
            editList.appendChild(inp);
          });

          (s.tables || []).forEach((tb) => {
            const table = el('table', { className: 'v-table', style: { position: 'relative', zIndex: '2', margin: '12px auto', width: '90%', background: 'rgba(255,255,255,0.94)' } });
            (tb.rows || []).forEach((r, rIdx) => {
              const tr = el('tr');
              r.forEach((c) => tr.appendChild(el(rIdx === 0 ? 'th' : 'td', {}, c)));
              table.appendChild(tr);
            });
            stage.appendChild(table);
          });

          if (ctx.informarPosicion) ctx.informarPosicion('slide=' + idx);
        }

        bPrev.onclick = () => { if (idx > 0) { idx--; currentSlideIdx = idx; renderSlide(); } };
        bNext.onclick = () => { if (idx < pres.slides.length - 1) { idx++; currentSlideIdx = idx; renderSlide(); } };
        bToggleEdit.onclick = () => {
          showEditor = !showEditor;
          editList.classList.toggle('hidden', !showEditor);
          bSave.classList.toggle('hidden', !showEditor);
          bar.classList.toggle('v-toolbar-pinned', showEditor);
          bToggleEdit.textContent = showEditor ? 'Ocultar editor' : '✎ Editar textos';
          if (typeof contenedor.dispatchEvent === 'function') contenedor.dispatchEvent(new CustomEvent('suiso-toolbar-sync'));
        };
        bSave.onclick = async () => {
          if (!edits.size) { ctx.notificar('No hay cambios de texto.'); return; }
          await ctx.adapter.editPPTX(ctx.root, archivo.relPath, Array.from(edits.values()), pres.version);
          edits.clear();
          ctx.notificar('Presentación guardada con respaldo en historial.');
        };

        const pptxGoPinch = V.attachPinchZoom ? V.attachPinchZoom(stageWrap, stage, {
          minScale: 1,
          maxScale: 3.2,
          doubleTapScale: 1.9
        }) : { destroy() {} };
        const unbindGoFit = V.observeAutoFit ? V.observeAutoFit(stageWrap, () => {
          if (!closed) { fitGoSlide(); renderSlide(); }
        }) : () => {};
        const unbindSwipe = V.attachSwipe ? V.attachSwipe(stageWrap, () => {
          if (idx < pres.slides.length - 1) { idx++; currentSlideIdx = idx; renderSlide(); return true; }
          return false;
        }, () => {
          if (idx > 0) { idx--; currentSlideIdx = idx; renderSlide(); return true; }
          return false;
        }) : null;
        const keyHandler = (ev) => {
          const tag = (ev.target && ev.target.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea') return;
          if (ev.key === 'ArrowRight' || ev.key === 'PageDown' || ev.key === ' ') { ev.preventDefault(); bNext.click(); }
          else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); bPrev.click(); }
        };
        document.addEventListener('keydown', keyHandler);
        renderSlide();
        activeIrA = (pos) => {
          if (String(pos).startsWith('slide=')) {
            idx = Math.max(0, Math.min(pres.slides.length - 1, Number(String(pos).slice(6)) || 0));
            currentSlideIdx = idx;
            renderSlide();
          }
        };
        activeCleanup = () => {
          pptxGoPinch.destroy();
          floatPill.destroy();
          unbindGoFit();
          if (unbindSwipe) unbindSwipe();
          document.removeEventListener('keydown', keyHandler);
        };
      }

      async function openCanvasMode() {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Renderizando presentación PowerPoint (PptxViewJS + Chart.js offline)…';
        const [PptxLib, buf] = await Promise.all([
          global.SuisoVendor.loadPptxViewJS(),
          V.fetchFileBuffer(archivo, ctx)
        ]);
        if (closed) return;

        contenedor.textContent = '';
        const bar = el('div', { className: 'v-toolbar' });
        const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Anterior');
        const lbl = el('strong');
        const bNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Siguiente ›');
        const bOut = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Alejar' }, '−');
        const zLbl = el('span', { className: 'muted-note' }, 'Ajustar');
        const bIn = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Acercar' }, '+');
        bar.append(bPrev, lbl, bNext, bOut, zLbl, bIn);

        if (canEdit) {
          const bEdit = el('button', { className: 'pill-btn blue sm', type: 'button' }, '✎ Editar textos (Go)');
          bEdit.onclick = () => { openSurgicalGoMode(true); };
          bar.appendChild(bEdit);
        }
        if (loAvailable) {
          const bLO = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Renderizar con LibreOffice local en PC' }, 'Fidelidad LibreOffice');
          bLO.onclick = () => { openLibreOfficeMode(); };
          bar.appendChild(bLO);
        }

        const stageWrap = el('div', { className: 'v-pptx-wrap', style: { display: 'flex', justifyContent: 'center', alignItems: 'center', overflow: 'auto', padding: '0' } });
        const canvas = el('canvas', { className: 'v-pptx-canvas', style: { width: '100%', height: 'auto', maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', background: '#ffffff' } });
        canvas.width = 1280;
        canvas.height = 720;
        stageWrap.appendChild(canvas);
        const floatPill = V.createFloatingIndicator ? V.createFloatingIndicator(contenedor) : { show() {}, destroy() {} };
        const thumbs = el('div', { className: 'v-pptx-thumbs' });
        contenedor.append(bar, stageWrap, thumbs);

        const viewer = new PptxLib.PPTXViewer({
          canvas,
          slideSizeMode: 'fit',
          backgroundColor: '#ffffff'
        });
        await viewer.loadFile(new Uint8Array(buf));
        if (closed) { try { viewer.destroy(); } catch {} return; }

        const total = Math.max(1, viewer.getSlideCount ? viewer.getSlideCount() : 1);
        let idx = Math.max(0, Math.min(total - 1, currentSlideIdx));
        let zoomPct = 0;

        function applyZoom() {
          const ar = (canvas.width > 0 && canvas.height > 0) ? (canvas.width / canvas.height) : (16 / 9);
          const pad = (stageWrap.clientWidth || 0) <= 560 ? 0 : 12;
          const fit = V.computeContainRect
            ? V.computeContainRect(Math.max(0, (stageWrap.clientWidth || 0) - pad), Math.max(0, (stageWrap.clientHeight || 0) - pad), ar)
            : { width: stageWrap.clientWidth || 390, height: 0 };
          if (zoomPct <= 0) {
            canvas.style.maxWidth = '100%';
            canvas.style.maxHeight = '100%';
            if (fit.width > 0 && fit.height > 0) {
              canvas.style.width = fit.width + 'px';
              canvas.style.height = fit.height + 'px';
            } else {
              canvas.style.width = '100%';
              canvas.style.height = 'auto';
            }
            zLbl.textContent = 'Ajustar';
          } else {
            canvas.style.maxWidth = 'none';
            canvas.style.maxHeight = 'none';
            const baseW = fit.width || stageWrap.clientWidth || 390;
            canvas.style.width = Math.round(baseW * (zoomPct / 100)) + 'px';
            canvas.style.height = 'auto';
            zLbl.textContent = zoomPct + ' %';
          }
        }

        function renderThumbs() {
          thumbs.textContent = '';
          for (let i = 0; i < total; i++) {
            const b = el('button', { className: 'v-pptx-thumb' + (i === idx ? ' active' : ''), type: 'button' }, String(i + 1));
            b.onclick = () => { idx = i; currentSlideIdx = i; renderCurrent(); };
            thumbs.appendChild(b);
          }
        }

        async function renderCurrent() {
          lbl.textContent = 'Diapositiva ' + (idx + 1) + ' / ' + total;
          floatPill.show((idx + 1) + ' / ' + total);
          bPrev.disabled = idx <= 0;
          bNext.disabled = idx >= total - 1;
          renderThumbs();
          await viewer.renderSlide(idx, canvas, { quality: 'high' });
          applyZoom();
          if (ctx.informarPosicion) ctx.informarPosicion('slide=' + idx);
        }

        bPrev.onclick = () => { if (idx > 0) { idx--; currentSlideIdx = idx; renderCurrent(); } };
        bNext.onclick = () => { if (idx < total - 1) { idx++; currentSlideIdx = idx; renderCurrent(); } };
        bIn.onclick = () => { zoomPct = zoomPct <= 0 ? 125 : Math.min(320, zoomPct + 25); applyZoom(); };
        bOut.onclick = () => { zoomPct = zoomPct <= 100 ? 0 : Math.max(0, zoomPct - 25); applyZoom(); };

        const pptxPinch = V.attachPinchZoom ? V.attachPinchZoom(stageWrap, canvas, {
          mode: 'callback',
          minScale: 1,
          maxScale: 3.2,
          doubleTapScale: 1.9,
          getScale: () => (zoomPct <= 0 ? 1 : zoomPct / 100),
          onCommit: (s) => {
            zoomPct = s <= 1.03 ? 0 : Math.min(320, Math.round(s * 100));
            applyZoom();
          }
        }) : { destroy() {} };
        const unbindCanvasFit = V.observeAutoFit ? V.observeAutoFit(stageWrap, () => { if (!closed) applyZoom(); }) : () => {};

        const unbindSwipe = V.attachSwipe ? V.attachSwipe(stageWrap, () => {
          if (idx < total - 1) { idx++; currentSlideIdx = idx; renderCurrent(); return true; }
          return false;
        }, () => {
          if (idx > 0) { idx--; currentSlideIdx = idx; renderCurrent(); return true; }
          return false;
        }) : null;
        const keyHandler = (ev) => {
          const tag = (ev.target && ev.target.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea') return;
          if (ev.key === 'ArrowRight' || ev.key === 'PageDown' || ev.key === ' ') { ev.preventDefault(); bNext.click(); }
          else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); bPrev.click(); }
        };
        document.addEventListener('keydown', keyHandler);

        activeIrA = (pos) => {
          if (String(pos).startsWith('slide=')) {
            idx = Math.max(0, Math.min(total - 1, Number(String(pos).slice(6)) || 0));
            currentSlideIdx = idx;
            renderCurrent();
          }
        };
        activeCleanup = () => {
          pptxPinch.destroy();
          floatPill.destroy();
          unbindCanvasFit();
          if (unbindSwipe) unbindSwipe();
          document.removeEventListener('keydown', keyHandler);
          try { viewer.destroy(); } catch {}
        };

        await renderCurrent();
      }

      try {
        if (!global.SuisoVendor || typeof global.SuisoVendor.loadPptxViewJS !== 'function') {
          throw new Error('PptxViewJS no disponible');
        }
        await openCanvasMode();
      } catch (_) {
        if (!closed) await openSurgicalGoMode(false);
      }

      return {
        irA(pos) { activeIrA(pos); },
        cerrar() {
          closed = true;
          activeCleanup();
        }
      };
    }
  });

  // 8. MÓDULOS EXTRA PROPIOS (H7-01..H7-04)
  register({
    id: 'contact-cal',
    nombre: 'Contactos y calendario (.vcf/.ics)',
    extensiones: ['.vcf', '.ics'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      const raw = await ctx.adapter.readText(ctx.root, archivo.relPath);
      contenedor.textContent = '';
      const pane = el('div', { className: 'v-text-pane v-wrap-on' });
      const inner = el('div', { className: 'v-text-inner', style: { maxWidth: '760px', margin: '0 auto', overflowWrap: 'anywhere' } });
      const core = global.FischglasCore;
      const cards = core && core.parseVCF ? core.parseVCF(raw) : [];
      const events = core && core.parseICS ? core.parseICS(raw) : [];
      if (!cards.length && !events.length) {
        inner.appendChild(el('pre', { className: 'v-pre' }, raw));
        pane.appendChild(inner);
        contenedor.appendChild(pane);
        return { irA() {}, cerrar() {} };
      }
      cards.forEach((c) => {
        const card = el('div', { className: 'v-subpanel' });
        if (c.fn) card.appendChild(el('div', {}, 'Nombre: ' + c.fn));
        if (c.org) card.appendChild(el('div', {}, 'Organización: ' + c.org));
        c.tel.forEach((t) => card.appendChild(el('div', {}, 'Tel: ' + t)));
        c.email.forEach((e) => card.appendChild(el('div', {}, 'Correo: ' + e)));
        inner.appendChild(card);
      });
      events.forEach((ev) => {
        const card = el('div', { className: 'v-subpanel' });
        if (ev.summary) card.appendChild(el('div', {}, 'Evento: ' + ev.summary));
        if (ev.dtstart) card.appendChild(el('div', {}, 'Inicio: ' + ev.dtstart));
        if (ev.dtend) card.appendChild(el('div', {}, 'Fin: ' + ev.dtend));
        if (ev.location) card.appendChild(el('div', {}, 'Lugar: ' + ev.location));
        inner.appendChild(card);
      });
      pane.appendChild(inner);
      contenedor.appendChild(pane);
      const pinch = V.attachPinchZoom ? V.attachPinchZoom(pane, inner, {
        minScale: 0.85, maxScale: 2.5, doubleTapScale: 1.5,
        onLiveScale: (s) => { inner.style.fontSize = Math.abs(s - 1) <= 0.03 ? '' : Math.round(s * 100) + '%'; },
        onCommit: (s) => { inner.style.fontSize = Math.abs(s - 1) <= 0.03 ? '' : Math.round(s * 100) + '%'; }
      }) : { destroy() {} };
      const unbindFit = V.observeAutoFit ? V.observeAutoFit(pane, () => {
        inner.style.maxWidth = (pane.clientWidth || 0) <= 760 ? '100%' : '760px';
      }) : () => {};
      return { irA() {}, cerrar() { unbindFit(); pinch.destroy(); } };
    }
  });

  register({
    id: 'eml',
    nombre: 'Correo (.eml)',
    extensiones: ['.eml'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = 'Analizando correo...';
      const msg = await ctx.adapter.parseEML(ctx.root, archivo.relPath);
      contenedor.textContent = '';
      const wrap = el('div', { className: 'v-text-pane v-wrap-on', style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 12px' } });
      const hdr = el('div', { className: 'v-subpanel', style: { overflowWrap: 'anywhere', marginTop: '0' } });
      hdr.append(
        el('div', {}, 'Asunto: ' + (msg.subject || '(sin asunto)')),
        el('div', {}, 'De: ' + (msg.from || '—')),
        el('div', {}, 'Para: ' + (msg.to || '—')),
        el('div', { className: 'muted-note' }, 'Fecha: ' + (msg.date || '—'))
      );
      wrap.appendChild(hdr);
      let unbindFit = () => {};
      let emlPinch = { destroy() {} };
      if (msg.textBody) {
        const pre = el('pre', { className: 'v-pre', style: { flex: 'none', minHeight: '0' } }, msg.textBody);
        wrap.appendChild(pre);
        emlPinch = V.attachPinchZoom ? V.attachPinchZoom(wrap, pre, {
          minScale: 0.85, maxScale: 2.5, doubleTapScale: 1.5,
          onLiveScale: (s) => { pre.style.fontSize = Math.abs(s - 1) <= 0.03 ? '' : Math.round(12.5 * s) + 'px'; },
          onCommit: (s) => { pre.style.fontSize = Math.abs(s - 1) <= 0.03 ? '' : Math.round(12.5 * s) + 'px'; }
        }) : { destroy() {} };
      } else if (msg.htmlBody) {
        const safeSrc = V.buildResponsiveIframeSrcdoc ? V.buildResponsiveIframeSrcdoc(msg.htmlBody) : msg.htmlBody;
        const ifr = el('iframe', { sandbox: '', credentialless: '', srcdoc: safeSrc, className: 'v-pdf-frame', title: 'Contenido HTML aislado', style: { width: '100%', flex: '1 1 320px', minHeight: '320px', border: '0' } });
        wrap.appendChild(ifr);
        unbindFit = V.observeAutoFit ? V.observeAutoFit(wrap, ({ height }) => {
          const h = Math.max(240, Math.floor((height || 520) - (hdr.offsetHeight || 100) - 36));
          ifr.style.minHeight = h + 'px';
        }) : () => {};
      }
      if ((msg.attachments || []).length) {
        const box = el('div', { className: 'v-subpanel' });
        box.appendChild(el('strong', {}, 'Adjuntos (' + msg.attachments.length + ')'));
        msg.attachments.forEach((att) => {
          const row = el('div', { className: 'v-hist-row' });
          row.appendChild(el('span', {}, att.filename + ' (' + fmtSize(att.size) + ')'));
          const b = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Guardar en carpeta');
          b.onclick = async () => {
            const out = await ctx.adapter.saveEMLAttachment(ctx.root, archivo.relPath, att.index, '');
            ctx.notificar('Adjunto guardado en ' + out.entry.relPath);
            if (ctx.onRefresh) ctx.onRefresh();
          };
          row.appendChild(b);
          box.appendChild(row);
        });
        wrap.appendChild(box);
      }
      contenedor.appendChild(wrap);
      return { irA() {}, cerrar() { unbindFit(); emlPinch.destroy(); } };
    }
  });

  register({
    id: 'font',
    nombre: 'Fuentes',
    extensiones: ['.ttf', '.otf', '.woff', '.woff2'],
    puedeEditar: false,
    async abrir(contenedor, archivo) {
      contenedor.textContent = '';
      const pane = el('div', { className: 'v-text-pane v-wrap-on' });
      const fam = 'FGFont_' + Date.now();
      const inp = el('input', { className: 'aero-input', style: { width: '100%' }, value: 'El veloz murciélago hindú comía feliz cardillo y kiwi. 0123456789' });
      const sample = el('div', { className: 'v-font-sample', style: { fontSize: 'clamp(18px, 6vw, 32px)', overflowWrap: 'anywhere' } }, inp.value);
      inp.oninput = () => { sample.textContent = inp.value; };
      pane.append(inp, sample);
      contenedor.appendChild(pane);
      const fontPinch = V.attachPinchZoom ? V.attachPinchZoom(pane, sample, {
        minScale: 0.7, maxScale: 3.0, doubleTapScale: 1.6,
        onLiveScale: (s) => { sample.style.fontSize = Math.round(24 * s) + 'px'; },
        onCommit: (s) => { sample.style.fontSize = Math.round(24 * s) + 'px'; }
      }) : { destroy() {} };
      try {
        const face = new FontFace(fam, 'url("' + archivo.url + '")');
        await face.load();
        document.fonts.add(face);
        sample.style.fontFamily = '"' + fam + '", sans-serif';
      } catch (e) {
        sample.textContent = 'No se pudo cargar la fuente: ' + e.message;
      }
      return { irA() {}, cerrar() { fontPinch.destroy(); } };
    }
  });

  register({
    id: 'gpx',
    nombre: 'Recorrido GPX',
    extensiones: ['.gpx'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      const xml = await ctx.adapter.readText(ctx.root, archivo.relPath);
      contenedor.textContent = '';
      const core = global.FischglasCore;
      const pts = core && core.parseGPXPoints ? core.parseGPXPoints(xml) : [];
      if (!pts.length) {
        contenedor.appendChild(el('p', {}, 'El archivo GPX no contiene puntos de ruta (<trkpt>).'));
        return { irA() {}, cerrar() {} };
      }
      const stats = core.computeGPXStats(pts);
      const bar = el('div', { className: 'v-toolbar' });
      bar.appendChild(el('span', { className: 'muted-note' }, 'Puntos: ' + stats.count + ' · Distancia: ' + stats.distKm.toFixed(2) + ' km · Altura: ' + Math.round(stats.minEle) + ' m – ' + Math.round(stats.maxEle) + ' m'));
      const stage = el('div', { className: 'v-image-stage' });
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 600 260');
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      svg.style.background = '#f3faff';
      svg.style.borderRadius = '10px';
      const poly = document.createElementNS(svgNS, 'polyline');
      poly.setAttribute('fill', 'none');
      poly.setAttribute('stroke', '#0f82c4');
      poly.setAttribute('stroke-width', '3');
      poly.setAttribute('points', stats.polyline);
      svg.appendChild(poly);
      stage.appendChild(svg);
      contenedor.append(bar, stage);
      function fitGpx() {
        const r = V.computeContainRect
          ? V.computeContainRect(Math.max(0, (stage.clientWidth || 0) - 16), Math.max(0, (stage.clientHeight || 0) - 16), 600 / 260)
          : { width: stage.clientWidth || 360, height: 0 };
        svg.style.width = r.width > 0 ? (r.width + 'px') : '100%';
        svg.style.height = r.height > 0 ? (r.height + 'px') : 'auto';
        svg.style.maxWidth = '100%';
        svg.style.maxHeight = '100%';
      }
      const unbindFit = V.observeAutoFit ? V.observeAutoFit(stage, () => fitGpx()) : () => {};
      const gpxPinch = V.attachPinchZoom ? V.attachPinchZoom(stage, svg, { minScale: 1, maxScale: 3.5, doubleTapScale: 2 }) : { destroy() {} };
      return { irA() {}, cerrar() { unbindFit(); gpxPinch.destroy(); } };
    }
  });

})(window);
