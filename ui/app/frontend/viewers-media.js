/* Visores de imagen (incl. HEIC/TIFF/PSD), audio, video, web aislada (sandbox) y formato no soportado.
 * Se registran sobre window.FiderViewers compartiendo PC y Android.
 */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

  const V = global.FiderViewers;
  if (!V) return;
  const {
    register, el, fmtSize, attachPinchZoom, observeAutoFit,
    isLikelyTextBuffer, fetchFileBuffer, readTextWithFallback,
    openTextBased, buildResponsiveIframeSrcdoc, pickFileInFolder, parentDir
  } = V;

  // 1. IMÁGENES + HEIC/TIFF/PSD + EDITOR CANVAS + LIMPIEZA EXIF/GPS (H2-01, H2-05, PEC-807)
  const SPECIAL_IMAGE_EXTS = new Set(['.heic', '.heif', '.tif', '.tiff', '.psd']);

  register({
    id: 'image',
    nombre: uiText('Imagen'),
    extensiones: ['.png', '.jpg', '.jpeg', '.jfif', '.jpe', '.pjpeg', '.webp', '.gif', '.bmp', '.ico', '.avif', '.heic', '.heif', '.tif', '.tiff', '.psd'],
    puedeEditar: true,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = '';
      const ext = String(archivo.ext || '').toLowerCase() || (String(archivo.name || '').match(/\.[^.]+$/) || [''])[0].toLowerCase();
      const isSpecial = SPECIAL_IMAGE_EXTS.has(ext);
      let specialCleanup = null;

      const bar = el('div', { className: 'v-toolbar' });
      const bZoomOut = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Alejar') }, '−');
      const lblZoom = el('span', { className: 'muted-note' }, '100 %');
      const bZoomIn = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Acercar') }, '+');
      const bZoomFit = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Ajustar'));
      const btnEdit = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Editar imagen'));
      const btnMeta = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Metadatos / GPS'));
      const status = el('span', { className: 'muted-note' });
      bar.append(bZoomOut, lblZoom, bZoomIn, bZoomFit, btnEdit, btnMeta);
      bar.appendChild(status);

      const stage = el('div', { className: 'v-image-stage' });
      const img = el('img', { alt: archivo.name, decoding: 'async', className: 'v-image-preview', draggable: 'false' });
      img.draggable = false;
      img.fetchPriority = 'high';
      // Paint an already decoded list/filmstrip image without another HTTP request.
      // Keep the full-resolution element separate for zoom, editing and export.
      const thumbURL = ctx.adapter?.thumbURL?.(ctx.root, archivo.relPath, archivo.version);
      const ready = thumbURL && Array.from(document.querySelectorAll('.file-chip img, #m-filmstrip img'))
        .find(node => node.getAttribute('src') === thumbURL && node.complete && node.naturalWidth && node.naturalWidth <= 160 && node.naturalHeight <= 160);
      let preview;
      function clearPreview() {
        if (!preview) return;
        preview.remove();
        preview.width = preview.height = 0;
        preview = null;
        img.style.visibility = '';
      }
      if (ready && !isSpecial) {
        preview = document.createElement('canvas');
        preview.width = ready.naturalWidth;
        preview.height = ready.naturalHeight;
        preview.className = 'v-photo-instant';
        preview.setAttribute('aria-hidden', 'true');
        const paint = preview.getContext('2d');
        if (paint) {
          paint.drawImage(ready, 0, 0);
          stage.style.position = 'relative';
          stage.append(preview);
          img.style.visibility = 'hidden';
          img.addEventListener('load', clearPreview, { once: true });
          img.addEventListener('error', clearPreview, { once: true });
        }
      }
      img.addEventListener('dragstart', (ev) => ev.preventDefault());
      let fallbackBlobUrl = '';
      let fallbackTried = false;
      let imgClosed = false;

      function detectImageMagic(bytes) {
        if (!bytes || bytes.length < 4) return { kind: '', mime: '', ext: '' };
        if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return { kind: 'native', mime: 'image/jpeg', ext: '.jpg' };
        if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47 && bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A) return { kind: 'native', mime: 'image/png', ext: '.png' };
        if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return { kind: 'native', mime: 'image/webp', ext: '.webp' };
        if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return { kind: 'native', mime: 'image/gif', ext: '.gif' };
        if (bytes[0] === 0x42 && bytes[1] === 0x4D) return { kind: 'native', mime: 'image/bmp', ext: '.bmp' };
        if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) return { kind: 'native', mime: 'image/x-icon', ext: '.ico' };
        if ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2A && bytes[3] === 0x00) || (bytes[0] === 0x4D && bytes[1] === 0x4D && bytes[2] === 0x00 && bytes[3] === 0x2A)) return { kind: 'special', mime: 'image/tiff', ext: '.tiff' };
        if (bytes[0] === 0x38 && bytes[1] === 0x42 && bytes[2] === 0x50 && bytes[3] === 0x53) return { kind: 'special', mime: 'image/vnd.adobe.photoshop', ext: '.psd' };
        if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
          const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
          if (brand === 'avif' || brand === 'avis') return { kind: 'native', mime: 'image/avif', ext: '.avif' };
          if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) return { kind: 'special', mime: 'image/heic', ext: '.heic' };
        }
        return { kind: '', mime: '', ext: '' };
      }

      function showImageFallbackError(detailMsg) {
        status.textContent = detailMsg || uiText('No se pudo visualizar esta imagen.');
        const VC = global.FiderViewerCommon || null;
        if (VC && typeof VC.showFallbackNotice === 'function' && !contenedor.querySelector('.c2r-fallback-notice')) {
          VC.showFallbackNotice(contenedor, {
            title: uiText('No se pudo cargar la imagen'),
            detail: detailMsg || uiText('El archivo puede estar dañado, incompleto o usar una variante de códec no soportada por este navegador.'),
            actions: VC.canOpenExternal && VC.canOpenExternal(ctx, archivo)
              ? [{ label: uiText('Abrir con app externa'), primary: true, onClick: () => VC.openExternalAction(ctx, archivo) }]
              : []
          });
        }
      }

      img.onerror = async () => {
        if (imgClosed) return;
        if (fallbackTried || isSpecial) {
          showImageFallbackError(uiText('Formato o archivo de imagen no compatible con el visor integrado.'));
          return;
        }
        fallbackTried = true;
        status.textContent = uiText('Reintentando lectura de imagen…');
        try {
          const buf = await fetchFileBuffer(archivo, ctx);
          if (imgClosed) return;
          const bytes = new Uint8Array(buf);
          const magic = detectImageMagic(bytes);
          if (magic.kind === 'special' && global.FiderViewers && typeof global.FiderViewers.decodeSpecialImage === 'function') {
            status.textContent = uiText('Detectado ') + magic.ext.toUpperCase().slice(1) + ' real; decodificando offline…';
            const decoded = await global.FiderViewers.decodeSpecialImage(archivo, ctx, {
              buffer: buf, ext: magic.ext,
              img,
              bar,
              status,
              specialBox,
              applyImgZoom
            });
            if (imgClosed) { if (decoded && decoded.cleanup) decoded.cleanup(); return; }
            if (decoded && typeof decoded.cleanup === 'function') {
              specialCleanup = decoded.cleanup;
            }
            return;
          }
          const mime = magic.mime || archivo.mime || 'image/jpeg';
          if (fallbackBlobUrl) URL.revokeObjectURL(fallbackBlobUrl);
          fallbackBlobUrl = URL.createObjectURL(new Blob([buf], { type: mime }));
          img.src = fallbackBlobUrl;
        } catch (err) {
          if (imgClosed) return;
          showImageFallbackError((err && err.message) ? err.message : uiText('No se pudo leer la imagen local.'));
        }
      };

      if (!isSpecial) {
        img.src = archivo.url;
      }
      stage.appendChild(img);
      let imgZoom = 0; // 0 = fit
      function computeImgFitDims() {
        const sw = Math.max(1, stage.clientWidth || 1);
        const sh = Math.max(1, stage.clientHeight || 1);
        const natW = img.naturalWidth || sw;
        const natH = img.naturalHeight || sh;
        const ratio = Math.min(sw / natW, sh / natH);
        return {
          sw,
          sh,
          fitW: Math.max(1, natW * ratio),
          fitH: Math.max(1, natH * ratio)
        };
      }
      function applyImgZoom(preserveCenter) {
        const prevW = img.offsetWidth || stage.scrollWidth || 1;
        const prevH = img.offsetHeight || stage.scrollHeight || 1;
        const wasZoomed = imgZoom > 0 && stage.classList.contains('is-zoomed');
        const cx = wasZoomed ? Math.max(0, Math.min(1, (stage.scrollLeft + stage.clientWidth / 2) / prevW)) : 0.5;
        const cy = wasZoomed ? Math.max(0, Math.min(1, (stage.scrollTop + stage.clientHeight / 2) / prevH)) : 0.5;

        if (imgZoom <= 0) {
          stage.classList.remove('is-zoomed');
          img.classList.remove('is-zoomed');
          img.style.width = 'auto';
          img.style.height = 'auto';
          img.style.maxWidth = '100%';
          img.style.maxHeight = '100%';
          img.style.marginTop = '';
          img.style.objectFit = 'contain';
          img.style.cursor = '';
          lblZoom.textContent = '100 %';
        } else {
          stage.classList.add('is-zoomed');
          img.classList.add('is-zoomed');
          const { sh, fitW, fitH } = computeImgFitDims();
          const targetW = Math.max(1, Math.round(fitW * (imgZoom / 100)));
          const targetH = Math.max(1, Math.round(fitH * (imgZoom / 100)));
          img.style.maxWidth = 'none';
          img.style.maxHeight = 'none';
          img.style.objectFit = '';
          img.style.width = targetW + 'px';
          img.style.height = targetH + 'px';
          img.style.marginTop = targetH < sh ? (Math.floor((sh - targetH) / 2) + 'px') : '0px';
          img.style.cursor = 'grab';
          lblZoom.textContent = imgZoom + ' %';
          if (preserveCenter) {
            stage.scrollLeft = Math.max(0, Math.round(cx * targetW - stage.clientWidth / 2));
            stage.scrollTop = Math.max(0, Math.round(cy * targetH - stage.clientHeight / 2));
          }
        }
      }
      img.addEventListener('load', () => applyImgZoom(false));
      const unbindImgFit = observeAutoFit(stage, () => applyImgZoom(true));
      const pinchCtrl = attachPinchZoom(stage, img, {
        mode: 'callback',
        minScale: 1,
        maxScale: 6,
        doubleTapScale: 2,
        getScale: () => (imgZoom <= 0 ? 1 : imgZoom / 100),
        onCommit: (s) => {
          imgZoom = s <= 1.03 ? 0 : Math.min(600, Math.round(s * 100));
          applyImgZoom(true);
        }
      });
      bZoomIn.onclick = () => { imgZoom = imgZoom <= 0 ? 150 : Math.min(600, imgZoom + 50); applyImgZoom(true); };
      bZoomOut.onclick = () => { imgZoom = imgZoom <= 100 ? 0 : Math.max(0, imgZoom - 50); applyImgZoom(true); };
      bZoomFit.onclick = () => { imgZoom = 0; stage.scrollLeft = 0; stage.scrollTop = 0; applyImgZoom(false); };
      img.addEventListener('dblclick', () => {
        imgZoom = imgZoom <= 0 ? 225 : 0;
        applyImgZoom(imgZoom > 0);
      });
      // Arrastrar libremente con mouse en ambos ejes cuando hay zoom
      let panActive = false, panX = 0, panY = 0, panSL = 0, panST = 0;
      stage.addEventListener('mousedown', (ev) => {
        if (imgZoom <= 0 || ev.button !== 0) return;
        panActive = true; panX = ev.clientX; panY = ev.clientY;
        panSL = stage.scrollLeft; panST = stage.scrollTop;
        img.style.cursor = 'grabbing';
        ev.preventDefault();
      });
      const onPanMove = (ev) => {
        if (!panActive) return;
        stage.scrollLeft = panSL - (ev.clientX - panX);
        stage.scrollTop = panST - (ev.clientY - panY);
      };
      const onPanEnd = () => { panActive = false; img.style.cursor = imgZoom > 0 ? 'grab' : ''; };
      document.addEventListener('mousemove', onPanMove);
      document.addEventListener('mouseup', onPanEnd);
      const specialBox = el('div', { className: 'v-subpanel hidden' });
      const editorBox = el('div', { className: 'v-subpanel hidden' });
      const metaBox = el('div', { className: 'v-subpanel hidden' });
      const controls = V.readerControls(bZoomOut, lblZoom, bZoomIn, bZoomFit);
      contenedor.append(bar, controls, specialBox, stage, editorBox, metaBox);

      if (isSpecial && global.FiderViewers && typeof global.FiderViewers.decodeSpecialImage === 'function') {
        status.textContent = uiText('Decodificando ') + ext.toUpperCase().slice(1) + ' offline…';
        try {
          const decoded = await global.FiderViewers.decodeSpecialImage(archivo, ctx, {
            ext,
            img,
            bar,
            status,
            specialBox,
            applyImgZoom
          });
          if (decoded && typeof decoded.cleanup === 'function') {
            specialCleanup = decoded.cleanup;
          }
        } catch (err) {
          status.textContent = uiText('No se pudo decodificar ') + ext + ': ' + (err && err.message || err);
        }
      } else if (isSpecial) {
        img.src = archivo.url;
      }

      let editOpen = false;
      btnEdit.onclick = () => {
        editOpen = !editOpen;
        editorBox.classList.toggle('hidden', !editOpen);
        if (!editOpen) {
          img.onload = null;
          editorBox.querySelectorAll('canvas').forEach(cv => { cv.width = cv.height = 0; });
          editorBox.replaceChildren();
          return;
        }
        editorBox.textContent = '';

        const canvas = el('canvas', { className: 'v-canvas' });
        const c2d = canvas.getContext('2d');
        const state = { rot: 0, scale: 100, filter: 'none', crop: 0, format: 'image/png' };

        function redraw() {
          if (!img.naturalWidth) return;
          const w0 = img.naturalWidth;
          const h0 = img.naturalHeight;
          const inset = Math.round(Math.min(w0, h0) * (state.crop / 200));
          const sx = inset, sy = inset, sw = Math.max(1, w0 - inset * 2), sh = Math.max(1, h0 - inset * 2);
          const sc = state.scale / 100;
          const dw = Math.max(1, Math.round(sw * sc));
          const dh = Math.max(1, Math.round(sh * sc));
          const swap = state.rot % 180 !== 0;
          canvas.width = swap ? dh : dw;
          canvas.height = swap ? dw : dh;
          c2d.save();
          c2d.filter = state.filter;
          c2d.translate(canvas.width / 2, canvas.height / 2);
          c2d.rotate((state.rot * Math.PI) / 180);
          c2d.drawImage(img, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
          c2d.restore();
          status.textContent = canvas.width + ' × ' + canvas.height + ' px';
        }

        const controls = el('div', { className: 'v-toolbar' });
        const bRot = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Rotar 90°'));
        bRot.onclick = () => { state.rot = (state.rot + 90) % 360; redraw(); };

        const selFilter = el('select', { className: 'aero-select sm' });
        [
          ['none', uiText('Sin filtro')],
          ['grayscale(100%)', uiText('Blanco y negro')],
          ['sepia(85%)', 'Sepia'],
          ['contrast(125%) saturate(115%)', uiText('Vívido')],
          ['brightness(115%)', uiText('Más luz')],
          ['invert(100%)', uiText('Invertir')]
        ].forEach(([val, lbl]) => selFilter.appendChild(el('option', { value: val }, lbl)));
        selFilter.onchange = () => { state.filter = selFilter.value; redraw(); };

        const rngScale = el('input', { type: 'range', min: '25', max: '150', value: '100', title: uiText('Redimensionar %') });
        rngScale.oninput = () => { state.scale = Number(rngScale.value); redraw(); };

        const rngCrop = el('input', { type: 'range', min: '0', max: '40', value: '0', title: uiText('Recortar borde %') });
        rngCrop.oninput = () => { state.crop = Number(rngCrop.value); redraw(); };

        const selFmt = el('select', { className: 'aero-select sm' });
        [['image/png', 'PNG'], ['image/jpeg', 'JPEG'], ['image/webp', 'WebP']].forEach(([v, l]) =>
          selFmt.appendChild(el('option', { value: v }, l))
        );
        selFmt.onchange = () => { state.format = selFmt.value; };

        const bSaveCopy = el('button', { className: 'pill-btn green sm', type: 'button' }, uiText('Guardar copia editada'));
        bSaveCopy.onclick = async () => {
          const dataURL = canvas.toDataURL(state.format, 0.92);
          if (state.format === 'image/webp' && !dataURL.startsWith('data:image/webp')) {
            ctx.notificar(uiText('Este navegador no soporta exportar WebP; probá PNG o JPEG.'));
            return;
          }
          const extMap = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
          const stem = archivo.relPath.replace(/\.[^/.]+$/, '');
          const copyPath = stem + '-editada' + (extMap[state.format] || '.png');
          await ctx.adapter.saveBinary(ctx.root, copyPath, dataURL, { note: uiText('imagen editada con Canvas') });
          ctx.notificar(uiText('Copia guardada en ') + copyPath + ' (original intacto).');
          if (ctx.onRefresh) ctx.onRefresh();
        };

        controls.append(
          bRot,
          el('label', { className: 'v-mini-lbl' }, uiText('Tamaño')), rngScale,
          el('label', { className: 'v-mini-lbl' }, uiText('Recorte')), rngCrop,
          selFilter, selFmt, bSaveCopy
        );
        editorBox.append(controls, canvas);
        if (img.complete) redraw();
        else img.onload = redraw;
      };

      btnMeta.onclick = async () => {
        metaBox.classList.remove('hidden');
        metaBox.textContent = uiText('Analizando metadatos...');
        try {
          const rep = await ctx.adapter.imageMeta(ctx.root, archivo.relPath);
          metaBox.textContent = '';
          metaBox.appendChild(el('p', {}, 'Formato: ' + rep.format.toUpperCase() + ' · EXIF: ' + (rep.hasExif ? uiText('Sí') : 'No') + ' · GPS: ' + (rep.hasGps ? uiText('Posible ubicación detectada') : uiText('No detectado'))));
          metaBox.appendChild(el('p', { className: 'muted-note' }, uiText('Bloques encontrados: ') + (rep.metadataBlocks.length ? rep.metadataBlocks.join(', ') : 'ninguno')));
          if (rep.metadataBlocks.length) {
            const btnStrip = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Crear copia sin ubicación ni metadatos'));
            btnStrip.onclick = async () => {
              const out = await ctx.adapter.stripMeta(ctx.root, archivo.relPath, '');
              ctx.notificar(uiText('Copia limpia guardada: ') + out.strippedRelPath + ' (bloques restantes: ' + (out.remainingBlocks || []).length + ')');
              if (ctx.onRefresh) ctx.onRefresh();
            };
            metaBox.appendChild(btnStrip);
          }
        } catch (err) {
          metaBox.textContent = err.message;
        }
      };

      return {
        irA() {},
        cerrar() {
          imgClosed = true;
          clearPreview();
          img.onerror = null;
          img.removeAttribute('src');
          editorBox.querySelectorAll('canvas').forEach(cv => { cv.width = cv.height = 0; });
          document.removeEventListener('mousemove', onPanMove);
          document.removeEventListener('mouseup', onPanEnd);
          unbindImgFit();
          pinchCtrl.destroy();
          if (fallbackBlobUrl) {
            try { URL.revokeObjectURL(fallbackBlobUrl); } catch {}
            fallbackBlobUrl = '';
          }
          if (specialCleanup) {
            try { specialCleanup(); } catch {}
            specialCleanup = null;
          }
        }
      };
    }
  });




  // 4. AUDIO Y VIDEO CON AVISO DE FORMATO NO SOPORTADO Y SUBTÍTULOS (H2-02, H9-06)
  register({
    id: 'audio',
    nombre: 'Audio',
    extensiones: ['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.m4b', '.flac', '.aac', '.opus', '.amr', '.wma', '.aiff'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = '';
      const stage = el('div', { className: 'v-media-stage' });
      const metaCard = el('div', { className: 'v-subpanel v-audio-card' });
      const coverEl = el('img', { alt: uiText('Carátula'), className: 'hidden v-audio-cover' });
      const metaInfo = el('div', { style: { minWidth: '0', flex: '1' } });
      const titleEl = el('strong', { style: { display: 'block', fontSize: '15px', overflowWrap: 'anywhere' } }, archivo.name);
      const subEl = el('div', { className: 'muted-note', style: { overflowWrap: 'anywhere' } }, uiText('Reproducción local directa (') + fmtSize(archivo.size) + ')');
      metaInfo.append(titleEl, subEl);
      metaCard.append(coverEl, metaInfo);
      const msg = subEl;
      const VC = global.FiderViewerCommon || null;
      const keys = global.FiderStorageKeys || {};
      const audioStateKey = (keys.audioStatePrefix || 'fider_audio_state_') + (archivo.relPath || archivo.name || '');
      const savedAudio = (VC && VC.ViewerState) ? VC.ViewerState.load(audioStateKey, {}) : {};
      const audio = el('audio', { controls: 'true', src: archivo.url, style: { width: '100%', maxWidth: '640px', marginTop: '6px' } });
      audio.onerror = () => {
        msg.textContent = uiText('Este formato de audio no está soportado por el navegador.');
        if (VC && typeof VC.showFallbackNotice === 'function') {
          VC.showFallbackNotice(stage, {
            title: uiText('Audio no compatible con el motor nativo'),
            detail: uiText('Podés abrirlo con un reproductor externo instalado.'),
            actions: VC.canOpenExternal && VC.canOpenExternal(ctx, archivo)
              ? [{ label: uiText('Abrir externamente'), primary: true, onClick: () => VC.openExternalAction(ctx, archivo) }]
              : []
          });
        }
      };
      audio.onloadedmetadata = () => {
        const savedT = Number(savedAudio && savedAudio.time) || 0;
        if (audio.duration > 60 && savedT > 3 && savedT < audio.duration - 3) {
          audio.currentTime = savedT;
        }
        const savedRate = Number(savedAudio && savedAudio.rate) || 1;
        if (savedRate > 0) audio.playbackRate = savedRate;
      };
      let lastSavedAudioSec = -1;
      audio.ontimeupdate = () => {
        const sec = Math.floor(audio.currentTime || 0);
        if (audio.duration > 60 && Math.abs(sec - lastSavedAudioSec) >= 5 && VC && VC.ViewerState) {
          lastSavedAudioSec = sec;
          VC.ViewerState.save(audioStateKey, { time: sec, rate: audio.playbackRate || 1 });
        }
      };
      if (ctx && ctx.adapter && typeof ctx.adapter.audioMeta === 'function' && ctx.root) {
        ctx.adapter.audioMeta(ctx.root, archivo.relPath).then((m) => {
          if (!m) return;
          if (m.title) titleEl.textContent = m.title;
          const parts = [m.artist, m.album, m.year].filter(Boolean);
          if (parts.length) subEl.textContent = parts.join(' · ') + ' · ' + fmtSize(archivo.size);
          if (m.coverDataUri && /^data:image\/(jpeg|png|webp|gif);base64,/i.test(m.coverDataUri)) {
            coverEl.src = m.coverDataUri;
            coverEl.classList.remove('hidden');
          }
        }).catch(() => {});
      }
      const bBack15 = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Retroceder 15 segundos') }, '−15 s');
      const bFwd15 = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Adelantar 15 segundos') }, '+15 s');
      const speedSel = el('select', { className: 'aero-select sm', 'aria-label': uiText('Velocidad de reproducción') });
      [0.75, 1, 1.25, 1.5, 2].forEach((r) => {
        const opt = el('option', { value: String(r) }, r + '×');
        if (Number(savedAudio && savedAudio.rate || 1) === r) opt.selected = true;
        speedSel.appendChild(opt);
      });
      bBack15.onclick = () => { audio.currentTime = Math.max(0, (audio.currentTime || 0) - 15); };
      bFwd15.onclick = () => { audio.currentTime = Math.min(audio.duration || Infinity, (audio.currentTime || 0) + 15); };
      speedSel.onchange = () => {
        audio.playbackRate = Number(speedSel.value) || 1;
        if (VC && VC.ViewerState) VC.ViewerState.save(audioStateKey, { time: Math.floor(audio.currentTime || 0), rate: audio.playbackRate });
      };
      const btnQueue = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Enviar a la barra de Modo Música'));
      btnQueue.onclick = () => { if (ctx.onPlayAudio) ctx.onPlayAudio(archivo); };
      const audioActions = el('div', { className: 'v-toolbar', style: { marginTop: '10px' } });
      audioActions.append(bBack15, bFwd15, speedSel);
      if (ctx.onPlayAudio) audioActions.appendChild(btnQueue);
      stage.append(metaCard, audio, audioActions);
      contenedor.appendChild(stage);
      const unbindAudioFit = observeAutoFit(stage, ({ portrait }) => {
        metaCard.classList.toggle('is-portrait', portrait);
      });
      return {
        irA(pos) { if (String(pos).startsWith('t=')) audio.currentTime = Number(String(pos).slice(2)) || 0; },
        cerrar() { unbindAudioFit(); audio.pause(); }
      };
    }
  });

  register({
    id: 'video',
    nombre: 'Video',
    extensiones: ['.mp4', '.m4v', '.webm', '.ogv', '.mov', '.mkv', '.3gp', '.avi', '.wmv'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = '';
      const bar = el('div', { className: 'v-toolbar' });
      const msg = el('span', { className: 'muted-note' }, uiText('Reproductor local (') + fmtSize(archivo.size) + ')');
      const btnSub = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Cargar subtítulos (.srt / .vtt)'));
      bar.append(msg, btnSub);

      const videoStage = el('div', { className: 'v-video-stage' });
      const video = el('video', { controls: 'true', autoplay: '', preload: 'auto', playsinline: '', src: archivo.url, className: 'v-video-player' });
      video.autoplay = true;
      video.playsInline = true;
      let videoDestroyed = false;
      let autoPlayTried = false;
      function tryAutoPlayVideo() {
        if (videoDestroyed || autoPlayTried || !video.paused) return;
        autoPlayTried = true;
        try {
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {}
      }
      videoStage.appendChild(video);
      function fitVideo() {
        video.style.width = '100%';
        video.style.height = '100%';
        video.style.maxWidth = '100%';
        video.style.maxHeight = '100%';
        video.style.objectFit = 'contain';
      }
      const unbindVideoFit = observeAutoFit(videoStage, () => fitVideo());
      video.onerror = () => {
        msg.textContent = uiText('Este formato o códec de video no está soportado por el navegador.');
        const VC = global.FiderViewerCommon || null;
        if (VC && typeof VC.showFallbackNotice === 'function') {
          VC.showFallbackNotice(contenedor, {
            title: uiText('Códec de video no soportado por el visor nativo'),
            detail: uiText('Podés abrirlo con tu reproductor externo si este formato o códec no es compatible.'),
            actions: VC.canOpenExternal && VC.canOpenExternal(ctx, archivo)
              ? [{ label: uiText('Abrir con app externa'), primary: true, onClick: () => VC.openExternalAction(ctx, archivo) }]
              : []
          });
        }
      };
      const resumeKey = 'fider_video_' + archivo.relPath;
      let trackObjectUrl = '';

      async function attachSubtitles(subRelPath) {
        const raw = await ctx.adapter.readText(ctx.root, subRelPath);
        const vtt = global.FiderCore && global.FiderCore.srtToVtt
          ? global.FiderCore.srtToVtt(raw)
          : ('WEBVTT\n\n' + raw.replace(/\r\n/g, '\n').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2'));
        if (trackObjectUrl) URL.revokeObjectURL(trackObjectUrl);
        trackObjectUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
        video.querySelectorAll('track').forEach((tr) => tr.remove());
        const tr = document.createElement('track');
        tr.kind = 'subtitles';
        tr.label = subRelPath.split('/').pop();
        tr.default = true;
        tr.src = trackObjectUrl;
        video.appendChild(tr);
        ctx.notificar(uiText('Subtítulos cargados: ') + tr.label);
      }

      const guess = archivo.relPath.replace(/\.[^/.]+$/, '.srt');
      const guessVtt = archivo.relPath.replace(/\.[^/.]+$/, '.vtt');
      btnSub.onclick = async () => {
        const pathSub = await pickFileInFolder(ctx.adapter, ctx.root, {
          startDir: parentDir(archivo.relPath),
          extensions: ['.srt', '.vtt'],
          fallbackDefault: guess,
          title: uiText('Elegir subtítulos (.srt / .vtt)'),
          emptyHint: uiText('No hay subtítulos .srt ni .vtt en esta carpeta.')
        });
        if (!pathSub || !pathSub.trim()) return;
        try { await attachSubtitles(pathSub.trim()); } catch (e) { ctx.notificar(uiText('No se pudieron cargar subtítulos: ') + e.message); }
      };

      // Autodetectar subtítulos con el mismo nombre junto al video.
      if (ctx.adapter && typeof ctx.adapter.list === 'function' && ctx.root) {
        ctx.adapter.list(ctx.root, { dir: parentDir(archivo.relPath), limit: 300 })
          .then((res) => {
            const list = (res && res.entries) || [];
            const match = list.find((e) => !e.isDir && (e.relPath.toLowerCase() === guess.toLowerCase() || e.relPath.toLowerCase() === guessVtt.toLowerCase()));
            if (match && !bar.querySelector('[data-auto-sub]')) {
              const bAuto = el('button', { className: 'pill-btn blue sm', type: 'button', 'data-auto-sub': '1' }, 'Cargar ' + match.name);
              bAuto.onclick = () => attachSubtitles(match.relPath).catch((e) => ctx.notificar(uiText('No se pudieron cargar subtítulos: ') + e.message));
              bar.appendChild(bAuto);
              if (typeof contenedor.dispatchEvent === 'function') contenedor.dispatchEvent(new CustomEvent('fider-toolbar-sync'));
            }
          })
          .catch(() => {});
      }

      video.onloadedmetadata = () => {
        fitVideo();
        try {
          const t = Number(localStorage.getItem(resumeKey) || '0');
          if (t > 2 && t < (video.duration || 0) - 2) video.currentTime = t;
        } catch {}
        tryAutoPlayVideo();
      };
      video.oncanplay = () => tryAutoPlayVideo();
      video.ontimeupdate = () => {
        try { localStorage.setItem(resumeKey, String(Math.floor(video.currentTime))); } catch {}
      };
      contenedor.append(bar, videoStage);
      return {
        irA(pos) { if (String(pos).startsWith('t=')) video.currentTime = Number(String(pos).slice(2)) || 0; },
        cerrar() { videoDestroyed = true; unbindVideoFit(); video.pause(); video.removeAttribute('src'); video.load(); if (trackObjectUrl) URL.revokeObjectURL(trackObjectUrl); }
      };
    }
  });

  // 5. HTML Y SVG AISLADOS SIN RIESGO (H2-07)
  register({
    id: 'isolated-web',
    nombre: 'HTML / SVG aislado',
    extensiones: ['.html', '.htm', '.svg'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = '';
      const ext = String(archivo.ext || (String(archivo.name || '').match(/\.[^.]+$/) || [''])[0] || '').toLowerCase();
      const isSvg = ext === '.svg';
      const bar = el('div', { className: 'v-toolbar' });
      const notice = el('span', { className: 'muted-note' }, uiText('Vista aislada (sandbox) autoajustada.'));
      const btnCode = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Ver código fuente'));
      bar.append(notice, btnCode);

      let showingOriginal = false;
      let btnOrig = null;
      if (!isSvg) {
        btnOrig = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Vista original'));
        bar.appendChild(btnOrig);
      }

      const stage = el('div', { className: 'v-web-stage' });
      const iframe = el('iframe', { sandbox: '', credentialless: '', className: 'v-pdf-frame v-web-frame', title: archivo.name });
      stage.appendChild(iframe);
      contenedor.append(bar, stage);

      let zoomPct = 100;
      function applyWebFit() {
        const h = Math.max(240, Math.floor(stage.clientHeight || (global.innerHeight || 640) - 56));
        iframe.style.width = zoomPct > 100 ? (zoomPct + '%') : '100%';
        iframe.style.height = Math.round(h * Math.max(1, zoomPct / 100)) + 'px';
        iframe.style.minHeight = h + 'px';
      }
      const unbindWebFit = observeAutoFit(stage, () => applyWebFit());
      const webPinch = attachPinchZoom(stage, iframe, {
        mode: 'callback',
        minScale: 1,
        maxScale: 3,
        doubleTapScale: 1.8,
        getScale: () => zoomPct / 100,
        onCommit: (s) => {
          zoomPct = s <= 1.03 ? 100 : Math.min(300, Math.round(s * 100));
          applyWebFit();
        }
      });

      let cachedSrcdoc = '';
      if (Number(archivo.size || 0) <= 4 * 1024 * 1024) {
        try {
          const raw = await readTextWithFallback(archivo, ctx);
          cachedSrcdoc = buildResponsiveIframeSrcdoc(raw, { isSvg, background: isSvg ? '#ffffff' : '#ffffff' });
          iframe.srcdoc = cachedSrcdoc;
        } catch {
          iframe.src = archivo.url;
        }
      } else {
        iframe.src = archivo.url;
      }

      if (btnOrig) {
        btnOrig.onclick = () => {
          showingOriginal = !showingOriginal;
          if (showingOriginal) {
            iframe.removeAttribute('srcdoc');
            iframe.src = archivo.url;
            btnOrig.textContent = uiText('Vista autoajustada');
          } else if (cachedSrcdoc) {
            iframe.removeAttribute('src');
            iframe.srcdoc = cachedSrcdoc;
            btnOrig.textContent = uiText('Vista original');
          }
        };
      }

      let codeHandle = null;
      btnCode.onclick = async () => {
        unbindWebFit();
        webPinch.destroy();
        codeHandle = await openTextBased(contenedor, archivo, ctx, 'text');
      };
      return {
        irA(pos) { if (codeHandle && codeHandle.irA) codeHandle.irA(pos); },
        cerrar() {
          unbindWebFit();
          webPinch.destroy();
          if (codeHandle && codeHandle.cerrar) codeHandle.cerrar();
        }
      };
    }
  });

  // 9. FORMATO NO VISIBLE (FG-104 / H2-08) + HASHES Y PARTIR ARCHIVOS (H7-05, H7-07)
  register({
    id: 'unsupported',
    nombre: uiText('Formato no previsualizable'),
    extensiones: [],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      // Si el archivo no es ejecutable y es texto UTF-8 válido <= 2 MiB, abrirlo como texto/código.
      const execRe = /\.(exe|dll|msi|com|scr|so|dylib|bin|elf|appimage|deb|rpm|dmg|pkg|iso|img|wasm|class|pyc|o|a)$/i;
      if (!archivo.executable && !execRe.test(String(archivo.name || '')) && Number(archivo.size || 0) > 0 && Number(archivo.size || 0) <= 2 * 1024 * 1024) {
        try {
          const buf = await fetchFileBuffer(archivo, ctx);
          if (isLikelyTextBuffer(buf)) {
            const txt = new TextDecoder('utf-8').decode(buf);
            return openTextBased(contenedor, archivo, ctx, 'text', {
              prefetchedText: txt,
              detectedNotice: uiText('Detectado como texto UTF-8')
            });
          }
        } catch {}
      }
      contenedor.textContent = '';
      const wrap = el('div', { className: 'v-text-pane v-wrap-on' });
      const box = el('div', { className: 'v-subpanel', style: { overflowWrap: 'anywhere', maxWidth: '100%' } });
      box.append(
        el('h3', {}, uiText('Sin lector integrado para este formato')),
        el('p', { className: 'muted-note' }, uiText('El archivo se muestra igual en su carpeta y no se modificó ni ocultó. Acá tenés sus datos reales:')),
        el('div', {}, uiText('Nombre: ') + archivo.name),
        el('div', {}, uiText('Ruta: ') + archivo.relPath),
        el('div', {}, uiText('Tamaño: ') + fmtSize(archivo.size) + ' (' + archivo.size + ' bytes)'),
        el('div', {}, uiText('Tipo MIME: ') + (archivo.mime || 'desconocido')),
        el('div', {}, uiText('Modificado: ') + (archivo.modTime || '—'))
      );
      const bar = el('div', { className: 'v-toolbar', style: { marginTop: '12px' } });
      const VC = global.FiderViewerCommon || null;
      if (VC && VC.canOpenExternal && VC.canOpenExternal(ctx, archivo)) {
        const bExt = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Abrir con app externa'));
        bExt.onclick = () => VC.openExternalAction(ctx, archivo);
        bar.appendChild(bExt);
      }
      const bDl = el('a', { href: ctx.adapter.fileURL(ctx.root, archivo.relPath, true), className: 'pill-btn silver sm' }, uiText('Descargar'));
      const bHash = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Calcular SHA-256'));
      const bSplit = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Partir en bloques'));
      const extraOut = el('pre', { className: 'v-pre hidden', style: { marginTop: '10px' } });
      bHash.onclick = async () => {
        const h = await ctx.adapter.hashFile(ctx.root, archivo.relPath);
        extraOut.classList.remove('hidden');
        extraOut.textContent = 'SHA-256: ' + h.sha256 + '\nSHA-1:   ' + h.sha1 + '\nMD5:     ' + h.md5;
      };
      bSplit.onclick = async () => {
        const rawKb = (global.FiderShell && global.FiderShell.promptDialog)
          ? await global.FiderShell.promptDialog(uiText('Partir archivo en bloques'), uiText('Tamaño de cada parte en KB (mínimo 2 KB):'), '1024')
          : prompt(uiText('Tamaño de cada parte en KB (mínimo 2 KB):'), '1024');
        const mb = Number(rawKb || '0');
        if (!mb || mb < 2) return;
        const res = await ctx.adapter.splitFile(ctx.root, archivo.relPath, mb * 1024, '');
        extraOut.classList.remove('hidden');
        extraOut.textContent = uiText('Creadas ') + res.manifest.parts.length + ' partes.\nManifiesto: ' + res.manifestRelPath + '\nSHA-256 original: ' + res.manifest.sha256;
        if (ctx.onRefresh) ctx.onRefresh();
      };
      bar.append(bDl, bHash, bSplit);
      box.append(bar, extraOut);
      wrap.appendChild(box);
      contenedor.appendChild(wrap);
      return { irA() {}, cerrar() {} };
    }
  });
})(window);
