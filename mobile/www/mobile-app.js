  (function () {
    const kit = window.Click2ReadKit || (window.Click2Read && window.Click2Read.kit);
    const KEYS = (window.Click2Read && window.Click2Read.keys) || window.Click2ReadStorageKeys || {};
    const STATE_KEY = KEYS.mobileState || 'click2read_mobile_ui_state_v3';
    const PAGE_LIMIT = 200;
    const $ = kit ? kit.$ : (id) => document.getElementById(id);
    const esc = kit ? kit.esc : (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const core = window.Click2ReadCore;
    const ad = window.Click2ReadAdapter;
    const nativeBridge = window.Click2ReadNative || null;

    function loadSavedState() {
      try { return JSON.parse(sessionStorage.getItem(STATE_KEY) || '{}'); } catch { return {}; }
    }
    const saved = loadSavedState();
    const initSort = (core && core.parseSortPreset)
      ? core.parseSortPreset(saved.sortPreset || ((saved.sortBy || 'name') + ':' + (saved.desc ? '1' : '0')))
      : { sortBy: saved.sortBy || 'name', desc: !!saved.desc };
    const state = {
      root: (window.__CLICK2READ_ENGINE__ && window.__CLICK2READ_ENGINE__.defaultRoot) || saved.root || '',
      dir: saved.dir || '',
      tab: 'files', // 'files' | 'recent'
      viewMode: saved.viewMode || 'list',
      sortBy: initSort.sortBy,
      desc: initSort.desc,
      filterCat: saved.filterCat || '',
      scopeAll: !!saved.scopeAll,
      minSize: Number(saved.minSize || 0),
      groupByDate: !!saved.groupByDate,
      offset: 0,
      total: 0,
      hasMore: false,
      viewing: false,
      standalone: false,
      reducedMode: !!saved.reducedMode,
      entries: [],
      clipboard: null, // { mode: 'copy'|'cut', root, items: [{ relPath, name, isDir }] }
      selectMode: false,
      selected: new Set(),
      pins: (() => { try { const p = JSON.parse(localStorage.getItem('click2read_mobile_pins_v1') || '[]'); return Array.isArray(p) ? p.slice(0, 20) : []; } catch { return []; } })(),
      folderSizeCache: new Map(),
      dirScrollMap: new Map(),
      recent: (() => { try { const r = JSON.parse(localStorage.getItem('click2read_mobile_recent_v1') || '[]'); return Array.isArray(r) ? r.slice(0, 15) : []; } catch { return []; } })(),
      navStack: [],
      activeHandle: null,
      toolbarDock: null,
      viewerThemeOverride: 'auto',
      viewerAutoTheme: 'dark',
      viewerImmersive: false,
      viewerAllTypes: (() => { try { return localStorage.getItem('click2read_viewer_all_types') === '1'; } catch { return false; } })(),
      viewerQueue: [],
      viewerQueueIdx: -1,
      viewerSourceEntries: [],
      viewerActiveEntry: null,
      appearance: (() => {
        try {
          const ap = JSON.parse(localStorage.getItem('click2read_mobile_appearance_v1') || '{}');
          const rawScale = String(ap.uiScale || localStorage.getItem('click2read_ui_scale') || '100');
          return {
            theme: ['aero', 'mint', 'graphite', 'night'].includes(ap.theme) ? ap.theme : 'aero',
            density: ap.density === 'compact' ? 'compact' : 'normal',
            uiScale: ['100', '115', '130', '145'].includes(rawScale) ? rawScale : '100',
            extensions: ap.extensions !== false,
            showHidden: ap.showHidden !== false
          };
        } catch {
          return { theme: 'aero', density: 'normal', uiScale: '100', extensions: true, showHidden: true };
        }
      })(),
      listSeq: 0
    };
    let searchTimer = null;
    let activeSheetOnClose = null;

    function applyMobileAppearance() {
      const ap = state.appearance;
      document.documentElement.setAttribute('data-click2read-theme', ap.theme || 'aero');
      document.documentElement.setAttribute('data-click2read-density', ap.density || 'normal');
      document.documentElement.setAttribute('data-ui-scale', ['100', '115', '130', '145'].includes(String(ap.uiScale)) ? String(ap.uiScale) : '100');
    }
    function saveMobileAppearance() {
      try {
        localStorage.setItem('click2read_mobile_appearance_v1', JSON.stringify(state.appearance));
        localStorage.setItem('click2read_ui_scale', String(state.appearance.uiScale || '100'));
      } catch {}
      applyMobileAppearance();
    }
    applyMobileAppearance();

    function syncMobileViewerQueue(currentEntry, sourceEntries) {
      if (Array.isArray(sourceEntries)) state.viewerSourceEntries = sourceEntries;
      const pool = state.viewerSourceEntries || [];
      const q = (core && typeof core.buildViewerQueue === 'function')
        ? core.buildViewerQueue(pool, currentEntry && currentEntry.relPath, {
            allTypes: !!state.viewerAllTypes,
            classifyFn: (x) => (window.Click2ReadViewers ? window.Click2ReadViewers.findForEntry(x).id : 'unsupported')
          })
        : { items: currentEntry ? [currentEntry] : [], index: currentEntry ? 0 : -1, total: currentEntry ? 1 : 0, prev: null, next: null };
      state.viewerQueue = q.items || [];
      state.viewerQueueIdx = q.index;
      if ($('m-viewer-prev-file')) $('m-viewer-prev-file').disabled = !q.prev;
      if ($('m-viewer-next-file')) $('m-viewer-next-file').disabled = !q.next;
      if ($('m-viewer-file-counter')) $('m-viewer-file-counter').textContent = q.total > 0 ? ((q.index + 1) + '/' + q.total) : '0/0';
      if ($('m-viewer-all-types-toggle')) $('m-viewer-all-types-toggle').checked = !!state.viewerAllTypes;
      if ($('m-viewer-nav-mode-hint')) {
        $('m-viewer-nav-mode-hint').textContent = state.viewerAllTypes
          ? 'Recorriendo todos los tipos (' + q.total + ')'
          : 'Solo archivos del mismo tipo (' + q.total + ')';
      }
    }

    function stepMobileViewerFile(delta) {
      if (!state.viewerQueue.length || state.viewerQueueIdx < 0) return;
      const idx = state.viewerQueueIdx + delta;
      if (idx < 0 || idx >= state.viewerQueue.length) return;
      openEntry(state.viewerQueue[idx], state.standalone);
    }

    function displayMobileName(e) {
      if (e.isDir || state.appearance.extensions) return e.name;
      const dot = String(e.name || '').lastIndexOf('.');
      return dot > 0 ? e.name.slice(0, dot) : e.name;
    }

    function currentScrollKey() {
      return state.tab + '|' + (state.root || '') + '|' + (state.dir || '');
    }

    function saveCurrentScroll() {
      const scroller = document.querySelector('.m-main');
      if (scroller && !state.viewing) {
        state.dirScrollMap.set(currentScrollKey(), scroller.scrollTop || 0);
      }
    }

    function pushNavState() {
      saveCurrentScroll();
      const cur = { tab: state.tab, dir: state.dir };
      const top = state.navStack[state.navStack.length - 1];
      if (top && top.tab === cur.tab && top.dir === cur.dir) return;
      state.navStack.push(cur);
      if (state.navStack.length > 50) state.navStack.shift();
    }

    function ensureMediaCookie(cfg) {
      if (!cfg || !cfg.baseURL || !cfg.token) return;
      fetch(cfg.baseURL + '/explorer/media-cookie', {
        method: 'POST',
        headers: { 'X-Click2Read-Token': cfg.token },
        credentials: 'same-origin'
      }).catch(() => {});
    }

    function getLocalPrefs() {
      try {
        if (nativeBridge && typeof nativeBridge.getAppPrefs === 'function') {
          const parsed = JSON.parse(nativeBridge.getAppPrefs() || '{}');
          return {
            exitBehavior: parsed.exitBehavior || 'ask',
            bgLoopAuthorized: !!parsed.bgLoopAuthorized,
            foregroundActive: !!parsed.foregroundActive
          };
        }
      } catch {}
      try {
        const savedPrefs = JSON.parse(localStorage.getItem('click2read_mobile_prefs_v1') || '{}');
        return {
          exitBehavior: savedPrefs.exitBehavior || 'ask',
          bgLoopAuthorized: !!savedPrefs.bgLoopAuthorized,
          foregroundActive: false
        };
      } catch {}
      return { exitBehavior: 'ask', bgLoopAuthorized: false, foregroundActive: false };
    }

    function saveLocalPrefsFallback(patch) {
      try {
        const cur = JSON.parse(localStorage.getItem('click2read_mobile_prefs_v1') || '{}');
        localStorage.setItem('click2read_mobile_prefs_v1', JSON.stringify(Object.assign({}, cur, patch)));
      } catch {}
    }

    function updateViewerToolsBadge(count) {
      const sec = $('m-viewer-controls-sec');
      if (sec) sec.classList.toggle('hidden', Number(count || 0) <= 0);
    }

    function applyViewerTheme(nextAuto) {
      if (nextAuto) state.viewerAutoTheme = nextAuto;
      const eff = state.viewerThemeOverride === 'auto' ? state.viewerAutoTheme : state.viewerThemeOverride;
      $('m-viewer-view').setAttribute('data-vtheme', eff);
      const lbl = state.viewerThemeOverride === 'auto' ? 'Automático' : (state.viewerThemeOverride === 'dark' ? 'Oscuro' : 'Claro');
      if ($('m-gear-bg')) $('m-gear-bg').textContent = '◑ Fondo: ' + lbl;
    }

    function closeViewerToolsDrawer() {
      closeViewerGearMenu();
    }

    function toggleViewerToolsDrawer() {
      toggleViewerGearMenu();
    }

    function closeViewerGearMenu() {
      const m = $('m-viewer-gear-menu');
      const b = $('m-viewer-gear-btn');
      if (m) m.classList.add('hidden');
      if (b) b.setAttribute('aria-expanded', 'false');
    }

    function toggleViewerGearMenu() {
      const m = $('m-viewer-gear-menu');
      const b = $('m-viewer-gear-btn');
      if (!m) return;
      const open = m.classList.contains('hidden');
      m.classList.toggle('hidden', !open);
      if (b) b.setAttribute('aria-expanded', String(open));
    }

    function setViewerImmersive(on) {
      state.viewerImmersive = !!on;
      $('m-viewer-view').classList.toggle('immersive', state.viewerImmersive);
      $('m-viewer-reveal-bar').classList.toggle('hidden', !state.viewerImmersive);
      if ($('m-gear-immersive')) {
        $('m-gear-immersive').textContent = state.viewerImmersive ? '⤡ Mostrar barra superior' : '⤢ Ocultar barra superior';
      }
    }

    function detachViewerDock() {
      if (state.toolbarDock && typeof state.toolbarDock.disconnect === 'function') {
        try { state.toolbarDock.disconnect(); } catch {}
      }
      state.toolbarDock = null;
      updateViewerToolsBadge(0);
    }

    function currentSortPreset() {
      return state.sortBy + ':' + (state.desc ? '1' : '0');
    }

    function persistState() {
      try {
        sessionStorage.setItem(STATE_KEY, JSON.stringify({
          root: state.root,
          dir: state.dir,
          viewMode: state.viewMode,
          sortBy: state.sortBy,
          desc: state.desc,
          sortPreset: currentSortPreset(),
          filterCat: state.filterCat,
          scopeAll: state.scopeAll,
          minSize: state.minSize,
          groupByDate: state.groupByDate,
          reducedMode: state.reducedMode,
          search: ($('m-search') && $('m-search').value) || ''
        }));
      } catch {}
    }
    if (saved.search && $('m-search')) $('m-search').value = saved.search;
    if ($('m-sort')) $('m-sort').value = currentSortPreset();

    function savePins() {
      try { localStorage.setItem('click2read_mobile_pins_v1', JSON.stringify(state.pins)); } catch {}
    }

    function isPinned(relPath) {
      return state.pins.some((p) => p.root === state.root && p.relPath === relPath);
    }

    function togglePin(entry) {
      if (!entry || !entry.isDir || !state.root) return;
      if (isPinned(entry.relPath)) {
        state.pins = state.pins.filter((p) => !(p.root === state.root && p.relPath === entry.relPath));
        toast('Quitado de Favoritos');
      } else {
        state.pins.unshift({ root: state.root, relPath: entry.relPath, name: entry.name });
        state.pins = state.pins.slice(0, 20);
        toast('Fijado en Favoritos');
      }
      savePins();
      renderPinsBar();
    }

    function renderPinsBar() {
      const box = $('m-pins-section');
      if (!box) return;
      const list = state.tab === 'files' && !state.dir && !state.filterCat && !state.minSize && !(($('m-search') && $('m-search').value || '').trim())
        ? state.pins.filter((p) => p.root === state.root)
        : [];
      if (!list.length || state.viewing) {
        box.hidden = true;
        box.textContent = '';
        return;
      }
      box.hidden = false;
      box.textContent = '';
      const ttl = document.createElement('div');
      ttl.className = 'm-pins-title';
      ttl.textContent = '★ Favoritos fijados';
      const row = document.createElement('div');
      row.className = 'm-pins-row';
      list.forEach((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'm-pin-card';
        b.textContent = '📁 ' + p.name;
        b.onclick = () => { pushNavState(); state.dir = p.relPath; persistState(); renderList(false); };
        row.appendChild(b);
      });
      box.append(ttl, row);
    }

    function renderFilterChips() {
      const row = $('m-filter-row');
      if (!row) return;
      const cats = (core && core.FILTER_CATEGORIES) || [{ id: '', label: 'Todos' }];
      row.textContent = '';
      cats.forEach((c) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'm-filter-chip' + (state.filterCat === c.id && !state.minSize ? ' active' : (state.filterCat === c.id && c.id !== '' ? ' active' : ''));
        b.textContent = c.label;
        b.onclick = () => {
          const hasQuery = !!(($('m-search') && $('m-search').value) || '').trim();
          if (c.id === '') {
            state.filterCat = '';
            state.minSize = 0;
            if (!hasQuery) state.scopeAll = false;
          } else if (state.filterCat === c.id) {
            state.filterCat = '';
            if (!state.minSize && !hasQuery) state.scopeAll = false;
          } else {
            state.filterCat = c.id;
            if (!state.dir) state.scopeAll = true;
          }
          syncSearchScopeUI();
          persistState();
          renderFilterChips();
          renderList(false);
        };
        row.appendChild(b);
      });
      const heavy = document.createElement('button');
      heavy.type = 'button';
      heavy.className = 'm-filter-chip is-heavy' + (state.minSize >= 50 * 1024 * 1024 ? ' active' : '');
      heavy.textContent = '> 50 MB';
      heavy.onclick = () => {
        const hasQuery = !!(($('m-search') && $('m-search').value) || '').trim();
        if (state.minSize >= 50 * 1024 * 1024) {
          state.minSize = 0;
          if (!state.filterCat && !hasQuery) state.scopeAll = false;
        } else {
          state.minSize = 50 * 1024 * 1024;
          state.sortBy = 'size';
          state.desc = true;
          if (!state.dir) state.scopeAll = true;
          if ($('m-sort')) $('m-sort').value = 'size:1';
        }
        syncSearchScopeUI();
        persistState();
        renderFilterChips();
        renderList(false);
      };
      row.appendChild(heavy);
    }

    function syncSearchScopeUI() {
      const scBtn = $('m-scope-btn');
      if (scBtn) {
        scBtn.classList.toggle('active', !!state.scopeAll);
        scBtn.setAttribute('aria-pressed', String(!!state.scopeAll));
        scBtn.textContent = state.scopeAll ? 'Todo' : 'Esta carpeta';
      }
      const clr = $('m-search-clear');
      const inp = $('m-search');
      if (clr && inp) clr.hidden = !inp.value.trim();
    }

    function toast(msg) {
      $('m-toast').textContent = msg;
      $('m-toast').hidden = false;
      clearTimeout(toast._t);
      toast._t = setTimeout(() => { $('m-toast').hidden = true; }, 3200);
    }

    function showBanner(text, withReconnect) {
      const b = $('m-banner');
      if (!text) { b.hidden = true; b.textContent = ''; return; }
      b.textContent = '';
      const span = document.createElement('span');
      span.textContent = text;
      b.appendChild(span);
      if (withReconnect && nativeBridge && typeof nativeBridge.ensureEngine === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'm-btn primary';
        btn.style.marginLeft = '10px';
        btn.style.marginTop = '6px';
        btn.textContent = 'Reconectar motor';
        btn.onclick = () => {
          btn.disabled = true;
          btn.textContent = 'Reconectando…';
          setTimeout(() => {
            try {
              const raw = nativeBridge.ensureEngine();
              const parsed = raw ? JSON.parse(raw) : null;
              if (parsed && parsed.baseURL && parsed.token) {
                window.__CLICK2READ_UPDATE_ENGINE__(parsed);
                return;
              }
            } catch {}
            btn.disabled = false;
            btn.textContent = 'Reconectar motor';
            toast('El motor local sigue iniciando, reintentá en un segundo.');
          }, 20);
        };
        b.appendChild(btn);
      }
      b.hidden = false;
    }

    function openSheet(title, html) {
      activeSheetOnClose = null;
      $('m-sheet-title').textContent = title;
      $('m-sheet-body').innerHTML = html;
      $('m-sheet-backdrop').classList.add('open');
    }
    function closeSheet() {
      const cb = activeSheetOnClose;
      activeSheetOnClose = null;
      $('m-sheet-backdrop').classList.remove('open');
      if (typeof cb === 'function') cb();
    }

    function promptSheet(title, label, defaultVal) {
      return new Promise((resolve) => {
        let done = false;
        const finish = (v) => { if (done) return; done = true; activeSheetOnClose = null; closeSheet(); resolve(v); };
        openSheet(title,
          '<p style="margin:0 0 8px">' + esc(label) + '</p>' +
          '<input id="m-prompt-in" class="m-input" type="text" value="' + esc(defaultVal || '') + '" autocomplete="off">' +
          '<div class="m-card-actions" style="margin-top:10px">' +
            '<button id="m-prompt-ok" class="m-btn primary" type="button">Aceptar</button>' +
          '</div>'
        );
        activeSheetOnClose = () => finish(null);
        const inp = $('m-prompt-in');
        const ok = $('m-prompt-ok');
        if (ok) ok.onclick = () => finish(inp ? inp.value : '');
        if (inp) {
          inp.focus();
          inp.select();
          inp.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); finish(inp.value); } };
        }
      });
    }

    function confirmSheet(title, msg, okLabel) {
      return new Promise((resolve) => {
        let done = false;
        const finish = (v) => { if (done) return; done = true; activeSheetOnClose = null; closeSheet(); resolve(v); };
        openSheet(title,
          '<p style="margin:0 0 12px">' + esc(msg) + '</p>' +
          '<div class="m-card-actions">' +
            '<button id="m-confirm-ok" class="m-btn primary" type="button">' + esc(okLabel || 'Confirmar') + '</button>' +
          '</div>'
        );
        activeSheetOnClose = () => finish(false);
        const ok = $('m-confirm-ok');
        if (ok) ok.onclick = () => finish(true);
      });
    }

    function folderTone(name) {
      const n = String(name || '').toLowerCase();
      if (n.includes('download') || n.includes('descarg')) return 'gold';
      if (n.includes('music') || n.includes('músic') || n.includes('audio')) return 'green';
      if (n.includes('pict') || n.includes('dcim') || n.includes('imág') || n.includes('foto')) return 'purple';
      if (n.includes('movie') || n.includes('video')) return 'orange';
      return 'blue';
    }

    function folderEmoji(name) {
      const n = String(name || '').toLowerCase();
      if (n.includes('download') || n.includes('descarg')) return '↓';
      if (n.includes('music') || n.includes('músic')) return '♫';
      if (n.includes('pict') || n.includes('dcim') || n.includes('imág')) return '🖼';
      if (n.includes('movie') || n.includes('video')) return '▶';
      if (n.includes('doc')) return '📄';
      return '📁';
    }

    function extLabel(e) {
      const raw = (e.ext || '').replace(/^\./, '').toUpperCase();
      if (raw) return raw.slice(0, 5);
      const p = (e.name || '').split('.');
      return p.length > 1 ? p.pop().toUpperCase().slice(0, 5) : 'FILE';
    }

    function updateMediaSession(title, artist) {
      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: title || 'Audio local',
            artist: artist || 'Click2Read'
          });
        } catch {}
      }
      if (nativeBridge && typeof nativeBridge.updateMediaState === 'function') {
        try { nativeBridge.updateMediaState(String(title || ''), String(artist || ''), true); } catch {}
      }
    }

    function isSafeMobileName(raw) {
      const s = String(raw || '').trim();
      if (!s || s === '.' || s === '..') return false;
      return !/[\\/:*?"<>|\x00]/.test(s);
    }

    function isZipMobileEntry(entry) {
      return !!(entry && !entry.isDir && /\.zip$/i.test(entry.name || entry.relPath || ''));
    }

    function uniqueMobileCopyRel(srcRel, existingSet) {
      const parts = String(srcRel || '').split('/');
      const baseName = parts.pop() || 'archivo';
      const parent = parts.join('/');
      const dot = baseName.lastIndexOf('.');
      const hasExt = dot > 0;
      const stem = hasExt ? baseName.slice(0, dot) : baseName;
      const ext = hasExt ? baseName.slice(dot) : '';
      for (let i = 1; i < 200; i++) {
        const candidate = i === 1 ? `${stem} (copia)${ext}` : `${stem} (copia ${i})${ext}`;
        const rel = parent ? `${parent}/${candidate}` : candidate;
        if (!existingSet.has(rel.toLowerCase()) && !existingSet.has(candidate.toLowerCase())) return rel;
      }
      return parent ? `${parent}/${stem} (copia-${Date.now()})${ext}` : `${stem} (copia-${Date.now()})${ext}`;
    }

    function isCutMobileEntry(entry) {
      if (!state.clipboard || state.clipboard.mode !== 'cut' || !entry || !entry.relPath) return false;
      if (state.clipboard.root !== state.root) return false;
      return state.clipboard.items.some((x) => x.relPath === entry.relPath);
    }

    function getMobileSelectedEntries() {
      const out = [];
      state.selected.forEach((rel) => {
        const hit = state.entries.find((e) => e.relPath === rel);
        if (hit) out.push(hit);
        else out.push({ relPath: rel, name: rel.split('/').pop(), isDir: false });
      });
      return out;
    }

    function syncMobileBars() {
      const cbBar = $('m-clipboard-bar');
      if (cbBar) {
        const cb = state.clipboard;
        if (!cb || !cb.items || !cb.items.length || state.tab !== 'files' || state.viewing) {
          cbBar.hidden = true;
          cbBar.textContent = '';
        } else {
          cbBar.hidden = false;
          cbBar.textContent = '';
          const verb = cb.mode === 'cut' ? 'Cortado' : 'Copiado';
          const lbl = cb.items.length === 1 ? ('“' + cb.items[0].name + '”') : (cb.items.length + ' elementos');
          const sp = document.createElement('span');
          sp.className = 'm-clip-msg';
          sp.textContent = (cb.mode === 'cut' ? '✂ ' : '📋 ') + verb + ': ' + lbl;
          const bPaste = document.createElement('button');
          bPaste.type = 'button'; bPaste.className = 'm-btn primary'; bPaste.textContent = 'Pegar aquí';
          bPaste.onclick = () => pasteMobileClipboard();
          const bCancel = document.createElement('button');
          bCancel.type = 'button'; bCancel.className = 'm-btn'; bCancel.textContent = '✕'; bCancel.setAttribute('aria-label', 'Cancelar portapapeles');
          bCancel.onclick = () => { state.clipboard = null; syncMobileBars(); renderVirtualizedRows($('m-list-view'), state.tab === 'recent' ? state.recent : state.entries); };
          cbBar.append(sp, bPaste, bCancel);
        }
      }
      const selBar = $('m-select-bar');
      const bottomNav = $('m-bottom-nav');
      const selBottom = $('m-selection-bottom-nav');
      const selecting = !!(state.selectMode && state.tab === 'files' && !state.viewing);
      if (bottomNav) bottomNav.hidden = selecting;
      if (selBar) {
        if (!selecting) {
          selBar.hidden = true;
          selBar.textContent = '';
        } else {
          selBar.hidden = false;
          selBar.textContent = '';
          const cnt = document.createElement('span');
          cnt.className = 'm-sel-count';
          cnt.textContent = state.selected.size + ' seleccionado(s)';
          const bAll = document.createElement('button');
          bAll.type = 'button'; bAll.className = 'm-btn';
          bAll.textContent = (state.selected.size === state.entries.length && state.entries.length > 0) ? 'Ninguno' : 'Todo';
          bAll.onclick = () => {
            if (state.selected.size === state.entries.length && state.entries.length > 0) state.selected.clear();
            else state.entries.forEach((x) => { if (x.relPath) state.selected.add(x.relPath); });
            syncMobileBars();
            renderVirtualizedRows($('m-list-view'), state.entries);
          };
          const bDone = document.createElement('button');
          bDone.type = 'button'; bDone.className = 'm-btn primary'; bDone.textContent = 'Listo';
          bDone.onclick = () => exitMobileSelectMode();
          selBar.append(cnt, bAll, bDone);
        }
      }
      if (selBottom) {
        if (!selecting) {
          selBottom.hidden = true;
          selBottom.textContent = '';
        } else {
          selBottom.hidden = false;
          selBottom.textContent = '';
          const none = state.selected.size === 0;
          const mkAct = (ico, lbl, cls, fn, disabled) => {
            const b = document.createElement('button');
            b.type = 'button';
            if (cls) b.className = cls;
            b.disabled = !!disabled;
            b.innerHTML = '<span class="mi">' + ico + '</span>' + esc(lbl);
            b.onclick = fn;
            return b;
          };
          selBottom.append(
            mkAct('📋', 'Copiar', '', () => setMobileClipboard('copy', getMobileSelectedEntries()), none),
            mkAct('✂', 'Cortar', '', () => setMobileClipboard('cut', getMobileSelectedEntries()), none),
            mkAct('↪', 'Mover', '', () => moveOrCopyMobileEntries(true, getMobileSelectedEntries()), none),
            mkAct('🗜', 'ZIP', '', () => createZipMobile(getMobileSelectedEntries()), none),
            mkAct('🗑', 'Eliminar', 'is-danger', () => trashMobileEntries(getMobileSelectedEntries()), none)
          );
        }
      }
    }

    function exitMobileSelectMode() {
      state.selectMode = false;
      state.selected.clear();
      syncMobileBars();
      renderVirtualizedRows($('m-list-view'), state.tab === 'recent' ? state.recent : state.entries);
    }

    function setMobileClipboard(mode, entries) {
      const list = (entries || []).filter((x) => x && x.relPath);
      if (!state.root || !list.length) { toast('Seleccioná al menos un elemento.'); return; }
      state.clipboard = {
        mode: mode === 'cut' ? 'cut' : 'copy',
        root: state.root,
        items: list.map((x) => ({ relPath: x.relPath, name: x.name || x.relPath.split('/').pop(), isDir: !!x.isDir }))
      };
      if (state.selectMode) { state.selectMode = false; state.selected.clear(); }
      syncMobileBars();
      renderVirtualizedRows($('m-list-view'), state.entries);
      toast(`${state.clipboard.mode === 'cut' ? 'Cortado(s)' : 'Copiado(s)'}: ${list.length === 1 ? '“' + list[0].name + '”' : list.length + ' elementos'}. Navegá y tocá «Pegar aquí».`);
    }

    async function pasteMobileClipboard() {
      if (!state.clipboard || !state.clipboard.items.length || !state.root) return;
      const cb = state.clipboard;
      const isCut = cb.mode === 'cut';
      const sameRoot = cb.root === state.root;
      const existingSet = new Set(state.entries.map((x) => String(x.name || '').toLowerCase()));
      state.entries.forEach((x) => { if (x.relPath) existingSet.add(x.relPath.toLowerCase()); });
      const fn = isCut ? ad.move.bind(ad) : ad.copy.bind(ad);
      let okCount = 0;
      let hadErr = false;
      for (const item of cb.items) {
        const baseName = item.name || item.relPath.split('/').pop();
        const srcDir = item.relPath.includes('/') ? item.relPath.slice(0, item.relPath.lastIndexOf('/')) : '';
        let dstRel = state.dir ? `${state.dir}/${baseName}` : baseName;
        if (isCut && sameRoot && dstRel === item.relPath) { okCount++; continue; }
        if (!isCut && sameRoot && srcDir === state.dir) dstRel = uniqueMobileCopyRel(item.relPath, existingSet);
        try {
          await fn(cb.root, item.relPath, dstRel, false, state.root);
          existingSet.add(dstRel.toLowerCase());
          existingSet.add((dstRel.split('/').pop() || '').toLowerCase());
          okCount++;
        } catch (err) {
          if (err && err.status === 409) {
            if (!isCut && sameRoot && srcDir === state.dir) {
              existingSet.add(dstRel.toLowerCase());
              const retryDst = uniqueMobileCopyRel(item.relPath, existingSet);
              try { await fn(cb.root, item.relPath, retryDst, false, state.root); okCount++; continue; } catch (e2) { hadErr = true; toast(e2.message); continue; }
            }
            if (await confirmSheet('Destino existente', `Ya existe “${dstRel}”. ¿Sobrescribir guardando respaldo?`, 'Sobrescribir')) {
              try { await fn(cb.root, item.relPath, dstRel, true, state.root); okCount++; } catch (e3) { hadErr = true; toast(e3.message); }
            }
          } else {
            hadErr = true;
            toast(`Error pegando “${baseName}”: ${err.message}`);
          }
        }
      }
      if (isCut && !hadErr && okCount > 0) state.clipboard = null;
      syncMobileBars();
      if (okCount > 0) {
        toast(`${isCut ? 'Movido(s)' : 'Copiado(s)'} ${okCount} elemento(s).`);
        renderList(false);
      }
    }

    async function duplicateMobileEntries(entries) {
      if (!state.root || !entries || !entries.length) return;
      const existingSet = new Set(state.entries.map((x) => String(x.name || '').toLowerCase()));
      state.entries.forEach((x) => { if (x.relPath) existingSet.add(x.relPath.toLowerCase()); });
      let okCount = 0;
      for (const item of entries) {
        let dstRel = uniqueMobileCopyRel(item.relPath, existingSet);
        for (let attempt = 0; attempt < 5; attempt++) {
          try {
            await ad.copy(state.root, item.relPath, dstRel, false, state.root);
            existingSet.add(dstRel.toLowerCase());
            existingSet.add((dstRel.split('/').pop() || '').toLowerCase());
            okCount++;
            break;
          } catch (err) {
            if (err && err.status === 409) {
              existingSet.add(dstRel.toLowerCase());
              dstRel = uniqueMobileCopyRel(item.relPath, existingSet);
            } else { toast(err.message); break; }
          }
        }
      }
      if (okCount > 0) { toast(okCount === 1 ? 'Elemento duplicado' : `${okCount} duplicados`); renderList(false); }
    }

    async function moveOrCopyMobileEntries(isMove, entries) {
      if (!state.root || !entries || !entries.length) return;
      const label = isMove ? 'Mover' : 'Copiar';
      const fn = isMove ? ad.move.bind(ad) : ad.copy.bind(ad);
      const isSingle = entries.length === 1;
      const singleName = isSingle ? entries[0].name : '';
      const defFile = (isSingle && !isMove) ? singleName.replace(/(\.[^/.]+)?$/, '-copia$1') : (isSingle ? singleName : '');
      const dest = (window.Click2ReadViewers && typeof window.Click2ReadViewers.pickFolderInRoot === 'function')
        ? await window.Click2ReadViewers.pickFolderInRoot(ad, state.root, {
            startDir: state.dir,
            title: isSingle ? `${label} “${singleName}”` : `${label} ${entries.length} elementos`,
            defaultFileName: defFile,
            confirmLabel: label + ' aquí'
          })
        : await promptSheet(label, isSingle ? `Destino relativo para “${singleName}”:` : `Carpeta destino para ${entries.length} elementos:`, state.dir);
      if (dest === null || dest === undefined) return;
      const cleanDest = String(dest).trim().replace(/^\/+|\/+$/g, '');
      let okCount = 0;
      for (const item of entries) {
        const dstRel = isSingle && cleanDest ? cleanDest : (cleanDest ? `${cleanDest}/${item.name}` : item.name);
        if (!dstRel || dstRel === item.relPath) continue;
        try {
          await fn(state.root, item.relPath, dstRel, false, state.root);
          okCount++;
        } catch (err) {
          if (err && err.status === 409 && await confirmSheet('Destino existente', `Ya existe “${dstRel}”. ¿Sobrescribir guardando respaldo?`, 'Sobrescribir')) {
            try { await fn(state.root, item.relPath, dstRel, true, state.root); okCount++; } catch (e2) { toast(e2.message); }
          } else { toast(err.message); }
        }
      }
      if (okCount > 0) {
        if (isMove && state.selectMode) { state.selectMode = false; state.selected.clear(); }
        toast(`${label} completado (${okCount}).`);
        renderList(false);
      }
    }

    async function createZipMobile(entries) {
      if (!state.root || !entries || !entries.length) return;
      const paths = entries.map((x) => x.relPath).filter(Boolean);
      const defZip = (state.dir ? state.dir + '/' : '') + (entries.length === 1 ? (entries[0].name.replace(/\.[^.]+$/, '') || 'archivo') : 'archivos') + '.zip';
      const dest = await promptSheet('Crear archivo ZIP', 'Nombre del archivo ZIP:', defZip);
      if (!dest || !dest.trim()) return;
      try {
        const e = await ad.archiveCreate(state.root, paths, dest.trim(), false);
        toast('ZIP creado: ' + (e.relPath || dest.trim()));
        if (state.selectMode) { state.selectMode = false; state.selected.clear(); }
        renderList(false);
      } catch (err) { toast(err.message); }
    }

    async function extractZipMobile(entry) {
      if (!state.root || !entry) return;
      const stem = (entry.name || 'archivo.zip').replace(/\.zip$/i, '') || 'extraido';
      const defDir = state.dir ? `${state.dir}/${stem}` : stem;
      const dest = await promptSheet('Extraer ZIP', 'Carpeta destino (vacío para raíz):', defDir);
      if (dest === null || dest === undefined) return;
      try {
        await ad.archiveExtract(state.root, entry.relPath, String(dest).trim(), false);
        toast('ZIP extraído.');
        renderList(false);
      } catch (err) {
        if (err && err.status === 409 && await confirmSheet('Destino existente', 'Ya existen archivos en ese destino. ¿Sobrescribir?', 'Sobrescribir')) {
          await ad.archiveExtract(state.root, entry.relPath, String(dest).trim(), true);
          toast('ZIP extraído.');
          renderList(false);
        } else { toast(err.message); }
      }
    }

    async function trashMobileEntries(entries) {
      if (!state.root || !entries || !entries.length) return;
      const msg = entries.length === 1
        ? `¿Enviar “${entries[0].name}” a la papelera recuperable?`
        : `¿Enviar ${entries.length} elementos a la papelera recuperable?`;
      if (!await confirmSheet('Enviar a la papelera', msg, 'Enviar a papelera')) return;
      for (const item of entries) {
        try { await ad.trash(state.root, item.relPath); } catch (err) { toast(err.message); }
      }
      if (state.selectMode) { state.selectMode = false; state.selected.clear(); }
      toast('Enviado a la papelera');
      renderList(false);
    }

    function openPropsSheet(entry) {
      const sizeStr = entry.isDir
        ? (core && core.formatFolderMeta ? core.formatFolderMeta(entry) : 'Carpeta')
        : (core ? core.fmtSize(entry.size || 0) : ((entry.size || 0) + ' B'));
      const typeStr = core && core.friendlyFileTypeLabel ? core.friendlyFileTypeLabel(entry) : (entry.isDir ? 'Carpeta' : extLabel(entry));
      const exactBytes = entry.isDir ? '' : (' (' + Number(entry.size || 0).toLocaleString('es-AR') + ' bytes)');
      openSheet('Información · ' + entry.name,
        '<div class="m-props-grid">' +
          '<b>Nombre</b><span>' + esc(entry.name) + '</span>' +
          '<b>Tipo</b><span>' + esc(typeStr) + '</span>' +
          '<b>Peso</b><span id="m-prop-size">' + esc(sizeStr + exactBytes) + '</span>' +
          '<b>Modificado</b><span>' + esc(entry.modTime ? new Date(entry.modTime).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' }) : (entry.date || '—')) + '</span>' +
          '<b>Ruta</b><span style="word-break:break-all">' + esc(entry.relPath || '/') + '</span>' +
        '</div>' +
        '<div class="m-card-actions" style="margin-top:12px">' +
          '<button id="m-prop-copy-path" class="m-btn" type="button">Copiar ruta</button>' +
        '</div>'
      );
      const cpBtn = $('m-prop-copy-path');
      if (cpBtn) {
        cpBtn.onclick = () => {
          const full = state.root ? (state.root.replace(/[\\/]+$/, '') + '/' + (entry.relPath || '')) : (entry.relPath || '');
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(full).catch(() => {});
          toast('Ruta copiada');
        };
      }
      if (entry.isDir && state.root && ad && typeof ad.folderSize === 'function') {
        const cacheKey = state.root + '|' + (entry.relPath || '');
        const sizeEl = $('m-prop-size');
        const applySz = (res) => {
          if (!sizeEl) return;
          const total = core ? core.fmtSize(res.size || 0) : ((res.size || 0) + ' B');
          sizeEl.textContent = total + ' (' + (res.files || 0) + ' archivos, ' + (res.dirs || 0) + ' carpetas' + (res.truncated ? ', parcial' : '') + ')';
        };
        if (state.folderSizeCache.has(cacheKey)) {
          applySz(state.folderSizeCache.get(cacheKey));
        } else {
          if (sizeEl) sizeEl.textContent = sizeStr + ' · calculando peso…';
          ad.folderSize(state.root, entry.relPath || '').then((res) => {
            state.folderSizeCache.set(cacheKey, res);
            applySz(res);
          }).catch(() => {
            if (sizeEl) sizeEl.textContent = sizeStr;
          });
        }
      }
    }

    function openItemSheet(entry) {
      const isDir = !!entry.isDir;
      const isZip = isZipMobileEntry(entry);
      const isRecent = state.tab === 'recent';
      const choice = (attr, cls, ico, title, sub) =>
        `<button class="m-choice${cls ? ' ' + cls : ''}" type="button" ${attr}><span class="m-choice-ico">${ico}</span><span><b>${title}</b><small>${sub}</small></span><span>›</span></button>`;
      const parts = [];
      parts.push(choice('data-mi-open', '', '↗', isDir ? 'Abrir carpeta' : 'Abrir en visor', isDir ? 'Entrar y explorar sus archivos.' : 'Ver en el visor integrado.'));
      if (isDir && entry.relPath && !isRecent) {
        parts.push(choice('data-mi-pin', '', isPinned(entry.relPath) ? '★' : '☆', isPinned(entry.relPath) ? 'Quitar de Favoritos' : 'Fijar en Favoritos', 'Acceso rápido en la pantalla principal.'));
      }
      if (!isDir) {
        parts.push(choice('data-mi-ext', '', '⧉', 'Abrir con app externa', 'Elegir otra aplicación de Android.'));
      }
      if (!isRecent && entry.relPath) {
        parts.push(choice('data-mi-copy', '', '📋', 'Copiar', 'Copiar al portapapeles para pegar en otra carpeta.'));
        parts.push(choice('data-mi-cut', '', '✂', 'Cortar', 'Mover al pegar en otra carpeta.'));
        parts.push(choice('data-mi-move', '', '↪', 'Mover a…', 'Elegir carpeta destino directamente.'));
        parts.push(choice('data-mi-dup', '', '⧉', 'Duplicar', 'Crear una copia aquí mismo.'));
        parts.push(choice('data-mi-ren', 'green', '✎', 'Renombrar', 'Cambiar el nombre de forma segura.'));
        parts.push(choice('data-mi-zip', '', '🗜️', 'Comprimir en ZIP', 'Empaquetar en un archivo .zip.'));
        if (isZip) parts.push(choice('data-mi-unzip', '', '📤', 'Extraer ZIP', 'Descomprimir en una carpeta.'));
      }
      parts.push(choice('data-mi-props', '', 'ⓘ', 'Información', isDir ? 'Calcular peso total, elementos y ruta.' : 'Ver peso exacto, tipo, ruta y fecha.'));
      if (!isRecent && entry.relPath) {
        parts.push(choice('data-mi-trash', '', '🗑️', 'Eliminar (Papelera)', 'Podés restaurarlo desde Más › Papelera.'));
      }
      openSheet((isDir ? 'Carpeta · ' : '') + entry.name, parts.join(''));
      const body = $('m-sheet-body');
      const bind = (sel, fn) => { const b = body.querySelector(sel); if (b) b.onclick = () => { closeSheet(); fn(); }; };
      bind('[data-mi-open]', () => isDir ? (pushNavState(), $('m-search').value = '', state.filterCat = '', state.minSize = 0, state.scopeAll = false, state.dir = entry.relPath, persistState(), syncSearchScopeUI(), renderFilterChips(), renderList(false)) : openEntry(entry, false));
      bind('[data-mi-pin]', () => togglePin(entry));
      bind('[data-mi-ext]', async () => { try { await ad.openExternal(entry._standaloneRoot || state.root, entry.relPath); } catch (err) { toast(err.message); } });
      bind('[data-mi-copy]', () => setMobileClipboard('copy', [entry]));
      bind('[data-mi-cut]', () => setMobileClipboard('cut', [entry]));
      bind('[data-mi-move]', () => moveOrCopyMobileEntries(true, [entry]));
      bind('[data-mi-dup]', () => duplicateMobileEntries([entry]));
      bind('[data-mi-ren]', async () => {
        const next = await promptSheet('Renombrar', `Nuevo nombre para “${entry.name}”:`, entry.name);
        if (!next || !next.trim() || next.trim() === entry.name) return;
        try { await ad.rename(state.root, entry.relPath, next.trim(), false); toast('Renombrado a ' + next.trim()); renderList(false); } catch (err) {
          if (err && err.status === 409 && await confirmSheet('Destino existente', `Ya existe “${next.trim()}”. ¿Reemplazar guardando respaldo?`, 'Reemplazar')) {
            await ad.rename(state.root, entry.relPath, next.trim(), true);
            toast('Renombrado con respaldo');
            renderList(false);
          } else toast(err.message);
        }
      });
      bind('[data-mi-zip]', () => createZipMobile([entry]));
      bind('[data-mi-unzip]', () => extractZipMobile(entry));
      bind('[data-mi-props]', () => openPropsSheet(entry));
      bind('[data-mi-trash]', () => trashMobileEntries([entry]));
    }

    function openFolderSheet(entry) { openItemSheet(entry); }

    function makeIconNode(e) {
      if (e.isDir) {
        const launch = document.createElement('button');
        launch.type = 'button';
        launch.className = 'folder-launch';
        launch.setAttribute('aria-label', 'Opciones de la carpeta ' + e.name);
        launch.innerHTML = '<span class="folder-icon ' + folderTone(e.name) + '"><span class="emoji">' + folderEmoji(e.name) + '</span></span><span class="folder-menu-dots" aria-hidden="true">•••</span>';
        launch.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); openFolderSheet(e); };
        return launch;
      }
      const chip = document.createElement('span');
      const badge = (core && core.friendlyFileBadge) ? core.friendlyFileBadge(e) : { label: extLabel(e), tone: 'doc', icon: '📄' };
      chip.className = 'file-chip ' + badge.tone;
      if (e.category === 'image' && state.root) {
        const img = document.createElement('img');
        img.src = ad.thumbURL ? ad.thumbURL(state.root, e.relPath) : ad.fileURL(state.root, e.relPath, false);
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = '';
        chip.appendChild(img);
      } else {
        chip.textContent = badge.tone === 'other' ? badge.icon : badge.label;
      }
      return chip;
    }

    function renderVirtualizedRows(host, entries, opts) {
      const o = opts || {};
      const scroller = document.querySelector('.m-main');
      const savedTop = o.restoreScrollTop != null
        ? Math.max(0, Number(o.restoreScrollTop) || 0)
        : (o.preserveScroll && scroller ? scroller.scrollTop : null);
      const prevMinH = host.style.minHeight;
      if (savedTop !== null && host.offsetHeight > 0) {
        host.style.minHeight = host.offsetHeight + 'px';
      }
      // Limpiar siempre el listener anterior: si no, al salir de una carpeta >120
      // archivos y hacer scroll en otra carpeta o en el menú principal, el cierre
      // viejo repintaba la carpeta anterior.
      if (scroller) scroller.onscroll = null;
      host.textContent = '';
      host.className = state.viewMode === 'grid' ? 'm-grid' : '';
      if (!entries.length) {
        host.style.minHeight = prevMinH;
        const p = document.createElement('p');
        p.className = 'm-empty';
        p.textContent = state.tab === 'recent'
          ? 'Todavía no abriste archivos en esta sesión.'
          : (state.root
              ? 'Esta carpeta está vacía o no hubo coincidencias.'
              : 'Motor local listo: concedé acceso a carpetas o elegí modo reducido tocando «＋ Carpeta».');
        host.appendChild(p);
        return;
      }

      const makeRow = (e) => {
        const isChecked = state.selectMode && state.selected.has(e.relPath);
        const isCut = isCutMobileEntry(e);
        const attachLongPress = (node) => {
          if (state.tab !== 'files' || !e.relPath) return;
          let timer = null;
          let startX = 0;
          let startY = 0;
          let fired = false;
          node.addEventListener('touchstart', (ev) => {
            if (!ev.touches || ev.touches.length !== 1) return;
            fired = false;
            startX = ev.touches[0].clientX;
            startY = ev.touches[0].clientY;
            timer = setTimeout(() => {
              fired = true;
              state.selectMode = true;
              state.selected.add(e.relPath);
              if (navigator.vibrate) try { navigator.vibrate(25); } catch {}
              syncMobileBars();
              renderVirtualizedRows($('m-list-view'), state.entries, { preserveScroll: true });
            }, 460);
          }, { passive: true });
          const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
          node.addEventListener('touchmove', (ev) => {
            if (!timer || !ev.touches || !ev.touches[0]) return;
            if (Math.abs(ev.touches[0].clientX - startX) > 10 || Math.abs(ev.touches[0].clientY - startY) > 10) cancel();
          }, { passive: true });
          node.addEventListener('touchend', cancel, { passive: true });
          node.addEventListener('touchcancel', cancel, { passive: true });
          node.addEventListener('click', (ev) => {
            if (fired) { ev.preventDefault(); ev.stopPropagation(); fired = false; }
          }, true);
        };
        const makeMoreBtn = () => {
          const mb = document.createElement('button');
          mb.type = 'button';
          mb.className = 'm-item-more';
          mb.setAttribute('aria-label', 'Opciones de ' + e.name);
          mb.textContent = '•••';
          mb.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); openItemSheet(e); };
          return mb;
        };
        const handleTap = (ev) => {
          if (state.selectMode && state.tab === 'files' && e.relPath) {
            const nowSelected = !state.selected.has(e.relPath);
            if (nowSelected) state.selected.add(e.relPath);
            else state.selected.delete(e.relPath);
            const node = ev && ev.currentTarget ? ev.currentTarget : null;
            if (node && node.classList) {
              node.classList.toggle('is-selected', nowSelected);
              const cb = node.querySelector('.m-sel-check');
              if (cb) {
                cb.classList.toggle('checked', nowSelected);
                cb.textContent = nowSelected ? '✓' : '';
              }
            }
            syncMobileBars();
            return;
          }
          if (e.isDir) {
            pushNavState(); $('m-search').value = ''; state.dir = e.relPath; persistState(); renderList(false);
          } else {
            openEntry(e, false);
          }
        };

        const isDot = String(e.name || '').startsWith('.');
        const typeTxt = core && core.friendlyFileTypeLabel ? core.friendlyFileTypeLabel(e) : extLabel(e);
        const sizeTxt = e.isDir
          ? (core && core.formatFolderMeta ? core.formatFolderMeta(e) : 'Carpeta')
          : (core ? core.fmtSize(e.size || 0) : ((e.size || 0) + ' B'));
        const dateShort = e.modTime ? new Date(e.modTime).toLocaleDateString('es-AR', { day: '2-digit', month: 'short' }) : '';
        if (state.viewMode === 'grid') {
          const card = document.createElement('div');
          card.className = 'm-grid-card' + (isChecked ? ' is-selected' : '') + (isCut ? ' is-cut' : '') + (isDot ? ' is-dotfile' : '');
          card.setAttribute('role', 'button');
          card.tabIndex = 0;
          if (state.selectMode && state.tab === 'files') {
            const cb = document.createElement('span');
            cb.className = 'm-sel-check' + (isChecked ? ' checked' : '');
            cb.textContent = isChecked ? '✓' : '';
            card.appendChild(cb);
          }
          if (!e.isDir && e.relPath) card.appendChild(makeMoreBtn());
          const b = document.createElement('b');
          b.textContent = displayMobileName(e);
          const sm = document.createElement('small');
          sm.textContent = e.isDir ? sizeTxt : (sizeTxt + (dateShort ? (' · ' + dateShort) : ''));
          card.append(makeIconNode(e), b, sm);
          card.onclick = handleTap;
          attachLongPress(card);
          return card;
        }
        const row = document.createElement('div');
        row.className = 'm-row' + (state.selectMode ? ' is-selecting' : '') + (isChecked ? ' is-selected' : '') + (isCut ? ' is-cut' : '') + (isDot ? ' is-dotfile' : '');
        row.setAttribute('role', 'button');
        row.tabIndex = 0;
        const body = document.createElement('span');
        const nm = document.createElement('span');
        nm.className = 'm-row-name';
        nm.textContent = displayMobileName(e);
        const sb = document.createElement('span');
        sb.className = 'm-row-sub';
        const qVal = ($('m-search') && $('m-search').value || '').trim();
        const showRelSub = !!(state.filterCat || state.minSize > 0 || state.scopeAll || qVal);
        sb.textContent = e.isDir
          ? (sizeTxt + (dateShort ? (' · ' + dateShort) : ''))
          : (typeTxt + (dateShort ? (' · ' + dateShort) : '') + (showRelSub && e.relPath && e.relPath.includes('/') ? (' · ' + e.relPath.split('/').slice(0, -1).join('/')) : ''));
        body.append(nm, sb);
        const rightWrap = document.createElement('span');
        rightWrap.className = 'm-row-right';
        if (!state.selectMode && !e.isDir) {
          const sz = document.createElement('span');
          sz.className = 'm-row-size';
          sz.textContent = sizeTxt;
          rightWrap.appendChild(sz);
        }
        const trailing = state.selectMode
          ? (() => {
              const cb = document.createElement('span');
              cb.className = 'm-sel-check' + (isChecked ? ' checked' : '');
              cb.textContent = isChecked ? '✓' : '';
              return cb;
            })()
          : (!e.isDir && e.relPath ? makeMoreBtn() : (() => {
              const arr = document.createElement('span');
              arr.className = 'm-row-arrow';
              arr.textContent = '›';
              return arr;
            })());
        rightWrap.appendChild(trailing);
        row.append(makeIconNode(e), body, rightWrap);
        row.onclick = handleTap;
        attachLongPress(row);
        return row;
      };

      const shouldGroupDate = (state.tab === 'recent' || state.groupByDate) && state.viewMode === 'list' && entries.length <= 120 && core && core.dateGroupLabel;
      // Virtualización DOM para carpetas de 1.000+ archivos/fotos (≤ 30 nodos activos).
      if (state.viewMode === 'list' && entries.length > 120 && core && core.computeVisibleWindow) {
        const activeSeq = state.listSeq;
        const activeTab = state.tab;
        const activeDir = state.dir;
        const paint = (overrideTop) => {
          if (state.viewing || state.listSeq !== activeSeq || state.tab !== activeTab || state.dir !== activeDir) {
            if (scroller && scroller.onscroll === onScrollPaint) scroller.onscroll = null;
            return;
          }
          const top = typeof overrideTop === 'number' ? overrideTop : (scroller ? scroller.scrollTop : window.scrollY);
          const vh = scroller ? scroller.clientHeight : (window.innerHeight || 640);
          const win = core.computeVisibleWindow(entries.length, top, 70, vh, 8);
          host.textContent = '';
          if (win.padTop > 0) { const d = document.createElement('div'); d.style.height = win.padTop + 'px'; host.appendChild(d); }
          for (let i = win.start; i < win.end; i++) host.appendChild(makeRow(entries[i]));
          if (win.padBottom > 0) { const d = document.createElement('div'); d.style.height = win.padBottom + 'px'; host.appendChild(d); }
        };
        const onScrollPaint = () => paint();
        if (scroller) scroller.onscroll = onScrollPaint;
        paint(savedTop !== null ? savedTop : undefined);
      } else if (shouldGroupDate) {
        let lastGrp = '';
        entries.forEach((e) => {
          const grp = core.dateGroupLabel(e.modTime);
          if (grp !== lastGrp) {
            lastGrp = grp;
            const hd = document.createElement('div');
            hd.className = 'm-date-group-head';
            hd.textContent = grp;
            host.appendChild(hd);
          }
          host.appendChild(makeRow(e));
        });
      } else {
        entries.forEach((e) => host.appendChild(makeRow(e)));
      }
      if (savedTop !== null && scroller) {
        scroller.scrollTop = savedTop;
        requestAnimationFrame(() => {
          if (!state.viewing && scroller) scroller.scrollTop = savedTop;
          host.style.minHeight = prevMinH;
        });
      } else {
        host.style.minHeight = prevMinH;
      }
    }

    function syncTabs() {
      document.querySelectorAll('[data-mtab]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-mtab') === state.tab);
      });
      const explorerVisible = state.tab === 'files' || state.tab === 'recent';
      if ($('m-toolbar')) $('m-toolbar').hidden = !explorerVisible && !state.viewing;
      if ($('m-search-strip')) $('m-search-strip').hidden = state.tab !== 'files' || state.viewing;
      if ($('m-filter-row')) $('m-filter-row').hidden = state.tab !== 'files' || state.viewing;
      $('m-list-pane').hidden = !explorerVisible || state.viewing;
      $('m-heading').hidden = !explorerVisible || state.viewing;
      $('m-space-info').hidden = state.tab !== 'files' || state.viewing;
      renderPinsBar();
      syncMobileBars();
    }

    async function renderList(append, opts) {
      const ro = opts || {};
      const scroller = document.querySelector('.m-main');
      const appendScrollTop = append && scroller ? scroller.scrollTop : null;
      const restoreTarget = ro.restoreScroll
        ? (state.dirScrollMap.get(currentScrollKey()) || 0)
        : appendScrollTop;
      if (state.activeHandle && typeof state.activeHandle.cerrar === 'function') {
        try { state.activeHandle.cerrar(); } catch {}
        state.activeHandle = null;
      }
      if (!append && !ro.restoreScroll) {
        if (scroller) {
          scroller.onscroll = null;
          scroller.scrollTop = 0;
        }
      }
      state.viewing = false;
      state.standalone = false;
      $('m-viewer-view').hidden = true;
      syncTabs();

      $('m-back').disabled = !state.dir && state.tab === 'files' && !state.navStack.length;
      $('m-up').disabled = !state.dir;

      if (state.tab === 'recent') {
        $('m-crumbs').textContent = 'Recientes';
        $('m-title').textContent = 'Recientes';
        $('m-subtitle').textContent = 'Los archivos que abriste hace poco.';
        $('m-pane-title').textContent = 'Archivos recientes';
        $('m-meta').textContent = state.recent.length + ' archivo(s)';
        $('m-load-more-wrap').hidden = true;
        renderVirtualizedRows($('m-list-view'), state.recent);
        return;
      }

      const folderLabel = state.dir ? state.dir.split('/').pop() : 'Mi dispositivo';
      renderMobileCrumbs(state.dir);
      $('m-title').textContent = folderLabel;
      $('m-subtitle').textContent = state.dir ? 'Tocá un archivo para abrirlo con el visor integrado.' : 'Tus carpetas, organizadas en un solo lugar.';
      $('m-pane-title').textContent = state.dir ? 'Elementos' : 'Carpetas y ubicaciones';

      if (!window.__CLICK2READ_ENGINE__ || !window.__CLICK2READ_ENGINE__.baseURL) {
        if (nativeBridge && typeof nativeBridge.getEngineConfig === 'function') {
          try {
            const raw = nativeBridge.getEngineConfig();
            const parsed = raw ? JSON.parse(raw) : null;
            if (parsed && parsed.baseURL && parsed.token) {
              window.__CLICK2READ_ENGINE__ = Object.assign({}, window.__CLICK2READ_ENGINE__ || {}, parsed);
            }
          } catch {}
        }
      }
      if (!window.__CLICK2READ_ENGINE__ || !window.__CLICK2READ_ENGINE__.baseURL) {
        showBanner('Motor Go local iniciando en 127.0.0.1…', true);
        $('m-load-more-wrap').hidden = true;
        renderVirtualizedRows($('m-list-view'), []);
        return;
      }
      if (!state.root) {
        $('m-perm-explainer').hidden = false;
        renderVirtualizedRows($('m-list-view'), []);
        return;
      }
      if (state.reducedMode) {
        showBanner('Modo reducido activo: solo se muestra la carpeta elegida.');
      } else {
        showBanner('');
      }

      const seq = ++state.listSeq;
      try {
        const q = ($('m-search').value || '').trim();
        const hasTypeOrSizeFilter = !!(state.filterCat || state.minSize > 0);
        const isFiltered = !!(q || hasTypeOrSizeFilter || state.scopeAll);
        const searchDir = state.scopeAll ? '' : state.dir;
        const catObj = core && core.FILTER_CATEGORIES ? core.FILTER_CATEGORIES.find((c) => c.id === state.filterCat) : null;
        if (isFiltered) {
          const scopeLbl = state.scopeAll ? 'todo el dispositivo' : folderLabel;
          const parts = [];
          if (catObj && catObj.id) parts.push(catObj.label);
          if (state.minSize > 0) parts.push('> ' + (core ? core.fmtSize(state.minSize) : state.minSize));
          if (q) parts.push('“' + q + '”');
          $('m-pane-title').textContent = (parts.length ? parts.join(' · ') : 'Todos los archivos') + ' en ' + scopeLbl;
        }
        const res = isFiltered
          ? await ad.search(state.root, {
              dir: searchDir,
              query: q,
              category: state.filterCat,
              minSize: state.minSize,
              filesOnly: hasTypeOrSizeFilter,
              sortBy: state.sortBy,
              desc: state.desc,
              offset: append ? state.offset : 0,
              limit: PAGE_LIMIT
            })
          : await ad.list(state.root, {
              dir: state.dir,
              sortBy: state.sortBy,
              desc: state.desc,
              offset: append ? state.offset : 0,
              limit: PAGE_LIMIT
            });
        if (seq !== state.listSeq) return;
        let batch = res.entries || [];
        const showAll = state.appearance.showHidden !== false;
        if (!showAll) {
          batch = batch.filter((x) => !String(x.name || '').startsWith('.'));
        }
        if (append) state.entries = state.entries.concat(batch);
        else state.entries = batch;
        const rawTotal = Number(res.total) || state.entries.length;
        state.total = showAll ? rawTotal : state.entries.length;
        state.offset = state.entries.length;
        state.hasMore = !!res.hasMore;
        $('m-load-more-wrap').hidden = !state.hasMore;
        const dirs = state.entries.filter((x) => x.isDir).length;
        const files = state.entries.length - dirs;
        const partialTxt = res.truncated ? ' (parcial)' : '';
        $('m-meta').textContent = (!showAll && rawTotal > state.total)
          ? ('🔒 Privado · ' + state.total + ' visibles de ' + rawTotal + partialTxt)
          : ('🔒 Privado · ' + state.total + (state.total === 1 ? ' elemento' : ' elementos') + partialTxt);
        $('m-stat-dirs').textContent = String(dirs);
        $('m-stat-files').textContent = String(files);
        $('m-space-summary').textContent = dirs + ' carpetas · ' + files + ' archivos · privado';
        renderVirtualizedRows($('m-list-view'), state.entries, {
          preserveScroll: !!append,
          restoreScrollTop: restoreTarget
        });
        persistState();
      } catch (err) {
        if (seq !== state.listSeq) return;
        showBanner('Error conectando con el motor local en 127.0.0.1: ' + err.message, true);
        toast('Error listando carpeta: ' + err.message);
      }
    }

    async function openEntry(e, isStandalone) {
      if (state.activeHandle && typeof state.activeHandle.cerrar === 'function') {
        try { state.activeHandle.cerrar(); } catch {}
        state.activeHandle = null;
      }
      detachViewerDock();
      closeViewerToolsDrawer();
      closeViewerGearMenu();
      setViewerImmersive(false);
      state.viewing = true;
      state.standalone = !!isStandalone;
      if (!isStandalone) {
        state.recent = [e].concat(state.recent.filter((x) => x.relPath !== e.relPath)).slice(0, 15);
        try { localStorage.setItem('click2read_mobile_recent_v1', JSON.stringify(state.recent)); } catch {}
      }
      $('m-perm-explainer').hidden = true;
      $('m-viewer-view').hidden = false;
      $('m-viewer-title').textContent = e.name || 'Archivo';
      const mod = window.Click2ReadViewers.findForEntry(e);
      state.viewerActiveEntry = e;
      applyViewerTheme(window.Click2ReadViewers.viewerSurfaceTheme ? window.Click2ReadViewers.viewerSurfaceTheme(mod.id) : 'dark');
      syncMobileViewerQueue(e, isStandalone ? [e] : (state.tab === 'recent' ? state.recent : state.entries));
      $('m-viewer-head').textContent = (isStandalone ? 'Solo lectura · ' : '') +
        (core ? core.fmtSize(e.size || 0) : ((e.size || 0) + ' B')) + ' · ' + mod.nombre;

      const rootToUse = e._standaloneRoot || state.root;
      const dlUrl = ad.fileURL(rootToUse, e.relPath, true);
      if (window.Click2ReadViewers && typeof window.Click2ReadViewers.populateViewerGearTools === 'function') {
        window.Click2ReadViewers.populateViewerGearTools(
          $('m-viewer-gear-menu'),
          e,
          { root: rootToUse, adapter: ad, standalone: !!isStandalone, notificar: toast },
          {
            onAction: closeViewerGearMenu,
            downloadUrl: dlUrl,
            fontSlot: $('m-viewer-font-slot'),
            toolsSlot: $('m-viewer-tools-host')
          }
        );
      }

      const body = $('m-viewer-body');
      body.textContent = '';
      if (window.Click2ReadViewers && typeof window.Click2ReadViewers.dockViewerToolbars === 'function') {
        state.toolbarDock = window.Click2ReadViewers.dockViewerToolbars(
          body,
          $('m-viewer-tools-slot'),
          updateViewerToolsBadge,
          closeViewerToolsDrawer
        );
      }
      if (e.category === 'audio') updateMediaSession(e.name, 'Click2Read');
      try {
        state.activeHandle = await mod.abrir(
          body,
          Object.assign({}, e, { url: ad.fileURL(rootToUse, e.relPath, false) }),
          {
            root: rootToUse,
            adapter: ad,
            puedeGuardar: !isStandalone && !!e.editable,
            notificar: toast,
            onRefresh: () => renderList(false),
            onPlayAudio: (a) => updateMediaSession(a && a.name, 'Click2Read')
          }
        );
        if (state.toolbarDock) state.toolbarDock.sync();
      } catch (err) {
        body.textContent = 'No se pudo abrir el archivo: ' + (err && err.message ? err.message : String(err));
      }
    }

    function closeViewerOverlay() {
      detachViewerDock();
      closeViewerToolsDrawer();
      closeViewerGearMenu();
      setViewerImmersive(false);
      if (state.activeHandle && typeof state.activeHandle.cerrar === 'function') {
        try { state.activeHandle.cerrar(); } catch {}
        state.activeHandle = null;
      }
      state.viewing = false;
      state.standalone = false;
      $('m-viewer-view').hidden = true;
      $('m-viewer-body').textContent = '';
    }

    function closeExitPrompt() {
      const bd = $('m-exit-modal-bd');
      if (bd) bd.hidden = true;
    }

    window.__CLICK2READ_SHOW_EXIT_PROMPT__ = function () {
      const prefs = getLocalPrefs();
      const bd = $('m-exit-modal-bd');
      const bgWrap = $('m-exit-bg-wrap');
      const bgAuth = $('m-exit-bg-auth');
      const rem = $('m-exit-remember');
      if (!bd) return false;
      if (rem) rem.checked = false;
      if (bgWrap && bgAuth) {
        bgWrap.hidden = !!prefs.bgLoopAuthorized;
        bgAuth.checked = !!prefs.bgLoopAuthorized;
      }
      bd.hidden = false;
      return true;
    };

    function openSettingsSheet() {
      const prefs = getLocalPrefs();
      openSheet('Configuración · Click2Read',
        '<div class="m-settings-row">' +
          '<strong>Al salir de la app</strong>' +
          '<small>Evitá que se acumulen instancias al cerrar o volver atrás desde la raíz.</small>' +
          '<select id="m-set-exit" class="m-input" aria-label="Comportamiento al salir">' +
            '<option value="ask">Preguntar siempre</option>' +
            '<option value="background">Mantener en segundo plano</option>' +
            '<option value="close">Cerrar completamente</option>' +
          '</select>' +
        '</div>' +
        '<div class="m-settings-row">' +
          '<strong>Aviso del motor local (127.0.0.1)</strong>' +
          '<small>Solo se muestra cuando dejás Click2Read en segundo plano o escuchás audio con la pantalla apagada; nunca aparece mientras navegás.</small>' +
          '<label class="m-exit-check" style="margin-top:4px">' +
            '<input id="m-set-bg-auth" type="checkbox">' +
            '<span>Autorizar notificación en segundo plano</span>' +
          '</label>' +
        '</div>' +
        '<div class="m-settings-row">' +
          '<strong>Apariencia, accesibilidad y lista</strong>' +
          '<small>Tema visual, tamaño de letra e iconos, densidad y visibilidad de archivos.</small>' +
          '<select id="m-set-theme" class="m-input" aria-label="Tema">' +
            '<option value="aero">Clásico azul</option>' +
            '<option value="mint">Menta</option>' +
            '<option value="graphite">Grafito</option>' +
            '<option value="night">Noche</option>' +
          '</select>' +
          '<select id="m-set-scale" class="m-input" aria-label="Tamaño de letra e iconos">' +
            '<option value="100">Letra e iconos: Normal (100%)</option>' +
            '<option value="115">Letra e iconos: Grande (115%)</option>' +
            '<option value="130">Letra e iconos: Muy grande (130%)</option>' +
            '<option value="145">Letra e iconos: Extra (145%)</option>' +
          '</select>' +
          '<select id="m-set-density" class="m-input" aria-label="Densidad">' +
            '<option value="normal">Densidad cómoda</option>' +
            '<option value="compact">Densidad compacta</option>' +
          '</select>' +
          '<label class="m-exit-check"><input id="m-set-ext" type="checkbox"><span>Mostrar extensiones (.jpg, .pdf)</span></label>' +
          '<label class="m-exit-check"><input id="m-set-hidden" type="checkbox"><span>Mostrar todos los archivos (incluidos ocultos y dotfiles)</span></label>' +
        '</div>' +
        '<button id="m-set-reset-exit" class="m-btn" type="button" style="width:100%">Restaurar «Preguntar siempre al salir»</button>'
      );
      const selTheme = $('m-set-theme');
      const selScale = $('m-set-scale');
      const selDens = $('m-set-density');
      const chkExt = $('m-set-ext');
      const chkHidden = $('m-set-hidden');
      if (selTheme) { selTheme.value = state.appearance.theme; selTheme.onchange = () => { state.appearance.theme = selTheme.value; saveMobileAppearance(); toast('Tema actualizado.'); }; }
      if (selScale) { selScale.value = state.appearance.uiScale || '100'; selScale.onchange = () => { state.appearance.uiScale = selScale.value; saveMobileAppearance(); toast('Tamaño actualizado.'); }; }
      if (selDens) { selDens.value = state.appearance.density; selDens.onchange = () => { state.appearance.density = selDens.value; saveMobileAppearance(); toast('Densidad actualizada.'); }; }
      if (chkExt) { chkExt.checked = !!state.appearance.extensions; chkExt.onchange = () => { state.appearance.extensions = !!chkExt.checked; saveMobileAppearance(); renderVirtualizedRows($('m-list-view'), state.tab === 'recent' ? state.recent : state.entries); }; }
      if (chkHidden) { chkHidden.checked = !!state.appearance.showHidden; chkHidden.onchange = () => { state.appearance.showHidden = !!chkHidden.checked; saveMobileAppearance(); renderList(false); }; }
      const sel = $('m-set-exit');
      const chk = $('m-set-bg-auth');
      const rst = $('m-set-reset-exit');
      if (sel) {
        sel.value = prefs.exitBehavior || 'ask';
        sel.onchange = () => {
          const val = sel.value;
          if (nativeBridge && typeof nativeBridge.setExitBehavior === 'function') nativeBridge.setExitBehavior(val);
          else saveLocalPrefsFallback({ exitBehavior: val });
          toast('Preferencia de salida guardada.');
        };
      }
      if (chk) {
        chk.checked = !!prefs.bgLoopAuthorized;
        chk.onchange = () => {
          const val = !!chk.checked;
          if (nativeBridge && typeof nativeBridge.setBgLoopAuthorized === 'function') nativeBridge.setBgLoopAuthorized(val);
          else saveLocalPrefsFallback({ bgLoopAuthorized: val });
          toast(val ? 'Aviso en segundo plano autorizado.' : 'Aviso en segundo plano desactivado.');
        };
      }
      if (rst) {
        rst.onclick = () => {
          if (sel) sel.value = 'ask';
          if (nativeBridge && typeof nativeBridge.setExitBehavior === 'function') nativeBridge.setExitBehavior('ask');
          else saveLocalPrefsFallback({ exitBehavior: 'ask' });
          toast('Volvés a ver la pregunta al salir.');
        };
      }
    }

    // Invocado por MainActivity.kt si recibe un intent directamente.
    window.__CLICK2READ_OPEN_STANDALONE__ = function (cacheDir, fileName, sizeBytes) {
      const ext = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')).toLowerCase() : '';
      const viewerId = core ? core.classifyViewerExtension(fileName) : 'unsupported';
      openEntry({
        name: fileName,
        relPath: fileName,
        size: Number(sizeBytes || 0),
        ext,
        viewerId,
        category: viewerId,
        editable: false,
        _standaloneRoot: cacheDir
      }, true);
    };

    // Invocado por OnBackPressedCallback de Android antes de cerrar la app.
    function goBack() {
      if (!$('m-exit-modal-bd').hidden) { closeExitPrompt(); return true; }
      if ($('m-sheet-backdrop').classList.contains('open')) { closeSheet(); return true; }
      if (!$('m-viewer-gear-menu').classList.contains('hidden')) { closeViewerGearMenu(); return true; }
      if (state.viewing) {
        if (state.viewerImmersive) { setViewerImmersive(false); return true; }
        closeViewerOverlay();
        return true;
      }
      if (!$('m-perm-explainer').hidden) { $('m-perm-explainer').hidden = true; return true; }
      if (state.selectMode) { exitMobileSelectMode(); return true; }
      if (state.navStack.length > 0) {
        const prev = state.navStack.pop();
        state.tab = prev.tab || 'files';
        state.dir = prev.dir || '';
        persistState();
        renderList(false, { restoreScroll: true });
        return true;
      }
      if (state.tab !== 'files') { state.tab = 'files'; renderList(false, { restoreScroll: true }); return true; }
      if (state.dir) {
        const parts = state.dir.split('/');
        parts.pop();
        state.dir = parts.join('/');
        renderList(false, { restoreScroll: true });
        return true;
      }
      return false;
    }
    window.__CLICK2READ_ON_BACK__ = goBack;

    // Actualización en vivo del puerto/token cuando Android reinicia el motor Go.
    window.__CLICK2READ_UPDATE_ENGINE__ = function (cfg) {
      if (!cfg || !cfg.baseURL || !cfg.token) return;
      const hadEngine = !!(window.__CLICK2READ_ENGINE__ && window.__CLICK2READ_ENGINE__.baseURL);
      window.__CLICK2READ_ENGINE__ = Object.assign({}, window.__CLICK2READ_ENGINE__ || {}, cfg);
      ensureMediaCookie(window.__CLICK2READ_ENGINE__);
      if (window.Click2ReadPacksUI && typeof window.Click2ReadPacksUI.createPacksClient === 'function') {
        window.Click2ReadPacksUI.createPacksClient().fetchCatalog().catch(() => {});
      }
      if (!state.root && cfg.defaultRoot) {
        state.root = cfg.defaultRoot;
        $('m-perm-explainer').hidden = true;
      }
      if (!state.viewing && (!hadEngine || !state.entries.length || !$('m-banner').hidden)) {
        renderList(false);
      }
    };

    // Notificación de permiso concedido / modo reducido desde MainActivity.kt.
    window.__CLICK2READ_SET_ROOT__ = function (rootPath, isReduced) {
      const nextRoot = rootPath || '';
      const changed = nextRoot !== state.root || !!isReduced !== state.reducedMode;
      state.root = nextRoot;
      if (changed) state.dir = '';
      state.reducedMode = !!isReduced;
      $('m-perm-explainer').hidden = true;
      persistState();
      if (changed || !state.entries.length) renderList(false);
    };

    $('m-back').onclick = goBack;
    if ($('m-viewer-close')) $('m-viewer-close').onclick = closeViewerOverlay;
    if ($('m-viewer-prev-file')) $('m-viewer-prev-file').onclick = () => stepMobileViewerFile(-1);
    if ($('m-viewer-next-file')) $('m-viewer-next-file').onclick = () => stepMobileViewerFile(1);
    const mViewerBodyEl = $('m-viewer-body');
    if (mViewerBodyEl && window.Click2ReadViewers && typeof window.Click2ReadViewers.attachSwipe === 'function') {
      const pagedIds = new Set(['pdf', 'pptx', 'odp', 'cbz', 'epub', 'model3d']);
      mViewerBodyEl.addEventListener('click2read-viewer-swipe', (ev) => {
        const dir = ev && ev.detail && Number(ev.detail.dir);
        if (dir === 1 || dir === -1) stepMobileViewerFile(dir);
      });
      window.Click2ReadViewers.attachSwipe(
        mViewerBodyEl,
        () => {
          const curMod = state.viewerActiveEntry ? window.Click2ReadViewers.findForEntry(state.viewerActiveEntry) : null;
          if (!curMod || !pagedIds.has(curMod.id)) stepMobileViewerFile(1);
        },
        () => {
          const curMod = state.viewerActiveEntry ? window.Click2ReadViewers.findForEntry(state.viewerActiveEntry) : null;
          if (!curMod || !pagedIds.has(curMod.id)) stepMobileViewerFile(-1);
        },
        { chainBoundary: false }
      );
    }
    if ($('m-viewer-all-types-toggle')) {
      $('m-viewer-all-types-toggle').checked = !!state.viewerAllTypes;
      $('m-viewer-all-types-toggle').onchange = (ev) => {
        state.viewerAllTypes = !!ev.target.checked;
        try { localStorage.setItem('click2read_viewer_all_types', state.viewerAllTypes ? '1' : '0'); } catch {}
        if (state.viewerActiveEntry) syncMobileViewerQueue(state.viewerActiveEntry, state.viewerSourceEntries);
        toast(state.viewerAllTypes ? 'Ahora las flechas recorren todos los tipos.' : 'Ahora las flechas recorren solo el mismo tipo.');
      };
    }
    if ($('m-viewer-gear-btn')) $('m-viewer-gear-btn').onclick = toggleViewerGearMenu;
    document.addEventListener('click', (ev) => {
      const gm = $('m-viewer-gear-menu');
      const gb = $('m-viewer-gear-btn');
      if (!gm || gm.classList.contains('hidden')) return;
      if (gm.contains(ev.target) || (gb && gb.contains(ev.target))) return;
      closeViewerGearMenu();
    });
    if ($('m-viewer-reveal-btn')) $('m-viewer-reveal-btn').onclick = () => setViewerImmersive(false);
    if ($('m-gear-immersive')) $('m-gear-immersive').onclick = () => { closeViewerGearMenu(); setViewerImmersive(!state.viewerImmersive); };
    if ($('m-gear-bg')) $('m-gear-bg').onclick = () => {
      const order = ['auto', 'dark', 'light'];
      state.viewerThemeOverride = order[(order.indexOf(state.viewerThemeOverride) + 1) % order.length];
      applyViewerTheme();
    };
    if ($('m-exit-cancel')) $('m-exit-cancel').onclick = closeExitPrompt;
    if ($('m-exit-modal-bd')) $('m-exit-modal-bd').onclick = (ev) => { if (ev.target && ev.target.id === 'm-exit-modal-bd') closeExitPrompt(); };
    if ($('m-exit-yes')) $('m-exit-yes').onclick = () => {
      const remember = !!($('m-exit-remember') && $('m-exit-remember').checked);
      const authBg = !!($('m-exit-bg-auth') && $('m-exit-bg-auth').checked);
      closeExitPrompt();
      if (nativeBridge && typeof nativeBridge.performExit === 'function') {
        nativeBridge.performExit('background', remember, authBg);
      } else {
        saveLocalPrefsFallback(Object.assign(
          remember ? { exitBehavior: 'background' } : {},
          authBg ? { bgLoopAuthorized: true } : {}
        ));
        toast('Click2Read quedará en segundo plano.');
      }
    };
    if ($('m-exit-no')) $('m-exit-no').onclick = () => {
      const remember = !!($('m-exit-remember') && $('m-exit-remember').checked);
      closeExitPrompt();
      if (nativeBridge && typeof nativeBridge.performExit === 'function') {
        nativeBridge.performExit('close', remember, false);
      } else {
        if (remember) saveLocalPrefsFallback({ exitBehavior: 'close' });
        toast('Click2Read se cerrará completamente.');
      }
    };
    $('m-up').onclick = () => {
      if (!state.dir) return;
      pushNavState();
      const parts = state.dir.split('/');
      parts.pop();
      state.dir = parts.join('/');
      persistState();
      renderList(false, { restoreScroll: true });
    };
    $('m-search').oninput = () => {
      syncSearchScopeUI();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => renderList(false), 300);
    };
    if ($('m-search-clear')) {
      $('m-search-clear').onclick = () => {
        $('m-search').value = '';
        syncSearchScopeUI();
        persistState();
        renderList(false);
      };
    }
    if ($('m-scope-btn')) {
      $('m-scope-btn').onclick = () => {
        state.scopeAll = !state.scopeAll;
        syncSearchScopeUI();
        persistState();
        renderList(false);
      };
    }
    $('m-sort').onchange = (ev) => {
      const parsed = (core && core.parseSortPreset) ? core.parseSortPreset(ev.target.value) : { sortBy: ev.target.value, desc: false };
      state.sortBy = parsed.sortBy;
      state.desc = parsed.desc;
      persistState();
      renderList(false);
    };
    $('m-load-more').onclick = () => renderList(true);
    $('m-sheet-close').onclick = closeSheet;
    $('m-sheet-cancel').onclick = closeSheet;
    $('m-sheet-backdrop').onclick = (ev) => { if (ev.target && ev.target.id === 'm-sheet-backdrop') closeSheet(); };

    if ($('m-add-btn')) {
      $('m-add-btn').onclick = () => {
        openSheet('Crear o abrir',
          '<button class="m-choice" type="button" data-madd="mkdir"><span class="m-choice-ico">📁</span><span><b>Nueva carpeta</b><small>Crear subcarpeta en la ubicación actual.</small></span><span>›</span></button>' +
          '<button class="m-choice" type="button" data-madd="mkfile"><span class="m-choice-ico">📄</span><span><b>Nuevo archivo</b><small>Crear archivo de texto o nota en esta carpeta.</small></span><span>›</span></button>' +
          '<button class="m-choice green" type="button" data-madd="perm"><span class="m-choice-ico">🔐</span><span><b>Elegir carpeta / permisos</b><small>Acceso completo o modo reducido por carpeta.</small></span><span>›</span></button>'
        );
        const body = $('m-sheet-body');
        body.querySelector('[data-madd="mkdir"]').onclick = async () => {
          closeSheet();
          if (!state.root) { toast('Concedé acceso a una carpeta primero.'); return; }
          const name = await promptSheet('Nueva carpeta', 'Nombre de la nueva carpeta:', 'Nueva carpeta');
          if (!name || !name.trim()) return;
          const rel = state.dir ? state.dir + '/' + name.trim() : name.trim();
          try { await ad.mkdir(state.root, rel); toast('Carpeta creada: ' + rel); renderList(false); } catch (err) { toast(err.message); }
        };
        body.querySelector('[data-madd="mkfile"]').onclick = async () => {
          closeSheet();
          if (!state.root) { toast('Concedé acceso a una carpeta primero.'); return; }
          const name = await promptSheet('Nuevo archivo', 'Nombre del nuevo archivo (ej. notas.txt):', 'notas.txt');
          if (!name || !name.trim()) return;
          const clean = name.trim();
          if (!isSafeMobileName(clean)) { toast('Nombre de archivo inválido.'); return; }
          if (state.entries.some((x) => String(x.name || '').toLowerCase() === clean.toLowerCase())) { toast('Ya existe un elemento con ese nombre.'); return; }
          const rel = state.dir ? state.dir + '/' + clean : clean;
          try { await ad.saveText(state.root, rel, '', { note: 'archivo nuevo' }); toast('Archivo creado: ' + clean); renderList(false); } catch (err) { toast(err.message); }
        };
        body.querySelector('[data-madd="perm"]').onclick = () => {
          closeSheet();
          $('m-perm-explainer').hidden = false;
        };
      };
    }

    if ($('m-more-btn')) {
      $('m-more-btn').onclick = () => {
        openSheet('Vista y opciones',
          '<button class="m-choice" type="button" data-mopt="select"><span class="m-choice-ico">☑</span><span><b>Seleccionar varios</b><small>Copiar, mover, comprimir o eliminar en lote.</small></span><span>›</span></button>' +
          '<button class="m-choice" type="button" data-mopt="view"><span class="m-choice-ico">' + (state.viewMode === 'list' ? '▦' : '☷') + '</span><span><b>' + (state.viewMode === 'list' ? 'Cambiar a Iconos' : 'Cambiar a Lista') + '</b><small>Alternar diseño de la carpeta.</small></span><span>›</span></button>' +
          '<button class="m-choice" type="button" data-mopt="group"><span class="m-choice-ico">◷</span><span><b>' + (state.groupByDate ? 'Quitar grupos por fecha' : 'Agrupar por fecha') + '</b><small>Separar en Hoy, Ayer, Últimos 7 días y Anteriores.</small></span><span>›</span></button>' +
          '<button class="m-choice" type="button" data-mopt="hidden"><span class="m-choice-ico">👁</span><span><b>' + (state.appearance.showHidden !== false ? 'Ocultar dotfiles' : 'Mostrar ocultos y dotfiles') + '</b><small>Ahora se muestran ' + (state.appearance.showHidden !== false ? 'todos los archivos.' : 'solo visibles.') + '</small></span><span>›</span></button>' +
          '<button class="m-choice" type="button" data-mopt="trash"><span class="m-choice-ico">🗑️</span><span><b>Papelera recuperable</b><small>Restaurar o eliminar archivos borrados.</small></span><span>›</span></button>'
        );
        const body = $('m-sheet-body');
        body.querySelector('[data-mopt="select"]').onclick = () => {
          closeSheet();
          if (!state.root) { toast('Concedé acceso a una carpeta primero.'); return; }
          state.selectMode = true;
          state.selected.clear();
          syncMobileBars();
          renderVirtualizedRows($('m-list-view'), state.entries, { preserveScroll: true });
        };
        body.querySelector('[data-mopt="view"]').onclick = () => {
          closeSheet();
          state.viewMode = state.viewMode === 'list' ? 'grid' : 'list';
          persistState();
          renderVirtualizedRows($('m-list-view'), state.tab === 'recent' ? state.recent : state.entries);
        };
        body.querySelector('[data-mopt="group"]').onclick = () => {
          closeSheet();
          state.groupByDate = !state.groupByDate;
          persistState();
          renderVirtualizedRows($('m-list-view'), state.tab === 'recent' ? state.recent : state.entries);
        };
        body.querySelector('[data-mopt="hidden"]').onclick = () => {
          closeSheet();
          state.appearance.showHidden = state.appearance.showHidden === false;
          saveMobileAppearance();
          renderList(false);
        };
        body.querySelector('[data-mopt="trash"]').onclick = () => {
          closeSheet();
          openTrashSheet();
        };
      };
    }
    syncSearchScopeUI();
    renderFilterChips();
    $('m-perm-grant').onclick = () => {
      if (nativeBridge && typeof nativeBridge.requestAllFilesAccess === 'function') {
        nativeBridge.requestAllFilesAccess();
      } else {
        toast('Abrí Configuración de Android › Acceso a todos los archivos para habilitar el explorador completo.');
      }
    };
    $('m-perm-reduced').onclick = () => {
      state.reducedMode = true;
      $('m-perm-explainer').hidden = true;
      if (nativeBridge && typeof nativeBridge.pickReducedFolder === 'function') {
        nativeBridge.pickReducedFolder();
      } else {
        showBanner('Modo reducido activo: solo carpetas elegidas.');
        renderList(false);
      }
    };
    async function openTrashSheet() {
      if (!state.root) { toast('Concedé acceso a carpetas primero.'); return; }
      openSheet('Papelera · Click2Read', '<p class="m-empty">Cargando papelera…</p>');
      const out = $('m-sheet-body');
      try {
        const res = await ad.listTrash(state.root);
        const items = res.items || [];
        out.textContent = '';
        if (!items.length) { out.innerHTML = '<p class="m-empty">La papelera está vacía.</p>'; return; }
        const head = document.createElement('div');
        head.className = 'm-trash-head';
        const cnt = document.createElement('span');
        cnt.textContent = items.length + ' elemento(s) en papelera';
        const bEmpty = document.createElement('button');
        bEmpty.type = 'button'; bEmpty.className = 'm-btn danger'; bEmpty.textContent = '🗑️ Vaciar papelera';
        bEmpty.onclick = async () => {
          if (!await confirmSheet('Vaciar papelera', `¿Eliminar definitivamente los ${items.length} elemento(s)? Esta acción no se puede deshacer.`, 'Vaciar todo')) return;
          await ad.purgeAllTrash(state.root);
          toast('Papelera vaciada');
          openTrashSheet();
        };
        head.append(cnt, bEmpty);
        out.appendChild(head);
        items.forEach((it) => {
          const row = document.createElement('div');
          row.className = 'm-trash-row';
          const info = document.createElement('div');
          info.className = 'm-trash-info';
          info.innerHTML = '<b>' + (it.isDir ? '📁 ' : '📄 ') + esc(it.originalRelPath) + '</b><small>' + esc(it.deletedAt) + '</small>';
          const acts = document.createElement('div');
          acts.className = 'm-trash-acts';
          const bRest = document.createElement('button');
          bRest.type = 'button'; bRest.className = 'm-btn success'; bRest.textContent = '↺ Restaurar';
          bRest.onclick = async () => {
            try { await ad.restoreTrash(state.root, it.id, false); } catch (err) {
              if (err && err.status === 409 && await confirmSheet('Archivo existente', 'Ya existe un elemento en esa ruta. ¿Sobrescribir guardando respaldo?', 'Sobrescribir')) {
                await ad.restoreTrash(state.root, it.id, true);
              } else { toast(err.message); return; }
            }
            toast('Restaurado');
            renderList(false);
            openTrashSheet();
          };
          const bDel = document.createElement('button');
          bDel.type = 'button'; bDel.className = 'm-btn danger'; bDel.textContent = '✕ Eliminar';
          bDel.onclick = async () => {
            if (!await confirmSheet('Eliminar definitivamente', `¿Eliminar definitivamente “${it.name}”?`, 'Eliminar')) return;
            await ad.purgeTrash(state.root, it.id);
            toast('Eliminado definitivamente');
            openTrashSheet();
          };
          acts.append(bRest, bDel);
          row.append(info, acts);
          out.appendChild(row);
        });
      } catch (err) {
        out.textContent = err.message;
      }
    }

    // Barra inferior limpia de 3 accesos (Archivos, Recientes, Más)
    document.querySelectorAll('[data-mtab]').forEach((btn) => {
      btn.onclick = () => {
        const t = btn.getAttribute('data-mtab');
        if (t === 'more') {
          openSheet('Más opciones · Click2Read',
            '<button class="m-choice" type="button" data-mm-settings><span class="m-choice-ico">⚙</span><span><b>Configuración y accesibilidad</b><small>Letra e iconos, tema, ocultos y comportamiento al salir.</small></span><span>›</span></button>' +
            '<button class="m-choice" type="button" data-mm-trash><span class="m-choice-ico">🗑️</span><span><b>Papelera recuperable</b><small>Restaurar o eliminar archivos borrados.</small></span><span>›</span></button>' +
            '<button class="m-choice" type="button" data-mm-perm><span class="m-choice-ico">🔐</span><span><b>Permisos de almacenamiento</b><small>Cambiar entre acceso completo y modo reducido.</small></span><span>›</span></button>' +
            '<div class="m-privacy-box"><span>✓</span><div><b>Click2Read Móvil · Motor local en 127.0.0.1</b><small>Sin internet, sin telemetría ni paquetes opt-in. Todos los visores cargan bajo demanda.</small></div></div>'
          );
          $('m-sheet-body').querySelector('[data-mm-settings]').onclick = () => { closeSheet(); openSettingsSheet(); };
          $('m-sheet-body').querySelector('[data-mm-trash]').onclick = () => { closeSheet(); openTrashSheet(); };
          $('m-sheet-body').querySelector('[data-mm-perm]').onclick = () => { closeSheet(); $('m-perm-explainer').hidden = false; };
          return;
        }
        if (t !== state.tab) pushNavState();
        state.tab = t;
        renderList(false);
      };
    });

    function renderMobileCrumbs(dirPath) {
      const box = $('m-crumbs');
      if (!box) return;
      box.textContent = '';
      const addChip = (label, targetDir, isLast) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'm-crumb-chip' + (isLast ? ' active' : '');
        b.textContent = label;
        b.disabled = !!isLast;
        if (!isLast) {
          b.onclick = () => {
            if (targetDir === state.dir && !state.filterCat && !state.minSize && !state.scopeAll) return;
            pushNavState();
            state.dir = targetDir;
            state.tab = 'files';
            state.filterCat = '';
            state.minSize = 0;
            state.scopeAll = false;
            if ($('m-search')) $('m-search').value = '';
            syncSearchScopeUI();
            renderFilterChips();
            persistState();
            renderList(false);
          };
        }
        box.appendChild(b);
      };
      const parts = String(dirPath || '').split('/').filter(Boolean);
      addChip('Mi dispositivo', '', parts.length === 0);
      let acc = '';
      parts.forEach((p, idx) => {
        const sep = document.createElement('span');
        sep.textContent = '›';
        box.appendChild(sep);
        acc = acc ? (acc + '/' + p) : p;
        addChip(p, acc, idx === parts.length - 1);
      });
      box.scrollLeft = box.scrollWidth;
    }

    document.addEventListener('focusin', (ev) => {
      const tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea') document.body.classList.add('kb-open');
    });
    document.addEventListener('focusout', () => {
      setTimeout(() => {
        const ae = document.activeElement;
        const tag = ae && ae.tagName ? ae.tagName.toLowerCase() : '';
        if (tag !== 'input' && tag !== 'textarea') document.body.classList.remove('kb-open');
      }, 120);
    });

    const onMobileResize = () => {
      persistState();
      if (!state.viewing && $('m-list-view')) {
        if (state.tab === 'recent') renderVirtualizedRows($('m-list-view'), state.recent);
        else if (state.entries && state.entries.length) renderVirtualizedRows($('m-list-view'), state.entries);
      }
    };
    window.addEventListener('orientationchange', onMobileResize);
    window.addEventListener('resize', onMobileResize);
    window.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persistState(); });

    if (window.__CLICK2READ_ENGINE__ && window.__CLICK2READ_ENGINE__.baseURL) {
      ensureMediaCookie(window.__CLICK2READ_ENGINE__);
    }
    renderList(false);
  })();
