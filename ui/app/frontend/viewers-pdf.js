/* Visor PDF offline (PDF.js Canvas).
 * Se registra sobre window.FiderViewers compartiendo PC y Android.
 */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

  const V = global.FiderViewers;
  if (!V) return;
  const {
    register, el, fmtSize, fetchFileBuffer, attachSwipe, attachPinchZoom,
    observeAutoFit, createFloatingIndicator, sanitizeWinAnsi,
    saveNewBinaryCopy, pickFileInFolder, parentDir
  } = V;

  // 3. PDF offline
  async function renderPDFViewer(contenedor, archivo, ctx, opts) {
    const o = opts || {};
    contenedor.textContent = '';

    const VC = global.FiderViewerCommon || null;
    const keys = global.FiderStorageKeys || {};
    const isAndroid = !!(global.__FIDER_ENGINE__ && global.__FIDER_ENGINE__.platform === 'android');
    const isCompact = () => isAndroid || (global.innerWidth && global.innerWidth <= 760);
    const stateKey = o.stateKey || ((keys.pdfStatePrefix || 'fider_pdf_state_') + (archivo.relPath || archivo.name || ''));
    const memKey = o.memKey || ('fider_pdf_page_' + archivo.relPath);
    const savedState = (VC && VC.ViewerState) ? VC.ViewerState.load(stateKey, {}) : {};

    const bar = el('div', { className: 'v-toolbar' });
    const bSide = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Índice y miniaturas') }, uiText('☰ Índice'));
    const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Página anterior') }, '‹');
    const pageInput = el('input', { type: 'number', min: '1', value: '1', className: 'aero-input', style: { width: '58px', textAlign: 'center', minHeight: '34px', padding: '4px 6px' }, 'aria-label': uiText('Página actual') });
    const pageTotalLbl = el('span', { className: 'muted-note' }, '/ —');
    const bNext = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Página siguiente') }, '›');
    const bFit = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Alternar ajustar ancho o página completa') }, savedState.fitMode === 'fit-page' ? uiText('Ajustar: Página') : uiText('Ajustar: Ancho'));
    const bZoomOut = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Alejar') }, '−');
    const zoomLbl = el('span', { className: 'muted-note' }, '100 %');
    const bZoomIn = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Acercar') }, '+');
    const bMode = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Página única'));
    const bSearchToggle = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Buscar en el PDF (Ctrl+F)') }, uiText('Buscar'));
    const infoLbl = el('span', { className: 'muted-note' }, o.loadingText || uiText('Cargando PDF…'));
    bar.append(bSide, bPrev, pageInput, pageTotalLbl, bNext, bFit, bZoomOut, zoomLbl, bZoomIn, bMode, bSearchToggle, infoLbl);

    if (o.downloadUrl !== false) {
      const dlHref = o.downloadUrl || (ctx.adapter && ctx.adapter.fileURL(ctx.root, archivo.relPath, true));
      if (dlHref) {
        bar.appendChild(el('a', { href: dlHref, className: 'pill-btn silver sm' }, uiText('Descargar')));
      }
    }

    const searchBar = el('div', { className: 'v-subpanel v-pdf-search hidden' });
    const searchRow = el('div', { className: 'v-toolbar', style: { border: '0', padding: '0', background: 'transparent' } });
    const searchInp = el('input', { type: 'search', className: 'aero-input sm', placeholder: uiText('Buscar…'), enterKeyHint: 'search', style: { flex: '1', minWidth: '150px' } });
    const bSearchPrev = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Coincidencia anterior') }, '↑');
    const bSearchNext = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Siguiente coincidencia') }, '↓');
    const searchStatus = el('span', { className: 'muted-note' });
    const bSearchClose = el('button', { className: 'pill-btn silver sm', type: 'button', 'aria-label': uiText('Cerrar búsqueda') }, '×');
    searchRow.append(searchInp, bSearchPrev, bSearchNext, searchStatus, bSearchClose);
    searchRow.classList.add('v-find');
    searchInp.setAttribute('aria-label', uiText('Buscar en el PDF'));
    searchStatus.setAttribute('role', 'status');
    searchBar.appendChild(searchRow);

    const warnBanner = el('div', { className: 'aero-callout-blue', style: { display: 'none' } });

    async function askInput(title, msg, defVal) {
      if (global.FiderShell && typeof global.FiderShell.promptDialog === 'function') {
        return global.FiderShell.promptDialog(title, msg, defVal || '');
      }
      return global.prompt(msg || title, defVal || '');
    }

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

    const mainLayout = el('div', { className: 'v-pdf-layout' });
    const sidebar = el('aside', { className: 'v-pdf-sidebar hidden', 'aria-label': uiText('Índice y miniaturas del PDF') });
    const sideTabs = el('div', { className: 'v-pdf-side-tabs' });
    const tabOutline = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Índice'));
    const tabThumbs = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Miniaturas'));
    sideTabs.append(tabOutline, tabThumbs);
    const sideBody = el('div', { className: 'v-pdf-side-body' });
    sidebar.append(sideTabs, sideBody);

    const stage = el('div', { className: 'v-pdf-stage' });
    const stageInner = el('div', { className: 'v-pdf-inner' });
    stage.appendChild(stageInner);
    mainLayout.append(sidebar, stage);
    const floatPill = createFloatingIndicator(contenedor);
    const controls = V.readerControls(bPrev, pageInput, pageTotalLbl, bNext, bZoomOut, zoomLbl, bZoomIn, bSearchToggle);
    contenedor.append(bar, controls, searchBar, warnBanner, mainLayout);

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
      const maxRendered = isCompact() ? 5 : 10;
      const toEvict = (VC && typeof VC.selectPdfPagesToEvict === 'function')
        ? VC.selectPdfPagesToEvict(renderedCards.keys(), currentPage, maxRendered, Math.floor((maxRendered - 1) / 2))
        : [];
      toEvict.forEach((pNum) => {
        const card = renderedCards.get(pNum);
        renderedCards.delete(pNum);
        if (!card) return;
        const h = Math.max(120, Math.round(parseFloat(card.style.height || '') || card.offsetHeight || 280));
        const cv = card.querySelector('canvas');
        if (cv) { try { cv.width = 0; cv.height = 0; } catch {} }
        card.textContent = uiText('Página ') + pNum + ' / ' + (pdfDoc ? pdfDoc.numPages : '?');
        card.style.minHeight = h + 'px';
        card.style.height = h + 'px';
        card.dataset.rendered = '0';
      });
    }

    const activeRenders = new Set();
    function releasePages() {
      for (const task of activeRenders) task.cancel();
      activeRenders.clear();
      stageInner.querySelectorAll('canvas').forEach(cv => { cv.width = cv.height = 0; });
      renderedCards.clear();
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
        // Limit backing pixels independently of CSS zoom and text selection.
        const pixelBudget = isCompact() ? 2500000 : 8000000;
        const density = Math.min(dpr, Math.sqrt(pixelBudget / (vp.width * vp.height)),
          8192 / Math.max(vp.width, vp.height));
        const hiVp = page.getViewport({ scale: cssScale * density });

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
        const task = page.render({ canvasContext: c2d, viewport: hiVp });
        activeRenders.add(task);
        try { await task.promise; } finally { activeRenders.delete(task); }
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
          card.textContent = uiText('Error renderizando página ') + pageNum + ': ' + (err && err.message || err);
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
          sideBody.appendChild(el('p', { className: 'muted-note', style: { padding: '8px' } }, uiText('Este PDF no incluye índice / marcadores internos.')));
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
            }, String(it.title || uiText('Sección')));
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
          btn.append(slot, el('span', { className: 'muted-note' }, uiText('Pág. ') + i));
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
              if (!btn || !btn.isConnected || btn.dataset.near === '0' || btn.dataset.loaded === '1') continue;
              btn.dataset.loaded = '1';
              const pNum = Number(btn.getAttribute('data-thumb-page') || '1');
              try {
                const pg = await pdfDoc.getPage(pNum);
                const natural = pg.getViewport({ scale: 1 });
                const vp = pg.getViewport({ scale: Math.min(0.22, 220 / Math.max(natural.width, natural.height)) });
                const cv = document.createElement('canvas');
                cv.width = Math.max(1, Math.floor(vp.width));
                cv.height = Math.max(1, Math.floor(vp.height));
                await pg.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp }).promise;
                const slot = btn.querySelector('.v-pdf-thumb-slot');
                if (slot && !destroyed && btn.isConnected && btn.dataset.near !== '0') {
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
                en.target.dataset.near = '1';
                thumbQueue.push(en.target);
                runThumbQueue();
              } else {
                const btn = en.target;
                btn.dataset.near = '0';
                btn.dataset.loaded = '0';
                const cv = btn.querySelector('canvas');
                if (cv) {
                  const slot = cv.parentElement;
                  slot.style.minHeight = slot.offsetHeight + 'px';
                  cv.width = cv.height = 0;
                  slot.textContent = btn.dataset.thumbPage;
                }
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

    let searchSeq = 0;
    async function runPdfSearch(query) {
      const seq = ++searchSeq;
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
      searchStatus.textContent = uiText('Buscando…');
      for (let i = 1; i <= pdfDoc.numPages && !destroyed; i++) {
        let txt = textCache.get(i);
        if (txt === undefined) {
          try {
            const pg = await pdfDoc.getPage(i);
            const tc = await pg.getTextContent();
            txt = (tc.items || []).map((it) => it.str || '').join(' ');
            if (textCache.size < (isCompact() ? 48 : 250) && txt.length <= 65536) textCache.set(i, txt);
          } catch (_) {
            txt = '';
          }
        }
        if (destroyed || seq !== searchSeq) return;
        if (txt.toLowerCase().includes(needle)) {
          searchMatches.push({ pageNum: i });
        }
      }
      if (destroyed || activeSearchQuery !== q) return;
      if (!searchMatches.length) {
        searchStatus.textContent = uiText('0 resultados');
        return;
      }
      searchIdx = 0;
      searchStatus.textContent = '1 / ' + searchMatches.length + uiText(' pág.');
      goToPage(searchMatches[0].pageNum);
    }

    function stepSearch(delta) {
      if (!searchMatches.length) return;
      searchIdx = (searchIdx + delta + searchMatches.length) % searchMatches.length;
      searchStatus.textContent = (searchIdx + 1) + ' / ' + searchMatches.length + uiText(' pág.');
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
      searchInp.value = '';
      runPdfSearch('');
    };
    searchInp.oninput = () => {
      ++searchSeq;
      activeSearchQuery = '';
      searchMatches = [];
      if (!searchInp.value.trim()) runPdfSearch('');
      else searchStatus.textContent = uiText('Enter para buscar');
    };
    searchInp.onkeydown = (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); bSearchClose.click(); return; }
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (searchInp.value.trim() === activeSearchQuery && searchMatches.length) stepSearch(ev.shiftKey ? -1 : 1);
        else runPdfSearch(searchInp.value);
      }
    };
    bSearchPrev.onclick = () => searchInp.value.trim() === activeSearchQuery ? stepSearch(-1) : runPdfSearch(searchInp.value);
    bSearchNext.onclick = () => searchInp.value.trim() === activeSearchQuery ? stepSearch(1) : runPdfSearch(searchInp.value);

    function syncPageControls() {
      const total = pdfDoc ? pdfDoc.numPages : 0;
      pageInput.value = String(currentPage);
      pageInput.max = String(Math.max(1, total));
      pageTotalLbl.textContent = '/ ' + (total || '—');
      bPrev.disabled = currentPage <= 1;
      bNext.disabled = !total || currentPage >= total;
      zoomLbl.textContent = Math.round(zoomScale * 100) + ' %';
      bMode.textContent = singlePage ? uiText('Todas las páginas') : uiText('Página única');
      bFit.textContent = fitMode === 'fit-page' ? uiText('Ajustar: Página') : uiText('Ajustar: Ancho');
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
      releasePages();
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
        }, uiText('Renderizando página ') + targetPage + '…');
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
        }, uiText('Página ') + i + ' / ' + total);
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
        }, { root: stage, rootMargin: isCompact() ? '180px 0px' : '420px 0px' });
        cards.forEach((c) => observer.observe(c));
      } else {
        for (let i = 0; i < Math.min(cards.length, 15); i++) {
          await renderPageToCard(i + 1, cards[i], mySeq);
        }
      }
      stage.onscroll = () => {
        if (singlePage || !cards.length || mySeq !== renderSeq) return;
        const refY = stage.scrollTop + 48;
        const bestPage = V.pageAtOffset(cards, refY) + 1;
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
      if (!isCompact() && cards[targetPage]) renderPageToCard(targetPage + 1, cards[targetPage], mySeq);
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
      if (!global.FiderVendor || typeof global.FiderVendor.loadPDFJS !== 'function') {
        throw new Error('vendor-loader no disponible');
      }
      const loadBuf = typeof o.loadBuffer === 'function' ? o.loadBuffer : () => fetchFileBuffer(archivo, ctx);
      // Preserve adapter blobs and converted documents. Only the local file server
      // supports authenticated byte ranges on both desktop and Android.
      let rangeUrl;
      if (!o.loadBuffer && archivo.url && archivo.size >= 2 * 1024 * 1024) {
        const url = new URL(archivo.url, global.location.href);
        if (url.protocol === 'http:' && url.hostname === '127.0.0.1' &&
            (url.origin === global.location.origin || url.origin === global.__FIDER_ENGINE__?.baseURL)) {
          rangeUrl = url.href;
        }
      }
      const [pdfjsLib, buf] = await Promise.all([
        global.FiderVendor.loadPDFJS(),
        rangeUrl ? null : loadBuf()
      ]);
      if (destroyed) return { irA() {}, cerrar() {} };
      pdfjsRef = pdfjsLib;
      let passwordRequested = false;
      async function openPdf(source) {
        const loadingTask = pdfjsLib.getDocument({ ...source, useSystemFonts: true });
        const cancel = () => { loadingTask.destroy().catch(() => {}); };
        if (ctx.signal?.aborted) cancel();
        else ctx.signal?.addEventListener('abort', cancel, { once: true });
        let pwdAttempts = 0;
        loadingTask.onPassword = async (updatePassword, reason) => {
          passwordRequested = true;
          pwdAttempts++;
          if (pwdAttempts > 3 || destroyed) {
            try { loadingTask.destroy(); } catch {}
            return;
          }
          const msg = reason === 2
            ? uiText('Contraseña incorrecta. Reingresá la contraseña del PDF:')
            : uiText('Este PDF está protegido con contraseña. Ingresala para abrirlo:');
          const val = await askInput('PDF protegido', msg, '');
          if (!val) {
            try { loadingTask.destroy(); } catch {}
            return;
          }
          updatePassword(val);
        };
        try { return await loadingTask.promise; }
        catch (err) {
          try { await loadingTask.destroy(); } catch {}
          throw err;
        } finally {
          ctx.signal?.removeEventListener('abort', cancel);
        }
      }
      if (rangeUrl) {
        try {
          pdfDoc = await openPdf({ url: rangeUrl, rangeChunkSize: 262144, disableStream: true, disableAutoFetch: true });
        } catch (err) {
          if (destroyed || ctx.signal?.aborted || passwordRequested || err.name === 'PasswordException' || err.name === 'InvalidPDFException' || !contenedor.isConnected) throw err;
          pdfDoc = await openPdf({ data: new Uint8Array(await loadBuf()) });
        }
      } else {
        pdfDoc = await openPdf({ data: new Uint8Array(buf) });
      }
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
      infoLbl.textContent = 'PDF · ' + pdfDoc.numPages + uiText(' pág. (') + (o.badgeText || 'PDF.js offline') + ')';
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
        ? uiText('Este PDF está protegido con contraseña.')
        : 'PDF.js no pudo renderizar este PDF (' + (err && err.message || 'error') + ').';
      infoLbl.textContent = errMsg;
      const acts = [];
      if (VC && VC.canOpenExternal && VC.canOpenExternal(ctx, archivo)) {
        acts.push({ label: uiText('Abrir externamente'), primary: true, onClick: () => VC.openExternalAction(ctx, archivo) });
      }
      if (VC && typeof VC.showFallbackNotice === 'function') {
        VC.showFallbackNotice(contenedor, { title: uiText('No se pudo mostrar el PDF con PDF.js'), detail: errMsg, variant: 'error', actions: acts });
      }
      const obj = el('object', { data: o.fallbackUrl || archivo.url, type: 'application/pdf', className: 'v-pdf-frame' });
      const fallback = el('div', { className: 'v-subpanel' });
      fallback.append(
        el('p', {}, errMsg),
        el('a', { href: ctx.adapter.fileURL(ctx.root, archivo.relPath, true), className: 'pill-btn blue sm' }, uiText('Descargar ') + archivo.name)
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
        releasePages();
        textCache.clear();
        if (pdfDoc) { try { pdfDoc.destroy(); } catch {} pdfDoc = null; }
      }
    };
  }

  register({
    id: 'pdf',
    nombre: 'PDF',
    extensiones: ['.pdf'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      return renderPDFViewer(contenedor, archivo, ctx, {
        badgeText: 'PDF.js offline'
      });
    }
  });


  V.renderPDFViewer = renderPDFViewer;
})(window);
