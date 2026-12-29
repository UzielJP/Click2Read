'use strict';
/* Orquestador de SuisoToolsSuite y SuisoSendTo.
 * Módulos: tools/tool-common.js, tool-batch-rename.js, tool-duplicates.js,
 * tool-crypto.js, tool-redact.js, tool-subtitles.js, tool-recorder.js,
 * tool-tags.js y tool-devtools.js.
 */
(function (global) {
  'use strict';

  const isNode = typeof require === 'function' && typeof module !== 'undefined' && module.exports;
  const C = isNode ? require('./tools/tool-common.js') : global.__SuisoToolsCommon;
  const F = global.__SuisoToolFactories || {};

  function loadTool(key, file) {
    const fn = isNode ? require('./tools/' + file) : F[key];
    return typeof fn === 'function' ? fn(C) : {};
  }

  const batch = loadTool('batchRename', 'tool-batch-rename.js');
  const dups = loadTool('duplicates', 'tool-duplicates.js');
  const cryptoMod = loadTool('crypto', 'tool-crypto.js');
  const redact = loadTool('redact', 'tool-redact.js');
  const subs = loadTool('subtitles', 'tool-subtitles.js');
  const rec = loadTool('recorder', 'tool-recorder.js');
  const tags = loadTool('tags', 'tool-tags.js');
  const dev = loadTool('devtools', 'tool-devtools.js');

  const {
    SUISOENC_MAGIC, SUISOENC_SALT_LEN, SUISOENC_IV_LEN, SUISOENC_HEADER_LEN, SUISOENC_PBKDF2_ITERATIONS,
    SuisoSendTo, ToolsAPI, showToast, triggerDownloadBlob, getActiveExplorerContext,
    el, openOverlayModal,
    bytesToBase64, base64ToBytes, encodeBase64UTF8, decodeBase64UTF8,
    sanitizeFilename, fmtSize, joinRelPath, splitStemExt
  } = C;
  const { renderBatchRenamePanel, computeBatchRenamePreview, applyBatchRenameRule, transformCase, validateBatchFileName } = batch;
  const { renderDuplicatesPanel } = dups;
  const { renderEncryptorPanel, encryptBytes, decryptBytes, parseSuisoEncHeader, buildEncryptedCopyName, buildDecryptedCopyName } = cryptoMod;
  const { renderRedactorPanel } = redact;
  const { renderSubtitlePanel, parseTimestampMs, formatTimestampMs, parseSubtitles, shiftSubtitles, validateSubtitles, serializeSubtitles } = subs;
  const { renderRecorderPanel, detectRecorderSupport } = rec;
  const { renderTagsBar } = tags;
  const {
    renderDevToolsPanel, runRegexTest, decodeJWT, generateUUIDv4, humanizeCron, nextCronDates,
    parseHexColor, relativeLuminance, contrastRatio, evaluateWCAG, generateColorPalette, generateFaviconPNGBytes
  } = dev;

  // 17. REGISTRO DE DESTINOS INTEGRADOS EN window.SuisoSendTo
  // ==========================================================================

  function registerDefaultSendToTargets() {
    SuisoSendTo.registerTarget({
      id: 'encrypt',
      label: 'Cifrar (.suisoenc)',
      icon: '🔒',
      description: 'Cifrar copia con AES-256-GCM sin tocar el original',
      accepts: () => true,
      handler: (payload) => openEncryptor({ payload, root: payload.root })
    });
    SuisoSendTo.registerTarget({
      id: 'decrypt',
      label: 'Descifrar .suisoenc',
      icon: '🔓',
      description: 'Restaurar archivo cifrado con SUISOENC v1',
      accepts: (p) => String(p.name || p.relPath || '').toLowerCase().endsWith('.suisoenc') || !p.mime || p.mime === 'application/octet-stream',
      handler: (payload) => openEncryptor({ payload, root: payload.root })
    });
    SuisoSendTo.registerTarget({
      id: 'redactor',
      label: 'Tapar datos (Redactor)',
      icon: '🖍️',
      description: 'Ocultar datos sensibles y exportar PNG plano sin EXIF',
      accepts: (p) => String(p.mime || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(String(p.name || p.relPath || '')),
      handler: (payload) => openRedactor({ payload, root: payload.root })
    });
    SuisoSendTo.registerTarget({
      id: 'subtitles',
      label: 'Editor de subtítulos',
      icon: '💬',
      description: 'Editar bloques y sincronizar tiempos .srt / .vtt',
      accepts: (p) => /\.(srt|vtt)$/i.test(String(p.name || p.relPath || '')) || String(p.mime || '').startsWith('text/'),
      handler: (payload) => openSubtitleEditor({ payload, root: payload.root })
    });
    SuisoSendTo.registerTarget({
      id: 'save-copy',
      label: 'Guardar copia en carpeta',
      icon: '💾',
      description: 'Guarda una copia nueva en la carpeta activa sin sobrescribir',
      accepts: () => true,
      handler: async (payload) => {
        const ctx = getActiveExplorerContext();
        const targetRoot = payload.root || ctx.root;
        const bytes = await SuisoSendTo.ensureBytes(payload);
        const safeName = sanitizeFilename(payload.name || 'copia.bin', 'copia.bin');
        const parts = splitStemExt(safeName, false, false);
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        const copyName = parts.stem + '-copia-' + stamp + parts.ext;
        if (!targetRoot) {
          triggerDownloadBlob(new Blob([bytes], { type: payload.mime || 'application/octet-stream' }), copyName);
          return { downloaded: copyName };
        }
        const rel = joinRelPath(ctx.dir, copyName);
        const res = await ToolsAPI.saveBinaryCopy(targetRoot, rel, bytes, 'copia desde Enviar a');
        showToast('Copia guardada: ' + rel);
        if (ctx.refresh) ctx.refresh();
        return res;
      }
    });
    SuisoSendTo.registerTarget({
      id: 'base64',
      label: 'Base64 (Dev Tools)',
      icon: '🧰',
      description: 'Convertir contenido a Base64 offline',
      accepts: () => true,
      handler: (payload) => openDevTools({ tab: 'base64', payload, root: payload.root })
    });
    SuisoSendTo.registerTarget({
      id: 'pdf',
      label: 'Herramientas PDF',
      icon: '📕',
      description: 'Reenviar al flujo PDF local',
      accepts: (p) => String(p.mime || '') === 'application/pdf' || /\.pdf$/i.test(String(p.name || p.relPath || '')) || String(p.mime || '').startsWith('image/'),
      handler: (payload) => {
        SuisoSendTo.emit('pdf-requested', payload);
        if (typeof global.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          global.dispatchEvent(new CustomEvent('suiso:send-to:pdf', { detail: payload }));
        }
        return { forwarded: 'pdf', name: payload.name || '' };
      }
    });
    SuisoSendTo.registerTarget({
      id: 'share',
      label: 'Compartir en Sala / QR',
      icon: '🔗',
      description: 'Abrir panel de Salas y QR para compartir con confirmación',
      accepts: () => true,
      handler: (payload) => {
        SuisoSendTo.emit('share-requested', payload);
        if (global.FischglasExplorer && typeof global.FischglasExplorer.setMode === 'function') {
          global.FischglasExplorer.setMode('share');
        }
        return { forwarded: 'share', name: payload.name || '' };
      }
    });
  }

  registerDefaultSendToTargets();

  // ==========================================================================
  // 18. LANZADORES DE ALTO NIVEL (Hub + Modales individuales)
  // ==========================================================================

  function openBatchRename(opts) {
    return openOverlayModal('Renombrado masivo', (body) => renderBatchRenamePanel(body, opts));
  }
  function openDuplicates(opts) {
    return openOverlayModal('Buscador de duplicados', (body) => renderDuplicatesPanel(body, opts));
  }
  function openEncryptor(opts) {
    return openOverlayModal('Cifrado AES-256-GCM (.suisoenc)', (body) => renderEncryptorPanel(body, opts));
  }
  function openRedactor(opts) {
    return openOverlayModal('Tapar datos sensibles (PNG sin EXIF)', (body) => renderRedactorPanel(body, opts));
  }
  function openSubtitleEditor(opts) {
    return openOverlayModal('Editor de subtítulos (.srt / .vtt)', (body) => renderSubtitlePanel(body, opts));
  }
  function openRecorder(opts) {
    return openOverlayModal('Grabador local (.webm)', (body) => renderRecorderPanel(body, opts));
  }
  function openTagsManager(opts) {
    return openOverlayModal('Etiquetas y Favoritos', (body) => { renderTagsBar(body, opts); });
  }
  function openDevTools(opts) {
    return openOverlayModal('Quick Dev Tools (100% offline)', (body) => renderDevToolsPanel(body, opts));
  }

  function openHub(opts) {
    const o = opts || {};
    const sections = [
      ['batch', '✏ Renombrado masivo', renderBatchRenamePanel],
      ['dups', '🔍 Duplicados', renderDuplicatesPanel],
      ['crypto', '🔒 Cifrado .suisoenc', renderEncryptorPanel],
      ['redact', '🖍️ Tapar datos', renderRedactorPanel],
      ['subs', '💬 Subtítulos', renderSubtitlePanel],
      ['rec', '🎙 Grabador', renderRecorderPanel],
      ['tags', '★ Etiquetas', renderTagsBar],
      ['dev', '🧰 Dev Tools', renderDevToolsPanel]
    ];
    let active = o.section || 'batch';
    let currentCleanup = null;

    return openOverlayModal('Utilidades locales Suiso', (body) => {
      const nav = el('div', 'filter-chips');
      const host = el('div');
      body.append(nav, host);

      function show(id) {
        if (typeof currentCleanup === 'function') {
          try { currentCleanup(); } catch (_e) {}
          currentCleanup = null;
        }
        active = id;
        nav.textContent = '';
        sections.forEach(([sid, lbl]) => {
          const b = el('button', 'filter-chip' + (sid === active ? ' active' : ''), lbl);
          b.type = 'button';
          b.onclick = () => show(sid);
          nav.appendChild(b);
        });
        const found = sections.find((s) => s[0] === active) || sections[0];
        const maybeCleanup = found[2](host, o);
        if (typeof maybeCleanup === 'function') currentCleanup = maybeCleanup;
      }

      show(active);
      return () => {
        if (typeof currentCleanup === 'function') currentCleanup();
      };
    });
  }

  const SuisoToolsSuite = {
    version: 1,
    constants: {
      SUISOENC_MAGIC, SUISOENC_SALT_LEN, SUISOENC_IV_LEN, SUISOENC_HEADER_LEN, SUISOENC_PBKDF2_ITERATIONS
    },
    api: ToolsAPI,
    sendTo: SuisoSendTo,
    openHub, openBatchRename, openDuplicates, openEncryptor, openRedactor,
    openSubtitleEditor, openRecorder, openTagsManager, openDevTools,
    renderBatchRenamePanel, renderDuplicatesPanel, renderEncryptorPanel, renderRedactorPanel,
    renderSubtitlePanel, renderRecorderPanel, renderTagsBar, renderDevToolsPanel, detectRecorderSupport,
    computeBatchRenamePreview, applyBatchRenameRule, transformCase, validateBatchFileName,
    encryptBytes, decryptBytes, parseSuisoEncHeader, buildEncryptedCopyName, buildDecryptedCopyName,
    parseTimestampMs, formatTimestampMs, parseSubtitles, shiftSubtitles, validateSubtitles, serializeSubtitles,
    runRegexTest, decodeJWT, bytesToBase64, base64ToBytes, encodeBase64UTF8, decodeBase64UTF8,
    generateUUIDv4, humanizeCron, nextCronDates, parseHexColor, relativeLuminance,
    contrastRatio, evaluateWCAG, generateColorPalette, generateFaviconPNGBytes,
    sanitizeFilename, fmtSize
  };

  if (global.Suiso && typeof global.Suiso.register === 'function') {
    global.Suiso.register('tools', SuisoToolsSuite, ['SuisoToolsSuite']);
    global.Suiso.register('sendTo', SuisoSendTo, ['SuisoSendTo']);
  } else if (global) {
    global.SuisoSendTo = SuisoSendTo;
    global.SuisoToolsSuite = SuisoToolsSuite;
  }
  if (isNode) {
    module.exports = { SuisoToolsSuite, SuisoSendTo };
  }
})(typeof window !== 'undefined' ? window : globalThis);
