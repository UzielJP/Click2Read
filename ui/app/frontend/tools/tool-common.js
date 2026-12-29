'use strict';
/* Utilidades comunes de tools-suite: constantes CLICK2READENC, base64, bus Click2ReadSendTo, ToolsAPI y overlay DOM. */
(function (global) {
  'use strict';

  const CLICK2READENC_MAGIC = new Uint8Array([0x43, 0x32, 0x52, 0x45, 0x4e, 0x43, 0x30, 0x31, 0x01]); // "C2RENC01\x01"
  const CLICK2READENC_SALT_LEN = 16;
  const CLICK2READENC_IV_LEN = 12;
  const CLICK2READENC_HEADER_LEN = CLICK2READENC_MAGIC.length + CLICK2READENC_SALT_LEN + CLICK2READENC_IV_LEN; // 37 bytes
  const CLICK2READENC_PBKDF2_ITERATIONS = 600000;

  const WIN_RESERVED = new Set([
    'CON', 'PRN', 'AUX', 'NUL',
    'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
    'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'
  ]);

  function getWebCrypto() {
    const c = (global && global.crypto) || (typeof crypto !== 'undefined' ? crypto : null);
    if (!c || !c.subtle || typeof c.getRandomValues !== 'function') {
      throw new Error('Web Crypto API no disponible en este entorno.');
    }
    return c;
  }

  function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = n;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i++;
    }
    return (i === 0 ? String(Math.round(v)) : v.toFixed(i >= 3 ? 2 : 1)) + ' ' + units[i];
  }

  function sanitizeFilename(raw, fallback) {
    const base = String(raw || '')
      .replace(/\\/g, '/')
      .split('/')
      .pop()
      .replace(/[\x00-\x1f\x7f:*?"<>|]/g, '_')
      .trim()
      .replace(/[. ]+$/, '');
    if (!base || base === '.' || base === '..') {
      return fallback || 'archivo.bin';
    }
    const stemCheck = base.split('.')[0].toUpperCase();
    if (WIN_RESERVED.has(stemCheck)) {
      return '_' + base;
    }
    return base.slice(0, 200);
  }

  function joinRelPath(dir, name) {
    const cleanDir = String(dir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const cleanName = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanDir) return cleanName;
    if (!cleanName) return cleanDir;
    return cleanDir + '/' + cleanName;
  }

  function dirOfRel(relPath) {
    const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const idx = clean.lastIndexOf('/');
    return idx < 0 ? '' : clean.slice(0, idx);
  }

  function baseOfRel(relPath) {
    const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const idx = clean.lastIndexOf('/');
    return idx < 0 ? clean : clean.slice(idx + 1);
  }

  function splitStemExt(name, isDir, includeExt) {
    if (isDir || includeExt) return { stem: name, ext: '' };
    const dot = name.lastIndexOf('.');
    if (dot <= 0) return { stem: name, ext: '' };
    return { stem: name.slice(0, dot), ext: name.slice(dot) };
  }

  // ==========================================================================
  // 1. BASE64 UTF-8 & BINARIO (cero dependencias, seguro con archivos grandes)
  // ==========================================================================

  function bytesToBase64(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    }
    const chunkSize = 0x8000;
    const parts = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      parts.push(String.fromCharCode.apply(null, sub));
    }
    return btoa(parts.join(''));
  }

  function base64ToBytes(b64) {
    const cleaned = String(b64 || '').replace(/\s+/g, '');
    if (cleaned.length === 0) return new Uint8Array(0);
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.length % 4 !== 0) {
      throw new Error('Cadena Base64 inválida.');
    }
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      const buf = Buffer.from(cleaned, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const bin = atob(cleaned);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function encodeBase64UTF8(text) {
    const enc = new TextEncoder();
    return bytesToBase64(enc.encode(String(text == null ? '' : text)));
  }

  function decodeBase64UTF8(b64) {
    const bytes = base64ToBytes(b64);
    const dec = new TextDecoder('utf-8', { fatal: false });
    return dec.decode(bytes);
  }

  function decodeBase64URLToString(segment) {
    let s = String(segment || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = s.length % 4;
    if (pad === 2) s += '==';
    else if (pad === 3) s += '=';
    else if (pad === 1) throw new Error('Segmento Base64URL inválido.');
    return decodeBase64UTF8(s);
  }

  // ==========================================================================

  // 6. BUS "ENVIAR A..." (PEC-801 — window.Click2ReadSendTo)
  // ==========================================================================

  function createSendToBus() {
    const targets = new Map();
    const listeners = new Map();

    function on(eventName, fn) {
      if (typeof fn !== 'function') return () => {};
      if (!listeners.has(eventName)) listeners.set(eventName, new Set());
      listeners.get(eventName).add(fn);
      return () => off(eventName, fn);
    }

    function off(eventName, fn) {
      const set = listeners.get(eventName);
      if (set) set.delete(fn);
    }

    function emit(eventName, detail) {
      const set = listeners.get(eventName);
      if (!set) return;
      Array.from(set).forEach((fn) => {
        try { fn(detail); } catch (_e) {}
      });
    }

    function registerTarget(def) {
      if (!def || !def.id || typeof def.handler !== 'function') {
        throw new Error('Target de Click2ReadSendTo inválido (requiere id y handler).');
      }
      targets.set(String(def.id), {
        id: String(def.id),
        label: String(def.label || def.id),
        icon: String(def.icon || '➜'),
        description: String(def.description || ''),
        accepts: typeof def.accepts === 'function' ? def.accepts : () => true,
        handler: def.handler
      });
      emit('targets-changed', { id: def.id });
    }

    function unregisterTarget(id) {
      targets.delete(String(id));
      emit('targets-changed', { id });
    }

    function listTargets(payload) {
      const p = payload || {};
      const out = [];
      targets.forEach((t) => {
        let ok = true;
        try { ok = !!t.accepts(p); } catch (_e) { ok = false; }
        if (ok) out.push({ id: t.id, label: t.label, icon: t.icon, description: t.description });
      });
      return out;
    }

    async function ensureBytes(payload) {
      const p = payload || {};
      if (p.bytes instanceof Uint8Array) return p.bytes;
      if (p.bytes instanceof ArrayBuffer) return new Uint8Array(p.bytes);
      if (p.blob && typeof p.blob.arrayBuffer === 'function') {
        return new Uint8Array(await p.blob.arrayBuffer());
      }
      if (typeof p.text === 'string') {
        return new TextEncoder().encode(p.text);
      }
      if (p.root && p.relPath && global.Click2ReadAdapter && typeof global.Click2ReadAdapter.fileURL === 'function') {
        const cfg = global.__CLICK2READ_ENGINE__ || null;
        const headers = cfg && cfg.token ? { [cfg.tokenHeader || 'X-Click2Read-Token']: cfg.token } : undefined;
        const res = await fetch(global.Click2ReadAdapter.fileURL(p.root, p.relPath, false), headers ? { headers } : undefined);
        if (!res.ok) throw new Error('No se pudo leer el archivo origen (HTTP ' + res.status + ')');
        return new Uint8Array(await res.arrayBuffer());
      }
      throw new Error('Payload sin datos (se requiere blob, bytes, text o root+relPath).');
    }

    async function ensureBlob(payload) {
      const p = payload || {};
      if (p.blob && typeof Blob !== 'undefined' && p.blob instanceof Blob) return p.blob;
      const bytes = await ensureBytes(p);
      return new Blob([bytes], { type: p.mime || 'application/octet-stream' });
    }

    async function ensureText(payload) {
      const p = payload || {};
      if (typeof p.text === 'string') return p.text;
      const bytes = await ensureBytes(p);
      return new TextDecoder('utf-8').decode(bytes);
    }

    async function send(targetId, payload) {
      const t = targets.get(String(targetId));
      if (!t) throw new Error('Destino "Enviar a..." no encontrado: ' + targetId);
      const enriched = Object.assign({}, payload || {});
      if (!enriched.name && enriched.relPath) enriched.name = baseOfRel(enriched.relPath);
      const result = await t.handler(enriched);
      emit('sent', { targetId: t.id, payload: enriched, result });
      return result;
    }

    function openMenu(payload, container) {
      if (typeof document === 'undefined') return null;
      const list = listTargets(payload);
      const wrap = document.createElement('div');
      wrap.className = 'v-subpanel';
      wrap.setAttribute('role', 'menu');
      wrap.setAttribute('aria-label', 'Enviar a otra herramienta');

      const title = document.createElement('div');
      title.className = 'info-note';
      const b = document.createElement('b');
      b.textContent = 'Enviar a…';
      const span = document.createElement('span');
      span.textContent = 'Elegí una herramienta para continuar sin descargar ni volver a subir (' + sanitizeFilename((payload && payload.name) || 'archivo') + ').';
      title.append(b, span);
      wrap.appendChild(title);

      const bar = document.createElement('div');
      bar.className = 'v-toolbar';
      if (list.length === 0) {
        const empty = document.createElement('span');
        empty.className = 'muted-note';
        empty.textContent = 'No hay destinos compatibles para este archivo.';
        bar.appendChild(empty);
      } else {
        list.forEach((t) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn small';
          btn.textContent = t.icon + ' ' + t.label;
          if (t.description) btn.title = t.description;
          btn.onclick = () => {
            send(t.id, payload).catch((err) => showToast(err.message));
          };
          bar.appendChild(btn);
        });
      }
      wrap.appendChild(bar);

      if (container && typeof container.appendChild === 'function') {
        container.textContent = '';
        container.appendChild(wrap);
      } else {
        openOverlayModal('Enviar a…', (body) => body.appendChild(wrap));
      }
      return wrap;
    }

    return {
      registerTarget,
      unregisterTarget,
      listTargets,
      send,
      on,
      off,
      emit,
      ensureBytes,
      ensureBlob,
      ensureText,
      openMenu
    };
  }

  const Click2ReadSendTo = createSendToBus();

  // ==========================================================================
  // 7. CAPA HTTP LOCAL (127.0.0.1 — PC proxy /api/explorer/* y Android engine)
  // ==========================================================================

  function engineCfg() {
    return (global && global.__CLICK2READ_ENGINE__) || null;
  }

  function getUIToken() {
    const cfg = engineCfg();
    return (cfg && cfg.token) || (global && global.__CLICK2READ_UI_TOKEN__) || '';
  }

  function resolveApiPath(urlPath) {
    const cfg = engineCfg();
    if (!cfg || !cfg.baseURL) return urlPath;
    const base = String(cfg.baseURL).replace(/\/+$/, '');
    if (urlPath.startsWith('/api/explorer/')) {
      return base + '/explorer/' + urlPath.slice('/api/explorer/'.length);
    }
    return base + urlPath;
  }

  function buildQS(params) {
    const sp = new URLSearchParams();
    Object.keys(params || {}).forEach((k) => {
      const v = params[k];
      if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
    });
    return sp.toString();
  }

  async function localFetch(urlPath, opts) {
    const cfg = engineCfg();
    const tokenHeader = (cfg && cfg.tokenHeader) || 'X-UI-Token';
    const o = Object.assign({ headers: {} }, opts || {});
    o.headers = Object.assign({ [tokenHeader]: getUIToken() }, (opts && opts.headers) || {});
    if (o.body && typeof o.body === 'object' && !(typeof FormData !== 'undefined' && o.body instanceof FormData) && !(typeof Blob !== 'undefined' && o.body instanceof Blob)) {
      o.headers['Content-Type'] = 'application/json';
      o.body = JSON.stringify(o.body);
    }
    const res = await fetch(resolveApiPath(urlPath), o);
    const ct = res.headers.get('content-type') || '';
    const payload = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
    if (!res.ok) {
      const err = new Error((payload && payload.error) || (typeof payload === 'string' && payload) || ('HTTP ' + res.status));
      err.status = res.status;
      err.payload = payload;
      throw err;
    }
    return payload;
  }

  const ToolsAPI = {
    batchRenamePreview(root, paths, rule) {
      return localFetch('/api/explorer/tools/batch-rename/preview', {
        method: 'POST',
        body: { root, paths, rule }
      });
    },
    batchRenameApply(root, paths, rule) {
      return localFetch('/api/explorer/tools/batch-rename/apply', {
        method: 'POST',
        body: { root, paths, rule }
      });
    },
    batchRenameUndo(root, batchId) {
      return localFetch('/api/explorer/tools/batch-rename/undo', {
        method: 'POST',
        body: { root, batchId }
      });
    },
    findDuplicates(root, opts) {
      const o = opts || {};
      return localFetch('/api/explorer/tools/duplicates?' + buildQS({
        root,
        dir: o.dir || '',
        maxFiles: o.maxFiles || '',
        minSize: o.minSize || '',
        includeEmpty: o.includeEmpty ? '1' : '',
        timeoutSec: o.timeoutSec || ''
      }));
    },
    getTags(root, opts) {
      const o = opts || {};
      return localFetch('/api/explorer/tags?' + buildQS({
        root: root || '',
        path: o.relPath || '',
        tag: o.tag || '',
        favorites: o.favoritesOnly ? '1' : ''
      }));
    },
    mutateTags(payload) {
      return localFetch('/api/explorer/tags', {
        method: 'POST',
        body: payload
      });
    },
    async saveBinaryCopy(root, relPath, bytes, note) {
      const b64 = bytesToBase64(bytes);
      if (global.Click2ReadAdapter && typeof global.Click2ReadAdapter.saveBinary === 'function') {
        return global.Click2ReadAdapter.saveBinary(root, relPath, b64, { note: note || 'copia generada por Click2Read' });
      }
      return localFetch('/api/explorer/save-binary', {
        method: 'POST',
        body: { root, relPath, dataBase64: b64, note: note || 'copia generada por Click2Read' }
      });
    },
    async saveTextWithBackup(root, relPath, content, opts) {
      const o = opts || {};
      if (global.Click2ReadAdapter && typeof global.Click2ReadAdapter.saveText === 'function') {
        return global.Click2ReadAdapter.saveText(root, relPath, content, o);
      }
      return localFetch('/api/explorer/save', {
        method: 'POST',
        body: {
          root,
          relPath,
          content,
          expectedVersion: o.expectedVersion || '',
          keepConflictCopy: !!o.keepConflictCopy,
          note: o.note || 'edición desde Click2Read Tools'
        }
      });
    },
    async trashPath(root, relPath) {
      if (global.Click2ReadAdapter && typeof global.Click2ReadAdapter.trash === 'function') {
        return global.Click2ReadAdapter.trash(root, relPath);
      }
      return localFetch('/api/explorer/trash', {
        method: 'POST',
        body: { root, relPath }
      });
    }
  };

  // ==========================================================================
  // 8. UTILIDADES DOM SEGURAS (cero innerHTML) + OVERLAY AERO
  // ==========================================================================

  function showToast(msg) {
    if (typeof document === 'undefined') return;
    if (global.Click2ReadShell && typeof global.Click2ReadShell.toast === 'function') {
      global.Click2ReadShell.toast(msg);
      return;
    }
    const el = document.getElementById('toast');
    if (el) {
      el.textContent = String(msg || '');
      el.classList.remove('hidden');
      clearTimeout(showToast._t);
      showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
      return;
    }
    const mEl = document.getElementById('m-toast');
    if (mEl) {
      mEl.textContent = String(msg || '');
      mEl.hidden = false;
      clearTimeout(showToast._mt);
      showToast._mt = setTimeout(() => { mEl.hidden = true; }, 3200);
    }
  }

  function triggerDownloadBlob(blob, filename) {
    if (typeof document === 'undefined' || typeof URL === 'undefined') return;
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = u;
    a.download = sanitizeFilename(filename, 'archivo.bin');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(u), 5000);
  }

  function getActiveExplorerContext() {
    const ctx = global.Click2ReadExplorer && global.Click2ReadExplorer._ctx;
    if (!ctx || !ctx.st) return { root: '', dir: '', entries: [], selected: [] };
    return {
      root: ctx.st.root || '',
      dir: ctx.st.dir || '',
      entries: Array.isArray(ctx.st.entries) ? ctx.st.entries : [],
      selected: ctx.st.selected ? Array.from(ctx.st.selected) : [],
      refresh: () => { if (typeof ctx.loadCurrentDir === 'function') ctx.loadCurrentDir(); }
    };
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function makeInfoNote(lead, body) {
    const box = el('div', 'info-note');
    const b = el('b', '', lead);
    const s = el('span', '', body);
    box.append(b, s);
    return box;
  }

  function makeLabeledInput(labelText, inputEl) {
    const wrap = el('label');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.gap = '4px';
    wrap.style.fontSize = '11px';
    wrap.style.fontWeight = '600';
    wrap.append(el('span', '', labelText), inputEl);
    return wrap;
  }

  function openOverlayModal(titleText, renderBody, onClose) {
    if (typeof document === 'undefined') return null;
    const prev = document.getElementById('click2read-tools-modal-overlay');
    if (prev && prev._cleanup) prev._cleanup();
    if (prev && prev.parentNode) prev.parentNode.removeChild(prev);

    const overlay = el('div', 'ex-viewer-overlay');
    overlay.id = 'click2read-tools-modal-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', titleText);

    const modal = el('section', 'ex-viewer-modal');
    const topbar = el('header', 'ex-viewer-topbar');
    const meta = el('div', 'ex-viewer-meta');
    const titles = el('div', 'ex-viewer-titles');
    titles.append(
      el('strong', '', titleText),
      el('div', 'ex-viewer-sub', '100% local · sin internet · tus originales protegidos')
    );
    meta.appendChild(titles);

    const closeBtn = el('button', 'btn small ex-viewer-close-btn', '✕ Cerrar');
    closeBtn.type = 'button';
    const close = () => {
      if (overlay._cleanup) {
        try { overlay._cleanup(); } catch (_e) {}
      }
      if (typeof onClose === 'function') {
        try { onClose(); } catch (_e) {}
      }
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (ev) => {
      if (ev.key === 'Escape') {
        ev.stopImmediatePropagation();
        close();
      }
    };
    closeBtn.onclick = close;
    overlay.onclick = (ev) => {
      if (ev.target === overlay) close();
    };
    document.addEventListener('keydown', onKey);

    const ctrls = el('div', 'ex-viewer-controls');
    ctrls.appendChild(closeBtn);
    topbar.append(meta, ctrls);

    const body = el('div', 'ex-viewer-body');
    body.style.padding = '14px';
    body.style.overflow = 'auto';

    modal.append(topbar, body);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    const cleanup = renderBody(body, close);
    if (typeof cleanup === 'function') overlay._cleanup = cleanup;
    return { overlay, body, close };
  }

  // ==========================================================================

  const __exports = {
    WIN_RESERVED,
    CLICK2READENC_MAGIC,
    CLICK2READENC_SALT_LEN,
    CLICK2READENC_IV_LEN,
    CLICK2READENC_HEADER_LEN,
    CLICK2READENC_PBKDF2_ITERATIONS,
    getWebCrypto,
    fmtSize,
    sanitizeFilename,
    joinRelPath,
    dirOfRel,
    baseOfRel,
    splitStemExt,
    bytesToBase64,
    base64ToBytes,
    encodeBase64UTF8,
    decodeBase64UTF8,
    decodeBase64URLToString,
    Click2ReadSendTo,
    ToolsAPI,
    showToast,
    triggerDownloadBlob,
    getActiveExplorerContext,
    el,
    makeInfoNote,
    makeLabeledInput,
    openOverlayModal
  };

  global.__Click2ReadToolsCommon = __exports;
  if (typeof module !== 'undefined' && module.exports) module.exports = __exports;
})(typeof window !== 'undefined' ? window : globalThis);
