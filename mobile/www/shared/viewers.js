/* Registro modular de visores y editores (contrato de la Guía §3).
 * Contrato de módulo:
 * {
 *   id: string,
 *   nombre: string,
 *   extensiones: string[],
 *   puedeEditar: boolean,
 *   async abrir(contenedor, archivo, contexto) -> { irA(posicion), cerrar() }
 * }
 * Seguridad: todo texto proveniente del archivo se inserta con textContent;
 * HTML y SVG se muestran aislados dentro de <iframe sandbox=""> (H2-07).
 */
(function (global) {
  'use strict';

  const modules = [];

  function register(mod) {
    modules.push(mod);
  }

  function findForEntry(entry) {
    if (!entry) return modules.find((m) => m.id === 'unsupported');
    const ext = String(entry.ext || (String(entry.name || '').match(/\.[^.]+$/) || [''])[0] || '').toLowerCase();
    if (ext === '.mmd' || ext === '.mermaid' || ext === '.excalidraw') {
      const diagMod = modules.find((m) => m.id === 'diagram');
      if (diagMod) return diagMod;
    }
    if (entry.viewerId && entry.viewerId !== 'unsupported') {
      const byId = modules.find((m) => m.id === entry.viewerId);
      if (byId) return byId;
    }
    const byExt = ext ? modules.find((m) => Array.isArray(m.extensiones) && m.extensiones.includes(ext)) : null;
    return byExt || modules.find((m) => m.id === 'unsupported');
  }

  const kit = global.SuisoKit || (global.Suiso && global.Suiso.kit);
  const el = kit ? kit.el : function el(tag, attrs, text) {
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
  };
  const fmtSize = kit ? kit.fmtSize : function fmtSize(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let v = bytes;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v : v.toFixed(1)) + ' ' + units[i];
  };

  function refreshAndroidEngineForFetch() {
    const nb = global.FischglasNative;
    if (!nb || typeof nb.getEngineConfig !== 'function') return false;
    try {
      const raw = nb.getEngineConfig();
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && parsed.baseURL && parsed.token) {
        global.__FG_ENGINE__ = Object.assign({}, global.__FG_ENGINE__ || {}, parsed);
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function fetchFileBuffer(archivo, ctx) {
    const maxAttempts = global.FischglasNative ? 2 : 1;
    let res;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const cfg = global.__FG_ENGINE__ || null;
      const headers = {};
      if (cfg && cfg.token) {
        headers[cfg.tokenHeader || 'X-Suiso-Token'] = cfg.token;
      } else if (global.__P2S_UI_TOKEN__) {
        headers['X-UI-Token'] = global.__P2S_UI_TOKEN__;
      }
      const target = (ctx && ctx.adapter && typeof ctx.adapter.fileURL === 'function' && ctx.root && archivo && archivo.relPath)
        ? ctx.adapter.fileURL(ctx.root, archivo.relPath, false)
        : (archivo && archivo.url);
      try {
        res = await fetch(target, { headers, cache: 'no-store' });
      } catch (err) {
        if (attempt + 1 < maxAttempts && global.FischglasNative) {
          refreshAndroidEngineForFetch();
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }
        throw err;
      }
      if (res.status === 401 && global.FischglasNative && attempt + 1 < maxAttempts) {
        refreshAndroidEngineForFetch();
        continue;
      }
      break;
    }
    if (!res || !res.ok) throw new Error('No se pudo leer el archivo (HTTP ' + (res ? res.status : 0) + ')');
    return res.arrayBuffer();
  }

  function isTargetZoomed(evTarget, stopAt) {
    let cur = evTarget;
    while (cur && cur !== document.body) {
      if (typeof cur.__suisoIsZoomed === 'function' && cur.__suisoIsZoomed()) return true;
      if (cur.__suisoLastPinchTs && (Date.now() - cur.__suisoLastPinchTs) < 380) return true;
      if (cur === stopAt) break;
      cur = cur.parentElement;
    }
    return false;
  }

  function findHorizontalScroller(evTarget, stopAt) {
    let cur = evTarget;
    while (cur && cur !== document.body) {
      if (cur.scrollWidth && cur.clientWidth && cur.scrollWidth > cur.clientWidth + 6) {
        const st = global.getComputedStyle ? global.getComputedStyle(cur) : null;
        if (st && (st.overflowX === 'auto' || st.overflowX === 'scroll')) return cur;
      }
      if (cur === stopAt) break;
      cur = cur.parentElement;
    }
    return null;
  }

  function attachSwipe(targetEl, onNext, onPrev, opts) {
    if (!targetEl) return () => {};
    const o = opts || {};
    const threshold = Math.max(36, Number(o.threshold) || 52);
    let startX = 0, startY = 0, active = false, multiTouch = false;
    let startTarget = null, startSL = 0;

    const onStart = (ev) => {
      if (!ev.touches) return;
      if (ev.touches.length >= 2) {
        multiTouch = true;
        active = false;
        return;
      }
      if (ev.touches.length !== 1) return;
      if (isTargetZoomed(ev.target, targetEl)) { active = false; return; }
      multiTouch = false;
      startTarget = ev.target;
      startX = ev.touches[0].clientX;
      startY = ev.touches[0].clientY;
      const scroller = findHorizontalScroller(ev.target, targetEl);
      startSL = scroller ? scroller.scrollLeft : -1;
      active = true;
    };
    const onMove = (ev) => {
      if (ev.touches && ev.touches.length >= 2) {
        multiTouch = true;
        active = false;
      }
    };
    const onEnd = (ev) => {
      if (multiTouch) {
        if (!ev.touches || ev.touches.length === 0) multiTouch = false;
        active = false;
        return;
      }
      if (!active || !ev.changedTouches || !ev.changedTouches.length) return;
      active = false;
      if (ev.__suisoSwipeHandled) return;
      if (isTargetZoomed(startTarget || ev.target, targetEl)) return;
      const dx = ev.changedTouches[0].clientX - startX;
      const dy = ev.changedTouches[0].clientY - startY;
      if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 1.35) return;

      const scroller = findHorizontalScroller(startTarget || ev.target, targetEl);
      if (scroller && startSL >= 0) {
        if (dx < 0 && (startSL + scroller.clientWidth) < scroller.scrollWidth - 6) return;
        if (dx > 0 && startSL > 6) return;
      }

      if (dx < 0) {
        const res = onNext ? onNext(ev) : false;
        if (res === false && o.chainBoundary !== false) {
          ev.__suisoSwipeHandled = true;
          targetEl.dispatchEvent(new CustomEvent('suiso-viewer-swipe', { bubbles: true, detail: { dir: 1 } }));
        } else if (res !== false) {
          ev.__suisoSwipeHandled = true;
        }
      } else {
        const res = onPrev ? onPrev(ev) : false;
        if (res === false && o.chainBoundary !== false) {
          ev.__suisoSwipeHandled = true;
          targetEl.dispatchEvent(new CustomEvent('suiso-viewer-swipe', { bubbles: true, detail: { dir: -1 } }));
        } else if (res !== false) {
          ev.__suisoSwipeHandled = true;
        }
      }
    };
    targetEl.addEventListener('touchstart', onStart, { passive: true });
    targetEl.addEventListener('touchmove', onMove, { passive: true });
    targetEl.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      targetEl.removeEventListener('touchstart', onStart);
      targetEl.removeEventListener('touchmove', onMove);
      targetEl.removeEventListener('touchend', onEnd);
    };
  }

  function attachPinchZoom(stageEl, contentEl, opts) {
    if (!stageEl) {
      return { reset() {}, setScale() {}, getScale: () => 1, isZoomed: () => false, destroy() {} };
    }
    const o = opts || {};
    const minScale = Number(o.minScale) > 0 ? Number(o.minScale) : 1.0;
    const maxScale = Number(o.maxScale) > minScale ? Number(o.maxScale) : 4.0;
    const target = contentEl || stageEl;
    const isCallback = o.mode === 'callback';
    let scale = Number(o.getScale ? o.getScale() : (o.initialScale || 1)) || 1;
    let pinching = false;
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let pinchAnchor = null;
    let liveScale = scale;
    let lastTapTs = 0, lastTapX = 0, lastTapY = 0;

    function curScale() {
      return o.getScale ? Number(o.getScale() || 1) : scale;
    }

    function applyCSS(s) {
      if (o.onLiveScale) { o.onLiveScale(s); return; }
      if (!target) return;
      if (Math.abs(s - 1) <= 0.02) {
        target.style.transform = '';
        target.style.transformOrigin = '';
        target.style.width = '';
        target.style.maxWidth = '';
      } else {
        target.style.transformOrigin = 'top left';
        target.style.transform = '';
        target.style.maxWidth = 'none';
        target.style.width = Math.round(s * 100) + '%';
      }
    }

    function commit(next, meta) {
      const clamped = Math.max(minScale, Math.min(maxScale, Math.round(next * 100) / 100));
      scale = clamped;
      liveScale = clamped;
      if (o.setScale) o.setScale(clamped);
      if (isCallback && typeof o.onCommit === 'function') {
        if (target && !o.keepTransform) { target.style.transform = ''; target.style.transformOrigin = ''; }
        o.onCommit(clamped, meta);
      } else {
        applyCSS(clamped);
        if (typeof o.onCommit === 'function') o.onCommit(clamped, meta);
      }
      if (clamped <= 1.02) {
        stageEl.scrollLeft = 0;
      }
    }

    stageEl.__suisoIsZoomed = () => curScale() > 1.05 || (pinching && liveScale > 1.05);

    const onTouchStart = (ev) => {
      if (!ev.touches) return;
      if (ev.touches.length === 2) {
        pinching = true;
        stageEl.__suisoLastPinchTs = Date.now();
        const midX = (ev.touches[0].clientX + ev.touches[1].clientX) / 2;
        const midY = (ev.touches[0].clientY + ev.touches[1].clientY) / 2;
        const rect = stageEl.getBoundingClientRect();
        const vpX = midX - rect.left;
        const vpY = midY - rect.top;
        const docX = stageEl.scrollLeft + vpX;
        const docY = stageEl.scrollTop + vpY;
        const tw = Math.max(1, (target && target.offsetWidth) || stageEl.scrollWidth || stageEl.clientWidth);
        const th = Math.max(1, (target && target.offsetHeight) || stageEl.scrollHeight || stageEl.clientHeight);
        pinchAnchor = { fx: Math.max(0, Math.min(1, docX / tw)), fy: Math.max(0, Math.min(1, docY / th)), vpX, vpY, docX, docY };
        pinchStartDist = Math.hypot(
          ev.touches[0].clientX - ev.touches[1].clientX,
          ev.touches[0].clientY - ev.touches[1].clientY
        );
        pinchStartScale = curScale();
        liveScale = pinchStartScale;
      } else if (ev.touches.length === 1 && !o.disableDoubleTap) {
        const now = Date.now();
        const tx = ev.touches[0].clientX, ty = ev.touches[0].clientY;
        if (now - lastTapTs < 300 && Math.hypot(tx - lastTapX, ty - lastTapY) < 28) {
          lastTapTs = 0;
          if (typeof o.onDoubleTap === 'function') {
            o.onDoubleTap(curScale());
          } else {
            commit(curScale() > 1.05 ? 1 : (o.doubleTapScale || 2));
          }
          stageEl.__suisoLastPinchTs = Date.now();
        } else {
          lastTapTs = now; lastTapX = tx; lastTapY = ty;
        }
      }
    };

    const onTouchMove = (ev) => {
      if (!pinching || !ev.touches || ev.touches.length !== 2 || pinchStartDist < 10) return;
      ev.preventDefault();
      stageEl.__suisoLastPinchTs = Date.now();
      const d = Math.hypot(
        ev.touches[0].clientX - ev.touches[1].clientX,
        ev.touches[0].clientY - ev.touches[1].clientY
      );
      liveScale = Math.max(minScale, Math.min(maxScale, pinchStartScale * (d / pinchStartDist)));
      if (typeof o.onLiveScale === 'function') {
        o.onLiveScale(liveScale);
      } else if (isCallback && target) {
        const ratio = liveScale / Math.max(0.25, pinchStartScale);
        target.style.transformOrigin = pinchAnchor
          ? (pinchAnchor.docX.toFixed(1) + 'px ' + pinchAnchor.docY.toFixed(1) + 'px')
          : 'center top';
        target.style.transform = 'scale(' + ratio.toFixed(3) + ')';
      } else {
        applyCSS(liveScale);
      }
    };

    const onTouchEnd = (ev) => {
      if (!pinching) return;
      if (ev.touches && ev.touches.length >= 2) return;
      pinching = false;
      stageEl.__suisoLastPinchTs = Date.now();
      const committedAnchor = pinchAnchor;
      pinchAnchor = null;
      commit(liveScale, { anchor: committedAnchor });
    };

    const onWheel = (ev) => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      const delta = ev.deltaY < 0 ? 0.2 : -0.2;
      commit(curScale() + delta);
    };

    stageEl.addEventListener('touchstart', onTouchStart, { passive: true });
    stageEl.addEventListener('touchmove', onTouchMove, { passive: false });
    stageEl.addEventListener('touchend', onTouchEnd, { passive: true });
    stageEl.addEventListener('touchcancel', onTouchEnd, { passive: true });
    stageEl.addEventListener('wheel', onWheel, { passive: false });

    return {
      reset() { commit(1); },
      setScale(s) { commit(s); },
      getScale: curScale,
      isZoomed: () => curScale() > 1.05,
      destroy() {
        delete stageEl.__suisoIsZoomed;
        delete stageEl.__suisoLastPinchTs;
        stageEl.removeEventListener('touchstart', onTouchStart);
        stageEl.removeEventListener('touchmove', onTouchMove);
        stageEl.removeEventListener('touchend', onTouchEnd);
        stageEl.removeEventListener('touchcancel', onTouchEnd);
        stageEl.removeEventListener('wheel', onWheel);
      }
    };
  }

  function computeContainRect(availW, availH, aspectRatio) {
    if (global.FischglasCore && typeof global.FischglasCore.computeContainRect === 'function') {
      return global.FischglasCore.computeContainRect(availW, availH, aspectRatio);
    }
    const aw = Math.max(0, Number(availW) || 0);
    const ah = Math.max(0, Number(availH) || 0);
    const ar = Number(aspectRatio) > 0 ? Number(aspectRatio) : (16 / 9);
    if (aw <= 0) return { width: 0, height: 0 };
    if (ah <= 0) return { width: Math.round(aw), height: Math.round(aw / ar) };
    let w = aw;
    let h = w / ar;
    if (h > ah) { h = ah; w = h * ar; }
    return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) };
  }

  function computeTableAutoFitScale(availW, tableW, minScale) {
    if (global.FischglasCore && typeof global.FischglasCore.computeTableAutoFitScale === 'function') {
      return global.FischglasCore.computeTableAutoFitScale(availW, tableW, minScale);
    }
    const aw = Number(availW) || 0;
    const tw = Number(tableW) || 0;
    const minS = Number(minScale) > 0 ? Math.min(1, Number(minScale)) : 0.58;
    if (aw <= 0 || tw <= 0 || tw <= aw) return 1;
    return Math.max(minS, Math.min(1, Math.round((aw / tw) * 1000) / 1000));
  }

  function buildResponsiveIframeSrcdoc(rawHtml, opts) {
    if (global.FischglasCore && typeof global.FischglasCore.buildResponsiveIframeSrcdoc === 'function') {
      return global.FischglasCore.buildResponsiveIframeSrcdoc(rawHtml, opts);
    }
    const o = opts || {};
    const stripped = String(rawHtml == null ? '' : rawHtml).replace(/<script\b[\s\S]*?<\/script>/gi, '');
    const csp = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:;";
    const css = o.isSvg
      ? 'html,body{margin:0;padding:0;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:auto;background:' + (o.background || '#fff') + '}svg{max-width:100%!important;max-height:100%!important;width:auto!important;height:auto!important}'
      : 'html,body{margin:0;padding:12px;width:100%;max-width:100%;overflow-x:hidden;box-sizing:border-box;overflow-wrap:anywhere}img,svg,video,canvas,iframe{max-width:100%!important;height:auto!important}table{max-width:100%!important;display:block;overflow-x:auto}pre,code{white-space:pre-wrap;word-break:break-word}';
    return '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="' + csp + '"><style>' + css + '</style></head><body>' + stripped + '</body></html>';
  }

  function observeAutoFit(targetEl, callback) {
    if (!targetEl || typeof callback !== 'function') return () => {};
    let destroyed = false;
    let lastW = -1;
    let lastH = -1;
    let lastPortrait = null;
    let timer = null;
    let tInitial = null;
    let rafId = 0;

    function measureAndNotify(force) {
      if (destroyed) return;
      const w = Math.floor(targetEl.clientWidth || global.innerWidth || 0);
      const h = Math.floor(targetEl.clientHeight || global.innerHeight || 0);
      if (w <= 0 && h <= 0) return;
      const portrait = (global.innerHeight || h) >= (global.innerWidth || w);
      const changed = force || lastW < 0 || Math.abs(w - lastW) > 4 || Math.abs(h - lastH) > 4 || portrait !== lastPortrait;
      if (!changed) return;
      lastW = w;
      lastH = h;
      lastPortrait = portrait;
      try { callback({ width: w, height: h, portrait }); } catch {}
    }

    function schedule(force) {
      if (destroyed) return;
      clearTimeout(timer);
      timer = setTimeout(() => measureAndNotify(!!force), 90);
    }

    const onResize = () => schedule(false);
    const onOrient = () => schedule(true);
    global.addEventListener('resize', onResize);
    global.addEventListener('orientationchange', onOrient);

    let ro = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => schedule(false));
      try { ro.observe(targetEl); } catch {}
    }

    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => measureAndNotify(true));
    } else {
      tInitial = setTimeout(() => measureAndNotify(true), 20);
    }
    const tLate = setTimeout(() => measureAndNotify(false), 140);

    return () => {
      destroyed = true;
      clearTimeout(timer);
      clearTimeout(tInitial);
      clearTimeout(tLate);
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      global.removeEventListener('resize', onResize);
      global.removeEventListener('orientationchange', onOrient);
      if (ro) { try { ro.disconnect(); } catch {} ro = null; }
    };
  }

  function attachTableAutoFit(wrapEl, opts) {
    if (!wrapEl) {
      return { refit() {}, setAutoFit() {}, setUserScale() {}, isAutoFit: () => false, destroy() {} };
    }
    const o = opts || {};
    let autoFit = o.initialAutoFit !== false;
    let userScale = 1;
    const minScale = Number(o.minScale) > 0 ? Number(o.minScale) : 0.58;
    const supportsZoom = typeof document !== 'undefined' && document.documentElement && 'zoom' in document.documentElement.style;

    function getTables() {
      return Array.from(wrapEl.querySelectorAll('table'));
    }

    function resetTableScale(tbl) {
      if (supportsZoom) tbl.style.zoom = '';
      tbl.style.fontSize = '';
      tbl.classList.remove('v-autofit-table');
    }

    function applyTable(tbl) {
      if (!tbl) return;
      if (!autoFit) {
        if (Math.abs(userScale - 1) <= 0.03) resetTableScale(tbl);
        else if (supportsZoom) { tbl.style.zoom = String(Math.round(userScale * 1000) / 1000); tbl.style.fontSize = ''; }
        else tbl.style.fontSize = Math.round(12.5 * userScale) + 'px';
        return;
      }
      resetTableScale(tbl);
      const availW = Math.max(0, (wrapEl.clientWidth || 0) - 4);
      const tblW = Math.max(tbl.scrollWidth || 0, tbl.offsetWidth || 0);
      const baseScale = computeTableAutoFitScale(availW, tblW, minScale);
      const effScale = Math.max(0.45, Math.min(3.0, Math.round(baseScale * userScale * 1000) / 1000));
      if (Math.abs(effScale - 1) <= 0.02) {
        if (supportsZoom) tbl.style.zoom = '';
        tbl.style.fontSize = '';
      } else if (supportsZoom) {
        tbl.style.zoom = String(effScale);
        tbl.style.fontSize = '';
        if (baseScale < 0.99) tbl.classList.add('v-autofit-table');
      } else {
        tbl.style.fontSize = Math.round(12.5 * effScale) + 'px';
      }
    }

    function refit() {
      getTables().forEach(applyTable);
      if (typeof o.onChange === 'function') o.onChange(autoFit);
    }

    const unbind = observeAutoFit(wrapEl, () => refit());
    refit();

    return {
      refit,
      setAutoFit(on) { autoFit = !!on; refit(); },
      setUserScale(s) { userScale = Math.max(0.5, Math.min(3.0, Number(s) || 1)); refit(); },
      isAutoFit: () => autoFit,
      destroy() {
        unbind();
        getTables().forEach(resetTableScale);
      }
    };
  }

  function createFloatingIndicator(container) {
    if (!container) return { show() {}, destroy() {} };
    const pill = el('div', { className: 'v-float-pill', 'aria-live': 'polite' });
    container.appendChild(pill);
    let timer = null;
    return {
      show(txt) {
        if (!txt) return;
        pill.textContent = String(txt);
        pill.classList.add('visible');
        clearTimeout(timer);
        timer = setTimeout(() => pill.classList.remove('visible'), 2200);
      },
      destroy() {
        clearTimeout(timer);
        try { pill.remove(); } catch {}
      }
    };
  }

  function isLikelyTextBuffer(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf || 0);
    if (!u8.length) return false;
    const len = Math.min(u8.length, 4096);
    let ctrl = 0;
    for (let i = 0; i < len; i++) {
      const b = u8[i];
      if (b === 0) return false;
      if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12) ctrl++;
    }
    if (ctrl * 10 >= len) return false;
    try {
      const dec = new TextDecoder('utf-8', { fatal: true });
      const slice = u8.subarray(0, len);
      dec.decode(slice);
      return true;
    } catch {
      for (let trim = 1; trim <= 3 && len - trim > 0; trim++) {
        try {
          new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(0, len - trim));
          return true;
        } catch {}
      }
      return false;
    }
  }

  const bytesToBase64 = kit ? kit.bytesToBase64 : function bytesToBase64(bytes, mime) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const chunkSize = 0x8000;
    const parts = [];
    for (let i = 0; i < u8.length; i += chunkSize) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + chunkSize)));
    }
    const b64 = btoa(parts.join(''));
    return mime ? ('data:' + mime + ';base64,' + b64) : b64;
  };
  const downloadBlob = kit ? kit.downloadBlob : function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'archivo';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 4000);
  };

  function sanitizeWinAnsi(str) {
    let out = '';
    const src = String(str || '');
    for (let i = 0; i < src.length; i++) {
      const code = src.charCodeAt(i);
      if ((code >= 32 && code <= 126) || (code >= 160 && code <= 255)) {
        out += src[i];
      } else if (code === 9 || code === 10 || code === 13) {
        out += ' ';
      } else {
        out += '?';
      }
    }
    return out;
  }

  function makeSafeCopyRelPath(relPath, suffix, newExt) {
    const clean = String(relPath || 'documento.pdf');
    const dot = clean.lastIndexOf('.');
    const ext = newExt || (dot >= 0 ? clean.slice(dot) : '.pdf');
    const stem = dot >= 0 ? clean.slice(0, dot) : clean;
    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    const candidate = stem + '-' + (suffix || 'copia') + '-' + stamp + ext;
    if (candidate === clean) {
      return stem + '-copia-' + stamp + '-' + Math.floor(Math.random() * 1000) + ext;
    }
    return candidate;
  }

  async function saveNewBinaryCopy(ctx, relPath, suffix, mime, uint8Bytes, note) {
    const copyPath = makeSafeCopyRelPath(relPath, suffix, mime === 'application/pdf' ? '.pdf' : '');
    if (ctx && ctx.adapter && typeof ctx.adapter.saveBinary === 'function' && !ctx.standalone && ctx.puedeGuardar !== false) {
      const dataUrl = bytesToBase64(uint8Bytes, mime);
      await ctx.adapter.saveBinary(ctx.root, copyPath, dataUrl, { note: note || 'copia nueva generada offline' });
      if (ctx.notificar) ctx.notificar('Copia nueva guardada en ' + copyPath + ' (original intacto).');
      if (ctx.onRefresh) ctx.onRefresh();
      return { saved: true, copyPath };
    }
    const baseName = copyPath.split('/').pop() || 'copia.pdf';
    downloadBlob(new Blob([uint8Bytes], { type: mime }), baseName);
    if (ctx && ctx.notificar) ctx.notificar('Copia nueva descargada como ' + baseName + ' (original intacto).');
    return { saved: false, copyPath: baseName };
  }


  async function readTextWithFallback(archivo, ctx) {
    if (ctx && !ctx.standalone && ctx.adapter && typeof ctx.adapter.readText === 'function' && ctx.root && archivo.relPath) {
      try {
        return await ctx.adapter.readText(ctx.root, archivo.relPath);
      } catch (err) {
        if (!archivo || !archivo.url) throw err;
      }
    }
    if (archivo && archivo.url) {
      const cfg = global.__FG_ENGINE__ || null;
      const headers = {};
      if (cfg && cfg.token) headers[cfg.tokenHeader || 'X-Suiso-Token'] = cfg.token;
      else if (global.__P2S_UI_TOKEN__) headers['X-UI-Token'] = global.__P2S_UI_TOKEN__;
      const res = await fetch(archivo.url, { headers, cache: 'no-store' });
      if (res.ok) return res.text();
    }
    if (ctx && ctx.adapter && typeof ctx.adapter.readText === 'function') {
      return ctx.adapter.readText(ctx.root, archivo.relPath);
    }
    throw new Error('No se pudo leer el archivo de texto.');
  }

  // 2. TEXTO / CÓDIGO / MARKDOWN / JSON / CSV (H2-01, H2-04, H7-07)
  async function openTextBased(contenedor, archivo, ctx, kind, opts) {
    const o = opts || {};
    contenedor.textContent = 'Cargando...';
    const text = o.prefetchedText != null ? String(o.prefetchedText) : await readTextWithFallback(archivo, ctx);
    contenedor.textContent = '';

    const bar = el('div', { className: 'v-toolbar' });
    const btnToggleEdit = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Editar');
    const btnSave = el('button', { className: 'pill-btn green sm hidden', type: 'button' }, 'Guardar (con respaldo)');
    const btnHistory = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Historial');
    let userToggledWrap = false;
    let wrapLines = !!(global.innerWidth && global.innerWidth <= 760);
    const btnWrap = el('button', { className: 'pill-btn silver sm', type: 'button' }, wrapLines ? 'Ajuste: Sí' : 'Ajuste: No');
    const info = el('span', { className: 'muted-note' }, (o.detectedNotice ? (o.detectedNotice + ' · ') : '') + fmtSize(archivo.size || text.length));
    bar.append(btnToggleEdit, btnSave, btnHistory, btnWrap);

    let extraBtn = null;
    let btnTableFit = null;
    let tableFitCtrls = [];
    if (kind === 'json') {
      extraBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Formatear JSON');
      bar.appendChild(extraBtn);
    } else if (kind === 'csv') {
      btnTableFit = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Ajustar tabla');
      bar.appendChild(btnTableFit);
    }
    function clearTableFits() {
      tableFitCtrls.forEach((c) => { try { c.destroy(); } catch {} });
      tableFitCtrls = [];
    }
    function bindMarkdownTableFits() {
      clearTableFits();
      if (kind !== 'markdown') return;
      viewInner.querySelectorAll('.v-md-table-wrap').forEach((tw) => {
        tableFitCtrls.push(attachTableAutoFit(tw, { minScale: 0.58 }));
      });
    }
    if (global.SuisoPacksUI && typeof global.SuisoPacksUI.openSuiteOverlay === 'function') {
      const btnCM = el('button', { className: 'pill-btn silver sm', type: 'button', 'data-pack-launch': 'code-studio', title: 'Abrir en Code Studio (CodeMirror 6)' }, 'CodeMirror');
      btnCM.onclick = () => global.SuisoPacksUI.openSuiteOverlay('code-studio', {
        root: ctx.root,
        relPath: archivo.relPath,
        fileName: archivo.name,
        initialCode: editArea.value,
        version: currentVersion,
        adapter: ctx.adapter,
        onRefresh: ctx.onRefresh,
        toast: ctx.notificar
      });
      bar.appendChild(btnCM);
    }
    bar.appendChild(info);

    const viewPane = el('div', { className: 'v-text-pane' + (wrapLines ? ' v-wrap-on' : ' v-wrap-off') });
    const viewInner = el('div', { className: 'v-text-inner' });
    viewPane.appendChild(viewInner);
    const editArea = el('textarea', { className: 'v-code-editor hidden', spellcheck: 'false' });
    editArea.value = text;
    const histPane = el('div', { className: 'v-subpanel hidden' });

    function renderPreview(raw) {
      clearTableFits();
      viewInner.textContent = '';
      if (kind === 'markdown') {
        renderSafeMarkdown(viewInner, raw);
        bindMarkdownTableFits();
      } else if (kind === 'csv') {
        const csvWrap = renderCSVTable(viewInner, raw, String(archivo.ext || '').toLowerCase() === '.tsv' ? '\t' : ',', btnTableFit);
        if (csvWrap && csvWrap.fitCtrl) tableFitCtrls.push(csvWrap.fitCtrl);
      } else if (kind === 'json') {
        const pre = el('pre', { className: 'v-pre' });
        try {
          pre.textContent = JSON.stringify(JSON.parse(raw), null, 2);
          info.textContent = 'JSON válido · ' + fmtSize(raw.length);
        } catch (e) {
          pre.textContent = raw;
          info.textContent = 'JSON con error: ' + e.message;
        }
        viewInner.appendChild(pre);
      } else {
        const ext = String(archivo.ext || (String(archivo.name || '').match(/\.[^.]+$/) || [''])[0] || '').toLowerCase();
        const isCode = CODE_HL_EXTS.has(ext) && raw.length <= 250000;
        if (isCode) {
          viewInner.appendChild(renderHighlightedCode(raw));
        } else {
          const pre = el('pre', { className: 'v-pre' }, raw);
          viewInner.appendChild(pre);
        }
      }
    }

    function applyWrapState() {
      viewPane.classList.toggle('v-wrap-on', wrapLines);
      viewPane.classList.toggle('v-wrap-off', !wrapLines);
      btnWrap.textContent = wrapLines ? 'Ajuste: Sí' : 'Ajuste: No';
    }

    btnWrap.onclick = () => {
      userToggledWrap = true;
      wrapLines = !wrapLines;
      applyWrapState();
    };

    const unbindTextFit = observeAutoFit(viewPane, ({ width }) => {
      if (!userToggledWrap) {
        wrapLines = width <= 760;
        applyWrapState();
      }
      tableFitCtrls.forEach((c) => { try { c.refit(); } catch {} });
    });

    const pinchCtrl = attachPinchZoom(viewPane, viewInner, {
      minScale: 0.85,
      maxScale: 3.0,
      doubleTapScale: 1.6,
      onLiveScale: (s) => {
        if (Math.abs(s - 1) <= 0.03) viewInner.style.fontSize = '';
        else viewInner.style.fontSize = Math.round(s * 100) + '%';
        tableFitCtrls.forEach((c) => { try { c.setUserScale(s); } catch {} });
      },
      onCommit: (s) => {
        if (Math.abs(s - 1) <= 0.03) viewInner.style.fontSize = '';
        else viewInner.style.fontSize = Math.round(s * 100) + '%';
        tableFitCtrls.forEach((c) => { try { c.setUserScale(s); } catch {} });
      }
    });

    renderPreview(text);
    let editing = false;
    let currentVersion = archivo.version || '';
    let lastSavedText = text;
    const isDirty = () => editing && editArea.value !== lastSavedText;
    const onTextKeyDown = (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's' && editing) {
        ev.preventDefault();
        btnSave.click();
      }
    };
    editArea.addEventListener('keydown', onTextKeyDown);
    const onBeforeUnload = (ev) => {
      if (isDirty()) { ev.preventDefault(); ev.returnValue = ''; }
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    btnToggleEdit.onclick = () => {
      if (editing && isDirty() && !window.confirm('Tenés cambios sin guardar. ¿Salir de la edición y descartarlos?')) {
        return;
      }
      editing = !editing;
      if (editing) editArea.value = lastSavedText;
      viewPane.classList.toggle('hidden', editing);
      editArea.classList.toggle('hidden', !editing);
      btnSave.classList.toggle('hidden', !editing);
      btnToggleEdit.textContent = editing ? 'Ver vista previa' : 'Editar';
      if (editing) {
        bar.classList.add('v-toolbar-pinned');
        contenedor.insertBefore(bar, contenedor.firstChild);
        editArea.focus();
      } else {
        bar.classList.remove('v-toolbar-pinned');
        contenedor.insertBefore(bar, contenedor.firstChild);
        renderPreview(editArea.value);
      }
      if (typeof contenedor.dispatchEvent === 'function') {
        contenedor.dispatchEvent(new CustomEvent('suiso-toolbar-sync'));
      }
    };

    if (extraBtn) {
      extraBtn.onclick = () => {
        try {
          const pretty = JSON.stringify(JSON.parse(editArea.value), null, 2);
          editArea.value = pretty;
          renderPreview(pretty);
          ctx.notificar('JSON formateado y validado.');
        } catch (e) {
          ctx.notificar('JSON inválido: ' + e.message);
        }
      };
    }

    btnSave.onclick = async () => {
      try {
        const res = await ctx.adapter.saveText(ctx.root, archivo.relPath, editArea.value, {
          expectedVersion: currentVersion,
          keepConflictCopy: true,
          note: 'edición manual'
        });
        if (res.conflict) {
          ctx.notificar('Conflicto detectado: se guardó copia paralela en ' + res.conflictCopyPath);
        } else {
          currentVersion = res.entry.version;
          lastSavedText = editArea.value;
          ctx.notificar('Guardado con copia de seguridad previa en historial.');
          renderPreview(editArea.value);
        }
        if (ctx.onRefresh) ctx.onRefresh();
      } catch (err) {
        ctx.notificar('Error al guardar: ' + err.message);
      }
    };

    btnHistory.onclick = async () => {
      histPane.classList.toggle('hidden');
      if (histPane.classList.contains('hidden')) return;
      histPane.textContent = 'Cargando historial...';
      try {
        const out = await ctx.adapter.history(ctx.root, archivo.relPath);
        histPane.textContent = '';
        const list = out.history || [];
        if (!list.length) {
          histPane.appendChild(el('p', { className: 'muted-note' }, 'Todavía no hay versiones anteriores guardadas.'));
          return;
        }
        list.forEach((h) => {
          const row = el('div', { className: 'v-hist-row' });
          row.appendChild(el('span', {}, h.savedAt + ' · ' + (h.author || 'local') + ' · ' + fmtSize(h.size) + (h.note ? ' · ' + h.note : '')));
          const bRest = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Restaurar');
          bRest.onclick = async () => {
            await ctx.adapter.restoreHistory(ctx.root, archivo.relPath, h.versionId);
            const fresh = await ctx.adapter.readText(ctx.root, archivo.relPath);
            editArea.value = fresh;
            renderPreview(fresh);
            ctx.notificar('Versión restaurada (se respaldó el estado previo).');
          };
          row.appendChild(bRest);
          histPane.appendChild(row);
        });
      } catch (err) {
        histPane.textContent = err.message;
      }
    };

    // Recordar scroll en Modo Lectura + reportar posición al presentador.
    const scrollKey = 'fg_scroll_' + archivo.relPath;
    viewPane.onscroll = () => {
      const pct = viewPane.scrollHeight > viewPane.clientHeight
        ? Math.round((viewPane.scrollTop / (viewPane.scrollHeight - viewPane.clientHeight)) * 100)
        : 0;
      try { localStorage.setItem(scrollKey, String(pct)); } catch {}
      if (ctx.informarPosicion) ctx.informarPosicion('scroll=' + pct);
    };

    contenedor.append(bar, histPane, viewPane, editArea);

    try {
      const savedPct = Number(localStorage.getItem(scrollKey) || '0');
      if (savedPct > 0) {
        setTimeout(() => {
          viewPane.scrollTop = Math.round(((viewPane.scrollHeight - viewPane.clientHeight) * savedPct) / 100);
        }, 40);
      }
    } catch {}

    return {
      irA(pos) {
        if (typeof pos === 'string' && pos.startsWith('scroll=')) {
          const pct = Number(pos.slice(7)) || 0;
          viewPane.scrollTop = Math.round(((viewPane.scrollHeight - viewPane.clientHeight) * pct) / 100);
        }
      },
      cerrar() {
        unbindTextFit();
        clearTableFits();
        pinchCtrl.destroy();
        editArea.removeEventListener('keydown', onTextKeyDown);
        window.removeEventListener('beforeunload', onBeforeUnload);
      }
    };
  }

  function appendSafeInline(node, rawText) {
    const tokens = global.FischglasCore && global.FischglasCore.parseMarkdownInline
      ? global.FischglasCore.parseMarkdownInline(rawText)
      : [{ type: 'text', text: String(rawText == null ? '' : rawText) }];
    tokens.forEach((tk) => {
      if (tk.type === 'code') node.appendChild(el('code', { className: 'v-md-code-inline' }, tk.text));
      else if (tk.type === 'bold') node.appendChild(el('strong', {}, tk.text));
      else if (tk.type === 'italic') node.appendChild(el('em', {}, tk.text));
      else if (tk.type === 'strike') node.appendChild(el('del', {}, tk.text));
      else if (tk.type === 'link' && tk.href) {
        const a = el('a', { href: tk.href, className: 'v-md-link', target: '_blank', rel: 'noopener noreferrer' }, tk.text);
        node.appendChild(a);
      } else {
        node.appendChild(document.createTextNode(tk.text));
      }
    });
  }

  function renderSafeMarkdown(container, raw) {
    const article = el('article', { className: 'v-md-doc' });
    const blocks = global.FischglasCore && global.FischglasCore.parseMarkdownBlocks
      ? global.FischglasCore.parseMarkdownBlocks(raw)
      : [{ type: 'p', text: raw }];
    blocks.forEach((b) => {
      if (b.type === 'code') {
        const wrap = el('div', { className: 'v-md-code-wrap' });
        if (b.lang) wrap.appendChild(el('div', { className: 'v-md-code-lang' }, b.lang));
        wrap.appendChild(renderHighlightedCode(b.text));
        article.appendChild(wrap);
      } else if (/^h[1-6]$/.test(b.type)) {
        const h = el(b.type, {});
        appendSafeInline(h, b.text);
        article.appendChild(h);
      } else if (b.type === 'hr') {
        article.appendChild(el('hr', { className: 'v-md-hr' }));
      } else if (b.type === 'task') {
        const row = el('div', { className: 'v-md-task' });
        const cb = el('input', { type: 'checkbox', disabled: 'true' });
        if (b.checked) cb.checked = true;
        const lbl = el('span', { className: b.checked ? 'v-md-task-done' : '' });
        appendSafeInline(lbl, b.text);
        row.append(cb, lbl);
        article.appendChild(row);
      } else if (b.type === 'li' || b.type === 'oli') {
        const li = el('div', { className: 'v-md-li' });
        li.appendChild(document.createTextNode(b.type === 'oli' ? '▸ ' : '• '));
        appendSafeInline(li, b.text);
        article.appendChild(li);
      } else if (b.type === 'quote') {
        const q = el('blockquote', { className: 'v-quote' });
        appendSafeInline(q, b.text);
        article.appendChild(q);
      } else if (b.type === 'table') {
        const tw = el('div', { className: 'v-table-wrap v-md-table-wrap' });
        const tbl = el('table', { className: 'v-table' });
        const htr = el('tr');
        (b.headers || []).forEach((hc) => { const th = el('th'); appendSafeInline(th, hc); htr.appendChild(th); });
        tbl.appendChild(htr);
        (b.rows || []).forEach((r) => {
          const tr = el('tr');
          r.forEach((c) => { const td = el('td'); appendSafeInline(td, c); tr.appendChild(td); });
          tbl.appendChild(tr);
        });
        tw.appendChild(tbl);
        article.appendChild(tw);
      } else if (b.type === 'spacer') {
        article.appendChild(el('div', { style: { height: '8px' } }));
      } else {
        const p = el('p', {});
        appendSafeInline(p, b.text);
        article.appendChild(p);
      }
    });
    container.appendChild(article);
  }

  function renderCSVTable(container, raw, sep, fitBtn) {
    const filter = el('input', { type: 'search', className: 'aero-input sm', placeholder: 'Filtrar filas...', style: { width: '100%', maxWidth: '320px', marginBottom: '8px' } });
    const wrap = el('div', { className: 'v-table-wrap' });
    const parsed = global.FischglasCore && global.FischglasCore.parseCSV
      ? global.FischglasCore.parseCSV(raw, sep)
      : raw.replace(/\r\n/g, '\n').split('\n').filter(Boolean).map((r) => r.split(sep));
    const rows = parsed.slice(0, 1000);
    let fitCtrl = null;
    function draw(q) {
      wrap.textContent = '';
      const table = el('table', { className: 'v-table' });
      const needle = (q || '').toLowerCase();
      rows.forEach((cols, idx) => {
        if (idx > 0 && needle && !cols.join(' ').toLowerCase().includes(needle)) return;
        const tr = el('tr');
        cols.forEach((c) => tr.appendChild(el(idx === 0 ? 'th' : 'td', {}, c)));
        table.appendChild(tr);
      });
      wrap.appendChild(table);
      if (fitCtrl) fitCtrl.refit();
    }
    filter.oninput = () => draw(filter.value);
    container.append(filter, wrap);
    draw('');
    fitCtrl = attachTableAutoFit(wrap, {
      minScale: 0.56,
      onChange: (on) => {
        if (!fitBtn) return;
        fitBtn.textContent = on ? 'Ajustar tabla' : 'Tabla 100 %';
        fitBtn.className = 'pill-btn ' + (on ? 'blue' : 'silver') + ' sm';
      }
    });
    if (fitBtn) {
      fitBtn.onclick = () => fitCtrl.setAutoFit(!fitCtrl.isAutoFit());
    }
    return { wrap, fitCtrl };
  }

  const CODE_HL_EXTS = new Set([
    '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.go', '.py', '.css', '.scss', '.less', '.sass', '.styl', '.pcss',
    '.c', '.h', '.cpp', '.hpp', '.cc', '.cs', '.java', '.kt', '.kts', '.rs', '.rb', '.php',
    '.swift', '.dart', '.lua', '.sql', '.sh', '.bash', '.zsh', '.fish', '.ps1', '.psm1', '.psd1',
    '.vue', '.svelte', '.astro', '.prisma', '.gradle', '.graphql', '.gql', '.proto',
    '.xml', '.yaml', '.yml', '.toml', '.ini', '.tf', '.tfvars', '.hcl', '.nix', '.zig', '.nim',
    '.ex', '.exs', '.erl', '.hrl', '.hs', '.lhs', '.ml', '.mli', '.fs', '.fsx', '.clj', '.cljs',
    '.scala', '.sc', '.groovy', '.r', '.rmd', '.jl', '.m', '.mm', '.pl', '.pm', '.pas', '.f90', '.f95',
    '.asm', '.s', '.nasm', '.wat', '.v', '.sv', '.vhd', '.vhdl', '.sol', '.wgsl', '.glsl', '.vert', '.frag',
    '.hlsl', '.metal', '.cu', '.cuh', '.ino', '.vb', '.vbs', '.awk', '.cmake', '.mk', '.bazel', '.bzl',
    '.jsonc', '.json5', '.tex', '.rst', '.adoc', '.bat', '.cmd', '.mod', '.lock'
  ]);
  const CODE_TOKEN_RE = /(\/\/[^\n]*|--[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:function|return|const|let|var|if|else|for|while|do|loop|switch|case|break|continue|class|interface|implements|extends|import|export|from|default|async|await|try|catch|finally|throw|new|package|func|type|struct|trait|defer|go|select|chan|map|range|def|elif|pass|with|as|lambda|yield|pub|fn|impl|match|enum|val|fun|object|override|private|public|protected|static|final|void|mut|ref|unsafe|extern|use|mod|crate|where|comptime|using|namespace|template|typename|resource|module|variable|output|provider|data|locals|contract|event|require|end|then|begin|val|fun|module|SELECT|FROM|WHERE|JOIN|INNER|LEFT|RIGHT|ON|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|ALTER|DROP|TABLE|ORDER|GROUP|BY|LIMIT|true|false|null|nil|None|undefined|int|uint|i32|i64|u32|u64|f32|f64|usize|str|string|bool|boolean|float|double|any|self|this)\b|\b\d+(?:\.\d+)?\b)/g;

  function renderHighlightedCode(raw) {
    const pre = el('pre', { className: 'v-pre v-code-hl' });
    const src = String(raw || '');
    let last = 0;
    let m;
    CODE_TOKEN_RE.lastIndex = 0;
    while ((m = CODE_TOKEN_RE.exec(src)) !== null) {
      if (m.index > last) pre.appendChild(document.createTextNode(src.slice(last, m.index)));
      const tok = m[0];
      let cls = 'tok-kw';
      if (tok.startsWith('//') || tok.startsWith('#') || tok.startsWith('/*')) cls = 'tok-com';
      else if (tok[0] === '"' || tok[0] === '\'' || tok[0] === '`') cls = 'tok-str';
      else if (/^\d/.test(tok)) cls = 'tok-num';
      pre.appendChild(el('span', { className: cls }, tok));
      last = m.index + tok.length;
    }
    if (last < src.length) pre.appendChild(document.createTextNode(src.slice(last)));
    return pre;
  }

  register({
    id: 'text',
    nombre: 'Texto y código',
    extensiones: [
      '.txt', '.log', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.go', '.py',
      '.css', '.scss', '.less', '.sass', '.styl', '.pcss', '.xml', '.yml', '.yaml',
      '.ini', '.cfg', '.conf', '.toml', '.env', '.sql', '.sh', '.bash', '.zsh', '.fish',
      '.ps1', '.psm1', '.psd1', '.bat', '.cmd', '.vb', '.vbs', '.awk', '.sed',
      '.c', '.h', '.cpp', '.hpp', '.cc', '.cs', '.java', '.kt', '.kts', '.rs', '.rb', '.php',
      '.swift', '.dart', '.lua', '.vue', '.svelte', '.astro', '.prisma', '.gradle', '.properties',
      '.graphql', '.gql', '.proto', '.srt', '.vtt', '.ass', '.ssa', '.lrc', '.nfo', '.m3u', '.m3u8',
      '.rst', '.adoc', '.asciidoc', '.tex', '.bib', '.org', '.jsonc', '.json5', '.ndjson',
      '.tf', '.tfvars', '.hcl', '.nix', '.zig', '.nim', '.ex', '.exs', '.erl', '.hrl',
      '.hs', '.lhs', '.ml', '.mli', '.fs', '.fsx', '.fsi', '.clj', '.cljs', '.cljc', '.edn',
      '.scala', '.sc', '.groovy', '.r', '.rmd', '.jl', '.m', '.mm', '.pl', '.pm',
      '.pas', '.pp', '.f90', '.f95', '.f03', '.asm', '.s', '.nasm', '.wat',
      '.v', '.sv', '.vhd', '.vhdl', '.sol', '.wgsl', '.glsl', '.vert', '.frag',
      '.hlsl', '.metal', '.cu', '.cuh', '.ino', '.cmake', '.mk', '.make', '.ninja',
      '.bazel', '.bzl', '.csproj', '.vbproj', '.fsproj', '.sln', '.xaml', '.plist',
      '.editorconfig', '.gitignore', '.gitattributes', '.dockerignore', '.npmrc',
      '.htaccess', '.lock', '.mod', '.sum', '.inf', '.reg'
    ],
    puedeEditar: true,
    abrir: (c, a, ctx) => openTextBased(c, a, ctx, 'text')
  });
  register({ id: 'markdown', nombre: 'Markdown', extensiones: ['.md', '.markdown', '.mdx', '.mdown', '.mkd'], puedeEditar: true, abrir: (c, a, ctx) => openTextBased(c, a, ctx, 'markdown') });
  register({ id: 'json', nombre: 'JSON', extensiones: ['.json', '.jsonl'], puedeEditar: true, abrir: (c, a, ctx) => openTextBased(c, a, ctx, 'json') });
  register({ id: 'csv', nombre: 'CSV / TSV', extensiones: ['.csv', '.tsv'], puedeEditar: true, abrir: (c, a, ctx) => openTextBased(c, a, ctx, 'csv') });



  function parentDir(relPath) {
    const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const idx = clean.lastIndexOf('/');
    return idx >= 0 ? clean.slice(0, idx) : '';
  }

  function ensurePickerStyles() {
    if (document.getElementById('suiso-picker-css')) return;
    const st = document.createElement('style');
    st.id = 'suiso-picker-css';
    st.textContent =
      '.suiso-picker-bd{position:fixed;inset:0;z-index:260;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(10,30,55,.55);backdrop-filter:blur(4px);}' +
      '.suiso-picker-modal{width:min(520px,100%);max-height:82dvh;display:flex;flex-direction:column;border-radius:14px;border:1px solid #a8cde6;background:#fff;color:#173b59;box-shadow:0 18px 48px rgba(8,30,60,.36);overflow:hidden;}' +
      'html[data-fg-theme="night"] .suiso-picker-modal{background:#172b47;color:#eef6ff;border-color:#355d8c;}' +
      '.suiso-picker-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 14px;border-bottom:1px solid #d4e6f4;font-weight:700;font-size:14px;}' +
      'html[data-fg-theme="night"] .suiso-picker-head{border-bottom-color:#2f517c;}' +
      '.suiso-picker-nav{display:flex;align-items:center;gap:6px;padding:8px 12px;background:#f2f8fd;border-bottom:1px solid #dcebf6;font-size:12px;}' +
      'html[data-fg-theme="night"] .suiso-picker-nav{background:#11223a;border-bottom-color:#2b4a70;}' +
      '.suiso-picker-path{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}' +
      '.suiso-picker-list{flex:1;min-height:140px;max-height:320px;overflow:auto;padding:6px 8px;display:flex;flex-direction:column;gap:4px;}' +
      '.suiso-picker-item{display:flex;align-items:center;gap:8px;width:100%;min-height:40px;padding:7px 10px;border:1px solid transparent;border-radius:8px;background:transparent;color:inherit;text-align:left;cursor:pointer;font-size:13px;}' +
      '.suiso-picker-item:hover,.suiso-picker-item:focus-visible{background:#e7f4ff;border-color:#9bc9ea;outline:none;}' +
      'html[data-fg-theme="night"] .suiso-picker-item:hover{background:#213d64;border-color:#4476b0;}' +
      '.suiso-picker-foot{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-top:1px solid #d4e6f4;background:#f8fcff;}' +
      'html[data-fg-theme="night"] .suiso-picker-foot{background:#13253e;border-top-color:#2f517c;}' +
      '.suiso-picker-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;}' +
      '.suiso-picker-input{flex:1;min-width:140px;min-height:38px;padding:6px 10px;border:1px solid #9ec0d9;border-radius:8px;background:#fff;color:#173b59;font:inherit;font-size:12.5px;}' +
      'html[data-fg-theme="night"] .suiso-picker-input{background:#0f1d32;color:#eef6ff;border-color:#3a6290;}';
    document.head.appendChild(st);
  }

  function pickFileInFolder(adapter, root, opts) {
    const o = opts || {};
    if (!adapter || typeof adapter.list !== 'function' || !root) {
      return Promise.resolve(o.fallbackDefault || null);
    }
    ensurePickerStyles();
    const extSet = Array.isArray(o.extensions) && o.extensions.length
      ? new Set(o.extensions.map((x) => String(x).toLowerCase()))
      : null;

    return new Promise((resolve) => {
      let curDir = o.startDir || '';
      let done = false;
      const bd = el('div', { className: 'suiso-picker-bd', role: 'dialog', 'aria-modal': 'true' });
      const modal = el('section', { className: 'suiso-picker-modal' });
      const head = el('header', { className: 'suiso-picker-head' });
      const titleEl = el('span', {}, o.title || 'Elegir archivo');
      const closeBtn = el('button', { className: 'pill-btn silver sm', type: 'button', 'aria-label': 'Cerrar' }, '×');
      head.append(titleEl, closeBtn);

      const nav = el('div', { className: 'suiso-picker-nav' });
      const upBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, '↑ Subir');
      const pathLbl = el('span', { className: 'suiso-picker-path' }, '/');
      nav.append(upBtn, pathLbl);

      const listEl = el('div', { className: 'suiso-picker-list' });
      const foot = el('footer', { className: 'suiso-picker-foot' });
      const manualRow = el('div', { className: 'suiso-picker-row' });
      const manualInp = el('input', {
        className: 'suiso-picker-input',
        type: 'text',
        placeholder: 'O escribir ruta relativa…',
        value: o.fallbackDefault || ''
      });
      const manualOk = el('button', { className: 'pill-btn blue sm', type: 'button' }, 'Usar ruta');
      const cancelBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Cancelar');
      manualRow.append(manualInp, manualOk, cancelBtn);
      foot.appendChild(manualRow);

      modal.append(head, nav, listEl, foot);
      bd.appendChild(modal);
      document.body.appendChild(bd);

      const onKey = (ev) => {
        if (ev.key === 'Escape') {
          ev.stopPropagation();
          ev.preventDefault();
          finish(null);
        }
      };
      document.addEventListener('keydown', onKey, true);

      function finish(val) {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        bd.remove();
        resolve(val);
      }

      async function load() {
        pathLbl.textContent = curDir ? ('/ ' + curDir) : '/ (carpeta raíz)';
        upBtn.disabled = !curDir;
        listEl.textContent = 'Cargando…';
        try {
          const res = await adapter.list(root, { dir: curDir, sortBy: 'name', limit: 300 });
          const items = (res && res.entries) || [];
          const dirs = items.filter((e) => e.isDir);
          const files = items.filter((e) => {
            if (e.isDir) return false;
            if (o.excludeRelPath && e.relPath === o.excludeRelPath) return false;
            if (!extSet) return true;
            const dot = e.name.lastIndexOf('.');
            return dot >= 0 && extSet.has(e.name.slice(dot).toLowerCase());
          });
          listEl.textContent = '';
          dirs.forEach((d) => {
            const b = el('button', { className: 'suiso-picker-item', type: 'button' }, '📁 ' + d.name);
            b.onclick = () => { curDir = d.relPath; load(); };
            listEl.appendChild(b);
          });
          files.forEach((f) => {
            const b = el('button', { className: 'suiso-picker-item', type: 'button' }, '📄 ' + f.name + '  (' + fmtSize(f.size || 0) + ')');
            b.onclick = () => finish(f.relPath);
            listEl.appendChild(b);
          });
          if (!dirs.length && !files.length) {
            listEl.appendChild(el('p', { className: 'muted-note', style: { padding: '14px' } }, o.emptyHint || 'No hay archivos compatibles en esta carpeta.'));
          }
        } catch (err) {
          listEl.textContent = 'Error listando carpeta: ' + err.message;
        }
      }

      upBtn.onclick = () => { if (curDir) { curDir = parentDir(curDir); load(); } };
      closeBtn.onclick = () => finish(null);
      cancelBtn.onclick = () => finish(null);
      bd.onclick = (ev) => { if (ev.target === bd) finish(null); };
      manualOk.onclick = () => finish(manualInp.value.trim() || null);
      manualInp.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); finish(manualInp.value.trim() || null); } };
      load();
    });
  }

  function pickFolderInRoot(adapter, root, opts) {
    const o = opts || {};
    if (!adapter || typeof adapter.list !== 'function' || !root) {
      return Promise.resolve(null);
    }
    ensurePickerStyles();
    return new Promise((resolve) => {
      let curDir = o.startDir || '';
      let done = false;
      const bd = el('div', { className: 'suiso-picker-bd', role: 'dialog', 'aria-modal': 'true' });
      const modal = el('section', { className: 'suiso-picker-modal' });
      const head = el('header', { className: 'suiso-picker-head' });
      head.append(el('span', {}, o.title || 'Elegir carpeta de destino'));
      const closeBtn = el('button', { className: 'pill-btn silver sm', type: 'button', 'aria-label': 'Cerrar' }, '×');
      head.appendChild(closeBtn);

      const nav = el('div', { className: 'suiso-picker-nav' });
      const upBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, '↑ Subir');
      const pathLbl = el('span', { className: 'suiso-picker-path' }, '/');
      const newDirBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, '＋ Carpeta');
      nav.append(upBtn, pathLbl, newDirBtn);

      const listEl = el('div', { className: 'suiso-picker-list' });
      const foot = el('footer', { className: 'suiso-picker-foot' });
      const nameRow = el('div', { className: 'suiso-picker-row' });
      const nameInp = el('input', {
        className: 'suiso-picker-input',
        type: 'text',
        placeholder: 'Nombre final del archivo o carpeta',
        value: o.defaultFileName || ''
      });
      const okBtn = el('button', { className: 'pill-btn blue sm', type: 'button' }, o.confirmLabel || 'Confirmar');
      const cancelBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, 'Cancelar');
      nameRow.append(nameInp, okBtn, cancelBtn);
      foot.appendChild(nameRow);

      modal.append(head, nav, listEl, foot);
      bd.appendChild(modal);
      document.body.appendChild(bd);

      const onKey = (ev) => {
        if (ev.key === 'Escape') {
          ev.stopPropagation();
          ev.preventDefault();
          finish(null);
        }
      };
      document.addEventListener('keydown', onKey, true);

      function finish(val) {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        bd.remove();
        resolve(val);
      }

      async function load() {
        pathLbl.textContent = curDir ? ('/ ' + curDir) : '/ (carpeta raíz)';
        upBtn.disabled = !curDir;
        listEl.textContent = 'Cargando…';
        try {
          const res = await adapter.list(root, { dir: curDir, sortBy: 'name', limit: 300 });
          const dirs = ((res && res.entries) || []).filter((e) => e.isDir);
          listEl.textContent = '';
          dirs.forEach((d) => {
            const b = el('button', { className: 'suiso-picker-item', type: 'button' }, '📁 ' + d.name);
            b.onclick = () => { curDir = d.relPath; load(); };
            listEl.appendChild(b);
          });
          if (!dirs.length) {
            listEl.appendChild(el('p', { className: 'muted-note', style: { padding: '14px' } }, 'No hay subcarpetas acá. Podés guardar en esta carpeta o crear una nueva.'));
          }
        } catch (err) {
          listEl.textContent = 'Error listando carpeta: ' + err.message;
        }
      }

      const submit = () => {
        const nm = nameInp.value.trim();
        if (!nm) return;
        finish(curDir ? (curDir + '/' + nm) : nm);
      };

      newDirBtn.onclick = async () => {
        const nm = (global.SuisoShell && typeof global.SuisoShell.promptDialog === 'function')
          ? await global.SuisoShell.promptDialog('Nueva carpeta', 'Nombre de la carpeta:', 'Nueva carpeta')
          : global.prompt('Nombre de la carpeta:', 'Nueva carpeta');
        if (!nm || !nm.trim()) return;
        try {
          const rel = curDir ? (curDir + '/' + nm.trim()) : nm.trim();
          await adapter.mkdir(root, rel);
          curDir = rel;
          load();
        } catch (err) {
          if (global.SuisoShell && global.SuisoShell.toast) global.SuisoShell.toast(err.message);
        }
      };
      upBtn.onclick = () => { if (curDir) { curDir = parentDir(curDir); load(); } };
      okBtn.onclick = submit;
      nameInp.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); submit(); } };
      closeBtn.onclick = () => finish(null);
      cancelBtn.onclick = () => finish(null);
      bd.onclick = (ev) => { if (ev.target === bd) finish(null); };
      load();
    });
  }

  function viewerSurfaceTheme(viewerId) {
    return ['image', 'video', 'cbz', 'model3d', 'pptx', 'pdf'].includes(String(viewerId || ''))
      ? 'dark'
      : 'light';
  }

  function dockViewerToolbars(bodyEl, toolsSlotEl, onCountChange, onCloseDrawer) {
    if (!bodyEl || !toolsSlotEl) {
      return { disconnect() {}, sync() {} };
    }
    const autoCloseRe = /editar|metadatos|organizar|historial|subt[íi]tulos|ocr|codemirror|media studio|audio studio|office wasm|unir|ver \/ editar/i;
    const docked = [];

    function countControls() {
      return toolsSlotEl.querySelectorAll('button, select, a, input[type="file"], input[type="checkbox"]').length;
    }

    function notify() {
      if (typeof onCountChange === 'function') {
        try { onCountChange(countControls()); } catch {}
      }
    }

    function clearDocked() {
      while (docked.length) docked.pop();
      toolsSlotEl.textContent = '';
    }

    function sync() {
      const bars = Array.from(bodyEl.children).filter(
        (ch) => ch && ch.classList && ch.classList.contains('v-toolbar') && !ch.classList.contains('v-toolbar-pinned')
      );
      if (bars.length > 0) {
        clearDocked();
        bars.forEach((bar) => {
          toolsSlotEl.appendChild(bar);
          docked.push(bar);
        });
      }
      notify();
    }

    const onSlotClick = (ev) => {
      const btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!btn || !toolsSlotEl.contains(btn)) return;
      const label = (btn.textContent || '').trim() + ' ' + (btn.getAttribute('title') || '');
      if (autoCloseRe.test(label) && typeof onCloseDrawer === 'function') {
        setTimeout(() => {
          try { onCloseDrawer(); } catch {}
        }, 0);
      }
    };
    toolsSlotEl.addEventListener('click', onSlotClick);
    bodyEl.addEventListener('suiso-toolbar-sync', sync);

    const observer = typeof MutationObserver === 'function'
      ? new MutationObserver(() => sync())
      : null;
    if (observer) observer.observe(bodyEl, { childList: true });
    sync();

    return {
      sync,
      disconnect() {
        if (observer) observer.disconnect();
        toolsSlotEl.removeEventListener('click', onSlotClick);
        bodyEl.removeEventListener('suiso-toolbar-sync', sync);
        clearDocked();
        notify();
      }
    };
  }

  const __viewersAPI = {
    register,
    findForEntry,
    list: () => modules.slice(),
    el,
    fmtSize,
    fetchFileBuffer,
    attachSwipe,
    attachPinchZoom,
    observeAutoFit,
    attachTableAutoFit,
    computeContainRect,
    buildResponsiveIframeSrcdoc,
    createFloatingIndicator,
    isLikelyTextBuffer,
    bytesToBase64,
    downloadBlob,
    sanitizeWinAnsi,
    makeSafeCopyRelPath,
    saveNewBinaryCopy,
    readTextWithFallback,
    openTextBased,
    renderPDFViewer: null,
    viewerSurfaceTheme,
    dockViewerToolbars,
    pickFileInFolder,
    pickFolderInRoot,
    parentDir
  };
  if (global.Suiso && typeof global.Suiso.register === 'function') {
    global.Suiso.register('viewers', __viewersAPI, ['FischglasViewers']);
  } else {
    global.FischglasViewers = __viewersAPI;
  }
})(window);
