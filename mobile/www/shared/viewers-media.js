/* Visores de imagen (incl. HEIC/TIFF/PSD), audio, video, web aislada (sandbox) y formato no soportado.
 * Se registran sobre window.Click2ReadViewers compartiendo PC y Android.
 */
(function (global) {
  'use strict';
  const V = global.Click2ReadViewers;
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
    nombre: 'Imagen',
    extensiones: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.avif', '.heic', '.heif', '.tif', '.tiff', '.psd'],
    puedeEditar: true,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = '';
      const ext = String(archivo.ext || '').toLowerCase() || (String(archivo.name || '').match(/\.[^.]+$/) || [''])[0].toLowerCase();
      const isSpecial = SPECIAL_IMAGE_EXTS.has(ext);
      let specialCleanup = null;

      const bar = el('div', { className: 'v-toolbar' });
      const bZoomOut = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Alejar' }, '−');
      const lblZoom = el('span', { className: 'muted-note' }, 'Ajustar');
      const bZoomIn = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Acercar' }, '+');
      const bZoomFit = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Ajustar');
      const btnEdit = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Editar imagen');
      const btnMeta = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Metadatos / GPS');
      const status = el('span', { className: 'muted-note' });
      bar.append(bZoomOut, lblZoom, bZoomIn, bZoomFit, btnEdit, btnMeta);
      if (global.Click2ReadPacksUI && typeof global.Click2ReadPacksUI.openSuiteOverlay === 'function') {
        const btnOCR = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-pack-launch': 'ocr-studio', title: 'Reconocer texto offline con OCR Studio (Tesseract.js)' }, 'OCR');
        btnOCR.onclick = () => global.Click2ReadPacksUI.openSuiteOverlay('ocr-studio', {
          root: ctx.root,
          relPath: archivo.relPath,
          fileName: archivo.name,
          fileUrl: img.src || archivo.url,
          adapter: ctx.adapter,
          onRefresh: ctx.onRefresh,
          toast: ctx.notificar
        });
        bar.appendChild(btnOCR);
      }
      bar.appendChild(status);

      const stage = el('div', { className: 'v-image-stage' });
      const img = el('img', { alt: archivo.name, className: 'v-image-preview' });
      if (!isSpecial) {
        img.src = archivo.url;
      }
      stage.appendChild(img);
      let imgZoom = 0; // 0 = fit
      function applyImgZoom() {
        if (imgZoom <= 0) {
          img.style.width = 'auto';
          img.style.height = 'auto';
          img.style.maxWidth = '100%';
          img.style.maxHeight = '100%';
          img.style.objectFit = 'contain';
          lblZoom.textContent = 'Ajustar';
        } else {
          img.style.maxWidth = 'none';
          img.style.maxHeight = 'none';
          img.style.height = 'auto';
          img.style.objectFit = '';
          const natW = img.naturalWidth || 0;
          const baseW = natW > 0 ? Math.min(natW, stage.clientWidth || natW) : (stage.clientWidth || 800);
          img.style.width = Math.round(Math.max(baseW, natW || 0) * (imgZoom / 100)) + 'px';
          lblZoom.textContent = imgZoom + ' %';
        }
      }
      img.addEventListener('load', () => applyImgZoom());
      const unbindImgFit = observeAutoFit(stage, () => applyImgZoom());
      const pinchCtrl = attachPinchZoom(stage, img, {
        mode: 'callback',
        minScale: 1,
        maxScale: 4,
        doubleTapScale: 2,
        getScale: () => (imgZoom <= 0 ? 1 : imgZoom / 100),
        onCommit: (s) => {
          imgZoom = s <= 1.03 ? 0 : Math.min(400, Math.round(s * 100));
          applyImgZoom();
        }
      });
      bZoomIn.onclick = () => { imgZoom = imgZoom <= 0 ? 125 : Math.min(400, imgZoom + 25); applyImgZoom(); };
      bZoomOut.onclick = () => { imgZoom = imgZoom <= 100 ? 0 : Math.max(0, imgZoom - 25); applyImgZoom(); };
      bZoomFit.onclick = () => { imgZoom = 0; stage.scrollLeft = 0; stage.scrollTop = 0; applyImgZoom(); };
      img.addEventListener('dblclick', () => {
        imgZoom = imgZoom <= 0 ? 200 : 0;
        applyImgZoom();
      });
      // Arrastrar para desplazar cuando hay zoom
      let panActive = false, panX = 0, panY = 0, panSL = 0, panST = 0;
      img.addEventListener('mousedown', (ev) => {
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
      contenedor.append(bar, specialBox, stage, editorBox, metaBox);

      if (isSpecial && global.Click2ReadViewers && typeof global.Click2ReadViewers.decodeSpecialImage === 'function') {
        status.textContent = 'Decodificando ' + ext.toUpperCase().slice(1) + ' offline…';
        try {
          const decoded = await global.Click2ReadViewers.decodeSpecialImage(archivo, ctx, {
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
          status.textContent = 'No se pudo decodificar ' + ext + ': ' + (err && err.message || err);
        }
      } else if (isSpecial) {
        img.src = archivo.url;
      }

      let editOpen = false;
      btnEdit.onclick = () => {
        editOpen = !editOpen;
        editorBox.classList.toggle('hidden', !editOpen);
        if (!editOpen) return;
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
        const bRot = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Rotar 90°');
        bRot.onclick = () => { state.rot = (state.rot + 90) % 360; redraw(); };

        const selFilter = el('select', { className: 'aero-select sm' });
        [
          ['none', 'Sin filtro'],
          ['grayscale(100%)', 'Blanco y negro'],
          ['sepia(85%)', 'Sepia'],
          ['contrast(125%) saturate(115%)', 'Vívido'],
          ['brightness(115%)', 'Más luz'],
          ['invert(100%)', 'Invertir']
        ].forEach(([val, lbl]) => selFilter.appendChild(el('option', { value: val }, lbl)));
        selFilter.onchange = () => { state.filter = selFilter.value; redraw(); };

        const rngScale = el('input', { type: 'range', min: '25', max: '150', value: '100', title: 'Redimensionar %' });
        rngScale.oninput = () => { state.scale = Number(rngScale.value); redraw(); };

        const rngCrop = el('input', { type: 'range', min: '0', max: '40', value: '0', title: 'Recortar borde %' });
        rngCrop.oninput = () => { state.crop = Number(rngCrop.value); redraw(); };

        const selFmt = el('select', { className: 'aero-select sm' });
        [['image/png', 'PNG'], ['image/jpeg', 'JPEG'], ['image/webp', 'WebP']].forEach(([v, l]) =>
          selFmt.appendChild(el('option', { value: v }, l))
        );
        selFmt.onchange = () => { state.format = selFmt.value; };

        const bSaveCopy = el('button', { className: 'pill-btn green sm', type: 'button' }, 'Guardar copia editada');
        bSaveCopy.onclick = async () => {
          const dataURL = canvas.toDataURL(state.format, 0.92);
          if (state.format === 'image/webp' && !dataURL.startsWith('data:image/webp')) {
            ctx.notificar('Este navegador no soporta exportar WebP; probá PNG o JPEG.');
            return;
          }
          const extMap = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
          const stem = archivo.relPath.replace(/\.[^/.]+$/, '');
          const copyPath = stem + '-editada' + (extMap[state.format] || '.png');
          await ctx.adapter.saveBinary(ctx.root, copyPath, dataURL, { note: 'imagen editada con Canvas' });
          ctx.notificar('Copia guardada en ' + copyPath + ' (original intacto).');
          if (ctx.onRefresh) ctx.onRefresh();
        };

        controls.append(
          bRot,
          el('label', { className: 'v-mini-lbl' }, 'Tamaño'), rngScale,
          el('label', { className: 'v-mini-lbl' }, 'Recorte'), rngCrop,
          selFilter, selFmt, bSaveCopy
        );
        editorBox.append(controls, canvas);
        if (img.complete) redraw();
        else img.onload = redraw;
      };

      btnMeta.onclick = async () => {
        metaBox.classList.remove('hidden');
        metaBox.textContent = 'Analizando metadatos...';
        try {
          const rep = await ctx.adapter.imageMeta(ctx.root, archivo.relPath);
          metaBox.textContent = '';
          metaBox.appendChild(el('p', {}, 'Formato: ' + rep.format.toUpperCase() + ' · EXIF: ' + (rep.hasExif ? 'Sí' : 'No') + ' · GPS: ' + (rep.hasGps ? 'Posible ubicación detectada' : 'No detectado')));
          metaBox.appendChild(el('p', { className: 'muted-note' }, 'Bloques encontrados: ' + (rep.metadataBlocks.length ? rep.metadataBlocks.join(', ') : 'ninguno')));
          if (rep.metadataBlocks.length) {
            const btnStrip = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Crear copia sin ubicación ni metadatos');
            btnStrip.onclick = async () => {
              const out = await ctx.adapter.stripMeta(ctx.root, archivo.relPath, '');
              ctx.notificar('Copia limpia guardada: ' + out.strippedRelPath + ' (bloques restantes: ' + (out.remainingBlocks || []).length + ')');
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
          document.removeEventListener('mousemove', onPanMove);
          document.removeEventListener('mouseup', onPanEnd);
          unbindImgFit();
          pinchCtrl.destroy();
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
    extensiones: ['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.flac', '.aac', '.opus'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = '';
      const stage = el('div', { className: 'v-media-stage' });
      const metaCard = el('div', { className: 'v-subpanel v-audio-card' });
      const coverEl = el('img', { alt: 'Carátula', className: 'hidden v-audio-cover' });
      const metaInfo = el('div', { style: { minWidth: '0', flex: '1' } });
      const titleEl = el('strong', { style: { display: 'block', fontSize: '15px', overflowWrap: 'anywhere' } }, archivo.name);
      const subEl = el('div', { className: 'muted-note', style: { overflowWrap: 'anywhere' } }, 'Reproducción local directa (' + fmtSize(archivo.size) + ')');
      metaInfo.append(titleEl, subEl);
      metaCard.append(coverEl, metaInfo);
      const msg = subEl;
      const VC = global.Click2ReadViewerCommon || null;
      const keys = global.Click2ReadStorageKeys || {};
      const audioStateKey = (keys.audioStatePrefix || 'click2read_audio_state_') + (archivo.relPath || archivo.name || '');
      const savedAudio = (VC && VC.ViewerState) ? VC.ViewerState.load(audioStateKey, {}) : {};
      const audio = el('audio', { controls: 'true', src: archivo.url, style: { width: '100%', maxWidth: '640px', marginTop: '6px' } });
      audio.onerror = () => {
        msg.textContent = 'Este formato de audio no está soportado por el navegador.';
        if (VC && typeof VC.showFallbackNotice === 'function') {
          VC.showFallbackNotice(stage, {
            title: 'Audio no compatible con el motor nativo',
            detail: 'Podés abrirlo con un reproductor externo instalado.',
            actions: VC.canOpenExternal && VC.canOpenExternal(ctx, archivo)
              ? [{ label: 'Abrir externamente', primary: true, onClick: () => VC.openExternalAction(ctx, archivo) }]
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
      const bBack15 = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Retroceder 15 segundos' }, '−15 s');
      const bFwd15 = el('button', { className: 'pill-btn silver sm', type: 'button', title: 'Adelantar 15 segundos' }, '+15 s');
      const speedSel = el('select', { className: 'aero-select sm', 'aria-label': 'Velocidad de reproducción' });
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
      const btnQueue = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Enviar a la barra de Modo Música');
      btnQueue.onclick = () => { if (ctx.onPlayAudio) ctx.onPlayAudio(archivo); };
      const audioActions = el('div', { className: 'v-toolbar', style: { marginTop: '10px' } });
      audioActions.append(bBack15, bFwd15, speedSel, btnQueue);
      if (global.Click2ReadPacksUI && typeof global.Click2ReadPacksUI.openSuiteOverlay === 'function') {
        const btnWave = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-pack-launch': 'audio-studio', title: 'Abrir forma de onda y recortador WAV en Audio Studio' }, 'Editar onda');
        btnWave.onclick = () => global.Click2ReadPacksUI.openSuiteOverlay('audio-studio', {
          root: ctx.root,
          relPath: archivo.relPath,
          fileName: archivo.name,
          fileUrl: archivo.url,
          adapter: ctx.adapter,
          onRefresh: ctx.onRefresh,
          toast: ctx.notificar
        });
        const btnMedia = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-pack-launch': 'media-studio', title: 'Procesar o convertir con Media Studio (FFmpeg)' }, 'Media Studio');
        btnMedia.onclick = () => global.Click2ReadPacksUI.openSuiteOverlay('media-studio', {
          root: ctx.root,
          relPath: archivo.relPath,
          inputRel: archivo.relPath,
          fileName: archivo.name,
          fileUrl: archivo.url,
          adapter: ctx.adapter,
          onRefresh: ctx.onRefresh,
          toast: ctx.notificar
        });
        audioActions.append(btnWave, btnMedia);
      }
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
    extensiones: ['.mp4', '.webm', '.ogv', '.mov', '.mkv'],
    puedeEditar: false,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = '';
      const bar = el('div', { className: 'v-toolbar' });
      const msg = el('span', { className: 'muted-note' }, 'Reproductor local (' + fmtSize(archivo.size) + ')');
      const btnSub = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Cargar subtítulos (.srt / .vtt)');
      bar.append(msg, btnSub);
      if (global.Click2ReadPacksUI && typeof global.Click2ReadPacksUI.openSuiteOverlay === 'function') {
        const btnMedia = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-pack-launch': 'media-studio', title: 'Recortar, crear GIF, extraer audio o comprimir en Media Studio' }, 'Media Studio');
        btnMedia.onclick = () => global.Click2ReadPacksUI.openSuiteOverlay('media-studio', {
          root: ctx.root,
          relPath: archivo.relPath,
          inputRel: archivo.relPath,
          fileName: archivo.name,
          fileUrl: archivo.url,
          adapter: ctx.adapter,
          onRefresh: ctx.onRefresh,
          toast: ctx.notificar
        });
        bar.appendChild(btnMedia);
      }

      const videoStage = el('div', { className: 'v-video-stage' });
      const video = el('video', { controls: 'true', preload: 'metadata', playsinline: '', src: archivo.url, className: 'v-video-player' });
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
        msg.textContent = 'Este formato o códec de video no está soportado por el navegador.';
        const VC = global.Click2ReadViewerCommon || null;
        if (VC && typeof VC.showFallbackNotice === 'function') {
          VC.showFallbackNotice(contenedor, {
            title: 'Códec de video no soportado por el visor nativo',
            detail: 'Podés abrirlo con tu reproductor externo o convertirlo con Media Studio (pack opcional).',
            actions: VC.canOpenExternal && VC.canOpenExternal(ctx, archivo)
              ? [{ label: 'Abrir con app externa', primary: true, onClick: () => VC.openExternalAction(ctx, archivo) }]
              : []
          });
        }
      };
      const resumeKey = 'click2read_video_' + archivo.relPath;
      let trackObjectUrl = '';

      async function attachSubtitles(subRelPath) {
        const raw = await ctx.adapter.readText(ctx.root, subRelPath);
        const vtt = global.Click2ReadCore && global.Click2ReadCore.srtToVtt
          ? global.Click2ReadCore.srtToVtt(raw)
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
        ctx.notificar('Subtítulos cargados: ' + tr.label);
      }

      const guess = archivo.relPath.replace(/\.[^/.]+$/, '.srt');
      const guessVtt = archivo.relPath.replace(/\.[^/.]+$/, '.vtt');
      btnSub.onclick = async () => {
        const pathSub = await pickFileInFolder(ctx.adapter, ctx.root, {
          startDir: parentDir(archivo.relPath),
          extensions: ['.srt', '.vtt'],
          fallbackDefault: guess,
          title: 'Elegir subtítulos (.srt / .vtt)',
          emptyHint: 'No hay subtítulos .srt ni .vtt en esta carpeta.'
        });
        if (!pathSub || !pathSub.trim()) return;
        try { await attachSubtitles(pathSub.trim()); } catch (e) { ctx.notificar('No se pudieron cargar subtítulos: ' + e.message); }
      };

      // Autodetectar subtítulos con el mismo nombre junto al video.
      if (ctx.adapter && typeof ctx.adapter.list === 'function' && ctx.root) {
        ctx.adapter.list(ctx.root, { dir: parentDir(archivo.relPath), limit: 300 })
          .then((res) => {
            const list = (res && res.entries) || [];
            const match = list.find((e) => !e.isDir && (e.relPath.toLowerCase() === guess.toLowerCase() || e.relPath.toLowerCase() === guessVtt.toLowerCase()));
            if (match && !bar.querySelector('[data-auto-sub]')) {
              const bAuto = el('button', { className: 'pill-btn blue sm', type: 'button', 'data-auto-sub': '1' }, 'Cargar ' + match.name);
              bAuto.onclick = () => attachSubtitles(match.relPath).catch((e) => ctx.notificar('No se pudieron cargar subtítulos: ' + e.message));
              bar.appendChild(bAuto);
              if (typeof contenedor.dispatchEvent === 'function') contenedor.dispatchEvent(new CustomEvent('click2read-toolbar-sync'));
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
      };
      video.ontimeupdate = () => {
        try { localStorage.setItem(resumeKey, String(Math.floor(video.currentTime))); } catch {}
      };
      contenedor.append(bar, videoStage);
      return {
        irA(pos) { if (String(pos).startsWith('t=')) video.currentTime = Number(String(pos).slice(2)) || 0; },
        cerrar() { unbindVideoFit(); video.pause(); if (trackObjectUrl) URL.revokeObjectURL(trackObjectUrl); }
      };
    }
  });

  // 5. HTML Y SVG AISLADOS SIN RIESGO (H2-07)
  register({
    id: 'isolated-web',
    nombre: 'HTML / SVG aislado',
    extensiones: ['.html', '.htm', '.svg'],
    puedeEditar: true,
    async abrir(contenedor, archivo, ctx) {
      contenedor.textContent = '';
      const ext = String(archivo.ext || (String(archivo.name || '').match(/\.[^.]+$/) || [''])[0] || '').toLowerCase();
      const isSvg = ext === '.svg';
      const bar = el('div', { className: 'v-toolbar' });
      const notice = el('span', { className: 'muted-note' }, 'Vista aislada (sandbox) autoajustada.');
      const btnCode = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Ver / editar código fuente');
      bar.append(notice, btnCode);

      let showingOriginal = false;
      let btnOrig = null;
      if (!isSvg) {
        btnOrig = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Vista original');
        bar.appendChild(btnOrig);
      }

      if (global.Click2ReadPacksUI && typeof global.Click2ReadPacksUI.openSuiteOverlay === 'function') {
        const btnCM = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-pack-launch': 'code-studio', title: 'Abrir en Code Studio (CodeMirror 6)' }, 'CodeMirror');
        btnCM.onclick = () => global.Click2ReadPacksUI.openSuiteOverlay('code-studio', {
          root: ctx.root,
          relPath: archivo.relPath,
          fileName: archivo.name,
          adapter: ctx.adapter,
          onRefresh: ctx.onRefresh,
          toast: ctx.notificar
        });
        bar.appendChild(btnCM);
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
            btnOrig.textContent = 'Vista autoajustada';
          } else if (cachedSrcdoc) {
            iframe.removeAttribute('src');
            iframe.srcdoc = cachedSrcdoc;
            btnOrig.textContent = 'Vista original';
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
    nombre: 'Formato no previsualizable',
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
              detectedNotice: 'Detectado como texto UTF-8'
            });
          }
        } catch {}
      }
      contenedor.textContent = '';
      const wrap = el('div', { className: 'v-text-pane v-wrap-on' });
      const box = el('div', { className: 'v-subpanel', style: { overflowWrap: 'anywhere', maxWidth: '100%' } });
      box.append(
        el('h3', {}, 'No podemos previsualizar este formato dentro de la app'),
        el('p', { className: 'muted-note' }, 'El archivo no se dañó ni se modificó. Acá tenés sus datos reales:'),
        el('div', {}, 'Nombre: ' + archivo.name),
        el('div', {}, 'Ruta: ' + archivo.relPath),
        el('div', {}, 'Tamaño: ' + fmtSize(archivo.size) + ' (' + archivo.size + ' bytes)'),
        el('div', {}, 'Tipo MIME: ' + (archivo.mime || 'desconocido')),
        el('div', {}, 'Modificado: ' + (archivo.modTime || '—'))
      );
      const bar = el('div', { className: 'v-toolbar', style: { marginTop: '12px' } });
      const VC = global.Click2ReadViewerCommon || null;
      if (VC && VC.canOpenExternal && VC.canOpenExternal(ctx, archivo)) {
        const bExt = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Abrir con app externa');
        bExt.onclick = () => VC.openExternalAction(ctx, archivo);
        bar.appendChild(bExt);
      }
      const bDl = el('a', { href: ctx.adapter.fileURL(ctx.root, archivo.relPath, true), className: 'pill-btn silver sm' }, 'Descargar');
      const bHash = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Calcular SHA-256');
      const bSplit = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Partir en bloques');
      const extraOut = el('pre', { className: 'v-pre hidden', style: { marginTop: '10px' } });
      bHash.onclick = async () => {
        const h = await ctx.adapter.hashFile(ctx.root, archivo.relPath);
        extraOut.classList.remove('hidden');
        extraOut.textContent = 'SHA-256: ' + h.sha256 + '\nSHA-1:   ' + h.sha1 + '\nMD5:     ' + h.md5;
      };
      bSplit.onclick = async () => {
        const rawKb = (global.Click2ReadShell && global.Click2ReadShell.promptDialog)
          ? await global.Click2ReadShell.promptDialog('Partir archivo en bloques', 'Tamaño de cada parte en KB (mínimo 2 KB):', '1024')
          : prompt('Tamaño de cada parte en KB (mínimo 2 KB):', '1024');
        const mb = Number(rawKb || '0');
        if (!mb || mb < 2) return;
        const res = await ctx.adapter.splitFile(ctx.root, archivo.relPath, mb * 1024, '');
        extraOut.classList.remove('hidden');
        extraOut.textContent = 'Creadas ' + res.manifest.parts.length + ' partes.\nManifiesto: ' + res.manifestRelPath + '\nSHA-256 original: ' + res.manifest.sha256;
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
