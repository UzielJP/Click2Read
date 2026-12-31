/* Utilidades transversales de lectura (PC + Android), sin dependencias y cero innerHTML.
 * Expone window.FiderViewerCommon (registrado en window.Fider.viewerCommon) y module.exports.
 * Incluye:
 * - ViewerState: estado persistente con LRU acotado en localStorage (máx. 200 documentos).
 * - computeSlideRenderPlan: cálculo puro de aspecto real, ajuste y resolución HiDPI acotada.
 * - extractPptxNotesFromZip: extracción de notas del presentador OOXML vía JSZip offline.
 * - showFallbackNotice: avisos explícitos ante degradación o error de motor (cero fallbacks silenciosos).
 * - confirmHeavyWasm: advertencia de consumo RAM (~384 MiB) antes de iniciar Office WASM.
 * - createPresentationController: modo presentación fullscreen con teclado, táctil, notas y pantalla negra.
 */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }


  const MAX_STATE_ENTRIES = 200;
  const DEFAULT_INDEX_KEY = (global.FiderStorageKeys && global.FiderStorageKeys.readerStateIndex) || 'fider_reader_state_index_v1';

  function getLocalStorage(customStorage) {
    if (customStorage) return customStorage;
    try {
      return global.localStorage || null;
    } catch (_) {
      return null;
    }
  }

  function createEl(doc, tag, attrs, text) {
    const node = doc.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach((k) => {
        if (attrs[k] === undefined || attrs[k] === null || attrs[k] === false) return;
        if (k === 'className') node.className = attrs[k];
        else if (k === 'style' && typeof attrs[k] === 'object') Object.assign(node.style, attrs[k]);
        else if (k.startsWith('on') && typeof attrs[k] === 'function') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] === true) node.setAttribute(k, '');
        else node.setAttribute(k, String(attrs[k]));
      });
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  // ---- 1. Estado persistente de lectura con índice LRU acotado ----
  function readIndex(store, indexKey) {
    try {
      const raw = store.getItem(indexKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((x) => typeof x === 'string' && x.length > 0);
    } catch (_) {
      return [];
    }
  }

  function writeIndex(store, indexKey, list) {
    try {
      store.setItem(indexKey, JSON.stringify(list));
    } catch (_) {
      // Ignorar si storage está lleno o bloqueado.
    }
  }

  function createViewerState(opts) {
    const o = opts || {};
    const indexKey = o.indexKey || DEFAULT_INDEX_KEY;
    const maxEntries = Math.max(10, Number(o.maxEntries) || MAX_STATE_ENTRIES);

    function load(key, fallback) {
      const store = getLocalStorage(o.storage);
      if (!store || !key) return fallback;
      try {
        const raw = store.getItem(String(key));
        if (raw == null || raw === '') return fallback;
        const parsed = JSON.parse(raw);
        return parsed === undefined ? fallback : parsed;
      } catch (_) {
        return fallback;
      }
    }

    function touch(store, key) {
      const k = String(key);
      const list = readIndex(store, indexKey).filter((item) => item !== k);
      list.push(k);
      while (list.length > maxEntries) {
        const oldest = list.shift();
        if (oldest && oldest !== k) {
          try { store.removeItem(oldest); } catch (_) {}
        }
      }
      writeIndex(store, indexKey, list);
      return list;
    }

    function save(key, value) {
      const store = getLocalStorage(o.storage);
      if (!store || !key) return false;
      const k = String(key);
      const serialized = JSON.stringify(value);
      try {
        store.setItem(k, serialized);
        touch(store, k);
        return true;
      } catch (_) {
        // Reintento único liberando las entradas más antiguas si se excedió la cuota.
        try {
          const list = readIndex(store, indexKey).filter((item) => item !== k);
          const evictCount = Math.max(1, Math.ceil(list.length * 0.2));
          for (let i = 0; i < evictCount && list.length > 0; i++) {
            const old = list.shift();
            if (old) {
              try { store.removeItem(old); } catch (_) {}
            }
          }
          writeIndex(store, indexKey, list);
          store.setItem(k, serialized);
          touch(store, k);
          return true;
        } catch (_) {
          return false;
        }
      }
    }

    function remove(key) {
      const store = getLocalStorage(o.storage);
      if (!store || !key) return;
      const k = String(key);
      try { store.removeItem(k); } catch (_) {}
      const list = readIndex(store, indexKey).filter((item) => item !== k);
      writeIndex(store, indexKey, list);
    }

    return { load, save, remove };
  }

  const ViewerState = createViewerState();

  // ---- 2. Plan de renderizado HiDPI y aspecto real para diapositivas ----
  function clampNum(v, minV, maxV) {
    return Math.max(minV, Math.min(maxV, v));
  }

  function computeSlideRenderPlan(slideDimsEmu, availW, availH, fitMode, zoomPct, dpr, isMobile) {
    const rawCx = slideDimsEmu && Number(slideDimsEmu.cx || slideDimsEmu.widthEmu || slideDimsEmu.width);
    const rawCy = slideDimsEmu && Number(slideDimsEmu.cy || slideDimsEmu.heightEmu || slideDimsEmu.height);
    const hasValidDims = Number.isFinite(rawCx) && Number.isFinite(rawCy) && rawCx > 0 && rawCy > 0;
    const aspectRatio = hasValidDims ? clampNum(rawCx / rawCy, 0.35, 3.5) : (16 / 9);

    const safeAvailW = Math.max(120, Number(availW) || 960);
    const safeAvailH = Math.max(120, Number(availH) || 540);
    const mode = fitMode === 'fit-width' ? 'fit-width' : 'fit-screen';

    let baseCssW = safeAvailW;
    let baseCssH = baseCssW / aspectRatio;
    if (mode === 'fit-screen' && baseCssH > safeAvailH) {
      baseCssH = safeAvailH;
      baseCssW = baseCssH * aspectRatio;
    }

    const zPct = Number(zoomPct);
    const effectiveZoomPct = Number.isFinite(zPct) && zPct > 0 ? clampNum(Math.round(zPct), 50, 400) : 100;
    const zoomFactor = effectiveZoomPct / 100;

    const cssWidth = Math.max(120, Math.round(baseCssW * zoomFactor));
    const cssHeight = Math.max(60, Math.round(cssWidth / aspectRatio));

    const rawDpr = Number(dpr);
    const effectiveDpr = Number.isFinite(rawDpr) && rawDpr > 0 ? clampNum(rawDpr, 1, isMobile ? 2 : 2.5) : 1;

    let renderWidth = Math.round(cssWidth * effectiveDpr);
    let renderHeight = Math.round(cssHeight * effectiveDpr);

    const maxEdge = isMobile ? 2048 : 3200;
    const minEdge = 320;
    const curLong = Math.max(renderWidth, renderHeight);
    if (curLong > maxEdge) {
      const s = maxEdge / curLong;
      renderWidth = Math.max(1, Math.round(renderWidth * s));
      renderHeight = Math.max(1, Math.round(renderHeight * s));
    } else if (curLong < minEdge) {
      const s = minEdge / Math.max(1, curLong);
      renderWidth = Math.max(1, Math.round(renderWidth * s));
      renderHeight = Math.max(1, Math.round(renderHeight * s));
    }

    return {
      aspectRatio: Math.round(aspectRatio * 10000) / 10000,
      cssWidth,
      cssHeight,
      renderWidth,
      renderHeight,
      effectiveZoomPct
    };
  }

  // ---- 3. Extracción de notas del presentador OOXML con JSZip ----
  function unescapeXmlEntities(str) {
    return String(str == null ? '' : str).replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, ent) => {
      switch (ent) {
        case 'amp': return '&';
        case 'lt': return '<';
        case 'gt': return '>';
        case 'quot': return '"';
        case 'apos': return "'";
        default: {
          if (ent[0] === '#') {
            const isHex = ent[1] === 'x' || ent[1] === 'X';
            const code = parseInt(ent.slice(isHex ? 2 : 1), isHex ? 16 : 10);
            if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
              try { return String.fromCodePoint(code); } catch (_) {}
            }
          }
          return '&' + ent + ';';
        }
      }
    });
  }

  function resolveZipRelativePath(baseDir, target) {
    const cleanTarget = String(target || '').replace(/\\/g, '/').trim();
    if (!cleanTarget || /^[a-z]+:/i.test(cleanTarget)) return '';
    const joined = cleanTarget.startsWith('/') ? cleanTarget.slice(1) : (baseDir ? (baseDir + '/' + cleanTarget) : cleanTarget);
    const parts = joined.split('/');
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (out.length === 0) return '';
        out.pop();
      } else {
        out.push(seg);
      }
    }
    return out.join('/');
  }

  function parseNotesXmlText(xmlText) {
    const src = String(xmlText || '');
    const spRe = /<p:sp\b[^>]*>[\s\S]*?<\/p:sp>/g;
    const skipPhRe = /<p:ph\b[^>]*\btype=["'](?:sldNum|sldImg|hdr|ftr|dt)["']/;
    const paraRe = /<a:p\b[^>]*>[\s\S]*?<\/a:p>/g;
    const tRe = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;

    const lines = [];
    let spMatch;
    while ((spMatch = spRe.exec(src)) !== null) {
      const shapeXml = spMatch[0];
      if (skipPhRe.test(shapeXml)) continue;
      paraRe.lastIndex = 0;
      let pMatch;
      while ((pMatch = paraRe.exec(shapeXml)) !== null) {
        const pXml = pMatch[0];
        tRe.lastIndex = 0;
        let tMatch;
        let line = '';
        while ((tMatch = tRe.exec(pXml)) !== null) {
          line += unescapeXmlEntities(tMatch[1]);
        }
        const trimmed = line.trim();
        if (trimmed) lines.push(trimmed);
      }
    }
    return lines.join('\n').trim();
  }

  function findNotesTargetInRels(relsXml) {
    const src = String(relsXml || '');
    const relRe = /<Relationship\b[^>]*>/gi;
    const targetRe = /\bTarget=["']([^"']+)["']/i;
    const typeRe = /\bType=["']([^"']+)["']/i;
    let m;
    while ((m = relRe.exec(src)) !== null) {
      const tag = m[0];
      const tm = targetRe.exec(tag);
      if (!tm) continue;
      const target = tm[1];
      const ty = typeRe.exec(tag);
      const isNotesType = ty && /notesslide/i.test(ty[1]);
      if (isNotesType || /notesslides\/notesslide/i.test(target.replace(/\\/g, '/'))) {
        return resolveZipRelativePath('ppt/slides', target);
      }
    }
    return '';
  }

  async function extractPptxNotesFromZip(JSZipLib, arrayBuffer) {
    if (!JSZipLib || typeof JSZipLib.loadAsync !== 'function' || !arrayBuffer) return [];
    let zip;
    try {
      zip = await JSZipLib.loadAsync(arrayBuffer);
    } catch (_) {
      return [];
    }
    const slideRe = /^ppt\/slides\/slide(\d+)\.xml$/;
    const slideEntries = [];
    Object.keys(zip.files || {}).forEach((name) => {
      const norm = name.replace(/\\/g, '/');
      const m = slideRe.exec(norm);
      if (m) slideEntries.push({ num: parseInt(m[1], 10), path: norm });
    });
    slideEntries.sort((a, b) => a.num - b.num);

    const results = new Array(slideEntries.length).fill('');
    for (let i = 0; i < slideEntries.length; i++) {
      try {
        const entry = slideEntries[i];
        const relsPath = 'ppt/slides/_rels/slide' + entry.num + '.xml.rels';
        const relsFile = zip.file(relsPath);
        if (!relsFile) continue;
        const relsXml = await relsFile.async('string');
        const notesPath = findNotesTargetInRels(relsXml);
        if (!notesPath) continue;
        const notesFile = zip.file(notesPath);
        if (!notesFile) continue;
        const notesXml = await notesFile.async('string');
        results[i] = parseNotesXmlText(notesXml);
      } catch (_) {
        results[i] = '';
      }
    }
    return results;
  }

  // ---- 4. Banner explícito de degradación / fallback (sin fallbacks silenciosos) ----
  function showFallbackNotice(container, opts) {
    if (!container || !container.ownerDocument) return null;
    const doc = container.ownerDocument;
    const o = opts || {};
    const banner = createEl(doc, 'div', {
      className: 'v-fallback-banner' + (o.variant === 'error' ? ' is-error' : ''),
      role: 'status',
      'aria-live': 'polite'
    });
    const textWrap = createEl(doc, 'div', { className: 'v-fallback-text' });
    if (o.title) textWrap.appendChild(createEl(doc, 'strong', { className: 'v-fallback-title' }, o.title));
    if (o.detail) textWrap.appendChild(createEl(doc, 'span', { className: 'v-fallback-detail' }, o.detail));
    banner.appendChild(textWrap);

    const actions = Array.isArray(o.actions) ? o.actions : [];
    if (actions.length) {
      const actWrap = createEl(doc, 'div', { className: 'v-fallback-actions' });
      actions.forEach((act) => {
        if (!act || !act.label) return;
        const btn = createEl(doc, 'button', {
          type: 'button',
          className: 'pill-btn sm ' + (act.primary ? 'blue' : 'silver'),
          onclick: () => { if (typeof act.onClick === 'function') act.onClick(); }
        }, act.label);
        actWrap.appendChild(btn);
      });
      banner.appendChild(actWrap);
    }

    if (o.dismissible !== false) {
      const btnClose = createEl(doc, 'button', {
        type: 'button',
        className: 'v-fallback-close',
        'aria-label': uiText('Cerrar aviso'),
        onclick: () => {
          banner.remove();
          if (typeof o.onDismiss === 'function') o.onDismiss();
        }
      }, '×');
      banner.appendChild(btnClose);
    }

    if (o.append) container.appendChild(banner);
    else container.insertBefore(banner, container.firstChild || null);
    return banner;
  }

  // ---- 5. Confirmación explícita de motores WASM pesados (~384 MiB RAM) ----
  function confirmHeavyWasm(opts) {
    const o = opts || {};
    const title = o.title || uiText('Iniciar Office WASM (LibreOffice WebAssembly)');
    const ramMb = o.ramMb || 384;
    const isAndroid = !!(o.isAndroid || (global.__FIDER_ENGINE__ && global.__FIDER_ENGINE__.platform === 'android'));
    const message = o.message || (
      uiText('Este motor opcional carga LibreOffice WebAssembly localmente y consume aproximadamente ') +
      ramMb + uiText(' MiB de RAM') +
      (isAndroid ? uiText(' (en Android con poca memoria podría cerrar la pestaña o ralentizar el equipo).') : '.') +
      uiText(' No usa internet ni sube el archivo. Al terminar, cerrá la ventana para liberar memoria. ¿Continuar?')
    );
    const confirmLabel = o.confirmLabel || uiText('Abrir Office WASM');

    if (global.FiderShell && typeof global.FiderShell.confirmDialog === 'function') {
      return global.FiderShell.confirmDialog(title, message, confirmLabel, false);
    }
    if (typeof global.document === 'undefined' || !global.document.body) {
      if (typeof global.confirm === 'function') return Promise.resolve(!!global.confirm(title + '\n\n' + message));
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      const doc = global.document;
      let settled = false;
      const bd = createEl(doc, 'div', { className: 'v-wasm-confirm-bd', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
      const modal = createEl(doc, 'section', { className: 'v-wasm-confirm-modal' });
      const head = createEl(doc, 'h3', { className: 'v-wasm-confirm-title' }, title);
      const body = createEl(doc, 'p', { className: 'v-wasm-confirm-msg' }, message);
      const foot = createEl(doc, 'div', { className: 'v-wasm-confirm-actions' });
      const btnCancel = createEl(doc, 'button', { type: 'button', className: 'pill-btn silver sm' }, uiText('Cancelar'));
      const btnOk = createEl(doc, 'button', { type: 'button', className: 'pill-btn blue sm' }, confirmLabel);
      foot.append(btnCancel, btnOk);
      modal.append(head, body, foot);
      bd.appendChild(modal);
      doc.body.appendChild(bd);

      const onKey = (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          finish(false);
        }
      };

      function finish(val) {
        if (settled) return;
        settled = true;
        doc.removeEventListener('keydown', onKey, true);
        bd.remove();
        resolve(!!val);
      }

      btnCancel.onclick = () => finish(false);
      btnOk.onclick = () => finish(true);
      bd.onclick = (ev) => { if (ev.target === bd) finish(false); };
      doc.addEventListener('keydown', onKey, true);
      btnOk.focus();
    });
  }

  // ---- 6. Controlador reutilizable de Modo Presentación ----
  function createPresentationController(opts) {
    const o = opts || {};
    const doc = o.document || (typeof global.document !== 'undefined' ? global.document : null);
    let overlay = null;
    let stage = null;
    let blackout = null;
    let notesDrawer = null;
    let notesBody = null;
    let hud = null;
    let lbl = null;
    let btnPrev = null;
    let btnNext = null;
    let btnBlack = null;
    let btnNotes = null;
    let btnFs = null;
    let unbindSwipe = null;
    let unbindResize = null;
    let hudTimer = null;
    let keyHandler = null;
    let fsHandler = null;
    let active = false;
    let isBlackout = false;
    let notesOpen = false;
    let curIdx = 0;
    let curTotal = 1;
    let curNote = '';

    function showHudTemporarily() {
      if (!hud) return;
      hud.classList.remove('is-idle');
      clearTimeout(hudTimer);
      hudTimer = setTimeout(() => {
        if (hud && active && !notesOpen && !isBlackout) {
          hud.classList.add('is-idle');
        }
      }, 2600);
    }

    function syncUI() {
      if (!overlay) return;
      if (lbl) lbl.textContent = (curIdx + 1) + ' / ' + curTotal;
      if (btnPrev) btnPrev.disabled = curIdx <= 0;
      if (btnNext) btnNext.disabled = curIdx >= curTotal - 1;
      if (blackout) blackout.classList.toggle('hidden', !isBlackout);
      if (btnBlack) btnBlack.classList.toggle('blue', isBlackout);
      if (notesDrawer) notesDrawer.classList.toggle('hidden', !notesOpen);
      if (btnNotes) {
        btnNotes.classList.toggle('blue', notesOpen);
        btnNotes.textContent = curNote ? uiText('Notas ● (N)') : uiText('Notas (N)');
      }
      if (notesBody) {
        notesBody.textContent = curNote || uiText('Esta diapositiva no tiene notas del presentador.');
      }
      if (btnFs) {
        btnFs.textContent = doc && doc.fullscreenElement === overlay ? '⤡' : '⤢';
      }
    }

    function navigateTo(nextIdx) {
      const clamped = Math.max(0, Math.min(Math.max(0, curTotal - 1), nextIdx));
      if (clamped === curIdx && curTotal > 0 && o.allowSameSlide !== true) {
        showHudTemporarily();
        return;
      }
      curIdx = clamped;
      if (typeof o.onNavigate === 'function') o.onNavigate(curIdx);
      syncUI();
      showHudTemporarily();
    }

    function toggleFullscreen() {
      if (!doc || !overlay) return;
      try {
        if (doc.fullscreenElement === overlay) {
          if (typeof doc.exitFullscreen === 'function') doc.exitFullscreen().catch(() => {});
        } else if (typeof overlay.requestFullscreen === 'function') {
          overlay.requestFullscreen().catch(() => {});
        }
      } catch (_) {}
    }

    function close() {
      if (!active && !overlay) return;
      active = false;
      clearTimeout(hudTimer);
      if (keyHandler && doc) {
        doc.removeEventListener('keydown', keyHandler, true);
        keyHandler = null;
      }
      if (fsHandler && doc) {
        doc.removeEventListener('fullscreenchange', fsHandler);
        fsHandler = null;
      }
      if (unbindSwipe) { try { unbindSwipe(); } catch (_) {} unbindSwipe = null; }
      if (unbindResize) { try { unbindResize(); } catch (_) {} unbindResize = null; }
      if (doc && doc.fullscreenElement === overlay && typeof doc.exitFullscreen === 'function') {
        try { doc.exitFullscreen().catch(() => {}); } catch (_) {}
      }
      if (overlay) {
        overlay.remove();
        overlay = null;
      }
      stage = null;
      blackout = null;
      notesDrawer = null;
      notesBody = null;
      hud = null;
      lbl = null;
      btnPrev = null;
      btnNext = null;
      btnBlack = null;
      btnNotes = null;
      btnFs = null;
      isBlackout = false;
      notesOpen = false;
      if (typeof o.onClose === 'function') o.onClose();
    }

    function open(startIdx, total, noteText) {
      if (!doc || !doc.body) return null;
      close();
      active = true;
      curIdx = Math.max(0, Number(startIdx) || 0);
      curTotal = Math.max(1, Number(total) || 1);
      curNote = String(noteText || '');
      isBlackout = false;
      notesOpen = false;

      overlay = createEl(doc, 'div', {
        className: 'v-pres-overlay',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': o.title || uiText('Modo presentación'),
        tabindex: '-1'
      });

      stage = createEl(doc, 'div', { className: 'v-pres-stage' });
      const tapPrev = createEl(doc, 'button', {
        type: 'button',
        className: 'v-pres-tap-zone is-prev',
        'aria-label': uiText('Diapositiva anterior'),
        onclick: () => navigateTo(curIdx - 1)
      });
      const tapNext = createEl(doc, 'button', {
        type: 'button',
        className: 'v-pres-tap-zone is-next',
        'aria-label': uiText('Diapositiva siguiente'),
        onclick: () => navigateTo(curIdx + 1)
      });

      blackout = createEl(doc, 'div', { className: 'v-pres-blackout hidden', title: uiText('Pantalla negra (pulsá B para volver)') }, uiText('Pantalla en pausa · Pulsá B o tocá para volver'));
      blackout.onclick = () => { isBlackout = false; syncUI(); showHudTemporarily(); };

      notesDrawer = createEl(doc, 'aside', { className: 'v-pres-notes hidden', 'aria-label': uiText('Notas del presentador') });
      const notesHead = createEl(doc, 'div', { className: 'v-pres-notes-head' });
      notesHead.appendChild(createEl(doc, 'strong', {}, uiText('Notas del presentador')));
      const btnCloseNotes = createEl(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        onclick: () => { notesOpen = false; syncUI(); showHudTemporarily(); }
      }, '×');
      notesHead.appendChild(btnCloseNotes);
      notesBody = createEl(doc, 'div', { className: 'v-pres-notes-body' });
      notesDrawer.append(notesHead, notesBody);

      hud = createEl(doc, 'div', { className: 'v-pres-hud' });
      btnPrev = createEl(doc, 'button', { type: 'button', className: 'pill-btn silver sm', 'aria-label': uiText('Anterior'), onclick: () => navigateTo(curIdx - 1) }, '‹');
      lbl = createEl(doc, 'span', { className: 'v-pres-counter' });
      btnNext = createEl(doc, 'button', { type: 'button', className: 'pill-btn silver sm', 'aria-label': uiText('Siguiente'), onclick: () => navigateTo(curIdx + 1) }, '›');
      btnBlack = createEl(doc, 'button', { type: 'button', className: 'pill-btn silver sm', title: uiText('Pantalla negra (B)'), onclick: () => { isBlackout = !isBlackout; syncUI(); showHudTemporarily(); } }, uiText('Negro (B)'));
      btnNotes = createEl(doc, 'button', { type: 'button', className: 'pill-btn silver sm', title: uiText('Notas del presentador (N)'), onclick: () => { notesOpen = !notesOpen; syncUI(); showHudTemporarily(); } }, uiText('Notas (N)'));
      btnFs = createEl(doc, 'button', { type: 'button', className: 'pill-btn silver sm', title: uiText('Pantalla completa (F)'), 'aria-label': uiText('Pantalla completa'), onclick: () => toggleFullscreen() }, '⤢');
      const btnExit = createEl(doc, 'button', { type: 'button', className: 'pill-btn silver sm', 'aria-label': uiText('Salir de presentación (Esc)'), onclick: () => close() }, uiText('Salir (Esc)'));
      hud.append(btnPrev, lbl, btnNext, btnBlack, btnNotes, btnFs, btnExit);

      overlay.append(stage, tapPrev, tapNext, blackout, notesDrawer, hud);
      overlay.addEventListener('pointermove', showHudTemporarily);
      overlay.addEventListener('pointerdown', showHudTemporarily);
      doc.body.appendChild(overlay);
      overlay.focus();

      keyHandler = (ev) => {
        if (!active) return;
        const k = ev.key;
        if (k === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          close();
        } else if (k === 'ArrowRight' || k === 'PageDown' || k === ' ' || k === 'Enter') {
          ev.preventDefault();
          ev.stopPropagation();
          navigateTo(curIdx + 1);
        } else if (k === 'ArrowLeft' || k === 'PageUp' || k === 'Backspace') {
          ev.preventDefault();
          ev.stopPropagation();
          navigateTo(curIdx - 1);
        } else if (k === 'Home') {
          ev.preventDefault();
          ev.stopPropagation();
          navigateTo(0);
        } else if (k === 'End') {
          ev.preventDefault();
          ev.stopPropagation();
          navigateTo(curTotal - 1);
        } else if (k === 'b' || k === 'B') {
          ev.preventDefault();
          isBlackout = !isBlackout;
          syncUI();
          showHudTemporarily();
        } else if (k === 'n' || k === 'N') {
          ev.preventDefault();
          notesOpen = !notesOpen;
          syncUI();
          showHudTemporarily();
        } else if (k === 'f' || k === 'F') {
          ev.preventDefault();
          toggleFullscreen();
        }
      };
      doc.addEventListener('keydown', keyHandler, true);

      fsHandler = () => syncUI();
      doc.addEventListener('fullscreenchange', fsHandler);

      const viewers = global.FiderViewers;
      if (viewers && typeof viewers.attachSwipe === 'function') {
        unbindSwipe = viewers.attachSwipe(overlay, () => {
          navigateTo(curIdx + 1);
          return true;
        }, () => {
          navigateTo(curIdx - 1);
          return true;
        }, { chainBoundary: false });
      }

      if (typeof o.onResize === 'function') {
        const onWinResize = () => {
          if (active && stage) o.onResize(stage.clientWidth || global.innerWidth || 960, stage.clientHeight || global.innerHeight || 540);
        };
        if (typeof global.addEventListener === 'function') {
          global.addEventListener('resize', onWinResize);
          unbindResize = () => global.removeEventListener('resize', onWinResize);
        }
      }

      try {
        if (typeof overlay.requestFullscreen === 'function') {
          overlay.requestFullscreen().catch(() => {});
        }
      } catch (_) {}

      syncUI();
      showHudTemporarily();
      return stage;
    }

    function update(slideIndex, total, noteText) {
      if (typeof slideIndex === 'number') curIdx = Math.max(0, slideIndex);
      if (typeof total === 'number') curTotal = Math.max(1, total);
      if (noteText !== undefined) curNote = String(noteText || '');
      syncUI();
    }

    return {
      open,
      update,
      close,
      isOpen: () => active,
      getStage: () => stage
    };
  }

  // ---- 7. Acción segura "Abrir con app externa" ----
  function canOpenExternal(ctx, archivo) {
    if (!ctx || !archivo || !archivo.relPath) return false;
    if (archivo.executable) return false;
    const blockedRe = /\.(exe|bat|cmd|com|msi|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|scr|pif|hta|cpl|jar|sh|bash|command|app|apk|appimage|run)$/i;
    if (blockedRe.test(String(archivo.name || archivo.relPath || ''))) return false;
    return !!(ctx.adapter && typeof ctx.adapter.openExternal === 'function' && ctx.root);
  }

  async function openExternalAction(ctx, archivo) {
    if (!canOpenExternal(ctx, archivo)) {
      if (ctx && ctx.notificar) ctx.notificar(uiText('No se puede abrir este tipo de archivo externamente por seguridad.'));
      return false;
    }
    try {
      await ctx.adapter.openExternal(ctx.root, archivo.relPath);
      if (ctx && ctx.notificar) ctx.notificar(uiText('Abriendo en aplicación externa del sistema…'));
      return true;
    } catch (err) {
      if (ctx && ctx.notificar) ctx.notificar(uiText('No se pudo abrir externamente: ') + (err && err.message || err));
      return false;
    }
  }

  // ---- 8. Helpers puros de Sprint D/F: CSV, YAML, BibTeX, Diff, PDF LRU ----
  function detectCSVDelimiter(rawText) {
    const firstLine = String(rawText || '').replace(/\r\n/g, '\n').split('\n').find((l) => l.trim().length > 0) || '';
    let commas = 0, semis = 0, tabs = 0, inQ = false;
    for (let i = 0; i < firstLine.length; i++) {
      const ch = firstLine[i];
      if (ch === '"') { inQ = !inQ; continue; }
      if (inQ) continue;
      if (ch === ',') commas++;
      else if (ch === ';') semis++;
      else if (ch === '\t') tabs++;
    }
    if (tabs > commas && tabs > semis) return '\t';
    if (semis > commas) return ';';
    return ',';
  }

  function compareCellValues(a, b, dir) {
    const sa = String(a == null ? '' : a).trim();
    const sb = String(b == null ? '' : b).trim();
    const na = sa === '' ? NaN : Number(sa.replace(/\s+/g, '').replace(',', '.'));
    const nb = sb === '' ? NaN : Number(sb.replace(/\s+/g, '').replace(',', '.'));
    let cmp;
    if (Number.isFinite(na) && Number.isFinite(nb)) cmp = na - nb;
    else cmp = sa.localeCompare(sb, 'es', { numeric: true, sensitivity: 'base' });
    return dir === 'desc' ? -cmp : cmp;
  }

  function parseYAMLOutline(rawText) {
    const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
    const items = [];
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') continue;
      const indent = raw.search(/\S/);
      const level = Math.floor(Math.max(0, indent) / 2);
      if (trimmed.startsWith('- ')) {
        items.push({ line: i + 1, level, kind: 'item', key: '-', value: trimmed.slice(2).trim() });
        continue;
      }
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx > 0 && !trimmed.startsWith('"') && !trimmed.startsWith("'")) {
        const key = trimmed.slice(0, colonIdx).trim();
        const val = trimmed.slice(colonIdx + 1).trim();
        items.push({ line: i + 1, level, kind: val ? 'kv' : 'section', key, value: val });
      } else {
        items.push({ line: i + 1, level, kind: 'text', key: '', value: trimmed });
      }
    }
    return items;
  }

  function parseBibTeX(rawText) {
    const src = String(rawText || '');
    const entries = [];
    const headerRe = /@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,/g;
    let m;
    while ((m = headerRe.exec(src)) !== null) {
      const entryType = m[1].toLowerCase();
      if (entryType === 'comment' || entryType === 'preamble' || entryType === 'string') continue;
      const key = m[2].trim();
      let depth = 1;
      let i = headerRe.lastIndex;
      while (i < src.length && depth > 0) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') depth--;
        i++;
      }
      const body = src.slice(headerRe.lastIndex, Math.max(headerRe.lastIndex, i - 1));
      const fields = {};
      const fieldRe = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:\{((?:[^{}]|\{[^{}]*\})*)\}|"((?:\\.|[^"\\])*)"|([^,\r\n}]+))/g;
      let fm;
      while ((fm = fieldRe.exec(body)) !== null) {
        const val = (fm[2] != null ? fm[2] : (fm[3] != null ? fm[3] : (fm[4] || '')))
          .replace(/\s+/g, ' ')
          .replace(/[{}]/g, '')
          .trim();
        fields[fm[1].toLowerCase()] = val;
      }
      entries.push({ type: entryType, key, fields });
      headerRe.lastIndex = i;
    }
    return entries;
  }

  function parseUnifiedDiff(rawText) {
    const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
    const files = [];
    let curFile = null;
    let curHunk = null;
    let oldLine = 0;
    let newLine = 0;

    function ensureFile(name) {
      if (!curFile) {
        curFile = { header: name || 'cambios.diff', oldPath: '', newPath: '', added: 0, deleted: 0, hunks: [] };
        files.push(curFile);
      }
      return curFile;
    }

    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (ln.startsWith('diff --git ')) {
        const parts = ln.split(' ');
        const lbl = (parts[3] || parts[2] || '').replace(/^b\//, '').replace(/^a\//, '') || ln.slice(11);
        curFile = { header: lbl, oldPath: parts[2] || '', newPath: parts[3] || '', added: 0, deleted: 0, hunks: [] };
        files.push(curFile);
        curHunk = null;
        continue;
      }
      if (ln.startsWith('--- ')) {
        const nextLn = lines[i + 1] || '';
        const isFileHeader = nextLn.startsWith('+++ ') || !curFile || !curHunk;
        if (isFileHeader) {
          if (curFile && curFile.hunks.length > 0) {
            curFile = null;
            curHunk = null;
          }
          const f = ensureFile(ln.slice(4).replace(/^a\//, ''));
          f.oldPath = ln.slice(4).trim();
          continue;
        }
      }
      if (ln.startsWith('+++ ') && (!curHunk || (curFile && !curFile.newPath))) {
        const f = ensureFile(ln.slice(4).replace(/^b\//, ''));
        f.newPath = ln.slice(4).trim();
        if (f.newPath && f.newPath !== '/dev/null') f.header = f.newPath.replace(/^b\//, '');
        continue;
      }
      const hunkM = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)$/.exec(ln);
      if (hunkM) {
        const f = ensureFile('cambios.diff');
        oldLine = parseInt(hunkM[1], 10) || 1;
        newLine = parseInt(hunkM[2], 10) || 1;
        curHunk = { header: ln, lines: [] };
        f.hunks.push(curHunk);
        continue;
      }
      if (!curHunk) {
        if (ln.trim()) {
          const f = ensureFile('cambios.diff');
          curHunk = { header: '@@ cambios @@', lines: [] };
          f.hunks.push(curHunk);
        } else {
          continue;
        }
      }
      const f = curFile;
      if (ln.startsWith('+')) {
        curHunk.lines.push({ kind: 'add', oldNum: '', newNum: newLine++, text: ln.slice(1) });
        if (f) f.added++;
      } else if (ln.startsWith('-')) {
        curHunk.lines.push({ kind: 'del', oldNum: oldLine++, newNum: '', text: ln.slice(1) });
        if (f) f.deleted++;
      } else if (ln.startsWith('\\')) {
        curHunk.lines.push({ kind: 'meta', oldNum: '', newNum: '', text: ln });
      } else {
        curHunk.lines.push({ kind: 'eq', oldNum: oldLine++, newNum: newLine++, text: ln.startsWith(' ') ? ln.slice(1) : ln });
      }
    }
    return files;
  }

  function createLRUCache(maxSize, onEvict) {
    const cap = Math.max(2, Number(maxSize) || 12);
    const map = new Map();
    return {
      get(key) {
        if (!map.has(key)) return undefined;
        const val = map.get(key);
        map.delete(key);
        map.set(key, val);
        return val;
      },
      set(key, val) {
        if (map.has(key)) {
          map.delete(key);
        }
        map.set(key, val);
        while (map.size > cap) {
          const oldestKey = map.keys().next().value;
          const oldestVal = map.get(oldestKey);
          map.delete(oldestKey);
          if (typeof onEvict === 'function') onEvict(oldestKey, oldestVal);
        }
      },
      has(key) { return map.has(key); },
      size() { return map.size; },
      clear() {
        if (typeof onEvict === 'function') {
          map.forEach((v, k) => onEvict(k, v));
        }
        map.clear();
      }
    };
  }

  function selectPdfPagesToEvict(renderedPages, currentPage, maxRendered, minDistance) {
    const maxR = Math.max(4, Number(maxRendered) || 14);
    const minD = Math.max(2, Number(minDistance) || 6);
    const pages = Array.from(renderedPages || []).map((n) => Number(n)).filter((n) => Number.isFinite(n));
    if (pages.length <= maxR) return [];
    const sorted = pages
      .map((p) => ({ p, dist: Math.abs(p - (Number(currentPage) || 1)) }))
      .filter((x) => x.dist > minD)
      .sort((a, b) => b.dist - a.dist);
    const needEvict = pages.length - maxR;
    return sorted.slice(0, needEvict).map((x) => x.p);
  }

  function splitFrontmatter(rawText) {
    const src = String(rawText || '').replace(/\r\n/g, '\n');
    const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(src);
    if (!m) return { frontmatter: '', body: src };
    return { frontmatter: m[1].trim(), body: m[2] };
  }

  function formatLanguageLabel(ext, fileName) {
    const lower = String(fileName || '').toLowerCase();
    const map = {
      '.js': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.jsx': 'JSX',
      '.ts': 'TypeScript', '.tsx': 'TSX', '.go': 'Go', '.py': 'Python', '.rs': 'Rust',
      '.java': 'Java', '.kt': 'Kotlin', '.kts': 'Kotlin', '.c': 'C', '.h': 'C/C++ Header',
      '.cpp': 'C++', '.hpp': 'C++', '.cs': 'C#', '.rb': 'Ruby', '.php': 'PHP',
      '.swift': 'Swift', '.dart': 'Dart', '.lua': 'Lua', '.sql': 'SQL',
      '.css': 'CSS', '.scss': 'SCSS', '.less': 'LESS', '.html': 'HTML', '.htm': 'HTML',
      '.xml': 'XML', '.xaml': 'XAML', '.plist': 'Plist', '.csproj': 'MSBuild XML',
      '.yml': 'YAML', '.yaml': 'YAML', '.toml': 'TOML', '.ini': 'INI', '.env': 'Env',
      '.json': 'JSON', '.jsonl': 'JSONL', '.ndjson': 'NDJSON',
      '.md': 'Markdown', '.markdown': 'Markdown', '.mdx': 'MDX', '.rmd': 'R Markdown', '.qmd': 'Quarto',
      '.sh': 'Shell', '.bash': 'Bash', '.zsh': 'Zsh', '.ps1': 'PowerShell', '.bat': 'Batch',
      '.tex': 'LaTeX', '.bib': 'BibTeX', '.r': 'R', '.csv': 'CSV', '.tsv': 'TSV',
      '.diff': 'Diff', '.patch': 'Patch', '.zig': 'Zig', '.tf': 'Terraform', '.sol': 'Solidity',
      '.graphql': 'GraphQL', '.proto': 'Protobuf', '.vue': 'Vue', '.svelte': 'Svelte'
    };
    const e = String(ext || '').toLowerCase();
    if (map[e]) return map[e];
    if (lower === 'dockerfile' || lower === 'containerfile') return 'Dockerfile';
    if (lower === 'makefile') return 'Makefile';
    if (lower.startsWith('.env')) return 'Env';
    return e ? e.slice(1).toUpperCase() : uiText('Texto');
  }

  const api = {
    ViewerState,
    createViewerState,
    computeSlideRenderPlan,
    extractPptxNotesFromZip,
    parseNotesXmlText,
    showFallbackNotice,
    confirmHeavyWasm,
    createPresentationController,
    canOpenExternal,
    openExternalAction,
    detectCSVDelimiter,
    compareCellValues,
    parseYAMLOutline,
    parseBibTeX,
    parseUnifiedDiff,
    createLRUCache,
    selectPdfPagesToEvict,
    splitFrontmatter,
    formatLanguageLabel
  };

  if (global.Fider && typeof global.Fider.register === 'function') {
    global.Fider.register('viewerCommon', api, ['FiderViewerCommon']);
  } else {
    global.FiderViewerCommon = api;
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
