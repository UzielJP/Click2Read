/* Visor y estudio PDF offline (PDF.js Canvas + pdf-lib).
 * Se registra sobre window.Click2ReadViewers compartiendo PC y Android.
 */
(function (global) {
  'use strict';
  const V = global.Click2ReadViewers;
  if (!V) return;
  const {
    register, el, fmtSize, fetchFileBuffer, attachSwipe, attachPinchZoom,
    observeAutoFit, createFloatingIndicator, sanitizeWinAnsi,
    saveNewBinaryCopy, pickFileInFolder, parentDir
  } = V;

  // 3. PDF REAL OFFLINE (PDF.js Canvas + Estudio pdf-lib: reordenar, extraer, anotar, rotar + copia nueva sin pisar original)
  async function renderPDFViewer(contenedor, archivo, ctx, opts) {
    const o = opts || {};
    contenedor.textContent = '';

    const VC = global.Click2ReadViewerCommon || null;
    const keys = global.Click2ReadStorageKeys || {};
    const isAndroid = !!(global.__CLICK2READ_ENGINE__ && global.__CLICK2READ_ENGINE__.platform === 'android');
    const isCompact = () => isAndroid || (global.innerWidth && global.innerWidth <= 760);
    const stateKey = o.stateKey || ((keys.pdfStatePrefix || 'click2read_pdf_state_') + (archivo.relPath || archivo.name || ''));
    const memKey = o.memKey || ('click2read_pdf_page_' + archivo.relPath);
    const savedState = (VC && VC.ViewerState) ? VC.ViewerState.load(stateKey, {}) : {};

    const bar = el('div', { className: 'v-toolbar' });
    const bSide = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Índice y miniaturas' }, '☰ Índice');
    const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Página anterior' }, '‹');
    const pageInput = el('input', { type: 'number', min: '1', value: '1', className: 'aero-input', style: { width: '58px', textAlign: 'center', minHeight: '34px', padding: '4px 6px' }, 'aria-label': 'Página actual' });
    const pageTotalLbl = el('span', { className: 'muted-note' }, '/ —');
    const bNext = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Página siguiente' }, '›');
    const bFit = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Alternar ajustar ancho o página completa' }, savedState.fitMode === 'fit-page' ? 'Ajustar: Página' : 'Ajustar: Ancho');
    const bZoomOut = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Alejar' }, '−');
    const zoomLbl = el('span', { className: 'muted-note' }, '100 %');
    const bZoomIn = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Acercar' }, '+');
    const bMode = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Página única');
    const bSearchToggle = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Buscar en el PDF (Ctrl+F)' }, 'Buscar');
    const infoLbl = el('span', { className: 'muted-note' }, o.loadingText || 'Cargando PDF…');
    bar.append(bSide, bPrev, pageInput, pageTotalLbl, bNext, bFit, bZoomOut, zoomLbl, bZoomIn, bMode, bSearchToggle, infoLbl);

    if (o.downloadUrl !== false) {
      const dlHref = o.downloadUrl || (ctx.adapter && ctx.adapter.fileURL(ctx.root, archivo.relPath, true));
      if (dlHref) {
        bar.appendChild(el('a', { href: dlHref, className: 'pill-btn silver sm' }, 'Descargar'));
      }
    }

    const searchBar = el('div', { className: 'v-subpanel v-pdf-search hidden' });
    const searchRow = el('div', { className: 'v-toolbar', style: { border: '0', padding: '0', background: 'transparent' } });
    const searchInp = el('input', { type: 'search', className: 'aero-input sm', placeholder: 'Buscar texto en el PDF…', style: { flex: '1', minWidth: '150px' } });
    const bSearchPrev = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Coincidencia anterior' }, '↑');
    const bSearchNext = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Siguiente coincidencia' }, '↓');
    const searchStatus = el('span', { className: 'muted-note' });
    const bSearchClose = el('button', { className: 'pill-btn silver sm', type: 'button', 'aria-label': 'Cerrar búsqueda' }, '×');
    searchRow.append(searchInp, bSearchPrev, bSearchNext, searchStatus, bSearchClose);
    searchBar.appendChild(searchRow);

    const warnBanner = el('div', { className: 'aero-callout-blue', style: { display: 'none' } });
    const studioPanel = el('div', { className: 'v-subpanel hidden', style: { marginBottom: '8px' } });

    async function askInput(title, msg, defVal) {
      if (global.Click2ReadShell && typeof global.Click2ReadShell.promptDialog === 'function') {
        return global.Click2ReadShell.promptDialog(title, msg, defVal || '');
      }
      return global.prompt(msg || title, defVal || '');
    }

    let rawPdfBytes = null;
    let pdfDoc = null;
    let pdfjsRef = null;
    let currentPage = Math.max(1, Number(savedState.page) || 1);
    let zoomScale = Math.max(0.75, Math.min(3.5, Number(savedState.zoomScale) || 1.0));
    let fitMode = savedState.fitMode === 'fit-page' ? 'fit-page' : 'fit-width';
    let singlePage = !!savedState.singlePage;
    let destroyed = false;
    let observer = null;
    let thumbObserver = null;
    let unbindSwipe = null;
    let keyHandler = null;
    let lastOuterW = 0;
    let lastOuterH = 0;
    let defaultPageAspect = 1.414; // A4 fallback hasta medir página 1
    let renderSeq = 0;
    let resizeTimer = null;
    const renderedCards = new Map(); // pageNum -> card
    const textCache = new Map(); // pageNum -> string
    let searchMatches = []; // [{ pageNum, snippet }]
    let searchIdx = -1;
    let activeSearchQuery = '';
    let sidebarOpen = false;
    let sidebarTab = 'outline';

    function persistPdfState() {
      if (VC && VC.ViewerState) {
        VC.ViewerState.save(stateKey, { page: currentPage, zoomScale, fitMode, singlePage });
      }
      try { localStorage.setItem(memKey, String(currentPage)); } catch {}
    }

    // Botones extra (p. ej. toggles del puente LibreOffice)
    if (Array.isArray(o.extraButtons)) {
      o.extraButtons.forEach((btn) => { if (btn) bar.appendChild(btn); });
    }

    // Estudio cliente pdf-lib (reordenar, extraer, anotar, rotar -> siempre copia nueva, nunca sobrescribe original)
    if (o.enablePdfLibStudio) {
      const bStudio = el('button', { className: 'pill-btn blue sm', type: 'button' }, '✎ Organizar / Anotar PDF');
      bar.appendChild(bStudio);

      if (ctx.adapter && ctx.adapter.pdfMerge && !ctx.standalone) {
        const bMerge = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Unir PDF');
        bMerge.onclick = async () => {
          try {
            const other = await pickFileInFolder(ctx.adapter, ctx.root, {
              startDir: parentDir(archivo.relPath),
              extensions: ['.pdf'],
              excludeRelPath: archivo.relPath,
              title: 'Elegir PDF para unir detrás de ' + archivo.name,
              emptyHint: 'No hay otros archivos .pdf en esta carpeta.'
            });
            if (!other || !other.trim()) return;
            const res = await ctx.adapter.pdfMerge(ctx.root, [archivo.relPath, other.trim()], '');
            ctx.notificar('PDF unido guardado en ' + res.entry.relPath + ' (originales intactos).');
            if (ctx.onRefresh) ctx.onRefresh();
          } catch (e) { ctx.notificar(e.message); }
        };
        bar.appendChild(bMerge);
      }

      let studioOpen = false;
      let pageItems = []; // [{ origIdx, selected, rotateDeg }]
      let notes = []; // [{ origIdx, text, pos, color }]

      function initStudioState() {
        const n = pdfDoc ? pdfDoc.numPages : 0;
        pageItems = [];
        for (let i = 0; i < n; i++) {
          pageItems.push({ origIdx: i, selected: true, rotateDeg: 0 });
        }
        notes = [];
      }

      function parseOrderList(raw, total) {
        const seen = new Set();
        const out = [];
        String(raw || '').split(/[\s,;]+/).forEach((tok) => {
          const num = parseInt(tok, 10);
          if (num >= 1 && num <= total && !seen.has(num - 1)) {
            seen.add(num - 1);
            out.push(num - 1);
          }
        });
        return out;
      }

      async function buildAndSaveWithPdfLib(onlySelected) {
        if (!rawPdfBytes) {
          ctx.notificar('Esperá a que termine de cargar el PDF.');
          return;
        }
        const chosen = onlySelected ? pageItems.filter((it) => it.selected) : pageItems.slice();
        if (!chosen.length) {
          ctx.notificar('Seleccioná al menos una página.');
          return;
        }
        const PDFLib = await global.Click2ReadVendor.loadPDFLib();
        const srcDoc = await PDFLib.PDFDocument.load(rawPdfBytes, { ignoreEncryption: false });
        const outDoc = await PDFLib.PDFDocument.create();
        const indices = chosen.map((it) => it.origIdx);
        const copied = await outDoc.copyPages(srcDoc, indices);

        let font = null;
        if (notes.length > 0) {
          font = await outDoc.embedFont(PDFLib.StandardFonts.Helvetica);
        }

        const colorMap = {
          blue: PDFLib.rgb(0.07, 0.36, 0.65),
          red: PDFLib.rgb(0.75, 0.14, 0.14),
          green: PDFLib.rgb(0.11, 0.49, 0.24),
          dark: PDFLib.rgb(0.12, 0.14, 0.18)
        };

        copied.forEach((pg, outIdx) => {
          const meta = chosen[outIdx];
          if (meta.rotateDeg) {
            const cur = pg.getRotation ? pg.getRotation().angle : 0;
            pg.setRotation(PDFLib.degrees((cur + meta.rotateDeg) % 360));
          }
          const pageNotes = notes.filter((nt) => nt.origIdx === meta.origIdx);
          if (pageNotes.length && font) {
            const sz = pg.getSize();
            pageNotes.forEach((nt, nIdx) => {
              const safeText = sanitizeWinAnsi(nt.text).slice(0, 180);
              if (!safeText.trim()) return;
              const fontSize = 12;
              const padX = 8;
              const padY = 5;
              const textW = Math.min(sz.width - 48, font.widthOfTextAtSize(safeText, fontSize));
              const boxW = Math.min(sz.width - 32, textW + padX * 2);
              const boxH = fontSize + padY * 2;
              const x = 18;
              let y = sz.height - 28 - boxH - (nIdx * (boxH + 6));
              if (nt.pos === 'bottom') y = 18 + (nIdx * (boxH + 6));
              else if (nt.pos === 'center') y = Math.max(20, (sz.height / 2) - (nIdx * (boxH + 6)));
              y = Math.max(12, Math.min(sz.height - boxH - 12, y));
              const col = colorMap[nt.color] || colorMap.blue;
              pg.drawRectangle({
                x,
                y,
                width: boxW,
                height: boxH,
                color: PDFLib.rgb(0.98, 0.99, 1),
                borderColor: col,
                borderWidth: 1,
                opacity: 0.92
              });
              pg.drawText(safeText, {
                x: x + padX,
                y: y + padY + 1,
                size: fontSize,
                font,
                color: col
              });
            });
          }
          outDoc.addPage(pg);
        });

        const savedBytes = await outDoc.save();
        const suffix = onlySelected ? 'extraido' : (notes.length ? 'anotado' : 'editado');
        await saveNewBinaryCopy(
          ctx,
          archivo.relPath,
          suffix,
          'application/pdf',
          savedBytes,
          'edición PDF offline con pdf-lib (copia nueva)'
        );
      }

      function renderStudioUI() {
        studioPanel.textContent = '';
        if (!pdfDoc) {
          studioPanel.appendChild(el('p', { className: 'muted-note' }, 'Cargá un PDF válido para usar el editor offline (pdf-lib).'));
          return;
        }
        if (!pageItems.length) initStudioState();

        const head = el('div', { className: 'v-toolbar', style: { marginBottom: '8px' } });
        head.appendChild(el('strong', {}, 'Estudio PDF offline (siempre guarda copia nueva, original intacto)'));
        const bSelAll = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Todas');
        const bInv = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Invertir');
        const bRotSel = el('button', { className: 'pill-btn silver sm', type: 'button' }, '↻ Rotar seleccionadas +90°');
        const bReset = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Restablecer');
        bSelAll.onclick = () => { pageItems.forEach((it) => { it.selected = true; }); renderStudioUI(); };
        bInv.onclick = () => { pageItems.forEach((it) => { it.selected = !it.selected; }); renderStudioUI(); };
        bRotSel.onclick = () => {
          pageItems.forEach((it) => { if (it.selected) it.rotateDeg = (it.rotateDeg + 90) % 360; });
          renderStudioUI();
        };
        bReset.onclick = () => { initStudioState(); renderStudioUI(); };
        head.append(bSelAll, bInv, bRotSel, bReset);

        // Reordenar rápido por lista (ej. 3,1,2)
        const orderRow = el('div', { className: 'v-toolbar', style: { marginBottom: '8px' } });
        const orderInp = el('input', {
          type: 'text',
          className: 'aero-input',
          style: { maxWidth: '220px', minHeight: '32px', padding: '4px 8px' },
          placeholder: 'Orden ej. ' + pageItems.slice(0, 4).map((p) => p.origIdx + 1).reverse().join(','),
          value: pageItems.map((p) => p.origIdx + 1).join(',')
        });
        const bApplyOrder = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Aplicar orden');
        bApplyOrder.onclick = () => {
          const parsed = parseOrderList(orderInp.value, pdfDoc.numPages);
          if (!parsed.length) {
            ctx.notificar('Ingresá números de página válidos entre 1 y ' + pdfDoc.numPages + '.');
            return;
          }
          const byOrig = new Map(pageItems.map((it) => [it.origIdx, it]));
          pageItems = parsed.map((idx) => byOrig.get(idx) || { origIdx: idx, selected: true, rotateDeg: 0 });
          renderStudioUI();
        };
        orderRow.append(el('span', { className: 'muted-note' }, 'Orden de páginas:'), orderInp, bApplyOrder);

        // Lista visual de páginas con ↑ ↓ y rotación individual
        const listWrap = el('div', {
          style: {
            display: 'flex', flexWrap: 'wrap', gap: '6px',
            maxHeight: '150px', overflowY: 'auto', padding: '4px 0', marginBottom: '8px'
          }
        });
        pageItems.forEach((item, pos) => {
          const chip = el('div', {
            style: {
              display: 'inline-flex', alignItems: 'center', gap: '4px',
              padding: '4px 8px', borderRadius: '8px',
              border: '1px solid ' + (item.selected ? '#2e88d0' : '#c6d9e8'),
              background: item.selected ? '#eaf5ff' : '#f7fafc', fontSize: '12px'
            }
          });
          const chk = el('input', { type: 'checkbox', 'aria-label': 'Seleccionar página ' + (item.origIdx + 1) });
          chk.checked = item.selected;
          chk.onchange = () => { item.selected = chk.checked; renderStudioUI(); };
          const bUp = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Mover antes', style: { padding: '2px 5px', minHeight: '22px' } }, '‹');
          bUp.disabled = pos === 0;
          bUp.onclick = () => {
            if (pos <= 0) return;
            const tmp = pageItems[pos - 1];
            pageItems[pos - 1] = pageItems[pos];
            pageItems[pos] = tmp;
            renderStudioUI();
          };
          const bDn = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Mover después', style: { padding: '2px 5px', minHeight: '22px' } }, '›');
          bDn.disabled = pos === pageItems.length - 1;
          bDn.onclick = () => {
            if (pos >= pageItems.length - 1) return;
            const tmp = pageItems[pos + 1];
            pageItems[pos + 1] = pageItems[pos];
            pageItems[pos] = tmp;
            renderStudioUI();
          };
          const bRot = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Rotar 90°', style: { padding: '2px 5px', minHeight: '22px' } }, '↻' + (item.rotateDeg ? (' ' + item.rotateDeg + '°') : ''));
          bRot.onclick = () => { item.rotateDeg = (item.rotateDeg + 90) % 360; renderStudioUI(); };
          chip.append(chk, el('strong', {}, 'P.' + (item.origIdx + 1)), bUp, bDn, bRot);
          listWrap.appendChild(chip);
        });

        // Anotaciones / notas de texto
        const noteRow = el('div', { className: 'v-toolbar', style: { marginBottom: '6px' } });
        const notePageSel = el('select', { className: 'aero-select sm', 'aria-label': 'Página para la nota' });
        for (let i = 1; i <= pdfDoc.numPages; i++) {
          const opt = el('option', { value: String(i - 1) }, 'Pág. ' + i);
          if (i === currentPage) opt.selected = true;
          notePageSel.appendChild(opt);
        }
        const noteText = el('input', { type: 'text', className: 'aero-input', placeholder: 'Escribir nota/anotación de texto…', style: { flex: '1', minWidth: '180px', minHeight: '32px', padding: '4px 8px' } });
        const notePos = el('select', { className: 'aero-select sm' });
        [['top', 'Arriba'], ['bottom', 'Abajo'], ['center', 'Centro']].forEach(([v, l]) => notePos.appendChild(el('option', { value: v }, l)));
        const noteCol = el('select', { className: 'aero-select sm' });
        [['blue', 'Azul'], ['red', 'Rojo'], ['green', 'Verde'], ['dark', 'Oscuro']].forEach(([v, l]) => noteCol.appendChild(el('option', { value: v }, l)));
        const bAddNote = el('button', { className: 'pill-btn silver sm', type: 'button' }, '+ Agregar nota');
        bAddNote.onclick = () => {
          const txt = noteText.value.trim();
          if (!txt) { ctx.notificar('Escribí el texto de la nota primero.'); return; }
          notes.push({ origIdx: Number(notePageSel.value) || 0, text: txt, pos: notePos.value, color: noteCol.value });
          noteText.value = '';
          renderStudioUI();
        };
        noteRow.append(el('span', { className: 'muted-note' }, 'Nota:'), notePageSel, noteText, notePos, noteCol, bAddNote);

        const notesList = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' } });
        notes.forEach((nt, idx) => {
          const pill = el('span', {
            style: {
              display: 'inline-flex', alignItems: 'center', gap: '6px',
              padding: '3px 8px', borderRadius: '999px', background: '#fff7e0', border: '1px solid #e5c46a', fontSize: '12px'
            }
          });
          const bDel = el('button', { type: 'button', style: { border: 'none', background: 'transparent', cursor: 'pointer', fontWeight: '700' }, title: 'Quitar nota' }, '×');
          bDel.onclick = () => { notes.splice(idx, 1); renderStudioUI(); };
          pill.append(document.createTextNode('P.' + (nt.origIdx + 1) + ' (' + nt.pos + '): ' + nt.text.slice(0, 40)), bDel);
          notesList.appendChild(pill);
        });

        // Botones de guardado (SIEMPRE copia nueva)
        const saveRow = el('div', { className: 'v-toolbar' });
        const selectedCount = pageItems.filter((it) => it.selected).length;
        const bSaveAll = el('button', { className: 'pill-btn green sm', type: 'button' }, 'Guardar copia completa (' + pageItems.length + ' pág.)');
        const bExtract = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Extraer seleccionadas (' + selectedCount + ' pág.)');
        const busyLbl = el('span', { className: 'muted-note' });

        async function runSave(onlySel) {
          bSaveAll.disabled = true;
          bExtract.disabled = true;
          busyLbl.textContent = 'Generando copia PDF offline…';
          try {
            await buildAndSaveWithPdfLib(onlySel);
            busyLbl.textContent = 'Listo (original intacto).';
          } catch (err) {
            busyLbl.textContent = 'Error: ' + (err && err.message || err);
            ctx.notificar('No se pudo generar el PDF: ' + (err && err.message || err));
          } finally {
            bSaveAll.disabled = false;
            bExtract.disabled = false;
          }
        }
        bSaveAll.onclick = () => runSave(false);
        bExtract.onclick = () => runSave(true);
        saveRow.append(bSaveAll, bExtract, busyLbl);

        studioPanel.append(head, orderRow, listWrap, noteRow);
        if (notes.length) studioPanel.appendChild(notesList);
        studioPanel.appendChild(saveRow);
      }

      bStudio.onclick = () => {
        studioOpen = !studioOpen;
        studioPanel.classList.toggle('hidden', !studioOpen);
        bStudio.textContent = studioOpen ? 'Cerrar estudio PDF' : '✎ Organizar / Anotar PDF';
        if (studioOpen) renderStudioUI();
      };
    }

    const mainLayout = el('div', { className: 'v-pdf-layout' });
    const sidebar = el('aside', { className: 'v-pdf-sidebar hidden', 'aria-label': 'Índice y miniaturas del PDF' });
    const sideTabs = el('div', { className: 'v-pdf-side-tabs' });
    const tabOutline = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Índice');
    const tabThumbs = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Miniaturas');
    sideTabs.append(tabOutline, tabThumbs);
    const sideBody = el('div', { className: 'v-pdf-side-body' });
    sidebar.append(sideTabs, sideBody);

    const stage = el('div', { className: 'v-pdf-stage' });
    const stageInner = el('div', { className: 'v-pdf-inner' });
    stage.appendChild(stageInner);
    mainLayout.append(sidebar, stage);
    const floatPill = createFloatingIndicator(contenedor);
    contenedor.append(bar, searchBar, warnBanner, studioPanel, mainLayout);

    function measureOuterWidth() {
      const r = stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
      return Math.round((r && r.width) || stage.clientWidth || contenedor.clientWidth || global.innerWidth || 360);
    }

    function measureOuterHeight() {
      const r = stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
      return Math.round((r && r.height) || stage.clientHeight || Math.max(320, (global.innerHeight || 680) - 96));
    }

    function measurePdfAvailWidth() {
      const rawW = stage.clientWidth || contenedor.clientWidth || global.innerWidth || 360;
      const pad = rawW <= 560 ? 6 : 20;
      return Math.max(240, rawW - pad);
    }

    function measurePdfAvailHeight() {
      const rawH = stage.clientHeight || Math.max(320, (global.innerHeight || 680) - 96);
      return Math.max(200, rawH - 20);
    }

    function highlightMatchesInTextLayer(textLayer, query) {
      if (!textLayer) return;
      const q = String(query || '').trim().toLowerCase();
      textLayer.querySelectorAll('span').forEach((sp) => {
        sp.classList.toggle('v-pdf-hit', !!q && (sp.textContent || '').toLowerCase().includes(q));
      });
    }

    function evictFarCanvases() {
      if (singlePage) return;
      const maxRendered = isCompact() ? 10 : 14;
      const toEvict = (VC && typeof VC.selectPdfPagesToEvict === 'function')
        ? VC.selectPdfPagesToEvict(renderedCards.keys(), currentPage, maxRendered, Math.max(6, Math.floor(maxRendered / 2)))
        : [];
      toEvict.forEach((pNum) => {
        const card = renderedCards.get(pNum);
        renderedCards.delete(pNum);
        if (!card) return;
        const h = Math.max(120, Math.round(parseFloat(card.style.height || '') || card.offsetHeight || 280));
        const cv = card.querySelector('canvas');
        if (cv) { try { cv.width = 0; cv.height = 0; } catch {} }
        card.textContent = 'Página ' + pNum + ' / ' + (pdfDoc ? pdfDoc.numPages : '?');
        card.style.minHeight = h + 'px';
        card.style.height = h + 'px';
        card.dataset.rendered = '0';
      });
    }

    async function renderPageToCard(pageNum, card, seq) {
      if (destroyed || !pdfDoc || seq !== renderSeq || card.dataset.rendered === '1' || card.dataset.rendering === '1') return;
      card.dataset.rendering = '1';
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (destroyed || seq !== renderSeq) return;
        const baseVp = page.getViewport({ scale: 1 });
        const availW = measurePdfAvailWidth();
        const availH = measurePdfAvailHeight();
        const fitScaleW = Math.min(2.4, availW / baseVp.width);
        const fitScale = fitMode === 'fit-page'
          ? Math.min(fitScaleW, availH / baseVp.height)
          : fitScaleW;
        const cssScale = Math.max(0.25, fitScale * zoomScale);
        const dpr = Math.min(isCompact() ? 2 : 2.2, global.devicePixelRatio || 1);
        const vp = page.getViewport({ scale: cssScale });
        const hiVp = page.getViewport({ scale: cssScale * dpr });

        const pageWrap = el('div', {
          className: 'v-pdf-page-wrap',
          style: { position: 'relative', width: Math.floor(vp.width) + 'px', height: Math.floor(vp.height) + 'px' }
        });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(hiVp.width));
        canvas.height = Math.max(1, Math.floor(hiVp.height));
        canvas.style.width = Math.floor(vp.width) + 'px';
        canvas.style.height = Math.floor(vp.height) + 'px';
        canvas.style.maxWidth = 'none';

        card.style.maxWidth = zoomScale <= 1.02 ? '100%' : 'none';
        card.style.width = Math.floor(vp.width) + 'px';
        card.style.minHeight = Math.floor(vp.height) + 'px';
        card.style.height = Math.floor(vp.height) + 'px';
        card.textContent = '';

        const textLayer = el('div', { className: 'v-pdf-text-layer' });
        textLayer.style.setProperty('--scale-factor', String(cssScale));
        pageWrap.append(canvas, textLayer);
        card.appendChild(pageWrap);

        const c2d = canvas.getContext('2d', { alpha: false });
        await page.render({ canvasContext: c2d, viewport: hiVp }).promise;
        if (destroyed || seq !== renderSeq) {
          try { canvas.width = 0; canvas.height = 0; } catch {}
          return;
        }
        card.dataset.rendered = '1';
        renderedCards.set(pageNum, card);
        evictFarCanvases();

        // Capa seleccionable de texto (no falla el render visual si una fuente es defectuosa).
        if (pdfjsRef && typeof pdfjsRef.renderTextLayer === 'function' && !destroyed && seq === renderSeq) {
          try {
            const textSource = typeof page.streamTextContent === 'function'
              ? page.streamTextContent()
              : await page.getTextContent();
            const task = pdfjsRef.renderTextLayer({
              textContentSource: textSource,
              container: textLayer,
              viewport: vp,
              textDivs: []
            });
            if (task && task.promise) await task.promise;
            if (activeSearchQuery && seq === renderSeq) highlightMatchesInTextLayer(textLayer, activeSearchQuery);
          } catch (_) {}
        }
      } catch (err) {
        if (seq === renderSeq) {
          card.dataset.rendered = '0';
          card.textContent = 'Error renderizando página ' + pageNum + ': ' + (err && err.message || err);
        }
      } finally {
        card.dataset.rendering = '0';
      }
    }

    async function renderSidebarContent() {
      if (thumbObserver) { thumbObserver.disconnect(); thumbObserver = null; }
      tabOutline.className = 'pill-btn sm ' + (sidebarTab === 'outline' ? 'blue' : 'silver');
      tabThumbs.className = 'pill-btn sm ' + (sidebarTab === 'thumbs' ? 'blue' : 'silver');
      sideBody.textContent = '';
      if (!pdfDoc) return;

      if (sidebarTab === 'outline') {
        let outline = null;
        try { outline = await pdfDoc.getOutline(); } catch {}
        if (destroyed || sidebarTab !== 'outline') return;
        if (!Array.isArray(outline) || !outline.length) {
          sideBody.appendChild(el('p', { className: 'muted-note', style: { padding: '8px' } }, 'Este PDF no incluye índice / marcadores internos.'));
          return;
        }
        async function resolveOutlinePage(dest) {
          try {
            let resolved = dest;
            if (typeof dest === 'string') resolved = await pdfDoc.getDestination(dest);
            if (Array.isArray(resolved) && resolved[0]) {
              const idx = await pdfDoc.getPageIndex(resolved[0]);
              return idx + 1;
            }
          } catch {}
          return 0;
        }
        function appendOutlineNodes(items, depth) {
          (items || []).forEach((it) => {
            const btn = el('button', {
              className: 'v-side-item',
              type: 'button',
              style: { paddingLeft: (8 + Math.min(4, depth) * 12) + 'px' }
            }, String(it.title || 'Sección'));
            btn.onclick = async () => {
              const p = await resolveOutlinePage(it.dest);
              if (p > 0) goToPage(p);
            };
            sideBody.appendChild(btn);
            if (Array.isArray(it.items) && it.items.length) appendOutlineNodes(it.items, depth + 1);
          });
        }
        appendOutlineNodes(outline, 0);
      } else {
        const list = [];
        for (let i = 1; i <= pdfDoc.numPages; i++) {
          const btn = el('button', {
            className: 'v-pdf-thumb' + (i === currentPage ? ' active' : ''),
            type: 'button',
            'data-thumb-page': String(i)
          });
          const slot = el('div', { className: 'v-pdf-thumb-slot' }, String(i));
          btn.append(slot, el('span', { className: 'muted-note' }, 'Pág. ' + i));
          btn.onclick = () => goToPage(i);
          sideBody.appendChild(btn);
          list.push(btn);
        }
        let thumbBusy = false;
        const thumbQueue = [];
        async function runThumbQueue() {
          if (thumbBusy || destroyed || sidebarTab !== 'thumbs') return;
          thumbBusy = true;
          try {
            while (thumbQueue.length && !destroyed && sidebarTab === 'thumbs' && sidebarOpen) {
              const btn = thumbQueue.shift();
              if (!btn || btn.dataset.loaded === '1') continue;
              btn.dataset.loaded = '1';
              const pNum = Number(btn.getAttribute('data-thumb-page') || '1');
              try {
                const pg = await pdfDoc.getPage(pNum);
                const vp = pg.getViewport({ scale: 0.22 });
                const cv = document.createElement('canvas');
                cv.width = Math.max(1, Math.floor(vp.width));
                cv.height = Math.max(1, Math.floor(vp.height));
                await pg.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp }).promise;
                const slot = btn.querySelector('.v-pdf-thumb-slot');
                if (slot && !destroyed) {
                  slot.textContent = '';
                  slot.appendChild(cv);
                }
              } catch (_) {}
            }
          } finally {
            thumbBusy = false;
          }
        }
        if (typeof IntersectionObserver !== 'undefined') {
          thumbObserver = new IntersectionObserver((entries) => {
            entries.forEach((en) => {
              if (en.isIntersecting) {
                thumbQueue.push(en.target);
                runThumbQueue();
              }
            });
          }, { root: sideBody, rootMargin: '160px' });
          list.forEach((b) => thumbObserver.observe(b));
        } else {
          list.slice(0, 12).forEach((b) => thumbQueue.push(b));
          runThumbQueue();
        }
      }
    }

    async function runPdfSearch(query) {
      const q = String(query || '').trim();
      activeSearchQuery = q;
      searchMatches = [];
      searchIdx = -1;
      stageInner.querySelectorAll('.v-pdf-text-layer').forEach((tl) => highlightMatchesInTextLayer(tl, q));
      if (!q || !pdfDoc) {
        searchStatus.textContent = '';
        return;
      }
      const needle = q.toLowerCase();
      searchStatus.textContent = 'Buscando…';
      for (let i = 1; i <= pdfDoc.numPages && !destroyed; i++) {
        let txt = textCache.get(i);
        if (txt === undefined) {
          try {
            const pg = await pdfDoc.getPage(i);
            const tc = await pg.getTextContent();
            txt = (tc.items || []).map((it) => it.str || '').join(' ');
            if (textCache.size < 250) textCache.set(i, txt);
          } catch (_) {
            txt = '';
          }
        }
        if (txt.toLowerCase().includes(needle)) {
          searchMatches.push({ pageNum: i });
        }
      }
      if (destroyed || activeSearchQuery !== q) return;
      if (!searchMatches.length) {
        searchStatus.textContent = '0 resultados';
        return;
      }
      searchIdx = 0;
      searchStatus.textContent = '1 / ' + searchMatches.length + ' pág.';
      goToPage(searchMatches[0].pageNum);
    }

    function stepSearch(delta) {
      if (!searchMatches.length) return;
      searchIdx = (searchIdx + delta + searchMatches.length) % searchMatches.length;
      searchStatus.textContent = (searchIdx + 1) + ' / ' + searchMatches.length + ' pág.';
      goToPage(searchMatches[searchIdx].pageNum);
    }

    tabOutline.onclick = () => { sidebarTab = 'outline'; renderSidebarContent(); };
    tabThumbs.onclick = () => { sidebarTab = 'thumbs'; renderSidebarContent(); };
    bSide.onclick = () => {
      sidebarOpen = !sidebarOpen;
      sidebar.classList.toggle('hidden', !sidebarOpen);
      bSide.classList.toggle('blue', sidebarOpen);
      bSide.classList.toggle('silver', !sidebarOpen);
      if (sidebarOpen) renderSidebarContent();
    };
    bSearchToggle.onclick = () => {
      searchBar.classList.toggle('hidden');
      if (!searchBar.classList.contains('hidden')) searchInp.focus();
    };
    bSearchClose.onclick = () => {
      searchBar.classList.add('hidden');
      activeSearchQuery = '';
      stageInner.querySelectorAll('.v-pdf-text-layer').forEach((tl) => highlightMatchesInTextLayer(tl, ''));
    };
    searchInp.onkeydown = (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (searchInp.value.trim() === activeSearchQuery && searchMatches.length) stepSearch(ev.shiftKey ? -1 : 1);
        else runPdfSearch(searchInp.value);
      }
    };
    bSearchPrev.onclick = () => stepSearch(-1);
    bSearchNext.onclick = () => stepSearch(1);

    function syncPageControls() {
      const total = pdfDoc ? pdfDoc.numPages : 0;
      pageInput.value = String(currentPage);
      pageInput.max = String(Math.max(1, total));
      pageTotalLbl.textContent = '/ ' + (total || '—');
      bPrev.disabled = currentPage <= 1;
      bNext.disabled = !total || currentPage >= total;
      zoomLbl.textContent = Math.round(zoomScale * 100) + ' %';
      bMode.textContent = singlePage ? 'Todas las páginas' : 'Página única';
      bFit.textContent = fitMode === 'fit-page' ? 'Ajustar: Página' : 'Ajustar: Ancho';
      persistPdfState();
      if (sidebarOpen && sidebarTab === 'thumbs') {
        sideBody.querySelectorAll('.v-pdf-thumb').forEach((b) => {
          b.classList.toggle('active', Number(b.getAttribute('data-thumb-page')) === currentPage);
        });
      }
      if (total > 0) floatPill.show(currentPage + ' / ' + total);
      if (ctx.informarPosicion) ctx.informarPosicion('page=' + currentPage);
    }

    async function redrawStage() {
      if (!pdfDoc || destroyed) return;
      const mySeq = ++renderSeq;
      const targetPage = currentPage;
      if (observer) { observer.disconnect(); observer = null; }
      renderedCards.clear();
      lastOuterW = measureOuterWidth();
      lastOuterH = measureOuterHeight();
      stageInner.textContent = '';
      stageInner.style.transform = '';
      stageInner.classList.toggle('is-zoomed', zoomScale > 1.02);
      syncPageControls();

      const availW = measurePdfAvailWidth();
      const availH = measurePdfAvailHeight();
      const estW = fitMode === 'fit-page'
        ? Math.max(120, Math.min(Math.floor(availW * zoomScale), Math.floor((availH / defaultPageAspect) * zoomScale)))
        : Math.max(120, Math.floor(availW * zoomScale));
      const estH = Math.max(120, Math.floor(estW * defaultPageAspect));

      if (singlePage) {
        const card = el('div', {
          className: 'v-pdf-page-card',
          style: { width: estW + 'px', minHeight: estH + 'px', height: estH + 'px', display: 'grid', placeItems: 'center', color: '#8fa6bb', fontSize: '13px' }
        }, 'Renderizando página ' + targetPage + '…');
        stageInner.appendChild(card);
        await renderPageToCard(targetPage, card, mySeq);
        return;
      }

      const total = pdfDoc.numPages;
      const cards = [];
      for (let i = 1; i <= total; i++) {
        const cardStyle = {
          width: estW + 'px',
          minHeight: estH + 'px',
          height: estH + 'px',
          maxWidth: zoomScale <= 1.02 ? '100%' : 'none',
          display: 'grid',
          placeItems: 'center',
          color: '#8fa6bb',
          fontSize: '13px'
        };
        const card = el('div', {
          className: 'v-pdf-page-card',
          'data-page': String(i),
          style: cardStyle
        }, 'Página ' + i + ' / ' + total);
        stageInner.appendChild(card);
        cards.push(card);
      }

      if (typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver((entries) => {
          if (destroyed || mySeq !== renderSeq) return;
          entries.forEach((en) => {
            if (en.isIntersecting) {
              const p = Number(en.target.getAttribute('data-page') || '1');
              renderPageToCard(p, en.target, mySeq);
            }
          });
        }, { root: stage, rootMargin: '520px 0px' });
        cards.forEach((c) => observer.observe(c));
      } else {
        for (let i = 0; i < Math.min(cards.length, 15); i++) {
          await renderPageToCard(i + 1, cards[i], mySeq);
        }
      }
      stage.onscroll = () => {
        if (singlePage || !cards.length || mySeq !== renderSeq) return;
        const refY = stage.scrollTop + 48;
        let bestPage = 1;
        for (let i = 0; i < cards.length; i++) {
          if (cards[i].offsetTop <= refY) bestPage = i + 1;
          else break;
        }
        if (bestPage !== currentPage) {
          currentPage = bestPage;
          pageInput.value = String(bestPage);
          bPrev.disabled = bestPage <= 1;
          bNext.disabled = bestPage >= total;
          floatPill.show(bestPage + ' / ' + total);
          try { localStorage.setItem(memKey, String(bestPage)); } catch {}
        }
      };
      if (cards[targetPage - 1]) {
        if (targetPage > 1) {
          stage.scrollTop = Math.max(0, cards[targetPage - 1].offsetTop - 8);
        }
        renderPageToCard(targetPage, cards[targetPage - 1], mySeq);
      }
      if (cards[targetPage]) renderPageToCard(targetPage + 1, cards[targetPage], mySeq);
    }

    function goToPage(n) {
      if (!pdfDoc) return false;
      const clamped = Math.max(1, Math.min(pdfDoc.numPages, Number(n) || 1));
      if (clamped === currentPage && Number(n) !== currentPage) return false;
      currentPage = clamped;
      if (singlePage) {
        redrawStage();
      } else {
        syncPageControls();
        const card = stageInner.querySelector('[data-page="' + clamped + '"]');
        if (card) {
          renderPageToCard(clamped, card, renderSeq);
          card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
      return true;
    }

    function captureZoomAnchor(meta) {
      if (meta && meta.anchor) return meta.anchor;
      const vpX = (stage.clientWidth || 0) / 2;
      const vpY = (stage.clientHeight || 0) / 2;
      const tw = Math.max(1, stageInner.offsetWidth || stage.scrollWidth || stage.clientWidth || 1);
      const th = Math.max(1, stageInner.offsetHeight || stage.scrollHeight || stage.clientHeight || 1);
      return {
        fx: Math.max(0, Math.min(1, (stage.scrollLeft + vpX) / tw)),
        fy: Math.max(0, Math.min(1, (stage.scrollTop + vpY) / th)),
        vpX,
        vpY
      };
    }

    function restoreZoomAnchor(anchor) {
      if (!anchor) return;
      if (zoomScale <= 1.02) {
        stage.scrollLeft = 0;
      } else {
        const maxX = Math.max(0, stage.scrollWidth - stage.clientWidth);
        const targetX = Math.round(anchor.fx * (stageInner.offsetWidth || stage.scrollWidth) - anchor.vpX);
        stage.scrollLeft = Math.max(0, Math.min(maxX, targetX));
      }
      const maxY = Math.max(0, stage.scrollHeight - stage.clientHeight);
      const targetY = Math.round(anchor.fy * (stageInner.offsetHeight || stage.scrollHeight) - anchor.vpY);
      stage.scrollTop = Math.max(0, Math.min(maxY, targetY));
    }

    bPrev.onclick = () => goToPage(currentPage - 1);
    bNext.onclick = () => goToPage(currentPage + 1);
    pageInput.onchange = () => goToPage(pageInput.value);
    bFit.onclick = () => {
      fitMode = fitMode === 'fit-page' ? 'fit-width' : 'fit-page';
      zoomScale = 1.0;
      redrawStage();
    };
    bZoomIn.onclick = () => {
      const anchor = captureZoomAnchor(null);
      zoomScale = Math.min(3.5, Math.round((zoomScale + 0.25) * 100) / 100);
      redrawStage().then(() => restoreZoomAnchor(anchor));
    };
    bZoomOut.onclick = () => {
      const anchor = captureZoomAnchor(null);
      zoomScale = Math.max(0.75, Math.round((zoomScale - 0.25) * 100) / 100);
      redrawStage().then(() => restoreZoomAnchor(anchor));
    };
    bMode.onclick = () => { singlePage = !singlePage; redrawStage(); };

    const pdfPinch = attachPinchZoom(stage, stageInner, {
      mode: 'callback',
      minScale: 0.75,
      maxScale: 3.5,
      doubleTapScale: 1.9,
      disableDoubleTap: true,
      getScale: () => zoomScale,
      onCommit: (nextS, meta) => {
        const anchor = captureZoomAnchor(meta);
        zoomScale = nextS <= 1.04 && nextS >= 0.96 ? 1.0 : nextS;
        redrawStage().then(() => restoreZoomAnchor(anchor));
      }
    });

    const unbindPdfFit = observeAutoFit(stage, () => {
      if (destroyed || !pdfDoc) return;
      const nextOuterW = measureOuterWidth();
      const nextOuterH = measureOuterHeight();
      const wChanged = Math.abs(nextOuterW - lastOuterW) > 20;
      const hChanged = fitMode === 'fit-page' && Math.abs(nextOuterH - lastOuterH) > 48;
      if (!wChanged && !hChanged) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (destroyed || !pdfDoc) return;
        const curW = measureOuterWidth();
        const curH = measureOuterHeight();
        if (Math.abs(curW - lastOuterW) > 20 || (fitMode === 'fit-page' && Math.abs(curH - lastOuterH) > 48)) {
          redrawStage();
        }
      }, 160);
    });

    unbindSwipe = attachSwipe(
      stage,
      () => {
        if (!pdfDoc || currentPage >= pdfDoc.numPages) return false;
        return goToPage(currentPage + 1);
      },
      () => {
        if (!pdfDoc || currentPage <= 1) return false;
        return goToPage(currentPage - 1);
      }
    );
    keyHandler = (ev) => {
      const tag = (ev.target && ev.target.tagName || '').toLowerCase();
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        searchBar.classList.remove('hidden');
        searchInp.focus();
        return;
      }
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (!singlePage) return;
      if (ev.key === 'ArrowRight' || ev.key === 'PageDown') { ev.preventDefault(); goToPage(currentPage + 1); }
      else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); goToPage(currentPage - 1); }
    };
    document.addEventListener('keydown', keyHandler);

    try {
      if (!global.Click2ReadVendor || typeof global.Click2ReadVendor.loadPDFJS !== 'function') {
        throw new Error('vendor-loader no disponible');
      }
      const loadBuf = typeof o.loadBuffer === 'function' ? o.loadBuffer : () => fetchFileBuffer(archivo, ctx);
      const [pdfjsLib, buf] = await Promise.all([
        global.Click2ReadVendor.loadPDFJS(),
        loadBuf()
      ]);
      if (destroyed) return { irA() {}, cerrar() {} };
      pdfjsRef = pdfjsLib;
      // Conservar copia independiente para pdf-lib (PDF.js puede transferir el ArrayBuffer al Worker).
      rawPdfBytes = new Uint8Array(buf).slice();
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf), useSystemFonts: true });
      let pwdAttempts = 0;
      loadingTask.onPassword = async (updatePassword, reason) => {
        pwdAttempts++;
        if (pwdAttempts > 3 || destroyed) {
          try { loadingTask.destroy(); } catch {}
          return;
        }
        const msg = reason === 2
          ? 'Contraseña incorrecta. Reingresá la contraseña del PDF:'
          : 'Este PDF está protegido con contraseña. Ingresala para abrirlo:';
        const val = await askInput('PDF protegido', msg, '');
        if (!val) {
          try { loadingTask.destroy(); } catch {}
          return;
        }
        updatePassword(val);
      };
      pdfDoc = await loadingTask.promise;
      if (destroyed) { try { pdfDoc.destroy(); } catch {} return { irA() {}, cerrar() {} }; }
      try {
        const p1 = await pdfDoc.getPage(1);
        const vp1 = p1.getViewport({ scale: 1 });
        if (vp1 && vp1.width > 0 && vp1.height > 0) {
          defaultPageAspect = Math.max(0.35, Math.min(3.0, vp1.height / vp1.width));
        }
      } catch (_) {}
      if (destroyed) { try { pdfDoc.destroy(); } catch {} return { irA() {}, cerrar() {} }; }
      const savedP = Number(savedState.page || localStorage.getItem(memKey) || '1');
      currentPage = Math.max(1, Math.min(pdfDoc.numPages, savedP || 1));
      infoLbl.textContent = 'PDF · ' + pdfDoc.numPages + ' pág. (' + (o.badgeText || 'PDF.js offline') + ')';
      await redrawStage();
    } catch (err) {
      if (typeof o.onError === 'function') {
        unbindPdfFit();
        pdfPinch.destroy();
        floatPill.destroy();
        if (observer) { observer.disconnect(); observer = null; }
        if (thumbObserver) { thumbObserver.disconnect(); thumbObserver = null; }
        if (unbindSwipe) unbindSwipe();
        if (keyHandler) document.removeEventListener('keydown', keyHandler);
        return o.onError(err);
      }
      stage.textContent = '';
      const errMsg = (err && err.name === 'PasswordException')
        ? 'Este PDF está protegido con contraseña.'
        : 'PDF.js no pudo renderizar este PDF (' + (err && err.message || 'error') + ').';
      infoLbl.textContent = errMsg;
      const acts = [];
      if (VC && VC.canOpenExternal && VC.canOpenExternal(ctx, archivo)) {
        acts.push({ label: 'Abrir externamente', primary: true, onClick: () => VC.openExternalAction(ctx, archivo) });
      }
      if (VC && typeof VC.showFallbackNotice === 'function') {
        VC.showFallbackNotice(contenedor, { title: 'No se pudo mostrar el PDF con PDF.js', detail: errMsg, variant: 'error', actions: acts });
      }
      const obj = el('object', { data: o.fallbackUrl || archivo.url, type: 'application/pdf', className: 'v-pdf-frame' });
      const fallback = el('div', { className: 'v-subpanel' });
      fallback.append(
        el('p', {}, errMsg),
        el('a', { href: ctx.adapter.fileURL(ctx.root, archivo.relPath, true), className: 'pill-btn blue sm' }, 'Descargar ' + archivo.name)
      );
      obj.appendChild(fallback);
      stage.appendChild(obj);
    }

    return {
      irA(pos) {
        if (typeof pos === 'string' && pos.startsWith('page=')) {
          goToPage(Number(pos.slice(5)) || 1);
        }
      },
      cerrar() {
        destroyed = true;
        renderSeq++;
        clearTimeout(resizeTimer);
        unbindPdfFit();
        pdfPinch.destroy();
        floatPill.destroy();
        if (observer) { observer.disconnect(); observer = null; }
        if (thumbObserver) { thumbObserver.disconnect(); thumbObserver = null; }
        if (unbindSwipe) unbindSwipe();
        if (keyHandler) document.removeEventListener('keydown', keyHandler);
        renderedCards.forEach((card) => {
          const cv = card && card.querySelector ? card.querySelector('canvas') : null;
          if (cv) { try { cv.width = 0; cv.height = 0; } catch {} }
        });
        renderedCards.clear();
        textCache.clear();
        if (pdfDoc) { try { pdfDoc.destroy(); } catch {} pdfDoc = null; }
        rawPdfBytes = null;
      }
    };
  }

  register({
    id: 'pdf',
    nombre: 'PDF',
    extensiones: ['.pdf'],
    puedeEditar: true,
    async abrir(contenedor, archivo, ctx) {
      return renderPDFViewer(contenedor, archivo, ctx, {
        enablePdfLibStudio: true,
        badgeText: 'PDF.js + pdf-lib offline'
      });
    }
  });


  V.renderPDFViewer = renderPDFViewer;
})(window);
