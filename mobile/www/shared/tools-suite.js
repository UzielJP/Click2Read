'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

/* Orquestador de FiderToolsSuite y FiderSendTo.
 * Módulos: tools/tool-common.js, tool-batch-rename.js, tool-duplicates.js,
 * tool-crypto.js, tool-redact.js, tool-subtitles.js, tool-recorder.js,
 * tool-tags.js y tool-devtools.js.
 */
(function (global) {
  'use strict';

  const isNode = typeof require === 'function' && typeof module !== 'undefined' && module.exports;
  const C = isNode ? require('./tools/tool-common.js') : global.__FiderToolsCommon;
  const F = global.__FiderToolFactories || {};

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
    FIDERENC_MAGIC, FIDERENC_SALT_LEN, FIDERENC_IV_LEN, FIDERENC_HEADER_LEN, FIDERENC_PBKDF2_ITERATIONS,
    FiderSendTo, ToolsAPI, showToast, triggerDownloadBlob, getActiveExplorerContext,
    el, openOverlayModal,
    bytesToBase64, base64ToBytes, encodeBase64UTF8, decodeBase64UTF8,
    sanitizeFilename, fmtSize, joinRelPath, splitStemExt
  } = C;
  const { renderBatchRenamePanel, computeBatchRenamePreview, applyBatchRenameRule, transformCase, validateBatchFileName } = batch;
  const { renderDuplicatesPanel } = dups;
  const { renderEncryptorPanel, encryptBytes, decryptBytes, parseFiderEncHeader, buildEncryptedCopyName, buildDecryptedCopyName } = cryptoMod;
  const { renderRedactorPanel } = redact;
  const { renderSubtitlePanel, parseTimestampMs, formatTimestampMs, parseSubtitles, shiftSubtitles, validateSubtitles, serializeSubtitles } = subs;
  const { renderRecorderPanel, detectRecorderSupport } = rec;
  const { renderTagsBar } = tags;
  const {
    renderDevToolsPanel, runRegexTest, decodeJWT, generateUUIDv4, humanizeCron, nextCronDates,
    parseHexColor, relativeLuminance, contrastRatio, evaluateWCAG, generateColorPalette, generateFaviconPNGBytes
  } = dev;

  // 17. REGISTRO DE DESTINOS INTEGRADOS EN window.FiderSendTo
  // ==========================================================================

  function registerDefaultSendToTargets() {
    if (renderEncryptorPanel) {
      FiderSendTo.registerTarget({
        id: 'decrypt',
        label: uiText('Abrir copia cifrada'),
        accepts: (p) => /\.c2renc$/i.test(p.name || p.relPath || ''),
        handler: (payload) => openEncryptor({ payload, root: payload.root })
      });
    }
    FiderSendTo.registerTarget({
      id: 'subtitles',
      label: uiText('Editor de subtítulos'),
      icon: '💬',
      description: uiText('Editar bloques y sincronizar tiempos .srt / .vtt'),
      accepts: (p) => /\.(srt|vtt)$/i.test(String(p.name || p.relPath || '')) || String(p.mime || '').startsWith('text/'),
      handler: (payload) => openSubtitleEditor({ payload, root: payload.root })
    });
    FiderSendTo.registerTarget({
      id: 'save-copy',
      label: uiText('Guardar copia en carpeta'),
      icon: '💾',
      description: uiText('Guarda una copia nueva en la carpeta activa sin sobrescribir'),
      accepts: () => true,
      handler: async (payload) => {
        const ctx = getActiveExplorerContext();
        const targetRoot = payload.root || ctx.root;
        const bytes = await FiderSendTo.ensureBytes(payload);
        const safeName = sanitizeFilename(payload.name || 'copia.bin', 'copia.bin');
        const parts = splitStemExt(safeName, false, false);
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        const copyName = parts.stem + '-copia-' + stamp + parts.ext;
        if (!targetRoot) {
          triggerDownloadBlob(new Blob([bytes], { type: payload.mime || 'application/octet-stream' }), copyName);
          return { downloaded: copyName };
        }
        const rel = joinRelPath(ctx.dir, copyName);
        const res = await ToolsAPI.saveBinaryCopy(targetRoot, rel, bytes, uiText('copia desde Enviar a'));
        showToast(uiText('Copia guardada: ') + rel);
        if (ctx.refresh) ctx.refresh();
        return res;
      }
    });
    FiderSendTo.registerTarget({
      id: 'pdf',
      label: uiText('Herramientas PDF'),
      icon: '📕',
      description: uiText('Reenviar al flujo PDF local'),
      accepts: (p) => String(p.mime || '') === 'application/pdf' || /\.pdf$/i.test(String(p.name || p.relPath || '')) || String(p.mime || '').startsWith('image/'),
      handler: (payload) => {
        FiderSendTo.emit('pdf-requested', payload);
        if (typeof global.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          global.dispatchEvent(new CustomEvent('fider:send-to:pdf', { detail: payload }));
        }
        return { forwarded: 'pdf', name: payload.name || '' };
      }
    });
  }

  registerDefaultSendToTargets();

  // ==========================================================================
  // 18. LANZADORES DE ALTO NIVEL (Hub + Modales individuales)
  // ==========================================================================

  function openBatchRename(opts) {
    return openOverlayModal(uiText('Renombrado masivo'), (body) => renderBatchRenamePanel(body, opts));
  }
  function openDuplicates(opts) {
    return openOverlayModal(uiText('Buscador de duplicados'), (body) => renderDuplicatesPanel(body, opts));
  }
  function openEncryptor(opts) {
    return openOverlayModal(uiText('Cifrado AES-256-GCM (.c2renc)'), (body) => renderEncryptorPanel(body, opts));
  }
  function openRedactor(opts) {
    return openOverlayModal(uiText('Tapar datos sensibles (PNG sin EXIF)'), (body) => renderRedactorPanel(body, opts));
  }
  function openSubtitleEditor(opts) {
    return openOverlayModal(uiText('Editor de subtítulos (.srt / .vtt)'), (body) => renderSubtitlePanel(body, opts));
  }
  function openRecorder(opts) {
    return openOverlayModal(uiText('Grabador local (.webm)'), (body) => renderRecorderPanel(body, opts));
  }
  function openTagsManager(opts) {
    return openOverlayModal(uiText('Etiquetas y Favoritos'), (body) => { renderTagsBar(body, opts); });
  }
  function openDevTools(opts) {
    return openOverlayModal('Quick Dev Tools (100% offline)', (body) => renderDevToolsPanel(body, opts));
  }

  function openHub(opts) {
    const o = opts || {};
    const sections = [
      ['batch', uiText('✏ Renombrado masivo'), renderBatchRenamePanel],
      ['dups', uiText('🔍 Duplicados'), renderDuplicatesPanel],
      ['subs', uiText('💬 Subtítulos'), renderSubtitlePanel],
      ['tags', uiText('★ Etiquetas'), renderTagsBar],
    ];
    let active = o.section || 'batch';
    let currentCleanup = null;

    return openOverlayModal(uiText('Utilidades locales Fider'), (body) => {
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

  const FiderToolsSuite = {
    version: 1,
    constants: {
      FIDERENC_MAGIC, FIDERENC_SALT_LEN, FIDERENC_IV_LEN, FIDERENC_HEADER_LEN, FIDERENC_PBKDF2_ITERATIONS
    },
    api: ToolsAPI,
    sendTo: FiderSendTo,
    openHub, openBatchRename, openDuplicates,
    openEncryptor: renderEncryptorPanel ? openEncryptor : undefined,
    openSubtitleEditor, openTagsManager,
    renderBatchRenamePanel, renderDuplicatesPanel, renderEncryptorPanel, renderRedactorPanel,
    renderSubtitlePanel, renderRecorderPanel, renderTagsBar, renderDevToolsPanel, detectRecorderSupport,
    computeBatchRenamePreview, applyBatchRenameRule, transformCase, validateBatchFileName,
    encryptBytes, decryptBytes, parseFiderEncHeader, buildEncryptedCopyName, buildDecryptedCopyName,
    parseTimestampMs, formatTimestampMs, parseSubtitles, shiftSubtitles, validateSubtitles, serializeSubtitles,
    runRegexTest, decodeJWT, bytesToBase64, base64ToBytes, encodeBase64UTF8, decodeBase64UTF8,
    generateUUIDv4, humanizeCron, nextCronDates, parseHexColor, relativeLuminance,
    contrastRatio, evaluateWCAG, generateColorPalette, generateFaviconPNGBytes,
    sanitizeFilename, fmtSize
  };

  if (global.Fider && typeof global.Fider.register === 'function') {
    global.Fider.register('tools', FiderToolsSuite, ['FiderToolsSuite']);
    global.Fider.register('sendTo', FiderSendTo, ['FiderSendTo']);
  } else if (global) {
    global.FiderSendTo = FiderSendTo;
    global.FiderToolsSuite = FiderToolsSuite;
  }
  if (isNode) {
    module.exports = { FiderToolsSuite, FiderSendTo };
  }
})(typeof window !== 'undefined' ? window : globalThis);
