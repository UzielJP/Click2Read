'use strict';
/* Suite modular bajo demanda: ocr-studio (cargada solo al abrirla). */
(function (global) {
  'use strict';

  function createSuite(ctx) {
    const populateFolderFileSelect = ctx.populateFolderFileSelect;
    const makeProgressWidget = ctx.makeProgressWidget;
    const PACK_RUNTIME_ASSETS = ctx.PACK_RUNTIME_ASSETS;
    const el = ctx.el;
    const makeSuffixedRelPath = ctx.makeSuffixedRelPath;
    const getFileAdapter = ctx.getFileAdapter;
    const resolveActiveRoot = ctx.resolveActiveRoot;
    const saveTextCopySafe = ctx.saveTextCopySafe;
    const fetchLocalFileArrayBuffer = ctx.fetchLocalFileArrayBuffer;
    const loadPackScript = ctx.loadPackScript;
    const createTokenizedWorkerBlobUrl = ctx.createTokenizedWorkerBlobUrl;

  // 8. SUITE 1: OCR STUDIO (TESSERACT.JS 100% OFFLINE)
  // ============================================================================

  function mountOCRStudio(doc, host, pack, entryUrl, client, opts) {
    const assets = PACK_RUNTIME_ASSETS['ocr-studio'];
    const notify = typeof opts.toast === 'function' ? opts.toast : () => {};
    let activeWorker = null;
    let workerShimHandle = null;
    let previewObjUrl = '';
    let destroyed = false;

    const langSel = el(doc, 'select', { className: 'aero-select sm', 'aria-label': 'Idioma OCR' }, [
      el(doc, 'option', { value: 'spa', textContent: 'Español (spa)' }),
      el(doc, 'option', { value: 'eng', textContent: 'Inglés (eng)' }),
      el(doc, 'option', { value: 'spa+eng', textContent: 'Español + Inglés (spa+eng)' })
    ]);
    const folderSel = el(doc, 'select', { className: 'aero-select sm', 'aria-label': 'Archivo de la carpeta activa' }, [
      el(doc, 'option', { value: '', textContent: opts.relPath ? ('Actual: ' + opts.relPath) : 'Elegir imagen/PDF de la carpeta…' })
    ]);
    if (opts.relPath) {
      folderSel.appendChild(el(doc, 'option', { value: opts.relPath, textContent: '📄 ' + opts.relPath, selected: true }));
    }
    populateFolderFileSelect(doc, folderSel, opts, ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff', '.pdf']);

    const fileInput = el(doc, 'input', { type: 'file', accept: 'image/*,.pdf', 'aria-label': 'Archivo local para OCR' });
    const pdfPageInp = el(doc, 'input', {
      type: 'number',
      className: 'aero-input sm',
      min: '1',
      value: String(opts.pageNumber || 1),
      style: { width: '76px' },
      title: 'Número de página si es PDF',
      'aria-label': 'Página PDF para OCR'
    });
    const progress = makeProgressWidget(doc);
    const status = el(doc, 'div', {
      className: 'info-note',
      textContent: 'Tesseract.js offline listo (sin internet). Elegí una imagen o página PDF y tocá "Reconocer texto".'
    });
    const previewImg = el(doc, 'img', { className: 'click2read-ocr-preview hidden', alt: 'Vista previa para OCR' });
    const output = el(doc, 'textarea', {
      className: 'aero-input',
      rows: '10',
      placeholder: 'El texto reconocido aparecerá acá…',
      'aria-label': 'Texto extraído por OCR'
    });

    if (opts.imageDataUrl) {
      previewImg.src = opts.imageDataUrl;
      previewImg.className = 'click2read-ocr-preview';
    } else if (opts.fileUrl && !/\.pdf(\?|$)/i.test(opts.relPath || opts.fileName || '')) {
      previewImg.src = opts.fileUrl;
      previewImg.className = 'click2read-ocr-preview';
    }

    async function resolveInputImageSource() {
      const localFile = fileInput.files && fileInput.files[0];
      if (localFile) {
        if (/\.pdf$/i.test(localFile.name || '') || localFile.type === 'application/pdf') {
          return renderPdfPageToCanvas(await localFile.arrayBuffer(), Number(pdfPageInp.value) || 1);
        }
        if (previewObjUrl) { try { URL.revokeObjectURL(previewObjUrl); } catch (_) {} }
        previewObjUrl = URL.createObjectURL(localFile);
        previewImg.src = previewObjUrl;
        previewImg.className = 'click2read-ocr-preview';
        return localFile;
      }
      if (opts.imageDataUrl && (!folderSel.value || folderSel.value === opts.relPath)) {
        return opts.imageDataUrl;
      }
      if (opts.fileBlob) {
        return opts.fileBlob;
      }
      const rel = folderSel.value || opts.relPath || '';
      const adapter = getFileAdapter(opts);
      const root = resolveActiveRoot(opts);
      const targetUrl = (rel && adapter && root)
        ? adapter.fileURL(root, rel, false)
        : (opts.fileUrl || '');
      if (!targetUrl) {
        throw new Error('Elegí primero una imagen o un archivo PDF.');
      }
      if (/\.pdf$/i.test(rel || opts.fileName || '')) {
        const ab = await fetchLocalFileArrayBuffer(targetUrl, opts);
        return renderPdfPageToCanvas(ab, Number(pdfPageInp.value) || 1);
      }
      const ab = await fetchLocalFileArrayBuffer(targetUrl, opts);
      const blob = new Blob([ab]);
      if (previewObjUrl) { try { URL.revokeObjectURL(previewObjUrl); } catch (_) {} }
      previewObjUrl = URL.createObjectURL(blob);
      previewImg.src = previewObjUrl;
      previewImg.className = 'click2read-ocr-preview';
      return blob;
    }

    async function renderPdfPageToCanvas(arrayBuffer, pageNum) {
      if (!global.Click2ReadVendor || typeof global.Click2ReadVendor.loadPDFJS !== 'function') {
        throw new Error('PDF.js local no disponible para rasterizar la página PDF.');
      }
      status.textContent = 'Renderizando página ' + pageNum + ' del PDF para OCR…';
      const pdfjsLib = await global.Click2ReadVendor.loadPDFJS();
      const pdfDoc = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer), useSystemFonts: true }).promise;
      try {
        const clamped = Math.max(1, Math.min(pdfDoc.numPages, Number(pageNum) || 1));
        const page = await pdfDoc.getPage(clamped);
        const vp = page.getViewport({ scale: 2.0 });
        const cv = doc.createElement('canvas');
        cv.width = Math.max(1, Math.floor(vp.width));
        cv.height = Math.max(1, Math.floor(vp.height));
        const c2d = cv.getContext('2d', { alpha: false });
        await page.render({ canvasContext: c2d, viewport: vp }).promise;
        try {
          previewImg.src = cv.toDataURL('image/png');
          previewImg.className = 'click2read-ocr-preview';
        } catch (_) {}
        return cv;
      } finally {
        try { pdfDoc.destroy(); } catch (_) {}
      }
    }

    async function terminateWorker() {
      if (activeWorker) {
        try { await activeWorker.terminate(); } catch (_) {}
        activeWorker = null;
      }
      if (workerShimHandle) {
        workerShimHandle.revoke();
        workerShimHandle = null;
      }
    }

    const btnRun = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn blue sm',
      'data-action': 'ocr-run',
      textContent: 'Reconocer texto (OCR)',
      onclick: async () => {
        btnRun.disabled = true;
        progress.set(5);
        try {
          if (typeof opts.onRunOCR === 'function') {
            const text = await opts.onRunOCR({ lang: langSel.value, file: fileInput.files && fileInput.files[0], entryUrl: entryUrl });
            output.value = String(text || '');
            progress.set(100);
            status.textContent = 'OCR completado localmente.';
            return;
          }
          const sourceInput = await resolveInputImageSource();
          status.textContent = 'Cargando motor Tesseract.js offline…';
          await loadPackScript(client, 'ocr-studio', assets.script, doc, opts);
          const Tesseract = opts.tesseract || global.Tesseract;
          if (!Tesseract || typeof Tesseract.createWorker !== 'function') {
            throw new Error('Tesseract.js no expuso createWorker().');
          }
          await terminateWorker();
          workerShimHandle = await createTokenizedWorkerBlobUrl(client, 'ocr-studio', assets.worker, opts);
          const baseOrigin = (global.location && global.location.origin) ? global.location.origin : '';
          const packBase = client.packBaseUrl('ocr-studio');
          const absBase = /^https?:\/\//i.test(packBase) ? packBase : (baseOrigin + packBase);
          const supportsSimd = (() => {
            try {
              return typeof global.WebAssembly === 'object' && typeof global.WebAssembly.validate === 'function' &&
                global.WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
            } catch (_) { return false; }
          })();
          const corePath = absBase + (supportsSimd && assets.coreSimd ? assets.coreSimd : assets.core);
          const langPath = absBase + assets.langDir;

          status.textContent = 'Inicializando worker Tesseract (' + langSel.value + ')…';
          activeWorker = await Tesseract.createWorker(langSel.value, 1, {
            workerPath: workerShimHandle.url,
            corePath: corePath,
            langPath: langPath,
            gzip: true,
            cacheMethod: 'none',
            logger: (m) => {
              if (destroyed || !m) return;
              const pct = Math.round((Number(m.progress) || 0) * 100);
              progress.set(pct);
              status.textContent = (m.status || 'Procesando OCR') + ' (' + pct + '%)';
            }
          });
          if (destroyed) {
            await terminateWorker();
            return;
          }
          const result = await activeWorker.recognize(sourceInput);
          const text = (result && result.data && result.data.text) ? result.data.text : '';
          const conf = result && result.data && typeof result.data.confidence === 'number'
            ? (' · confianza ' + Math.round(result.data.confidence) + '%')
            : '';
          output.value = text;
          progress.set(100);
          status.textContent = 'OCR completado localmente (' + text.length + ' caracteres' + conf + ').';
          await terminateWorker();
        } catch (err) {
          progress.hide();
          status.textContent = 'Error en OCR: ' + (err && err.message ? err.message : String(err));
          notify(status.textContent);
        } finally {
          btnRun.disabled = false;
        }
      }
    });

    const btnCopy = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn silver sm',
      'data-action': 'ocr-copy',
      textContent: 'Copiar texto',
      onclick: async () => {
        if (!output.value) { notify('Todavía no hay texto reconocido.'); return; }
        try {
          if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
            await global.navigator.clipboard.writeText(output.value);
            notify('Texto copiado al portapapeles.');
          }
        } catch (err) {
          notify('No se pudo copiar: ' + err.message);
        }
      }
    });

    const btnSaveTxt = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn green sm',
      'data-action': 'ocr-save-txt',
      textContent: 'Guardar copia .txt',
      onclick: async () => {
        if (!output.value.trim()) { notify('No hay texto para guardar.'); return; }
        try {
          const baseName = folderSel.value || opts.relPath || (fileInput.files && fileInput.files[0] && fileInput.files[0].name) || 'documento';
          const outRel = makeSuffixedRelPath(baseName, 'ocr', '.txt');
          const res = await saveTextCopySafe(opts, outRel, output.value, 'texto extraído offline con OCR Studio (Tesseract.js)');
          status.textContent = 'Copia guardada en ' + res.relPath + ' (original intacto).';
        } catch (err) {
          status.textContent = 'Error guardando .txt: ' + err.message;
        }
      }
    });

    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [folderSel, fileInput, el(doc, 'span', { className: 'muted-note', textContent: 'Pág. PDF:' }), pdfPageInp, langSel, btnRun]));
    host.appendChild(progress.wrap);
    host.appendChild(status);
    host.appendChild(previewImg);
    host.appendChild(output);
    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [btnCopy, btnSaveTxt]));

    return {
      getLanguage: () => langSel.value,
      getText: () => output.value,
      destroy: () => {
        destroyed = true;
        terminateWorker();
        if (previewObjUrl) { try { URL.revokeObjectURL(previewObjUrl); } catch (_) {} previewObjUrl = ''; }
      }
    };
  }

  // ============================================================================

    return mountOCRStudio;
  }

  global.__Click2ReadPacksSuiteFactories = global.__Click2ReadPacksSuiteFactories || {};
  global.__Click2ReadPacksSuiteFactories['ocr-studio'] = createSuite;
  if (typeof module === 'object' && module.exports) {
    module.exports = createSuite;
  }
})(typeof window !== 'undefined' ? window : globalThis);
