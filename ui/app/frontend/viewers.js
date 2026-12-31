/* Registro modular de visores (contrato de la Guía §3).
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
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }


  const modules = [];
  const editorBase = typeof document !== 'undefined' && document.currentScript?.src;
  const quickFormats = /^(?:js|mjs|cjs|ts|jsx|tsx|py|go|java|kt|c|h|cpp|cc|hpp|cs|rs|php|rb|swift|dart|html?|css|scss|json|ya?ml|xml|sql|ini|cfg|conf|toml|md|markdown|txt)$/i;
  let editorLoad;
  function loadQuickEditor() {
    if (!editorLoad) editorLoad = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('quick-edit.js', editorBase).href;
      const style = document.createElement('link');
      style.rel = 'stylesheet';
      style.href = new URL('quick-edit.css', editorBase).href;
      style.onerror = script.onerror = () => {
        style.remove();
        editorLoad = null;
        reject(new Error(uiText('No se pudo cargar Edición rápida.')));
      };
      script.onload = () => resolve();
      style.onload = () => document.head.appendChild(script);
      document.head.appendChild(style);

    });
    return editorLoad;
  }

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

  const kit = global.FiderKit || (global.Fider && global.Fider.kit);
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
    const nb = global.FiderNative;
    if (!nb || typeof nb.getEngineConfig !== 'function') return false;
    try {
      const raw = nb.getEngineConfig();
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && parsed.baseURL && parsed.token) {
        global.__FIDER_ENGINE__ = Object.assign({}, global.__FIDER_ENGINE__ || {}, parsed);
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function fetchFileBuffer(archivo, ctx) {
    const maxAttempts = global.FiderNative ? 2 : 1;
    let res;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const cfg = global.__FIDER_ENGINE__ || null;
      const headers = {};
      if (cfg && cfg.token) {
        headers[cfg.tokenHeader || 'X-Fider-Token'] = cfg.token;
      } else if (global.__FIDER_UI_TOKEN__) {
        headers['X-UI-Token'] = global.__FIDER_UI_TOKEN__;
      }
      const target = (ctx && ctx.adapter && typeof ctx.adapter.fileURL === 'function' && ctx.root && archivo && archivo.relPath)
        ? ctx.adapter.fileURL(ctx.root, archivo.relPath, false)
        : (archivo && archivo.url);
      try {
        res = await fetch(target, { headers, cache: 'no-store', signal: ctx?.signal });
      } catch (err) {
        if (ctx?.signal?.aborted) throw err;
        if (attempt + 1 < maxAttempts && global.FiderNative) {
          refreshAndroidEngineForFetch();
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }
        throw err;
      }
      if (res.status === 401 && global.FiderNative && attempt + 1 < maxAttempts) {
        refreshAndroidEngineForFetch();
        continue;
      }
      break;
    }
    if (!res || !res.ok) throw new Error(uiText('No se pudo leer el archivo (HTTP ') + (res ? res.status : 0) + ')');
    if (ctx?.maxBytes && Number(res.headers.get('Content-Length')) > ctx.maxBytes) {
      await res.body?.cancel();
      throw Error(uiText('El archivo supera el límite de Edición rápida.'));
    }
    return res.arrayBuffer();
  }

  function isTargetZoomed(evTarget, stopAt) {
    let cur = evTarget;
    while (cur && cur !== document.body) {
      if (typeof cur.__fiderIsZoomed === 'function' && cur.__fiderIsZoomed()) return true;
      if (cur.__fiderLastPinchTs && (Date.now() - cur.__fiderLastPinchTs) < 380) return true;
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

  // The cards stay in document order even when their measured heights change.
  function pageAtOffset(cards, offset) {
    let low = 0, high = cards.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (cards[mid].offsetTop <= offset) low = mid + 1;
      else high = mid;
    }
    return Math.max(0, low - 1);
  }

  function attachSlidePan(stage) {
    stage.tabIndex = 0;
    stage.setAttribute('role', 'region');
    stage.setAttribute('aria-label', uiText('Diapositiva. Con zoom, arrastrá o usá las flechas para desplazarte.'));
    let drag;
    const overflow = () => stage.scrollWidth > stage.clientWidth + 1 || stage.scrollHeight > stage.clientHeight + 1;
    stage.addEventListener('pointermove', (ev) => {
      if (ev.pointerType !== 'mouse') return;
      if (!drag) {
        stage.classList.toggle('v-can-pan', overflow());
        return;
      }
      if (ev.pointerId !== drag.id) return;
      stage.scrollLeft = drag.x - ev.clientX;
      stage.scrollTop = drag.y - ev.clientY;
    });
    stage.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType !== 'mouse' || ev.button !== 0 || !overflow() ||
          ev.target.closest('a,button,input,select,textarea') || ev.shiftKey) return;
      ev.preventDefault();
      stage.focus({ preventScroll: true });
      stage.setPointerCapture(ev.pointerId);
      stage.classList.add('v-can-pan', 'is-panning');
      drag = { id: ev.pointerId, x: stage.scrollLeft + ev.clientX, y: stage.scrollTop + ev.clientY };
    });
    const end = () => { drag = null; stage.classList.remove('is-panning'); };
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(name, end);
    stage.addEventListener('keydown', (ev) => {
      if (!overflow() || !ev.key.startsWith('Arrow')) return;
      ev.stopPropagation();
    });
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
      if (ev.__fiderSwipeHandled) return;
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
          ev.__fiderSwipeHandled = true;
          targetEl.dispatchEvent(new CustomEvent('fider-viewer-swipe', { bubbles: true, detail: { dir: 1 } }));
        } else if (res !== false) {
          ev.__fiderSwipeHandled = true;
        }
      } else {
        const res = onPrev ? onPrev(ev) : false;
        if (res === false && o.chainBoundary !== false) {
          ev.__fiderSwipeHandled = true;
          targetEl.dispatchEvent(new CustomEvent('fider-viewer-swipe', { bubbles: true, detail: { dir: -1 } }));
        } else if (res !== false) {
          ev.__fiderSwipeHandled = true;
        }
      }
    };
    // Nested paged viewers get first refusal. Never turn a pan or selection into a page turn.
    let pressed;
    const rememberPress = ev => {
      pressed = ev.isPrimary && ev.button === 0 ? { x: ev.clientX, y: ev.clientY, time: Date.now() } : null;
    };
    const edgeTap = ev => {
      const down = pressed;
      pressed = null;
      if (!down || ev.defaultPrevented || ev.__fiderSwipeHandled || Date.now() - down.time > 480 ||
          Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 9 || isTargetZoomed(ev.target, targetEl)) return;
      if (ev.target.closest('button,a,input,select,textarea,summary,label,video,audio,[role="button"],[contenteditable],.v-toolbar,.v-subpanel') ||
          !window.getSelection()?.isCollapsed || findHorizontalScroller(ev.target, targetEl)) return;
      const rect = targetEl.getBoundingClientRect();
      const edge = Math.min(88, rect.width * 0.18);
      const dir = ev.clientX < rect.left + edge ? -1 : ev.clientX > rect.right - edge ? 1 : 0;
      if (!dir) return;
      ev.__fiderSwipeHandled = true;
      const action = dir > 0 ? onNext : onPrev;
      if (action?.(ev) === false && o.chainBoundary !== false) {
        targetEl.dispatchEvent(new CustomEvent('fider-viewer-swipe', { bubbles: true, detail: { dir } }));
      }
    };
    targetEl.addEventListener('pointerdown', rememberPress);
    targetEl.addEventListener('click', edgeTap);
    targetEl.addEventListener('touchstart', onStart, { passive: true });
    targetEl.addEventListener('touchmove', onMove, { passive: true });
    targetEl.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      targetEl.removeEventListener('pointerdown', rememberPress);
      targetEl.removeEventListener('click', edgeTap);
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
    let pinchEngaged = false;
    let liveScale = scale;
    let lastTapTs = 0, lastTapX = 0, lastTapY = 0;
    let singleStartX = 0, singleStartY = 0, singleMoved = false;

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

    stageEl.__fiderIsZoomed = () => (stageEl.classList.contains('c2r-pptx-stage') && stageEl.scrollWidth > stageEl.clientWidth + 1) || curScale() > 1.05 || (pinching && liveScale > 1.05);

    const onTouchStart = (ev) => {
      if (!ev.touches) return;
      if (ev.touches.length === 2) {
        pinching = true;
        pinchEngaged = false;
        lastTapTs = 0;
        stageEl.__fiderLastPinchTs = Date.now();
        const midX = (ev.touches[0].clientX + ev.touches[1].clientX) / 2;
        const midY = (ev.touches[0].clientY + ev.touches[1].clientY) / 2;
        const rect = stageEl.getBoundingClientRect();
        const vpX = midX - rect.left;
        const vpY = midY - rect.top;
        const frame = stageEl.classList.contains('c2r-pptx-stage') && target && target.getBoundingClientRect();
        const docX = frame ? midX - frame.left : stageEl.scrollLeft + vpX;
        const docY = frame ? midY - frame.top : stageEl.scrollTop + vpY;
        const tw = Math.max(1, (target && target.offsetWidth) || stageEl.scrollWidth || stageEl.clientWidth);
        const th = Math.max(1, (target && target.offsetHeight) || stageEl.scrollHeight || stageEl.clientHeight);
        pinchAnchor = { fx: Math.max(0, Math.min(1, docX / tw)), fy: Math.max(0, Math.min(1, docY / th)), vpX, vpY, docX, docY };
        pinchStartDist = Math.hypot(
          ev.touches[0].clientX - ev.touches[1].clientX,
          ev.touches[0].clientY - ev.touches[1].clientY
        );
        pinchStartScale = curScale();
        liveScale = pinchStartScale;
      } else if (ev.touches.length === 1) {
        const tx = ev.touches[0].clientX, ty = ev.touches[0].clientY;
        singleStartX = tx;
        singleStartY = ty;
        singleMoved = false;
        const tgtTag = (ev.target && ev.target.closest)
          ? ev.target.closest('button, input, select, textarea, a, summary, label')
          : null;
        if (!o.disableDoubleTap && !tgtTag) {
          const now = Date.now();
          if (now - lastTapTs < 290 && Math.hypot(tx - lastTapX, ty - lastTapY) < 26) {
            lastTapTs = 0;
            if (typeof o.onDoubleTap === 'function') {
              o.onDoubleTap(curScale());
            } else {
              commit(curScale() > 1.05 ? 1 : (o.doubleTapScale || 2));
            }
            stageEl.__fiderLastPinchTs = Date.now();
          } else {
            lastTapTs = now; lastTapX = tx; lastTapY = ty;
          }
        } else {
          lastTapTs = 0;
        }
      }
    };

    const onTouchMove = (ev) => {
      if (!ev.touches) return;
      if (ev.touches.length === 1 && !pinching) {
        if (Math.hypot(ev.touches[0].clientX - singleStartX, ev.touches[0].clientY - singleStartY) > 10) {
          singleMoved = true;
          lastTapTs = 0;
        }
        return;
      }
      if (!pinching || ev.touches.length !== 2 || pinchStartDist < 12) return;
      const d = Math.hypot(
        ev.touches[0].clientX - ev.touches[1].clientX,
        ev.touches[0].clientY - ev.touches[1].clientY
      );
      if (!pinchEngaged) {
        if (Math.abs(d - pinchStartDist) < 14) return;
        pinchEngaged = true;
      }
      ev.preventDefault();
      stageEl.__fiderLastPinchTs = Date.now();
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
      if (!pinching) {
        if (singleMoved) { lastTapTs = 0; singleMoved = false; }
        return;
      }
      if (ev.touches && ev.touches.length >= 2) return;
      const wasEngaged = pinchEngaged;
      pinching = false;
      pinchEngaged = false;
      stageEl.__fiderLastPinchTs = Date.now();
      const committedAnchor = pinchAnchor;
      pinchAnchor = null;
      if (wasEngaged) commit(liveScale, { anchor: committedAnchor });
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
        delete stageEl.__fiderIsZoomed;
        delete stageEl.__fiderLastPinchTs;
        stageEl.removeEventListener('touchstart', onTouchStart);
        stageEl.removeEventListener('touchmove', onTouchMove);
        stageEl.removeEventListener('touchend', onTouchEnd);
        stageEl.removeEventListener('touchcancel', onTouchEnd);
        stageEl.removeEventListener('wheel', onWheel);
      }
    };
  }

  function computeContainRect(availW, availH, aspectRatio) {
    if (global.FiderCore && typeof global.FiderCore.computeContainRect === 'function') {
      return global.FiderCore.computeContainRect(availW, availH, aspectRatio);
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
    if (global.FiderCore && typeof global.FiderCore.computeTableAutoFitScale === 'function') {
      return global.FiderCore.computeTableAutoFitScale(availW, tableW, minScale);
    }
    const aw = Number(availW) || 0;
    const tw = Number(tableW) || 0;
    const minS = Number(minScale) > 0 ? Math.min(1, Number(minScale)) : 0.58;
    if (aw <= 0 || tw <= 0 || tw <= aw) return 1;
    return Math.max(minS, Math.min(1, Math.round((aw / tw) * 1000) / 1000));
  }

  function buildResponsiveIframeSrcdoc(rawHtml, opts) {
    if (global.FiderCore && typeof global.FiderCore.buildResponsiveIframeSrcdoc === 'function') {
      return global.FiderCore.buildResponsiveIframeSrcdoc(rawHtml, opts);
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
    a.download = fileName || uiText('archivo');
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
      await ctx.adapter.saveBinary(ctx.root, copyPath, dataUrl, { note: note || uiText('copia nueva generada offline') });
      if (ctx.notificar) ctx.notificar(uiText('Copia nueva guardada en ') + copyPath + ' (original intacto).');
      if (ctx.onRefresh) ctx.onRefresh();
      return { saved: true, copyPath };
    }
    const baseName = copyPath.split('/').pop() || 'copia.pdf';
    downloadBlob(new Blob([uint8Bytes], { type: mime }), baseName);
    if (ctx && ctx.notificar) ctx.notificar(uiText('Copia nueva descargada como ') + baseName + ' (original intacto).');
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
      const cfg = global.__FIDER_ENGINE__ || null;
      const headers = {};
      if (cfg && cfg.token) headers[cfg.tokenHeader || 'X-Fider-Token'] = cfg.token;
      else if (global.__FIDER_UI_TOKEN__) headers['X-UI-Token'] = global.__FIDER_UI_TOKEN__;
      const res = await fetch(archivo.url, { headers, cache: 'no-store' });
      if (res.ok) return res.text();
    }
    if (ctx && ctx.adapter && typeof ctx.adapter.readText === 'function') {
      return ctx.adapter.readText(ctx.root, archivo.relPath);
    }
    throw new Error(uiText('No se pudo leer el archivo de texto.'));
  }

  // 2. TEXTO / CÓDIGO / MARKDOWN / JSON / YAML / XML / BIBTEX / CSV (H2-01, H2-04, Sprint D)
  async function openTextBased(contenedor, archivo, ctx, kind, opts) {
    const o = opts || {};
    const VC = global.FiderViewerCommon || null;
    const isAndroid = !!(global.__FIDER_ENGINE__ && global.__FIDER_ENGINE__.platform === 'android');
    const ext = String(archivo.ext || (String(archivo.name || '').match(/\.[^.]+$/) || [''])[0] || '').toLowerCase();
    const isJSONL = ext === '.jsonl' || ext === '.ndjson';
    const isYAML = ext === '.yml' || ext === '.yaml';
    const isXML = ext === '.xml' || ext === '.xaml' || ext === '.plist' || ext === '.csproj' || ext === '.vbproj' || ext === '.fsproj';
    const isBib = ext === '.bib';
    const isRmd = ext === '.rmd' || ext === '.qmd';
    const isCodeLike = kind === 'text' && CODE_HL_EXTS.has(ext);
    const langLabel = (VC && typeof VC.formatLanguageLabel === 'function') ? VC.formatLanguageLabel(ext, archivo.name) : (ext ? ext.slice(1).toUpperCase() : uiText('Texto'));

    contenedor.textContent = uiText('Cargando...');
    const LARGE_LIMIT = (isAndroid || (global.innerWidth && global.innerWidth <= 760)) ? 500000 : 1500000;
    let partial = false;
    let fullText = o.prefetchedText != null ? String(o.prefetchedText) : null;
    if (fullText === null && archivo.size > LARGE_LIMIT && archivo.url &&
        (kind === 'text' || kind === 'markdown') && !isYAML && !isXML && !isBib) {
      const url = new URL(archivo.url, global.location.href);
      if (url.hostname === '127.0.0.1' && url.protocol === 'http:') {
        try {
          const res = await fetch(url, { headers: { Range: 'bytes=0-' + (LARGE_LIMIT - 1) }, signal: ctx?.signal });
          if (res.status === 206) {
            partial = true;
            fullText = new TextDecoder().decode(await res.arrayBuffer(), { stream: true });
          } else if (res.ok) fullText = await res.text();
        } catch (err) {
          if (ctx?.signal?.aborted) throw err;
        }
      }
    }
    if (fullText === null) fullText = await readTextWithFallback(archivo, ctx);
    contenedor.textContent = '';
    let showingTruncated = partial || (fullText.length > LARGE_LIMIT && kind !== 'csv' && !isJSONL);
    let text = showingTruncated ? fullText.slice(0, LARGE_LIMIT) : fullText;

    const bar = el('div', { className: 'v-toolbar' });
    const langBadge = el('span', { className: 'v-lang-badge' }, langLabel);
    const btnSearchToggle = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Buscar en archivo (Ctrl+F)') }, uiText('Buscar'));

    let savedWrap = null;
    try { savedWrap = localStorage.getItem('fider_code_wrap_pref'); } catch {}
    let userToggledWrap = savedWrap !== null;
    let wrapLines = savedWrap !== null ? (savedWrap === '1') : !!(global.innerWidth && global.innerWidth <= 760);
    const btnWrap = el('button', { className: 'pill-btn silver sm', type: 'button' }, wrapLines ? uiText('Ajuste: Sí') : uiText('Ajuste: No'));

    let showLineNums = isCodeLike && text.length <= 250000;
    const btnLines = isCodeLike ? el('button', { className: 'pill-btn sm ' + (showLineNums ? 'blue' : 'silver'), type: 'button', title: uiText('Mostrar números de línea') }, uiText('Líneas')) : null;

    const info = el('span', { className: 'muted-note' }, (o.detectedNotice ? (o.detectedNotice + ' · ') : '') + fmtSize(archivo.size || fullText.length));
    bar.append(langBadge, btnSearchToggle, btnWrap);
    if (btnLines) bar.appendChild(btnLines);

    let structuredMode = (kind === 'json' && fullText.length <= 2000000) || isYAML || isXML || isBib;
    let btnStructToggle = null;
    let btnTableFit = null;
    let btnMdToc = null;
    let tableFitCtrls = [];

    if (kind === 'json') {
      btnStructToggle = el('button', { className: 'pill-btn sm ' + (structuredMode ? 'blue' : 'silver'), type: 'button' }, structuredMode ? uiText('Vista: Árbol') : uiText('Vista: Código'));
      bar.append(btnStructToggle);
    } else if (isYAML || isXML || isBib) {
      const sLbl = isBib ? uiText('Referencias') : uiText('Estructurada');
      btnStructToggle = el('button', { className: 'pill-btn sm ' + (structuredMode ? 'blue' : 'silver'), type: 'button' }, structuredMode ? (uiText('Vista: ') + sLbl) : uiText('Vista: Código'));
      bar.appendChild(btnStructToggle);
    } else if (kind === 'csv') {
      btnTableFit = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Ajustar tabla'));
      bar.appendChild(btnTableFit);
    } else if (kind === 'markdown') {
      btnMdToc = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Índice'));
      bar.appendChild(btnMdToc);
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
    const textFontCtrl = createFontScaleControl((pct) => {
      applyReaderFontScaleVar(pct);
      tableFitCtrls.forEach((c) => { try { c.setUserScale(pct / 100); } catch {} });
    });
    bar.append(textFontCtrl.el, info);

    // Barra de búsqueda interna en lectura
    const searchBar = el('div', { className: 'v-subpanel hidden' });
    const searchRow = el('div', { className: 'v-toolbar', style: { border: '0', padding: '0', background: 'transparent' } });
    const searchInp = el('input', { type: 'search', className: 'aero-input sm', placeholder: uiText('Buscar…'), enterKeyHint: 'search', style: { flex: '1', minWidth: '150px' } });
    const searchPrevBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, '↑');
    const searchNextBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, '↓');
    const searchStat = el('span', { className: 'muted-note' });
    const searchCloseBtn = el('button', { className: 'pill-btn silver sm', type: 'button', 'aria-label': uiText('Cerrar búsqueda') }, '×');
    searchRow.append(searchInp, searchPrevBtn, searchNextBtn, searchStat, searchCloseBtn);
    searchRow.classList.add('v-find');
    searchInp.setAttribute('aria-label', uiText('Buscar en el archivo'));
    searchPrevBtn.setAttribute('aria-label', uiText('Anterior'));
    searchNextBtn.setAttribute('aria-label', uiText('Siguiente'));
    searchStat.setAttribute('role', 'status');
    searchBar.appendChild(searchRow);
    let findTimer;
    let searchHits = [];
    let searchHitIdx = -1;

    const largeWarn = showingTruncated ? el('div', { className: 'v-fallback-banner' }) : null;
    if (largeWarn) {
      const tw = el('div', { className: 'v-fallback-text' });
      tw.append(
        el('strong', { className: 'v-fallback-title' }, uiText('Archivo grande (') + fmtSize(archivo.size || fullText.length) + ')'),
        el('span', { className: 'v-fallback-detail' }, uiText('Se muestran los primeros ') + fmtSize(LARGE_LIMIT) + uiText(' para mantener fluidez en pantalla.'))
      );
      const bLoadAll = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Cargar completo'));
      bLoadAll.onclick = async () => {
        if (partial) {
          bLoadAll.disabled = true;
          bLoadAll.textContent = uiText('Cargando…');
          try {
            fullText = await readTextWithFallback(archivo, ctx);
            if (!contenedor.isConnected) return;
            partial = false;
          } catch (err) {
            bLoadAll.disabled = false;
            bLoadAll.textContent = uiText('Reintentar');
            ctx.notificar?.(err.message);
            return;
          }
        }
        showingTruncated = false;
        text = fullText;
        largeWarn.remove();
        renderPreview(fullText);
        if (searchInp.value) runInFileSearch(0);
      };
      largeWarn.append(tw, bLoadAll);
    }

    const mdTocPanel = el('div', { className: 'v-subpanel hidden v-md-toc' });
    const viewPane = el('div', { className: 'v-text-pane' + (wrapLines ? ' v-wrap-on' : ' v-wrap-off') });
    const viewInner = el('div', { className: 'v-text-inner' });
    viewPane.appendChild(viewInner);
    function renderCodeWithOptionalLines(raw) {
      const shouldHighlight = isCodeLike && raw.length <= 250000;
      if (!showLineNums) {
        return shouldHighlight ? renderHighlightedCode(raw) : el('pre', { className: 'v-pre' }, raw);
      }
      const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
      const body = shouldHighlight ? renderHighlightedCode(raw) : el('pre', { className: 'v-pre' }, raw);
      if (lines.length > 10000) return body;
      // Keep each number attached to the first visual row of its source line.
      const wrap = el('div', { className: 'v-code-grid' });
      wrap.style.setProperty('--line-digits', String(lines.length).length + 'ch');
      body.classList.add('v-numbered');
      let n = 1;
      const marker = () => el('span', { className: 'v-line-number', 'data-line': n++, 'aria-hidden': 'true' });
      const content = document.createDocumentFragment();
      content.append(marker());
      for (const token of Array.from(body.childNodes)) {
        const parts = token.textContent.split(/\r?\n/);
        parts.forEach((part, index) => {
          if (index) content.append('\n', marker());
          if (part) content.append(token.nodeType === 3 ? part : el('span', { className: token.className }, part));
        });
      }
      body.replaceChildren(content);
      wrap.append(body);
      return wrap;
    }

    function renderJsonTree(container, data, pathPrefix, filterLower) {
      let jsonPageFilter = filterLower || '';
      function buildNode(val, keyLabel, jsonPath, depth) {
        const isObj = val !== null && typeof val === 'object';
        const isArr = Array.isArray(val);
        const matchesFilter = !jsonPageFilter ||
          String(keyLabel).toLowerCase().includes(jsonPageFilter) ||
          (!isObj && String(val).toLowerCase().includes(jsonPageFilter));

        if (!isObj) {
          if (!matchesFilter) return null;
          const row = el('div', { className: 'v-json-leaf' });
          if (keyLabel !== null) row.appendChild(el('span', { className: 'v-json-key' }, keyLabel + ': '));
          let cls = 'v-json-str';
          let disp = JSON.stringify(val);
          if (typeof val === 'number') { cls = 'v-json-num'; disp = String(val); }
          else if (typeof val === 'boolean') { cls = 'v-json-bool'; disp = String(val); }
          else if (val === null) { cls = 'v-json-null'; disp = 'null'; }
          const vSpan = el('span', { className: cls }, disp);
          vSpan.title = uiText('Clic para copiar ruta ') + jsonPath;
          vSpan.style.cursor = 'pointer';
          vSpan.onclick = () => {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(jsonPath + ' = ' + disp).catch(() => {});
            }
            if (ctx.notificar) ctx.notificar(uiText('Copiado: ') + jsonPath);
          };
          row.appendChild(vSpan);
          return row;
        }

        const keys = Object.keys(val);
        const childNodes = [];
        for (let i = 0; i < Math.min(keys.length, 300); i++) {
          const k = keys[i];
          const childPath = isArr ? (jsonPath + '[' + k + ']') : (jsonPath + '.' + k);
          const ch = buildNode(val[k], isArr ? ('[' + k + ']') : k, childPath, depth + 1);
          if (ch) childNodes.push(ch);
        }
        if (jsonPageFilter && !matchesFilter && !childNodes.length) return null;
        const det = el('details', { className: 'v-json-node' });
        if (depth < 2 || jsonPageFilter) det.open = true;
        const sum = el('summary', { className: 'v-json-summary' });
        if (keyLabel !== null) sum.appendChild(el('span', { className: 'v-json-key' }, keyLabel + ': '));
        sum.appendChild(el('span', { className: 'muted-note' }, (isArr ? '[ ' : '{ ') + keys.length + (isArr ? ' elem. ]' : ' claves }')));
        det.appendChild(sum);
        const box = el('div', { className: 'v-json-children' });
        childNodes.forEach((cn) => box.appendChild(cn));
        if (keys.length > 300) {
          box.appendChild(el('div', { className: 'muted-note' }, '… ' + (keys.length - 300) + uiText(' elementos adicionales omitidos en vista árbol (cambiá a Vista: Código para ver todo).')));
        }
        det.appendChild(box);
        return det;
      }
      const rootNode = buildNode(data, null, pathPrefix || '$', 0);
      if (rootNode) container.appendChild(rootNode);
      else container.appendChild(el('p', { className: 'muted-note' }, uiText('Sin coincidencias para el filtro.')));
    }

    function renderStructuredJSONView(container, raw) {
      const fInp = el('input', { type: 'search', className: 'aero-input sm', placeholder: uiText('Filtrar claves o valores…'), style: { width: '100%', maxWidth: '300px', marginBottom: '8px' } });
      const treeBox = el('div', { className: 'v-json-tree' });
      if (isJSONL) {
        const rawLines = String(raw || '').replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0);
        const PAGE = 200;
        let pg = 0;
        const pager = el('div', { className: 'v-toolbar', style: { marginBottom: '8px' } });
        function drawJSONL() {
          treeBox.textContent = '';
          pager.textContent = '';
          const totalPages = Math.max(1, Math.ceil(rawLines.length / PAGE));
          pg = Math.max(0, Math.min(totalPages - 1, pg));
          const bP = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('‹ Anterior'));
          const bN = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Siguiente ›'));
          bP.disabled = pg <= 0;
          bN.disabled = pg >= totalPages - 1;
          bP.onclick = () => { pg--; drawJSONL(); };
          bN.onclick = () => { pg++; drawJSONL(); };
          pager.append(bP, el('span', { className: 'muted-note' }, uiText('Registros ') + (pg * PAGE + 1) + '–' + Math.min(rawLines.length, (pg + 1) * PAGE) + uiText(' de ') + rawLines.length), bN);
          const fLow = fInp.value.trim().toLowerCase();
          rawLines.slice(pg * PAGE, (pg + 1) * PAGE).forEach((ln, idx) => {
            const recNum = pg * PAGE + idx + 1;
            try {
              const obj = JSON.parse(ln);
              renderJsonTree(treeBox, obj, '$[' + recNum + ']', fLow);
            } catch (_) {
              treeBox.appendChild(el('div', { className: 'aero-callout-red' }, uiText('Línea ') + recNum + uiText(' inválida: ') + ln.slice(0, 120)));
            }
          });
        }
        fInp.oninput = () => drawJSONL();
        container.append(fInp, pager, treeBox);
        drawJSONL();
        info.textContent = 'JSONL · ' + rawLines.length + ' registros';
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(raw);
        info.textContent = uiText('JSON válido · ') + fmtSize(raw.length);
      } catch (e) {
        container.appendChild(el('div', { className: 'aero-callout-red', style: { marginBottom: '8px' } }, uiText('JSON inválido: ') + e.message));
        container.appendChild(el('pre', { className: 'v-pre' }, raw));
        info.textContent = uiText('JSON con error');
        return;
      }
      function draw() {
        treeBox.textContent = '';
        renderJsonTree(treeBox, parsed, '$', fInp.value.trim().toLowerCase());
      }
      fInp.oninput = () => draw();
      container.append(fInp, treeBox);
      draw();
    }

    function renderStructuredXMLView(container, raw) {
      if (typeof DOMParser === 'undefined') {
        container.appendChild(renderCodeWithOptionalLines(raw));
        return;
      }
      const parser = new DOMParser();
      const doc = parser.parseFromString(raw, 'application/xml');
      const parseErr = doc.querySelector('parsererror');
      if (parseErr) {
        container.appendChild(el('div', { className: 'aero-callout-red', style: { marginBottom: '8px' } }, uiText('Error XML: ') + (parseErr.textContent || '').slice(0, 240)));
      }
      function buildXmlNode(node, depth) {
        if (node.nodeType === 3) {
          const t = (node.nodeValue || '').trim();
          return t ? el('div', { className: 'v-json-leaf v-json-str' }, t) : null;
        }
        if (node.nodeType !== 1) return null;
        const det = el('details', { className: 'v-json-node' });
        if (depth < 2) det.open = true;
        const sum = el('summary', { className: 'v-json-summary' });
        sum.appendChild(el('span', { className: 'v-json-key' }, '<' + node.tagName + '>'));
        if (node.attributes && node.attributes.length) {
          const attrs = [];
          for (let i = 0; i < Math.min(node.attributes.length, 8); i++) {
            const a = node.attributes[i];
            attrs.push(a.name + '="' + a.value + '"');
          }
          sum.appendChild(el('span', { className: 'muted-note' }, ' ' + attrs.join(' ')));
        }
        det.appendChild(sum);
        const body = el('div', { className: 'v-json-children' });
        for (let i = 0; i < Math.min(node.childNodes.length, 250); i++) {
          const ch = buildXmlNode(node.childNodes[i], depth + 1);
          if (ch) body.appendChild(ch);
        }
        det.appendChild(body);
        return det;
      }
      if (doc.documentElement) {
        const tree = el('div', { className: 'v-json-tree' });
        const root = buildXmlNode(doc.documentElement, 0);
        if (root) tree.appendChild(root);
        container.appendChild(tree);
      }
    }

    function renderStructuredYAMLView(container, raw) {
      const items = (VC && typeof VC.parseYAMLOutline === 'function') ? VC.parseYAMLOutline(raw) : [];
      if (!items.length) {
        container.appendChild(renderCodeWithOptionalLines(raw));
        return;
      }
      const box = el('div', { className: 'v-json-tree' });
      items.slice(0, 1500).forEach((it) => {
        const row = el('div', { className: 'v-json-leaf', style: { paddingLeft: (it.level * 16 + 4) + 'px' } });
        if (it.kind === 'section') {
          row.appendChild(el('strong', { className: 'v-json-key' }, it.key + ':'));
        } else if (it.kind === 'kv') {
          row.append(el('span', { className: 'v-json-key' }, it.key + ': '), el('span', { className: 'v-json-str' }, it.value));
        } else if (it.kind === 'item') {
          row.appendChild(el('span', { className: 'v-json-num' }, '• ' + it.value));
        } else {
          row.appendChild(el('span', {}, it.value));
        }
        box.appendChild(row);
      });
      if (items.length > 1500) {
        box.appendChild(el('p', { className: 'muted-note' }, '… ' + (items.length - 1500) + uiText(' líneas adicionales (cambiá a Vista: Código).')));
      }
      container.appendChild(box);
    }

    function renderBibTeXCards(container, raw) {
      const entries = (VC && typeof VC.parseBibTeX === 'function') ? VC.parseBibTeX(raw) : [];
      if (!entries.length) {
        container.appendChild(el('p', { className: 'muted-note' }, uiText('No se detectaron referencias BibTeX (@article, @book, etc.).')));
        container.appendChild(renderCodeWithOptionalLines(raw));
        return;
      }
      const list = el('div', { className: 'v-bib-list' });
      entries.forEach((en) => {
        const f = en.fields || {};
        const card = el('div', { className: 'v-bib-card' });
        const head = el('div', { className: 'v-bib-head' });
        head.append(el('span', { className: 'v-lang-badge' }, en.type), el('strong', {}, en.key));
        if (f.year) head.appendChild(el('span', { className: 'muted-note' }, f.year));
        card.appendChild(head);
        if (f.title) card.appendChild(el('div', { className: 'v-bib-title' }, f.title));
        if (f.author) card.appendChild(el('div', { className: 'muted-note' }, f.author));
        const venue = f.journal || f.booktitle || f.publisher || '';
        if (venue) card.appendChild(el('div', { className: 'muted-note' }, venue));
        const cite = (f.author ? f.author + ' ' : '') + (f.year ? '(' + f.year + '). ' : '') + (f.title || en.key) + (venue ? '. ' + venue : '') + '.';
        const btnCopy = el('button', { className: 'pill-btn silver sm', type: 'button', style: { marginTop: '6px' } }, uiText('Copiar cita'));
        btnCopy.onclick = () => {
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(cite).catch(() => {});
          if (ctx.notificar) ctx.notificar(uiText('Cita copiada.'));
        };
        card.appendChild(btnCopy);
        list.appendChild(card);
      });
      container.appendChild(list);
    }

    function renderPreview(raw) {
      clearTableFits();
      viewInner.textContent = '';
      mdTocPanel.textContent = '';
      if (kind === 'markdown') {
        let mdBody = raw;
        if (isRmd && VC && typeof VC.splitFrontmatter === 'function') {
          const split = VC.splitFrontmatter(raw);
          if (split.frontmatter) {
            const fmCard = el('div', { className: 'v-subpanel', style: { marginBottom: '12px' } });
            fmCard.append(el('strong', {}, uiText('Metadatos (') + langLabel + ')'), el('pre', { className: 'v-pre', style: { minHeight: '0', marginTop: '6px' } }, split.frontmatter));
            viewInner.appendChild(fmCard);
          }
          mdBody = split.body;
        }
        renderSafeMarkdown(viewInner, mdBody);
        bindMarkdownTableFits();
        // Construir TOC navegable desde h1..h4
        const heads = Array.from(viewInner.querySelectorAll('h1, h2, h3, h4'));
        if (!heads.length) {
          mdTocPanel.appendChild(el('p', { className: 'muted-note' }, uiText('Sin encabezados para índice.')));
        } else {
          heads.forEach((h, i) => {
            const lvl = Number(h.tagName.slice(1)) || 1;
            const b = el('button', { className: 'v-side-item', type: 'button', style: { paddingLeft: ((lvl - 1) * 12 + 8) + 'px' } }, h.textContent || (uiText('Sección ') + (i + 1)));
            b.onclick = () => h.scrollIntoView({ behavior: 'smooth', block: 'start' });
            mdTocPanel.appendChild(b);
          });
        }
      } else if (kind === 'csv') {
        const autoSep = String(archivo.ext || '').toLowerCase() === '.tsv'
          ? '\t'
          : ((VC && typeof VC.detectCSVDelimiter === 'function') ? VC.detectCSVDelimiter(raw) : ',');
        const csvWrap = renderCSVTable(viewInner, raw, autoSep, btnTableFit);
        if (csvWrap && csvWrap.fitCtrl) tableFitCtrls.push(csvWrap.fitCtrl);
      } else if (kind === 'json') {
        if (structuredMode) {
          renderStructuredJSONView(viewInner, raw);
        } else {
          const pre = el('pre', { className: 'v-pre' });
          try {
            pre.textContent = isJSONL ? raw : JSON.stringify(JSON.parse(raw), null, 2);
            info.textContent = (isJSONL ? 'JSONL' : uiText('JSON válido')) + ' · ' + fmtSize(raw.length);
          } catch (e) {
            pre.textContent = raw;
            info.textContent = uiText('JSON con error: ') + e.message;
          }
          viewInner.appendChild(pre);
        }
      } else if (isXML && structuredMode) {
        renderStructuredXMLView(viewInner, raw);
      } else if (isYAML && structuredMode) {
        renderStructuredYAMLView(viewInner, raw);
      } else if (isBib && structuredMode) {
        renderBibTeXCards(viewInner, raw);
      } else {
        viewInner.appendChild(renderCodeWithOptionalLines(raw));
      }
    }

    function clearHit() {
      if (global.CSS && CSS.highlights) CSS.highlights.delete('c2r-find');
    }

    function runInFileSearch(dir) {
      if (findTimer) dir = 0;
      clearTimeout(findTimer);
      findTimer = null;
      clearHit();
      const q = searchInp.value.trim().toLowerCase();
      if (!dir || !q) {
        searchHits = [];
        const walker = document.createTreeWalker(viewInner, NodeFilter.SHOW_TEXT);
        let node;
        while (q && searchHits.length < 501 && (node = walker.nextNode())) {
          if (node.parentElement.closest('button,script,style,.hidden,[hidden]')) continue;
          const value = node.data.toLowerCase();
          let pos = 0;
          while (searchHits.length < 501 && (pos = value.indexOf(q, pos)) >= 0) {
            if (pos + q.length <= node.length) searchHits.push({ node, pos });
            pos += q.length;
          }
        }
        searchHitIdx = 0;
      } else if (searchHits.length) {
        const count = Math.min(500, searchHits.length);
        searchHitIdx = (searchHitIdx + dir + count) % count;
      }
      const hit = searchHits[searchHitIdx];
      if (!hit) { searchStat.textContent = q ? uiText('Sin resultados') : ''; return; }
      if (!viewInner.contains(hit.node)) return runInFileSearch(0);
      const range = document.createRange();
      range.setStart(hit.node, hit.pos);
      range.setEnd(hit.node, hit.pos + q.length);
      if (global.Highlight && global.CSS && CSS.highlights) CSS.highlights.set('c2r-find', new Highlight(range));
      const rect = range.getBoundingClientRect();
      const pane = viewPane.getBoundingClientRect();
      viewPane.scrollTop += rect.top - pane.top - pane.height / 3;
      if (rect.left < pane.left || rect.right > pane.right) viewPane.scrollLeft += rect.left - pane.left - 20;
      searchStat.textContent = (searchHitIdx + 1) + '/' + (searchHits.length > 500 ? '500+' : searchHits.length);
    }

    function applyWrapState() {
      viewPane.classList.toggle('v-wrap-on', wrapLines);
      viewPane.classList.toggle('v-wrap-off', !wrapLines);
      btnWrap.textContent = wrapLines ? uiText('Ajuste: Sí') : uiText('Ajuste: No');
    }

    btnWrap.onclick = () => {
      userToggledWrap = true;
      wrapLines = !wrapLines;
      try { localStorage.setItem('fider_code_wrap_pref', wrapLines ? '1' : '0'); } catch {}
      applyWrapState();
    };
    if (btnLines) {
      btnLines.onclick = () => {
        showLineNums = !showLineNums;
        btnLines.classList.toggle('blue', showLineNums);
        btnLines.classList.toggle('silver', !showLineNums);
        renderPreview(text);
      };
    }
    if (btnStructToggle) {
      btnStructToggle.onclick = () => {
        structuredMode = !structuredMode;
        const sLbl = isBib ? uiText('Referencias') : (kind === 'json' ? uiText('Árbol') : uiText('Estructurada'));
        btnStructToggle.textContent = structuredMode ? (uiText('Vista: ') + sLbl) : uiText('Vista: Código');
        btnStructToggle.classList.toggle('blue', structuredMode);
        btnStructToggle.classList.toggle('silver', !structuredMode);
        renderPreview(text);
      };
    }
    if (btnMdToc) {
      btnMdToc.onclick = () => { mdTocPanel.classList.toggle('hidden'); };
    }
    btnSearchToggle.onclick = () => {
      if (!searchBar.classList.contains('hidden')) return searchCloseBtn.click();
      searchBar.classList.remove('hidden');
      if (!searchBar.classList.contains('hidden')) searchInp.focus();
    };
    searchCloseBtn.onclick = () => {
      searchBar.classList.add('hidden');
      searchInp.value = '';
      runInFileSearch(0);
    };
    searchInp.oninput = () => {
      clearTimeout(findTimer);
      findTimer = setTimeout(() => runInFileSearch(0), 140);
    };
    searchInp.onkeydown = (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); searchCloseBtn.click(); }
      if (ev.key === 'Enter') { ev.preventDefault(); runInFileSearch(ev.shiftKey ? -1 : 1); }
    };
    searchPrevBtn.onclick = () => runInFileSearch(-1);
    searchNextBtn.onclick = () => runInFileSearch(1);

    const onViewerCtrlF = (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        searchBar.classList.remove('hidden');
        searchInp.focus();
      }
    };
    document.addEventListener('keydown', onViewerCtrlF);

    const unbindTextFit = observeAutoFit(viewPane, ({ width }) => {
      if (!userToggledWrap) {
        wrapLines = width <= 760;
        applyWrapState();
      }
      tableFitCtrls.forEach((c) => { try { c.refit(); } catch {} });
    });

    const initialFontPct = getReaderFontScale();
    applyReaderFontScaleVar(initialFontPct);

    const pinchCtrl = attachPinchZoom(viewPane, viewInner, {
      minScale: 0.8,
      maxScale: 2.2,
      disableDoubleTap: true,
      getScale: () => getReaderFontScale() / 100,
      onLiveScale: (s) => {
        const pct = Math.max(80, Math.min(220, Math.round(s * 100)));
        applyReaderFontScaleVar(pct);
        tableFitCtrls.forEach((c) => { try { c.setUserScale(s); } catch {} });
      },
      onCommit: (s) => {
        const pct = setReaderFontScale(Math.round(s * 100));
        tableFitCtrls.forEach((c) => { try { c.setUserScale(pct / 100); } catch {} });
      }
    });

    renderPreview(text);
    // Recordar scroll en Modo Lectura + reportar posición al presentador.
    const scrollKey = 'fider_scroll_' + archivo.relPath;
    viewPane.onscroll = () => {
      const pct = viewPane.scrollHeight > viewPane.clientHeight
        ? Math.round((viewPane.scrollTop / (viewPane.scrollHeight - viewPane.clientHeight)) * 100)
        : 0;
      try { localStorage.setItem(scrollKey, String(pct)); } catch {}
      if (ctx.informarPosicion) ctx.informarPosicion('scroll=' + pct);
    };

    contenedor.append(bar, readerControls(btnSearchToggle, btnMdToc, textFontCtrl.el), searchBar, mdTocPanel);
    if (largeWarn) contenedor.appendChild(largeWarn);
    contenedor.append(viewPane);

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
        clearTimeout(findTimer);
        clearHit();
        unbindTextFit();
        clearTableFits();
        pinchCtrl.destroy();
        textFontCtrl.destroy();
        document.removeEventListener('keydown', onViewerCtrlF);
      }
    };
  }

  function appendSafeInline(node, rawText) {
    const tokens = global.FiderCore && global.FiderCore.parseMarkdownInline
      ? global.FiderCore.parseMarkdownInline(rawText)
      : [{ type: 'text', text: String(rawText == null ? '' : rawText) }];
    tokens.forEach((tk) => {
      if (tk.type === 'code') node.appendChild(el('code', { className: 'v-md-code-inline' }, tk.text));
      else if (tk.type === 'bold' || tk.type === 'italic' || tk.type === 'strike') {
        const tag = tk.type === 'bold' ? 'strong' : (tk.type === 'italic' ? 'em' : 'del');
        const styled = el(tag);
        appendSafeInline(styled, tk.text);
        node.appendChild(styled);
      }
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
    const blocks = global.FiderCore && global.FiderCore.parseMarkdownBlocks
      ? global.FiderCore.parseMarkdownBlocks(raw)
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
    const VC = global.FiderViewerCommon || null;
    const filter = el('input', { type: 'search', className: 'aero-input sm', placeholder: uiText('Filtrar filas…'), style: { width: '100%', maxWidth: '280px' } });
    const statLbl = el('span', { className: 'muted-note' });
    const topBar = el('div', { className: 'v-toolbar', style: { marginBottom: '8px' } });
    topBar.append(filter, statLbl);
    const wrap = el('div', { className: 'v-table-wrap' });
    const pagerBar = el('div', { className: 'v-toolbar hidden', style: { marginTop: '8px' } });
    const parsed = global.FiderCore && global.FiderCore.parseCSV
      ? global.FiderCore.parseCSV(raw, sep)
      : raw.replace(/\r\n/g, '\n').split('\n').filter(Boolean).map((r) => r.split(sep));
    const header = parsed[0] || [];
    const bodyRows = parsed.slice(1);
    const PAGE = 250;
    let pageIdx = 0;
    let sortCol = -1;
    let sortDir = 'asc';
    let fitCtrl = null;

    function draw(q) {
      wrap.textContent = '';
      pagerBar.textContent = '';
      pagerBar.classList.add('hidden');
      const needle = (q || '').trim().toLowerCase();
      let filtered = needle ? bodyRows.filter((cols) => cols.join(' ').toLowerCase().includes(needle)) : bodyRows.slice();
      if (sortCol >= 0) {
        const cmpFn = (VC && typeof VC.compareCellValues === 'function')
          ? VC.compareCellValues
          : (a, b, d) => d === 'desc' ? String(b).localeCompare(String(a)) : String(a).localeCompare(String(b));
        filtered.sort((ra, rb) => cmpFn(ra[sortCol], rb[sortCol], sortDir));
      }
      const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE));
      pageIdx = Math.max(0, Math.min(totalPages - 1, pageIdx));
      const start = pageIdx * PAGE;
      const slice = filtered.slice(start, start + PAGE);

      const table = el('table', { className: 'v-table' });
      const thead = document.createElement('thead');
      const htr = el('tr');
      header.forEach((hc, cIdx) => {
        const arrow = sortCol === cIdx ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
        const th = el('th', { className: 'v-xlsx-colhdr', title: uiText('Clic para ordenar') }, String(hc) + arrow);
        th.onclick = () => {
          if (sortCol === cIdx) {
            if (sortDir === 'asc') sortDir = 'desc';
            else { sortCol = -1; sortDir = 'asc'; }
          } else { sortCol = cIdx; sortDir = 'asc'; }
          draw(filter.value);
        };
        htr.appendChild(th);
      });
      thead.appendChild(htr);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      slice.forEach((cols) => {
        const tr = el('tr');
        cols.forEach((c) => tr.appendChild(el('td', {}, c)));
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      statLbl.textContent = filtered.length + ' / ' + bodyRows.length + ' filas · ' + header.length + ' col. (sep: ' + (sep === '\t' ? 'TAB' : sep) + ')';
      if (totalPages > 1) {
        pagerBar.classList.remove('hidden');
        const bPrev = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('‹ Anterior'));
        const bNext = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Siguiente ›'));
        bPrev.disabled = pageIdx <= 0;
        bNext.disabled = pageIdx >= totalPages - 1;
        bPrev.onclick = () => { pageIdx--; draw(filter.value); };
        bNext.onclick = () => { pageIdx++; draw(filter.value); };
        pagerBar.append(bPrev, el('span', { className: 'muted-note' }, uiText('Pág. ') + (pageIdx + 1) + ' / ' + totalPages), bNext);
      }
      if (fitCtrl) fitCtrl.refit();
    }
    filter.oninput = () => { pageIdx = 0; draw(filter.value); };
    container.append(topBar, wrap, pagerBar);
    draw('');
    fitCtrl = attachTableAutoFit(wrap, {
      minScale: 0.56,
      onChange: (on) => {
        if (!fitBtn) return;
        fitBtn.textContent = on ? uiText('Ajustar tabla') : uiText('Tabla 100 %');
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
    nombre: uiText('Texto y código'),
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
    puedeEditar: false,
    abrir: (c, a, ctx) => openTextBased(c, a, ctx, 'text')
  });
  register({ id: 'markdown', nombre: 'Markdown', extensiones: ['.md', '.markdown', '.mdx', '.mdown', '.mkd', '.rmd', '.qmd'], puedeEditar: false, abrir: (c, a, ctx) => openTextBased(c, a, ctx, 'markdown') });
  register({ id: 'json', nombre: 'JSON', extensiones: ['.json', '.jsonl', '.ndjson'], puedeEditar: false, abrir: (c, a, ctx) => openTextBased(c, a, ctx, 'json') });
  register({ id: 'csv', nombre: 'CSV / TSV', extensiones: ['.csv', '.tsv'], puedeEditar: false, abrir: (c, a, ctx) => openTextBased(c, a, ctx, 'csv') });



  function parentDir(relPath) {
    const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const idx = clean.lastIndexOf('/');
    return idx >= 0 ? clean.slice(0, idx) : '';
  }

  function ensurePickerStyles() {
    if (document.getElementById('fider-picker-css')) return;
    const st = document.createElement('style');
    st.id = 'fider-picker-css';
    st.textContent =
      '.fider-picker-bd{position:fixed;inset:0;z-index:260;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(10,30,55,.55);backdrop-filter:blur(4px);}' +
      '.fider-picker-modal{width:min(520px,100%);max-height:82dvh;display:flex;flex-direction:column;border-radius:14px;border:1px solid #a8cde6;background:#fff;color:#173b59;box-shadow:0 18px 48px rgba(8,30,60,.36);overflow:hidden;}' +
      'html[data-fider-theme="night"] .fider-picker-modal{background:#172b47;color:#eef6ff;border-color:#355d8c;}' +
      '.fider-picker-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 14px;border-bottom:1px solid #d4e6f4;font-weight:700;font-size:14px;}' +
      'html[data-fider-theme="night"] .fider-picker-head{border-bottom-color:#2f517c;}' +
      '.fider-picker-nav{display:flex;align-items:center;gap:6px;padding:8px 12px;background:#f2f8fd;border-bottom:1px solid #dcebf6;font-size:12px;}' +
      'html[data-fider-theme="night"] .fider-picker-nav{background:#11223a;border-bottom-color:#2b4a70;}' +
      '.fider-picker-path{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}' +
      '.fider-picker-list{flex:1;min-height:140px;max-height:320px;overflow:auto;padding:6px 8px;display:flex;flex-direction:column;gap:4px;}' +
      '.fider-picker-item{display:flex;align-items:center;gap:8px;width:100%;min-height:40px;padding:7px 10px;border:1px solid transparent;border-radius:8px;background:transparent;color:inherit;text-align:left;cursor:pointer;font-size:13px;}' +
      '.fider-picker-item:hover,.fider-picker-item:focus-visible{background:#e7f4ff;border-color:#9bc9ea;outline:none;}' +
      'html[data-fider-theme="night"] .fider-picker-item:hover{background:#213d64;border-color:#4476b0;}' +
      '.fider-picker-foot{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-top:1px solid #d4e6f4;background:#f8fcff;}' +
      'html[data-fider-theme="night"] .fider-picker-foot{background:#13253e;border-top-color:#2f517c;}' +
      '.fider-picker-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;}' +
      '.fider-picker-input{flex:1;min-width:140px;min-height:38px;padding:6px 10px;border:1px solid #9ec0d9;border-radius:8px;background:#fff;color:#173b59;font:inherit;font-size:12.5px;}' +
      'html[data-fider-theme="night"] .fider-picker-input{background:#0f1d32;color:#eef6ff;border-color:#3a6290;}';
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
      const bd = el('div', { className: 'fider-picker-bd', role: 'dialog', 'aria-modal': 'true' });
      const modal = el('section', { className: 'fider-picker-modal' });
      const head = el('header', { className: 'fider-picker-head' });
      const titleEl = el('span', {}, o.title || uiText('Elegir archivo'));
      const closeBtn = el('button', { className: 'pill-btn silver sm', type: 'button', 'aria-label': uiText('Cerrar') }, '×');
      head.append(titleEl, closeBtn);

      const nav = el('div', { className: 'fider-picker-nav' });
      const upBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('↑ Subir'));
      const pathLbl = el('span', { className: 'fider-picker-path' }, '/');
      nav.append(upBtn, pathLbl);

      const listEl = el('div', { className: 'fider-picker-list' });
      const foot = el('footer', { className: 'fider-picker-foot' });
      const manualRow = el('div', { className: 'fider-picker-row' });
      const manualInp = el('input', {
        className: 'fider-picker-input',
        type: 'text',
        placeholder: 'O escribir ruta relativa…',
        value: o.fallbackDefault || ''
      });
      const manualOk = el('button', { className: 'pill-btn blue sm', type: 'button' }, uiText('Usar ruta'));
      const cancelBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Cancelar'));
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
        pathLbl.textContent = curDir ? ('/ ' + curDir) : uiText('/ (carpeta raíz)');
        upBtn.disabled = !curDir;
        listEl.textContent = uiText('Cargando…');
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
            const b = el('button', { className: 'fider-picker-item', type: 'button' }, '📁 ' + d.name);
            b.onclick = () => { curDir = d.relPath; load(); };
            listEl.appendChild(b);
          });
          files.forEach((f) => {
            const b = el('button', { className: 'fider-picker-item', type: 'button' }, '📄 ' + f.name + '  (' + fmtSize(f.size || 0) + ')');
            b.onclick = () => finish(f.relPath);
            listEl.appendChild(b);
          });
          if (!dirs.length && !files.length) {
            listEl.appendChild(el('p', { className: 'muted-note', style: { padding: '14px' } }, o.emptyHint || uiText('No hay archivos compatibles en esta carpeta.')));
          }
        } catch (err) {
          listEl.textContent = uiText('Error listando carpeta: ') + err.message;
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
      const bd = el('div', { className: 'fider-picker-bd', role: 'dialog', 'aria-modal': 'true' });
      const modal = el('section', { className: 'fider-picker-modal' });
      const head = el('header', { className: 'fider-picker-head' });
      head.append(el('span', {}, o.title || uiText('Elegir carpeta de destino')));
      const closeBtn = el('button', { className: 'pill-btn silver sm', type: 'button', 'aria-label': uiText('Cerrar') }, '×');
      head.appendChild(closeBtn);

      const nav = el('div', { className: 'fider-picker-nav' });
      const upBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('↑ Subir'));
      const pathLbl = el('span', { className: 'fider-picker-path' }, '/');
      const newDirBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('＋ Carpeta'));
      nav.append(upBtn, pathLbl, newDirBtn);

      const listEl = el('div', { className: 'fider-picker-list' });
      const foot = el('footer', { className: 'fider-picker-foot' });
      const nameRow = el('div', { className: 'fider-picker-row' });
      const nameInp = el('input', {
        className: 'fider-picker-input',
        type: 'text',
        placeholder: uiText('Nombre final del archivo o carpeta'),
        value: o.defaultFileName || ''
      });
      const okBtn = el('button', { className: 'pill-btn blue sm', type: 'button' }, o.confirmLabel || uiText('Confirmar'));
      const cancelBtn = el('button', { className: 'pill-btn silver sm', type: 'button' }, uiText('Cancelar'));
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
        pathLbl.textContent = curDir ? ('/ ' + curDir) : uiText('/ (carpeta raíz)');
        upBtn.disabled = !curDir;
        listEl.textContent = uiText('Cargando…');
        try {
          const res = await adapter.list(root, { dir: curDir, sortBy: 'name', limit: 300 });
          const dirs = ((res && res.entries) || []).filter((e) => e.isDir);
          listEl.textContent = '';
          dirs.forEach((d) => {
            const b = el('button', { className: 'fider-picker-item', type: 'button' }, '📁 ' + d.name);
            b.onclick = () => { curDir = d.relPath; load(); };
            listEl.appendChild(b);
          });
          if (!dirs.length) {
            listEl.appendChild(el('p', { className: 'muted-note', style: { padding: '14px' } }, uiText('No hay subcarpetas acá. Podés guardar en esta carpeta o crear una nueva.')));
          }
        } catch (err) {
          listEl.textContent = uiText('Error listando carpeta: ') + err.message;
        }
      }

      const submit = () => {
        const nm = nameInp.value.trim();
        if (!nm) return;
        finish(curDir ? (curDir + '/' + nm) : nm);
      };

      newDirBtn.onclick = async () => {
        const nm = (global.FiderShell && typeof global.FiderShell.promptDialog === 'function')
          ? await global.FiderShell.promptDialog(uiText('Nueva carpeta'), uiText('Nombre de la carpeta:'), uiText('Nueva carpeta'))
          : global.prompt(uiText('Nombre de la carpeta:'), uiText('Nueva carpeta'));
        if (!nm || !nm.trim()) return;
        try {
          const rel = curDir ? (curDir + '/' + nm.trim()) : nm.trim();
          await adapter.mkdir(root, rel);
          curDir = rel;
          load();
        } catch (err) {
          if (global.FiderShell && global.FiderShell.toast) global.FiderShell.toast(err.message);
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

  function closeReaderSearch(body) {
    const close = body?.querySelector('.v-subpanel:not(.hidden) .v-find button:last-child');
    if (!close || !close.getClientRects().length) return false;
    close.click();
    return true;
  }

  async function openWithFeedback(mod, body, file, context) {
    body.dataset.reader = mod.id;
    body.dataset.prose = String(mod.id === 'text' && /\.(txt|text)$/i.test(file.name));
    const status = el('div', { className: 'v-opening', role: 'status' });
    const timer = setTimeout(() => {
      if (!body.isConnected || context.signal?.aborted || body.innerText.trim()) return;
      body.parentElement.appendChild(status);
      status.textContent = uiText('Abriendo archivo…');
    }, 400);
    const clear = () => { clearTimeout(timer); status.remove(); };
    context.signal?.addEventListener('abort', clear, { once: true });
    try {
      return await mod.abrir(body, file, context);
    } finally {
      clear();
      context.signal?.removeEventListener('abort', clear);
    }
  }

  function showOpenError(body, err, retry) {
    const panel = el('div', { className: 'v-open-error' });
    const title = el('strong', { role: 'alert' }, uiText('No se pudo abrir el archivo'));
    const button = el('button', { type: 'button', className: 'pill-btn blue' }, uiText('Reintentar'));
    button.onclick = retry;
    panel.append(title, el('span', {}, uiText('Comprobá que el archivo siga disponible y tengas permiso para leerlo.')), button);
    if (err?.message) {
      const details = el('details', {});
      details.append(el('summary', {}, uiText('Detalles')), el('p', {}, err.message));
      panel.append(details);
    }
    body.replaceChildren(panel);
  }

  function readerControls(...items) {
    const row = el('div', {
      className: 'v-toolbar v-toolbar-pinned v-reader-controls',
      role: 'group', 'aria-label': uiText('Controles de lectura')
    });
    for (const item of items.filter(Boolean)) {
      if (item.title && item.tagName === 'BUTTON' && !item.hasAttribute('aria-label') && item.textContent.length <= 2) {
        item.setAttribute('aria-label', item.title);
      }
      row.appendChild(item);
    }
    return row;
  }

  function dockViewerToolbars(bodyEl, toolsSlotEl, onCountChange, onCloseDrawer) {
    if (!bodyEl || !toolsSlotEl) {
      return { disconnect() {}, sync() {} };
    }
    const controller = new AbortController();
    const autoCloseRe = /editar|metadatos|organizar|historial|subt[íi]tulos|ver \/ editar|buscar|presentar/i;
    const controlsSec = toolsSlotEl.closest ? toolsSlotEl.closest('.c2r-gear-controls-sec') : null;
    const docked = [];

    function countControls() {
      return toolsSlotEl.querySelectorAll('button, select, a, input[type="file"], input[type="checkbox"]').length;
    }

    function notify() {
      const cnt = countControls();
      if (controlsSec) controlsSec.classList.toggle('hidden', cnt <= 0);
      if (typeof onCountChange === 'function') {
        try { onCountChange(cnt); } catch {}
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
    bodyEl.addEventListener('fider-toolbar-sync', sync);

    const observer = typeof MutationObserver === 'function'
      ? new MutationObserver(() => sync())
      : null;
    if (observer) observer.observe(bodyEl, { childList: true });
    sync();

    return {
      sync,
      signal: controller.signal,
      disconnect() {
        controller.abort();
        if (observer) observer.disconnect();
        toolsSlotEl.removeEventListener('click', onSlotClick);
        bodyEl.removeEventListener('fider-toolbar-sync', sync);
        clearDocked();
        notify();
      }
    };
  }

  const READER_FONT_KEY = ((global.FiderStorageKeys && global.FiderStorageKeys.readerFontScale) || 'fider_reader_font_scale');
  const READER_FONT_EVENT = 'fider:reader-font-scale';

  function clampReaderFontScale(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 100;
    return Math.max(80, Math.min(220, Math.round(n / 5) * 5));
  }

  function applyReaderFontScaleVar(pct) {
    const next = clampReaderFontScale(pct);
    try {
      if (typeof document !== 'undefined' && document.documentElement && document.documentElement.style) {
        document.documentElement.style.setProperty('--c2r-reader-font-scale', String(next / 100));
      }
    } catch {}
    return next;
  }

  function getReaderFontScale() {
    try {
      const raw = global.localStorage ? global.localStorage.getItem(READER_FONT_KEY) : null;
      return raw ? clampReaderFontScale(raw) : 100;
    } catch {
      return 100;
    }
  }

  function setReaderFontScale(pct) {
    const next = applyReaderFontScaleVar(pct);
    try {
      if (global.localStorage) global.localStorage.setItem(READER_FONT_KEY, String(next));
    } catch {}
    if (typeof global.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      global.dispatchEvent(new CustomEvent(READER_FONT_EVENT, { detail: { scale: next } }));
    }
    return next;
  }

  applyReaderFontScaleVar(getReaderFontScale());

  function onReaderFontScaleChange(cb) {
    if (typeof cb !== 'function' || typeof global.addEventListener !== 'function') return () => {};
    const fn = (ev) => cb(clampReaderFontScale(ev && ev.detail ? ev.detail.scale : getReaderFontScale()));
    global.addEventListener(READER_FONT_EVENT, fn);
    return () => {
      try { global.removeEventListener(READER_FONT_EVENT, fn); } catch {}
    };
  }

  function createFontScaleControl(onChange) {
    const wrap = el('div', { className: 'c2r-font-ctrl', role: 'group', 'aria-label': uiText('Tamaño de letra') });
    const bDec = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Achicar letra'), 'aria-label': uiText('Achicar letra') }, 'A−');
    const lbl = el('span', { className: 'c2r-font-lbl muted-note', title: uiText('Restablecer tamaño (100 %)') }, getReaderFontScale() + '%');
    const bInc = el('button', { className: 'pill-btn silver sm', type: 'button', title: uiText('Agrandar letra'), 'aria-label': uiText('Agrandar letra') }, 'A+');
    lbl.style.cursor = 'pointer';
    function sync(val) {
      const s = clampReaderFontScale(val != null ? val : getReaderFontScale());
      lbl.textContent = s + '%';
      bDec.disabled = s <= 80;
      bInc.disabled = s >= 220;
    }
    bDec.onclick = () => setReaderFontScale(getReaderFontScale() - 15);
    bInc.onclick = () => setReaderFontScale(getReaderFontScale() + 15);
    lbl.onclick = () => setReaderFontScale(100);
    const unsub = onReaderFontScaleChange((s) => {
      sync(s);
      if (typeof onChange === 'function') onChange(s);
    });
    sync();
    wrap.append(bDec, lbl, bInc);
    return { el: wrap, sync, destroy: unsub };
  }

  const TEXT_SIZE_VIEWER_IDS = new Set([
    'text', 'markdown', 'json', 'yaml', 'xml', 'bibtex', 'csv',
    'odt', 'odp', 'rtf', 'xps', 'legacy-office', 'diff', 'notebook',
    'eml', 'epub', 'docx', 'vcard', 'ics'
  ]);

  function populateViewerGearTools(menuEl, archivo, ctx, opts) {
    if (!menuEl) return;
    const o = opts || {};
    const fontSlot = o.fontSlot || null;
    const toolsSlot = o.toolsSlot || null;
    if (fontSlot) fontSlot.textContent = '';
    if (toolsSlot) toolsSlot.textContent = '';
    const prevHost = menuEl.querySelector('.c2r-gear-dynamic');
    if (prevHost) prevHost.remove();
    if (!archivo) return;
    const onAction = typeof o.onAction === 'function' ? o.onAction : () => {};
    const mod = findForEntry(archivo);
    const viewerId = String((mod && mod.id) || archivo.viewerId || '').toLowerCase();
    const ext = String(archivo.ext || (String(archivo.name || '').match(/\.[^.]+$/) || [''])[0] || '').toLowerCase();
    const mime = String(archivo.mime || '').toLowerCase();
    const suite = global.FiderToolsSuite || null;
    const sendTo = global.FiderSendTo || null;
    const VC = global.FiderViewerCommon || null;

    applyReaderFontScaleVar(getReaderFontScale());
    const fallbackHost = (!fontSlot || !toolsSlot) ? el('div', { className: 'c2r-gear-dynamic' }) : null;

    if (TEXT_SIZE_VIEWER_IDS.has(viewerId)) {
      const targetFont = fontSlot || fallbackHost;
      targetFont.appendChild(el('div', { className: 'c2r-gear-sep' }));
      targetFont.appendChild(el('div', { className: 'c2r-gear-heading' }, uiText('Tamaño de letra')));
      const row = el('div', { className: 'c2r-gear-font-row' });
      const bDec = el('button', { type: 'button', 'aria-label': uiText('Achicar letra') }, 'A−');
      const bRst = el('button', { type: 'button', title: uiText('Restablecer a 100 %'), style: { flex: '1' } }, getReaderFontScale() + '%');
      const bInc = el('button', { type: 'button', 'aria-label': uiText('Agrandar letra') }, 'A+');
      const updateLbl = () => { bRst.textContent = getReaderFontScale() + '%'; };
      bDec.onclick = (ev) => { ev.stopPropagation(); setReaderFontScale(getReaderFontScale() - 15); updateLbl(); };
      bInc.onclick = (ev) => { ev.stopPropagation(); setReaderFontScale(getReaderFontScale() + 15); updateLbl(); };
      bRst.onclick = (ev) => { ev.stopPropagation(); setReaderFontScale(100); updateLbl(); };
      row.append(bDec, bRst, bInc);
      targetFont.appendChild(row);
    }

    const toolList = el('div', { className: 'c2r-gear-tools-list' });
    const addTool = (label, fn) => {
      const btn = el('button', { type: 'button', role: 'menuitem' }, label);
      btn.onclick = () => { onAction(); fn(); };
      toolList.appendChild(btn);
    };

    const payload = {
      root: (ctx && ctx.root) || '',
      relPath: archivo.relPath || archivo.name || '',
      name: archivo.name || '',
      mime: archivo.mime || '',
      source: 'viewer-gear'
    };

    if (editorBase && ctx?.onQuickSave && !ctx.standalone && archivo.editable && archivo.version &&
        archivo.size <= 1048576 && quickFormats.test(ext.slice(1)) && payload.root) {
      addTool(uiText('✎ Edición rápida'), async () => {
        try {
          await loadQuickEditor();
          if (toolList.isConnected) await global.FiderQuickEdit.open(archivo, ctx);
        } catch (err) { ctx.notificar(err.message); }
      });
    }
    if (o.includeSendTo !== false && sendTo && typeof sendTo.openMenu === 'function' && payload.root) {
      addTool(uiText('↗ Enviar a…'), () => sendTo.openMenu(payload));
    }
    if (suite && payload.root) {
      if (ext === '.c2renc' && typeof suite.openEncryptor === 'function') {
        addTool(uiText('🔓 Abrir copia cifrada'), () => suite.openEncryptor({ payload, root: payload.root }));
      }
      if ((viewerId === 'image' || mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(archivo.name || '')) && typeof suite.openRedactor === 'function') {
        addTool(uiText('🖍️ Tapar datos (EXIF)'), () => suite.openRedactor({ payload, root: payload.root }));
      }
      if ((viewerId === 'video' || ext === '.srt' || ext === '.vtt') && typeof suite.openSubtitleEditor === 'function') {
        addTool(uiText('💬 Editor de subtítulos'), () => suite.openSubtitleEditor({ payload, root: payload.root }));
      }
      if (typeof suite.openTagsManager === 'function' && !(ctx && ctx.standalone)) {
        addTool(uiText('★ Etiquetas y favoritos'), () => suite.openTagsManager({ root: payload.root, dir: parentDir(payload.relPath), entry: archivo }));
      }
      if (typeof suite.openDuplicates === 'function' && !(ctx && ctx.standalone)) {
        addTool(uiText('🔍 Buscar duplicados'), () => suite.openDuplicates({ root: payload.root, dir: parentDir(payload.relPath) }));
      }
    }
    if (o.downloadUrl) {
      addTool(uiText('↓ Guardar / Descargar'), () => {
        const a = document.createElement('a');
        a.href = o.downloadUrl;
        a.download = archivo.name || uiText('archivo');
        document.body.appendChild(a);
        a.click();
        a.remove();
      });
    }
    if (o.includeExternal !== false && VC && typeof VC.canOpenExternal === 'function' && VC.canOpenExternal(ctx, archivo)) {
      addTool(uiText('↗ Abrir con app externa'), () => VC.openExternalAction(ctx, archivo));
    }

    if (toolList.children.length > 0) {
      const targetTools = toolsSlot || fallbackHost;
      targetTools.appendChild(el('div', { className: 'c2r-gear-sep' }));
      targetTools.appendChild(el('div', { className: 'c2r-gear-heading' }, uiText('Herramientas del archivo')));
      targetTools.appendChild(toolList);
    }

    if (fallbackHost && fallbackHost.children.length > 0) {
      menuEl.appendChild(fallbackHost);
    }
  }

  const __viewersAPI = {
    register,
    findForEntry,
    list: () => modules.slice(),
    el,
    fmtSize,
    fetchFileBuffer,
    pageAtOffset,
    attachSlidePan,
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
    renderSafeMarkdown,
    renderHighlightedCode,
    renderPDFViewer: null,
    viewerSurfaceTheme,
    readerControls, closeReaderSearch, openWithFeedback, showOpenError,
    dockViewerToolbars,
    pickFileInFolder,
    pickFolderInRoot,
    parentDir,
    getReaderFontScale,
    setReaderFontScale,
    onReaderFontScaleChange,
    createFontScaleControl,
    populateViewerGearTools
  };
  if (global.Fider && typeof global.Fider.register === 'function') {
    global.Fider.register('viewers', __viewersAPI, ['FiderViewers']);
  } else {
    global.FiderViewers = __viewersAPI;
  }
})(window);
