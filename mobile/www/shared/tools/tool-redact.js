'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

/* Módulo de herramienta local Fider: redact */
(function (global) {
  'use strict';

  function init(C) {
    const sanitizeFilename = C.sanitizeFilename;
    const joinRelPath = C.joinRelPath;
    const dirOfRel = C.dirOfRel;
    const splitStemExt = C.splitStemExt;
    const FiderSendTo = C.FiderSendTo;
    const ToolsAPI = C.ToolsAPI;
    const showToast = C.showToast;
    const triggerDownloadBlob = C.triggerDownloadBlob;
    const getActiveExplorerContext = C.getActiveExplorerContext;
    const el = C.el;
    const makeInfoNote = C.makeInfoNote;

  // 12. PANEL: REDACTOR DE DATOS SENSIBLES ("Tapar datos") -> PNG SIN EXIF
  // ==========================================================================

  function renderRedactorPanel(host, opts) {
    const o = opts || {};
    const ctx = getActiveExplorerContext();
    const root = o.root || ctx.root;

    host.textContent = '';
    host.appendChild(makeInfoNote(
      uiText('Tapar datos sensibles (PNG plano sin EXIF):'),
      uiText('Arrastrá rectángulos sobre patentes, documentos, rostros o teléfonos. Al exportar se aplana a un PNG nuevo con cero metadatos EXIF/GPS y tu foto original queda intacta.')
    ));

    const bar = el('div', 'v-toolbar');
    const filePicker = el('input');
    filePicker.type = 'file';
    filePicker.accept = 'image/*';
    const modeSel = el('select', 'aero-select sm');
    [['solid', uiText('Rectángulo negro sólido')], ['blur', uiText('Desenfoque mosaico irreversible')]].forEach(([v, l]) => {
      const opt = el('option', '', l);
      opt.value = v;
      modeSel.appendChild(opt);
    });
    const btnUndoRect = el('button', 'btn small', uiText('↶ Deshacer rectángulo'));
    btnUndoRect.type = 'button';
    const btnClear = el('button', 'btn small', uiText('Limpiar'));
    btnClear.type = 'button';
    const btnSave = el('button', 'pill-btn green sm', uiText('💾 Guardar copia PNG sin EXIF'));
    btnSave.type = 'button';
    btnSave.disabled = true;
    const btnSend = el('button', 'pill-btn blue sm', uiText('➜ Enviar a…'));
    btnSend.type = 'button';
    btnSend.disabled = true;
    bar.append(filePicker, modeSel, btnUndoRect, btnClear, btnSave, btnSend);

    const status = el('div', 'muted-note');
    status.style.marginBottom = '8px';
    const stage = el('div', 'v-subpanel');
    stage.style.textAlign = 'center';
    stage.style.overflow = 'auto';

    const canvas = el('canvas');
    canvas.style.maxWidth = '100%';
    canvas.style.maxHeight = '58vh';
    canvas.style.cursor = 'crosshair';
    canvas.style.touchAction = 'none';
    canvas.style.borderRadius = '8px';
    canvas.style.border = '1px solid #b8d1e3';
    stage.appendChild(canvas);

    const sendHost = el('div');
    host.append(bar, status, stage, sendHost);

    let loadedImg = null;
    let sourceName = 'imagen.png';
    let sourceRelPath = '';
    const rects = [];
    let drawing = null;

    function applyPixelate(ctx2d, x, y, w, h) {
      const sx = Math.max(0, Math.floor(x));
      const sy = Math.max(0, Math.floor(y));
      const sw = Math.min(ctx2d.canvas.width - sx, Math.ceil(w));
      const sh = Math.min(ctx2d.canvas.height - sy, Math.ceil(h));
      if (sw <= 0 || sh <= 0) return;
      const imgData = ctx2d.getImageData(sx, sy, sw, sh);
      const d = imgData.data;
      const block = Math.max(10, Math.round(Math.min(ctx2d.canvas.width, ctx2d.canvas.height) / 36));
      for (let by = 0; by < sh; by += block) {
        for (let bx = 0; bx < sw; bx += block) {
          let r = 0, g = 0, b = 0, a = 0, cnt = 0;
          const maxY = Math.min(sh, by + block);
          const maxX = Math.min(sw, bx + block);
          for (let py = by; py < maxY; py++) {
            for (let px = bx; px < maxX; px++) {
              const i = (py * sw + px) * 4;
              r += d[i]; g += d[i + 1]; b += d[i + 2]; a += d[i + 3];
              cnt++;
            }
          }
          if (cnt === 0) continue;
          r = Math.round(r / cnt); g = Math.round(g / cnt); b = Math.round(b / cnt); a = Math.round(a / cnt);
          for (let py = by; py < maxY; py++) {
            for (let px = bx; px < maxX; px++) {
              const i = (py * sw + px) * 4;
              d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a;
            }
          }
        }
      }
      ctx2d.putImageData(imgData, sx, sy);
    }

    function redraw() {
      if (!loadedImg) return;
      const c2 = canvas.getContext('2d');
      c2.clearRect(0, 0, canvas.width, canvas.height);
      c2.drawImage(loadedImg, 0, 0, canvas.width, canvas.height);

      const all = drawing ? rects.concat([drawing]) : rects;
      all.forEach((rc) => {
        const x = Math.min(rc.x1, rc.x2);
        const y = Math.min(rc.y1, rc.y2);
        const w = Math.abs(rc.x2 - rc.x1);
        const h = Math.abs(rc.y2 - rc.y1);
        if (w < 2 || h < 2) return;
        if (rc.mode === 'blur') {
          applyPixelate(c2, x, y, w, h);
        } else {
          c2.fillStyle = '#000000';
          c2.fillRect(x, y, w, h);
        }
      });
      status.textContent = sourceName + ' (' + canvas.width + '×' + canvas.height + ' px) · ' + rects.length + ' zona(s) tapada(s).';
    }

    function pointerPos(ev) {
      const box = canvas.getBoundingClientRect();
      const scaleX = canvas.width / Math.max(1, box.width);
      const scaleY = canvas.height / Math.max(1, box.height);
      return {
        x: (ev.clientX - box.left) * scaleX,
        y: (ev.clientY - box.top) * scaleY
      };
    }

    canvas.addEventListener('pointerdown', (ev) => {
      if (!loadedImg) return;
      canvas.setPointerCapture(ev.pointerId);
      const pt = pointerPos(ev);
      drawing = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, mode: modeSel.value };
      redraw();
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!drawing) return;
      const pt = pointerPos(ev);
      drawing.x2 = pt.x;
      drawing.y2 = pt.y;
      redraw();
    });
    const finishDraw = () => {
      if (!drawing) return;
      if (Math.abs(drawing.x2 - drawing.x1) >= 4 && Math.abs(drawing.y2 - drawing.y1) >= 4) {
        rects.push(drawing);
      }
      drawing = null;
      redraw();
    };
    canvas.addEventListener('pointerup', finishDraw);
    canvas.addEventListener('pointercancel', finishDraw);

    async function loadImageFromBlob(blob, name, relPath) {
      sourceName = sanitizeFilename(name, 'imagen.png');
      sourceRelPath = relPath || '';
      const url = URL.createObjectURL(blob);
      try {
        const img = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error(uiText('No se pudo decodificar la imagen.')));
          im.src = url;
        });
        loadedImg = img;
        rects.length = 0;
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        btnSave.disabled = false;
        btnSend.disabled = false;
        redraw();
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    filePicker.onchange = () => {
      const f = filePicker.files && filePicker.files[0];
      if (f) loadImageFromBlob(f, f.name, '').catch((e) => showToast(e.message));
    };

    btnUndoRect.onclick = () => { rects.pop(); redraw(); };
    btnClear.onclick = () => { rects.length = 0; redraw(); };

    async function exportFlatPNG() {
      if (!loadedImg) throw new Error(uiText('Cargá una imagen primero.'));
      redraw();
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(uiText('Error exportando PNG.')))), 'image/png');
      });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const parts = splitStemExt(sourceName, false, false);
      const outName = parts.stem + '-tapado.png';
      return { blob, bytes, name: outName, mime: 'image/png' };
    }

    btnSave.onclick = async () => {
      btnSave.disabled = true;
      try {
        const exp = await exportFlatPNG();
        const dir = sourceRelPath ? dirOfRel(sourceRelPath) : ctx.dir;
        const targetRel = joinRelPath(dir, exp.name);
        if (root) {
          await ToolsAPI.saveBinaryCopy(root, targetRel, exp.bytes, uiText('imagen redactada sin EXIF'));
          showToast(uiText('Guardada copia limpia sin EXIF: ') + targetRel);
          if (ctx.refresh) ctx.refresh();
        } else {
          triggerDownloadBlob(exp.blob, exp.name);
          showToast(uiText('Descargada copia PNG sin EXIF.'));
        }
      } catch (err) {
        showToast(err.message);
      } finally {
        btnSave.disabled = false;
      }
    };

    btnSend.onclick = async () => {
      try {
        const exp = await exportFlatPNG();
        FiderSendTo.openMenu(Object.assign(exp, { root, source: 'redactor' }), sendHost);
      } catch (err) {
        showToast(err.message);
      }
    };

    if (o.payload) {
      FiderSendTo.ensureBlob(o.payload)
        .then((blob) => loadImageFromBlob(blob, o.payload.name || 'imagen.png', o.payload.relPath || ''))
        .catch((err) => { status.textContent = err.message; });
    } else {
      status.textContent = uiText('Elegí una foto o enviala desde el visor de imágenes para tapar datos sensibles.');
    }
  }

  // ==========================================================================

    return {
      renderRedactorPanel
    };
  }

  global.__FiderToolFactories = global.__FiderToolFactories || {};
  global.__FiderToolFactories['redact'] = init;
  if (typeof module !== 'undefined' && module.exports) module.exports = init;
})(typeof window !== 'undefined' ? window : globalThis);
