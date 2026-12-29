/* Utilidades compartidas de UI (PC + móvil) sin dependencias externas.
 * Expone window.SuisoKit, window.Suiso y window.Suiso.kit.
 * Centraliza $, esc, el, downloadBlob, fmtSize, bytesToBase64, base64ToBytes,
 * storageKeys, toast, modalStack (LIFO única para Escape) y register().
 */
(function (root) {
  'use strict';

  const STORAGE_KEYS = root.SuisoStorageKeys || {
    mobileState: 'fg_mobile_ui_state_v3',
    mobileRecent: 'suiso_mobile_recent_v1',
    mobilePrefs: 'suiso_mobile_prefs_v1',
    mobileAppearance: 'suiso_mobile_appearance_v1',
    viewerAllTypes: 'suiso_viewer_all_types',
    freeEditorDraft: 'suiso_free_editor_draft_v1',
    welcomeDismissed: 'suiso_welcome_dismissed_v1'
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach((k) => {
        if (k === 'className') node.className = attrs[k];
        else if (k === 'style' && typeof attrs[k] === 'object') Object.assign(node.style, attrs[k]);
        else if (k.startsWith('on') && typeof attrs[k] === 'function') node.addEventListener(k.slice(2), attrs[k]);
        else node.setAttribute(k, attrs[k]);
      });
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '0 B';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  function bytesToBase64(bytes, mime) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    const chunkSize = 0x8000;
    const parts = [];
    for (let i = 0; i < u8.length; i += chunkSize) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + chunkSize)));
    }
    const b64 = btoa(parts.join(''));
    return mime ? ('data:' + mime + ';base64,' + b64) : b64;
  }

  function base64ToBytes(b64) {
    const clean = String(b64 || '').replace(/^data:[^;]+;base64,/, '');
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'archivo';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 4000);
  }

  function toast(msg, elId) {
    if (typeof document === 'undefined') return;
    const target = $(elId || 'suiso-toast') || $('m-toast') || $('v-toast');
    if (!target) return;
    target.textContent = String(msg == null ? '' : msg);
    target.hidden = false;
    target.classList.remove('hidden');
    clearTimeout(target.__suisoToastTimer);
    target.__suisoToastTimer = setTimeout(() => {
      target.hidden = true;
      target.classList.add('hidden');
    }, 3200);
  }

  // Pila LIFO única de modales/capas para manejar Escape sin cierres en cascada.
  const modalStack = [];
  let escWired = false;
  function ensureEscListener() {
    if (escWired || typeof document === 'undefined') return;
    escWired = true;
    document.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !modalStack.length) return;
      const top = modalStack[modalStack.length - 1];
      if (!top) return;
      ev.preventDefault();
      ev.stopPropagation();
      modalStack.pop();
      try { top.close(); } catch {}
    }, true);
  }

  const stackAPI = {
    push(id, closeFn) {
      ensureEscListener();
      if (typeof closeFn !== 'function') return () => {};
      const entry = { id: String(id || ('layer-' + Date.now())), close: closeFn };
      modalStack.push(entry);
      return () => {
        const idx = modalStack.lastIndexOf(entry);
        if (idx >= 0) modalStack.splice(idx, 1);
      };
    },
    pop(id) {
      if (!modalStack.length) return false;
      if (!id) {
        const top = modalStack.pop();
        try { top.close(); } catch {}
        return true;
      }
      for (let i = modalStack.length - 1; i >= 0; i--) {
        if (modalStack[i].id === id) {
          const [entry] = modalStack.splice(i, 1);
          try { entry.close(); } catch {}
          return true;
        }
      }
      return false;
    },
    depth() { return modalStack.length; },
    hasOpen() { return modalStack.length > 0; }
  };

  root.Suiso = root.Suiso || {};
  function register(name, apiObj, legacyGlobals) {
    if (name) root.Suiso[name] = apiObj;
    if (Array.isArray(legacyGlobals)) {
      legacyGlobals.forEach((g) => { if (g) root[g] = apiObj; });
    }
    return apiObj;
  }

  const api = {
    $,
    esc,
    el,
    fmtSize,
    bytesToBase64,
    base64ToBytes,
    downloadBlob,
    toast,
    storageKeys: STORAGE_KEYS,
    modalStack: stackAPI
  };

  root.Suiso.kit = api;
  root.Suiso.keys = STORAGE_KEYS;
  root.Suiso.register = register;
  root.SuisoKit = api;

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
