/* UnifiedViewer: experiencia coherente y de solo lectura de Fider para
 * DOCX, PPTX y XLSX usando OfficeReaderRegistry (cero dependencia de FileAdapter
 * en los motores de lectura; cero botones de edición).
 */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }


  const VC = global.FiderViewerCommon || null;

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach((k) => {
        const v = attrs[k];
        if (v === undefined || v === null) return;
        if (k === 'className') node.className = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, String(v));
      });
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  /**
   * Monta un documento Office en el UnifiedViewer.
   * @param {HTMLElement} contenedor
   * @param {{ buffer: ArrayBuffer, name: string, ext: string, size: number, relPath?: string }} input
   * @param {object} ctx - solo para callbacks UI (notificar, informarPosicion, openExternal)
   */
  async function openUnifiedOffice(contenedor, input, ctx) {
    const regApi = global.FiderOfficeReaders;
    if (!regApi || !regApi.OfficeReaderRegistry) {
      throw new Error(uiText('OfficeReaderRegistry no está cargado.'));
    }
    const reader = regApi.OfficeReaderRegistry.createReader(input.ext || input.name);
    if (!reader) {
      throw new Error(uiText('Formato Office no registrado en OfficeReaderRegistry: ') + (input.ext || input.name));
    }

    const isAndroid = !!(global.__FIDER_ENGINE__ && global.__FIDER_ENGINE__.platform === 'android');
    const platform = isAndroid ? 'android' : 'desktop';
    const stateKey = 'fider_office_state_' + String(input.relPath || input.name || '');

    let closed = false;
    let switchTriggered = false;
    let fallbackHandle = null;
    let onKeyDown = null;
    let updateSlideLabel = null;
    let timer;
    let searchResult = null;
    let searchIdx = -1;
    let presCtrl = null;

    async function switchToFallback() {
      if (switchTriggered || !ctx || typeof ctx.onCompatibilityFallback !== 'function') return;
      clearTimeout(timer);
      switchTriggered = true;
      closed = true;
      if (onKeyDown) { document.removeEventListener('keydown', onKeyDown, true); onKeyDown = null; }
      if (presCtrl) { try { presCtrl.close(); } catch (_) {} presCtrl = null; }
      try { reader.close(); } catch (_) {}
      const h = await ctx.onCompatibilityFallback();
      fallbackHandle = h || null;
    }

    const inputExtLow = String(input.ext || '').toLowerCase();
    const isInputLegacyPpt = inputExtLow === '.ppt' || inputExtLow === '.pps' || inputExtLow === '.pot';
    const warnFallbackLabel = isInputLegacyPpt ? uiText('Solo texto (respaldo)') : uiText('Abrir con PptxViewJS');

    const bar = el('div', { className: 'v-toolbar c2r-unified-bar' });
    const badge = el('span', { className: 'v-lang-badge' }, String(input.ext || '').replace('.', '').toUpperCase() || 'OFFICE');
    const readOnlyPill = el('span', { className: 'muted-note c2r-ro-pill' }, uiText('Solo lectura'));
    const btnSearch = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Buscar en el documento (Ctrl+F)') }, uiText('Buscar'));
    const btnOut = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Alejar') }, '−');
    const lblZoom = el('span', { className: 'muted-note' }, '100 %');
    const btnIn = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Acercar') }, '+');
    const info = el('span', { className: 'muted-note' }, uiText('Cargando…'));

    bar.append(badge, readOnlyPill);

    const searchBar = el('div', { className: 'v-subpanel hidden c2r-unified-search' });
    const sRow = el('div', { className: 'v-toolbar', style: { border: '0', padding: '0', background: 'transparent' } });
    const sInp = el('input', { type: 'search', className: 'aero-input sm', placeholder: uiText('Buscar…'), enterKeyHint: 'search', style: { flex: '1', minWidth: '140px' } });
    const sPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, '↑');
    const sNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, '↓');
    const sStat = el('span', { className: 'muted-note' });
    const sClose = el('button', { className: 'pill-btn silver sm', type: 'button', 'aria-label': uiText('Cerrar búsqueda') }, '×');
    sRow.append(sInp, sPrev, sNext, sStat, sClose);
    searchBar.appendChild(sRow);

    const stageHost = el('div', { className: 'c2r-unified-host' });
    const warnHost = el('div', { className: 'c2r-unified-warns' });

    contenedor.textContent = '';
    contenedor.append(bar, searchBar, warnHost, stageHost);

    try {
      await reader.open(
        {
          buffer: input.buffer,
          name: input.name,
          ext: input.ext,
          size: input.size || (input.buffer ? input.buffer.byteLength : 0),
          platform,
        },
        stageHost,
        {
          onStateChange: (state) => {
            if (closed) return;
            if (updateSlideLabel) updateSlideLabel();
            if (state && state.zoomPct) lblZoom.textContent = state.zoomPct + ' %';
            persistPos();
          },
          onWarning: (msg) => {
            if (closed || switchTriggered || !msg) return;
            if (VC && typeof VC.showFallbackNotice === 'function') {
              const actions = [];
              if (ctx && typeof ctx.onCompatibilityFallback === 'function') {
                actions.push({ label: warnFallbackLabel, primary: true, onClick: switchToFallback });
              }
              if (VC.canOpenExternal && VC.canOpenExternal(ctx, input)) {
                actions.push({ label: uiText('Abrir externamente'), primary: actions.length === 0, onClick: () => VC.openExternalAction(ctx, input) });
              }
              warnHost.textContent = '';
              VC.showFallbackNotice(warnHost, {
                title: uiText('Aviso de renderizado en diapositiva'),
                detail: String(msg),
                actions,
              });
            }
          },
          onClearWarning: () => {
            if (!closed && !switchTriggered) warnHost.textContent = '';
          },
        }
      );
    } catch (err) {
      warnHost.textContent = '';
      if (VC && typeof VC.showFallbackNotice === 'function') {
        const actions = [];
        if (ctx && typeof ctx.onCompatibilityFallback === 'function') {
          actions.push({ label: warnFallbackLabel, primary: true, onClick: switchToFallback });
        }
        if (VC.canOpenExternal && VC.canOpenExternal(ctx, input)) {
          actions.push({ label: uiText('Abrir externamente'), primary: actions.length === 0, onClick: () => VC.openExternalAction(ctx, input) });
        }
        VC.showFallbackNotice(warnHost, {
          title: err && err.name === 'ZipBombError'
            ? uiText('Archivo bloqueado por seguridad (protección ZIP)')
            : uiText('No se pudo visualizar este documento Office'),
          detail: String(err && err.message ? err.message : err),
          actions,
        });
      } else {
        warnHost.appendChild(el('div', { className: 'aero-callout-red' }, String(err && err.message ? err.message : err)));
      }
      info.textContent = 'Error';
      return {
        irA() {},
        reader,
        cerrar() {
          closed = true;
          try { reader.close(); } catch (_) {}
        },
      };
    }

    if (closed) {
      if (!switchTriggered) { try { reader.close(); } catch (_) {} }
      return {
        irA(pos) { if (fallbackHandle && typeof fallbackHandle.irA === 'function') fallbackHandle.irA(pos); },
        cerrar() {
          closed = true;
          if (fallbackHandle && typeof fallbackHandle.cerrar === 'function') fallbackHandle.cerrar();
        },
      };
    }

    const meta = reader.metadata();
    const fmt = String(meta.format || '').toLowerCase();
    info.textContent = meta.details || (meta.count + ' ' + meta.unitLabel);

    function persistPos() {
      try {
        if (VC && VC.ViewerState && typeof reader.currentPosition === 'function') {
          VC.ViewerState.save(stateKey, reader.currentPosition());
        }
      } catch (_) {}
      if (ctx && typeof ctx.informarPosicion === 'function') {
        try {
          const pos = reader.currentPosition();
          if (pos && pos.slideIndex !== undefined) ctx.informarPosicion('slide=' + pos.slideIndex);
          else if (pos && pos.sheetIndex !== undefined) ctx.informarPosicion('sheet=' + pos.sheetIndex);
        } catch (_) {}
      }
    }

    // Controles específicos por formato (siempre solo lectura)
    let bModeRef = null;
    if (fmt === 'docx' && typeof reader.setLayoutMode === 'function') {
      const bMode = el('button', { className: 'pill-btn silver sm', type: 'button' }, reader.getLayoutMode() === 'page' ? uiText('Vista: Página real') : uiText('Vista: Ajuste móvil'));
      bModeRef = bMode;
      bMode.onclick = async () => {
        const next = reader.getLayoutMode() === 'page' ? 'mobile' : 'page';
        bMode.disabled = true;
        try {
          await reader.setLayoutMode(next);
          bMode.textContent = next === 'page' ? uiText('Vista: Página real') : uiText('Vista: Ajuste móvil');
          persistPos();
        } finally { bMode.disabled = false; }
      };
      bar.append(bMode, btnOut, lblZoom, btnIn);
      btnOut.onclick = () => { const z = Math.max(50, reader.getZoom() - 15); reader.setZoom(z); lblZoom.textContent = z + ' %'; persistPos(); };
      btnIn.onclick = () => { const z = Math.min(250, reader.getZoom() + 15); reader.setZoom(z); lblZoom.textContent = z + ' %'; persistPos(); };
    } else if ((fmt === 'pptx' || fmt === 'ppt') && typeof reader.nextSlide === 'function') {
      const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Diapositiva anterior') }, '‹');
      const jumpInp = el('input', { type: 'number', min: '1', max: String(reader.getSlideCount()), value: String(reader.getSlideIndex() + 1), className: 'aero-input sm c2r-slide-jump', 'aria-label': uiText('Número de diapositiva') });
      const slideTotal = el('span', { className: 'muted-note' }, `/ ${reader.getSlideCount()}`);
      const bNext = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Diapositiva siguiente') }, '›');
      const bFit = el('button', { className: 'pill-btn silver sm', type: 'button' }, reader.getFitMode() === 'width' ? uiText('Ajustar: Ancho') : uiText('Ajustar: Pantalla'));
      const bThumbs = typeof reader.toggleThumbs === 'function'
        ? el('button', { className: 'pill-btn blue sm', type: 'button', title: uiText('Mostrar u ocultar miniaturas') }, uiText('Miniaturas'))
        : null;
      const bNotes = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Notas'));
      const bPres = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Presentar'));
      const bCanvas = (ctx && typeof ctx.onCompatibilityFallback === 'function')
        ? el('button', {
            className: 'pill-btn silver sm',
            type: 'button',
            title: fmt === 'ppt' ? uiText('Ver texto e imágenes extraídos por el motor Go (respaldo)') : uiText('Cambiar al motor PptxViewJS (Canvas)')
          }, fmt === 'ppt' ? uiText('Solo texto (respaldo)') : uiText('Motor: Canvas'))
        : null;

      updateSlideLabel = () => {
        const idx = reader.getSlideIndex();
        jumpInp.value = String(idx + 1);
        bPrev.disabled = idx <= 0;
        bNext.disabled = idx >= reader.getSlideCount() - 1;
      };
      bPrev.onclick = () => { reader.prevSlide(); updateSlideLabel(); persistPos(); };
      bNext.onclick = () => { reader.nextSlide(); updateSlideLabel(); persistPos(); };
      jumpInp.onchange = () => {
        const n = parseInt(jumpInp.value, 10);
        if (Number.isFinite(n)) reader.goToSlide(n - 1);
        updateSlideLabel();
        persistPos();
      };
      bFit.onclick = () => {
        const next = reader.getFitMode() === 'width' ? 'screen' : 'width';
        reader.setZoom(100);
        lblZoom.textContent = '100 %';
        reader.setFitMode(next);
        bFit.textContent = next === 'width' ? uiText('Ajustar: Ancho') : uiText('Ajustar: Pantalla');
        persistPos();
      };
      if (bThumbs) {
        const visible = reader.isThumbsVisible();
        bThumbs.classList.toggle('blue', visible);
        bThumbs.classList.toggle('silver', !visible);
        bThumbs.onclick = () => {
          const on = reader.toggleThumbs();
          bThumbs.classList.toggle('blue', on);
          bThumbs.classList.toggle('silver', !on);
        };
      }
      if (bCanvas) bCanvas.onclick = switchToFallback;
      bNotes.onclick = () => {
        const on = reader.toggleNotes();
        bNotes.classList.toggle('blue', on);
        bNotes.classList.toggle('silver', !on);
      };
      btnOut.onclick = () => { const z = Math.max(50, reader.getZoom() - 25); reader.setZoom(z); lblZoom.textContent = z + ' %'; persistPos(); };
      btnIn.onclick = () => { const z = Math.min(300, reader.getZoom() + 25); reader.setZoom(z); lblZoom.textContent = z + ' %'; persistPos(); };

      if (VC && typeof VC.createPresentationController === 'function') {
        const renderPresSlide = () => {
          if (!presCtrl || !presCtrl.isOpen()) return;
          const pStage = presCtrl.getStage();
          if (!pStage) return;
          if (typeof reader.mountPresentationSlide === 'function') {
            const mounted = reader.mountPresentationSlide(pStage);
            presCtrl.update(reader.getSlideIndex(), reader.getSlideCount(), (mounted && mounted.notes) || '');
          }
        };
        presCtrl = VC.createPresentationController({
          title: meta.title || uiText('Presentación'),
          onNavigate: (nextIdx) => {
            reader.goToSlide(nextIdx);
            updateSlideLabel();
            persistPos();
            renderPresSlide();
          },
          onResize: () => renderPresSlide(),
          onClose: () => {
            if (typeof reader.disposePresentationSlide === 'function') reader.disposePresentationSlide();
            bPres.textContent = uiText('Presentar');
          },
        });
        bPres.onclick = async () => {
          if (presCtrl.isOpen()) {
            presCtrl.close();
          } else {
            if (reader.ensureNotes) await reader.ensureNotes();
            if (closed) return;
            const sl = typeof reader.getActiveSlideInfo === 'function' ? reader.getActiveSlideInfo() : { notes: '' };
            presCtrl.open(reader.getSlideIndex(), reader.getSlideCount(), sl.notes || '');
            bPres.textContent = uiText('Salir');
            renderPresSlide();
          }
        };
      }
      const controls = global.FiderViewers.readerControls(bPrev, jumpInp, slideTotal, bNext, btnOut, lblZoom, btnIn);
      contenedor.insertBefore(controls, searchBar);
      bar.appendChild(bFit);
      if (bThumbs) bar.appendChild(bThumbs);
      bar.append(bNotes, bPres);
      if (bCanvas) bar.appendChild(bCanvas);
      updateSlideLabel();
    } else if (fmt === 'xlsx' || fmt === 'xlsm' || fmt === 'xls' || fmt === 'xlsb' || fmt === 'ods' || fmt === 'fods') {
      const fInp = el('input', { type: 'search', className: 'aero-input sm', placeholder: uiText('Filtrar filas…'), style: { maxWidth: '160px', minHeight: '30px' } });
      const bFreeze = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Inmovilizar fila 1'));
      fInp.oninput = () => reader.setFilter(fInp.value);
      bFreeze.onclick = () => {
        const on = reader.toggleFreezeRow1();
        bFreeze.classList.toggle('blue', on);
        bFreeze.classList.toggle('silver', !on);
      };
      bar.append(fInp, bFreeze);
    }

    if (fmt === 'docx' && bModeRef) {
      contenedor.insertBefore(global.FiderViewers.readerControls(btnSearch, btnOut, lblZoom, btnIn), searchBar);
    } else {
      bar.appendChild(btnSearch);
    }
    if (VC && VC.canOpenExternal && VC.canOpenExternal(ctx, input)) {
      const bExt = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Abrir con app externa del sistema') }, uiText('Abrir externamente'));
      bExt.onclick = () => VC.openExternalAction(ctx, input);
      bar.appendChild(bExt);
    }
    bar.appendChild(info);

    // Mostrar avisos explícitos (cero degradación silenciosa, sin duplicar banner de onWarning)
    if (!warnHost.querySelector('.v-fallback-banner') && Array.isArray(meta.warnings) && meta.warnings.length && VC && typeof VC.showFallbackNotice === 'function') {
      const actions = [];
      if (ctx && typeof ctx.onCompatibilityFallback === 'function') {
        actions.push({ label: fmt === 'ppt' ? uiText('Solo texto (respaldo)') : uiText('Abrir con PptxViewJS'), primary: true, onClick: switchToFallback });
      }
      if (VC.canOpenExternal && VC.canOpenExternal(ctx, input)) {
        actions.push({ label: uiText('Abrir externamente'), primary: actions.length === 0, onClick: () => VC.openExternalAction(ctx, input) });
      }
      VC.showFallbackNotice(warnHost, {
        title: uiText('Avisos de compatibilidad'),
        detail: meta.warnings.join(' · '),
        actions,
      });
    }

    // Búsqueda unificada en DOCX, PPTX y XLSX
    sRow.classList.add('v-find');
    sInp.setAttribute('aria-label', uiText('Buscar en el documento'));
    sPrev.setAttribute('aria-label', uiText('Anterior'));
    sNext.setAttribute('aria-label', uiText('Siguiente'));
    sStat.setAttribute('role', 'status');
    function runSearch(delta) {
      if (timer) delta = 0;
      clearTimeout(timer);
      timer = null;
      const q = sInp.value.trim();
      if (!q) { reader.search(''); searchResult = null; searchIdx = -1; sStat.textContent = ''; return; }
      if (delta === 0 || !searchResult) {
        searchResult = reader.search(q);
        searchIdx = searchResult.total > 0 ? 0 : -1;
      } else if (searchResult.total > 0) {
        searchIdx = (searchIdx + delta + searchResult.total) % searchResult.total;
      }
      if (searchResult && searchResult.total > 0 && searchIdx >= 0) {
        searchResult.goToMatch(searchIdx);
        if (updateSlideLabel) updateSlideLabel();
        sStat.textContent = `${searchIdx + 1}/${searchResult.total}`;
      } else {
        sStat.textContent = uiText('0 resultados');
      }
    }
    btnSearch.onclick = () => {
      if (!searchBar.classList.contains('hidden')) return sClose.click();
      searchBar.classList.remove('hidden');
      if (!searchBar.classList.contains('hidden')) sInp.focus();
    };
    sClose.onclick = () => {
      clearTimeout(timer);
      timer = null;
      sInp.value = '';
      searchBar.classList.add('hidden');
      sStat.textContent = '';
      searchResult = null;
      searchIdx = -1;
      if (typeof reader.search === 'function') reader.search('');
    };
    sInp.oninput = () => { clearTimeout(timer); timer = setTimeout(() => runSearch(0), 160); };
    sInp.onkeydown = (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); runSearch(ev.shiftKey ? -1 : 1); }
    };
    sPrev.onclick = () => runSearch(-1);
    sNext.onclick = () => runSearch(1);

    onKeyDown = (ev) => {
      if (presCtrl && presCtrl.isOpen()) return;
      const tag = ((ev.target && ev.target.tagName) || '').toLowerCase();
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        searchBar.classList.remove('hidden');
        sInp.focus();
        return;
      }
      if (ev.key === 'Escape' && !searchBar.classList.contains('hidden')) {
        ev.preventDefault();
        ev.stopPropagation();
        sClose.click();
        return;
      }
      if (ev.key.startsWith('Arrow')) {
        const stage = stageHost.querySelector('.c2r-pptx-stage');
        if (stage && (stage.scrollWidth > stage.clientWidth + 1 || stage.scrollHeight > stage.clientHeight + 1)) return;
      }
      if ((fmt === 'pptx' || fmt === 'ppt') && tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
        if (ev.key === 'ArrowRight' || ev.key === 'PageDown') { ev.preventDefault(); reader.nextSlide(); if (updateSlideLabel) updateSlideLabel(); persistPos(); }
        else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); reader.prevSlide(); if (updateSlideLabel) updateSlideLabel(); persistPos(); }
      }
    };
    document.addEventListener('keydown', onKeyDown, true);

    // Restaurar última posición guardada
    try {
      if (VC && VC.ViewerState) {
        const saved = VC.ViewerState.load(stateKey);
        if (saved && typeof reader.restorePosition === 'function') {
          reader.restorePosition(saved);
          if (updateSlideLabel) updateSlideLabel();
          if (bModeRef && typeof reader.getLayoutMode === 'function') {
            bModeRef.textContent = reader.getLayoutMode() === 'page' ? uiText('Vista: Página real') : uiText('Vista: Ajuste móvil');
          }
          if (saved.zoomPct) lblZoom.textContent = saved.zoomPct + ' %';
        }
      }
    } catch (_) {}

    if (typeof contenedor.dispatchEvent === 'function') {
      contenedor.dispatchEvent(new CustomEvent('fider-toolbar-sync'));
    }

    return {
      reader,
      irA(pos) {
        if (fallbackHandle && typeof fallbackHandle.irA === 'function') { fallbackHandle.irA(pos); return; }
        const s = String(pos || '');
        if (s.startsWith('slide=') && typeof reader.goToSlide === 'function') {
          reader.goToSlide(Number(s.slice(6)) || 0);
          if (updateSlideLabel) updateSlideLabel();
        } else if (s.startsWith('sheet=') && typeof reader.restorePosition === 'function') {
          reader.restorePosition({ sheetIndex: Number(s.slice(6)) || 0 });
        }
      },
      cerrar() {
        clearTimeout(timer);
        closed = true;
        if (onKeyDown) { document.removeEventListener('keydown', onKeyDown, true); onKeyDown = null; }
        if (presCtrl) { try { presCtrl.close(); } catch (_) {} presCtrl = null; }
        if (fallbackHandle) {
          try { if (typeof fallbackHandle.cerrar === 'function') fallbackHandle.cerrar(); } catch (_) {}
          fallbackHandle = null;
          return;
        }
        persistPos();
        try { reader.close(); } catch (_) {}
      },
    };
  }

  const api = { openUnifiedOffice };
  if (global.Fider && typeof global.Fider.register === 'function') {
    global.Fider.register('unifiedOfficeViewer', api, ['FiderUnifiedViewer']);
  } else {
    global.FiderUnifiedViewer = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
