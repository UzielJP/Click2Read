/* Registro y lectores Office ligeros, 100 % offline y de solo lectura.
 * Totalmente desacoplado de FileAdapter: los lectores reciben únicamente
 * { buffer, name, ext, size, platform, engineOverride? }.
 *
 * Interfaz común de todo lector:
 *   - async open(input, hostEl, callbacks)
 *   - close()
 *   - metadata() -> { format, engine, engineVersion, title, author, unitLabel, count, details, warnings[] }
 *   - search(query, opts) -> { total, matches[], goToMatch(idx) }
 *   - currentPosition() -> object
 *   - restorePosition(pos)
 */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }


  const ZG = (global.FiderZipGuard) || (typeof require === 'function' ? (() => { try { return require('./zip-guard.js'); } catch (_) { return null; } })() : null);
  const VC = global.FiderViewerCommon || null;

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      const keys = Object.keys(attrs);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = attrs[k];
        if (v === undefined || v === null) continue;
        if (k === 'className') node.className = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, String(v));
      }
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function colIndexToLetter(zeroIdx) {
    let n = Math.max(0, Number(zeroIdx) || 0) + 1;
    let out = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }

  function stripHtmlToText(html) {
    return String(html || '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stripScripts(html) {
    return String(html || '').replace(/<script\b[\s\S]*?<\/script>/gi, '');
  }

  function escapeHtmlText(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeCssColor(raw) {
    const s = String(raw || '').trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
    if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/.test(s)) return s;
    return '';
  }

  function excelSerialToDateString(serial, date1904) {
    const n = Number(serial);
    if (!Number.isFinite(n)) return '';
    const epochMs = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    const ms = epochMs + Math.round(n * 86400000);
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return String(serial);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatNumberBasic(val, fmtCode, date1904, isDateHint) {
    if (val === null || val === undefined || val === '') return '';
    if (val instanceof Date) {
      if (Number.isNaN(val.getTime())) return '';
      return val.toISOString().slice(0, 10);
    }
    if (typeof val === 'boolean') return val ? 'VERDADERO' : 'FALSO';
    if (typeof val !== 'number') return String(val);
    const code = String(fmtCode || '');
    if (code) {
      const firstSec = code.split(';')[0];
      const stripped = firstSec
        .replace(/"[^"]*"/g, '')
        .replace(/\\./g, '')
        .replace(/\[[^\]]*\]/g, '');
      if (isDateHint === true || (/[yYdD]/.test(stripped) && !/[$€£¥%]/.test(stripped) && firstSec !== 'General')) {
        return excelSerialToDateString(val, date1904);
      }
      if (stripped.includes('%')) {
        const dec = (stripped.match(/0\.(0+)%/) || [])[1];
        return (val * 100).toFixed(dec ? dec.length : 0) + '%';
      }
      const curMatch = firstSec.match(/([$€£¥])/);
      if (curMatch) {
        const dec = (stripped.match(/0\.(0+)/) || [])[1];
        return curMatch[1] + val.toLocaleString(uiText('es-AR'), {
          minimumFractionDigits: dec ? dec.length : 2,
          maximumFractionDigits: dec ? dec.length : 2,
        });
      }
      if (stripped.includes('#,##0')) {
        const dec = (stripped.match(/0\.(0+)/) || [])[1];
        return val.toLocaleString(uiText('es-AR'), {
          minimumFractionDigits: dec ? dec.length : 0,
          maximumFractionDigits: dec ? dec.length : 0,
        });
      }
      const simpleDec = stripped.trim().match(/^0\.(0+)$/);
      if (simpleDec) {
        return val.toFixed(simpleDec[1].length);
      }
    }
    return Number.isInteger(val) ? String(val) : String(Math.round(val * 1e6) / 1e6);
  }

  function highlightHtmlText(html, query, activeIdx) {
    const src = String(html || '');
    const q = String(query || '').trim();
    if (!q) return src;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matchRe = new RegExp(escaped, 'gi');
    const tokens = src.split(/(<style\b[\s\S]*?<\/style>|<[^>]+>)/gi);
    let hitCounter = 0;
    const targetIdx = Number.isInteger(activeIdx) ? activeIdx : -1;
    for (let i = 0; i < tokens.length; i++) {
      if (i % 2 === 1) continue; // skip <style> blocks and HTML tags
      if (!tokens[i]) continue;
      tokens[i] = tokens[i].replace(matchRe, (m) => {
        const cls = hitCounter === targetIdx ? 'c2r-hit is-active' : 'c2r-hit';
        hitCounter++;
        return `<mark class="${cls}">${m}</mark>`;
      });
    }
    return tokens.join('');
  }

  function buildSafeDocxSrcdoc(stylesCss, bodyHtml, layoutMode, zoomPct) {
    const isPage = layoutMode === 'page';
    const zFactor = Math.max(0.5, Math.min(2.5, (Number(zoomPct) || 100) / 100));
    const zoomRule = `#doc-zoom{zoom:${zFactor.toFixed(3)};}` +
      'mark.c2r-hit{background:#fff066;color:#111;padding:0 1px;border-radius:2px}' +
      'mark.c2r-hit.is-active{background:#ff9f1c;color:#111;outline:2px solid #d97706}';
    const css = isPage
      ? 'html,body{margin:0;padding:12px 0;background:#dce6f0;color:#1a2430;font-family:system-ui,-apple-system,sans-serif}' +
        '.docx-wrapper{background:transparent!important;padding:0 12px!important;display:flex;flex-direction:column;align-items:center}' +
        '.docx-wrapper>section.docx{background:#fff!important;box-shadow:0 4px 16px rgba(14,52,84,0.18)!important;margin:0 auto 14px!important;box-sizing:border-box!important}' +
        '.docx-wrapper img,.docx-wrapper svg{max-width:100%;height:auto}' + zoomRule
      : 'html,body{margin:0;padding:0;width:100%;max-width:100%;overflow-x:hidden;background:#fff;color:#1a2430;font-family:system-ui,-apple-system,sans-serif;-webkit-text-size-adjust:100%}' +
        '#doc-zoom{width:100%;max-width:100%;box-sizing:border-box}' +
        '.docx-wrapper{background:transparent!important;padding:0!important;margin:0!important;width:100%!important;min-width:0!important;display:block!important}' +
        '.docx-wrapper>section.docx{width:100%!important;max-width:100%!important;min-width:0!important;min-height:auto!important;margin:0 auto 10px!important;padding:clamp(12px,4vw,36px) clamp(12px,4.5vw,44px)!important;box-sizing:border-box!important;box-shadow:none!important;overflow-wrap:anywhere!important;word-break:break-word!important}' +
        '.docx-wrapper p,.docx-wrapper span,.docx-wrapper li,.docx-wrapper div{max-width:100%!important;overflow-wrap:anywhere}' +
        '.docx-wrapper table{max-width:100%!important;width:100%!important;display:block;overflow-x:auto;border-collapse:collapse}' +
        '.docx-wrapper img,.docx-wrapper svg{max-width:100%!important;height:auto!important}' + zoomRule;
    const csp = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:;";
    return '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
      '<style>' + stripScripts(stylesCss) + '\n' + css + '</style></head>' +
      '<body><div id="doc-zoom">' + stripScripts(bodyHtml) + '</div></body></html>';
  }

  function buildSafePptxSlideSrcdoc(baseCss, generatedCss, slideHtml, width, height, highlightQuery) {
    const w = Math.max(100, Math.round(Number(width) || 960));
    const h = Math.max(100, Math.round(Number(height) || 540));
    const csp = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:;";
    const safeHtml = stripScripts(slideHtml || '');
    const innerHtml = highlightQuery ? highlightHtmlText(safeHtml, highlightQuery, -1) : safeHtml;
    const resetCss =
      `html,body{margin:0;padding:0;width:${w}px;height:${h}px;overflow:hidden;background:#fff;font-family:Calibri,Carlito,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}` +
      `.pptxjs{width:${w}px;height:${h}px;position:relative;margin:0;padding:0;overflow:hidden}` +
      `.pptxjs .slide,section.slide{margin:0!important;box-shadow:none!important;width:${w}px!important;height:${h}px!important;position:relative!important;overflow:hidden!important}` +
      `svg{max-width:none}` +
      `mark.c2r-hit{background:#fff066;color:#111;border-radius:2px;padding:0 1px}`;
    return '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
      '<style>' + stripScripts(baseCss || '') + '\n' + stripScripts(generatedCss || '') + '\n' + resetCss + '</style></head>' +
      '<body><div class="pptxjs">' + innerHtml + '</div></body></html>';
  }

  /**
   * Calcula la ventana visible para virtualización 2D de hojas de cálculo grandes.
   * Pura y testeable en Node sin DOM.
   */
  function computeGridWindow(opts) {
    const rowOffsets = opts.rowOffsets || [0];
    const colOffsets = opts.colOffsets || [0];
    const totalRows = Math.max(0, Number(opts.totalRows) || (rowOffsets.length - 1));
    const totalCols = Math.max(0, Number(opts.totalCols) || (colOffsets.length - 1));
    const frozenRows = Math.max(0, Math.min(totalRows, Number(opts.frozenRows) || 0));
    const frozenCols = Math.max(0, Math.min(totalCols, Number(opts.frozenCols) || 0));
    const scrollTop = Math.max(0, Number(opts.scrollTop) || 0);
    const scrollLeft = Math.max(0, Number(opts.scrollLeft) || 0);
    const viewH = Math.max(100, Number(opts.viewportHeight) || 480);
    const viewW = Math.max(100, Number(opts.viewportWidth) || 360);
    const rowOverscan = Math.max(0, Number(opts.rowOverscan) || 6);
    const colOverscan = Math.max(0, Number(opts.colOverscan) || 3);

    function findIdx(offsets, target, loInit) {
      let lo = Math.max(0, loInit);
      let hi = Math.max(lo, offsets.length - 2);
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (offsets[mid + 1] <= target) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }

    if (totalRows === 0 || totalCols === 0) {
      return { startRow: 0, endRow: -1, startCol: 0, endCol: -1 };
    }
    const baseR = findIdx(rowOffsets, scrollTop, frozenRows);
    const lastR = findIdx(rowOffsets, scrollTop + viewH, baseR);
    const baseC = findIdx(colOffsets, scrollLeft, frozenCols);
    const lastC = findIdx(colOffsets, scrollLeft + viewW, baseC);

    return {
      startRow: Math.max(frozenRows, baseR - rowOverscan),
      endRow: Math.min(totalRows - 1, lastR + rowOverscan),
      startCol: Math.max(frozenCols, baseC - colOverscan),
      endCol: Math.min(totalCols - 1, lastC + colOverscan),
    };
  }

  function makeSimpleLRU(cap, onEvict) {
    const limit = Math.max(2, Number(cap) || 12);
    const map = new Map();
    return {
      get(k) {
        if (!map.has(k)) return undefined;
        const v = map.get(k);
        map.delete(k);
        map.set(k, v);
        return v;
      },
      set(k, v) {
        if (map.has(k)) map.delete(k);
        map.set(k, v);
        while (map.size > limit) {
          const oldK = map.keys().next().value;
          const oldV = map.get(oldK);
          map.delete(oldK);
          if (typeof onEvict === 'function') onEvict(oldK, oldV);
        }
      },
      clear() {
        if (typeof onEvict === 'function') {
          map.forEach((v, k) => onEvict(k, v));
        }
        map.clear();
      },
      size() { return map.size; },
    };
  }

  function checkZipSafety(buffer, platform) {
    if (!ZG || typeof ZG.inspectZipBuffer !== 'function') return null;
    if (!ZG.looksLikeZip(buffer)) return null;
    return ZG.inspectZipBuffer(buffer, { platform });
  }

  function parseXlsxColorToCss(colorObj, colorToHexFn) {
    if (!colorObj) return '';
    if (typeof colorToHexFn === 'function') {
      const argb = colorToHexFn(colorObj);
      if (argb && /^[0-9A-Fa-f]{6,8}$/.test(argb)) {
        return '#' + (argb.length === 8 ? argb.slice(2) : argb);
      }
    }
    if (colorObj.rgb && /^[0-9A-Fa-f]{6,8}$/.test(colorObj.rgb)) {
      return '#' + (colorObj.rgb.length === 8 ? colorObj.rgb.slice(2) : colorObj.rgb);
    }
    return '';
  }

  // ============================================================================
  // 1. Lector DOCX (docx-preview 0.4.1, Apache-2.0, solo lectura)
  // ============================================================================
  function createDocxReader() {
    let closed = false;
    let host = null;
    let frame = null;
    let stage = null;
    let docxLib = null;
    let rawBuf = null;
    let layoutMode = 'mobile';
    let zoomPct = 100;
    let extractedStyles = '';
    let cleanMarkup = '';
    let searchBlocks = [];
    let activeSearchQuery = '';
    let activeSearchHit = -1;
    let meta = {
      format: 'docx',
      engine: 'docx-preview',
      engineVersion: '0.4.1',
      title: '',
      author: '',
      unitLabel: 'secciones',
      count: 0,
      details: '',
      warnings: [],
    };

    function applyFrameLayout() {
      if (!frame || !stage) return;
      const stageH = Math.max(240, Math.floor(stage.clientHeight || (global.innerHeight || 640) - 80));
      frame.style.width = '100%';
      frame.style.minHeight = Math.round(stageH * Math.max(1, zoomPct / 100)) + 'px';
    }

    function applySrcdoc() {
      if (!frame) return;
      const body = activeSearchQuery
        ? highlightHtmlText(cleanMarkup, activeSearchQuery, activeSearchHit)
        : cleanMarkup;
      frame.srcdoc = buildSafeDocxSrcdoc(extractedStyles, body, layoutMode, zoomPct);
      applyFrameLayout();
    }

    async function renderFromBuffer() {
      const scratch = el('div', { style: { display: 'none' } });
      const isPage = layoutMode === 'page';
      await docxLib.renderAsync(rawBuf, scratch, null, {
        inWrapper: true,
        ignoreWidth: !isPage,
        ignoreHeight: !isPage,
        ignoreFonts: false,
        breakPages: true,
        renderHeaders: true,
        renderFooters: true,
        renderFootnotes: true,
        renderEndnotes: true,
        useBase64URL: true,
      });
      const styles = [];
      scratch.querySelectorAll('style').forEach((s) => {
        styles.push(s.textContent || '');
        s.remove();
      });
      extractedStyles = styles.join('\n');
      cleanMarkup = stripScripts(scratch.innerHTML);
      const secs = scratch.querySelectorAll('section.docx');
      meta.count = Math.max(1, secs.length);
      searchBlocks = [];
      scratch.querySelectorAll('p, h1, h2, h3, h4, td, th, li').forEach((node, idx) => {
        const txt = (node.textContent || '').trim();
        if (txt) searchBlocks.push({ idx, text: txt });
      });
      scratch.textContent = '';
      applySrcdoc();
    }

    return {
      async open(input, hostEl) {
        closed = false;
        host = hostEl;
        const platform = input.platform || 'desktop';
        const isMobile = platform === 'android' || (global.innerWidth && global.innerWidth <= 760);
        layoutMode = isMobile ? 'mobile' : 'page';
        rawBuf = input.buffer;
        meta.title = input.name || 'documento.docx';
        meta.warnings = [];

        // Guardia anti-ZIP-bomb antes de entregar bytes a JSZip/docx-preview.
        const zipInfo = checkZipSafety(rawBuf, platform);
        if (zipInfo) {
          meta.details = `${zipInfo.entryCount} partes · ${(zipInfo.totalUncompressed / 1024).toFixed(0)} KB descomprimidos`;
        }

        if (!global.FiderVendor || typeof global.FiderVendor.loadDocxPreview !== 'function') {
          throw new Error(uiText('Cargador docx-preview no disponible.'));
        }
        if (typeof global.FiderVendor.ensureOfficeMetricFonts === 'function') {
          global.FiderVendor.ensureOfficeMetricFonts();
        }
        docxLib = await global.FiderVendor.loadDocxPreview();
        if (closed) return;

        stage = el('div', { className: 'v-docx-render c2r-office-docx-stage' });
        frame = el('iframe', {
          className: 'v-docx-frame',
          sandbox: '',
          title: uiText('Documento Word (solo lectura, aislado)'),
          style: { width: '100%', flex: '1 1 auto', minHeight: '72dvh', height: '100%', border: '0', background: '#fff' },
        });
        stage.appendChild(frame);
        host.textContent = '';
        host.appendChild(stage);

        await renderFromBuffer();
      },
      async setLayoutMode(mode) {
        if (closed || !rawBuf || !docxLib) return;
        const next = mode === 'page' ? 'page' : 'mobile';
        if (next === layoutMode) return;
        layoutMode = next;
        await renderFromBuffer();
      },
      getLayoutMode() { return layoutMode; },
      setZoom(pct) {
        zoomPct = Math.max(50, Math.min(250, Number(pct) || 100));
        applySrcdoc();
      },
      getZoom() { return zoomPct; },
      metadata() { return Object.assign({}, meta); },
      search(query) {
        const q = String(query || '').trim();
        if (!q) {
          activeSearchQuery = '';
          activeSearchHit = -1;
          applySrcdoc();
          return { total: 0, matches: [], goToMatch() {} };
        }
        const qLow = q.toLowerCase();
        const matches = [];
        for (let i = 0; i < searchBlocks.length; i++) {
          const b = searchBlocks[i];
          if (b.text.toLowerCase().includes(qLow)) {
            matches.push({ index: i, snippet: b.text.slice(0, 120) });
          }
        }
        activeSearchQuery = q;
        activeSearchHit = matches.length > 0 ? 0 : -1;
        applySrcdoc();
        return {
          total: matches.length,
          matches,
          goToMatch(idx) {
            if (!stage || !matches[idx]) return;
            activeSearchHit = idx;
            applySrcdoc();
            const frac = searchBlocks.length > 1 ? (matches[idx].index / (searchBlocks.length - 1)) : 0;
            setTimeout(() => {
              if (closed || !stage) return;
              stage.scrollTop = Math.round((stage.scrollHeight - stage.clientHeight) * frac);
            }, 40);
          },
        };
      },
      currentPosition() {
        const pct = stage && stage.scrollHeight > stage.clientHeight
          ? Math.round((stage.scrollTop / (stage.scrollHeight - stage.clientHeight)) * 100)
          : 0;
        return { scrollPct: pct, zoomPct, layoutMode };
      },
      restorePosition(pos) {
        if (!pos) return;
        if (pos.zoomPct) { zoomPct = Math.max(50, Math.min(250, Number(pos.zoomPct) || 100)); }
        const restoreScroll = () => {
          if (stage && Number(pos.scrollPct) > 0) {
            setTimeout(() => {
              if (closed || !stage) return;
              stage.scrollTop = Math.round(((stage.scrollHeight - stage.clientHeight) * Number(pos.scrollPct)) / 100);
            }, 90);
          }
        };
        if ((pos.layoutMode === 'page' || pos.layoutMode === 'mobile') && pos.layoutMode !== layoutMode && rawBuf && docxLib) {
          layoutMode = pos.layoutMode;
          renderFromBuffer().then(restoreScroll).catch(() => {});
          return;
        }
        applySrcdoc();
        restoreScroll();
      },
      close() {
        closed = true;
        if (frame) { frame.srcdoc = ''; frame.remove(); frame = null; }
        if (stage) { stage.remove(); stage = null; }
        extractedStyles = '';
        cleanMarkup = '';
        searchBlocks = [];
        rawBuf = null;
        docxLib = null;
        host = null;
      },
    };
  }

  // ============================================================================
  // 2. Lector PPTX (@aiden0z/pptx-renderer 1.4.0, Apache-2.0 — 100 % autocontenido,
  //    idéntico en PC y Android, DOM/SVG/ECharts directo sin iframe ni LibreOffice)
  // ============================================================================
  function clearDomHighlights(rootEl) {
    if (!rootEl) return;
    const marks = rootEl.querySelectorAll('mark.c2r-hit');
    marks.forEach((m) => {
      const parent = m.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(m.textContent || ''), m);
      if (typeof parent.normalize === 'function') parent.normalize();
    });
  }

  function applyDomHighlights(rootEl, query) {
    clearDomHighlights(rootEl);
    const q = String(query || '').trim();
    if (!q || !rootEl || typeof document.createTreeWalker !== 'function') return 0;
    const qLow = q.toLowerCase();
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node || !node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        const tag = p.tagName ? p.tagName.toLowerCase() : '';
        if (tag === 'script' || tag === 'style' || tag === 'mark') return NodeFilter.FILTER_REJECT;
        if (p.namespaceURI === 'http://www.w3.org/2000/svg' && (tag === 'text' || tag === 'tspan')) return NodeFilter.FILTER_REJECT;
        return node.nodeValue.toLowerCase().includes(qLow) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const hits = [];
    let cur = walker.nextNode();
    while (cur) { hits.push(cur); cur = walker.nextNode(); }
    let total = 0;
    hits.forEach((txtNode) => {
      const val = txtNode.nodeValue || '';
      const low = val.toLowerCase();
      let idx = low.indexOf(qLow);
      if (idx < 0) return;
      const frag = document.createDocumentFragment();
      let last = 0;
      while (idx >= 0) {
        if (idx > last) frag.appendChild(document.createTextNode(val.slice(last, idx)));
        const mk = document.createElement('mark');
        mk.className = 'c2r-hit';
        mk.textContent = val.slice(idx, idx + q.length);
        frag.appendChild(mk);
        total++;
        last = idx + q.length;
        idx = low.indexOf(qLow, last);
      }
      if (last < val.length) frag.appendChild(document.createTextNode(val.slice(last)));
      if (txtNode.parentNode) txtNode.parentNode.replaceChild(frag, txtNode);
    });
    return total;
  }

  function createPptxRendererReader() {
    let closed = false;
    let host = null;
    let viewer = null;
    let scratchHost = null;
    let slideCount = 0;
    let slideWidth = 1280;
    let slideHeight = 720;
    let curIdx = 0;
    let fitMode = 'screen';
    let zoomPct = 100;
    let showNotes = false;
    let showThumbs = true;
    let isMobileMode = false;
    let activeSearchQuery = '';
    let activeSlideHandle = null;
    let presHandle = null;
    let notesMap = new Map();
    let notesBuffer = null;
    let notesPromise = null;

    function ensureNotes() {
      if (!notesPromise && notesBuffer) {
        notesPromise = extractNotesSafe(notesBuffer).then(() => {
          if (!closed && notesPanel && showNotes) {
            notesPanel.textContent = notesMap.get(curIdx + 1) || uiText('Esta diapositiva no tiene notas del presentador.');
          }
        });
        notesBuffer = null;
      }
      return notesPromise;
    }
    let callbacks = {};

    let layout = null;
    let stage = null;
    let frameWrap = null;
    let slideSurface = null;
    let thumbStrip = null;
    let thumbObs = null;
    let thumbRecords = [];
    let notesPanel = null;
    let resizeObs = null;
    let unbindSwipe = null;
    let pinchCtrl = null;
    let thumbHydrateTimer = null;

    let meta = {
      format: 'pptx',
      engine: '@aiden0z/pptx-renderer',
      engineVersion: '1.4.0',
      title: '',
      author: '',
      unitLabel: 'diapositivas',
      count: 0,
      details: '',
      warnings: [],
    };

    function disposeActiveSlide() {
      if (activeSlideHandle && typeof activeSlideHandle.dispose === 'function') {
        try { activeSlideHandle.dispose(); } catch (_) {}
      }
      activeSlideHandle = null;
      if (slideSurface) slideSurface.textContent = '';
    }

    function applyScale(anchor) {
      if (!stage || !frameWrap || !slideSurface) return;
      const availW = Math.max(180, (stage.clientWidth || global.innerWidth || 360) - 24);
      const availH = Math.max(140, (stage.clientHeight || (global.innerHeight || 640) - 200) - 24);
      const baseScale = fitMode === 'width'
        ? (availW / Math.max(1, slideWidth))
        : Math.min(availW / Math.max(1, slideWidth), availH / Math.max(1, slideHeight));
      const effScale = Math.max(0.15, Math.min(3.5, baseScale * (zoomPct / 100)));
      const dispW = Math.max(1, Math.round(slideWidth * effScale));
      const dispH = Math.max(1, Math.round(slideHeight * effScale));
      const old = frameWrap.getBoundingClientRect();
      const viewport = stage.getBoundingClientRect();
      const x = viewport.left + (anchor ? anchor.vpX : stage.clientWidth / 2);
      const y = viewport.top + (anchor ? anchor.vpY : stage.clientHeight / 2);
      const fx = old.width ? (x - old.left) / old.width : 0.5;
      const fy = old.height ? (y - old.top) / old.height : 0.5;
      frameWrap.style.width = dispW + 'px';
      frameWrap.style.height = dispH + 'px';
      const next = frameWrap.getBoundingClientRect();
      stage.scrollLeft += next.left + fx * next.width - x;
      stage.scrollTop += next.top + fy * next.height - y;
      slideSurface.style.width = slideWidth + 'px';
      slideSurface.style.height = slideHeight + 'px';
      slideSurface.style.transformOrigin = '0 0';
      slideSurface.style.transform = `scale(${effScale.toFixed(4)})`;
    }

    function renderActiveSlide() {
      if (closed || !viewer || slideCount <= 0 || !slideSurface) return;
      curIdx = Math.max(0, Math.min(slideCount - 1, curIdx));
      disposeActiveSlide();
      try {
        activeSlideHandle = viewer.renderSlideToContainer(curIdx, slideSurface, 1);
        if (activeSearchQuery) applyDomHighlights(slideSurface, activeSearchQuery);
        if (typeof callbacks.onClearWarning === 'function') callbacks.onClearWarning();
      } catch (err) {
        const msg = `Diapositiva ${curIdx + 1}: ${err && err.message ? err.message : String(err)}`;
        if (meta.warnings.length < 20 && !meta.warnings.includes(msg)) meta.warnings.push(msg);
        if (typeof callbacks.onWarning === 'function') callbacks.onWarning(msg);
        slideSurface.textContent = '';
        const box = el('div', {
          style: {
            width: slideWidth + 'px',
            height: slideHeight + 'px',
            boxSizing: 'border-box',
            padding: '40px',
            background: '#fff4f4',
            color: '#6f1d1b',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: '12px',
            fontFamily: 'system-ui, sans-serif',
          },
        });
        box.append(
          el('strong', { style: { fontSize: '24px' } }, `No se pudo renderizar la diapositiva ${curIdx + 1}`),
          el('p', { style: { margin: '0', fontSize: '16px' } }, String(err && err.message ? err.message : err))
        );
        slideSurface.appendChild(box);
      }

      if (notesPanel) {
        const noteText = notesMap.get(curIdx + 1) || '';
        notesPanel.textContent = noteText || uiText('Esta diapositiva no tiene notas del presentador.');
        notesPanel.classList.toggle('hidden', !showNotes);
      }
      if (thumbStrip) {
        let activeBtn = null;
        thumbStrip.querySelectorAll('.c2r-pptx-thumb').forEach((btn, i) => {
          const isAct = i === curIdx;
          btn.classList.toggle('active', isAct);
          if (isAct) activeBtn = btn;
        });
        if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
          try { activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }); } catch (_) {}
        }
        hydrateThumb(curIdx);
        pruneDistantThumbs();
      }
      applyScale();
      if (typeof callbacks.onStateChange === 'function') {
        callbacks.onStateChange({ slideIndex: curIdx, total: slideCount, hasNotes: !!notesMap.get(curIdx + 1) });
      }
    }

    function thumbDimensions() {
      const thumbW = isMobileMode ? 96 : 116;
      const aspect = Math.max(0.45, Math.min(2.4, slideWidth / Math.max(1, slideHeight)));
      const thumbH = Math.max(42, Math.min(110, Math.round(thumbW / aspect)));
      return { thumbW, thumbH };
    }

    function hydrateThumb(idx) {
      if (closed || !viewer || idx < 0 || idx >= thumbRecords.length) return;
      const rec = thumbRecords[idx];
      if (!rec || rec.loaded) return;
      try {
        const { thumbW, thumbH } = thumbDimensions();
        const scale = Math.min(thumbW / Math.max(1, slideWidth), thumbH / Math.max(1, slideHeight));
        rec.stageBox.textContent = '';
        rec.handle = viewer.renderThumbnailToContainer(idx, rec.stageBox, { scale });
        rec.loaded = true;
      } catch (_) {}
    }

    function pruneDistantThumbs() {
      if (slideCount <= 24) return;
      for (let i = 0; i < thumbRecords.length; i++) {
        const rec = thumbRecords[i];
        if (rec && rec.loaded && Math.abs(i - curIdx) > 10) {
          if (rec.handle && typeof rec.handle.dispose === 'function') {
            try { rec.handle.dispose(); } catch (_) {}
          }
          rec.handle = null;
          rec.stageBox.textContent = '';
          rec.loaded = false;
        }
      }
    }

    function buildThumbStrip() {
      if (!thumbStrip) return;
      if (thumbObs) { try { thumbObs.disconnect(); } catch (_) {} thumbObs = null; }
      if (thumbHydrateTimer) { clearTimeout(thumbHydrateTimer); thumbHydrateTimer = null; }
      thumbRecords.forEach((rec) => {
        if (rec.handle && typeof rec.handle.dispose === 'function') {
          try { rec.handle.dispose(); } catch (_) {}
        }
      });
      thumbStrip.textContent = '';
      thumbRecords = [];
      const { thumbW, thumbH } = thumbDimensions();
      for (let i = 0; i < slideCount; i++) {
        const stageBox = el('span', {
          className: 'c2r-pptx-thumb-stage',
          style: { width: thumbW + 'px', height: thumbH + 'px' },
        });
        const numBadge = el('span', { className: 'c2r-pptx-thumb-num' }, String(i + 1));
        const b = el('button', {
          type: 'button',
          className: 'c2r-pptx-thumb' + (i === curIdx ? ' active' : ''),
          'data-slide-idx': String(i),
          title: `Ir a diapositiva ${i + 1}`,
          'aria-label': `Diapositiva ${i + 1}`,
        });
        b.append(stageBox, numBadge);
        b.onclick = () => { curIdx = i; renderActiveSlide(); };
        thumbStrip.appendChild(b);
        thumbRecords.push({ btn: b, stageBox, handle: null, loaded: false });
      }
      if (typeof IntersectionObserver === 'function') {
        thumbObs = new IntersectionObserver((entries) => {
          entries.forEach((en) => {
            if (!en.isIntersecting) return;
            const idx = parseInt(en.target.getAttribute('data-slide-idx') || '-1', 10);
            if (idx >= 0) hydrateThumb(idx);
          });
        }, { root: thumbStrip, rootMargin: '160px', threshold: 0.01 });
        thumbRecords.forEach((rec) => thumbObs.observe(rec.btn));
      }
      if (thumbObs) return;
      thumbHydrateTimer = setTimeout(() => {
        thumbHydrateTimer = null;
        if (closed) return;
        const maxWarm = Math.min(thumbRecords.length, 8);
        for (let i = 0; i < maxWarm; i++) hydrateThumb(i);
      }, 60);
    }

    async function extractNotesSafe(buffer) {
      if (!VC || typeof VC.extractPptxNotesFromZip !== 'function') return;
      if (!global.FiderVendor || typeof global.FiderVendor.loadJSZip !== 'function') return;
      try {
        const JSZip = await global.FiderVendor.loadJSZip();
        const zip = await JSZip.loadAsync(buffer);
        const extracted = await VC.extractPptxNotesFromZip(zip);
        if (extracted && typeof extracted === 'object') {
          Object.keys(extracted).forEach((k) => {
            const num = parseInt(k, 10);
            if (Number.isFinite(num) && extracted[k]) notesMap.set(num, String(extracted[k]));
          });
        }
      } catch (_) {}
    }

    return {
      async open(input, hostEl, cbs) {
        closed = false;
        host = hostEl;
        callbacks = cbs || {};
        notesMap = new Map();
        const platform = input.platform || 'desktop';
        const isMobile = platform === 'android' || (global.innerWidth && global.innerWidth <= 760);
        isMobileMode = isMobile;
        showThumbs = !isMobile;
        activeSearchQuery = '';
        meta.title = input.name || 'presentacion.pptx';
        meta.warnings = [];

        // Guardia anti-ZIP-bomb antes de inflar el paquete.
        const zipInfo = checkZipSafety(input.buffer, platform);
        const limits = ZG ? ZG.defaultLimits(platform) : { maxTotalUncompressedBytes: 256 * 1024 * 1024, maxEntries: 5000 };

        if (!global.FiderVendor || typeof global.FiderVendor.loadPptxRenderer !== 'function') {
          throw new Error(uiText('Cargador @aiden0z/pptx-renderer no disponible.'));
        }
        const lib = await global.FiderVendor.loadPptxRenderer();
        if (closed) return;

        scratchHost = el('div', { style: { display: 'none' } });
        viewer = new lib.PptxViewer(scratchHost, {
          externalMedia: 'block',
          pdfjs: false,
          lazyMedia: true,
          lazySlides: true,
          zipLimits: {
            maxTotalUncompressedBytes: limits.maxTotalUncompressedBytes,
            maxFiles: limits.maxEntries,
            maxEntryUncompressedBytes: limits.maxSingleEntryBytes || Math.min(limits.maxTotalUncompressedBytes, 64 * 1024 * 1024),
          },
          onSlideError: (idx, err) => {
            const msg = `Diapositiva ${idx + 1}: ${err && err.message ? err.message : String(err)}`;
            if (meta.warnings.length < 20 && !meta.warnings.includes(msg)) meta.warnings.push(msg);
          },
          onNodeError: (nodeId, err) => {
            const msg = `${uiText("Elemento ")}${nodeId}: ${err && err.message ? err.message : String(err)}`;
            if (meta.warnings.length < 20 && !meta.warnings.includes(msg)) meta.warnings.push(msg);
          },
        });

        await viewer.open(input.buffer, { renderMode: 'slide', lazyMedia: true, lazySlides: true });
        if (closed) {
          try { viewer.destroy(); } catch (_) {}
          viewer = null;
          return;
        }
        slideCount = Number(viewer.slideCount) || 0;
        if (slideCount <= 0) {
          throw new Error(uiText('La presentación PPTX no contiene diapositivas.'));
        }
        slideWidth = Math.max(100, Number(viewer.slideWidth) || 1280);
        slideHeight = Math.max(100, Number(viewer.slideHeight) || 720);
        meta.count = slideCount;
        meta.details = `${slideCount} diapositivas` + (zipInfo ? ` · ${zipInfo.entryCount} partes` : '') + ' · HTML/SVG + ECharts offline';

        layout = el('div', { className: 'c2r-pptx-v2-layout' });
        thumbStrip = el('div', { className: 'c2r-pptx-thumbs' });
        stage = el('div', { className: 'c2r-pptx-stage' });
        frameWrap = el('div', { className: 'c2r-pptx-frame-wrap' });
        slideSurface = el('div', {
          className: 'c2r-pptx-slide-surface',
          role: 'region',
          'aria-label': uiText('Diapositiva PowerPoint (solo lectura)'),
        });
        frameWrap.appendChild(slideSurface);
        stage.appendChild(frameWrap);
        notesPanel = el('div', { className: 'c2r-pptx-notes hidden' });

        layout.append(thumbStrip, stage, notesPanel);
        host.textContent = '';
        host.appendChild(layout);

        curIdx = 0;
        renderActiveSlide();
        thumbStrip.classList.toggle('hidden', !showThumbs);
        if (showThumbs) buildThumbStrip();

        notesBuffer = input.buffer;

        if (typeof ResizeObserver === 'function') {
          resizeObs = new ResizeObserver(() => applyScale());
          resizeObs.observe(stage);
        }
        const viewersMod = global.FiderViewers;
        if (viewersMod && viewersMod.attachSlidePan) viewersMod.attachSlidePan(stage);
        if (viewersMod && typeof viewersMod.attachSwipe === 'function') {
          unbindSwipe = viewersMod.attachSwipe(stage, () => {
            if (curIdx + 1 < slideCount) { curIdx++; renderActiveSlide(); return true; }
            return false;
          }, () => {
            if (curIdx > 0) { curIdx--; renderActiveSlide(); return true; }
            return false;
          });
        }
        if (viewersMod && typeof viewersMod.attachPinchZoom === 'function') {
          pinchCtrl = viewersMod.attachPinchZoom(stage, frameWrap, {
            mode: 'callback',
            minScale: 0.5,
            maxScale: 3.0,
            doubleTapScale: 1.8,
            getScale: () => zoomPct / 100,
            onCommit: (s, meta) => {
              zoomPct = Math.max(50, Math.min(300, Math.round(s * 100)));
              applyScale(meta && meta.anchor);
              if (typeof callbacks.onStateChange === 'function') {
                callbacks.onStateChange({ slideIndex: curIdx, total: slideCount, zoomPct });
              }
            },
          });
        }
      },
      goToSlide(idx) {
        if (closed || slideCount <= 0) return;
        curIdx = Math.max(0, Math.min(slideCount - 1, Number(idx) || 0));
        renderActiveSlide();
      },
      nextSlide() { if (curIdx + 1 < slideCount) { curIdx++; renderActiveSlide(); } },
      prevSlide() { if (curIdx > 0) { curIdx--; renderActiveSlide(); } },
      getSlideIndex() { return curIdx; },
      getSlideCount() { return slideCount; },
      setFitMode(mode) {
        fitMode = mode === 'width' ? 'width' : 'screen';
        applyScale();
      },
      getFitMode() { return fitMode; },
      setZoom(pct) {
        zoomPct = Math.max(50, Math.min(300, Number(pct) || 100));
        applyScale();
      },
      getZoom() { return zoomPct; },
      ensureNotes,
      toggleNotes() {
        showNotes = !showNotes;
        if (showNotes) ensureNotes();
        if (notesPanel) {
          const noteText = notesMap.get(curIdx + 1) || '';
          notesPanel.textContent = noteText || uiText('Esta diapositiva no tiene notas del presentador.');
          notesPanel.classList.toggle('hidden', !showNotes);
        }
        return showNotes;
      },
      toggleThumbs() {
        showThumbs = !showThumbs;
        if (showThumbs && !thumbRecords.length) buildThumbStrip();
        if (thumbStrip) thumbStrip.classList.toggle('hidden', !showThumbs);
        applyScale();
        return showThumbs;
      },
      isThumbsVisible() { return showThumbs; },
      getDimensions() { return { width: slideWidth, height: slideHeight }; },
      getActiveSlideInfo() {
        return {
          number: curIdx + 1,
          width: slideWidth,
          height: slideHeight,
          notes: notesMap.get(curIdx + 1) || '',
        };
      },
      mountPresentationSlide(targetEl) {
        if (closed || !viewer || !targetEl) return null;
        if (presHandle && typeof presHandle.dispose === 'function') {
          try { presHandle.dispose(); } catch (_) {}
          presHandle = null;
        }
        targetEl.textContent = '';
        const availW = Math.max(200, (targetEl.clientWidth || global.innerWidth || 960) - 24);
        const availH = Math.max(160, (targetEl.clientHeight || global.innerHeight || 540) - 24);
        const scale = Math.max(0.15, Math.min(availW / Math.max(1, slideWidth), availH / Math.max(1, slideHeight)));
        const holder = el('div', { className: 'c2r-pptx-pres-host' });
        targetEl.appendChild(holder);
        presHandle = viewer.renderThumbnailToContainer(curIdx, holder, { scale });
        return {
          notes: notesMap.get(curIdx + 1) || '',
          dispose() {
            if (presHandle && typeof presHandle.dispose === 'function') {
              try { presHandle.dispose(); } catch (_) {}
              presHandle = null;
            }
          },
        };
      },
      disposePresentationSlide() {
        if (presHandle && typeof presHandle.dispose === 'function') {
          try { presHandle.dispose(); } catch (_) {}
          presHandle = null;
        }
      },
      getStage() { return stage; },
      metadata() { return Object.assign({}, meta); },
      search(query) {
        const q = String(query || '').trim();
        if (!q) {
          const had = !!activeSearchQuery;
          activeSearchQuery = '';
          if (had && slideSurface) clearDomHighlights(slideSurface);
          return { total: 0, matches: [], goToMatch() {} };
        }
        if (!viewer || slideCount <= 0) return { total: 0, matches: [], goToMatch() {} };
        let results = [];
        try {
          results = viewer.searchText(q) || [];
        } catch (_) {
          results = [];
        }
        const matches = results.map((r) => ({
          slideIndex: r.slideIndex,
          slideNumber: r.slideIndex + 1,
          snippet: `Diap. ${r.slideIndex + 1}: ${r.snippet || r.text || ''}`,
        }));
        return {
          total: matches.length,
          matches,
          goToMatch(idx) {
            const m = matches[idx];
            if (!m) return;
            activeSearchQuery = q;
            curIdx = m.slideIndex;
            renderActiveSlide();
          },
        };
      },
      currentPosition() {
        return { slideIndex: curIdx, zoomPct, fitMode };
      },
      restorePosition(pos) {
        if (!pos) return;
        if (pos.fitMode === 'width' || pos.fitMode === 'screen') fitMode = pos.fitMode;
        if (pos.zoomPct) zoomPct = Math.max(50, Math.min(300, Number(pos.zoomPct) || 100));
        const previous = curIdx;
        if (Number.isFinite(Number(pos.slideIndex))) curIdx = Math.max(0, Math.min(slideCount - 1, Number(pos.slideIndex)));
        if (curIdx === previous) applyScale();
        else renderActiveSlide();
      },
      close() {
        closed = true;
        if (thumbHydrateTimer) { clearTimeout(thumbHydrateTimer); thumbHydrateTimer = null; }
        if (thumbObs) { try { thumbObs.disconnect(); } catch (_) {} thumbObs = null; }
        thumbRecords.forEach((rec) => {
          if (rec.handle && typeof rec.handle.dispose === 'function') {
            try { rec.handle.dispose(); } catch (_) {}
          }
          rec.handle = null;
        });
        thumbRecords = [];
        if (presHandle && typeof presHandle.dispose === 'function') {
          try { presHandle.dispose(); } catch (_) {}
          presHandle = null;
        }
        disposeActiveSlide();
        if (unbindSwipe) { try { unbindSwipe(); } catch (_) {} unbindSwipe = null; }
        if (pinchCtrl) { try { pinchCtrl.destroy(); } catch (_) {} pinchCtrl = null; }
        if (resizeObs) { try { resizeObs.disconnect(); } catch (_) {} resizeObs = null; }
        if (viewer) { try { viewer.destroy(); } catch (_) {} viewer = null; }
        if (scratchHost) { scratchHost.remove(); scratchHost = null; }
        if (layout) { layout.remove(); layout = null; }
        notesMap.clear();
        notesBuffer = notesPromise = null;
        slideCount = 0;
        host = null;
      },
    };
  }

  // ============================================================================
  // 2b. Lector PPT binario 97–2003 (@file-viewer/ppt 1.0.2, Apache-2.0)
  //     Renderizado SVG directo sin iframe, 100 % offline e idéntico PC/Android.
  // ============================================================================
  function detectPresentationMagic(buffer) {
    if (!buffer) return 'unknown';
    const u8 = buffer instanceof Uint8Array
      ? buffer
      : (ArrayBuffer.isView(buffer) ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength) : new Uint8Array(buffer));
    if (u8.length < 4) return 'unknown';
    if (u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 0x03 && u8[3] === 0x04) return 'zip';
    if (u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0) return 'ole2';
    return 'unknown';
  }

  const UNSAFE_SVG_TAGS = new Set([
    'script', 'iframe', 'object', 'embed', 'audio', 'video',
    'form', 'input', 'button', 'textarea', 'select',
    'link', 'meta', 'base', 'animate', 'animatetransform', 'set',
  ]);

  function isAllowedSvgUrl(rawUrl, attrName) {
    const val = String(rawUrl || '').trim();
    if (!val) return false;
    if (val.startsWith('#')) return true;
    const low = val.toLowerCase().replace(/\s+/g, '');
    if (low.startsWith('javascript:') || low.startsWith('vbscript:')) return false;
    if (low.startsWith('data:')) {
      return /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,/i.test(val);
    }
    if (low.startsWith('blob:')) return true;
    if (attrName === 'href' || attrName === 'xlink:href') {
      return low.startsWith('http://') || low.startsWith('https://');
    }
    return false;
  }

  function sanitizeSvgElementTree(svgRoot) {
    if (!svgRoot || !svgRoot.querySelectorAll) return svgRoot;
    const all = Array.from(svgRoot.querySelectorAll('*'));
    const nodes = [svgRoot].concat(all);
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node || node.nodeType !== 1 || !node.parentNode && node !== svgRoot) continue;
      const tag = String(node.localName || node.tagName || '').toLowerCase();
      if (UNSAFE_SVG_TAGS.has(tag)) {
        if (node !== svgRoot && node.parentNode) node.parentNode.removeChild(node);
        continue;
      }
      const attrs = node.attributes ? Array.from(node.attributes) : [];
      let isExternalLink = false;
      for (let j = 0; j < attrs.length; j++) {
        const attr = attrs[j];
        const aName = String(attr.name || '').toLowerCase();
        const aVal = attr.value || '';
        if (aName.startsWith('on') || aName === 'srcdoc') {
          node.removeAttribute(attr.name);
          continue;
        }
        if (aName === 'href' || aName === 'xlink:href' || aName === 'src') {
          const isImageRef = tag === 'image' || tag === 'img';
          const allowed = isImageRef
            ? (aVal.startsWith('#') || /^data:image\/(?:png|jpe?g|gif|webp|bmp|svg\+xml);base64,/i.test(aVal) || aVal.toLowerCase().startsWith('blob:'))
            : isAllowedSvgUrl(aVal, aName);
          if (!allowed) {
            node.removeAttribute(attr.name);
          } else if (tag === 'a' && /^https?:\/\//i.test(String(aVal).trim())) {
            isExternalLink = true;
          }
          continue;
        }
        if (aName === 'style' && /url\s*\(\s*['"]?\s*(?:https?:|javascript:|vbscript:|data:text|data:image\/svg)/i.test(aVal)) {
          node.removeAttribute(attr.name);
        }
      }
      if (isExternalLink && typeof node.setAttribute === 'function') {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    }
    return svgRoot;
  }

  function mountSanitizedSvg(targetEl, svgMarkup) {
    if (!targetEl) return null;
    targetEl.textContent = '';
    if (!svgMarkup || typeof DOMParser !== 'function') return null;
    const parser = new DOMParser();
    const parsed = parser.parseFromString(String(svgMarkup), 'image/svg+xml');
    if (!parsed || parsed.querySelector('parsererror')) {
      throw new Error(uiText('La diapositiva SVG generada no es válida.'));
    }
    const root = parsed.documentElement;
    if (!root || String(root.localName || root.tagName || '').toLowerCase() !== 'svg') {
      throw new Error(uiText('El contenido renderizado no es un SVG válido.'));
    }
    sanitizeSvgElementTree(root);
    const adopted = typeof document.importNode === 'function' ? document.importNode(root, true) : root;
    targetEl.appendChild(adopted);
    return adopted;
  }

  function extractPptTextFramesText(frames) {
    if (!Array.isArray(frames)) return '';
    const parts = [];
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      if (!f || !Array.isArray(f.paragraphs)) continue;
      for (let p = 0; p < f.paragraphs.length; p++) {
        const para = f.paragraphs[p];
        if (!para || !Array.isArray(para.runs)) continue;
        let line = '';
        for (let r = 0; r < para.runs.length; r++) {
          if (para.runs[r] && para.runs[r].text) line += String(para.runs[r].text);
        }
        const trimmed = line.replace(/\r/g, '\n').trim();
        if (trimmed) parts.push(trimmed);
      }
    }
    return parts.join('\n');
  }

  function extractPptShapesText(shapes) {
    if (!Array.isArray(shapes)) return '';
    const parts = [];
    function walk(list) {
      for (let i = 0; i < list.length; i++) {
        const sh = list[i];
        if (!sh) continue;
        if (sh.text) {
          const t = extractPptTextFramesText([sh.text]);
          if (t) parts.push(t);
        }
        if (Array.isArray(sh.children) && sh.children.length) walk(sh.children);
      }
    }
    walk(shapes);
    return parts.join('\n');
  }

  function createPptLegacyReader() {
    let closed = false;
    let host = null;
    let lib = null;
    let doc = null;
    let rawBytes = null;
    let limits = null;
    let slideCount = 0;
    let slideWidth = 960;
    let slideHeight = 540;
    let curIdx = 0;
    let fitMode = 'screen';
    let zoomPct = 100;
    let showNotes = false;
    let showThumbs = true;
    let isMobileMode = false;
    let activeSearchQuery = '';
    let notesMap = new Map();
    let slideTextCache = [];
    let callbacks = {};

    let layout = null;
    let stage = null;
    let frameWrap = null;
    let slideSurface = null;
    let thumbStrip = null;
    let thumbObs = null;
    let thumbRecords = [];
    let notesPanel = null;
    let resizeObs = null;
    let unbindSwipe = null;
    let pinchCtrl = null;
    let thumbHydrateTimer = null;

    let meta = {
      format: 'ppt',
      engine: '@file-viewer/ppt',
      engineVersion: '1.0.2',
      title: '',
      author: '',
      unitLabel: 'diapositivas',
      count: 0,
      details: '',
      warnings: [],
    };

    function applyScale(anchor) {
      if (!stage || !frameWrap || !slideSurface) return;
      const availW = Math.max(180, (stage.clientWidth || global.innerWidth || 360) - 24);
      const availH = Math.max(140, (stage.clientHeight || (global.innerHeight || 640) - 200) - 24);
      const baseScale = fitMode === 'width'
        ? (availW / Math.max(1, slideWidth))
        : Math.min(availW / Math.max(1, slideWidth), availH / Math.max(1, slideHeight));
      const effScale = Math.max(0.15, Math.min(3.5, baseScale * (zoomPct / 100)));
      const dispW = Math.max(1, Math.round(slideWidth * effScale));
      const dispH = Math.max(1, Math.round(slideHeight * effScale));
      const old = frameWrap.getBoundingClientRect();
      const viewport = stage.getBoundingClientRect();
      const x = viewport.left + (anchor ? anchor.vpX : stage.clientWidth / 2);
      const y = viewport.top + (anchor ? anchor.vpY : stage.clientHeight / 2);
      const fx = old.width ? (x - old.left) / old.width : 0.5;
      const fy = old.height ? (y - old.top) / old.height : 0.5;
      frameWrap.style.width = dispW + 'px';
      frameWrap.style.height = dispH + 'px';
      const next = frameWrap.getBoundingClientRect();
      stage.scrollLeft += next.left + fx * next.width - x;
      stage.scrollTop += next.top + fy * next.height - y;
      slideSurface.style.width = slideWidth + 'px';
      slideSurface.style.height = slideHeight + 'px';
      slideSurface.style.transformOrigin = '0 0';
      slideSurface.style.transform = `scale(${effScale.toFixed(4)})`;
    }

    function renderActiveSlide() {
      if (closed || !doc || !lib || slideCount <= 0 || !slideSurface) return;
      curIdx = Math.max(0, Math.min(slideCount - 1, curIdx));
      const sl = doc.slides[curIdx];
      slideWidth = Math.max(100, Number((sl && sl.size && sl.size.width) || (doc.size && doc.size.width)) || 960);
      slideHeight = Math.max(100, Number((sl && sl.size && sl.size.height) || (doc.size && doc.size.height)) || 540);
      try {
        const res = lib.renderSlide(doc, curIdx, { mediaControls: false });
        mountSanitizedSvg(slideSurface, res && res.html);
        if (activeSearchQuery) applyDomHighlights(slideSurface, activeSearchQuery);
        if (res && Array.isArray(res.warnings)) {
          for (let i = 0; i < res.warnings.length && meta.warnings.length < 20; i++) {
            const w = res.warnings[i];
            const msg = w && w.message ? String(w.message) : String(w || '');
            if (msg && !meta.warnings.includes(msg) && w.severity === 'error') {
              meta.warnings.push(`Diapositiva ${curIdx + 1}: ${msg}`);
            }
          }
        }
        if (typeof callbacks.onClearWarning === 'function') callbacks.onClearWarning();
      } catch (err) {
        const msg = `Diapositiva ${curIdx + 1}: ${err && err.message ? err.message : String(err)}`;
        if (meta.warnings.length < 20 && !meta.warnings.includes(msg)) meta.warnings.push(msg);
        if (typeof callbacks.onWarning === 'function') callbacks.onWarning(msg);
        slideSurface.textContent = '';
        const box = el('div', {
          style: {
            width: slideWidth + 'px',
            height: slideHeight + 'px',
            boxSizing: 'border-box',
            padding: '40px',
            background: '#fff4f4',
            color: '#6f1d1b',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: '12px',
            fontFamily: 'system-ui, sans-serif',
          },
        });
        box.append(
          el('strong', { style: { fontSize: '24px' } }, `No se pudo renderizar la diapositiva ${curIdx + 1}`),
          el('p', { style: { margin: '0', fontSize: '16px' } }, String(err && err.message ? err.message : err))
        );
        slideSurface.appendChild(box);
      }

      if (notesPanel) {
        const noteText = notesMap.get(curIdx + 1) || '';
        notesPanel.textContent = noteText || uiText('Esta diapositiva no tiene notas del presentador.');
        notesPanel.classList.toggle('hidden', !showNotes);
      }
      if (thumbStrip) {
        let activeBtn = null;
        thumbStrip.querySelectorAll('.c2r-pptx-thumb').forEach((btn, i) => {
          const isAct = i === curIdx;
          btn.classList.toggle('active', isAct);
          if (isAct) activeBtn = btn;
        });
        if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
          try { activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }); } catch (_) {}
        }
        hydrateThumb(curIdx);
        pruneDistantThumbs();
      }
      applyScale();
      if (typeof callbacks.onStateChange === 'function') {
        callbacks.onStateChange({ slideIndex: curIdx, total: slideCount, hasNotes: !!notesMap.get(curIdx + 1) });
      }
    }

    function thumbDimensions() {
      const thumbW = isMobileMode ? 96 : 116;
      const aspect = Math.max(0.45, Math.min(2.4, slideWidth / Math.max(1, slideHeight)));
      const thumbH = Math.max(42, Math.min(110, Math.round(thumbW / aspect)));
      return { thumbW, thumbH };
    }

    function hydrateThumb(idx) {
      if (closed || !doc || !lib || idx < 0 || idx >= thumbRecords.length) return;
      const rec = thumbRecords[idx];
      if (!rec || rec.loaded) return;
      try {
        const res = lib.renderSlide(doc, idx, { mediaControls: false });
        mountSanitizedSvg(rec.stageBox, res && res.html);
        rec.loaded = true;
      } catch (_) {}
    }

    function pruneDistantThumbs() {
      if (slideCount <= 24) return;
      for (let i = 0; i < thumbRecords.length; i++) {
        const rec = thumbRecords[i];
        if (rec && rec.loaded && Math.abs(i - curIdx) > 10) {
          rec.stageBox.textContent = '';
          rec.loaded = false;
        }
      }
    }

    function buildThumbStrip() {
      if (!thumbStrip) return;
      if (thumbObs) { try { thumbObs.disconnect(); } catch (_) {} thumbObs = null; }
      if (thumbHydrateTimer) { clearTimeout(thumbHydrateTimer); thumbHydrateTimer = null; }
      thumbStrip.textContent = '';
      thumbRecords = [];
      const { thumbW, thumbH } = thumbDimensions();
      for (let i = 0; i < slideCount; i++) {
        const stageBox = el('span', {
          className: 'c2r-pptx-thumb-stage',
          style: { width: thumbW + 'px', height: thumbH + 'px' },
        });
        const numBadge = el('span', { className: 'c2r-pptx-thumb-num' }, String(i + 1));
        const b = el('button', {
          type: 'button',
          className: 'c2r-pptx-thumb' + (i === curIdx ? ' active' : ''),
          'data-slide-idx': String(i),
          title: `Ir a diapositiva ${i + 1}`,
          'aria-label': `Diapositiva ${i + 1}`,
        });
        b.append(stageBox, numBadge);
        b.onclick = () => { curIdx = i; renderActiveSlide(); };
        thumbStrip.appendChild(b);
        thumbRecords.push({ btn: b, stageBox, loaded: false });
      }
      if (typeof IntersectionObserver === 'function') {
        thumbObs = new IntersectionObserver((entries) => {
          entries.forEach((en) => {
            if (!en.isIntersecting) return;
            const idx = parseInt(en.target.getAttribute('data-slide-idx') || '-1', 10);
            if (idx >= 0) hydrateThumb(idx);
          });
        }, { root: thumbStrip, rootMargin: '160px', threshold: 0.01 });
        thumbRecords.forEach((rec) => thumbObs.observe(rec.btn));
      }
      thumbHydrateTimer = setTimeout(() => {
        thumbHydrateTimer = null;
        if (closed) return;
        const maxWarm = Math.min(thumbRecords.length, 8);
        for (let i = 0; i < maxWarm; i++) hydrateThumb(i);
      }, 60);
    }

    function isEncryptedPptError(err) {
      if (!err) return false;
      const code = String(err.code || '').toUpperCase();
      const msg = String(err.message || '');
      return code.includes('ENCRYPT') || code.includes('PASSWORD') || /encrypt|password/i.test(msg);
    }

    function mountParsedDocument() {
      if (closed || !host || !doc) return;
      slideCount = Array.isArray(doc.slides) ? doc.slides.length : 0;
      if (slideCount <= 0) {
        throw new Error(uiText('La presentación .ppt no contiene diapositivas.'));
      }
      slideWidth = Math.max(100, Number(doc.size && doc.size.width) || 960);
      slideHeight = Math.max(100, Number(doc.size && doc.size.height) || 540);
      meta.count = slideCount;
      meta.author = (doc.metadata && doc.metadata.author) || '';
      if (doc.metadata && doc.metadata.title) meta.title = doc.metadata.title;
      meta.details = `${slideCount} diapositivas · SVG offline (MS-PPT)`;

      notesMap = new Map();
      slideTextCache = [];
      for (let i = 0; i < slideCount; i++) {
        const sl = doc.slides[i];
        const nt = extractPptTextFramesText(sl && sl.notes);
        if (nt) notesMap.set(i + 1, nt);
        slideTextCache.push(extractPptShapesText(sl && sl.shapes));
      }

      if (Array.isArray(doc.diagnostics)) {
        for (let i = 0; i < doc.diagnostics.length && meta.warnings.length < 10; i++) {
          const d = doc.diagnostics[i];
          if (d && d.severity === 'error' && d.message) {
            const msg = String(d.message);
            if (!meta.warnings.includes(msg)) meta.warnings.push(msg);
          }
        }
      }

      layout = el('div', { className: 'c2r-pptx-v2-layout' });
      thumbStrip = el('div', { className: 'c2r-pptx-thumbs' });
      stage = el('div', { className: 'c2r-pptx-stage' });
      frameWrap = el('div', { className: 'c2r-pptx-frame-wrap' });
      slideSurface = el('div', {
        className: 'c2r-pptx-slide-surface',
        role: 'region',
        'aria-label': uiText('Diapositiva PowerPoint 97–2003 (solo lectura)'),
      });
      frameWrap.appendChild(slideSurface);
      stage.appendChild(frameWrap);
      notesPanel = el('div', { className: 'c2r-pptx-notes hidden' });

      layout.append(thumbStrip, stage, notesPanel);
      host.textContent = '';
      host.appendChild(layout);

      curIdx = 0;
      renderActiveSlide();
      buildThumbStrip();

      if (typeof ResizeObserver === 'function') {
        resizeObs = new ResizeObserver(() => applyScale());
        resizeObs.observe(stage);
      }
      const viewersMod = global.FiderViewers;
      if (viewersMod && viewersMod.attachSlidePan) viewersMod.attachSlidePan(stage);
      if (viewersMod && typeof viewersMod.attachSwipe === 'function') {
        unbindSwipe = viewersMod.attachSwipe(stage, () => {
          if (curIdx + 1 < slideCount) { curIdx++; renderActiveSlide(); return true; }
          return false;
        }, () => {
          if (curIdx > 0) { curIdx--; renderActiveSlide(); return true; }
          return false;
        });
      }
      if (viewersMod && typeof viewersMod.attachPinchZoom === 'function') {
        pinchCtrl = viewersMod.attachPinchZoom(stage, frameWrap, {
          mode: 'callback',
          minScale: 0.5,
          maxScale: 3.0,
          doubleTapScale: 1.8,
          getScale: () => zoomPct / 100,
          onCommit: (s, meta) => {
            zoomPct = Math.max(50, Math.min(300, Math.round(s * 100)));
            applyScale(meta && meta.anchor);
            if (typeof callbacks.onStateChange === 'function') {
              callbacks.onStateChange({ slideIndex: curIdx, total: slideCount, zoomPct });
            }
          },
        });
      }
    }

    function showPasswordPrompt(initialErrMsg) {
      return new Promise((resolve, reject) => {
        if (!host) { reject(new Error(initialErrMsg || uiText('Presentación protegida con contraseña.'))); return; }
        host.textContent = '';
        const box = el('div', { className: 'c2r-ppt-pw-box' });
        const title = el('strong', {}, uiText('Esta presentación .ppt está protegida con contraseña'));
        const msg = el('p', { className: 'muted-note' }, initialErrMsg || uiText('Ingresá la contraseña para abrirla en memoria (nunca se guarda ni se envía).'));
        const inp = el('input', { type: 'password', className: 'aero-input sm', placeholder: uiText('Contraseña del documento'), 'aria-label': uiText('Contraseña del documento') });
        const row = el('div', { className: 'c2r-ppt-pw-actions' });
        const btnOpen = el('button', { type: 'button', className: 'pill-btn blue sm' }, uiText('Desbloquear y ver'));
        const btnCancel = el('button', { type: 'button', className: 'pill-btn silver sm' }, uiText('Cancelar'));
        const errEl = el('p', { className: 'c2r-ppt-pw-err', role: 'alert' });
        row.append(btnOpen, btnCancel);
        box.append(title, msg, inp, row, errEl);
        host.appendChild(box);
        setTimeout(() => { try { inp.focus(); } catch (_) {} }, 20);

        const tryUnlock = () => {
          if (closed) return;
          const pw = inp.value;
          if (!pw) { errEl.textContent = uiText('Ingresá la contraseña.'); return; }
          try {
            doc = lib.parsePpt(rawBytes, { limits, password: pw });
            mountParsedDocument();
            resolve();
          } catch (err2) {
            errEl.textContent = err2 && err2.message ? String(err2.message) : uiText('Contraseña incorrecta.');
          }
        };
        btnOpen.onclick = tryUnlock;
        inp.onkeydown = (ev) => {
          if (ev.key === 'Enter') { ev.preventDefault(); tryUnlock(); }
        };
        btnCancel.onclick = () => {
          reject(new Error(uiText('Presentación protegida con contraseña cancelada por el usuario.')));
        };
      });
    }

    return {
      async open(input, hostEl, cbs) {
        closed = false;
        host = hostEl;
        callbacks = cbs || {};
        const platform = input.platform || 'desktop';
        const isMobile = platform === 'android' || (global.innerWidth && global.innerWidth <= 760);
        isMobileMode = isMobile;
        showThumbs = true;
        activeSearchQuery = '';
        meta.title = input.name || 'presentacion.ppt';
        meta.warnings = [];

        if (!global.FiderVendor || typeof global.FiderVendor.loadPptLegacy !== 'function') {
          throw new Error(uiText('Cargador @file-viewer/ppt no disponible.'));
        }
        lib = await global.FiderVendor.loadPptLegacy();
        if (closed) return;

        rawBytes = input.buffer instanceof Uint8Array
          ? input.buffer
          : (ArrayBuffer.isView(input.buffer) ? new Uint8Array(input.buffer.buffer, input.buffer.byteOffset, input.buffer.byteLength) : new Uint8Array(input.buffer));

        limits = isMobile
          ? {
              maxFileBytes: 96 * 1024 * 1024,
              maxStreamBytes: 96 * 1024 * 1024,
              maxRecords: 400000,
              maxDepth: 48,
              maxSlides: 1000,
              maxShapes: 60000,
              maxAssetBytes: 48 * 1024 * 1024,
              maxTextLength: 8 * 1024 * 1024,
            }
          : {
              maxFileBytes: 256 * 1024 * 1024,
              maxStreamBytes: 256 * 1024 * 1024,
              maxRecords: 1000000,
              maxDepth: 64,
              maxSlides: 5000,
              maxShapes: 200000,
              maxAssetBytes: 128 * 1024 * 1024,
              maxTextLength: 16 * 1024 * 1024,
            };

        try {
          doc = lib.parsePpt(rawBytes, { limits });
        } catch (err) {
          if (isEncryptedPptError(err)) {
            await showPasswordPrompt(uiText('Ingresá la contraseña para abrir esta presentación .ppt en memoria (nunca se guarda ni se envía).'));
            return;
          }
          throw err;
        }
        if (closed) return;
        mountParsedDocument();
      },
      goToSlide(idx) {
        if (closed || slideCount <= 0) return;
        curIdx = Math.max(0, Math.min(slideCount - 1, Number(idx) || 0));
        renderActiveSlide();
      },
      nextSlide() { if (curIdx + 1 < slideCount) { curIdx++; renderActiveSlide(); } },
      prevSlide() { if (curIdx > 0) { curIdx--; renderActiveSlide(); } },
      getSlideIndex() { return curIdx; },
      getSlideCount() { return slideCount; },
      setFitMode(mode) {
        fitMode = mode === 'width' ? 'width' : 'screen';
        applyScale();
      },
      getFitMode() { return fitMode; },
      setZoom(pct) {
        zoomPct = Math.max(50, Math.min(300, Number(pct) || 100));
        applyScale();
      },
      getZoom() { return zoomPct; },
      toggleNotes() {
        showNotes = !showNotes;
        if (notesPanel) {
          const noteText = notesMap.get(curIdx + 1) || '';
          notesPanel.textContent = noteText || uiText('Esta diapositiva no tiene notas del presentador.');
          notesPanel.classList.toggle('hidden', !showNotes);
        }
        return showNotes;
      },
      toggleThumbs() {
        showThumbs = !showThumbs;
        if (thumbStrip) thumbStrip.classList.toggle('hidden', !showThumbs);
        applyScale();
        return showThumbs;
      },
      isThumbsVisible() { return showThumbs; },
      getDimensions() { return { width: slideWidth, height: slideHeight }; },
      getActiveSlideInfo() {
        return {
          number: curIdx + 1,
          width: slideWidth,
          height: slideHeight,
          notes: notesMap.get(curIdx + 1) || '',
        };
      },
      mountPresentationSlide(targetEl) {
        if (closed || !doc || !lib || !targetEl) return null;
        targetEl.textContent = '';
        const availW = Math.max(200, (targetEl.clientWidth || global.innerWidth || 960) - 24);
        const availH = Math.max(160, (targetEl.clientHeight || global.innerHeight || 540) - 24);
        const scale = Math.max(0.15, Math.min(availW / Math.max(1, slideWidth), availH / Math.max(1, slideHeight)));
        const holder = el('div', {
          className: 'c2r-pptx-pres-host',
          style: { width: Math.round(slideWidth * scale) + 'px', height: Math.round(slideHeight * scale) + 'px' },
        });
        targetEl.appendChild(holder);
        try {
          const res = lib.renderSlide(doc, curIdx, { mediaControls: false });
          mountSanitizedSvg(holder, res && res.html);
        } catch (err) {
          holder.textContent = String(err && err.message ? err.message : err);
        }
        return {
          notes: notesMap.get(curIdx + 1) || '',
          dispose() { holder.textContent = ''; },
        };
      },
      disposePresentationSlide() {},
      getStage() { return stage; },
      metadata() { return Object.assign({}, meta); },
      search(query) {
        const q = String(query || '').trim();
        if (!q) {
          const had = !!activeSearchQuery;
          activeSearchQuery = '';
          if (had && slideSurface) clearDomHighlights(slideSurface);
          return { total: 0, matches: [], goToMatch() {} };
        }
        if (!doc || slideCount <= 0) return { total: 0, matches: [], goToMatch() {} };
        const qLow = q.toLowerCase();
        const matches = [];
        for (let i = 0; i < slideTextCache.length; i++) {
          const text = slideTextCache[i] || '';
          const low = text.toLowerCase();
          let pos = low.indexOf(qLow);
          while (pos >= 0 && matches.length < 200) {
            const start = Math.max(0, pos - 28);
            const end = Math.min(text.length, pos + q.length + 32);
            matches.push({
              slideIndex: i,
              slideNumber: i + 1,
              snippet: `Diap. ${i + 1}: ${text.slice(start, end).replace(/\s+/g, ' ').trim()}`,
            });
            pos = low.indexOf(qLow, pos + q.length);
          }
        }
        return {
          total: matches.length,
          matches,
          goToMatch(idx) {
            const m = matches[idx];
            if (!m) return;
            activeSearchQuery = q;
            curIdx = m.slideIndex;
            renderActiveSlide();
          },
        };
      },
      currentPosition() {
        return { slideIndex: curIdx, zoomPct, fitMode };
      },
      restorePosition(pos) {
        if (!pos) return;
        if (pos.fitMode === 'width' || pos.fitMode === 'screen') fitMode = pos.fitMode;
        if (pos.zoomPct) zoomPct = Math.max(50, Math.min(300, Number(pos.zoomPct) || 100));
        if (Number.isFinite(Number(pos.slideIndex))) curIdx = Math.max(0, Math.min(slideCount - 1, Number(pos.slideIndex)));
        renderActiveSlide();
      },
      close() {
        closed = true;
        if (thumbHydrateTimer) { clearTimeout(thumbHydrateTimer); thumbHydrateTimer = null; }
        if (thumbObs) { try { thumbObs.disconnect(); } catch (_) {} thumbObs = null; }
        thumbRecords = [];
        if (unbindSwipe) { try { unbindSwipe(); } catch (_) {} unbindSwipe = null; }
        if (pinchCtrl) { try { pinchCtrl.destroy(); } catch (_) {} pinchCtrl = null; }
        if (resizeObs) { try { resizeObs.disconnect(); } catch (_) {} resizeObs = null; }
        if (layout) { layout.remove(); layout = null; }
        notesMap.clear();
        slideTextCache = [];
        doc = null;
        rawBytes = null;
        slideCount = 0;
        host = null;
      },
    };
  }

  // ============================================================================
  // 3. Lector XLSX (@office-kit/xlsx 0.28.1 + grilla virtualizada 2D propia;
  //    fallback perezoso SheetJS CE 0.20.3 SOLO para .xls/.xlsb/.ods/.fods)
  // ============================================================================
  function buildSheetModelFromOfficeKit(wsRef, styles, date1904, kit, platform, warnings) {
    const ws = wsRef.sheet;
    const isAndroid = platform === 'android';
    const maxAllowedRows = isAndroid ? 50000 : 200000;
    const maxAllowedCols = 1000;
    let truncatedRows = false;
    let truncatedCols = false;
    let maxRow = 0;
    let maxCol = 0;
    const rowsMap = new Map();

    if (ws.rows && ws.rows.forEach) {
      ws.rows.forEach((rowCells, rIdx) => {
        if (!rowCells || !rowCells.forEach) return;
        if (rIdx > maxAllowedRows) { truncatedRows = true; return; }
        rowCells.forEach((cell, cIdx) => {
          if (cIdx > maxAllowedCols) { truncatedCols = true; return; }
          const v = cell.value;
          let formula = '';
          let rawVal = '';
          if (v && typeof v === 'object' && v.kind === 'formula') {
            formula = v.formula || '';
            rawVal = v.cachedValue !== undefined ? v.cachedValue : '';
          } else if (v && typeof v === 'object' && v.kind === 'rich-text') {
            rawVal = kit.cellValueAsString ? kit.cellValueAsString(v) : '';
          } else if (v && typeof v === 'object' && v.kind === 'error') {
            rawVal = v.code || '#ERR';
          } else {
            rawVal = v !== null && v !== undefined ? v : '';
          }

          let fmtCode = '';
          let styleCss = null;
          if (cell.styleId && styles && styles.cellXfs && styles.cellXfs[cell.styleId]) {
            const xf = styles.cellXfs[cell.styleId];
            if (xf.numFmtId) {
              fmtCode = (styles.numFmts && styles.numFmts.get && styles.numFmts.get(xf.numFmtId)) ||
                (kit.builtinFormatCode ? kit.builtinFormatCode(xf.numFmtId) : '') || '';
            }
            const css = {};
            const font = xf.fontId != null && styles.fonts ? styles.fonts[xf.fontId] : null;
            if (font) {
              if (font.bold) css.fontWeight = '700';
              if (font.italic) css.fontStyle = 'italic';
              if (font.strike) css.textDecoration = 'line-through';
              else if (font.underline && font.underline !== 'none') css.textDecoration = 'underline';
              if (font.size) css.fontSize = Math.max(9, Math.min(28, Number(font.size))) + 'pt';
              const fc = parseXlsxColorToCss(font.color, kit.colorToHex);
              if (fc) css.color = fc;
            }
            const fill = xf.fillId != null && styles.fills ? styles.fills[xf.fillId] : null;
            if (fill && fill.kind === 'pattern' && fill.patternType === 'solid') {
              const bg = parseXlsxColorToCss(fill.fgColor, kit.colorToHex);
              if (bg) css.backgroundColor = bg;
            }
            const al = xf.alignment;
            if (al) {
              if (al.horizontal && ['left', 'center', 'right'].includes(al.horizontal)) css.justifyContent = al.horizontal === 'center' ? 'center' : (al.horizontal === 'right' ? 'flex-end' : 'flex-start');
              if (al.vertical && ['top', 'center', 'bottom'].includes(al.vertical)) css.alignItems = al.vertical === 'center' ? 'center' : (al.vertical === 'bottom' ? 'flex-end' : 'flex-start');
              if (al.wrapText) css.whiteSpace = 'normal';
            }
            const bd = xf.borderId != null && styles.borders ? styles.borders[xf.borderId] : null;
            if (bd) {
              if (bd.top && bd.top.style) css.borderTop = '1px solid ' + (parseXlsxColorToCss(bd.top.color, kit.colorToHex) || '#6c8aa6');
              if (bd.bottom && bd.bottom.style) css.borderBottom = '1px solid ' + (parseXlsxColorToCss(bd.bottom.color, kit.colorToHex) || '#6c8aa6');
              if (bd.left && bd.left.style) css.borderLeft = '1px solid ' + (parseXlsxColorToCss(bd.left.color, kit.colorToHex) || '#6c8aa6');
              if (bd.right && bd.right.style) css.borderRight = '1px solid ' + (parseXlsxColorToCss(bd.right.color, kit.colorToHex) || '#6c8aa6');
            }
            if (Object.keys(css).length) styleCss = css;
          }

          const isDateHint = (kit.isDateFormat && fmtCode) ? !!kit.isDateFormat(fmtCode) : false;
          const display = formatNumberBasic(rawVal, fmtCode, date1904, isDateHint);
          if (display === '' && !formula && !styleCss) return;
          if (rIdx > maxRow) maxRow = rIdx;
          if (cIdx > maxCol) maxCol = cIdx;
          if (!rowsMap.has(rIdx - 1)) rowsMap.set(rIdx - 1, new Map());
          rowsMap.get(rIdx - 1).set(cIdx - 1, {
            display,
            raw: rawVal,
            formula,
            css: styleCss,
          });
        });
      });
    }
    if ((truncatedRows || truncatedCols) && Array.isArray(warnings)) {
      warnings.push(`La hoja «${ws.title || uiText('Hoja')}${uiText("» excede los límites seguros de vista previa y se truncó a ")}${maxAllowedRows} filas × ${maxAllowedCols} columnas.`);
    }

    const colWidths = new Array(maxCol).fill(108);
    if (ws.columnDimensions && ws.columnDimensions.forEach) {
      ws.columnDimensions.forEach((dim) => {
        if (!dim || !dim.width) return;
        const px = Math.max(48, Math.min(360, Math.round(dim.width * 7.8 + 12)));
        for (let c = (dim.min || 1) - 1; c <= Math.min(maxCol - 1, (dim.max || dim.min || 1) - 1); c++) {
          if (c >= 0) colWidths[c] = px;
        }
      });
    }
    const rowHeights = new Array(maxRow).fill(28);
    if (ws.rowDimensions && ws.rowDimensions.forEach) {
      ws.rowDimensions.forEach((dim, rIdx) => {
        if (dim && dim.height && rIdx >= 1 && rIdx <= maxRow) {
          rowHeights[rIdx - 1] = Math.max(20, Math.min(180, Math.round(dim.height * 1.33 + 6)));
        }
      });
    }

    const merges = [];
    const mergedCover = new Set();
    const mergedSpanMap = new Map();
    if (Array.isArray(ws.mergedCells)) {
      ws.mergedCells.forEach((rng) => {
        const r1 = (rng.minRow || 1) - 1;
        const c1 = (rng.minCol || 1) - 1;
        const r2 = (rng.maxRow || rng.minRow || 1) - 1;
        const c2 = (rng.maxCol || rng.minCol || 1) - 1;
        merges.push({ r1, c1, r2, c2 });
        mergedSpanMap.set(`${r1},${c1}`, { r2, c2 });
        for (let r = r1; r <= r2; r++) {
          for (let c = c1; c <= c2; c++) {
            if (r !== r1 || c !== c1) mergedCover.add(`${r},${c}`);
          }
        }
      });
    }

    let frozenRows = 0;
    let frozenCols = 0;
    if (Array.isArray(ws.views) && ws.views[0] && ws.views[0].pane && String(ws.views[0].pane.state || '').startsWith('frozen')) {
      frozenRows = Math.max(0, Math.min(maxRow, Number(ws.views[0].pane.ySplit) || 0));
      frozenCols = Math.max(0, Math.min(maxCol, Number(ws.views[0].pane.xSplit) || 0));
    }

    return {
      title: ws.title || uiText('Hoja'),
      totalRows: maxRow,
      totalCols: maxCol,
      rowsMap,
      colWidths,
      rowHeights,
      merges,
      mergedCover,
      mergedSpanMap,
      frozenRows,
      frozenCols,
    };
  }

  function buildSheetModelFromSheetJS(title, ws, XLSX, platform, warnings) {
    const ref = ws['!ref'];
    if (!ref) {
      return { title, totalRows: 0, totalCols: 0, rowsMap: new Map(), colWidths: [], rowHeights: [], merges: [], mergedCover: new Set(), mergedSpanMap: new Map(), frozenRows: 0, frozenCols: 0 };
    }
    const isAndroid = platform === 'android';
    const maxAllowedRows = isAndroid ? 50000 : 200000;
    const maxAllowedCols = 1000;
    const range = XLSX.utils.decode_range(ref);
    const rawRows = Math.max(0, range.e.r - range.s.r + 1);
    const rawCols = Math.max(0, range.e.c - range.s.c + 1);
    const endR = Math.min(range.e.r, range.s.r + maxAllowedRows - 1);
    const endC = Math.min(range.e.c, range.s.c + maxAllowedCols - 1);
    if ((rawRows > maxAllowedRows || rawCols > maxAllowedCols) && Array.isArray(warnings)) {
      warnings.push(`La hoja «${title}» (${rawRows}×${rawCols}${uiText(") se truncó a ")}${maxAllowedRows} filas × ${maxAllowedCols}${uiText(" columnas por límite de memoria.")}`);
    }
    let maxRow = 0;
    let maxCol = 0;
    const rowsMap = new Map();
    for (let r = range.s.r; r <= endR; r++) {
      for (let c = range.s.c; c <= endC; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr];
        if (!cell) continue;
        const display = cell.w !== undefined ? String(cell.w) : (cell.v !== undefined ? String(cell.v) : '');
        const formula = cell.f || '';
        if (display === '' && !formula) continue;
        const lr = r - range.s.r;
        const lc = c - range.s.c;
        if (lr + 1 > maxRow) maxRow = lr + 1;
        if (lc + 1 > maxCol) maxCol = lc + 1;
        if (!rowsMap.has(lr)) rowsMap.set(lr, new Map());
        rowsMap.get(lr).set(lc, {
          display,
          raw: cell.v !== undefined ? cell.v : '',
          formula,
          css: null,
        });
      }
    }
    const totalRows = maxRow;
    const totalCols = maxCol;
    const colWidths = new Array(totalCols).fill(108);
    if (Array.isArray(ws['!cols'])) {
      ws['!cols'].forEach((col, idx) => {
        if (idx < totalCols && col && col.wch) colWidths[idx] = Math.max(48, Math.min(360, Math.round(col.wch * 7.8 + 12)));
      });
    }
    const rowHeights = new Array(totalRows).fill(28);
    const merges = [];
    const mergedCover = new Set();
    const mergedSpanMap = new Map();
    if (Array.isArray(ws['!merges'])) {
      ws['!merges'].forEach((m) => {
        const r1 = m.s.r - range.s.r;
        const c1 = m.s.c - range.s.c;
        const r2 = m.e.r - range.s.r;
        const c2 = m.e.c - range.s.c;
        merges.push({ r1, c1, r2, c2 });
        mergedSpanMap.set(`${r1},${c1}`, { r2, c2 });
        for (let r = r1; r <= r2; r++) {
          for (let c = c1; c <= c2; c++) {
            if (r !== r1 || c !== c1) mergedCover.add(`${r},${c}`);
          }
        }
      });
    }
    return {
      title,
      totalRows,
      totalCols,
      rowsMap,
      colWidths,
      rowHeights,
      merges,
      mergedCover,
      mergedSpanMap,
      frozenRows: 0,
      frozenCols: 0,
    };
  }

  function buildOffsets(sizes) {
    const out = new Array(sizes.length + 1);
    out[0] = 0;
    for (let i = 0; i < sizes.length; i++) out[i + 1] = out[i] + sizes[i];
    return out;
  }

  function createSpreadsheetReader() {
    let closed = false;
    let host = null;
    let sheets = [];
    let activeSheetIdx = 0;
    let rowOffsets = [0];
    let colOffsets = [0];
    let rowOrder = null; // null o array de índices visuales (sort/filter sin mutar datos)
    let filterText = '';
    let sortCol = -1;
    let sortDir = 'asc';
    let frozenOverride = null;

    let wrap = null;
    let formulaBar = null;
    let sheetBar = null;
    let viewport = null;
    let canvasEl = null;
    let colHeaderLayer = null;
    let rowHeaderLayer = null;
    let frozenTopLayer = null;
    let frozenLeftLayer = null;
    let cornerBox = null;
    let rafId = 0;
    let selectedCell = null;
    let lastRenderedCount = 0;

    let meta = {
      format: 'xlsx',
      engine: 'office-kit/xlsx',
      engineVersion: '0.28.1',
      title: '',
      author: '',
      unitLabel: 'hojas',
      count: 0,
      details: '',
      warnings: [],
    };

    const ROW_HDR_W = 48;
    const COL_HDR_H = 26;

    function activeSheet() { return sheets[activeSheetIdx] || null; }

    function effectiveFrozen() {
      const sh = activeSheet();
      if (!sh) return { rows: 0, cols: 0 };
      const fr = frozenOverride !== null ? frozenOverride : sh.frozenRows;
      return { rows: Math.min(sh.totalRows, Math.max(0, fr)), cols: Math.min(sh.totalCols, Math.max(0, sh.frozenCols)) };
    }

    function computeRowOrder() {
      const sh = activeSheet();
      if (!sh) { rowOrder = null; return; }
      const f = filterText.trim().toLowerCase();
      if (!f && sortCol < 0) {
        rowOrder = null;
        return;
      }
      const fr = effectiveFrozen().rows;
      const head = [];
      for (let r = 0; r < fr; r++) head.push(r);
      const body = [];
      for (let r = fr; r < sh.totalRows; r++) {
        if (f) {
          const rm = sh.rowsMap.get(r);
          let hit = false;
          if (rm) {
            rm.forEach((cell) => { if (!hit && String(cell.display || '').toLowerCase().includes(f)) hit = true; });
          }
          if (!hit) continue;
        }
        body.push(r);
      }
      if (sortCol >= 0) {
        body.sort((a, b) => {
          const ca = (sh.rowsMap.get(a) && sh.rowsMap.get(a).get(sortCol)) || null;
          const cb = (sh.rowsMap.get(b) && sh.rowsMap.get(b).get(sortCol)) || null;
          const va = ca ? ca.display : '';
          const vb = cb ? cb.display : '';
          if (VC && typeof VC.compareCellValues === 'function') return VC.compareCellValues(va, vb, sortDir);
          return sortDir === 'asc' ? String(va).localeCompare(String(vb)) : String(vb).localeCompare(String(va));
        });
      }
      rowOrder = (f && body.length === 0) ? [] : head.concat(body);
    }

    function renderCellNode(sh, srcR, c, x, y, w, h, isFrozen, isReordered) {
      if (!isReordered && sh.mergedCover.has(`${srcR},${c}`)) return null;
      if (isReordered && sh.mergedCover.has(`${srcR},${c}`)) {
        // Solo ocultar celdas cubiertas por una combinación horizontal de la misma fila.
        let sameRowCover = false;
        for (let i = 0; i < sh.merges.length; i++) {
          const mg = sh.merges[i];
          if (mg.r1 === srcR && mg.r2 === srcR && c > mg.c1 && c <= mg.c2) { sameRowCover = true; break; }
        }
        if (sameRowCover) return null;
      }
      const span = sh.mergedSpanMap.get(`${srcR},${c}`);
      let cw = w;
      let ch = h;
      if (span) {
        cw = colOffsets[Math.min(sh.totalCols, span.c2 + 1)] - colOffsets[c];
        if (!isReordered && span.r2 > srcR) {
          ch = rowOffsets[Math.min(sh.totalRows, span.r2 + 1)] - rowOffsets[srcR];
        }
      }
      const cell = sh.rowsMap.get(srcR) && sh.rowsMap.get(srcR).get(c);
      const node = el('div', {
        className: 'c2r-xcell' + (isFrozen ? ' is-frozen' : '') + (selectedCell && selectedCell.r === srcR && selectedCell.c === c ? ' is-selected' : ''),
        role: 'gridcell',
        style: {
          left: x + 'px',
          top: y + 'px',
          width: cw + 'px',
          height: ch + 'px',
        },
        title: cell && cell.formula ? `=${cell.formula}` : (cell ? String(cell.display) : ''),
      }, cell ? cell.display : '');
      if (cell && cell.css) {
        const css = cell.css;
        if (css.backgroundColor) node.style.backgroundColor = css.backgroundColor;
        if (css.color) node.style.color = css.color;
        if (css.fontWeight) node.style.fontWeight = css.fontWeight;
        if (css.fontStyle) node.style.fontStyle = css.fontStyle;
        if (css.fontSize) node.style.fontSize = css.fontSize;
        if (css.textDecoration) node.style.textDecoration = css.textDecoration;
        if (css.justifyContent) node.style.justifyContent = css.justifyContent;
        if (css.alignItems) node.style.alignItems = css.alignItems;
        if (css.whiteSpace) node.style.whiteSpace = css.whiteSpace;
        if (css.borderTop) node.style.borderTop = css.borderTop;
        if (css.borderBottom) node.style.borderBottom = css.borderBottom;
        if (css.borderLeft) node.style.borderLeft = css.borderLeft;
        if (css.borderRight) node.style.borderRight = css.borderRight;
      }
      node.onclick = () => {
        selectedCell = { r: srcR, c };
        const ref = colIndexToLetter(c) + (srcR + 1);
        const val = cell ? String(cell.display) : '';
        if (formulaBar) {
          formulaBar.textContent = cell && cell.formula
            ? `${ref}  |  fx =${cell.formula}  →  ${val}`
            : `${ref}  |  ${val || uiText('(vacía)')}`;
        }
        paintViewport();
      };
      return node;
    }

    function paintViewport() {
      if (closed || !viewport || !canvasEl) return;
      const sh = activeSheet();
      const isReordered = rowOrder !== null;
      const visRows = isReordered ? rowOrder.length : (sh ? sh.totalRows : 0);
      if (!sh || sh.totalRows === 0 || sh.totalCols === 0 || visRows === 0) {
        canvasEl.textContent = '';
        colHeaderLayer.textContent = '';
        rowHeaderLayer.textContent = '';
        frozenTopLayer.textContent = '';
        frozenLeftLayer.textContent = '';
        canvasEl.style.width = '100%';
        canvasEl.style.height = '120px';
        canvasEl.setAttribute('data-rendered-cells', '0');
        canvasEl.setAttribute('data-total-rows', String(visRows));
        canvasEl.setAttribute('data-total-cols', String(sh ? sh.totalCols : 0));
        const emptyMsg = (!sh || sh.totalRows === 0 || sh.totalCols === 0)
          ? uiText('Hoja vacía.')
          : uiText('Ninguna fila coincide con el filtro.');
        canvasEl.appendChild(el('div', { className: 'muted-note', style: { padding: '40px 16px 16px 60px' } }, emptyMsg));
        lastRenderedCount = 0;
        return;
      }
      const { rows: fRows, cols: fCols } = effectiveFrozen();
      const effHeights = isReordered ? rowOrder.map((r) => sh.rowHeights[r] || 28) : sh.rowHeights;
      const effRowOff = isReordered ? buildOffsets(effHeights) : rowOffsets;
      const totalH = effRowOff[visRows] + COL_HDR_H;
      const totalW = colOffsets[sh.totalCols] + ROW_HDR_W;

      canvasEl.style.width = totalW + 'px';
      canvasEl.style.height = totalH + 'px';

      const st = viewport.scrollTop;
      const sl = viewport.scrollLeft;
      const vw = Math.max(120, viewport.clientWidth - ROW_HDR_W);
      const vh = Math.max(120, viewport.clientHeight - COL_HDR_H);

      const win = computeGridWindow({
        rowOffsets: effRowOff,
        colOffsets,
        totalRows: visRows,
        totalCols: sh.totalCols,
        frozenRows: fRows,
        frozenCols: fCols,
        scrollTop: st,
        scrollLeft: sl,
        viewportHeight: vh,
        viewportWidth: vw,
        rowOverscan: 6,
        colOverscan: 3,
      });

      const frag = document.createDocumentFragment();
      let cellCount = 0;

      // Celdas del cuerpo (scrollable)
      for (let vr = win.startRow; vr <= win.endRow; vr++) {
        const srcR = isReordered ? rowOrder[vr] : vr;
        const y = COL_HDR_H + effRowOff[vr];
        const h = effHeights[vr] || 28;
        for (let c = win.startCol; c <= win.endCol; c++) {
          const n = renderCellNode(sh, srcR, c, ROW_HDR_W + colOffsets[c], y, sh.colWidths[c], h, false, isReordered);
          if (n) { frag.appendChild(n); cellCount++; }
        }
      }
      canvasEl.textContent = '';
      canvasEl.appendChild(frag);

      // Cabeceras de columna (sticky arriba; incluye columnas congeladas a z-index superior)
      function makeColHdr(c, leftPx, isFrozenCol) {
        const lbl = colIndexToLetter(c) + (sortCol === c ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');
        const ch = el('button', {
          type: 'button',
          className: 'c2r-xcol-hdr' + (isFrozenCol ? ' is-frozen' : ''),
          style: {
            left: leftPx + 'px',
            width: sh.colWidths[c] + 'px',
            height: COL_HDR_H + 'px',
            zIndex: isFrozenCol ? '8' : '1',
          },
          title: `${uiText("Ordenar visualmente por columna ")}${colIndexToLetter(c)}`,
        }, lbl);
        ch.onclick = () => {
          if (sortCol === c) {
            sortDir = sortDir === 'asc' ? 'desc' : 'asc';
          } else {
            sortCol = c;
            sortDir = 'asc';
          }
          computeRowOrder();
          paintViewport();
        };
        return ch;
      }
      colHeaderLayer.textContent = '';
      colHeaderLayer.style.top = st + 'px';
      colHeaderLayer.style.left = ROW_HDR_W + 'px';
      colHeaderLayer.style.width = colOffsets[sh.totalCols] + 'px';
      for (let c = 0; c < fCols; c++) {
        colHeaderLayer.appendChild(makeColHdr(c, sl + colOffsets[c], true));
      }
      for (let c = win.startCol; c <= win.endCol; c++) {
        colHeaderLayer.appendChild(makeColHdr(c, colOffsets[c], false));
      }

      // Cabeceras de fila (sticky izquierda)
      rowHeaderLayer.textContent = '';
      rowHeaderLayer.style.left = sl + 'px';
      rowHeaderLayer.style.top = COL_HDR_H + 'px';
      rowHeaderLayer.style.height = effRowOff[visRows] + 'px';
      for (let vr = win.startRow; vr <= win.endRow; vr++) {
        const srcR = isReordered ? rowOrder[vr] : vr;
        const rh = el('div', {
          className: 'c2r-xrow-hdr',
          style: { top: effRowOff[vr] + 'px', width: ROW_HDR_W + 'px', height: (effHeights[vr] || 28) + 'px' },
        }, String(srcR + 1));
        rowHeaderLayer.appendChild(rh);
      }

      // Paneles congelados (filas superiores)
      frozenTopLayer.textContent = '';
      const fTopH = fRows > 0 ? effRowOff[fRows] : 0;
      frozenTopLayer.style.top = (st + COL_HDR_H) + 'px';
      frozenTopLayer.style.height = fTopH + 'px';
      frozenTopLayer.style.width = totalW + 'px';
      if (fRows > 0) {
        for (let vr = 0; vr < fRows; vr++) {
          const srcR = isReordered ? rowOrder[vr] : vr;
          const y = effRowOff[vr];
          const h = effHeights[vr] || 28;
          frozenTopLayer.appendChild(el('div', {
            className: 'c2r-xrow-hdr is-frozen',
            style: { left: sl + 'px', top: y + 'px', width: ROW_HDR_W + 'px', height: h + 'px', zIndex: '4' },
          }, String(srcR + 1)));
          for (let c = 0; c < fCols; c++) {
            const fn = renderCellNode(sh, srcR, c, sl + ROW_HDR_W + colOffsets[c], y, sh.colWidths[c], h, true, isReordered);
            if (fn) { fn.style.zIndex = '5'; frozenTopLayer.appendChild(fn); cellCount++; }
          }
          for (let c = win.startCol; c <= win.endCol; c++) {
            const fn = renderCellNode(sh, srcR, c, ROW_HDR_W + colOffsets[c], y, sh.colWidths[c], h, true, isReordered);
            if (fn) { frozenTopLayer.appendChild(fn); cellCount++; }
          }
        }
      }

      // Paneles congelados (columnas izquierdas; cabeceras viven en colHeaderLayer)
      frozenLeftLayer.textContent = '';
      const fLeftW = fCols > 0 ? colOffsets[fCols] : 0;
      frozenLeftLayer.style.left = (sl + ROW_HDR_W) + 'px';
      frozenLeftLayer.style.top = COL_HDR_H + 'px';
      frozenLeftLayer.style.width = fLeftW + 'px';
      frozenLeftLayer.style.height = effRowOff[visRows] + 'px';
      if (fCols > 0) {
        for (let c = 0; c < fCols; c++) {
          for (let vr = win.startRow; vr <= win.endRow; vr++) {
            const srcR = isReordered ? rowOrder[vr] : vr;
            const fn = renderCellNode(sh, srcR, c, colOffsets[c], effRowOff[vr], sh.colWidths[c], effHeights[vr] || 28, true, isReordered);
            if (fn) { frozenLeftLayer.appendChild(fn); cellCount++; }
          }
        }
      }

      cornerBox.style.left = sl + 'px';
      cornerBox.style.top = st + 'px';
      lastRenderedCount = cellCount;
      canvasEl.setAttribute('data-rendered-cells', String(cellCount));
      canvasEl.setAttribute('data-total-rows', String(visRows));
      canvasEl.setAttribute('data-total-cols', String(sh.totalCols));
    }

    function schedulePaint() {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        paintViewport();
      });
    }

    function selectSheet(idx) {
      activeSheetIdx = Math.max(0, Math.min(sheets.length - 1, idx));
      const sh = activeSheet();
      rowOffsets = sh ? buildOffsets(sh.rowHeights) : [0];
      colOffsets = sh ? buildOffsets(sh.colWidths) : [0];
      rowOrder = null;
      sortCol = -1;
      sortDir = 'asc';
      frozenOverride = null;
      if (viewport) { viewport.scrollTop = 0; viewport.scrollLeft = 0; }
      if (sheetBar) {
        sheetBar.querySelectorAll('.c2r-xsheet-tab').forEach((b, i) => b.classList.toggle('active', i === activeSheetIdx));
      }
      computeRowOrder();
      paintViewport();
    }

    return {
      async open(input, hostEl) {
        closed = false;
        host = hostEl;
        const ext = String(input.ext || '').toLowerCase();
        const platform = input.platform || 'desktop';
        meta.format = ext ? ext.slice(1) : 'xlsx';
        meta.title = input.name || 'hoja.xlsx';
        meta.warnings = [];

        const isLegacyFormat = ['.xls', '.xlsb', '.ods', '.fods'].includes(ext);
        const isZipBased = ['.xlsx', '.xlsm', '.ods', '.fods'].includes(ext);
        let zipInfo = null;
        if (isZipBased) zipInfo = checkZipSafety(input.buffer, platform);

        let usedFallback = false;
        if (!isLegacyFormat && global.FiderVendor && typeof global.FiderVendor.loadOfficeKitXlsx === 'function') {
          try {
            const kit = await global.FiderVendor.loadOfficeKitXlsx();
            if (closed) return;
            const limits = ZG ? ZG.defaultLimits(platform) : { maxTotalUncompressedBytes: 256 * 1024 * 1024 };
            const wb = await kit.loadWorkbook(kit.fromArrayBuffer(input.buffer), {
              decompressionLimits: {
                maxTotalUncompressedBytes: limits.maxTotalUncompressedBytes,
                maxSingleEntryBytes: limits.maxSingleEntryBytes || (96 * 1024 * 1024),
              },
              contentLimits: {
                maxCells: platform === 'android' ? 350000 : 1200000,
                maxRows: platform === 'android' ? 40000 : 150000,
              },
            });
            if (closed) return;
            meta.engine = '@office-kit/xlsx';
            meta.engineVersion = kit.version || '0.28.1';
            meta.author = (wb.properties && wb.properties.creator) || '';
            sheets = (wb.sheets || [])
              .filter((sr) => sr.kind === 'worksheet')
              .map((sr) => buildSheetModelFromOfficeKit(sr, wb.styles, !!wb.date1904, kit, platform, meta.warnings));
          } catch (err) {
            usedFallback = true;
            meta.warnings.push(`${uiText("@office-kit/xlsx no pudo abrir este archivo (")}${err && err.message || err}${uiText("); se abrió con SheetJS CE (Apache-2.0) sin estilos avanzados.")}`);
          }
        } else {
          usedFallback = true;
        }

        if (usedFallback) {
          if (!global.FiderVendor || typeof global.FiderVendor.loadSheetJS !== 'function') {
            throw new Error(uiText('SheetJS CE no disponible para este formato.'));
          }
          const XLSX = await global.FiderVendor.loadSheetJS();
          if (closed) return;
          meta.engine = 'SheetJS CE';
          meta.engineVersion = '';
          const wb = XLSX.read(input.buffer, { type: 'array' });
          meta.engineVersion = XLSX.version || '0.20.3';
          sheets = (wb.SheetNames || []).map((name) => buildSheetModelFromSheetJS(name, wb.Sheets[name] || {}, XLSX, platform, meta.warnings));
        }

        if (!sheets.length) throw new Error(uiText('El libro no contiene hojas legibles.'));
        meta.count = sheets.length;
        const first = sheets[0];
        meta.details = `${sheets.length} hoja${sheets.length === 1 ? '' : 's'} · ${first.totalRows}×${first.totalCols}${uiText(" en «")}${first.title}»` +
          (zipInfo ? ` · grilla virtualizada 2D` : ' · grilla virtualizada 2D');

        wrap = el('div', { className: 'c2r-xlsx-shell' });
        formulaBar = el('div', { className: 'c2r-xformula-bar' }, uiText('Elegí una celda para ver su valor o fórmula.'));
        sheetBar = el('div', { className: 'c2r-xsheet-bar', role: 'tablist' });
        sheets.forEach((sh, i) => {
          const tab = el('button', {
            type: 'button',
            className: 'c2r-xsheet-tab' + (i === 0 ? ' active' : ''),
            role: 'tab',
          }, `${sh.title} (${sh.totalRows})`);
          tab.onclick = () => selectSheet(i);
          sheetBar.appendChild(tab);
        });

        viewport = el('div', { className: 'c2r-xviewport', role: 'grid', tabindex: '0' });
        canvasEl = el('div', { className: 'c2r-xcanvas' });
        colHeaderLayer = el('div', { className: 'c2r-xcol-layer' });
        rowHeaderLayer = el('div', { className: 'c2r-xrow-layer' });
        frozenTopLayer = el('div', { className: 'c2r-xfrozen-top' });
        frozenLeftLayer = el('div', { className: 'c2r-xfrozen-left' });
        cornerBox = el('div', { className: 'c2r-xcorner', style: { width: ROW_HDR_W + 'px', height: COL_HDR_H + 'px' } }, '');

        viewport.append(canvasEl, colHeaderLayer, rowHeaderLayer, frozenTopLayer, frozenLeftLayer, cornerBox);
        viewport.addEventListener('scroll', schedulePaint, { passive: true });

        wrap.append(formulaBar, viewport, sheetBar);
        host.textContent = '';
        host.appendChild(wrap);

        selectSheet(0);
      },
      setFilter(text) {
        filterText = String(text || '');
        computeRowOrder();
        if (viewport) viewport.scrollTop = 0;
        paintViewport();
      },
      toggleFreezeRow1() {
        const cur = effectiveFrozen().rows;
        frozenOverride = cur > 0 ? 0 : 1;
        computeRowOrder();
        paintViewport();
        return frozenOverride > 0;
      },
      getRenderedCellCount() { return lastRenderedCount; },
      metadata() { return Object.assign({}, meta); },
      search(query) {
        const q = String(query || '').trim().toLowerCase();
        const sh = activeSheet();
        if (!q || !sh) return { total: 0, matches: [], goToMatch() {} };
        const matches = [];
        sh.rowsMap.forEach((rm, r) => {
          rm.forEach((cell, c) => {
            if (matches.length >= 200) return;
            if (String(cell.display || '').toLowerCase().includes(q) || (cell.formula && cell.formula.toLowerCase().includes(q))) {
              matches.push({ r, c, ref: colIndexToLetter(c) + (r + 1), snippet: `${colIndexToLetter(c)}${r + 1}: ${cell.display}` });
            }
          });
        });
        matches.sort((a, b) => a.r - b.r || a.c - b.c);
        return {
          total: matches.length,
          matches,
          goToMatch(idx) {
            const m = matches[idx];
            if (!m || !viewport) return;
            selectedCell = { r: m.r, c: m.c };
            let targetVr = m.r;
            let effOff = rowOffsets;
            if (rowOrder !== null) {
              targetVr = rowOrder.indexOf(m.r);
              if (targetVr < 0) {
                filterText = '';
                computeRowOrder();
                targetVr = rowOrder !== null ? rowOrder.indexOf(m.r) : m.r;
              }
              if (rowOrder !== null) {
                effOff = buildOffsets(rowOrder.map((r) => sh.rowHeights[r] || 28));
              }
            }
            viewport.scrollTop = Math.max(0, effOff[Math.max(0, targetVr)] - 80);
            viewport.scrollLeft = Math.max(0, colOffsets[m.c] - 80);
            const cell = sh.rowsMap.get(m.r) && sh.rowsMap.get(m.r).get(m.c);
            if (formulaBar && cell) {
              formulaBar.textContent = cell.formula
                ? `${m.ref}  |  fx =${cell.formula}  →  ${cell.display}`
                : `${m.ref}  |  ${cell.display}`;
            }
            paintViewport();
          },
        };
      },
      currentPosition() {
        return {
          sheetIndex: activeSheetIdx,
          scrollTop: viewport ? viewport.scrollTop : 0,
          scrollLeft: viewport ? viewport.scrollLeft : 0,
        };
      },
      restorePosition(pos) {
        if (!pos) return;
        if (Number.isFinite(Number(pos.sheetIndex))) selectSheet(Number(pos.sheetIndex));
        if (viewport) {
          viewport.scrollTop = Math.max(0, Number(pos.scrollTop) || 0);
          viewport.scrollLeft = Math.max(0, Number(pos.scrollLeft) || 0);
          paintViewport();
        }
      },
      close() {
        closed = true;
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        if (viewport) { viewport.removeEventListener('scroll', schedulePaint); }
        if (wrap) { wrap.remove(); wrap = null; }
        sheets = [];
        rowOffsets = [0];
        colOffsets = [0];
        rowOrder = null;
        selectedCell = null;
        viewport = null;
        canvasEl = null;
        host = null;
      },
    };
  }

  // ============================================================================
  // 4. OfficeReaderRegistry (independiente de FileAdapter)
  // ============================================================================
  const registryMap = new Map();

  function register(id, spec) {
    registryMap.set(id, Object.assign({ id }, spec));
  }

  function resolve(extOrName) {
    const s = String(extOrName || '').toLowerCase();
    const ext = s.startsWith('.') ? s : ((s.match(/\.[^.]+$/) || [''])[0]);
    for (const spec of registryMap.values()) {
      if (Array.isArray(spec.extensions) && spec.extensions.includes(ext)) return spec;
    }
    return null;
  }

  function createReader(extOrName) {
    const spec = resolve(extOrName);
    if (!spec || typeof spec.factory !== 'function') return null;
    return spec.factory();
  }

  function list() {
    return Array.from(registryMap.values()).map((s) => ({
      id: s.id,
      engine: s.engine,
      version: s.version,
      license: s.license,
      extensions: s.extensions.slice(),
    }));
  }

  register('docx', {
    engine: 'docx-preview',
    version: '0.4.1',
    license: 'Apache-2.0',
    extensions: ['.docx'],
    factory: createDocxReader,
  });

  register('pptx', {
    engine: '@aiden0z/pptx-renderer',
    version: '1.4.0',
    license: 'Apache-2.0',
    extensions: ['.pptx'],
    factory: createPptxRendererReader,
  });

  register('ppt', {
    engine: '@file-viewer/ppt',
    version: '1.0.2',
    license: 'Apache-2.0',
    extensions: ['.ppt', '.pps', '.pot'],
    factory: createPptLegacyReader,
  });

  register('xlsx', {
    engine: '@office-kit/xlsx (+ SheetJS CE fallback .xls/.ods)',
    version: '0.28.1',
    license: 'MIT / Apache-2.0',
    extensions: ['.xlsx', '.xlsm', '.xls', '.xlsb', '.ods', '.fods'],
    factory: createSpreadsheetReader,
  });

  const api = {
    OfficeReaderRegistry: { register, resolve, createReader, list },
    computeGridWindow,
    colIndexToLetter,
    stripHtmlToText,
    formatNumberBasic,
    excelSerialToDateString,
    buildSafeDocxSrcdoc,
    highlightHtmlText,
    buildSafePptxSlideSrcdoc,
    detectPresentationMagic,
    sanitizeSvgElementTree,
    extractPptTextFramesText,
    extractPptShapesText,
    sanitizeCssColor,
  };

  if (global.Fider && typeof global.Fider.register === 'function') {
    global.Fider.register('officeReaders', api, ['FiderOfficeReaders']);
  } else {
    global.FiderOfficeReaders = api;
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
