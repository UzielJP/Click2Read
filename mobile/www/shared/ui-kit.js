/* Utilidades compartidas de UI (PC + móvil) sin dependencias externas.
 * Expone window.Click2ReadKit, window.Click2Read y window.Click2Read.kit.
 * Centraliza $, esc, el, downloadBlob, fmtSize, bytesToBase64, base64ToBytes,
 * storageKeys, toast, modalStack (LIFO única para Escape) y register().
 */
(function (root) {
  'use strict';

  const STORAGE_KEYS = root.Click2ReadStorageKeys || {
    mobileState: 'click2read_mobile_ui_state_v3',
    mobileRecent: 'click2read_mobile_recent_v1',
    mobilePrefs: 'click2read_mobile_prefs_v1',
    mobileAppearance: 'click2read_mobile_appearance_v1',
    viewerAllTypes: 'click2read_viewer_all_types',
    freeEditorDraft: 'click2read_free_editor_draft_v1',
    welcomeDismissed: 'click2read_welcome_dismissed_v1'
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
    const target = $(elId || 'click2read-toast') || $('m-toast') || $('v-toast');
    if (!target) return;
    target.textContent = String(msg == null ? '' : msg);
    target.hidden = false;
    target.classList.remove('hidden');
    clearTimeout(target.__click2readToastTimer);
    target.__click2readToastTimer = setTimeout(() => {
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

  root.Click2Read = root.Click2Read || {};
  function register(name, apiObj, legacyGlobals) {
    if (name) root.Click2Read[name] = apiObj;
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

  root.Click2Read.kit = api;
  root.Click2Read.keys = STORAGE_KEYS;
  root.Click2Read.register = register;
  root.Click2ReadKit = api;

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
