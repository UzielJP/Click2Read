'use strict';
/* Suite modular bajo demanda: office-wasm (cargada solo al abrirla). */
(function (global) {
  'use strict';

  function createSuite(ctx) {
    const populateFolderFileSelect = ctx.populateFolderFileSelect;
    const makeProgressWidget = ctx.makeProgressWidget;
    const PACK_RUNTIME_ASSETS = ctx.PACK_RUNTIME_ASSETS;
    const el = ctx.el;
    const clearNode = ctx.clearNode;
    const makeSuffixedRelPath = ctx.makeSuffixedRelPath;
    const triggerLocalDownload = ctx.triggerLocalDownload;
    const getFileAdapter = ctx.getFileAdapter;
    const resolveActiveRoot = ctx.resolveActiveRoot;
    const saveBinaryCopySafe = ctx.saveBinaryCopySafe;
    const fetchLocalFileArrayBuffer = ctx.fetchLocalFileArrayBuffer;

  // 15. SUITE 8: OFFICE WASM (ZETAJS / LIBREOFFICE WEBASSEMBLY AISLADO)
  // ============================================================================

  function mountOfficeWasmStudio(doc, host, pack, entryUrl, client, opts) {
    const assets = PACK_RUNTIME_ASSETS['office-wasm'];
    const notify = typeof opts.toast === 'function' ? opts.toast : () => {};
    let iframe = null;
    let msgListener = null;
    let activePdfHandle = null;
    let lastPdfBytes = null;
    let currentFileName = opts.relPath || opts.fileName || '';
    let pendingPayload = null;
    let hostReady = false;

    const warn = el(doc, 'div', {
      className: 'info-note',
      textContent: 'LibreOffice WebAssembly (zetajs · ~384 MB RAM estimados). Corre aislado en un iframe con COOP/COEP para abrir .pub, .doc, .ppt, .odp y .odt sin instalar LibreOffice. Cerrá o deshabilitá el pack al terminar para liberar RAM.'
    });

    const folderSel = el(doc, 'select', { className: 'aero-select sm', 'aria-label': 'Documento Office de la carpeta' }, [
      el(doc, 'option', { value: '', textContent: currentFileName ? ('Actual: ' + currentFileName) : 'Elegir documento Office de la carpeta…' })
    ]);
    populateFolderFileSelect(doc, folderSel, opts, ['.pub', '.doc', '.ppt', '.odp', '.odt', '.pptx', '.docx', '.xlsx', '.rtf']);

    const fileInput = el(doc, 'input', { type: 'file', accept: '.pub,.doc,.ppt,.odp,.odt,.pptx,.docx,.xlsx,.rtf', 'aria-label': 'Documento Office local' });
    const progress = makeProgressWidget(doc);
    const status = el(doc, 'div', { className: 'muted-note', textContent: 'Listo para iniciar el entorno aislado Office WASM.' });
    const frameStage = el(doc, 'div', { 'data-office-wasm-mount': entryUrl });
    const pdfStage = el(doc, 'div', { className: 'v-subpanel hidden' });

    let reqSeq = 0;

    function resolveTargetOrigin() {
      try {
        const hostUrl = client.packFileUrl('office-wasm', assets.hostHtml);
        if (/^https?:\/\//i.test(hostUrl)) return new URL(hostUrl).origin;
      } catch (_) {}
      const cfg = client.getConfig ? client.getConfig() : null;
      if (cfg && cfg.baseURL) {
        try { return new URL(cfg.baseURL).origin; } catch (_) {}
      }
      if (global.location && global.location.origin && global.location.origin !== 'null') {
        return global.location.origin;
      }
      return '';
    }

    function sendConvertToHost(fileName, arrayBuffer) {
      if (!iframe || !iframe.contentWindow) return;
      const targetOrigin = resolveTargetOrigin();
      if (!targetOrigin) return;
      const copy = arrayBuffer.slice(0);
      reqSeq += 1;
      iframe.contentWindow.postMessage({
        type: 'suiso-office-convert',
        id: 'off-' + Date.now() + '-' + reqSeq,
        name: fileName || 'documento.odt',
        buffer: copy
      }, targetOrigin, [copy]);
      progress.set(25);
      status.textContent = 'Convirtiendo "' + fileName + '" en Office WASM (COOP/COEP)…';
    }

    async function renderConvertedPdf(pdfBytes, srcFileName) {
      lastPdfBytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
      progress.set(100);
      clearNode(pdfStage);
      pdfStage.className = 'v-subpanel';

      const saveBar = el(doc, 'div', { className: 'v-toolbar', style: { marginBottom: '8px' } }, [
        el(doc, 'strong', { textContent: 'Documento convertido a PDF offline (' + Math.round(lastPdfBytes.byteLength / 1024) + ' KB)' }),
        el(doc, 'button', {
          type: 'button',
          className: 'pill-btn green sm',
          textContent: 'Guardar copia PDF en carpeta',
          onclick: async () => {
            const outRel = makeSuffixedRelPath(srcFileName || 'documento', 'office-wasm', '.pdf');
            await saveBinaryCopySafe(opts, outRel, lastPdfBytes, 'application/pdf', 'convertido con Office WASM');
          }
        }),
        el(doc, 'button', {
          type: 'button',
          className: 'pill-btn silver sm',
          textContent: 'Descargar PDF',
          onclick: () => triggerLocalDownload(new Blob([lastPdfBytes], { type: 'application/pdf' }), makeSuffixedRelPath(srcFileName || 'documento', 'office-wasm', '.pdf').split('/').pop(), 'application/pdf')
        })
      ]);
      const pdfHost = el(doc, 'div', { style: { minHeight: '480px', display: 'flex', flexDirection: 'column', gap: '8px' } });
      pdfStage.appendChild(saveBar);
      pdfStage.appendChild(pdfHost);

      if (activePdfHandle && typeof activePdfHandle.cerrar === 'function') {
        try { activePdfHandle.cerrar(); } catch (_) {}
        activePdfHandle = null;
      }
      if (global.Click2ReadViewers && typeof global.Click2ReadViewers.renderPDFViewer === 'function') {
        activePdfHandle = await global.Click2ReadViewers.renderPDFViewer(pdfHost, {
          name: (srcFileName || 'documento') + '.pdf',
          relPath: (srcFileName || 'documento') + '.pdf'
        }, {
          root: resolveActiveRoot(opts),
          adapter: getFileAdapter(opts),
          notificar: notify
        }, {
          badgeText: 'Office WASM -> PDF.js offline',
          downloadUrl: false,
          enablePdfLibStudio: false,
          loadBuffer: async () => lastPdfBytes.buffer.slice(lastPdfBytes.byteOffset, lastPdfBytes.byteOffset + lastPdfBytes.byteLength)
        });
      } else {
        pdfHost.textContent = 'PDF generado (' + lastPdfBytes.byteLength + ' bytes). Usá el botón "Descargar PDF" o "Guardar copia PDF".';
      }
    }

    function ensureIframeMounted() {
      if (iframe) return;
      const hostUrl = client.packFileUrl('office-wasm', assets.hostHtml);
      iframe = el(doc, 'iframe', {
        src: hostUrl,
        title: 'Office WASM aislado (COOP/COEP)',
        className: 'click2read-office-frame',
        allow: 'cross-origin-isolated'
      });
      clearNode(frameStage);
      frameStage.appendChild(iframe);

      const expectedOrigin = resolveTargetOrigin();

      msgListener = (ev) => {
        if (!iframe || ev.source !== iframe.contentWindow) return;
        if (expectedOrigin && ev.origin && ev.origin !== expectedOrigin) return;
        const msg = ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'suiso-office-ready' || msg.type === 'ready') {
          hostReady = true;
          status.textContent = 'Entorno aislado Office WASM (LibreOffice + zetajs) listo.';
          if (pendingPayload) {
            const p = pendingPayload;
            pendingPayload = null;
            sendConvertToHost(p.fileName, p.buffer);
          }
        } else if (msg.type === 'suiso-office-progress' || msg.type === 'progress') {
          progress.set(msg.percent || 55);
          status.textContent = msg.status || msg.message || 'Procesando en Office WASM…';
        } else if ((msg.type === 'suiso-office-result' && msg.pdfBuffer) || (msg.type === 'pdf' && msg.buffer)) {
          const rawBuf = msg.pdfBuffer || msg.buffer;
          status.textContent = 'Conversión completada en Office WASM.';
          renderConvertedPdf(new Uint8Array(rawBuf), msg.name || msg.fileName || currentFileName);
        } else if (msg.type === 'rendered') {
          progress.set(100);
          status.textContent = msg.message || 'Documento renderizado en Office WASM.';
        } else if (msg.type === 'suiso-office-error' || msg.type === 'error') {
          progress.hide();
          status.textContent = 'Office WASM: ' + (msg.error || msg.message || 'No se pudo convertir el documento.');
          notify(status.textContent);
        }
      };
      if (typeof global.addEventListener === 'function') {
        global.addEventListener('message', msgListener);
      }
    }

    async function openDocumentBuffer(fileName, arrayBuffer) {
      currentFileName = fileName;
      ensureIframeMounted();
      if (hostReady) {
        sendConvertToHost(fileName, arrayBuffer);
      } else {
        pendingPayload = { fileName: fileName, buffer: arrayBuffer };
        progress.set(10);
        status.textContent = 'Iniciando motor aislado Office WASM para "' + fileName + '"…';
      }
    }

    const btnOpen = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn blue sm',
      'data-action': 'office-open',
      textContent: 'Abrir / Convertir documento',
      onclick: async () => {
        try {
          const localFile = fileInput.files && fileInput.files[0];
          if (localFile) {
            await openDocumentBuffer(localFile.name, await localFile.arrayBuffer());
            return;
          }
          const rel = folderSel.value || opts.relPath || '';
          const adapter = getFileAdapter(opts);
          const root = resolveActiveRoot(opts);
          const targetUrl = (rel && adapter && root) ? adapter.fileURL(root, rel, false) : (opts.fileUrl || '');
          if (!targetUrl) {
            status.textContent = 'Elegí un documento (.pub, .doc, .ppt, .odp, .odt) primero.';
            return;
          }
          const ab = await fetchLocalFileArrayBuffer(targetUrl, opts);
          await openDocumentBuffer(rel || opts.fileName || 'documento', ab);
        } catch (err) {
          status.textContent = 'Error leyendo documento: ' + err.message;
        }
      }
    });

    host.appendChild(warn);
    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [folderSel, fileInput, btnOpen]));
    host.appendChild(progress.wrap);
    host.appendChild(status);
    host.appendChild(pdfStage);
    host.appendChild(frameStage);

    // Si vino con un archivo ya abierto desde viewers-extra.js, iniciar automáticamente.
    if (opts.fileUrl || (opts.relPath && getFileAdapter(opts) && resolveActiveRoot(opts))) {
      const adapter = getFileAdapter(opts);
      const url = opts.fileUrl || adapter.fileURL(resolveActiveRoot(opts), opts.relPath, false);
      fetchLocalFileArrayBuffer(url, opts)
        .then((ab) => openDocumentBuffer(opts.relPath || opts.fileName || 'documento', ab))
        .catch((err) => { status.textContent = 'Listo para abrir documento (' + err.message + ').'; });
    }

    return {
      entryUrl: entryUrl,
      destroy: () => {
        if (activePdfHandle && typeof activePdfHandle.cerrar === 'function') {
          try { activePdfHandle.cerrar(); } catch (_) {}
          activePdfHandle = null;
        }
        if (msgListener && typeof global.removeEventListener === 'function') {
          global.removeEventListener('message', msgListener);
          msgListener = null;
        }
        if (iframe) {
          try {
            const targetOrigin = resolveTargetOrigin();
            if (iframe.contentWindow && targetOrigin) {
              iframe.contentWindow.postMessage({ type: 'suiso-office-shutdown' }, targetOrigin);
            }
          } catch (_) {}
          try { iframe.src = 'about:blank'; } catch (_) {}
          try { if (iframe.parentNode) iframe.parentNode.removeChild(iframe); } catch (_) {}
          iframe = null;
        }
        pendingPayload = null;
        hostReady = false;
      }
    };
  }

  // ============================================================================

    return mountOfficeWasmStudio;
  }

  global.__Click2ReadPacksSuiteFactories = global.__Click2ReadPacksSuiteFactories || {};
  global.__Click2ReadPacksSuiteFactories['office-wasm'] = createSuite;
  if (typeof module === 'object' && module.exports) {
    module.exports = createSuite;
  }
})(typeof window !== 'undefined' ? window : globalThis);
