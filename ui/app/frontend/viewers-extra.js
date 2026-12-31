/* Visores adicionales universales:
 * - OpenDocument (.odt, .odp)
 * - Rich Text Format (.rtf)
 * - Binarios legados OLE2 (.pub, .doc) — vista previa de texto e imágenes
 * - Modelos 3D interactivos (.glb, .gltf, .stl, .obj)
 * - Bases de datos SQLite (.sqlite, .sqlite3, .db) con sql.js offline
 * - Jupyter Notebooks (.ipynb)
 * - Diffs / Patches (.diff, .patch)
 * Se registran sobre window.FiderViewers compartiendo PC y Android.
 */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

  const V = global.FiderViewers;
  if (!V) return;
  const { register, el, fmtSize } = V;

  // 0. DECODIFICADORES OFFLINE DE IMÁGENES ESPECIALES (.heic/.heif, .tif/.tiff, .psd)
  async function decodeSpecialImage(archivo, ctx, ui) {
    const ext = String(ui && ui.ext || archivo.ext || '').toLowerCase();
    const cleanups = [];
    const buf = ui.buffer || await V.fetchFileBuffer(archivo, ctx);

    if (ext === '.heic' || ext === '.heif') {
      ui.status.textContent = uiText('Decodificando HEIC/HEIF (heic2any offline)…');
      const heic2any = await global.FiderVendor.loadHeic2Any();
      const srcBlob = new Blob([buf], { type: ext === '.heif' ? 'image/heif' : 'image/heic' });
      const converted = await heic2any({ blob: srcBlob, toType: 'image/png', quality: 0.92 });
      const outBlob = Array.isArray(converted) ? converted[0] : converted;
      const objUrl = URL.createObjectURL(outBlob);
      cleanups.push(() => { try { URL.revokeObjectURL(objUrl); } catch {} });
      ui.img.src = objUrl;
      ui.img.onload = () => {
        ui.status.textContent = ext.toUpperCase().slice(1) + ' decodificado offline · ' + ui.img.naturalWidth + ' × ' + ui.img.naturalHeight + ' px';
        if (ui.applyImgZoom) ui.applyImgZoom();
      };
      return { cleanup: () => cleanups.forEach((fn) => fn()) };
    }

    if (ext === '.tif' || ext === '.tiff') {
      ui.status.textContent = uiText('Decodificando TIFF (UTIF2 offline)…');
      const UTIF = await global.FiderVendor.loadUTIF();
      const ifds = UTIF.decode(buf);
      if (!ifds || !ifds.length) throw new Error(uiText('Archivo TIFF vacío o dañado.'));

      let activePage = 0;
      let pageGeneration = 0;
      let closed = false;
      cleanups.push(() => { closed = true; ++pageGeneration; });
      const VC = global.FiderViewerCommon || null;
      const pageCache = (VC && typeof VC.createLRUCache === 'function')
        ? VC.createLRUCache(global.FiderNative ? 2 : 6, (_, entry) => { if (entry && entry.url) { try { URL.revokeObjectURL(entry.url); } catch {} } })
        : new Map();
      cleanups.push(() => {
        if (typeof pageCache.clear === 'function') {
          if (!VC) pageCache.forEach((v) => { if (v && v.url) { try { URL.revokeObjectURL(v.url); } catch {} } });
          pageCache.clear();
        }
      });

      function canvasToObjectURL(cv) {
        return new Promise((resolve) => {
          if (cv && typeof cv.toBlob === 'function') {
            cv.toBlob((blob) => {
              if (blob) resolve(URL.createObjectURL(blob));
              else resolve(cv.toDataURL('image/png'));
            }, 'image/png');
          } else {
            resolve(cv && cv.toDataURL ? cv.toDataURL('image/png') : '');
          }
        });
      }

      async function showTiffPage(idx) {
        activePage = Math.max(0, Math.min(ifds.length - 1, idx));
        const generation = ++pageGeneration;
        const index = activePage;
        // UTIF adds decoded pixel buffers to the directory it receives.
        const ifd = { ...ifds[index] };
        if (!pageCache.has(activePage)) {
          UTIF.decodeImage(buf, ifd);
          const rgba = UTIF.toRGBA8(ifd);
          const w = ifd.width || 1;
          const h = ifd.height || 1;
          const cv = document.createElement('canvas');
          cv.width = w;
          cv.height = h;
          const c2d = cv.getContext('2d');
          const imgData = new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength), w, h);
          c2d.putImageData(imgData, 0, 0);
          const url = await canvasToObjectURL(cv);
          cv.width = 0; cv.height = 0;
          if (closed || generation !== pageGeneration) {
            if (url) URL.revokeObjectURL(url);
            return;
          }
          pageCache.set(index, { url, w, h });
        }
        const rendered = pageCache.get(activePage);
        ui.img.src = rendered.url;
        ui.status.textContent = 'TIFF · ' + rendered.w + ' × ' + rendered.h + ' px' + (ifds.length > 1 ? (uiText(' · Pág. ') + (activePage + 1) + '/' + ifds.length) : '');
        if (ui.applyImgZoom) ui.applyImgZoom();
      }

      if (ifds.length > 1 && ui.specialBox) {
        ui.specialBox.classList.remove('hidden');
        ui.specialBox.textContent = '';
        const pBar = el('div', { className: 'v-toolbar' });
        const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('‹ Pág. anterior'));
        const pLbl = el('strong', {}, uiText('Página 1 / ') + ifds.length);
        const bNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Pág. siguiente ›'));
        const update = (next) => {
          showTiffPage(next).catch(err => { if (!closed) ui.status.textContent = err.message; });
          pLbl.textContent = uiText('Página ') + (activePage + 1) + ' / ' + ifds.length;
          bPrev.disabled = activePage <= 0;
          bNext.disabled = activePage >= ifds.length - 1;
        };
        bPrev.onclick = () => update(activePage - 1);
        bNext.onclick = () => update(activePage + 1);
        bPrev.disabled = true;
        pBar.append(bPrev, pLbl, bNext);
        ui.specialBox.appendChild(pBar);
        if (V.attachSwipe && ui.img && ui.img.parentElement) {
          const unbindTiffSwipe = V.attachSwipe(ui.img.parentElement, () => {
            if (activePage < ifds.length - 1) { update(activePage + 1); return true; }
            return false;
          }, () => {
            if (activePage > 0) { update(activePage - 1); return true; }
            return false;
          });
          cleanups.push(unbindTiffSwipe);
        }
      }

      try { await showTiffPage(0); }
      catch (err) { cleanups.forEach(fn => fn()); throw err; }
      return { cleanup: () => cleanups.forEach((fn) => fn()) };
    }

    if (ext === '.psd') {
      ui.status.textContent = uiText('Decodificando Photoshop PSD (ag-psd offline)…');
      const agPsd = await global.FiderVendor.loadAgPsd();
      const psd = agPsd.readPsd(buf, { skipLayerImageData: false, skipCompositeImageData: false });

      const psdUrls = [];
      cleanups.push(() => { psdUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch {} }); });
      function canvasToUrl(cv) {
        return new Promise((resolve) => {
          if (!cv) { resolve(''); return; }
          if (typeof cv.toBlob === 'function') {
            cv.toBlob((blob) => {
              if (blob) {
                const u = URL.createObjectURL(blob);
                psdUrls.push(u);
                resolve(u);
              } else {
                resolve(typeof cv.toDataURL === 'function' ? cv.toDataURL('image/png') : '');
              }
            }, 'image/png');
          } else {
            resolve(typeof cv.toDataURL === 'function' ? cv.toDataURL('image/png') : '');
          }
        });
      }

      let compositeCanvas = psd.canvas || null;
      if (!compositeCanvas && psd.width && psd.height) {
        compositeCanvas = document.createElement('canvas');
        compositeCanvas.width = psd.width;
        compositeCanvas.height = psd.height;
        const c2d = compositeCanvas.getContext('2d');
        const drawLayers = (list) => {
          (list || []).forEach((ly) => {
            if (ly.hidden) return;
            if (ly.children && ly.children.length) {
              drawLayers(ly.children);
            } else if (ly.canvas) {
              c2d.save();
              c2d.globalAlpha = ly.opacity != null ? ly.opacity : 1;
              c2d.drawImage(ly.canvas, ly.left || 0, ly.top || 0);
              c2d.restore();
            }
          });
        };
        drawLayers(psd.children);
      }

      const compUrl = await canvasToUrl(compositeCanvas);
      if (!compUrl) throw new Error(uiText('El PSD no contiene imagen compuesta ni capas renderizables.'));
      ui.img.src = compUrl;
      ui.status.textContent = 'PSD · ' + (psd.width || ui.img.naturalWidth) + ' × ' + (psd.height || ui.img.naturalHeight) + ' px';
      if (ui.applyImgZoom) ui.applyImgZoom();

      // Panel discreto de capas para inspeccionar composición o capas individuales.
      const flatLayers = [];
      function collectLayers(list, depth) {
        (list || []).forEach((ly) => {
          flatLayers.push({ layer: ly, depth });
          if (ly.children && ly.children.length) collectLayers(ly.children, depth + 1);
        });
      }
      collectLayers(psd.children, 0);

      if (flatLayers.length && ui.specialBox) {
        ui.specialBox.classList.remove('hidden');
        ui.specialBox.textContent = '';
        const lBar = el('div', { className: 'v-toolbar' });
        const selLayer = el('select', { className: 'aero-select sm', style: { maxWidth: '280px' }, 'aria-label': uiText('Capas PSD') });
        selLayer.appendChild(el('option', { value: '-1' }, uiText('Vista compuesta (') + flatLayers.length + ' capas)'));
        flatLayers.forEach((item, idx) => {
          const ly = item.layer;
          const prefix = item.depth > 0 ? '  '.repeat(Math.min(3, item.depth)) + '↳ ' : '';
          const vis = ly.hidden ? ' [oculta]' : '';
          selLayer.appendChild(el('option', { value: String(idx) }, prefix + (ly.name || (uiText('Capa ') + (idx + 1))) + vis));
        });
        selLayer.onchange = async () => {
          const idx = Number(selLayer.value);
          if (idx < 0) {
            ui.img.src = compUrl;
            ui.status.textContent = 'PSD compuesto · ' + psd.width + ' × ' + psd.height + ' px';
          } else {
            const ly = flatLayers[idx] && flatLayers[idx].layer;
            const u = ly && ly.canvas ? await canvasToUrl(ly.canvas) : '';
            if (u) {
              ui.img.src = u;
              ui.status.textContent = uiText('Capa: ') + (ly.name || ('#' + (idx + 1))) + ' (' + ly.canvas.width + ' × ' + ly.canvas.height + ' px)';
            } else {
              ui.img.src = compUrl;
              ui.status.textContent = uiText('Capa sin mapa de píxeles propio (mostrando compuesta).');
            }
          }
          if (ui.applyImgZoom) ui.applyImgZoom();
        };
        lBar.append(el('span', { className: 'muted-note' }, uiText('Capas PSD:')), selLayer);
        ui.specialBox.appendChild(lBar);
      }

      return { cleanup: () => cleanups.forEach((fn) => fn()) };
    }

    ui.img.src = archivo.url;
    return { cleanup: () => {} };
  }
  V.decodeSpecialImage = decodeSpecialImage;

  // Helper natural para puente local LibreOffice en PC (.pub/.doc/.ppt/.odt/.odp):
  // si soffice está instalado en PC, renderiza silenciosamente en PDF.js con un toggle discreto
  // "Vista sin formato / extraer texto"; si no está instalado (o en Android), usa el visor offline sin alertas.
  async function openWithNaturalLibreOffice(contenedor, archivo, ctx, renderOfflineFn) {
    let loAvailable = false;
    const isAndroid = !!(global.__FIDER_ENGINE__ && global.__FIDER_ENGINE__.platform === 'android');
    if (!isAndroid && ctx.adapter && typeof ctx.adapter.officeCapabilities === 'function' && typeof ctx.adapter.fetchOfficePdfBuffer === 'function') {
      try {
        const caps = await ctx.adapter.officeCapabilities();
        loAvailable = !!(caps && caps.available);
      } catch {}
    }

    let closed = false;
    let activeHandle = null;

    async function showOffline(canSwitchBackToLO) {
      if (activeHandle && activeHandle.cerrar) { try { activeHandle.cerrar(); } catch {} activeHandle = null; }
      let actionBtn = null;
      if (canSwitchBackToLO) {
        actionBtn = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Vista fiel (LibreOffice)'));
        actionBtn.onclick = () => { showLibreOffice(); };
      }
      activeHandle = await renderOfflineFn(actionBtn);
    }

    async function showLibreOffice() {
      if (activeHandle && activeHandle.cerrar) { try { activeHandle.cerrar(); } catch {} activeHandle = null; }
      const bRaw = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Vista sin formato / extraer texto'));
      bRaw.onclick = () => { showOffline(true); };
      activeHandle = await V.renderPDFViewer(contenedor, archivo, ctx, {
        loadingText: uiText('Preparando vista fiel con LibreOffice local…'),
        badgeText: uiText('LibreOffice local'),
        memKey: 'fider_office_pdf_' + archivo.relPath,
        extraButtons: [bRaw],
        loadBuffer: () => ctx.adapter.fetchOfficePdfBuffer(ctx.root, archivo.relPath),
        fallbackUrl: ctx.adapter.officePdfURL ? ctx.adapter.officePdfURL(ctx.root, archivo.relPath) : archivo.url,
        onError: async (err) => {
          if (!closed) {
            await showOffline(false);
            const VC = global.FiderViewerCommon || null;
            if (VC && typeof VC.showFallbackNotice === 'function') {
              VC.showFallbackNotice(contenedor, {
                title: uiText('LibreOffice local no pudo convertir el archivo'),
                detail: (err && err.message) || uiText('Se abrió en vista previa offline alternativa.')
              });
            }
          }
          return { irA() {}, cerrar() {} };
        }
      });
    }

    if (loAvailable && typeof V.renderPDFViewer === 'function') {
      await showLibreOffice();
    } else {
      await showOffline(false);
    }

    return {
      irA(pos) { if (activeHandle && activeHandle.irA) activeHandle.irA(pos); },
      cerrar() {
        closed = true;
        if (activeHandle && activeHandle.cerrar) { try { activeHandle.cerrar(); } catch {} activeHandle = null; }
      }
    };
  }

  function renderRichDocument(contenedor, doc, extraToolbarBtn) {
    contenedor.textContent = '';
    const page = el('div', { className: 'v-epub-reader', style: { overflowWrap: 'anywhere' } });
    const bar = el('div', { className: 'v-toolbar' });
    if (extraToolbarBtn) bar.appendChild(extraToolbarBtn);
    const fontCtrl = V.createFontScaleControl ? V.createFontScaleControl((pct) => {
      page.style.fontSize = pct === 100 ? '' : (pct + '%');
      tblFits.forEach((c) => { try { c.setUserScale(pct / 100); } catch {} });
    }) : null;
    if (fontCtrl) bar.appendChild(fontCtrl.el);
    if (bar.children.length) contenedor.appendChild(bar);
    const initFont = V.getReaderFontScale ? V.getReaderFontScale() : 100;
    if (initFont !== 100) page.style.fontSize = initFont + '%';
    if (doc.notice) {
      contenedor.appendChild(el('div', { className: 'aero-callout-blue' }, doc.notice));
    }
    const blocks = doc.blocks || [];
    if (!blocks.length && !(doc.tables || []).length && !(doc.images || []).length) {
      page.appendChild(el('p', { className: 'muted-note' }, uiText('No se encontró texto ni imágenes legibles en este documento.')));
    }
    blocks.forEach((b) => {
      if (b.kind === 'h1' || b.kind === 'h2' || b.kind === 'h3' || b.kind === 'h4') {
        page.appendChild(el(b.kind, {}, b.text));
      } else if (b.kind === 'li') {
        page.appendChild(el('div', { className: 'v-md-li', style: b.level ? { paddingLeft: (14 + Math.min(4, b.level) * 14) + 'px' } : undefined }, '• ' + b.text));
      } else {
        page.appendChild(el('p', {}, b.text));
      }
    });
    const tblFits = [];
    (doc.tables || []).forEach((tb) => {
      const wrap = el('div', { className: 'v-table-wrap', style: { flex: 'none', margin: '12px 0', minHeight: '0' } });
      const tbl = el('table', { className: 'v-table' });
      (tb.rows || []).forEach((r, idx) => {
        const tr = el('tr');
        r.forEach((c) => tr.appendChild(el(idx === 0 ? 'th' : 'td', {}, c)));
        tbl.appendChild(tr);
      });
      wrap.appendChild(tbl);
      page.appendChild(wrap);
      if (V.attachTableAutoFit) tblFits.push(V.attachTableAutoFit(wrap, { minScale: 0.58 }));
    });
    (doc.images || []).forEach((im) => {
      page.appendChild(el('img', { src: im.dataUri, alt: im.name || uiText('Imagen incrustada'), style: { maxWidth: '100%', height: 'auto' } }));
    });
    contenedor.appendChild(page);
    const unbindFit = V.observeAutoFit ? V.observeAutoFit(page, () => {
      tblFits.forEach((c) => { try { c.refit(); } catch {} });
    }) : () => {};
    const pinch = V.attachPinchZoom ? V.attachPinchZoom(page, page, {
      minScale: 0.8,
      maxScale: 2.2,
      disableDoubleTap: true,
      getScale: () => (V.getReaderFontScale ? V.getReaderFontScale() / 100 : 1),
      onLiveScale: (s) => {
        const pct = Math.max(80, Math.min(220, Math.round(s * 100)));
        page.style.fontSize = pct === 100 ? '' : (pct + '%');
        tblFits.forEach((c) => { try { c.setUserScale(s); } catch {} });
      },
      onCommit: (s) => {
        const pct = V.setReaderFontScale ? V.setReaderFontScale(Math.round(s * 100)) : Math.round(s * 100);
        page.style.fontSize = pct === 100 ? '' : (pct + '%');
        tblFits.forEach((c) => { try { c.setUserScale(pct / 100); } catch {} });
      }
    }) : { destroy() {} };
    return {
      irA() {},
      cerrar() {
        unbindFit();
        pinch.destroy();
        if (fontCtrl) fontCtrl.destroy();
        tblFits.forEach((c) => { try { c.destroy(); } catch {} });
      }
    };
  }
  V.renderRichDocument = renderRichDocument;

  // 1. LIBREOFFICE WRITER (.odt) — natural PC bridge + offline Go parser
  register({
    id: 'odt',
    nombre: 'OpenDocument (.odt)',
    extensiones: ['.odt'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      return openWithNaturalLibreOffice(contenedor, archivo, ctx, async (backBtn) => {
        contenedor.textContent = uiText('Leyendo documento OpenDocument (.odt)…');
        const doc = await ctx.adapter.readODT(ctx.root, archivo.relPath);
        return renderRichDocument(contenedor, doc, backBtn);
      });
    }
  });

  // 2. LIBREOFFICE IMPRESS (.odp) — natural PC bridge + modo presentación / notas / tablas offline
  register({
    id: 'odp',
    nombre: uiText('Presentación (.odp)'),
    extensiones: ['.odp'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      const VC = global.FiderViewerCommon || null;
      return openWithNaturalLibreOffice(contenedor, archivo, ctx, async (backBtn) => {
        contenedor.textContent = uiText('Leyendo presentación OpenDocument (.odp)…');
        const pres = await ctx.adapter.readODP(ctx.root, archivo.relPath);
        contenedor.textContent = '';
        const slideCount = Math.max(0, (pres.slides || []).length);
        const stateKey = 'fider_odp_state_' + (archivo.relPath || archivo.name || '');
        const saved = (VC && VC.ViewerState) ? VC.ViewerState.load(stateKey, {}) : {};
        let idx = slideCount > 0 ? Math.max(0, Math.min(slideCount - 1, Number(saved.slideIndex) || 0)) : 0;
        let showNotes = !!saved.showNotes;
        const slideAR = (pres.aspectRatio && pres.aspectRatio > 0.35 && pres.aspectRatio < 3.5) ? pres.aspectRatio : (16 / 9);

        const bar = el('div', { className: 'v-toolbar' });
        const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('‹ Anterior'));
        const jumpInp = el('input', { className: 'aero-input v-pptx-slide-input', type: 'number', min: '1', max: String(Math.max(1, slideCount)), value: String(idx + 1), 'aria-label': uiText('Ir a diapositiva') });
        const lbl = el('span', { className: 'muted-note' }, '/ ' + slideCount);
        const bNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Siguiente ›'));
        const bNotes = el('button', { className: 'pill-btn sm ' + (showNotes ? 'blue' : 'silver'), type: 'button' }, uiText('Notas'));
        const bPresent = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('▶ Presentar'));
        bar.append(bPrev, jumpInp, lbl, bNext, bNotes, bPresent);
        if (backBtn) bar.appendChild(backBtn);

        const stageWrap = el('div', { className: 'v-pptx-wrap' });
        const stage = el('div', { className: 'v-pptx-stage' });
        stage.style.aspectRatio = slideAR.toFixed(4);
        stageWrap.appendChild(stage);
        const floatPill = V.createFloatingIndicator ? V.createFloatingIndicator(contenedor) : { show() {}, destroy() {} };
        const notesPanel = el('div', { className: 'v-pptx-notes' + (showNotes ? '' : ' hidden') });
        const notesBody = el('div', { className: 'v-pptx-notes-body' });
        notesPanel.append(el('strong', {}, uiText('Notas del presentador')), notesBody);
        const thumbs = el('div', { className: 'v-pptx-thumbs' });
        contenedor.append(bar, stageWrap, notesPanel, thumbs);

        let presCtrl = null;
        function renderSlideInto(targetEl, slideObj, widthHint) {
          targetEl.textContent = '';
          if (!slideObj) return;
          const scaleFactor = Math.max(0.45, Math.min(1.2, (widthHint || 960) / 960));
          (slideObj.placedImages || []).forEach((im) => {
            const img = el('img', { src: im.dataUri, alt: im.name, className: 'v-pptx-img' });
            if (im.wPercent > 0 && im.hPercent > 0) {
              Object.assign(img.style, { position: 'absolute', left: im.xPercent + '%', top: im.yPercent + '%', width: im.wPercent + '%', height: im.hPercent + '%' });
            }
            targetEl.appendChild(img);
          });
          (slideObj.boxes || []).forEach((bx) => {
            const box = el('div', { className: 'v-pptx-box' }, bx.text);
            if (bx.wPercent > 0) {
              Object.assign(box.style, { position: 'absolute', left: bx.xPercent + '%', top: bx.yPercent + '%', width: bx.wPercent + '%', minHeight: bx.hPercent + '%' });
            }
            if (bx.fontPt) box.style.fontSize = Math.max(10, Math.round(bx.fontPt * 1.15 * scaleFactor)) + 'px';
            targetEl.appendChild(box);
          });
          (slideObj.tables || []).forEach((tb) => {
            const table = el('table', { className: 'v-table', style: { position: 'relative', zIndex: '2', margin: '12px auto', width: '90%', background: 'rgba(255,255,255,0.94)' } });
            (tb.rows || []).forEach((r, rIdx) => {
              const tr = el('tr');
              r.forEach((c) => tr.appendChild(el(rIdx === 0 ? 'th' : 'td', {}, c)));
              table.appendChild(tr);
            });
            targetEl.appendChild(table);
          });
        }

        function fitOdpStage() {
          const pad = (stageWrap.clientWidth || 0) <= 560 ? 0 : 12;
          const rect = V.computeContainRect
            ? V.computeContainRect(Math.max(0, (stageWrap.clientWidth || 0) - pad), Math.max(0, (stageWrap.clientHeight || 0) - pad), slideAR)
            : { width: 0, height: 0 };
          if (rect.width > 0 && rect.height > 0) {
            stage.style.width = rect.width + 'px';
            stage.style.height = rect.height + 'px';
          }
        }

        function draw() {
          fitOdpStage();
          const s = pres.slides[idx];
          jumpInp.value = String(idx + 1);
          floatPill.show((idx + 1) + ' / ' + slideCount);
          bPrev.disabled = idx <= 0;
          bNext.disabled = idx >= slideCount - 1;
          const noteVal = (s && s.notes) || '';
          bNotes.textContent = noteVal ? uiText('Notas ●') : uiText('Notas');
          notesBody.textContent = noteVal || uiText('Esta diapositiva no tiene notas del presentador.');
          thumbs.textContent = '';
          (pres.slides || []).forEach((_, i) => {
            const b = el('button', { className: 'v-pptx-thumb' + (i === idx ? ' active' : ''), type: 'button' }, String(i + 1));
            b.onclick = () => { idx = i; draw(); };
            thumbs.appendChild(b);
          });
          renderSlideInto(stage, s, parseFloat(stage.style.width) || stage.clientWidth || 960);
          if (presCtrl && presCtrl.isOpen()) {
            const ps = presCtrl.getStage();
            if (ps) {
              ps.textContent = '';
              const pSlide = el('div', { className: 'v-pptx-stage', style: { width: '92%', maxHeight: '92%', aspectRatio: slideAR.toFixed(4) } });
              renderSlideInto(pSlide, s, ps.clientWidth || 1024);
              ps.appendChild(pSlide);
            }
            presCtrl.update(idx, slideCount, noteVal);
          }
          if (VC && VC.ViewerState) VC.ViewerState.save(stateKey, { slideIndex: idx, showNotes });
        }

        function goTo(n) {
          if (!slideCount) return;
          idx = Math.max(0, Math.min(slideCount - 1, n));
          draw();
        }

        bPrev.onclick = () => goTo(idx - 1);
        bNext.onclick = () => goTo(idx + 1);
        jumpInp.onchange = () => goTo((parseInt(jumpInp.value, 10) || 1) - 1);
        bNotes.onclick = () => {
          showNotes = !showNotes;
          notesPanel.classList.toggle('hidden', !showNotes);
          bNotes.classList.toggle('blue', showNotes);
          bNotes.classList.toggle('silver', !showNotes);
          if (VC && VC.ViewerState) VC.ViewerState.save(stateKey, { slideIndex: idx, showNotes });
        };
        bPresent.onclick = () => {
          if (!VC || typeof VC.createPresentationController !== 'function') return;
          if (!presCtrl) {
            presCtrl = VC.createPresentationController({
              title: archivo.name || uiText('Presentación ODP'),
              onNavigate: (n) => goTo(n),
              onClose: () => draw()
            });
          }
          presCtrl.open(idx, slideCount, (pres.slides[idx] && pres.slides[idx].notes) || '');
          draw();
        };

        const odpPinch = V.attachPinchZoom ? V.attachPinchZoom(stageWrap, stage, { minScale: 1, maxScale: 3.2, doubleTapScale: 1.9 }) : { destroy() {} };
        const unbindOdpFit = V.observeAutoFit ? V.observeAutoFit(stageWrap, () => draw()) : () => {};
        const unbindSwipe = V.attachSwipe ? V.attachSwipe(stageWrap, () => {
          if (idx < slideCount - 1) { goTo(idx + 1); return true; }
          return false;
        }, () => {
          if (idx > 0) { goTo(idx - 1); return true; }
          return false;
        }) : null;
        const keyHandler = (ev) => {
          if (presCtrl && presCtrl.isOpen()) return;
          const tag = (ev.target && ev.target.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea') return;
          if (ev.key === 'ArrowRight' || ev.key === ' ') { ev.preventDefault(); goTo(idx + 1); }
          else if (ev.key === 'ArrowLeft') { ev.preventDefault(); goTo(idx - 1); }
        };
        document.addEventListener('keydown', keyHandler);
        draw();
        return {
          irA(pos) { if (String(pos).startsWith('slide=')) goTo(Number(String(pos).slice(6)) || 0); },
          cerrar() {
            if (presCtrl) { try { presCtrl.close(); } catch {} presCtrl = null; }
            odpPinch.destroy();
            floatPill.destroy();
            unbindOdpFit();
            if (unbindSwipe) unbindSwipe();
            document.removeEventListener('keydown', keyHandler);
          }
        };
      });
    }
  });

  // 3. RICH TEXT FORMAT (.rtf) — puente LibreOffice PC + parser Go enriquecido
  register({
    id: 'rtf',
    nombre: uiText('Documento RTF (.rtf)'),
    extensiones: ['.rtf'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      return openWithNaturalLibreOffice(contenedor, archivo, ctx, async (backBtn) => {
        contenedor.textContent = uiText('Leyendo archivo RTF…');
        const doc = await ctx.adapter.readRTF(ctx.root, archivo.relPath);
        return renderRichDocument(contenedor, doc, backBtn);
      });
    }
  });

  // 3b. XPS / OXPS (.xps, .oxps) — stdlib puro Go
  register({
    id: 'xps',
    nombre: uiText('Documento XPS / OXPS'),
    extensiones: ['.xps', '.oxps'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = uiText('Extrayendo contenido XPS/OXPS offline…');
      const doc = await ctx.adapter.readXPS(ctx.root, archivo.relPath);
      const VC = global.FiderViewerCommon || null;
      let extBtn = null;
      if (VC && VC.canOpenExternal && VC.canOpenExternal(ctx, archivo)) {
        extBtn = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Abrir externamente'));
        extBtn.onclick = () => VC.openExternalAction(ctx, archivo);
      }
      return renderRichDocument(contenedor, doc, extBtn);
    }
  });

  // 4. BINARIOS LEGADOS OLE2 (.pub Publisher, .doc) — natural PC bridge + offline Go extractor
  register({
    id: 'legacy-office',
    nombre: uiText('Documento legado (.pub/.doc)'),
    extensiones: ['.pub', '.doc'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      return openWithNaturalLibreOffice(contenedor, archivo, ctx, async (backBtn) => {
        contenedor.textContent = uiText('Extrayendo vista previa del archivo binario legado…');
        const doc = await ctx.adapter.readLegacyDoc(ctx.root, archivo.relPath);
        return renderRichDocument(contenedor, doc, backBtn);
      });
    }
  });

  // 5. DIFF / PATCH ESTRUCTURADO (.diff, .patch): archivos, hunks, números de línea y lado a lado
  register({
    id: 'diff',
    nombre: 'Diff / Patch',
    extensiones: ['.diff', '.patch'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = uiText('Cargando diferencias…');
      const raw = await ctx.adapter.readText(ctx.root, archivo.relPath);
      contenedor.textContent = '';
      const VC = global.FiderViewerCommon || null;
      const files = (VC && typeof VC.parseUnifiedDiff === 'function') ? VC.parseUnifiedDiff(raw) : [];
      let userToggledWrap = false;
      let wrapLines = !!(global.innerWidth && global.innerWidth <= 760);
      let sideBySide = false;

      const bar = el('div', { className: 'v-toolbar' });
      const fileSel = el('select', { className: 'aero-select sm', 'aria-label': uiText('Saltar a archivo modificado'), style: { maxWidth: '240px' } });
      files.forEach((f, i) => fileSel.appendChild(el('option', { value: String(i) }, f.header + ' (+' + f.added + ' −' + f.deleted + ')')));
      const btnMode = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Lado a lado'));
      const btnWrap = el('button', { className: 'pill-btn silver sm', type: 'button' }, wrapLines ? uiText('Ajuste: Sí') : uiText('Ajuste: No'));
      if (files.length) bar.append(fileSel, btnMode);
      bar.appendChild(btnWrap);

      const box = el('div', { className: 'v-diff-box' + (wrapLines ? ' v-wrap-on' : ' v-wrap-off') });
      const diffFontCtrl = V.createFontScaleControl ? V.createFontScaleControl((pct) => {
        box.style.fontSize = pct === 100 ? '' : (Math.round(12.5 * (pct / 100)) + 'px');
      }) : null;
      if (diffFontCtrl) bar.appendChild(diffFontCtrl.el);
      const diffInitFont = V.getReaderFontScale ? V.getReaderFontScale() : 100;
      if (diffInitFont !== 100) box.style.fontSize = Math.round(12.5 * (diffInitFont / 100)) + 'px';
      const fileSections = [];

      function renderDiff() {
        box.textContent = '';
        fileSections.length = 0;
        if (!files.length) {
          String(raw || '').replace(/\r\n/g, '\n').split('\n').forEach((ln) => {
            const cls = ln.startsWith('+') && !ln.startsWith('+++') ? 'v-diff-add' : (ln.startsWith('-') && !ln.startsWith('---') ? 'v-diff-del' : 'v-diff-eq');
            box.appendChild(el('div', { className: cls }, ln || ' '));
          });
          return;
        }
        files.forEach((f, fIdx) => {
          const det = el('details', { className: 'v-diff-file' });
          det.open = files.length <= 8 || fIdx === 0;
          const sum = el('summary', { className: 'v-diff-file-head' });
          sum.append(el('strong', {}, f.header), el('span', { className: 'v-diff-stat-add' }, ' +' + f.added), el('span', { className: 'v-diff-stat-del' }, ' −' + f.deleted));
          det.appendChild(sum);
          f.hunks.forEach((hk) => {
            det.appendChild(el('div', { className: 'v-diff-hunk' }, hk.header));
            if (sideBySide) {
              const tbl = el('table', { className: 'v-diff-sbs' });
              const lines = hk.lines;
              let i = 0;
              while (i < lines.length) {
                const ln = lines[i];
                const tr = el('tr');
                if (ln.kind === 'del' && lines[i + 1] && lines[i + 1].kind === 'add') {
                  const nx = lines[i + 1];
                  tr.append(
                    el('td', { className: 'v-diff-ln' }, String(ln.oldNum)),
                    el('td', { className: 'v-diff-del' }, ln.text || ' '),
                    el('td', { className: 'v-diff-ln' }, String(nx.newNum)),
                    el('td', { className: 'v-diff-add' }, nx.text || ' ')
                  );
                  i += 2;
                } else if (ln.kind === 'del') {
                  tr.append(el('td', { className: 'v-diff-ln' }, String(ln.oldNum)), el('td', { className: 'v-diff-del' }, ln.text || ' '), el('td', { className: 'v-diff-ln' }, ''), el('td', { className: 'v-diff-eq' }, ''));
                  i++;
                } else if (ln.kind === 'add') {
                  tr.append(el('td', { className: 'v-diff-ln' }, ''), el('td', { className: 'v-diff-eq' }, ''), el('td', { className: 'v-diff-ln' }, String(ln.newNum)), el('td', { className: 'v-diff-add' }, ln.text || ' '));
                  i++;
                } else {
                  tr.append(el('td', { className: 'v-diff-ln' }, String(ln.oldNum)), el('td', { className: 'v-diff-eq' }, ln.text || ' '), el('td', { className: 'v-diff-ln' }, String(ln.newNum)), el('td', { className: 'v-diff-eq' }, ln.text || ' '));
                  i++;
                }
                tbl.appendChild(tr);
              }
              det.appendChild(tbl);
            } else {
              hk.lines.forEach((ln) => {
                const cls = ln.kind === 'add' ? 'v-diff-add' : (ln.kind === 'del' ? 'v-diff-del' : 'v-diff-eq');
                const row = el('div', { className: 'v-diff-line ' + cls });
                row.append(
                  el('span', { className: 'v-diff-ln' }, String(ln.oldNum)),
                  el('span', { className: 'v-diff-ln' }, String(ln.newNum)),
                  el('span', { className: 'v-diff-txt' }, (ln.kind === 'add' ? '+' : (ln.kind === 'del' ? '-' : ' ')) + ln.text)
                );
                det.appendChild(row);
              });
            }
          });
          box.appendChild(det);
          fileSections.push(det);
        });
      }

      fileSel.onchange = () => {
        const target = fileSections[Number(fileSel.value) || 0];
        if (target) { target.open = true; target.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      };
      btnMode.onclick = () => {
        sideBySide = !sideBySide;
        btnMode.textContent = sideBySide ? uiText('Unificado') : uiText('Lado a lado');
        btnMode.classList.toggle('blue', sideBySide);
        btnMode.classList.toggle('silver', !sideBySide);
        renderDiff();
      };
      function applyDiffWrap() {
        box.classList.toggle('v-wrap-on', wrapLines);
        box.classList.toggle('v-wrap-off', !wrapLines);
        btnWrap.textContent = wrapLines ? uiText('Ajuste: Sí') : uiText('Ajuste: No');
      }
      btnWrap.onclick = () => { userToggledWrap = true; wrapLines = !wrapLines; applyDiffWrap(); };
      contenedor.append(bar, box);
      renderDiff();
      const unbindDiffFit = V.observeAutoFit ? V.observeAutoFit(box, ({ width }) => {
        if (!userToggledWrap) { wrapLines = width <= 760; applyDiffWrap(); }
      }) : () => {};
      const diffPinch = V.attachPinchZoom ? V.attachPinchZoom(box, box, {
        minScale: 0.8, maxScale: 2.2, disableDoubleTap: true,
        getScale: () => (V.getReaderFontScale ? V.getReaderFontScale() / 100 : 1),
        onLiveScale: (s) => { box.style.fontSize = Math.abs(s - 1) <= 0.03 ? '' : Math.round(12.5 * s) + 'px'; },
        onCommit: (s) => {
          const pct = V.setReaderFontScale ? V.setReaderFontScale(Math.round(s * 100)) : Math.round(s * 100);
          box.style.fontSize = pct === 100 ? '' : Math.round(12.5 * (pct / 100)) + 'px';
        }
      }) : { destroy() {} };
      return { irA() {}, cerrar() { unbindDiffFit(); diffPinch.destroy(); if (diffFontCtrl) diffFontCtrl.destroy(); } };
    }
  });

  // 6. JUPYTER NOTEBOOK (.ipynb) — Markdown completo, código resaltado, SVG sandbox e índice de celdas
  register({
    id: 'notebook',
    nombre: 'Jupyter Notebook (.ipynb)',
    extensiones: ['.ipynb'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = uiText('Leyendo notebook…');
      const raw = await ctx.adapter.readText(ctx.root, archivo.relPath);
      let nb;
      try { nb = JSON.parse(raw); } catch (err) {
        contenedor.textContent = '';
        const VC = global.FiderViewerCommon || null;
        if (VC && typeof VC.showFallbackNotice === 'function') {
          VC.showFallbackNotice(contenedor, { title: uiText('Notebook JSON inválido'), detail: err.message, variant: 'error' });
        } else {
          contenedor.textContent = uiText('Error JSON: ') + err.message;
        }
        return { irA() {}, cerrar() {} };
      }
      contenedor.textContent = '';
      const cells = Array.isArray(nb.cells) ? nb.cells : [];
      const lang = (nb.metadata && nb.metadata.kernelspec && nb.metadata.kernelspec.display_name) || 'Notebook';
      const bar = el('div', { className: 'v-toolbar' });
      const cellSel = el('select', { className: 'aero-select sm', 'aria-label': uiText('Saltar a celda'), style: { maxWidth: '260px' } });
      cells.forEach((c, i) => {
        const src = Array.isArray(c.source) ? c.source.join('') : String(c.source || '');
        const first = (src.split('\n').find((l) => l.trim()) || '').trim().slice(0, 36);
        cellSel.appendChild(el('option', { value: String(i) }, '[' + (i + 1) + '] ' + (c.cell_type === 'markdown' ? 'MD: ' : 'Code: ') + first));
      });
      const wrap = el('div', { className: 'v-text-pane', style: { background: 'transparent', border: 'none', padding: '0' } });
      const nbFontCtrl = V.createFontScaleControl ? V.createFontScaleControl((pct) => {
        wrap.style.fontSize = pct === 100 ? '' : (pct + '%');
      }) : null;
      bar.append(el('span', { className: 'muted-note' }, lang + ' · ' + cells.length + ' celda(s)'), cellSel);
      if (nbFontCtrl) bar.appendChild(nbFontCtrl.el);
      const nbInitFont = V.getReaderFontScale ? V.getReaderFontScale() : 100;
      if (nbInitFont !== 100) wrap.style.fontSize = nbInitFont + '%';
      const cardNodes = [];

      cells.forEach((cell, idx) => {
        const card = el('div', { className: 'v-nb-cell' });
        const src = Array.isArray(cell.source) ? cell.source.join('') : String(cell.source || '');
        if (cell.cell_type === 'markdown') {
          card.appendChild(el('div', { className: 'v-nb-badge' }, 'Markdown [' + (idx + 1) + ']'));
          if (typeof V.renderSafeMarkdown === 'function') {
            V.renderSafeMarkdown(card, src);
          } else {
            card.appendChild(el('p', {}, src));
          }
        } else {
          const ec = cell.execution_count != null ? cell.execution_count : ' ';
          card.appendChild(el('div', { className: 'v-nb-badge' }, 'In [' + ec + ']:'));
          card.appendChild(typeof V.renderHighlightedCode === 'function' ? V.renderHighlightedCode(src) : el('pre', { className: 'v-pre', style: { minHeight: '0' } }, src));
          (cell.outputs || []).forEach((out) => {
            if (out.output_type === 'stream') {
              const txt = Array.isArray(out.text) ? out.text.join('') : String(out.text || '');
              card.appendChild(el('pre', { className: 'v-pre', style: { minHeight: '0', marginTop: '6px', background: '#f1f6fa' } }, txt));
            } else if (out.output_type === 'error') {
              const tb = Array.isArray(out.traceback) ? out.traceback.join('\n').replace(/\x1b\[[0-9;]*m/g, '') : String(out.evalue || 'Error');
              card.appendChild(el('pre', { className: 'aero-callout-red', style: { marginTop: '6px', whiteSpace: 'pre-wrap' } }, tb));
            } else if (out.data) {
              if (out.data['image/png']) {
                const b64 = Array.isArray(out.data['image/png']) ? out.data['image/png'].join('') : out.data['image/png'];
                card.appendChild(el('img', { src: 'data:image/png;base64,' + b64.trim(), className: 'v-image-preview', style: { marginTop: '8px' } }));
              } else if (out.data['image/jpeg']) {
                const b64 = Array.isArray(out.data['image/jpeg']) ? out.data['image/jpeg'].join('') : out.data['image/jpeg'];
                card.appendChild(el('img', { src: 'data:image/jpeg;base64,' + b64.trim(), className: 'v-image-preview', style: { marginTop: '8px' } }));
              } else if (out.data['image/svg+xml']) {
                const svg = Array.isArray(out.data['image/svg+xml']) ? out.data['image/svg+xml'].join('') : String(out.data['image/svg+xml']);
                const safeSrc = V.buildResponsiveIframeSrcdoc ? V.buildResponsiveIframeSrcdoc(svg, { isSvg: true }) : svg;
                card.appendChild(el('iframe', { sandbox: '', credentialless: '', srcdoc: safeSrc, title: uiText('Gráfico SVG aislado'), style: { width: '100%', height: '240px', border: '1px solid #cde2f3', borderRadius: '6px', marginTop: '8px', background: '#fff' } }));
              } else if (out.data['text/html']) {
                const html = Array.isArray(out.data['text/html']) ? out.data['text/html'].join('') : String(out.data['text/html']);
                const safeSrc = V.buildResponsiveIframeSrcdoc ? V.buildResponsiveIframeSrcdoc(html, { compact: true }) : html;
                card.appendChild(el('iframe', { sandbox: '', credentialless: '', srcdoc: safeSrc, title: uiText('Salida HTML aislada'), style: { width: '100%', height: '240px', border: '1px solid #cde2f3', borderRadius: '6px', marginTop: '8px', background: '#fff' } }));
              } else if (out.data['application/json']) {
                card.appendChild(el('pre', { className: 'v-pre', style: { minHeight: '0', marginTop: '6px', background: '#f1f6fa' } }, JSON.stringify(out.data['application/json'], null, 2)));
              } else if (out.data['text/plain']) {
                const txt = Array.isArray(out.data['text/plain']) ? out.data['text/plain'].join('') : String(out.data['text/plain']);
                card.appendChild(el('pre', { className: 'v-pre', style: { minHeight: '0', marginTop: '6px', background: '#f1f6fa' } }, txt));
              }
            }
          });
        }
        wrap.appendChild(card);
        cardNodes.push(card);
      });
      cellSel.onchange = () => {
        const target = cardNodes[Number(cellSel.value) || 0];
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
      contenedor.append(bar, wrap);
      const unbindNbFit = V.observeAutoFit ? V.observeAutoFit(wrap, ({ width }) => {
        wrap.classList.toggle('v-wrap-on', width <= 760);
        wrap.classList.toggle('v-wrap-off', width > 760);
      }) : () => {};
      const nbPinch = V.attachPinchZoom ? V.attachPinchZoom(wrap, wrap, {
        minScale: 0.8, maxScale: 2.2, disableDoubleTap: true,
        getScale: () => (V.getReaderFontScale ? V.getReaderFontScale() / 100 : 1),
        onLiveScale: (s) => { wrap.style.fontSize = Math.abs(s - 1) <= 0.03 ? '' : Math.round(100 * s) + '%'; },
        onCommit: (s) => {
          const pct = V.setReaderFontScale ? V.setReaderFontScale(Math.round(s * 100)) : Math.round(s * 100);
          wrap.style.fontSize = pct === 100 ? '' : (pct + '%');
        }
      }) : { destroy() {} };
      return { irA() {}, cerrar() { unbindNbFit(); nbPinch.destroy(); if (nbFontCtrl) nbFontCtrl.destroy(); } };
    }
  });

  // 7. MODELOS 3D INTERACTIVOS (.glb, .gltf, .stl, .obj) — Canvas 2D software renderer cero-CDN
  function normalizeMesh(verts, faces) {
    if (!verts.length) return { verts: [], faces: [] };
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const v of verts) {
      if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
      if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
      if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
    }
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;
    const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;
    const scale = 1.6 / span;
    return {
      verts: verts.map((v) => [(v[0] - cx) * scale, (v[1] - cy) * scale, (v[2] - cz) * scale]),
      faces
    };
  }

  function parseOBJ(text) {
    const verts = [], faces = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith('v ')) {
        const p = line.split(/\s+/);
        verts.push([Number(p[1]) || 0, Number(p[2]) || 0, Number(p[3]) || 0]);
      } else if (line.startsWith('f ')) {
        const p = line.split(/\s+/).slice(1).map((tok) => {
          const idx = parseInt(tok.split('/')[0], 10);
          return idx < 0 ? verts.length + idx : idx - 1;
        });
        for (let i = 1; i + 1 < p.length; i++) faces.push([p[0], p[i], p[i + 1]]);
      }
    }
    return normalizeMesh(verts, faces);
  }

  function parseSTL(buf) {
    const dv = new DataView(buf);
    const verts = [], faces = [];
    const triCount = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
    if (84 + triCount * 50 === buf.byteLength && triCount > 0 && triCount <= 300000) {
      let off = 84;
      for (let i = 0; i < triCount; i++) {
        off += 12;
        const base = verts.length;
        for (let k = 0; k < 3; k++) {
          verts.push([dv.getFloat32(off, true), dv.getFloat32(off + 4, true), dv.getFloat32(off + 8, true)]);
          off += 12;
        }
        faces.push([base, base + 1, base + 2]);
        off += 2;
      }
      return normalizeMesh(verts, faces);
    }
    const text = new TextDecoder().decode(buf);
    const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      verts.push([Number(m[1]), Number(m[2]), Number(m[3])]);
      if (verts.length % 3 === 0) {
        const b = verts.length - 3;
        faces.push([b, b + 1, b + 2]);
      }
    }
    return normalizeMesh(verts, faces);
  }

  function parseGLTFOrGLB(buf, isGLB) {
    let jsonObj, binChunk = null;
    if (isGLB) {
      const dv = new DataView(buf);
      if (buf.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error(uiText('Archivo GLB inválido'));
      let off = 12;
      while (off + 8 <= buf.byteLength) {
        const len = dv.getUint32(off, true);
        const type = dv.getUint32(off + 4, true);
        off += 8;
        if (type === 0x4e4f534a) jsonObj = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, off, len)));
        else if (type === 0x004e4942) binChunk = new Uint8Array(buf, off, len);
        off += len;
      }
    } else {
      jsonObj = JSON.parse(new TextDecoder().decode(buf));
    }
    if (!jsonObj) throw new Error('JSON glTF no encontrado');
    const verts = [], faces = [];
    const accessors = jsonObj.accessors || [];
    const views = jsonObj.bufferViews || [];
    const getBuffer = (bv) => {
      if (binChunk) return binChunk.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      const bSpec = (jsonObj.buffers || [])[bv.buffer || 0];
      if (bSpec && bSpec.uri && bSpec.uri.startsWith('data:')) {
        const raw = atob(bSpec.uri.split(',')[1] || '');
        const arr = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
        return arr.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      }
      return null;
    };
    for (const msh of (jsonObj.meshes || [])) {
      for (const prim of (msh.primitives || [])) {
        const posAcc = accessors[prim.attributes && prim.attributes.POSITION];
        if (!posAcc) continue;
        const posBuf = getBuffer(views[posAcc.bufferView]);
        if (!posBuf) continue;
        const dv = new DataView(posBuf.buffer, posBuf.byteOffset + (posAcc.byteOffset || 0));
        const stride = (views[posAcc.bufferView].byteStride) || 12;
        const base = verts.length;
        for (let i = 0; i < posAcc.count; i++) {
          const o = i * stride;
          verts.push([dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)]);
        }
        if (prim.indices != null) {
          const idxAcc = accessors[prim.indices];
          const idxBuf = getBuffer(views[idxAcc.bufferView]);
          if (idxBuf) {
            const idv = new DataView(idxBuf.buffer, idxBuf.byteOffset + (idxAcc.byteOffset || 0));
            const readIdx = (k) => idxAcc.componentType === 5125 ? idv.getUint32(k * 4, true) : (idxAcc.componentType === 5123 ? idv.getUint16(k * 2, true) : idv.getUint8(k));
            for (let i = 0; i + 2 < idxAcc.count; i += 3) {
              faces.push([base + readIdx(i), base + readIdx(i + 1), base + readIdx(i + 2)]);
            }
          }
        } else {
          for (let i = 0; i + 2 < posAcc.count; i += 3) faces.push([base + i, base + i + 1, base + i + 2]);
        }
      }
    }
    return normalizeMesh(verts, faces);
  }

  function hasWebGLSupport() {
    try {
      const testCanvas = document.createElement('canvas');
      return !!(testCanvas.getContext('webgl2') || testCanvas.getContext('webgl') || testCanvas.getContext('experimental-webgl'));
    } catch {
      return false;
    }
  }

  async function openModel3DWebGL(contenedor, buf, ext) {
    const THREE = await global.FiderVendor.loadThreeJS();
    contenedor.textContent = '';

    let wireframe = false;
    let shadowsOn = true;
    let autoSpin = false;
    let destroyed = false;
    let rafId = 0;

    const bar = el('div', { className: 'v-toolbar' });
    const bWire = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Malla'));
    const bShadow = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Sombras'));
    const bSpin = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Auto-girar'));
    const bReset = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Restablecer'));
    const stats = el('span', { className: 'muted-note' }, uiText('WebGL PBR (Three.js offline) · Arrastrá para orbitar'));
    bar.append(bWire, bShadow, bSpin, bReset, stats);

    const host = el('div', {
      className: 'v-3d-canvas',
      style: { flex: '1 1 auto', width: '100%', height: '100%', minHeight: '220px', position: 'relative', overflow: 'hidden', borderRadius: '0', background: 'radial-gradient(ellipse at 50% 40%, #315e73, #092637)' }
    });
    contenedor.append(bar, host);

    const w0 = Math.max(320, host.clientWidth || 720);
    const h0 = Math.max(300, host.clientHeight || 480);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
    renderer.setPixelRatio(Math.min(2, global.devicePixelRatio || 1));
    renderer.setSize(w0, h0);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if (THREE.sRGBEncoding) renderer.outputEncoding = THREE.sRGBEncoding;
    if (THREE.ACESFilmicToneMapping) {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.1;
    }
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, w0 / h0, 0.01, 1000);

    // Iluminación PBR de estudio (hemisferio + luz clave con sombra + luz de relleno)
    const hemi = new THREE.HemisphereLight(0xf5fbff, 0x7c97ad, 0.95);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(4, 7, 5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x88cfff, 0.55);
    rimLight.position.set(-5, 3, -4);
    scene.add(rimLight);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.ShadowMaterial({ opacity: 0.18 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const grid = new THREE.GridHelper(10, 20, 0x7aa7c7, 0xc3dceb);
    grid.material.opacity = 0.45;
    grid.material.transparent = true;
    scene.add(grid);

    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;

    let rootObj = null;
    if (ext === '.glb' || ext === '.gltf') {
      const loader = new THREE.GLTFLoader();
      const gltf = await new Promise((resolve, reject) => {
        loader.parse(ext === '.glb' ? buf : new TextDecoder().decode(buf), '', resolve, reject);
      });
      rootObj = gltf.scene || (gltf.scenes && gltf.scenes[0]) || new THREE.Group();
    } else if (ext === '.stl') {
      const loader = new THREE.STLLoader();
      const geom = loader.parse(buf);
      geom.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ color: 0x3b95d6, metalness: 0.25, roughness: 0.45 });
      rootObj = new THREE.Mesh(geom, mat);
    } else if (ext === '.obj') {
      const loader = new THREE.OBJLoader();
      rootObj = loader.parse(new TextDecoder().decode(buf));
    } else {
      throw new Error(uiText('Formato 3D no reconocido: ') + ext);
    }

    let meshCount = 0;
    let triCount = 0;
    const materials = [];
    rootObj.traverse((node) => {
      if (!node.isMesh) return;
      meshCount++;
      node.castShadow = true;
      node.receiveShadow = true;
      if (node.geometry) {
        if (!node.geometry.attributes.normal) node.geometry.computeVertexNormals();
        if (node.geometry.index) triCount += Math.floor(node.geometry.index.count / 3);
        else if (node.geometry.attributes.position) triCount += Math.floor(node.geometry.attributes.position.count / 3);
      }
      if (!node.material || (ext === '.obj' && !node.material.name && !node.material.map && !node.geometry?.attributes?.color && !Array.isArray(node.material))) {
        node.material?.dispose?.();
        node.material = new THREE.MeshStandardMaterial({ color: 0x287eac, metalness: 0.12, roughness: 0.6 });
      }
      const list = Array.isArray(node.material) ? node.material : [node.material];
      list.forEach((m) => materials.push(m));
    });

    // Normalizar tamaño y centrar sobre el plano Y=0
    const box = new THREE.Box3().setFromObject(rootObj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const normScale = 2.6 / maxDim;
    rootObj.scale.multiplyScalar(normScale);
    rootObj.position.set(-center.x * normScale, -box.min.y * normScale, -center.z * normScale);
    scene.add(rootObj);

    const fitHeight = Math.max(0.6, (size.y * normScale) * 0.5);
    function resetCamera() {
      const distance = Math.max(1, 1 / camera.aspect);
      camera.position.set(3.2 * distance, fitHeight + 1.8 * distance, 3.6 * distance);
      controls.target.set(0, fitHeight, 0);
      controls.update();
    }
    resetCamera();

    stats.textContent = 'WebGL PBR · ' + meshCount + ' malla(s) · ' + triCount.toLocaleString(uiText('es-AR')) + uiText(' triángulos · Arrastrá para orbitar');

    bWire.onclick = () => {
      wireframe = !wireframe;
      bWire.textContent = wireframe ? uiText('Sólido') : uiText('Malla');
      bWire.className = 'pill-btn ' + (wireframe ? 'blue' : 'silver') + ' sm';
      materials.forEach((m) => { if ('wireframe' in m) m.wireframe = wireframe; });
    };
    bShadow.onclick = () => {
      shadowsOn = !shadowsOn;
      renderer.shadowMap.enabled = shadowsOn;
      keyLight.castShadow = shadowsOn;
      ground.visible = shadowsOn;
      bShadow.className = 'pill-btn ' + (shadowsOn ? 'blue' : 'silver') + ' sm';
      materials.forEach((m) => { m.needsUpdate = true; });
    };
    bSpin.onclick = () => {
      autoSpin = !autoSpin;
      bSpin.className = 'pill-btn ' + (autoSpin ? 'blue' : 'silver') + ' sm';
    };
    bReset.onclick = () => {
      autoSpin = false;
      bSpin.className = 'pill-btn silver sm';
      wireframe = false;
      bWire.textContent = uiText('Malla');
      bWire.className = 'pill-btn silver sm';
      materials.forEach((m) => { if ('wireframe' in m) m.wireframe = false; });
      resetCamera();
    };

    const unbind3DFit = V.observeAutoFit ? V.observeAutoFit(host, ({ width, height }) => {
      if (destroyed) return;
      const w = Math.max(240, Math.floor(width || host.clientWidth || 720));
      const h = Math.max(200, Math.floor(height || host.clientHeight || 480));
      const oldAspect = camera.aspect;
      camera.aspect = w / h;
      const ratio = Math.min(1, oldAspect) / Math.min(1, camera.aspect);
      camera.position.sub(controls.target).multiplyScalar(ratio).add(controls.target);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    }) : () => {};

    function requestRender() {
      if (!destroyed && !rafId) rafId = requestAnimationFrame(animate);
    }
    function animate() {
      rafId = 0;
      if (destroyed) return;
      if (autoSpin) requestRender();
      if (autoSpin) rootObj.rotation.y += 0.008;
      controls.update();
      renderer.render(scene, camera);
    }
    controls.addEventListener('change', requestRender);
    for (const button of [bSpin,bWire,bReset,bShadow]) button.addEventListener('click', requestRender);
    requestRender();

    return {
      irA() {},
      cerrar() {
        destroyed = true;
        if (rafId) cancelAnimationFrame(rafId);
        controls.removeEventListener('change', requestRender);
        unbind3DFit();
        try { controls.dispose(); } catch {}
        scene.traverse((obj) => {
          if (obj.geometry && obj.geometry.dispose) obj.geometry.dispose();
          if (obj.material) {
            const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
            ms.forEach((m) => { if (m && m.dispose) m.dispose(); });
          }
        });
        try { renderer.dispose(); } catch {}
      }
    };
  }

  register({
    id: 'model3d',
    nombre: uiText('Modelo 3D (.glb/.gltf/.stl/.obj)'),
    extensiones: ['.glb', '.gltf', '.stl', '.obj'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = uiText('Cargando modelo 3D…');
      const buf = await V.fetchFileBuffer(archivo, ctx);
      const ext = String(archivo.ext || '').toLowerCase() || (String(archivo.name || '').match(/\.[^.]+$/) || [''])[0].toLowerCase();

      // 1. Intentar WebGL 3D real con Three.js (PBR, luces, sombras, texturas, OrbitControls).
      let webglFallbackReason = '';
      if (hasWebGLSupport() && global.FiderVendor && typeof global.FiderVendor.loadThreeJS === 'function') {
        try {
          return await openModel3DWebGL(contenedor, buf, ext);
        } catch (err) {
          webglFallbackReason = err && err.message ? err.message : uiText('WebGL no pudo renderizar este modelo.');
        }
      } else if (!hasWebGLSupport()) {
        webglFallbackReason = uiText('WebGL no está disponible en este dispositivo/WebView.');
      }

      // 2. Respaldo Canvas 2D software renderer cero-CDN (cuando no hay WebGL disponible).
      let mesh;
      if (ext === '.obj') mesh = parseOBJ(new TextDecoder().decode(buf));
      else if (ext === '.stl') mesh = parseSTL(buf);
      else mesh = parseGLTFOrGLB(buf, ext === '.glb');

      contenedor.textContent = '';
      let rotX = -0.35, rotY = 0.6, zoom = 1.0, wireframe = false, lightLevel = 0.8;
      let dragging = false, lx = 0, ly = 0;

      const bar = el('div', { className: 'v-toolbar' });
      const bWire = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Malla'));
      const bReset = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Restablecer'));
      const bIn = el('button', { className: 'pill-btn silver sm', type: 'button' }, '+');
      const bOut = el('button', { className: 'pill-btn silver sm', type: 'button' }, '−');
      const stats = el('span', { className: 'muted-note' }, uiText('Modo software 2D · ') + mesh.verts.length + uiText(' vértices · ') + mesh.faces.length + uiText(' caras · Arrastrá para rotar'));
      bar.append(bWire, bOut, bIn, bReset, stats);

      const canvas = el('canvas', { className: 'v-3d-canvas' });
      contenedor.append(bar, canvas);
      if (webglFallbackReason && global.FiderViewerCommon && typeof global.FiderViewerCommon.showFallbackNotice === 'function') {
        global.FiderViewerCommon.showFallbackNotice(contenedor, {
          title: uiText('Se abrió en renderizador 2D por software'),
          detail: webglFallbackReason
        });
      }

      const c2d = canvas.getContext('2d');
      const maxFaces = Math.min(mesh.faces.length, 45000);

      function render() {
        const w = Math.max(300, canvas.clientWidth || 720);
        const h = Math.max(280, canvas.clientHeight || 480);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        c2d.clearRect(0, 0, w, h);
        const cx = w / 2, cy = h / 2;
        const scale = Math.min(w, h) * 0.36 * zoom;
        const cosX = Math.cos(rotX), sinX = Math.sin(rotX);
        const cosY = Math.cos(rotY), sinY = Math.sin(rotY);

        const proj = new Array(mesh.verts.length);
        for (let i = 0; i < mesh.verts.length; i++) {
          const v = mesh.verts[i];
          const x1 = v[0] * cosY + v[2] * sinY;
          const z1 = -v[0] * sinY + v[2] * cosY;
          const y2 = v[1] * cosX - z1 * sinX;
          const z2 = v[1] * sinX + z1 * cosX;
          const persp = 3.2 / (3.2 - z2 * 0.6);
          proj[i] = [cx + x1 * scale * persp, cy - y2 * scale * persp, z2];
        }

        const tris = [];
        for (let i = 0; i < maxFaces; i++) {
          const f = mesh.faces[i];
          const p0 = proj[f[0]], p1 = proj[f[1]], p2 = proj[f[2]];
          if (!p0 || !p1 || !p2) continue;
          const ux = p1[0] - p0[0], uy = p1[1] - p0[1];
          const vx = p2[0] - p0[0], vy = p2[1] - p0[1];
          const cross = ux * vy - uy * vx;
          if (!wireframe && cross > 0) continue;
          const zAvg = (p0[2] + p1[2] + p2[2]) / 3;
          tris.push({ p0, p1, p2, z: zAvg, shade: Math.max(0.25, Math.min(1, 0.55 + zAvg * 0.35)) * lightLevel });
        }
        tris.sort((a, b) => a.z - b.z);

        for (const t of tris) {
          c2d.beginPath();
          c2d.moveTo(t.p0[0], t.p0[1]);
          c2d.lineTo(t.p1[0], t.p1[1]);
          c2d.lineTo(t.p2[0], t.p2[1]);
          c2d.closePath();
          if (wireframe) {
            c2d.strokeStyle = '#1264a3';
            c2d.lineWidth = 0.8;
            c2d.stroke();
          } else {
            const r = Math.round(58 + 135 * t.shade);
            const g = Math.round(136 + 98 * t.shade);
            const b = Math.round(196 + 52 * t.shade);
            c2d.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
            c2d.fill();
            c2d.strokeStyle = 'rgba(18, 86, 138, 0.14)';
            c2d.stroke();
          }
        }
      }

      canvas.onpointerdown = (ev) => { dragging = true; lx = ev.clientX; ly = ev.clientY; canvas.setPointerCapture(ev.pointerId); };
      canvas.onpointermove = (ev) => {
        if (!dragging) return;
        rotY += (ev.clientX - lx) * 0.01;
        rotX += (ev.clientY - ly) * 0.01;
        lx = ev.clientX; ly = ev.clientY;
        render();
      };
      canvas.onpointerup = () => { dragging = false; };
      canvas.onwheel = (ev) => { ev.preventDefault(); zoom = Math.max(0.3, Math.min(4, zoom * (ev.deltaY > 0 ? 0.9 : 1.1))); render(); };
      bWire.onclick = () => { wireframe = !wireframe; bWire.textContent = wireframe ? uiText('Sólido') : uiText('Malla'); render(); };
      bIn.onclick = () => { zoom = Math.min(4, zoom * 1.2); render(); };
      bOut.onclick = () => { zoom = Math.max(0.3, zoom * 0.8); render(); };
      bReset.onclick = () => { rotX = -0.35; rotY = 0.6; zoom = 1.0; wireframe = false; bWire.textContent = uiText('Malla'); render(); };

      const unbind2DFit = V.observeAutoFit ? V.observeAutoFit(canvas, () => render()) : () => {};
      setTimeout(render, 20);
      return {
        irA() {},
        cerrar() { unbind2DFit(); }
      };
    }
  });

  // 8. BASE DE DATOS SQLITE (.sqlite, .sqlite3, .db) con sql.js offline en solo lectura
  register({
    id: 'sqlite',
    nombre: 'SQLite (.sqlite/.db)',
    extensiones: ['.sqlite', '.sqlite3', '.db'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = uiText('Abriendo base de datos SQLite en memoria (solo lectura)…');
      const VC = global.FiderViewerCommon || null;
      const isAndroid = !!(global.__FIDER_ENGINE__ && global.__FIDER_ENGINE__.platform === 'android');
      const maxRecommendedBytes = (isAndroid ? 32 : 128) * 1024 * 1024;
      if (Number(archivo.size || 0) > maxRecommendedBytes) {
        const proceed = (VC && typeof VC.confirmHeavyWasm === 'function')
          ? await VC.confirmHeavyWasm({
              title: uiText('Base SQLite grande (') + fmtSize(archivo.size) + ')',
              ramMb: Math.round(Number(archivo.size || 0) / (1024 * 1024) * 2),
              message: uiText('sql.js carga la base completa en memoria RAM. Este archivo pesa ') + fmtSize(archivo.size) + uiText(' y podría agotar la memoria en este dispositivo. ¿Continuar?'),
              confirmLabel: uiText('Abrir igual')
            })
          : true;
        if (!proceed) {
          contenedor.textContent = uiText('Apertura cancelada para proteger la memoria del dispositivo.');
          return { irA() {}, cerrar() {} };
        }
      }
      const buf = await V.fetchFileBuffer(archivo, ctx);
      const u8 = new Uint8Array(buf);
      const magic = new TextDecoder().decode(u8.subarray(0, 16));
      if (!magic.startsWith('SQLite format 3')) {
        contenedor.textContent = uiText('Este archivo no tiene encabezado SQLite 3 válido (puede ser otro formato binario .db).');
        return { irA() {}, cerrar() {} };
      }

      let db = null;
      try {
        const SQL = await global.FiderVendor.loadSQLJS();
        db = new SQL.Database(u8);
      } catch (err) {
        contenedor.textContent = uiText('No se pudo iniciar sql.js offline: ') + (err && err.message || err);
        return { irA() {}, cerrar() {} };
      }

      contenedor.textContent = '';
      const bar = el('div', { className: 'v-toolbar' });
      const tblSel = el('select', { className: 'aero-select sm' });
      const sqlInp = el('input', { type: 'text', className: 'aero-input', style: { flex: '1', minWidth: '180px', minHeight: '34px' }, placeholder: 'SELECT * FROM ... LIMIT 100;' });
      const bRun = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Ejecutar SELECT'));
      const bSchema = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Ver esquema'));
      const bFitSQL = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Ajustar tabla'));
      const info = el('span', { className: 'muted-note' }, uiText('Copia en memoria · solo lectura'));
      bar.append(tblSel, sqlInp, bRun, bSchema, bFitSQL, info);

      const resHost = el('div', { className: 'v-table-wrap' });
      const sqlPager = el('div', { className: 'v-toolbar hidden' });
      contenedor.append(bar, resHost, sqlPager);
      let sqlOffset = 0;
      let activeTable = '';
      const SQL_PAGE = 100;
      const sqlFit = V.attachTableAutoFit ? V.attachTableAutoFit(resHost, {
        minScale: 0.56,
        onChange: (on) => {
          bFitSQL.textContent = on ? uiText('Ajustar tabla') : uiText('Tabla 100 %');
          bFitSQL.className = 'pill-btn ' + (on ? 'blue' : 'silver') + ' sm';
        }
      }) : { refit() {}, setAutoFit() {}, setUserScale() {}, isAutoFit: () => false, destroy() {} };
      bFitSQL.onclick = () => sqlFit.setAutoFit(!sqlFit.isAutoFit());
      const sqlPinch = V.attachPinchZoom ? V.attachPinchZoom(resHost, resHost, {
        minScale: 0.85, maxScale: 2.5, doubleTapScale: 1.5,
        onLiveScale: (s) => sqlFit.setUserScale(s),
        onCommit: (s) => sqlFit.setUserScale(s)
      }) : { destroy() {} };

      const tables = [];
      try {
        const q = db.exec("SELECT type, name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name;");
        if (q.length && q[0].values) {
          q[0].values.forEach((row) => tables.push({ type: row[0], name: row[1] }));
        }
      } catch {}

      function runQuery(query) {
        resHost.textContent = '';
        const qStr = String(query || '').trim();
        if (!qStr) return;
        try {
          const out = db.exec(qStr);
          if (!out.length) {
            resHost.appendChild(el('p', { className: 'muted-note', style: { padding: '12px' } }, uiText('Consulta ejecutada sin filas de resultado.')));
            info.textContent = '0 filas';
            return;
          }
          const cols = out[0].columns || [];
          const vals = out[0].values || [];
          const tbl = el('table', { className: 'v-table' });
          const th = el('tr');
          cols.forEach((c) => th.appendChild(el('th', {}, c)));
          tbl.appendChild(th);
          vals.slice(0, 500).forEach((row) => {
            const tr = el('tr');
            row.forEach((cell) => tr.appendChild(el('td', {}, cell == null ? 'NULL' : String(cell))));
            tbl.appendChild(tr);
          });
          resHost.appendChild(tbl);
          sqlFit.refit();
          info.textContent = vals.length + ' fila(s) · ' + cols.length + ' col.' + (vals.length > 500 ? ' (mostrando 500)' : '');
        } catch (err) {
          resHost.appendChild(el('div', { className: 'aero-callout-red' }, uiText('Error SQL: ') + err.message));
        }
      }

      if (!tables.length) {
        tblSel.appendChild(el('option', { value: '' }, uiText('(Sin tablas)')));
        resHost.appendChild(el('p', { className: 'muted-note', style: { padding: '12px' } }, uiText('La base de datos no contiene tablas de usuario.')));
      } else {
        tables.forEach((t) => tblSel.appendChild(el('option', { value: t.name }, t.name + ' (' + t.type + ')')));
        const selectTable = (name, resetOffset) => {
          activeTable = name;
          if (resetOffset !== false) sqlOffset = 0;
          const safe = '"' + String(name).replace(/"/g, '""') + '"';
          sqlInp.value = 'SELECT * FROM ' + safe + ' LIMIT ' + SQL_PAGE + ' OFFSET ' + sqlOffset + ';';
          runQuery(sqlInp.value);
          sqlPager.classList.remove('hidden');
          sqlPager.textContent = '';
          const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, '‹ −' + SQL_PAGE);
          const bNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, '+' + SQL_PAGE + ' ›');
          bPrev.disabled = sqlOffset <= 0;
          bPrev.onclick = () => { sqlOffset = Math.max(0, sqlOffset - SQL_PAGE); selectTable(activeTable, false); };
          bNext.onclick = () => { sqlOffset += SQL_PAGE; selectTable(activeTable, false); };
          sqlPager.append(bPrev, el('span', { className: 'muted-note' }, 'Offset ' + sqlOffset), bNext);
        };
        tblSel.onchange = () => selectTable(tblSel.value, true);
        selectTable(tables[0].name, true);
      }

      bSchema.onclick = () => {
        sqlPager.classList.add('hidden');
        sqlInp.value = "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name;";
        runQuery(sqlInp.value);
      };
      bRun.onclick = () => { sqlPager.classList.add('hidden'); runQuery(sqlInp.value); };
      sqlInp.onkeydown = (ev) => { if (ev.key === 'Enter') runQuery(sqlInp.value); };

      return {
        irA() {},
        cerrar() {
          sqlPinch.destroy();
          sqlFit.destroy();
          if (db) { try { db.close(); } catch {} db = null; }
        }
      };
    }
  });

  // 9. DIAGRAMAS MERMAID (.mmd, .mermaid) Y BOCETOS EXCALIDRAW (.excalidraw) -> Diagram Studio
  register({
    id: 'diagram',
    nombre: uiText('Diagrama / Boceto (Diagram Studio)'),
    extensiones: ['.mmd', '.mermaid', '.excalidraw'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = uiText('Cargando diagrama…');
      const raw = await ctx.adapter.readText(ctx.root, archivo.relPath);
      const ext = String(archivo.ext || (String(archivo.name || '').match(/\.[^.]+$/) || [''])[0] || '').toLowerCase();
      const isExcalidraw = ext === '.excalidraw';
      contenedor.textContent = '';

      const bar = el('div', { className: 'v-toolbar' });
      const bVisual = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Diagrama'));
      const bSource = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Código fuente'));
      const status = el('span', { className: 'muted-note' }, isExcalidraw ? 'Excalidraw offline' : 'Mermaid offline (strict)');
      bar.append(bVisual, bSource, status);

      const stage = el('div', { className: 'c2r-mermaid-stage' });
      const srcPre = el('pre', { className: 'v-pre hidden', style: { flex: '1', overflow: 'auto' } }, raw);
      contenedor.append(bar, stage, srcPre);

      let showingSource = false;
      function toggleMode(src) {
        showingSource = !!src;
        stage.classList.toggle('hidden', showingSource);
        srcPre.classList.toggle('hidden', !showingSource);
        bVisual.className = 'pill-btn sm ' + (!showingSource ? 'blue' : 'silver');
        bSource.className = 'pill-btn sm ' + (showingSource ? 'blue' : 'silver');
      }
      bVisual.onclick = () => toggleMode(false);
      bSource.onclick = () => toggleMode(true);

      let destroyed = false;
      function mountCleanSvg(svgMarkup) {
        stage.textContent = '';
        if (typeof DOMParser !== 'function') { stage.textContent = svgMarkup; return; }
        const parsed = new DOMParser().parseFromString(String(svgMarkup || ''), 'image/svg+xml');
        const svgRoot = parsed && parsed.documentElement && parsed.documentElement.tagName.toLowerCase() === 'svg'
          ? parsed.documentElement
          : null;
        if (!svgRoot) { stage.textContent = uiText('No se pudo interpretar el SVG.'); return; }
        svgRoot.querySelectorAll('script, iframe, object, embed, animate, set, animateTransform').forEach((n) => n.remove());
        svgRoot.querySelectorAll('*').forEach((n) => {
          Array.from(n.attributes || []).forEach((at) => {
            const nm = at.name.toLowerCase();
            const vl = String(at.value || '').trim().toLowerCase();
            const isRef = nm === 'href' || nm === 'xlink:href' || nm === 'src';
            if (nm.startsWith('on') || (isRef && (vl.startsWith('javascript:') || vl.startsWith('data:') || /^https?:/i.test(vl)))) {
              n.removeAttribute(at.name);
            }
          });
        });
        svgRoot.style.maxWidth = '100%';
        svgRoot.style.height = 'auto';
        stage.appendChild(typeof document.importNode === 'function' ? document.importNode(svgRoot, true) : svgRoot);
      }

      if (isExcalidraw) {
        try {
          const parsed = JSON.parse(raw);
          const elems = Array.isArray(parsed && parsed.elements) ? parsed.elements.filter((it) => it && !it.isDeleted) : [];
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          elems.forEach((it) => {
            const x = Number(it.x) || 0, y = Number(it.y) || 0;
            const w = Number(it.width) || 0, h = Number(it.height) || 0;
            minX = Math.min(minX, x, x + w); minY = Math.min(minY, y, y + h);
            maxX = Math.max(maxX, x, x + w); maxY = Math.max(maxY, y, y + h);
          });
          if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 400; maxY = 240; }
          const pad = 28;
          const vbX = Math.floor(minX - pad), vbY = Math.floor(minY - pad);
          const vbW = Math.max(120, Math.ceil((maxX - minX) + pad * 2));
          const vbH = Math.max(100, Math.ceil((maxY - minY) + pad * 2));
          const ns = 'http://www.w3.org/2000/svg';
          const svg = document.createElementNS(ns, 'svg');
          svg.setAttribute('viewBox', vbX + ' ' + vbY + ' ' + vbW + ' ' + vbH);
          svg.setAttribute('width', String(vbW));
          svg.setAttribute('height', String(vbH));
          svg.style.background = (parsed && parsed.appState && parsed.appState.viewBackgroundColor) || '#ffffff';
          const roughLib = (global.FiderVendor && typeof global.FiderVendor.loadRough === 'function')
            ? await global.FiderVendor.loadRough().catch(() => null)
            : null;
          if (destroyed) return { irA() {}, cerrar() {} };
          const rc = roughLib && typeof roughLib.svg === 'function' ? roughLib.svg(svg) : null;
          elems.forEach((it) => {
            const stroke = it.strokeColor || '#1e1e1e';
            const fill = (it.backgroundColor && it.backgroundColor !== 'transparent') ? it.backgroundColor : undefined;
            const sw = Number(it.strokeWidth) || 2;
            const opts = { stroke, strokeWidth: sw, roughness: 1 };
            if (fill) { opts.fill = fill; opts.fillStyle = 'solid'; }
            const x = Number(it.x) || 0, y = Number(it.y) || 0, w = Number(it.width) || 0, h = Number(it.height) || 0;
            if (it.type === 'rectangle') {
              if (rc) svg.appendChild(rc.rectangle(x, y, w, h, opts));
              else { const r = document.createElementNS(ns, 'rect'); r.setAttribute('x', x); r.setAttribute('y', y); r.setAttribute('width', w); r.setAttribute('height', h); r.setAttribute('stroke', stroke); r.setAttribute('fill', fill || 'none'); r.setAttribute('stroke-width', sw); svg.appendChild(r); }
            } else if (it.type === 'ellipse') {
              if (rc) svg.appendChild(rc.ellipse(x + w / 2, y + h / 2, Math.abs(w), Math.abs(h), opts));
              else { const e = document.createElementNS(ns, 'ellipse'); e.setAttribute('cx', x + w / 2); e.setAttribute('cy', y + h / 2); e.setAttribute('rx', Math.abs(w) / 2); e.setAttribute('ry', Math.abs(h) / 2); e.setAttribute('stroke', stroke); e.setAttribute('fill', fill || 'none'); e.setAttribute('stroke-width', sw); svg.appendChild(e); }
            } else if (it.type === 'diamond') {
              const pts = [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]];
              if (rc) svg.appendChild(rc.polygon(pts, opts));
              else { const pg = document.createElementNS(ns, 'polygon'); pg.setAttribute('points', pts.map((p) => p.join(',')).join(' ')); pg.setAttribute('stroke', stroke); pg.setAttribute('fill', fill || 'none'); pg.setAttribute('stroke-width', sw); svg.appendChild(pg); }
            } else if ((it.type === 'line' || it.type === 'arrow') && Array.isArray(it.points) && it.points.length >= 2) {
              const pts = it.points.map((pt) => [x + (Number(pt[0]) || 0), y + (Number(pt[1]) || 0)]);
              if (rc) svg.appendChild(rc.linearPath(pts, { stroke, strokeWidth: sw, roughness: 0.8 }));
              else { const pl = document.createElementNS(ns, 'polyline'); pl.setAttribute('points', pts.map((p) => p.join(',')).join(' ')); pl.setAttribute('stroke', stroke); pl.setAttribute('fill', 'none'); pl.setAttribute('stroke-width', sw); svg.appendChild(pl); }
            } else if (it.type === 'text' && it.text) {
              const t = document.createElementNS(ns, 'text');
              const fs = Number(it.fontSize) || 18;
              t.setAttribute('x', x);
              t.setAttribute('y', y + fs);
              t.setAttribute('fill', stroke);
              t.setAttribute('font-size', fs);
              t.setAttribute('font-family', 'sans-serif');
              t.textContent = String(it.text);
              svg.appendChild(t);
            }
          });
          stage.textContent = '';
          stage.appendChild(svg);
          status.textContent = 'Excalidraw · ' + elems.length + uiText(' elemento(s)');
        } catch (err) {
          status.textContent = uiText('Error leyendo Excalidraw: ') + (err && err.message || err);
          toggleMode(true);
        }
      } else {
        try {
          stage.textContent = uiText('Renderizando diagrama Mermaid…');
          const mmd = await global.FiderVendor.loadMermaid();
          if (destroyed) return { irA() {}, cerrar() {} };
          if (typeof mmd.initialize === 'function') {
            mmd.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default' });
          }
          const out = await mmd.render('c2r-mmd-' + Date.now() + '-' + Math.floor(Math.random() * 1000), raw);
          if (destroyed) return { irA() {}, cerrar() {} };
          mountCleanSvg(typeof out === 'string' ? out : (out && out.svg ? out.svg : ''));
          status.textContent = uiText('Mermaid · render offline listo');
        } catch (err) {
          status.textContent = uiText('Error Mermaid: ') + (err && err.message || err);
          toggleMode(true);
        }
      }

      return {
        irA() {},
        cerrar() { destroyed = true; }
      };
    }
  });
})(window);
