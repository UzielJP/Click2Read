/* Visores modulares de archivos comprimidos, APK, libros EPUB/CBZ, OOXML
 * (.xlsx/.docx/.pptx) y formatos especializados (.vcf/.ics/.eml/fuentes/.gpx).
 * Se registran sobre window.Click2ReadViewers sin duplicar lógica del núcleo.
 */
(function (global) {
  'use strict';
  const V = global.Click2ReadViewers;
  if (!V) return;
  const { register, el, fmtSize } = V;

  // 6. ARCHIVOS COMPRIMIDOS ZIP/TAR/GZ/RAR/7Z/XZ (Go + libarchive.js WASM) Y APK (H2-06, H7-06)
  const WASM_ARCHIVE_EXTS = new Set(['.rar', '.7z', '.xz']);
  const COMIC_IMG_RE = /\.(?:jpe?g|png|webp|gif|bmp|avif)$/i;

  function safeArchiveRelPath(rawPath) {
    const s = String(rawPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!s || s.includes('\0') || /^[a-zA-Z]:/.test(s)) return null;
    if (global.Click2ReadCore && typeof global.Click2ReadCore.normalizeRelPath === 'function') {
      try {
        return global.Click2ReadCore.normalizeRelPath(s);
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
      global.Click2ReadVendor.loadLibArchive(),
      V.fetchFileBuffer(archivo, ctx)
    ]);
    const fileObj = new File([buf], archivo.name || 'archivo.rar', { type: 'application/octet-stream' });
    const archive = await Archive.open(fileObj);

    try {
      const encrypted = await archive.hasEncryptedData().catch(() => false);
      if (encrypted) {
        const pw = (global.Click2ReadShell && typeof global.Click2ReadShell.promptDialog === 'function')
          ? await global.Click2ReadShell.promptDialog('Archivo protegido', 'Este archivo comprimido pide contraseña:', '')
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
    if (WASM_ARCHIVE_EXTS.has(ext) && global.Click2ReadVendor && typeof global.Click2ReadVendor.loadLibArchive === 'function') {
      return openArchiveWithWasm(contenedor, archivo, ctx);
    }
    contenedor.textContent = 'Leyendo contenido comprimido...';
    let data;
    try {
      data = await ctx.adapter.archiveList(ctx.root, archivo.relPath);
    } catch (err) {
      if (ext !== '.apk' && global.Click2ReadVendor && typeof global.Click2ReadVendor.loadLibArchive === 'function') {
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

      async function openFallbackGoReader(allowBackToRich, fallbackReason) {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Abriendo libro EPUB (modo lectura simple)…';
        const book = await ctx.adapter.readEPUB(ctx.root, archivo.relPath);
        if (closed) return;
        contenedor.textContent = '';
        const VC = global.Click2ReadViewerCommon || null;
        const memKey = 'click2read_epub_' + archivo.relPath;
        let chIdx = Math.max(0, Math.min((book.chapters || []).length - 1, Number(localStorage.getItem(memKey) || '0')));
        let fontPx = 16;
        let theme = 'light';
        try { theme = localStorage.getItem('click2read_epub_theme') || 'light'; } catch {}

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
          bRich.onclick = () => { openEpubJSReader().catch((err) => ctx.notificar && ctx.notificar('EPUB.js no disponible: ' + (err && err.message || err))); };
          bar.appendChild(bRich);
        }

        const reader = el('div', { className: 'v-epub-reader', style: { fontSize: fontPx + 'px', overflowWrap: 'anywhere' } });
        function applyTheme() {
          reader.className = 'v-epub-reader' + (theme === 'sepia' ? ' theme-sepia' : (theme === 'dark' ? ' theme-dark' : ''));
          bLight.className = 'pill-btn ' + (theme === 'light' ? 'blue' : 'silver') + ' sm';
          bSepia.className = 'pill-btn ' + (theme === 'sepia' ? 'blue' : 'silver') + ' sm';
          bDark.className = 'pill-btn ' + (theme === 'dark' ? 'blue' : 'silver') + ' sm';
          try { localStorage.setItem('click2read_epub_theme', theme); } catch {}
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
        bDec.onclick = () => {
          fontPx = Math.max(12, fontPx - 2);
          reader.style.fontSize = fontPx + 'px';
          if (V.setReaderFontScale) V.setReaderFontScale(Math.round((fontPx / 16) * 100));
        };
        bInc.onclick = () => {
          fontPx = Math.min(34, fontPx + 2);
          reader.style.fontSize = fontPx + 'px';
          if (V.setReaderFontScale) V.setReaderFontScale(Math.round((fontPx / 16) * 100));
        };
        const unsubEpubFont = V.onReaderFontScaleChange ? V.onReaderFontScaleChange((pct) => {
          fontPx = Math.max(12, Math.min(36, Math.round(16 * (pct / 100))));
          reader.style.fontSize = fontPx + 'px';
        }) : () => {};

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
        if (fallbackReason && VC && typeof VC.showFallbackNotice === 'function') {
          const acts = [];
          if (allowBackToRich) acts.push({ label: 'Reintentar EPUB.js', primary: true, onClick: () => openEpubJSReader().catch(() => {}) });
          if (VC.canOpenExternal && VC.canOpenExternal(ctx, archivo)) acts.push({ label: 'Abrir externamente', onClick: () => VC.openExternalAction(ctx, archivo) });
          VC.showFallbackNotice(contenedor, { title: 'Se abrió en modo de lectura simple (Go)', detail: fallbackReason, actions: acts });
        }
        applyTheme();
        showChapter(chIdx);
        activeIrA = (pos) => { if (String(pos).startsWith('chapter=')) showChapter(Number(String(pos).slice(8)) || 0); };
        activeCleanup = () => {
          unbindEpubFallbackFit();
          epubFallbackPinch.destroy();
          unsubEpubFont();
          if (unbindSwipe) unbindSwipe();
          document.removeEventListener('keydown', keyHandler);
        };
      }

      async function openEpubJSReader() {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Renderizando libro EPUB (epub.js offline)…';
        const [ePub, buf] = await Promise.all([
          global.Click2ReadVendor.loadEpubJS(),
          V.fetchFileBuffer(archivo, ctx)
        ]);
        if (closed) return;

        const book = ePub(buf);
        await book.ready;
        if (closed) { try { book.destroy(); } catch {} return; }

        const meta = await book.loaded.metadata.catch(() => ({}));
        const nav = await book.loaded.navigation.catch(() => ({ toc: [] }));
        if (closed) { try { book.destroy(); } catch {} return; }

        const VC = global.Click2ReadViewerCommon || null;
        const keys = global.Click2ReadStorageKeys || {};
        const stateKey = (keys.epubStatePrefix || 'click2read_epub_state_') + (archivo.relPath || archivo.name || '');
        const prefsKey = 'click2read_epub_prefs_v1';
        const cfiKey = 'click2read_epub_cfi_' + archivo.relPath;
        const savedBookState = (VC && VC.ViewerState) ? VC.ViewerState.load(stateKey, {}) : {};
        const savedGlobalPrefs = (VC && VC.ViewerState) ? VC.ViewerState.load(prefsKey, {}) : {};

        let fontPx = Math.max(75, Math.min(200, Number(savedGlobalPrefs.fontPct) || 105));
        let theme = savedGlobalPrefs.theme || 'light';
        try { if (!savedGlobalPrefs.theme) theme = localStorage.getItem('click2read_epub_theme') || 'light'; } catch {}
        let fontFamily = savedGlobalPrefs.fontFamily || 'serif';
        let lineHeight = String(savedGlobalPrefs.lineHeight || '1.65');
        let marginPx = Number(savedGlobalPrefs.marginPx) || 24;
        let flowMode = (global.innerWidth && global.innerWidth <= 720) ? 'paginated' : 'scrolled-doc';
        let savedCfi = savedBookState.cfi || '';
        if (!savedCfi) {
          try { savedCfi = localStorage.getItem(cfiKey) || ''; } catch {}
        }
        let bookmarks = Array.isArray(savedBookState.bookmarks) ? savedBookState.bookmarks.slice() : [];
        let curChapterLabel = '';
        let progressText = '';
        let locationsReady = false;

        function persistBookState() {
          if (VC && VC.ViewerState) {
            VC.ViewerState.save(stateKey, { cfi: savedCfi, bookmarks });
          }
          try { if (savedCfi) localStorage.setItem(cfiKey, savedCfi); } catch {}
        }
        function persistPrefs() {
          if (VC && VC.ViewerState) {
            VC.ViewerState.save(prefsKey, { theme, fontPct: fontPx, fontFamily, lineHeight, marginPx });
          }
          try { localStorage.setItem('click2read_epub_theme', theme); } catch {}
        }

        const FONT_MAP = {
          serif: 'Georgia, "Times New Roman", serif',
          sans: 'system-ui, -apple-system, "Segoe UI", sans-serif',
          mono: 'ui-monospace, Consolas, monospace',
          legible: 'Verdana, Tahoma, "Segoe UI", sans-serif'
        };

        contenedor.textContent = '';
        const bar = el('div', { className: 'v-toolbar' });
        const titleTxt = (meta && meta.title) ? (meta.title + (meta.creator ? ' — ' + meta.creator : '')) : archivo.name;
        const bDrawer = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Índice y marcadores' }, '☰ Índice / Marcadores');
        const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Anterior');
        const tocSel = el('select', { className: 'aero-select sm', style: { maxWidth: '210px' }, 'aria-label': 'Índice de capítulos' });
        const bNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Siguiente ›');
        const progBadge = el('span', { className: 'muted-note v-epub-progress', title: 'Progreso de lectura' }, '—');
        const bBookmark = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Guardar marcador en la posición actual' }, '☆ Marcar');
        const bSearchToggle = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Buscar');
        const bTypo = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Aa Lectura');
        const bFlow = el('button', { className: 'pill-btn silver sm', type: 'button' }, flowMode === 'scrolled-doc' ? 'Continuo' : 'Paginado');
        const bSimple = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Cambiar al lector de texto Go' }, 'Modo simple');
        bar.append(el('strong', { style: { maxWidth: '220px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, titleTxt), bDrawer, bPrev, tocSel, bNext, progBadge, bBookmark, bSearchToggle, bTypo, bFlow, bSimple);

        // Panel Aa Lectura (temas, tamaño, tipografía, interlineado, márgenes)
        const typoPanel = el('div', { className: 'v-subpanel v-epub-typo hidden' });
        const bDec = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'A−');
        const fontLbl = el('span', { className: 'muted-note' }, fontPx + ' %');
        const bInc = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'A+');
        const bLight = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-epub-theme': 'light' }, '☀ Claro');
        const bSepia = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-epub-theme': 'sepia' }, '📜 Sepia');
        const bDark = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-epub-theme': 'dark' }, '🌙 Oscuro');
        const selFont = el('select', { className: 'aero-select sm', 'aria-label': 'Tipografía' });
        [['serif', 'Editorial (Serif)'], ['sans', 'Limpia (Sans)'], ['legible', 'Alta legibilidad'], ['mono', 'Monoespaciada']].forEach(([v, l]) => {
          const o = el('option', { value: v }, l);
          if (v === fontFamily) o.selected = true;
          selFont.appendChild(o);
        });
        const selLH = el('select', { className: 'aero-select sm', 'aria-label': 'Interlineado' });
        [['1.4', 'Interlineado compacto'], ['1.65', 'Interlineado medio'], ['1.95', 'Interlineado amplio']].forEach(([v, l]) => {
          const o = el('option', { value: v }, l);
          if (v === lineHeight) o.selected = true;
          selLH.appendChild(o);
        });
        const selMargin = el('select', { className: 'aero-select sm', 'aria-label': 'Márgenes' });
        [['12', 'Márgenes compactos'], ['24', 'Márgenes medios'], ['42', 'Márgenes amplios']].forEach(([v, l]) => {
          const o = el('option', { value: v }, l);
          if (Number(v) === marginPx) o.selected = true;
          selMargin.appendChild(o);
        });
        typoPanel.append(bDec, fontLbl, bInc, bLight, bSepia, bDark, selFont, selLH, selMargin);

        // Barra de búsqueda interna en capítulos
        const searchBar = el('div', { className: 'v-subpanel v-epub-search hidden' });
        const searchInp = el('input', { type: 'search', className: 'aero-input sm', placeholder: 'Buscar en el libro…', style: { flex: '1', minWidth: '160px' } });
        const btnRunSearch = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Buscar');
        const searchStatus = el('span', { className: 'muted-note' });
        const searchResults = el('div', { className: 'v-epub-search-results' });
        searchBar.append(el('div', { className: 'v-toolbar', style: { border: '0', padding: '0', background: 'transparent' } }), searchResults);
        searchBar.firstChild.append(searchInp, btnRunSearch, searchStatus);

        // Aplanar TOC respetando niveles anidados usando textContent seguro.
        const flatToc = [];
        function walkToc(list, depth) {
          (list || []).forEach((it) => {
            if (it && it.href) {
              flatToc.push({ href: it.href, depth, label: (depth > 0 ? '  '.repeat(Math.min(3, depth)) + '↳ ' : '') + String(it.label || it.href).trim() });
            }
            if (it && Array.isArray(it.subitems) && it.subitems.length) {
              walkToc(it.subitems, depth + 1);
            }
          });
        }
        walkToc(nav && nav.toc, 0);
        if (!flatToc.length && book.spine && Array.isArray(book.spine.spineItems)) {
          book.spine.spineItems.forEach((sp, i) => flatToc.push({ href: sp.href, depth: 0, label: 'Sección ' + (i + 1) }));
        }
        flatToc.forEach((it) => tocSel.appendChild(el('option', { value: it.href }, it.label)));

        // Drawer lateral Índice / Marcadores
        const mainRow = el('div', { className: 'v-epub-layout' });
        const drawer = el('aside', { className: 'v-epub-drawer hidden', 'aria-label': 'Índice y marcadores' });
        const dTabs = el('div', { className: 'v-epub-drawer-tabs' });
        const dTabToc = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Índice');
        const dTabBm = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Marcadores (' + bookmarks.length + ')');
        dTabs.append(dTabToc, dTabBm);
        const dBody = el('div', { className: 'v-epub-drawer-body' });
        drawer.append(dTabs, dBody);
        let drawerTab = 'toc';

        function renderDrawer() {
          dTabToc.className = 'pill-btn sm ' + (drawerTab === 'toc' ? 'blue' : 'silver');
          dTabBm.className = 'pill-btn sm ' + (drawerTab === 'bm' ? 'blue' : 'silver');
          dTabBm.textContent = 'Marcadores (' + bookmarks.length + ')';
          dBody.textContent = '';
          if (drawerTab === 'toc') {
            if (!flatToc.length) {
              dBody.appendChild(el('p', { className: 'muted-note' }, 'Este libro no incluye índice.'));
              return;
            }
            flatToc.forEach((it) => {
              const btn = el('button', { className: 'v-side-item', type: 'button', style: { paddingLeft: (8 + Math.min(3, it.depth) * 12) + 'px' } }, it.label);
              btn.onclick = () => { if (rendition) rendition.display(it.href); };
              dBody.appendChild(btn);
            });
          } else {
            if (!bookmarks.length) {
              dBody.appendChild(el('p', { className: 'muted-note' }, 'Todavía no guardaste marcadores. Usá «☆ Marcar» mientras leés.'));
              return;
            }
            bookmarks.forEach((bm, idx) => {
              const row = el('div', { className: 'v-epub-bm-row' });
              const jump = el('button', { className: 'v-side-item', type: 'button', style: { flex: '1' } }, bm.label || ('Marcador ' + (idx + 1)));
              jump.onclick = () => { if (rendition && bm.cfi) rendition.display(bm.cfi); };
              const del = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Eliminar marcador', style: { minHeight: '28px', padding: '2px 7px' } }, '×');
              del.onclick = () => {
                bookmarks.splice(idx, 1);
                persistBookState();
                syncBookmarkButton();
                renderDrawer();
              };
              row.append(jump, del);
              dBody.appendChild(row);
            });
          }
        }
        dTabToc.onclick = () => { drawerTab = 'toc'; renderDrawer(); };
        dTabBm.onclick = () => { drawerTab = 'bm'; renderDrawer(); };

        const stageWrap = el('div', {
          className: 'v-epub-reader',
          style: { flex: '1 1 auto', minHeight: '320px', height: '100%', padding: '0', overflow: 'hidden', position: 'relative' }
        });
        mainRow.append(drawer, stageWrap);
        contenedor.append(bar, typoPanel, searchBar, mainRow);

        function syncBookmarkButton() {
          const exists = !!savedCfi && bookmarks.some((b) => b.cfi === savedCfi);
          bBookmark.textContent = exists ? '★ Marcado' : '☆ Marcar';
          bBookmark.classList.toggle('blue', exists);
          bBookmark.classList.toggle('silver', !exists);
        }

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
          fontLbl.textContent = fontPx + ' %';
          persistPrefs();
          if (rendition && rendition.themes) {
            rendition.themes.select(theme);
            rendition.themes.fontSize(fontPx + '%');
            const famCss = FONT_MAP[fontFamily] || FONT_MAP.serif;
            const padCss = '16px ' + marginPx + 'px';
            if (typeof rendition.themes.override === 'function') {
              rendition.themes.override('font-family', famCss);
              rendition.themes.override('line-height', lineHeight);
            }
            if (typeof rendition.themes.default === 'function') {
              rendition.themes.default({
                body: {
                  'font-family': famCss + ' !important',
                  'line-height': lineHeight + ' !important',
                  padding: padCss + ' !important',
                  'letter-spacing': fontFamily === 'legible' ? '0.025em' : 'normal'
                }
              });
            }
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
          const baseRule = {
            'img, svg, table, pre': { 'max-width': '100% !important', 'box-sizing': 'border-box' },
            img: { height: 'auto !important' }
          };
          rendition.themes.register('light', Object.assign({
            body: { background: '#ffffff !important', color: '#1b2733 !important', 'overflow-wrap': 'anywhere' },
            'a, a:link': { color: '#0d6ec2 !important' }
          }, baseRule));
          rendition.themes.register('sepia', Object.assign({
            body: { background: '#f5eedc !important', color: '#3b2f1e !important', 'overflow-wrap': 'anywhere' },
            'a, a:link': { color: '#8a5219 !important' }
          }, baseRule));
          rendition.themes.register('dark', Object.assign({
            body: { background: '#171c22 !important', color: '#e4edf5 !important', 'overflow-wrap': 'anywhere' },
            'a, a:link': { color: '#6ec1ff !important' }
          }, baseRule));
          rendition.on('relocated', (loc) => {
            if (loc && loc.start && loc.start.cfi) {
              savedCfi = loc.start.cfi;
              persistBookState();
              syncBookmarkButton();
              if (locationsReady && book.locations && typeof book.locations.percentageFromCfi === 'function') {
                const pct = Math.max(0, Math.min(100, Math.round(book.locations.percentageFromCfi(savedCfi) * 100)));
                progressText = pct + ' %';
                progBadge.textContent = progressText;
              }
              if (ctx.informarPosicion) ctx.informarPosicion('cfi=' + savedCfi);
            }
            if (loc && loc.start && loc.start.href) {
              const match = flatToc.find((it) => it.href === loc.start.href || it.href.split('#')[0] === loc.start.href);
              if (match) {
                tocSel.value = match.href;
                curChapterLabel = match.label.replace(/^\s*↳\s*/, '');
                if (!locationsReady) {
                  const idxPos = flatToc.indexOf(match);
                  if (idxPos >= 0) progBadge.textContent = (idxPos + 1) + '/' + flatToc.length;
                }
              }
            }
          });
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
              fontLbl.textContent = fontPx + ' %';
              if (rendition && rendition.themes) rendition.themes.fontSize(fontPx + '%');
            }
          });
          rendition.on('touchend', (ev) => {
            if (epubPinchD > 0) {
              if (!ev.touches || ev.touches.length === 0) { epubPinchD = 0; persistPrefs(); }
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

        async function runBookSearch() {
          const q = searchInp.value.trim();
          searchResults.textContent = '';
          if (!q || q.length < 2) {
            searchStatus.textContent = 'Ingresá al menos 2 caracteres.';
            return;
          }
          searchStatus.textContent = 'Buscando en capítulos…';
          const hits = [];
          const items = (book.spine && book.spine.spineItems) || [];
          for (let i = 0; i < items.length && hits.length < 40 && !closed; i++) {
            const item = items[i];
            if (!item || typeof item.load !== 'function' || typeof item.find !== 'function') continue;
            try {
              await item.load(book.load.bind(book));
              const found = item.find(q) || [];
              found.slice(0, 10).forEach((f) => {
                hits.push({ cfi: f.cfi, excerpt: String(f.excerpt || q).trim(), section: i + 1 });
              });
            } catch (_) {
            } finally {
              try { item.unload(); } catch {}
            }
          }
          if (closed) return;
          searchStatus.textContent = hits.length + ' coincidencia(s)' + (hits.length >= 40 ? ' (primeras 40)' : '');
          if (!hits.length) {
            searchResults.appendChild(el('p', { className: 'muted-note' }, 'Sin resultados para «' + q + '».'));
            return;
          }
          hits.forEach((h) => {
            const b = el('button', { className: 'v-side-item', type: 'button' }, 'Sección ' + h.section + ': ' + h.excerpt);
            b.onclick = () => { if (rendition && h.cfi) rendition.display(h.cfi); };
            searchResults.appendChild(b);
          });
        }

        const unbindEpubFit = V.observeAutoFit ? V.observeAutoFit(stageWrap, ({ width }) => {
          if (closed || !rendition || typeof rendition.resize !== 'function') return;
          const rw = Math.max(240, Math.floor(width || stageWrap.clientWidth || global.innerWidth || 360));
          const rh = measureStageHeight();
          try { rendition.resize(rw, rh); } catch {}
        }) : () => {};

        bDrawer.onclick = () => { drawer.classList.toggle('hidden'); renderDrawer(); };
        bPrev.onclick = () => { if (rendition) rendition.prev(); };
        bNext.onclick = () => { if (rendition) rendition.next(); };
        tocSel.onchange = () => { if (rendition && tocSel.value) rendition.display(tocSel.value); };
        bTypo.onclick = () => { typoPanel.classList.toggle('hidden'); };
        bSearchToggle.onclick = () => { searchBar.classList.toggle('hidden'); if (!searchBar.classList.contains('hidden')) searchInp.focus(); };
        btnRunSearch.onclick = () => runBookSearch();
        searchInp.onkeydown = (ev) => { if (ev.key === 'Enter') runBookSearch(); };
        bBookmark.onclick = () => {
          if (!savedCfi) return;
          const idx = bookmarks.findIndex((b) => b.cfi === savedCfi);
          if (idx >= 0) {
            bookmarks.splice(idx, 1);
            if (ctx.notificar) ctx.notificar('Marcador eliminado.');
          } else {
            bookmarks.push({
              cfi: savedCfi,
              label: (curChapterLabel || ('Posición ' + (progressText || ''))) + (progressText ? (' (' + progressText + ')') : ''),
              createdAt: new Date().toISOString()
            });
            if (ctx.notificar) ctx.notificar('Marcador guardado.');
          }
          persistBookState();
          syncBookmarkButton();
          renderDrawer();
        };
        bDec.onclick = () => { fontPx = Math.max(75, fontPx - 10); applyThemeAndFont(); };
        bInc.onclick = () => { fontPx = Math.min(200, fontPx + 10); applyThemeAndFont(); };
        bLight.onclick = () => { theme = 'light'; applyThemeAndFont(); };
        bSepia.onclick = () => { theme = 'sepia'; applyThemeAndFont(); };
        bDark.onclick = () => { theme = 'dark'; applyThemeAndFont(); };
        selFont.onchange = () => { fontFamily = selFont.value; applyThemeAndFont(); };
        selLH.onchange = () => { lineHeight = selLH.value; applyThemeAndFont(); };
        selMargin.onchange = () => { marginPx = Number(selMargin.value) || 24; applyThemeAndFont(); };
        bFlow.onclick = () => {
          flowMode = flowMode === 'scrolled-doc' ? 'paginated' : 'scrolled-doc';
          bFlow.textContent = flowMode === 'scrolled-doc' ? 'Continuo' : 'Paginado';
          mountRendition(savedCfi).catch((err) => openFallbackGoReader(true, err && err.message || 'Error al cambiar modo de flujo EPUB.'));
        };
        bSimple.onclick = () => { openFallbackGoReader(true); };

        const unbindSwipe = V.attachSwipe ? V.attachSwipe(stageWrap, () => bNext.click(), () => bPrev.click()) : null;
        const keyHandler = (ev) => {
          const tag = (ev.target && ev.target.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
          if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
            ev.preventDefault();
            searchBar.classList.remove('hidden');
            searchInp.focus();
          } else if (ev.key === 'ArrowRight') { ev.preventDefault(); bNext.click(); }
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
        // Calcular ubicaciones en segundo plano para mostrar porcentaje real de lectura.
        if (book.locations && typeof book.locations.generate === 'function') {
          setTimeout(() => {
            if (closed) return;
            book.locations.generate(1200).then(() => {
              if (closed) return;
              locationsReady = true;
              if (savedCfi && typeof book.locations.percentageFromCfi === 'function') {
                const pct = Math.max(0, Math.min(100, Math.round(book.locations.percentageFromCfi(savedCfi) * 100)));
                progressText = pct + ' %';
                progBadge.textContent = progressText;
              }
            }).catch(() => {});
          }, 150);
        }
      }

      try {
        if (!global.Click2ReadVendor || typeof global.Click2ReadVendor.loadEpubJS !== 'function') {
          throw new Error('epub.js no está disponible en este entorno.');
        }
        await openEpubJSReader();
      } catch (err) {
        if (!closed) await openFallbackGoReader(true, err && err.message ? err.message : 'Error iniciando epub.js.');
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
      const VC = global.Click2ReadViewerCommon || null;
      const isAndroidComic = !!(global.__CLICK2READ_ENGINE__ && global.__CLICK2READ_ENGINE__.platform === 'android') || (global.innerWidth && global.innerWidth <= 760);
      const blobMax = isAndroidComic ? 12 : 24;
      const blobLRU = (VC && typeof VC.createLRUCache === 'function')
        ? VC.createLRUCache(blobMax, (evictedIdx, url) => {
            try { URL.revokeObjectURL(url); } catch {}
            const staleImg = typeof contenedor.querySelector === 'function'
              ? contenedor.querySelector('img[data-pg="' + evictedIdx + '"]')
              : null;
            if (staleImg) {
              staleImg.removeAttribute('src');
              staleImg.dataset.loaded = '0';
            }
          })
        : null;
      const blobUrlCache = blobLRU || new Map();
      let destroyed = false;

      async function openComicWithWasm() {
        contenedor.textContent = 'Extrayendo índice de cómic (libarchive WASM offline)…';
        const [{ Archive }, buf] = await Promise.all([
          global.Click2ReadVendor.loadLibArchive(),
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

      if ((ext === '.cbr' || ext === '.cb7') && global.Click2ReadVendor && typeof global.Click2ReadVendor.loadLibArchive === 'function') {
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
          if (global.Click2ReadVendor && typeof global.Click2ReadVendor.loadLibArchive === 'function') {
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
      const memKey = 'click2read_cbz_' + archivo.relPath;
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
          imgEl.onload = () => {
            if (destroyed) return;
            imgEl.style.minHeight = '';
            if (!loadImgElement._aspect && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
              loadImgElement._aspect = Math.max(0.4, Math.min(3.0, imgEl.naturalHeight / imgEl.naturalWidth));
              const w = Math.max(200, Math.floor(stage.clientWidth || 360));
              stage.querySelectorAll('img.v-comic-img').forEach((other) => {
                if (!other.complete || !other.naturalWidth) {
                  other.style.minHeight = Math.round(w * loadImgElement._aspect) + 'px';
                }
              });
            }
          };
          imgEl.setAttribute('src', src);
        }).catch(() => {
          imgEl.dataset.loaded = '0';
        });
      }

      function draw() {
        if (observer) { observer.disconnect(); observer = null; }
        stage.onscroll = null;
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
          const estW = Math.max(200, Math.floor((stage.clientWidth || global.innerWidth || 360) * (zoomPct > 0 ? zoomPct / 100 : 1)));
          const estH = Math.round(estW * (loadImgElement._aspect || 1.414));
          for (let i = 0; i < pageCount; i++) {
            const img = el('img', {
              alt: 'Página ' + (i + 1),
              className: 'v-comic-img',
              loading: 'lazy',
              'data-pg': String(i),
              style: { minHeight: estH + 'px' }
            });
            applyImgSize(img);
            stage.appendChild(img);
            imgs.push(img);
          }
          if (typeof IntersectionObserver !== 'undefined') {
            observer = new IntersectionObserver((entries) => {
              if (destroyed) return;
              entries.forEach((en) => {
                if (en.isIntersecting) {
                  const im = en.target;
                  const p = Number(im.getAttribute('data-pg') || '0');
                  loadImgElement(im, p);
                }
              });
            }, { root: stage, rootMargin: '600px 0px' });
            imgs.forEach((im) => observer.observe(im));
          } else {
            imgs.forEach((im, i) => loadImgElement(im, i));
          }
          stage.onscroll = () => {
            if (!cascade || !imgs.length || destroyed) return;
            const refY = stage.scrollTop + 48;
            let bestPg = 0;
            for (let i = 0; i < imgs.length; i++) {
              if (imgs[i].offsetTop <= refY) bestPg = i;
              else break;
            }
            if (bestPg !== page) {
              page = bestPg;
              lbl.textContent = 'Pág. ' + (bestPg + 1) + ' / ' + pageCount;
              slider.value = String(bestPg + 1);
              floatPill.show((bestPg + 1) + ' / ' + pageCount);
              try { localStorage.setItem(memKey, String(bestPg)); } catch {}
            }
          };
          if (imgs[page]) {
            loadImgElement(imgs[page], page);
            if (page > 0) stage.scrollTop = Math.max(0, imgs[page].offsetTop - 4);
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
        disableDoubleTap: true,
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
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      if (!ctx.legacyEngine && global.Click2ReadUnifiedViewer && global.Click2ReadOfficeReaders) {
        contenedor.textContent = 'Leyendo hoja de cálculo…';
        const buf = await V.fetchFileBuffer(archivo, ctx);
        return global.Click2ReadUnifiedViewer.openUnifiedOffice(contenedor, {
          buffer: buf,
          name: archivo.name,
          ext: archivo.ext || ((String(archivo.name || '').match(/\.[^.]+$/) || [''])[0]),
          size: archivo.size || buf.byteLength,
          relPath: archivo.relPath,
        }, ctx);
      }
      contenedor.textContent = 'Leyendo hoja de cálculo…';
      const VC = global.Click2ReadViewerCommon || null;
      const isAndroid = !!(global.__CLICK2READ_ENGINE__ && global.__CLICK2READ_ENGINE__.platform === 'android');
      const isXlsx = String(archivo.ext || archivo.name || '').toLowerCase().endsWith('.xlsx');
      const canSurgicalEdit = isXlsx && ctx.puedeGuardar !== false && !ctx.standalone && ctx.adapter && ctx.adapter.readXLSX;
      let loAvailable = false;
      if (!isAndroid && ctx.adapter && typeof ctx.adapter.officeCapabilities === 'function') {
        try {
          const caps = await ctx.adapter.officeCapabilities();
          loAvailable = !!(caps && caps.available);
        } catch {}
      }

      let editMode = false;
      let activeCleanup = () => {};
      let closed = false;

      async function openLibreOfficeMode() {
        activeCleanup();
        activeCleanup = () => {};
        const bBack = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Vista SheetJS');
        bBack.onclick = () => { openMain(); };
        const handle = await V.renderPDFViewer(contenedor, archivo, ctx, {
          loadingText: 'Convirtiendo planilla con LibreOffice local…',
          badgeText: 'Fidelidad LibreOffice local',
          memKey: 'click2read_office_pdf_' + archivo.relPath,
          extraButtons: [bBack],
          enablePdfLibStudio: false,
          loadBuffer: () => ctx.adapter.fetchOfficePdfBuffer(ctx.root, archivo.relPath),
          fallbackUrl: ctx.adapter.officePdfURL ? ctx.adapter.officePdfURL(ctx.root, archivo.relPath) : archivo.url,
          onError: async (err) => {
            if (!closed) await renderSheetJSView(err && err.message || 'LibreOffice no pudo convertir la planilla.');
            return { irA() {}, cerrar() {} };
          }
        });
        activeCleanup = () => { if (handle && handle.cerrar) handle.cerrar(); };
      }

      async function renderSheetJSView(noticeDetail) {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Cargando planilla con SheetJS offline…';
        const [XLSX, buf] = await Promise.all([
          global.Click2ReadVendor.loadSheetJS(),
          V.fetchFileBuffer(archivo, ctx)
        ]);
        if (closed) return;
        const wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: true, cellFormula: true, cellStyles: false });
        contenedor.textContent = '';

        const bar = el('div', { className: 'v-toolbar' });
        const sheetTabs = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '5px', alignItems: 'center' } });
        const colFilterSel = el('select', { className: 'aero-select sm', 'aria-label': 'Filtrar por columna', style: { maxWidth: '140px' } });
        colFilterSel.appendChild(el('option', { value: '-1' }, 'Todas las col.'));
        const searchInp = el('input', { type: 'search', className: 'aero-input', placeholder: 'Filtrar filas…', style: { maxWidth: '170px', minHeight: '34px', padding: '4px 8px' } });
        const bFreeze = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Inmovilizar la primera fila' }, 'Inmovilizar fila 1');
        const bFitSheet = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Ajustar tabla');
        const metaLbl = el('span', { className: 'muted-note' });
        bar.append(sheetTabs, colFilterSel, searchInp, bFreeze, bFitSheet, metaLbl);
        if (canSurgicalEdit) {
          const btnEdit = el('button', { className: 'pill-btn blue sm', type: 'button' }, '✎ Editar celdas (.xlsx)');
          btnEdit.onclick = () => { editMode = true; renderSurgicalEditor(); };
          bar.appendChild(btnEdit);
        }
        if (loAvailable) {
          const bLO = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Fidelidad LibreOffice');
          bLO.onclick = () => { openLibreOfficeMode(); };
          bar.appendChild(bLO);
        }

        let hasFormulas = false;
        (wb.SheetNames || []).forEach((sn) => {
          const ws = wb.Sheets[sn];
          if (!ws) return;
          Object.keys(ws).forEach((k) => { if (!k.startsWith('!') && ws[k] && ws[k].f) hasFormulas = true; });
        });

        const formulaBar = el('div', { className: 'v-xlsx-fxbar', 'aria-live': 'polite' });
        const fxRef = el('strong', { className: 'v-xlsx-fxref' }, 'Celda');
        const fxVal = el('span', { className: 'v-xlsx-fxval muted-note' }, hasFormulas ? 'Planilla con fórmulas (valores cacheados protegidos). Tocá una celda para inspeccionarla.' : 'Tocá cualquier celda para ver su referencia y valor completo.');
        formulaBar.append(fxRef, fxVal);

        const pagerBar = el('div', { className: 'v-toolbar hidden' });
        const host = el('div', { className: 'v-table-wrap v-xlsx-wrap' });
        contenedor.append(bar, formulaBar, host, pagerBar);
        if (noticeDetail && VC && typeof VC.showFallbackNotice === 'function') {
          VC.showFallbackNotice(contenedor, { title: 'LibreOffice no pudo convertir la planilla', detail: noticeDetail });
        }

        const sheetFit = V.attachTableAutoFit ? V.attachTableAutoFit(host, {
          minScale: 0.56,
          onChange: (on) => {
            bFitSheet.textContent = on ? 'Ajustar tabla' : 'Tabla 100 %';
            bFitSheet.className = 'pill-btn ' + (on ? 'blue' : 'silver') + ' sm';
          }
        }) : { refit() {}, setAutoFit() {}, setUserScale() {}, isAutoFit: () => false, destroy() {} };
        bFitSheet.onclick = () => sheetFit.setAutoFit(!sheetFit.isAutoFit());
        const sheetPinch = V.attachPinchZoom ? V.attachPinchZoom(host, host, {
          minScale: 0.85, maxScale: 2.5, doubleTapScale: 1.5,
          onLiveScale: (s) => sheetFit.setUserScale(s),
          onCommit: (s) => sheetFit.setUserScale(s)
        }) : { destroy() {} };
        activeCleanup = () => { sheetPinch.destroy(); sheetFit.destroy(); };

        const PAGE_ROWS = 120;
        let activeName = (wb.SheetNames && wb.SheetNames[0]) || '';
        let pageIdx = 0;
        let sortCol = -1; // -1 none, >=0 absolute sheet col index
        let sortDir = 'asc';
        let freezeFirstRow = false;
        let activeCellTd = null;

        function detectFreezeRow(ws) {
          if (!ws) return false;
          if (ws['!freeze'] && Number(ws['!freeze'].ySplit) > 0) return true;
          const views = ws['!views'];
          if (Array.isArray(views) && views.some((v) => v && Number(v.ySplit) > 0)) return true;
          return false;
        }

        function getCellDisplay(cell) {
          if (!cell) return '';
          if (cell.w != null) return String(cell.w);
          if (cell.v instanceof Date) return cell.v.toLocaleDateString('es-AR');
          return cell.v != null ? String(cell.v) : '';
        }

        function drawSheet(name, filterText, keepPage) {
          const sheetChanged = name !== activeName;
          activeName = name;
          if (!keepPage) pageIdx = 0;
          sheetTabs.querySelectorAll('button').forEach((b) => {
            b.className = 'pill-btn ' + (b.dataset.sheet === name ? 'blue' : 'silver') + ' sm';
          });
          host.textContent = '';
          pagerBar.textContent = '';
          pagerBar.classList.add('hidden');

          const ws = wb.Sheets[name];
          if (!ws || !ws['!ref']) {
            host.appendChild(el('p', { className: 'muted-note', style: { padding: '14px' } }, 'Esta hoja está vacía.'));
            metaLbl.textContent = '0 filas';
            return;
          }
          if (sheetChanged) {
            freezeFirstRow = detectFreezeRow(ws);
            sortCol = -1;
            sortDir = 'asc';
          }
          bFreeze.classList.toggle('blue', freezeFirstRow);
          bFreeze.classList.toggle('silver', !freezeFirstRow);

          const range = XLSX.utils.decode_range(ws['!ref']);
          const totalRows = range.e.r - range.s.r + 1;
          const totalCols = range.e.c - range.s.c + 1;

          // Actualizar selector de filtro por columna sin perder selección actual
          const prevFilterCol = colFilterSel.value;
          colFilterSel.textContent = '';
          colFilterSel.appendChild(el('option', { value: '-1' }, 'Todas las col.'));
          for (let c = range.s.c; c <= range.e.c; c++) {
            const label = XLSX.utils.encode_col(c);
            colFilterSel.appendChild(el('option', { value: String(c) }, 'Col. ' + label));
          }
          colFilterSel.value = (Number(prevFilterCol) >= range.s.c && Number(prevFilterCol) <= range.e.c) ? prevFilterCol : '-1';
          const filterColNum = Number(colFilterSel.value);

          // Anchos de columna desde !cols
          const colMeta = Array.isArray(ws['!cols']) ? ws['!cols'] : [];
          const colWidths = [];
          for (let c = range.s.c; c <= range.e.c; c++) {
            const cm = colMeta[c];
            let px = 0;
            if (cm && cm.wpx) px = cm.wpx;
            else if (cm && cm.wch) px = Math.round(cm.wch * 7.8 + 14);
            colWidths.push(px > 0 ? Math.max(56, Math.min(320, px)) : 0);
          }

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

          const needle = (filterText || '').trim().toLowerCase();
          const rowIndices = [];
          const pinnedHeaderIdx = (freezeFirstRow && totalRows > 1) ? range.s.r : -1;
          for (let r = range.s.r; r <= range.e.r; r++) {
            if (r === pinnedHeaderIdx) continue;
            if (needle) {
              let matched = false;
              if (filterColNum >= range.s.c && filterColNum <= range.e.c) {
                const cell = ws[XLSX.utils.encode_cell({ r, c: filterColNum })];
                matched = getCellDisplay(cell).toLowerCase().includes(needle);
              } else {
                for (let c = range.s.c; c <= range.e.c; c++) {
                  const cell = ws[XLSX.utils.encode_cell({ r, c })];
                  if (cell && getCellDisplay(cell).toLowerCase().includes(needle)) { matched = true; break; }
                }
              }
              if (!matched) continue;
            }
            rowIndices.push(r);
          }

          if (sortCol >= range.s.c && sortCol <= range.e.c && rowIndices.length > 1) {
            const cmpFn = (VC && typeof VC.compareCellValues === 'function')
              ? VC.compareCellValues
              : (a, b, d) => d === 'desc' ? String(b).localeCompare(String(a)) : String(a).localeCompare(String(b));
            rowIndices.sort((ra, rb) => {
              const ca = ws[XLSX.utils.encode_cell({ r: ra, c: sortCol })];
              const cb = ws[XLSX.utils.encode_cell({ r: rb, c: sortCol })];
              return cmpFn(getCellDisplay(ca), getCellDisplay(cb), sortDir);
            });
          }

          const totalPages = Math.max(1, Math.ceil(rowIndices.length / PAGE_ROWS));
          pageIdx = Math.max(0, Math.min(totalPages - 1, pageIdx));
          const start = pageIdx * PAGE_ROWS;
          const visibleRows = rowIndices.slice(start, start + PAGE_ROWS);

          const tbl = el('table', { className: 'v-table v-xlsx-table' });
          const thead = document.createElement('thead');
          const hdrRow = el('tr');
          hdrRow.appendChild(el('th', { className: 'v-xlsx-corner' }, '#'));
          for (let c = range.s.c; c <= range.e.c; c++) {
            const colLabel = XLSX.utils.encode_col(c);
            const arrow = sortCol === c ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
            const th = el('th', {
              className: 'v-xlsx-colhdr',
              title: 'Clic para ordenar por columna ' + colLabel,
              style: colWidths[c - range.s.c] ? { minWidth: colWidths[c - range.s.c] + 'px' } : undefined
            }, colLabel + arrow);
            th.onclick = () => {
              if (sortCol === c) {
                if (sortDir === 'asc') sortDir = 'desc';
                else { sortCol = -1; sortDir = 'asc'; }
              } else {
                sortCol = c;
                sortDir = 'asc';
              }
              drawSheet(activeName, searchInp.value, true);
            };
            hdrRow.appendChild(th);
          }
          thead.appendChild(hdrRow);

          function buildDataRow(r, isPinned) {
            const tr = el('tr', { className: isPinned ? 'v-xlsx-pinned-row' : '' });
            tr.appendChild(el('td', { className: 'v-xlsx-rownum' }, String(r + 1)));
            for (let c = range.s.c; c <= range.e.c; c++) {
              const key = r + ':' + c;
              if (!isPinned && mergeCovered[key]) continue;
              const ref = XLSX.utils.encode_cell({ r, c });
              const cell = ws[ref];
              const txt = getCellDisplay(cell);
              const td = el('td', { className: cell && cell.f ? 'v-cell-formula' : '' }, txt);
              if (colWidths[c - range.s.c]) td.style.minWidth = colWidths[c - range.s.c] + 'px';
              if (!isPinned && mergeStart[key]) {
                if (mergeStart[key].rowSpan > 1) td.rowSpan = mergeStart[key].rowSpan;
                if (mergeStart[key].colSpan > 1) td.colSpan = mergeStart[key].colSpan;
              }
              if (cell && cell.f) td.title = 'Fórmula: =' + cell.f;
              if (cell && cell.t === 'n') td.style.textAlign = 'right';
              td.onclick = () => {
                if (activeCellTd) activeCellTd.classList.remove('v-xlsx-cell-active');
                td.classList.add('v-xlsx-cell-active');
                activeCellTd = td;
                fxRef.textContent = ref;
                fxVal.textContent = cell && cell.f
                  ? ('=' + cell.f + '   →   ' + (txt || '(vacío)'))
                  : (txt || '(vacío)');
              };
              tr.appendChild(td);
            }
            return tr;
          }

          if (pinnedHeaderIdx >= 0) {
            thead.appendChild(buildDataRow(pinnedHeaderIdx, true));
          }
          tbl.appendChild(thead);

          const tbody = document.createElement('tbody');
          visibleRows.forEach((r) => tbody.appendChild(buildDataRow(r, false)));
          tbl.appendChild(tbody);
          host.appendChild(tbl);
          sheetFit.refit();
          metaLbl.textContent = 'Filas: ' + rowIndices.length + ' / ' + totalRows + ' · Col.: ' + totalCols;

          if (totalPages > 1) {
            pagerBar.classList.remove('hidden');
            const bPrevP = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Anterior');
            const pLbl = el('span', { className: 'muted-note' }, 'Página ' + (pageIdx + 1) + ' / ' + totalPages + ' (filas ' + (start + 1) + '–' + Math.min(rowIndices.length, start + PAGE_ROWS) + ')');
            const bNextP = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Siguiente ›');
            bPrevP.disabled = pageIdx <= 0;
            bNextP.disabled = pageIdx >= totalPages - 1;
            bPrevP.onclick = () => { pageIdx--; host.scrollTop = 0; drawSheet(activeName, searchInp.value, true); };
            bNextP.onclick = () => { pageIdx++; host.scrollTop = 0; drawSheet(activeName, searchInp.value, true); };
            pagerBar.append(bPrevP, pLbl, bNextP);
          }
        }

        (wb.SheetNames || []).forEach((nm) => {
          const b = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-sheet': nm }, nm);
          b.onclick = () => { drawSheet(nm, searchInp.value, false); };
          sheetTabs.appendChild(b);
        });
        bFreeze.onclick = () => { freezeFirstRow = !freezeFirstRow; drawSheet(activeName, searchInp.value, true); };
        colFilterSel.onchange = () => drawSheet(activeName, searchInp.value, false);
        searchInp.oninput = () => drawSheet(activeName, searchInp.value, false);
        if (activeName) drawSheet(activeName, '', false);
      }

      async function renderSurgicalEditor(fallbackReason) {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Cargando editor quirúrgico (.xlsx)…';
        const wb = await ctx.adapter.readXLSX(ctx.root, archivo.relPath);
        if (closed) return;
        contenedor.textContent = '';
        if (fallbackReason && VC && typeof VC.showFallbackNotice === 'function') {
          VC.showFallbackNotice(contenedor, {
            title: 'Se abrió en editor quirúrgico Go',
            detail: 'SheetJS no pudo renderizar esta planilla: ' + fallbackReason,
            actions: [{ label: 'Reintentar SheetJS', primary: true, onClick: () => { editMode = false; openMain(); } }]
          });
        }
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
          if (!global.Click2ReadVendor || !global.Click2ReadVendor.loadSheetJS) throw new Error('SheetJS no disponible');
          await renderSheetJSView();
        } catch (err) {
          const reason = err && err.message ? err.message : String(err);
          if (isXlsx && ctx.adapter && ctx.adapter.readXLSX) {
            await renderSurgicalEditor(reason);
          } else if (VC && typeof VC.showFallbackNotice === 'function') {
            contenedor.textContent = '';
            VC.showFallbackNotice(contenedor, {
              title: 'No se pudo abrir esta planilla',
              detail: reason,
              variant: 'error',
              actions: [
                loAvailable ? { label: 'Fidelidad LibreOffice', primary: true, onClick: () => openLibreOfficeMode() } : null,
                VC.canOpenExternal && VC.canOpenExternal(ctx, archivo) ? { label: 'Abrir externamente', onClick: () => VC.openExternalAction(ctx, archivo) } : null
              ].filter(Boolean)
            });
          } else {
            contenedor.textContent = 'No se pudo abrir la planilla: ' + reason;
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
    extensiones: ['.docx', '.docm', '.dotx'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      if (!ctx.legacyEngine && global.Click2ReadUnifiedViewer && global.Click2ReadOfficeReaders) {
        contenedor.textContent = 'Abriendo documento Word…';
        const buf = await V.fetchFileBuffer(archivo, ctx);
        return global.Click2ReadUnifiedViewer.openUnifiedOffice(contenedor, {
          buffer: buf,
          name: archivo.name,
          ext: '.docx',
          size: archivo.size || buf.byteLength,
          relPath: archivo.relPath,
        }, ctx);
      }
      contenedor.textContent = 'Abriendo documento Word…';
      const VC = global.Click2ReadViewerCommon || null;
      const keys = global.Click2ReadStorageKeys || {};
      const stateKey = (keys.docxStatePrefix || 'click2read_docx_state_') + (archivo.relPath || archivo.name || '');
      const isAndroid = !!(global.__CLICK2READ_ENGINE__ && global.__CLICK2READ_ENGINE__.platform === 'android');
      const canEdit = ctx.puedeGuardar !== false && !ctx.standalone && ctx.adapter && ctx.adapter.readDOCX;
      let loAvailable = false;
      if (!isAndroid && ctx.adapter && typeof ctx.adapter.officeCapabilities === 'function') {
        try {
          const caps = await ctx.adapter.officeCapabilities();
          loAvailable = !!(caps && caps.available);
        } catch {}
      }

      const saved = (VC && VC.ViewerState) ? VC.ViewerState.load(stateKey, {}) : {};
      let layoutMode = saved.layoutMode || ((global.innerWidth && global.innerWidth >= 900 && !isAndroid) ? 'page' : 'mobile');
      let zoomPct = Math.max(80, Math.min(300, Number(saved.zoomPct) || 100));
      let savedScrollPct = Math.max(0, Math.min(100, Number(saved.scrollPct) || 0));
      let activeCleanup = () => {};
      let closed = false;

      function persistDocxState() {
        if (VC && VC.ViewerState) {
          VC.ViewerState.save(stateKey, { layoutMode, zoomPct, scrollPct: savedScrollPct });
        }
      }

      async function openLibreOfficeMode() {
        activeCleanup();
        activeCleanup = () => {};
        const bBack = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Vista docx-preview');
        bBack.onclick = () => { openMain(); };
        const handle = await V.renderPDFViewer(contenedor, archivo, ctx, {
          loadingText: 'Convirtiendo documento Word con LibreOffice local…',
          badgeText: 'Fidelidad LibreOffice local',
          memKey: 'click2read_office_pdf_' + archivo.relPath,
          extraButtons: [bBack],
          enablePdfLibStudio: false,
          loadBuffer: () => ctx.adapter.fetchOfficePdfBuffer(ctx.root, archivo.relPath),
          fallbackUrl: ctx.adapter.officePdfURL ? ctx.adapter.officePdfURL(ctx.root, archivo.relPath) : archivo.url,
          onError: async (err) => {
            if (!closed) await renderFaithfulDocx(err && err.message || 'LibreOffice no pudo convertir el archivo Word.');
            return { irA() {}, cerrar() {} };
          }
        });
        activeCleanup = () => { if (handle && handle.cerrar) handle.cerrar(); };
      }

      async function renderFaithfulDocx(noticeDetail) {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Renderizando documento Word (docx-preview offline)…';
        const [docxLib, buf] = await Promise.all([
          global.Click2ReadVendor.loadDocxPreview(),
          V.fetchFileBuffer(archivo, ctx)
        ]);
        if (closed) return;
        contenedor.textContent = '';

        const bar = el('div', { className: 'v-toolbar' });
        const bLayout = el('button', { className: 'pill-btn blue sm', type: 'button' }, layoutMode === 'page' ? 'Vista: Página real' : 'Vista: Ajuste móvil');
        const bOut = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Alejar' }, '−');
        const lblZ = el('span', { className: 'muted-note' }, zoomPct + ' %');
        const bIn = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Acercar' }, '+');
        bar.append(bLayout, bOut, lblZ, bIn);
        if (canEdit) {
          const btnEdit = el('button', { className: 'pill-btn silver sm', type: 'button' }, '✎ Editar párrafos');
          btnEdit.onclick = () => renderParagraphEditor();
          bar.appendChild(btnEdit);
        }
        if (loAvailable) {
          const bLO = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Fidelidad LibreOffice');
          bLO.onclick = () => openLibreOfficeMode();
          bar.appendChild(bLO);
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
        if (noticeDetail && VC && typeof VC.showFallbackNotice === 'function') {
          VC.showFallbackNotice(contenedor, { title: 'LibreOffice local no pudo convertir el archivo', detail: noticeDetail });
        }

        async function renderDocxIntoIframe() {
          scratch.textContent = '';
          const isPage = layoutMode === 'page';
          await docxLib.renderAsync(buf, scratch, null, {
            inWrapper: true,
            ignoreWidth: !isPage,
            ignoreHeight: !isPage,
            ignoreFonts: false,
            breakPages: true,
            renderHeaders: true,
            renderFooters: true,
            renderFootnotes: true,
            renderEndnotes: true,
            useBase64URL: true
          });
          const extractedStyles = [];
          scratch.querySelectorAll('style').forEach((s) => {
            extractedStyles.push(s.textContent || '');
            s.remove();
          });
          const cleanMarkup = scratch.innerHTML.replace(/<script\b[\s\S]*?<\/script>/gi, '');
          scratch.textContent = '';
          const css = isPage
            ? 'html,body{margin:0;padding:12px 0;background:#dce6f0;color:#1a2430;font-family:system-ui,-apple-system,sans-serif}' +
              '.docx-wrapper{background:transparent!important;padding:0 12px!important;display:flex;flex-direction:column;align-items:center}' +
              '.docx-wrapper>section.docx{background:#fff!important;box-shadow:0 4px 16px rgba(14,52,84,0.18)!important;margin:0 auto 14px!important;box-sizing:border-box!important}' +
              '.docx-wrapper img,.docx-wrapper svg{max-width:100%;height:auto}'
            : 'html,body{margin:0;padding:0;width:100%;max-width:100%;overflow-x:hidden;background:#fff;color:#1a2430;font-family:system-ui,-apple-system,sans-serif;-webkit-text-size-adjust:100%}' +
              '#doc-zoom{width:100%;max-width:100%;box-sizing:border-box}' +
              '.docx-wrapper{background:transparent!important;padding:0!important;margin:0!important;width:100%!important;min-width:0!important;display:block!important}' +
              '.docx-wrapper>section.docx{width:100%!important;max-width:100%!important;min-width:0!important;min-height:auto!important;margin:0 auto 10px!important;padding:clamp(12px,4vw,36px) clamp(12px,4.5vw,44px)!important;box-sizing:border-box!important;box-shadow:none!important;overflow-wrap:anywhere!important;word-break:break-word!important}' +
              '.docx-wrapper p,.docx-wrapper span,.docx-wrapper li,.docx-wrapper div{max-width:100%!important;overflow-wrap:anywhere}' +
              '.docx-wrapper table{max-width:100%!important;width:100%!important;display:block;overflow-x:auto;border-collapse:collapse}' +
              '.docx-wrapper img,.docx-wrapper svg{max-width:100%!important;height:auto!important}';
          frame.srcdoc = '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
            '<meta name="viewport" content="width=device-width,initial-scale=1">' +
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'; font-src data:;">' +
            '<style>' + extractedStyles.join('\n') + '\n' + css + '</style></head><body><div id="doc-zoom">' + cleanMarkup + '</div></body></html>';
        }

        await renderDocxIntoIframe();

        function applyZoom() {
          lblZ.textContent = zoomPct + ' %';
          const stageH = Math.max(240, Math.floor(stage.clientHeight || (global.innerHeight || 640) - 56));
          frame.style.width = zoomPct > 100 ? (zoomPct + '%') : '100%';
          frame.style.minHeight = Math.round(stageH * Math.max(1, zoomPct / 100)) + 'px';
          try {
            const docZoom = frame.contentDocument && frame.contentDocument.getElementById('doc-zoom');
            if (docZoom) {
              const rfs = V.getReaderFontScale ? V.getReaderFontScale() : 100;
              docZoom.style.fontSize = rfs === 100 ? '' : (rfs + '%');
            }
          } catch (_) {}
        }
        const unsubDocxFont = V.onReaderFontScaleChange ? V.onReaderFontScaleChange((pct) => {
          zoomPct = Math.max(80, Math.min(300, pct));
          applyZoom();
          persistDocxState();
        }) : () => {};
        applyZoom();
        if (savedScrollPct > 0) {
          setTimeout(() => {
            if (closed) return;
            stage.scrollTop = Math.round(((stage.scrollHeight - stage.clientHeight) * savedScrollPct) / 100);
          }, 120);
        }
        stage.onscroll = () => {
          savedScrollPct = stage.scrollHeight > stage.clientHeight
            ? Math.round((stage.scrollTop / (stage.scrollHeight - stage.clientHeight)) * 100)
            : 0;
          persistDocxState();
        };

        const unbindDocxFit = V.observeAutoFit ? V.observeAutoFit(stage, () => applyZoom()) : () => {};
        const docxPinch = V.attachPinchZoom ? V.attachPinchZoom(stage, frame, {
          mode: 'callback', minScale: 0.8, maxScale: 3, doubleTapScale: 1.85,
          getScale: () => zoomPct / 100,
          onCommit: (s) => {
            zoomPct = s <= 1.03 && s >= 0.97 ? 100 : Math.min(300, Math.max(80, Math.round(s * 100)));
            applyZoom();
            persistDocxState();
          }
        }) : { destroy() {} };
        activeCleanup = () => {
          stage.onscroll = null;
          unbindDocxFit();
          docxPinch.destroy();
          unsubDocxFont();
        };
        bLayout.onclick = () => {
          layoutMode = layoutMode === 'page' ? 'mobile' : 'page';
          bLayout.textContent = layoutMode === 'page' ? 'Vista: Página real' : 'Vista: Ajuste móvil';
          persistDocxState();
          renderDocxIntoIframe().catch((e) => { if (ctx.notificar) ctx.notificar('Error cambiando vista: ' + (e && e.message || e)); });
        };
        bIn.onclick = () => { zoomPct = Math.min(300, zoomPct + 20); applyZoom(); persistDocxState(); };
        bOut.onclick = () => { zoomPct = Math.max(80, zoomPct - 20); applyZoom(); persistDocxState(); };
      }

      async function renderParagraphEditor(fallbackReason) {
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
        if (fallbackReason && VC && typeof VC.showFallbackNotice === 'function') {
          const acts = [{ label: 'Reintentar docx-preview', primary: true, onClick: () => openMain() }];
          if (loAvailable) acts.push({ label: 'Fidelidad LibreOffice', onClick: () => openLibreOfficeMode() });
          VC.showFallbackNotice(contenedor, { title: 'Se abrió en editor simple de párrafos (Go)', detail: fallbackReason, actions: acts });
        }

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
          if (!global.Click2ReadVendor || !global.Click2ReadVendor.loadDocxPreview) throw new Error('docx-preview no disponible');
          await renderFaithfulDocx();
        } catch (err) {
          await renderParagraphEditor(err && err.message ? err.message : 'Error en docx-preview.');
        }
      }

      await openMain();
      return { irA() {}, cerrar() { closed = true; activeCleanup(); } };
    }
  });

  async function abrirPptx(contenedor, archivo, ctx) {
      if (!ctx.legacyEngine && global.Click2ReadUnifiedViewer && global.Click2ReadOfficeReaders) {
        contenedor.textContent = 'Abriendo presentación…';
        const buf = await V.fetchFileBuffer(archivo, ctx);
        const magic = typeof global.Click2ReadOfficeReaders.detectPresentationMagic === 'function'
          ? global.Click2ReadOfficeReaders.detectPresentationMagic(buf)
          : 'unknown';
        const nameLow = String(archivo.name || archivo.relPath || '').toLowerCase();
        const isLegacyExt = nameLow.endsWith('.ppt') || nameLow.endsWith('.pps') || nameLow.endsWith('.pot');
        const effectiveExt = magic === 'ole2' ? '.ppt' : (magic === 'zip' ? '.pptx' : (isLegacyExt ? '.ppt' : '.pptx'));
        const fallbackCtx = Object.assign({}, ctx, {
          onCompatibilityFallback: effectiveExt === '.ppt'
            ? async () => {
                if (!ctx.adapter || typeof ctx.adapter.readLegacyDoc !== 'function') {
                  throw new Error('Extractor de respaldo no disponible.');
                }
                contenedor.textContent = 'Extrayendo vista previa de texto e imágenes…';
                const doc = await ctx.adapter.readLegacyDoc(ctx.root, archivo.relPath);
                const backBtn = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Volver a presentación');
                backBtn.onclick = () => { abrirPptx(contenedor, archivo, ctx); };
                if (typeof V.renderRichDocument === 'function') {
                  return V.renderRichDocument(contenedor, doc, backBtn);
                }
                contenedor.textContent = '';
                const bar = el('div', { className: 'v-toolbar' });
                bar.appendChild(backBtn);
                const page = el('div', { className: 'v-epub-reader', style: { overflowWrap: 'anywhere' } });
                (doc.blocks || []).forEach((b) => page.appendChild(el('p', {}, b.text)));
                contenedor.append(bar, page);
                return { irA() {}, cerrar() {} };
              }
            : () => abrirPptx(
                contenedor,
                archivo,
                Object.assign({}, ctx, { legacyEngine: true, puedeGuardar: false })
              ),
        });
        return global.Click2ReadUnifiedViewer.openUnifiedOffice(contenedor, {
          buffer: buf,
          name: archivo.name,
          ext: effectiveExt,
          size: archivo.size || buf.byteLength,
          relPath: archivo.relPath,
        }, fallbackCtx);
      }
      const VC = global.Click2ReadViewerCommon || null;
      const keys = global.Click2ReadStorageKeys || {};
      const stateKey = (keys.pptxStatePrefix || 'click2read_pptx_state_') + (archivo.relPath || archivo.name || '');
      const isAndroid = !!(global.__CLICK2READ_ENGINE__ && global.__CLICK2READ_ENGINE__.platform === 'android');
      const canEdit = ctx.puedeGuardar !== false && !ctx.standalone && ctx.adapter && typeof ctx.adapter.readPPTX === 'function';

      let loAvailable = false;
      if (!isAndroid && ctx.adapter && typeof ctx.adapter.officeCapabilities === 'function') {
        try {
          const caps = await ctx.adapter.officeCapabilities();
          loAvailable = !!(caps && caps.available);
        } catch {}
      }

      const savedState = (VC && VC.ViewerState)
        ? VC.ViewerState.load(stateKey, {})
        : {};
      const prefs = {
        slideIndex: Math.max(0, Number(savedState && savedState.slideIndex) || 0),
        fitMode: savedState && savedState.fitMode === 'fit-width' ? 'fit-width' : 'fit-screen',
        zoomPct: Math.max(0, Math.min(isAndroid ? 250 : 320, Number(savedState && savedState.zoomPct) || 0)),
        showNotes: !!(savedState && savedState.showNotes),
        showThumbs: savedState && typeof savedState.showThumbs === 'boolean' ? savedState.showThumbs : true
      };

      function persistState() {
        if (VC && VC.ViewerState) {
          VC.ViewerState.save(stateKey, {
            slideIndex: currentSlideIdx,
            fitMode: prefs.fitMode,
            zoomPct: prefs.zoomPct,
            showNotes: prefs.showNotes,
            showThumbs: prefs.showThumbs
          });
        }
      }

      function attachFallbackBanner(targetEl, title, detail, retryCanvasFn) {
        if (!VC || typeof VC.showFallbackNotice !== 'function') return;
        const actions = [];
        if (typeof retryCanvasFn === 'function') {
          actions.push({ label: 'Reintentar Canvas', primary: true, onClick: retryCanvasFn });
        }
        if (loAvailable) {
          actions.push({ label: 'Fidelidad LibreOffice', onClick: () => { openLibreOfficeMode(); } });
        }
        VC.showFallbackNotice(targetEl, { title, detail, actions });
      }

      let closed = false;
      let activeCleanup = () => {};
      let activeIrA = () => {};
      let currentSlideIdx = prefs.slideIndex;

      async function openLibreOfficeMode() {
        activeCleanup();
        activeCleanup = () => {};
        const btnCanvas = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Vista Canvas (PptxViewJS)');
        btnCanvas.onclick = () => {
          openCanvasMode().catch((err) => openSurgicalGoMode(false, err && err.message ? err.message : 'No se pudo iniciar PptxViewJS.'));
        };
        const extraBtns = [btnCanvas];
        if (canEdit) {
          const btnEdit = el('button', { className: 'pill-btn blue sm', type: 'button' }, '✎ Editar textos');
          btnEdit.onclick = () => { openSurgicalGoMode(true); };
          extraBtns.push(btnEdit);
        }
        const handle = await V.renderPDFViewer(contenedor, archivo, ctx, {
          loadingText: 'Convirtiendo presentación con LibreOffice local…',
          badgeText: 'Fidelidad LibreOffice local',
          memKey: 'click2read_pptx_lo_' + archivo.relPath,
          extraButtons: extraBtns,
          enablePdfLibStudio: false,
          loadBuffer: () => ctx.adapter.fetchOfficePdfBuffer(ctx.root, archivo.relPath),
          fallbackUrl: ctx.adapter.officePdfURL ? ctx.adapter.officePdfURL(ctx.root, archivo.relPath) : archivo.url,
          onError: async (err) => {
            if (!closed) {
              const reason = err && err.message ? err.message : 'LibreOffice local no pudo convertir esta presentación.';
              await openCanvasMode(reason).catch((cErr) => {
                openSurgicalGoMode(false, reason + ' / Canvas: ' + (cErr && cErr.message ? cErr.message : 'error'));
              });
            }
            return { irA() {}, cerrar() {} };
          }
        });
        if (closed) { if (handle && handle.cerrar) handle.cerrar(); return; }
        activeIrA = (pos) => { if (handle && handle.irA) handle.irA(pos); };
        activeCleanup = () => { if (handle && handle.cerrar) handle.cerrar(); };
      }

      async function openSurgicalGoMode(openEditorInitially, fallbackReason) {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Leyendo presentación PowerPoint (editor quirúrgico Go)…';
        const pres = await ctx.adapter.readPPTX(ctx.root, archivo.relPath);
        if (closed) return;
        contenedor.textContent = '';
        const edits = new Map();
        const slideCount = Math.max(0, (pres.slides || []).length);
        let idx = slideCount > 0 ? Math.max(0, Math.min(slideCount - 1, currentSlideIdx)) : 0;
        currentSlideIdx = idx;
        let showEditor = !!openEditorInitially;
        let showNotes = !!prefs.showNotes;
        let showThumbs = !!prefs.showThumbs;

        const bar = el('div', { className: 'v-toolbar' + (showEditor ? ' v-toolbar-pinned' : '') });
        const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Anterior');
        const jumpInp = el('input', {
          className: 'aero-input v-pptx-slide-input',
          type: 'number',
          min: '1',
          max: String(Math.max(1, slideCount)),
          value: String(idx + 1),
          'aria-label': 'Ir a diapositiva'
        });
        const totalLbl = el('span', { className: 'muted-note' }, '/ ' + slideCount);
        const bNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Siguiente ›');
        const bThumbs = el('button', { className: 'pill-btn sm ' + (showThumbs ? 'blue' : 'silver'), type: 'button' }, 'Miniaturas');
        const bNotes = el('button', { className: 'pill-btn sm ' + (showNotes ? 'blue' : 'silver'), type: 'button' }, 'Notas');
        const bBackCanvas = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ Vista Canvas');
        bBackCanvas.onclick = () => {
          openCanvasMode().catch((err) => {
            if (ctx.notificar) ctx.notificar('Canvas no disponible: ' + (err && err.message ? err.message : err));
          });
        };
        bar.append(bPrev, jumpInp, totalLbl, bNext, bThumbs, bNotes, bBackCanvas);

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
        const slideAR = (pres.aspectRatio && pres.aspectRatio > 0.35 && pres.aspectRatio < 3.5) ? pres.aspectRatio : (16 / 9);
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
        const notesPanel = el('div', { className: 'v-pptx-notes' + (showNotes ? '' : ' hidden'), role: 'region', 'aria-label': 'Notas del presentador' });
        const notesHead = el('strong', {}, 'Notas del presentador');
        const notesText = el('div', { className: 'v-pptx-notes-body' });
        notesPanel.append(notesHead, notesText);
        const thumbs = el('div', { className: 'v-pptx-thumbs' + (showThumbs ? '' : ' hidden') });
        const editList = el('div', { className: 'v-subpanel' + (showEditor ? '' : ' hidden') });
        contenedor.append(bar, stageWrap, notesPanel, thumbs, editList);

        if (fallbackReason) {
          attachFallbackBanner(
            contenedor,
            'Se abrió en modo de edición/respaldo Go',
            'El renderizado Canvas (PptxViewJS) no pudo mostrarse: ' + fallbackReason,
            () => { openCanvasMode().catch(() => {}); }
          );
        }

        function renderThumbs() {
          thumbs.textContent = '';
          (pres.slides || []).forEach((_, i) => {
            const b = el('button', { className: 'v-pptx-thumb' + (i === idx ? ' active' : ''), type: 'button', 'aria-label': 'Diapositiva ' + (i + 1) }, String(i + 1));
            b.onclick = () => { idx = i; currentSlideIdx = i; persistState(); renderSlide(); };
            thumbs.appendChild(b);
          });
        }

        function renderSlide() {
          const s = pres.slides[idx];
          jumpInp.value = String(idx + 1);
          floatPill.show((idx + 1) + ' / ' + slideCount);
          bPrev.disabled = idx <= 0;
          bNext.disabled = idx >= slideCount - 1;
          stage.textContent = '';
          stage.style.background = (s && s.bgColorHex) ? s.bgColorHex : '#ffffff';
          editList.textContent = '';
          const noteVal = s && s.notes ? s.notes : '';
          bNotes.textContent = noteVal ? 'Notas ●' : 'Notas';
          notesText.textContent = noteVal || 'Esta diapositiva no tiene notas del presentador.';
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

          persistState();
          if (ctx.informarPosicion) ctx.informarPosicion('slide=' + idx);
        }

        function goTo(nextIdx) {
          if (slideCount <= 0) return;
          idx = Math.max(0, Math.min(slideCount - 1, nextIdx));
          currentSlideIdx = idx;
          renderSlide();
        }

        bPrev.onclick = () => goTo(idx - 1);
        bNext.onclick = () => goTo(idx + 1);
        jumpInp.onchange = () => { const n = parseInt(jumpInp.value, 10); if (Number.isFinite(n)) goTo(n - 1); };
        jumpInp.onkeydown = (ev) => { if (ev.key === 'Enter') { const n = parseInt(jumpInp.value, 10); if (Number.isFinite(n)) goTo(n - 1); } };
        bThumbs.onclick = () => {
          showThumbs = !showThumbs;
          prefs.showThumbs = showThumbs;
          thumbs.classList.toggle('hidden', !showThumbs);
          bThumbs.classList.toggle('blue', showThumbs);
          bThumbs.classList.toggle('silver', !showThumbs);
          persistState();
        };
        bNotes.onclick = () => {
          showNotes = !showNotes;
          prefs.showNotes = showNotes;
          notesPanel.classList.toggle('hidden', !showNotes);
          bNotes.classList.toggle('blue', showNotes);
          bNotes.classList.toggle('silver', !showNotes);
          persistState();
        };
        bToggleEdit.onclick = () => {
          showEditor = !showEditor;
          editList.classList.toggle('hidden', !showEditor);
          bSave.classList.toggle('hidden', !showEditor);
          bar.classList.toggle('v-toolbar-pinned', showEditor);
          bToggleEdit.textContent = showEditor ? 'Ocultar editor' : '✎ Editar textos';
          if (typeof contenedor.dispatchEvent === 'function') contenedor.dispatchEvent(new CustomEvent('click2read-toolbar-sync'));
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
          if (idx < slideCount - 1) { goTo(idx + 1); return true; }
          return false;
        }, () => {
          if (idx > 0) { goTo(idx - 1); return true; }
          return false;
        }) : null;
        const keyHandler = (ev) => {
          const tag = (ev.target && ev.target.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea') return;
          if (ev.key === 'ArrowRight' || ev.key === 'PageDown' || ev.key === ' ') { ev.preventDefault(); goTo(idx + 1); }
          else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); goTo(idx - 1); }
          else if (ev.key === 'Home') { ev.preventDefault(); goTo(0); }
          else if (ev.key === 'End') { ev.preventDefault(); goTo(slideCount - 1); }
        };
        document.addEventListener('keydown', keyHandler);
        renderSlide();
        activeIrA = (pos) => {
          if (String(pos).startsWith('slide=')) {
            goTo(Number(String(pos).slice(6)) || 0);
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

      async function openCanvasMode(noticeDetail) {
        activeCleanup();
        activeCleanup = () => {};
        contenedor.textContent = 'Renderizando presentación PowerPoint (PptxViewJS + Chart.js offline)…';
        const [PptxLib, buf] = await Promise.all([
          global.Click2ReadVendor.loadPptxViewJS(),
          V.fetchFileBuffer(archivo, ctx)
        ]);
        if (closed) return;

        // Extraer notas del presentador en paralelo usando JSZip offline (no bloquea el primer render).
        let slideNotes = [];
        const notesPromise = (VC && typeof VC.extractPptxNotesFromZip === 'function' && global.Click2ReadVendor && typeof global.Click2ReadVendor.loadJSZip === 'function')
          ? global.Click2ReadVendor.loadJSZip()
              .then((JSZipLib) => VC.extractPptxNotesFromZip(JSZipLib, buf))
              .catch(() => [])
          : Promise.resolve([]);

        contenedor.textContent = '';
        const bar = el('div', { className: 'v-toolbar' });
        const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button', 'aria-label': 'Diapositiva anterior' }, '‹ Anterior');
        const jumpInp = el('input', {
          className: 'aero-input v-pptx-slide-input',
          type: 'number',
          min: '1',
          max: '1',
          value: '1',
          'aria-label': 'Ir a diapositiva'
        });
        const totalLbl = el('span', { className: 'muted-note' }, '/ 1');
        const bNext = el('button', { className: 'pill-btn silver sm', type: 'button', 'aria-label': 'Diapositiva siguiente' }, 'Siguiente ›');
        const bFit = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Alternar ajustar a pantalla o al ancho' }, prefs.fitMode === 'fit-width' ? 'Ajustar: Ancho' : 'Ajustar: Pantalla');
        const bOut = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Alejar', 'aria-label': 'Alejar' }, '−');
        const zLbl = el('span', { className: 'muted-note v-pptx-zoom-lbl' }, prefs.zoomPct > 0 ? (prefs.zoomPct + ' %') : '100 %');
        const bIn = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Acercar', 'aria-label': 'Acercar' }, '+');
        const bThumbs = el('button', { className: 'pill-btn sm ' + (prefs.showThumbs ? 'blue' : 'silver'), type: 'button' }, 'Miniaturas');
        const bNotes = el('button', { className: 'pill-btn sm ' + (prefs.showNotes ? 'blue' : 'silver'), type: 'button' }, 'Notas');
        const bPresent = el('button', { className: 'pill-btn blue sm', type: 'button', title: 'Modo presentación pantalla completa (F)' }, '▶ Presentar');
        bar.append(bPrev, jumpInp, totalLbl, bNext, bFit, bOut, zLbl, bIn, bThumbs, bNotes, bPresent);

        if (canEdit) {
          const bEdit = el('button', { className: 'pill-btn silver sm', type: 'button' }, '✎ Editar textos (Go)');
          bEdit.onclick = () => { openSurgicalGoMode(true); };
          bar.appendChild(bEdit);
        }
        if (loAvailable) {
          const bLO = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Renderizar con LibreOffice local en PC' }, 'Fidelidad LibreOffice');
          bLO.onclick = () => { openLibreOfficeMode(); };
          bar.appendChild(bLO);
        }

        const stageWrap = el('div', { className: 'v-pptx-wrap' });
        const canvas = el('canvas', { className: 'v-pptx-canvas' });
        stageWrap.appendChild(canvas);
        const floatPill = V.createFloatingIndicator ? V.createFloatingIndicator(contenedor) : { show() {}, destroy() {} };
        const notesPanel = el('div', { className: 'v-pptx-notes' + (prefs.showNotes ? '' : ' hidden'), role: 'region', 'aria-label': 'Notas del presentador' });
        const notesHead = el('strong', {}, 'Notas del presentador');
        const notesText = el('div', { className: 'v-pptx-notes-body' }, 'Cargando notas…');
        notesPanel.append(notesHead, notesText);
        const thumbs = el('div', { className: 'v-pptx-thumbs' + (prefs.showThumbs ? '' : ' hidden'), role: 'tablist', 'aria-label': 'Miniaturas de diapositivas' });
        contenedor.append(bar, stageWrap, notesPanel, thumbs);

        if (noticeDetail) {
          attachFallbackBanner(contenedor, 'LibreOffice local no pudo convertir el archivo', noticeDetail, null);
        }

        const viewer = new PptxLib.PPTXViewer({
          canvas,
          slideSizeMode: 'fit',
          backgroundColor: '#ffffff',
          autoChartRerenderDelayMs: 0
        });
        await viewer.loadFile(new Uint8Array(buf));
        if (closed) { try { viewer.destroy(); } catch {} return; }

        const total = Math.max(1, viewer.getSlideCount ? viewer.getSlideCount() : 1);
        const innerProc = viewer.processor && viewer.processor.processor ? viewer.processor.processor : null;
        const slideDims = (viewer.processor && typeof viewer.processor.getSlideDimensions === 'function')
          ? viewer.processor.getSlideDimensions()
          : (innerProc && typeof innerProc.getSlideDimensions === 'function'
            ? innerProc.getSlideDimensions()
            : { cx: 12192000, cy: 6858000 });
        const slideAR = (slideDims && slideDims.cx > 0 && slideDims.cy > 0)
          ? Math.max(0.35, Math.min(3.5, slideDims.cx / slideDims.cy))
          : (16 / 9);

        jumpInp.max = String(total);
        totalLbl.textContent = '/ ' + total;

        let idx = Math.max(0, Math.min(total - 1, currentSlideIdx));
        currentSlideIdx = idx;
        let zoomPct = prefs.zoomPct;
        let fitMode = prefs.fitMode;
        let renderSeq = 0;
        let renderTimer = null;
        let renderQueue = Promise.resolve();
        let presCanvas = null;
        let presCtrl = null;
        const isCompact = () => isAndroid || (global.innerWidth && global.innerWidth <= 760);

        // Serializa renderSlide y generateSlideThumbnail porque PptxViewJS comparte drawingDocument.
        function enqueueRender(taskFn) {
          const run = renderQueue.then(taskFn, taskFn);
          renderQueue = run.catch(() => {});
          return run;
        }

        function computePlanFor(availW, availH, mode, zPct) {
          if (VC && typeof VC.computeSlideRenderPlan === 'function') {
            return VC.computeSlideRenderPlan(slideDims, availW, availH, mode, zPct, global.devicePixelRatio || 1, isCompact());
          }
          const rect = V.computeContainRect ? V.computeContainRect(availW, availH, slideAR) : { width: availW, height: Math.round(availW / slideAR) };
          const scale = zPct > 0 ? zPct / 100 : 1;
          const cw = Math.max(120, Math.round(rect.width * scale));
          const ch = Math.max(60, Math.round(cw / slideAR));
          return { aspectRatio: slideAR, cssWidth: cw, cssHeight: ch, renderWidth: cw, renderHeight: ch, effectiveZoomPct: Math.round(scale * 100) };
        }

        function applyCanvasCSS(targetCanvas, plan) {
          targetCanvas.style.maxWidth = 'none';
          targetCanvas.style.maxHeight = 'none';
          targetCanvas.style.width = plan.cssWidth + 'px';
          targetCanvas.style.height = plan.cssHeight + 'px';
          targetCanvas.width = plan.renderWidth;
          targetCanvas.height = plan.renderHeight;
        }

        function updateNotesUI() {
          const noteVal = slideNotes[idx] || '';
          bNotes.textContent = noteVal ? 'Notas ●' : 'Notas';
          notesText.textContent = noteVal || 'Esta diapositiva no tiene notas del presentador.';
          if (presCtrl && presCtrl.isOpen()) {
            presCtrl.update(idx, total, noteVal);
          }
        }

        function syncStageAlign(plan) {
          const availW = Math.max(0, (stageWrap.clientWidth || 0) - 12);
          const availH = Math.max(0, (stageWrap.clientHeight || 0) - 12);
          stageWrap.style.justifyContent = (plan.cssHeight > availH + 2) ? 'flex-start' : 'center';
          stageWrap.style.alignItems = (plan.cssWidth > availW + 2) ? 'flex-start' : 'center';
        }

        async function renderMainSlide(forceSlideIdx) {
          if (closed) return;
          const targetIdx = typeof forceSlideIdx === 'number' ? forceSlideIdx : idx;
          const seq = ++renderSeq;
          const pad = (stageWrap.clientWidth || 0) <= 560 ? 2 : 16;
          const availW = Math.max(200, (stageWrap.clientWidth || global.innerWidth || 960) - pad);
          const availH = Math.max(160, (stageWrap.clientHeight || (global.innerHeight || 640) - 120) - pad);
          const plan = computePlanFor(availW, availH, fitMode, zoomPct);
          applyCanvasCSS(canvas, plan);
          syncStageAlign(plan);
          zLbl.textContent = plan.effectiveZoomPct + ' %';
          bFit.textContent = fitMode === 'fit-width' ? 'Ajustar: Ancho' : 'Ajustar: Pantalla';
          await enqueueRender(async () => {
            if (closed || seq !== renderSeq) return;
            if (typeof viewer.setCanvas === 'function') viewer.setCanvas(canvas);
            await viewer.renderSlide(targetIdx, canvas, { quality: 'high' });
          });
        }

        async function renderPresentationSlide() {
          if (closed || !presCtrl || !presCtrl.isOpen() || !presCanvas) return;
          const pStage = presCtrl.getStage();
          if (!pStage) return;
          const pW = Math.max(240, (pStage.clientWidth || global.innerWidth || 1280) - 8);
          const pH = Math.max(180, (pStage.clientHeight || global.innerHeight || 720) - 8);
          const plan = computePlanFor(pW, pH, 'fit-screen', 100);
          applyCanvasCSS(presCanvas, plan);
          await enqueueRender(async () => {
            if (closed || !presCtrl || !presCtrl.isOpen() || !presCanvas) return;
            if (typeof viewer.setCanvas === 'function') viewer.setCanvas(presCanvas);
            await viewer.renderSlide(idx, presCanvas, { quality: 'high' });
          });
        }

        function scheduleRender(delayMs) {
          clearTimeout(renderTimer);
          renderTimer = setTimeout(() => {
            if (closed) return;
            if (presCtrl && presCtrl.isOpen()) renderPresentationSlide();
            else renderMainSlide();
          }, delayMs);
        }

        // ---- Miniaturas visuales perezosas (máx. 60 simultáneas, en cola serializada) ----
        const maxRenderedThumbs = Math.min(total, 60);
        const thumbButtons = [];
        const thumbSlots = [];
        const renderedThumbSet = new Set();
        let thumbObserver = null;
        let thumbQueueBusy = false;
        const pendingThumbs = [];

        function updateActiveThumb() {
          thumbButtons.forEach((btn, i) => {
            const isAct = i === idx;
            btn.classList.toggle('active', isAct);
            btn.setAttribute('aria-selected', String(isAct));
            if (isAct && prefs.showThumbs && typeof btn.scrollIntoView === 'function') {
              try { btn.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch {}
            }
          });
        }

        async function drainThumbQueue() {
          if (thumbQueueBusy || closed || !prefs.showThumbs) return;
          thumbQueueBusy = true;
          try {
            while (pendingThumbs.length > 0 && !closed && prefs.showThumbs) {
              const i = pendingThumbs.shift();
              if (renderedThumbSet.has(i) || i >= maxRenderedThumbs) continue;
              if (presCtrl && presCtrl.isOpen()) break;
              renderedThumbSet.add(i);
              const slot = thumbSlots[i];
              if (!slot || !innerProc || typeof innerProc.generateSlideThumbnail !== 'function') continue;
              const tw = 160;
              const th = Math.max(70, Math.min(180, Math.round(tw / slideAR)));
              await enqueueRender(async () => {
                if (closed || !prefs.showThumbs || (presCtrl && presCtrl.isOpen())) {
                  renderedThumbSet.delete(i);
                  return;
                }
                let tCanvas = null;
                try {
                  tCanvas = await innerProc.generateSlideThumbnail(i, tw, th);
                  if (!tCanvas || closed) return;
                  const dataUrl = typeof tCanvas.toDataURL === 'function' ? tCanvas.toDataURL('image/png') : '';
                  if (dataUrl && slot) {
                    slot.textContent = '';
                    slot.appendChild(el('img', { src: dataUrl, alt: 'Miniatura ' + (i + 1), className: 'v-pptx-thumb-img', loading: 'lazy', decoding: 'async' }));
                  }
                } catch (_) {
                  // Conservar badge numérico si una diapositiva puntual falla al generar miniatura.
                } finally {
                  if (tCanvas) {
                    try { tCanvas.width = 0; tCanvas.height = 0; } catch {}
                  }
                }
              });
              // Restaurar el canvas principal activo si el engine lo re-apuntó.
              if (!closed && typeof viewer.setCanvas === 'function') viewer.setCanvas(canvas);
              await new Promise((r) => setTimeout(r, 12));
            }
          } finally {
            thumbQueueBusy = false;
          }
        }

        function queueThumb(i) {
          if (i < 0 || i >= maxRenderedThumbs || renderedThumbSet.has(i)) return;
          if (!pendingThumbs.includes(i)) pendingThumbs.push(i);
          drainThumbQueue();
        }

        function buildThumbStrip() {
          thumbs.textContent = '';
          thumbButtons.length = 0;
          thumbSlots.length = 0;
          const cardW = slideAR < 1 ? 66 : 96;
          const cardH = Math.max(46, Math.min(110, Math.round(cardW / slideAR)));
          for (let i = 0; i < total; i++) {
            const btn = el('button', {
              className: 'v-pptx-thumb-card' + (i === idx ? ' active' : ''),
              type: 'button',
              role: 'tab',
              'aria-selected': String(i === idx),
              'aria-label': 'Diapositiva ' + (i + 1),
              style: { width: cardW + 'px' }
            });
            const slot = el('div', { className: 'v-pptx-thumb-preview', style: { width: cardW + 'px', height: cardH + 'px' } }, String(i + 1));
            const num = el('span', { className: 'v-pptx-thumb-num' }, String(i + 1));
            btn.append(slot, num);
            btn.onclick = () => { goToSlide(i); };
            thumbs.appendChild(btn);
            thumbButtons.push(btn);
            thumbSlots.push(slot);
          }
          if (typeof IntersectionObserver === 'function' && innerProc && typeof innerProc.generateSlideThumbnail === 'function') {
            thumbObserver = new IntersectionObserver((entries) => {
              entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                const i = Number(entry.target.getAttribute('data-slide-idx'));
                if (Number.isFinite(i)) queueThumb(i);
              });
            }, { root: thumbs, rootMargin: '120px' });
            thumbButtons.forEach((btn, i) => {
              btn.setAttribute('data-slide-idx', String(i));
              if (i < maxRenderedThumbs) thumbObserver.observe(btn);
            });
          } else if (innerProc && typeof innerProc.generateSlideThumbnail === 'function') {
            for (let i = 0; i < Math.min(maxRenderedThumbs, 12); i++) queueThumb(i);
          }
        }

        async function goToSlide(nextIdx) {
          idx = Math.max(0, Math.min(total - 1, nextIdx));
          currentSlideIdx = idx;
          jumpInp.value = String(idx + 1);
          floatPill.show((idx + 1) + ' / ' + total);
          bPrev.disabled = idx <= 0;
          bNext.disabled = idx >= total - 1;
          updateActiveThumb();
          updateNotesUI();
          persistState();
          if (ctx.informarPosicion) ctx.informarPosicion('slide=' + idx);
          if (presCtrl && presCtrl.isOpen()) {
            await renderPresentationSlide();
          } else {
            await renderMainSlide(idx);
          }
        }

        function openPresentation() {
          if (!VC || typeof VC.createPresentationController !== 'function') return;
          if (!presCtrl) {
            presCtrl = VC.createPresentationController({
              title: archivo.name || 'Presentación',
              onNavigate: (nextIdx) => { goToSlide(nextIdx); },
              onResize: () => { scheduleRender(90); },
              onClose: () => {
                if (presCanvas) {
                  try { presCanvas.width = 0; presCanvas.height = 0; } catch {}
                  presCanvas = null;
                }
                if (!closed) {
                  if (typeof viewer.setCanvas === 'function') viewer.setCanvas(canvas);
                  scheduleRender(40);
                  drainThumbQueue();
                }
              }
            });
          }
          const pStage = presCtrl.open(idx, total, slideNotes[idx] || '');
          if (!pStage) return;
          pStage.textContent = '';
          presCanvas = el('canvas', { className: 'v-pptx-canvas' });
          pStage.appendChild(presCanvas);
          renderPresentationSlide();
        }

        buildThumbStrip();
        notesPromise.then((list) => {
          if (closed) return;
          slideNotes = Array.isArray(list) ? list : [];
          updateNotesUI();
        });

        bPrev.onclick = () => goToSlide(idx - 1);
        bNext.onclick = () => goToSlide(idx + 1);
        jumpInp.onchange = () => { const n = parseInt(jumpInp.value, 10); if (Number.isFinite(n)) goToSlide(n - 1); };
        jumpInp.onkeydown = (ev) => { if (ev.key === 'Enter') { const n = parseInt(jumpInp.value, 10); if (Number.isFinite(n)) goToSlide(n - 1); } };
        bFit.onclick = () => {
          fitMode = fitMode === 'fit-screen' ? 'fit-width' : 'fit-screen';
          prefs.fitMode = fitMode;
          zoomPct = 0;
          prefs.zoomPct = 0;
          persistState();
          renderMainSlide(idx);
        };
        const maxZoom = isCompact() ? 250 : 320;
        bIn.onclick = () => {
          zoomPct = zoomPct <= 0 ? 125 : Math.min(maxZoom, zoomPct + 25);
          prefs.zoomPct = zoomPct;
          persistState();
          renderMainSlide(idx);
        };
        bOut.onclick = () => {
          zoomPct = zoomPct <= 100 ? 0 : Math.max(0, zoomPct - 25);
          prefs.zoomPct = zoomPct;
          persistState();
          renderMainSlide(idx);
        };
        bThumbs.onclick = () => {
          prefs.showThumbs = !prefs.showThumbs;
          thumbs.classList.toggle('hidden', !prefs.showThumbs);
          bThumbs.classList.toggle('blue', prefs.showThumbs);
          bThumbs.classList.toggle('silver', !prefs.showThumbs);
          persistState();
          if (prefs.showThumbs) drainThumbQueue();
        };
        bNotes.onclick = () => {
          prefs.showNotes = !prefs.showNotes;
          notesPanel.classList.toggle('hidden', !prefs.showNotes);
          bNotes.classList.toggle('blue', prefs.showNotes);
          bNotes.classList.toggle('silver', !prefs.showNotes);
          persistState();
        };
        bPresent.onclick = () => openPresentation();

        const pptxPinch = V.attachPinchZoom ? V.attachPinchZoom(stageWrap, canvas, {
          mode: 'callback',
          minScale: 1,
          maxScale: maxZoom / 100,
          doubleTapScale: 1.9,
          getScale: () => (zoomPct <= 0 ? 1 : zoomPct / 100),
          onCommit: (s) => {
            zoomPct = s <= 1.03 ? 0 : Math.min(maxZoom, Math.round(s * 100));
            prefs.zoomPct = zoomPct;
            persistState();
            scheduleRender(80);
          }
        }) : { destroy() {} };
        const unbindCanvasFit = V.observeAutoFit ? V.observeAutoFit(stageWrap, () => {
          if (!closed) scheduleRender(140);
        }) : () => {};

        const unbindSwipe = V.attachSwipe ? V.attachSwipe(stageWrap, () => {
          if (idx < total - 1) { goToSlide(idx + 1); return true; }
          return false;
        }, () => {
          if (idx > 0) { goToSlide(idx - 1); return true; }
          return false;
        }) : null;
        const keyHandler = (ev) => {
          if (presCtrl && presCtrl.isOpen()) return;
          const tag = (ev.target && ev.target.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
          if (ev.key === 'ArrowRight' || ev.key === 'PageDown' || ev.key === ' ') { ev.preventDefault(); goToSlide(idx + 1); }
          else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); goToSlide(idx - 1); }
          else if (ev.key === 'Home') { ev.preventDefault(); goToSlide(0); }
          else if (ev.key === 'End') { ev.preventDefault(); goToSlide(total - 1); }
          else if (ev.key === 'f' || ev.key === 'F') { ev.preventDefault(); openPresentation(); }
          else if (ev.key === 'n' || ev.key === 'N') { ev.preventDefault(); bNotes.click(); }
        };
        document.addEventListener('keydown', keyHandler);

        activeIrA = (pos) => {
          if (String(pos).startsWith('slide=')) {
            goToSlide(Number(String(pos).slice(6)) || 0);
          }
        };
        activeCleanup = () => {
          clearTimeout(renderTimer);
          if (presCtrl) { try { presCtrl.close(); } catch {} presCtrl = null; }
          if (thumbObserver) { try { thumbObserver.disconnect(); } catch {} thumbObserver = null; }
          pendingThumbs.length = 0;
          pptxPinch.destroy();
          floatPill.destroy();
          unbindCanvasFit();
          if (unbindSwipe) unbindSwipe();
          document.removeEventListener('keydown', keyHandler);
          try { viewer.destroy(); } catch {}
        };

        await goToSlide(idx);
      }

      try {
        if (!global.Click2ReadVendor || typeof global.Click2ReadVendor.loadPptxViewJS !== 'function') {
          throw new Error('PptxViewJS no está disponible en este entorno.');
        }
        await openCanvasMode();
      } catch (err) {
        const reason = err && err.message ? err.message : 'Error desconocido al cargar PptxViewJS.';
        if (!closed) await openSurgicalGoMode(false, reason);
      }

      return {
        irA(pos) { activeIrA(pos); },
        cerrar() {
          closed = true;
          activeCleanup();
        }
      };
  }
  register({
    id: 'pptx',
    nombre: 'PowerPoint (.pptx/.ppt)',
    extensiones: ['.pptx', '.pptm', '.ppsx', '.potx', '.ppt', '.pps', '.pot'],
    puedeEditar: false,
    abrir: abrirPptx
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
      const core = global.Click2ReadCore;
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
      let unsubEmlFont = () => {};
      if (msg.textBody) {
        const pre = el('pre', { className: 'v-pre', style: { flex: 'none', minHeight: '0' } }, msg.textBody);
        const emlFontCtrl = V.createFontScaleControl ? V.createFontScaleControl((pct) => {
          pre.style.fontSize = pct === 100 ? '' : Math.round(12.5 * (pct / 100)) + 'px';
        }) : null;
        if (emlFontCtrl) {
          const emlBar = el('div', { className: 'v-toolbar' });
          emlBar.appendChild(emlFontCtrl.el);
          wrap.insertBefore(emlBar, hdr);
          unsubEmlFont = () => emlFontCtrl.destroy();
        }
        const emlInit = V.getReaderFontScale ? V.getReaderFontScale() : 100;
        if (emlInit !== 100) pre.style.fontSize = Math.round(12.5 * (emlInit / 100)) + 'px';
        wrap.appendChild(pre);
        emlPinch = V.attachPinchZoom ? V.attachPinchZoom(wrap, pre, {
          minScale: 0.8, maxScale: 2.2, disableDoubleTap: true,
          getScale: () => (V.getReaderFontScale ? V.getReaderFontScale() / 100 : 1),
          onLiveScale: (s) => { pre.style.fontSize = Math.abs(s - 1) <= 0.03 ? '' : Math.round(12.5 * s) + 'px'; },
          onCommit: (s) => {
            const pct = V.setReaderFontScale ? V.setReaderFontScale(Math.round(s * 100)) : Math.round(s * 100);
            pre.style.fontSize = pct === 100 ? '' : Math.round(12.5 * (pct / 100)) + 'px';
          }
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
      return { irA() {}, cerrar() { unbindFit(); emlPinch.destroy(); unsubEmlFont(); } };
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
      let loadedFace = null;
      try {
        const face = new FontFace(fam, 'url("' + archivo.url + '")');
        await face.load();
        document.fonts.add(face);
        loadedFace = face;
        sample.style.fontFamily = '"' + fam + '", sans-serif';
      } catch (e) {
        sample.textContent = 'No se pudo cargar la fuente: ' + e.message;
      }
      return {
        irA() {},
        cerrar() {
          fontPinch.destroy();
          if (loadedFace && document.fonts && typeof document.fonts.delete === 'function') {
            try { document.fonts.delete(loadedFace); } catch {}
            loadedFace = null;
          }
        }
      };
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
      const core = global.Click2ReadCore;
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
