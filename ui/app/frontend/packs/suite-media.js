'use strict';
/* Suite modular bajo demanda: media-studio (cargada solo al abrirla). */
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
    const buildFFmpegRunPayload = ctx.buildFFmpegRunPayload;
    const buildFFmpegWasmArgs = ctx.buildFFmpegWasmArgs;
    const guessMediaMime = ctx.guessMediaMime;
    const loadPackScript = ctx.loadPackScript;
    const fetchPackAssetBlobUrl = ctx.fetchPackAssetBlobUrl;


  function mountMediaStudio(doc, host, pack, entryUrl, client, ffmpegInfo, opts) {
    const assets = PACK_RUNTIME_ASSETS['media-studio'];
    const notify = typeof opts.toast === 'function' ? opts.toast : () => {};
    const hasNative = Boolean(ffmpegInfo && ffmpegInfo.available);
    const hasWasm = Boolean(pack.installed && pack.verified && pack.enabled);
    let activeEngine = hasNative ? 'native' : 'wasm';
    let wasmInstance = null;
    let wasmRevokers = [];
    let lastResultBlob = null;
    let lastResultName = '';
    let lastResultMime = '';
    let previewUrl = '';

    const engineBadge = el(doc, 'span', {
      className: hasNative ? 'status-pill ok' : 'status-pill',
      textContent: hasNative
        ? ('Motor híbrido: FFmpeg nativo PC (' + (ffmpegInfo.version || 'listo') + ')')
        : 'Motor híbrido: FFmpeg WASM offline'
    });

    const engineSel = el(doc, 'select', {
      className: 'aero-select sm',
      'aria-label': 'Motor multimedia',
      onchange: () => { activeEngine = engineSel.value; }
    }, [
      el(doc, 'option', { value: 'native', textContent: 'FFmpeg nativo PC', disabled: !hasNative, selected: activeEngine === 'native' }),
      el(doc, 'option', { value: 'wasm', textContent: 'FFmpeg WASM offline', disabled: !hasWasm, selected: activeEngine === 'wasm' })
    ]);

    const opSel = el(doc, 'select', { className: 'aero-select sm', 'aria-label': 'Operación multimedia' }, [
      el(doc, 'option', { value: 'trim', textContent: 'Recortar (trim)' }),
      el(doc, 'option', { value: 'extract-audio', textContent: 'Extraer audio (extract-audio)' }),
      el(doc, 'option', { value: 'gif', textContent: 'Crear GIF (gif)' }),
      el(doc, 'option', { value: 'compress', textContent: 'Comprimir video (compress)' }),
      el(doc, 'option', { value: 'convert', textContent: 'Convertir formato (convert)' })
    ]);

    const rootInput = el(doc, 'input', { type: 'text', className: 'aero-input sm', value: resolveActiveRoot(opts), placeholder: 'Carpeta raíz (root)' });
    const inInput = el(doc, 'input', { type: 'text', className: 'aero-input sm', value: opts.inputRel || opts.relPath || '', placeholder: 'Archivo relativo (ej. video.mp4)' });
    const folderSel = el(doc, 'select', {
      className: 'aero-select sm',
      'aria-label': 'Multimedia de la carpeta activa',
      onchange: () => { if (folderSel.value) inInput.value = folderSel.value; }
    }, [
      el(doc, 'option', { value: '', textContent: 'Elegir archivo de la carpeta…' })
    ]);
    populateFolderFileSelect(doc, folderSel, opts, ['.mp4', '.webm', '.mov', '.mkv', '.ogv', '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac']);

    const localFileInput = el(doc, 'input', { type: 'file', accept: 'video/*,audio/*', 'aria-label': 'Archivo multimedia local' });
    const startInput = el(doc, 'input', { type: 'text', className: 'aero-input sm', value: '00:00:00', placeholder: 'Inicio (00:00:05)', style: { width: '105px' } });
    const durInput = el(doc, 'input', { type: 'text', className: 'aero-input sm', value: '10', placeholder: 'Duración (s)', style: { width: '90px' } });
    const fmtInput = el(doc, 'input', { type: 'text', className: 'aero-input sm', value: 'mp3', placeholder: 'Formato (mp3/mp4/webm/gif)', style: { width: '115px' } });
    const crfInput = el(doc, 'input', { type: 'number', className: 'aero-input sm', value: '28', min: '18', max: '40', style: { width: '74px' } });
    const progress = makeProgressWidget(doc);
    const status = el(doc, 'div', { className: 'info-note', textContent: 'Nunca sobrescribe el archivo original: siempre genera una copia nueva verificada.' });
    const previewHost = el(doc, 'div', { className: 'v-subpanel hidden' });

    function showResultPreview(blobOrUrl, mime, name) {
      clearNode(previewHost);
      previewHost.className = 'v-subpanel';
      if (previewUrl) { try { URL.revokeObjectURL(previewUrl); } catch (_) {} previewUrl = ''; }
      let srcUrl = '';
      if (typeof blobOrUrl === 'string') {
        srcUrl = blobOrUrl;
      } else {
        previewUrl = URL.createObjectURL(blobOrUrl);
        srcUrl = previewUrl;
      }
      if (mime.startsWith('image/')) {
        previewHost.appendChild(el(doc, 'img', { src: srcUrl, alt: name, className: 'click2read-media-preview' }));
      } else if (mime.startsWith('audio/')) {
        previewHost.appendChild(el(doc, 'audio', { controls: 'true', src: srcUrl, style: { width: '100%' } }));
      } else {
        previewHost.appendChild(el(doc, 'video', { controls: 'true', src: srcUrl, className: 'click2read-media-preview' }));
      }
      if (lastResultBlob) {
        const bar = el(doc, 'div', { className: 'v-toolbar', style: { marginTop: '8px' } }, [
          el(doc, 'button', {
            type: 'button',
            className: 'pill-btn green sm',
            textContent: 'Guardar copia en carpeta',
            onclick: async () => {
              const baseRel = inInput.value.trim() || lastResultName;
              const ext = '.' + (lastResultName.split('.').pop() || 'mp4');
              const outRel = makeSuffixedRelPath(baseRel, opSel.value, ext);
              const res = await saveBinaryCopySafe(opts, outRel, lastResultBlob, lastResultMime, 'procesado offline con Media Studio (FFmpeg WASM)');
              status.textContent = 'Guardado en ' + res.relPath + ' (original intacto).';
            }
          }),
          el(doc, 'button', {
            type: 'button',
            className: 'pill-btn silver sm',
            textContent: 'Descargar copia',
            onclick: () => triggerLocalDownload(lastResultBlob, lastResultName, lastResultMime)
          })
        ]);
        previewHost.appendChild(bar);
      }
    }

    async function ensureWasmLoaded() {
      if (wasmInstance) return wasmInstance;
      status.textContent = 'Cargando FFmpeg WASM offline desde /packs-serve/media-studio/…';
      await loadPackScript(client, 'media-studio', assets.script, doc, opts);
      const ns = opts.ffmpegWasm || global.Click2ReadFFmpeg || global.SuisoFFmpeg || global.FFmpegWASM || global.FFmpeg;
      const FFmpegCtor = (ns && (ns.FFmpeg || ns.default)) || (typeof ns === 'function' ? ns : null);
      if (!FFmpegCtor) {
        throw new Error('FFmpeg WASM no expuso constructor FFmpeg.');
      }
      const ff = new FFmpegCtor();
      if (typeof ff.on === 'function') {
        ff.on('progress', (ev) => {
          const pct = Math.round(((ev && ev.progress) || 0) * 100);
          progress.set(pct);
          status.textContent = 'FFmpeg WASM procesando… ' + pct + '%';
        });
      }
      const coreHandle = await fetchPackAssetBlobUrl(client, 'media-studio', assets.core, 'text/javascript', opts);
      const wasmHandle = await fetchPackAssetBlobUrl(client, 'media-studio', assets.wasm, 'application/wasm', opts);
      wasmRevokers.push(coreHandle.revoke, wasmHandle.revoke);
      const loadOpts = { coreURL: coreHandle.url, wasmURL: wasmHandle.url };
      if (assets.worker) {
        try {
          const workerHandle = await fetchPackAssetBlobUrl(client, 'media-studio', assets.worker, 'text/javascript', opts);
          wasmRevokers.push(workerHandle.revoke);
          loadOpts.classWorkerURL = workerHandle.url;
        } catch (_) {}
      }
      await ff.load(loadOpts);
      wasmInstance = ff;
      return ff;
    }

    const btnRun = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn green sm',
      'data-action': 'media-run',
      textContent: 'Procesar copia segura',
      onclick: async () => {
        btnRun.disabled = true;
        progress.set(8);
        try {
          const op = opSel.value;
          const localFile = localFileInput.files && localFileInput.files[0];

          if (activeEngine === 'native' && !localFile) {
            const payload = buildFFmpegRunPayload({
              root: rootInput.value,
              operation: op,
              inputRel: inInput.value,
              startTime: startInput.value,
              duration: durInput.value,
              format: fmtInput.value,
              audioFormat: fmtInput.value,
              crf: Number(crfInput.value) || 28
            });
            status.textContent = 'Ejecutando FFmpeg nativo en PC (' + payload.operation + ')…';
            const res = await client.ffmpegRun(payload);
            progress.set(100);
            const outRel = (res && res.result && res.result.outputRel) || '';
            status.textContent = 'Listo: copia creada en ' + (outRel || 'carpeta destino') + ' (original intacto).';
            const adapter = getFileAdapter(opts);
            if (outRel && adapter && typeof adapter.fileURL === 'function' && rootInput.value) {
              const outExt = outRel.split('.').pop() || 'mp4';
              lastResultBlob = null;
              showResultPreview(adapter.fileURL(rootInput.value, outRel, false), guessMediaMime(outExt), outRel);
            }
            if (opts && typeof opts.onRefresh === 'function') opts.onRefresh();
            return;
          }

          // Modo WASM 100% offline (funciona en PC y Android)
          let inputBytes;
          let inputName = '';
          if (localFile) {
            inputBytes = new Uint8Array(await localFile.arrayBuffer());
            inputName = localFile.name || 'entrada.mp4';
          } else {
            const adapter = getFileAdapter(opts);
            const rel = inInput.value.trim();
            const r = rootInput.value.trim();
            const srcUrl = (rel && adapter && r) ? adapter.fileURL(r, rel, false) : (opts.fileUrl || '');
            if (!srcUrl) throw new Error('Elegí un archivo de tu carpeta o del dispositivo.');
            inputBytes = new Uint8Array(await fetchLocalFileArrayBuffer(srcUrl, opts));
            inputName = (rel || opts.fileName || 'entrada.mp4').split('/').pop();
          }

          const inExt = (inputName.match(/\.[^.]+$/) || ['.mp4'])[0].toLowerCase();
          const outExt = op === 'gif'
            ? '.gif'
            : (op === 'extract-audio' || op === 'convert'
                ? ('.' + (fmtInput.value.trim().toLowerCase().replace(/^\./, '') || 'mp3'))
                : inExt);
          const safeIn = 'in' + inExt;
          const safeOut = 'out' + outExt;

          const ff = await ensureWasmLoaded();
          await ff.writeFile(safeIn, inputBytes);
          const args = buildFFmpegWasmArgs(op, safeIn, safeOut, {
            startTime: startInput.value.trim(),
            duration: durInput.value.trim(),
            crf: Number(crfInput.value) || 28,
            preset: 'fast',
            fps: 12,
            width: 480
          });
          status.textContent = 'Ejecutando FFmpeg WASM (' + op + ')…';
          await ff.exec(args);
          const outData = await ff.readFile(safeOut);
          try { await ff.deleteFile(safeIn); } catch (_) {}
          try { await ff.deleteFile(safeOut); } catch (_) {}

          const outBytes = outData instanceof Uint8Array ? outData : new Uint8Array(outData);
          lastResultMime = guessMediaMime(outExt);
          lastResultName = (inputName.replace(/\.[^.]+$/, '') || 'media') + '-' + op + outExt;
          lastResultBlob = new Blob([outBytes], { type: lastResultMime });
          progress.set(100);
          status.textContent = 'Procesado con FFmpeg WASM (' + Math.round(outBytes.byteLength / 1024) + ' KB). Guardá o descargá la copia abajo.';
          showResultPreview(lastResultBlob, lastResultMime, lastResultName);
        } catch (err) {
          progress.hide();
          status.textContent = 'Error en Media Studio: ' + (err && err.message ? err.message : String(err));
          notify(status.textContent);
        } finally {
          btnRun.disabled = false;
        }
      }
    });

    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [engineBadge, engineSel]));
    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [opSel, folderSel, localFileInput]));
    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [rootInput, inInput]));
    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [
      el(doc, 'span', { className: 'muted-note', textContent: 'Inicio:' }), startInput,
      el(doc, 'span', { className: 'muted-note', textContent: 'Duración:' }), durInput,
      el(doc, 'span', { className: 'muted-note', textContent: 'Formato:' }), fmtInput,
      el(doc, 'span', { className: 'muted-note', textContent: 'CRF:' }), crfInput,
      btnRun
    ]));
    host.appendChild(progress.wrap);
    host.appendChild(status);
    host.appendChild(previewHost);

    return {
      getEngine: () => activeEngine,
      buildPayload: () => buildFFmpegRunPayload({
        root: rootInput.value,
        operation: opSel.value,
        inputRel: inInput.value,
        startTime: startInput.value,
        duration: durInput.value,
        format: fmtInput.value,
        audioFormat: fmtInput.value,
        crf: Number(crfInput.value) || 28
      }),
      destroy: () => {
        if (wasmInstance && typeof wasmInstance.terminate === 'function') {
          try { wasmInstance.terminate(); } catch (_) {}
          wasmInstance = null;
        }
        wasmRevokers.forEach((fn) => { try { fn(); } catch (_) {} });
        wasmRevokers = [];
        if (previewUrl) { try { URL.revokeObjectURL(previewUrl); } catch (_) {} previewUrl = ''; }
      }
    };
  }

  // ============================================================================

    return mountMediaStudio;
  }

  global.__Click2ReadPacksSuiteFactories = global.__Click2ReadPacksSuiteFactories || {};
  global.__Click2ReadPacksSuiteFactories['media-studio'] = createSuite;
  if (typeof module === 'object' && module.exports) {
    module.exports = createSuite;
  }
})(typeof window !== 'undefined' ? window : globalThis);
