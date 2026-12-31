  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }
  (function () {
    const kit = window.FiderKit || (window.Fider && window.Fider.kit);
    const KEYS = (window.Fider && window.Fider.keys) || window.FiderStorageKeys || {};
    const STATE_KEY = KEYS.mobileState || 'fider_mobile_ui_state_v3';
    const PAGE_LIMIT = 200;
    const $ = kit ? kit.$ : (id) => document.getElementById(id);
    const esc = kit ? kit.esc : (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const core = window.FiderCore;
    const ad = window.FiderAdapter;
    const nativeBridge = window.FiderNative || null;

    function loadSavedState() {
      try { return JSON.parse(sessionStorage.getItem(STATE_KEY) || '{}'); } catch { return {}; }
    }
    const saved = loadSavedState();
    const initialRoot = window.__FIDER_ENGINE__?.defaultRoot ?? (nativeBridge ? '' : saved.root || '');
    const initSort = (core && core.parseSortPreset)
      ? core.parseSortPreset(saved.sortPreset || ((saved.sortBy || 'name') + ':' + (saved.desc ? '1' : '0')))
      : { sortBy: saved.sortBy || 'name', desc: !!saved.desc };
    const state = {
      root: initialRoot,
      dir: initialRoot && initialRoot === saved.root ? saved.dir || '' : '',
      tab: 'files', // 'files' | 'recent'
      viewMode: saved.viewMode || 'list',
      sortBy: initSort.sortBy,
      desc: initSort.desc,
      format: saved.format || '',
      filterCat: saved.filterCat || '',
      scopeAll: !!saved.scopeAll,
      minSize: Number(saved.minSize || 0),
      groupByDate: !!saved.groupByDate,
      offset: 0,
      total: 0,
      hasMore: false,
      viewing: false,
      standalone: false,
      entries: [],
      clipboard: null, // { mode: 'copy'|'cut', root, items: [{ relPath, name, isDir }] }
      selectMode: false,
      selected: new Set(),
      pins: (() => { try { const p = JSON.parse(localStorage.getItem('fider_mobile_pins_v1') || '[]'); return Array.isArray(p) ? p.slice(0, 20) : []; } catch { return []; } })(),
      folderSizeCache: new Map(),
      dirScrollMap: new Map(),
      recent: (() => { try { const r = JSON.parse(localStorage.getItem('fider_mobile_recent_v1') || '[]'); return Array.isArray(r) ? r.slice(0, 15) : []; } catch { return []; } })(),
      navStack: [],
      activeHandle: null,
      toolbarDock: null,
      viewerThemeOverride: 'auto',
      viewerAutoTheme: 'dark',
      viewerImmersive: false,
      viewerAllTypes: (() => { try { return localStorage.getItem('fider_viewer_all_types') === '1'; } catch { return false; } })(),
      viewerQueue: [],
      viewerQueueIdx: -1,
      viewerSourceEntries: [],
      viewerActiveEntry: null,
      appearance: (() => {
        try {
          const ap = JSON.parse(localStorage.getItem('fider_mobile_appearance_v1') || '{}');
          const rawScale = String(ap.uiScale || localStorage.getItem('fider_ui_scale') || '100');
          return {
            theme: ['aero', 'mint', 'graphite', 'night'].includes(ap.theme) ? ap.theme : 'aero',
            density: ap.density === 'compact' ? 'compact' : 'normal',
            uiScale: ['100', '115', '130', '145'].includes(rawScale) ? rawScale : '100',
            extensions: ap.extensions !== false,
            showHidden: ap.showHidden === true
          };
        } catch {
          return { theme: 'aero', density: 'normal', uiScale: '100', extensions: true, showHidden: false };
        }
      })(),
      listSeq: 0,
      listing: false
    };
    let searchTimer = null;
    let activeSheetOnClose = null;
    let viewerOpener = null;

    function applyMobileAppearance() {
      const ap = state.appearance;
      document.documentElement.setAttribute('data-fider-theme', ap.theme || 'aero');
      document.documentElement.setAttribute('data-fider-density', ap.density || 'normal');
      document.documentElement.setAttribute('data-ui-scale', ['100', '115', '130', '145'].includes(String(ap.uiScale)) ? String(ap.uiScale) : '100');
    }
    function saveMobileAppearance() {
      try {
        localStorage.setItem('fider_mobile_appearance_v1', JSON.stringify(state.appearance));
        localStorage.setItem('fider_ui_scale', String(state.appearance.uiScale || '100'));
      } catch {}
      applyMobileAppearance();
    }
    applyMobileAppearance();

    function syncMobileViewerQueue(currentEntry, sourceEntries, index) {
      if (Array.isArray(sourceEntries)) state.viewerSourceEntries = sourceEntries;
      const pool = state.viewerSourceEntries || [];
      // Previous/next and the filmstrip already know the position. Keep the
      // source order stable even when opening an item updates Recents.
      const items = state.viewerQueue;
      const q = Number.isInteger(index) && items[index] === currentEntry
        ? { items, index, total: items.length, prev: items[index - 1], next: items[index + 1] }
        : (core && typeof core.buildViewerQueue === 'function')
        ? core.buildViewerQueue(pool, currentEntry && currentEntry.relPath, {
            allTypes: !!state.viewerAllTypes,
            classifyFn: (x) => (window.FiderViewers ? window.FiderViewers.findForEntry(x).id : 'unsupported')
          })
        : { items: currentEntry ? [currentEntry] : [], index: currentEntry ? 0 : -1, total: currentEntry ? 1 : 0, prev: null, next: null };
      state.viewerQueue = q.items || [];
      state.viewerQueueIdx = q.index;
      $('m-viewer-file-nav').hidden = q.total <= 1;
      if ($('m-viewer-prev-file')) $('m-viewer-prev-file').disabled = !q.prev;
      if ($('m-viewer-next-file')) $('m-viewer-next-file').disabled = !q.next;
      if ($('m-viewer-file-counter')) $('m-viewer-file-counter').textContent = q.total > 0 ? (uiText('Archivo ') + (q.index + 1) + uiText(' de ') + q.total) : '';
      if ($('m-viewer-all-types-toggle')) $('m-viewer-all-types-toggle').checked = !!state.viewerAllTypes;
      if ($('m-viewer-nav-mode-hint')) {
        $('m-viewer-nav-mode-hint').textContent = state.viewerAllTypes
          ? uiText('Recorriendo todos los tipos (') + q.total + ')'
          : uiText('Solo archivos del mismo tipo (') + q.total + ')';
      }
    }

    function updateFilmstrip() {
      const strip = $('m-filmstrip');
      const current = state.viewerQueueIdx;
      const queue = state.viewerQueue;
      const visible = state.viewerActiveEntry?.category === 'image' && current >= 0 && queue.length > 1 && !state.viewerAllTypes;
      strip.hidden = !visible;
      $('m-viewer-file-counter').classList.toggle('m-counter-sr', visible);
      if (!visible) { strip.replaceChildren(); return; }
      const start = Math.max(0, Math.min(current - 2, queue.length - 5));
      const nodes = new Map([...strip.children].map(node => [node.dataset.key, node]));
      const buttons = [];
      for (const entry of queue.slice(start, start + 5)) {
        let button = nodes.get(entry.relPath);
        if (!button) {
          button = document.createElement('button');
          button.type = 'button';
          button.dataset.key = entry.relPath;
          button.setAttribute('aria-label', entry.name);
          const img = document.createElement('img');
          img.alt = '';
          img.decoding = 'async';
          img.fetchPriority = 'low';
          img.src = ad.thumbURL(entry._root || state.root, entry.relPath, entry.version);
          button.append(img);
        }
        button.setAttribute('aria-current', String(entry === queue[current]));
        const index = start + buttons.length;
        button.onclick = () => { if (current !== index) openEntry(entry, false, index); };
        buttons.push(button);
      }
      strip.replaceChildren(...buttons);
      const chosen = strip.querySelector('[aria-current=true]');
      if (chosen) strip.scrollLeft = chosen.offsetLeft - (strip.clientWidth - chosen.offsetWidth) / 2;
    }

    function bindReadingSurface(body, id) {
      const progress = $('m-reading-progress');
      if (id === 'pdf') {
        const search = body.querySelector('.v-reader-controls button:last-child');
        if (search?.textContent === uiText('Buscar')) {
          search.classList.add('m-find-icon');
          search.setAttribute('aria-label',uiText('Buscar en el PDF'));
        }
      }
      for (const node of body.querySelectorAll('.v-reader-controls button')) {
        if (node.textContent === uiText('‹ Anterior') || node.textContent === uiText('Siguiente ›')) {
          node.setAttribute('aria-label', node.textContent);
          node.textContent = node.textContent.includes(uiText('Anterior')) ? '‹' : '›';
        }
      }
      progress.hidden = true;
      if (!['text','markdown','epub','docx','odt','rtf','image','cbz','pdf'].includes(id)) return;
      let touch;
      body.addEventListener('pointerdown', ev => {
        touch = ev.isPrimary && ev.button === 0 ? [ev.clientX, ev.clientY, Date.now()] : null;
      });
      body.addEventListener('click', ev => {
        if (!touch || ev.defaultPrevented || ev.__fiderSwipeHandled || Date.now() - touch[2] > 420 ||
            Math.hypot(ev.clientX - touch[0], ev.clientY - touch[1]) > 7 ||
            ev.target.closest('button,a,input,textarea,select,summary,[role=button],.v-toolbar,.v-subpanel,.is-zoomed,[contenteditable]') ||
            !window.getSelection()?.isCollapsed || body.querySelector('.v-subpanel:not(.hidden) .v-find')) return;
        const rect = body.getBoundingClientRect();
        if (Math.abs(ev.clientX - rect.left - rect.width / 2) > rect.width * .2) return;
        if (id === 'image') {
          clearTimeout(body.tapTimer);
          if (ev.detail < 2) body.tapTimer = setTimeout(() => {
            if (body.isConnected && !body.querySelector('.is-zoomed')) setViewerImmersive(!state.viewerImmersive);
          }, 340);
        } else setViewerImmersive(!state.viewerImmersive);
      });
      if (id === 'image' || id === 'cbz') return;
      const pane = body.querySelector('.v-text-pane,.v-epub-reader,.v-docx-render,.v-pdf-stage') || body;
      const update = () => {
        if (!body.isConnected) return;
        const range = pane.scrollHeight - pane.clientHeight;
        progress.hidden = range < 4;
        if (!progress.hidden) progress.style.setProperty('--fraction', Math.max(0, Math.min(1, pane.scrollTop / range)));
      };
      pane.addEventListener('scroll', update, { passive: true });
      const observer = new ResizeObserver(update);
      observer.observe(pane);
      if (pane.firstElementChild) observer.observe(pane.firstElementChild);
      state.toolbarDock?.signal?.addEventListener('abort', () => observer.disconnect(), { once: true });
      update();
    }

    function stepMobileViewerFile(delta) {
      if (!state.viewerQueue.length || state.viewerQueueIdx < 0) return;
      const idx = state.viewerQueueIdx + delta;
      if (idx < 0 || idx >= state.viewerQueue.length) return;
      openEntry(state.viewerQueue[idx], state.standalone, idx);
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
        headers: { 'X-Fider-Token': cfg.token },
        credentials: 'same-origin'
      }).catch(() => {});
    }

    function getLocalPrefs() {
      try {
        if (nativeBridge && typeof nativeBridge.getAppPrefs === 'function') {
          const parsed = JSON.parse(nativeBridge.getAppPrefs() || '{}');
          return {
            exitBehavior: parsed.exitBehavior || 'ask'
          };
        }
      } catch {}
      try {
        const savedPrefs = JSON.parse(localStorage.getItem('fider_mobile_prefs_v1') || '{}');
        return {
          exitBehavior: savedPrefs.exitBehavior || 'ask'
        };
      } catch {}
      return { exitBehavior: 'ask' };
    }

    function saveLocalPrefsFallback(patch) {
      try {
        const cur = JSON.parse(localStorage.getItem('fider_mobile_prefs_v1') || '{}');
        localStorage.setItem('fider_mobile_prefs_v1', JSON.stringify(Object.assign({}, cur, patch)));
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
      const lbl = state.viewerThemeOverride === 'auto' ? uiText('Automático') : (state.viewerThemeOverride === 'dark' ? uiText('Oscuro') : uiText('Claro'));
      if ($('m-gear-bg')) $('m-gear-bg').textContent = uiText('◑ Fondo: ') + lbl;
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
      const restoreFocus = m?.contains(document.activeElement);
      if (m) m.classList.add('hidden');
      if (b) b.setAttribute('aria-expanded', 'false');
      if (restoreFocus) b?.focus({ preventScroll: true });
    }

    function toggleViewerGearMenu() {
      const m = $('m-viewer-gear-menu');
      const b = $('m-viewer-gear-btn');
      if (!m) return;
      const open = m.classList.contains('hidden');
      m.classList.toggle('hidden', !open);
      if (b) b.setAttribute('aria-expanded', String(open));
      if (open) $('m-gear-immersive').focus({ preventScroll: true });
    }

    function setViewerImmersive(on) {
      state.viewerImmersive = !!on;
      $('m-viewer-view').classList.toggle('immersive', state.viewerImmersive);
      $('m-viewer-reveal-bar').classList.toggle('hidden', !state.viewerImmersive);
      if ($('m-gear-immersive')) {
        $('m-gear-immersive').textContent = state.viewerImmersive ? uiText('⤡ Mostrar barra superior') : uiText('⤢ Ocultar barra superior');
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
          format: state.format,
          scopeAll: state.scopeAll,
          minSize: state.minSize,
          groupByDate: state.groupByDate,
          search: ($('m-search') && $('m-search').value) || ''
        }));
      } catch {}
    }
    if (saved.search && $('m-search')) $('m-search').value = saved.search;
    if ($('m-sort')) $('m-sort').value = currentSortPreset();

    function savePins() {
      try { localStorage.setItem('fider_mobile_pins_v1', JSON.stringify(state.pins)); } catch {}
    }

    function isPinned(relPath) {
      return state.pins.some((p) => p.root === state.root && p.relPath === relPath);
    }

    function togglePin(entry) {
      if (!entry || !entry.isDir || !state.root) return;
      if (isPinned(entry.relPath)) {
        state.pins = state.pins.filter((p) => !(p.root === state.root && p.relPath === entry.relPath));
        toast(uiText('Quitado de Favoritos'));
      } else {
        state.pins.unshift({ root: state.root, relPath: entry.relPath, name: entry.name });
        state.pins = state.pins.slice(0, 20);
        toast(uiText('Fijado en Favoritos'));
      }
      savePins();
      renderPinsBar();
    }

    function renderPinsBar() {
      const list = state.pins.filter(p => p.root === state.root);
      document.querySelector('[data-mtab="pins"]').setAttribute('aria-label', uiText('Favoritos, ') + list.length + uiText(' carpetas'));
    }

    function openFavorites() {
      const list = state.pins.filter(p => p.root === state.root);
      openSheet(uiText('Favoritos'), list.length ? '' : ("<p>" + uiText("Usá el menú de una carpeta y elegí «Fijar en Favoritos» para encontrarla acá.") + "</p>"));
      for (const pin of list) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'm-choice';
        btn.append(makeIconNode({ name: pin.name, isDir: true }), document.createTextNode(pin.name));
        btn.onclick = () => {
          closeSheet();
          pushNavState();
          state.tab = 'files';
          state.dir = pin.relPath;
          state.format = ''; state.filterCat = '';
          state.minSize = 0;
          state.scopeAll = false;
          $('m-search').value = '';
          syncSearchScopeUI();
          renderFilterChips();
          renderList(false);
        };
        $('m-sheet-body').append(btn);
      }
    }

    function syncLayout() {
      const grid = state.viewMode === 'grid';
      document.querySelector('.m-shell').classList.toggle('library', grid);
      $('m-layout').setAttribute('aria-label', grid ? uiText('Vista de lista') : uiText('Vista de biblioteca'));
      $('m-layout').querySelector('path').setAttribute('d', grid ? 'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11' : 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z');
      const tag = core.FILTER_CATEGORIES.find(x => x.id === state.filterCat)?.label;
      const active = [state.filterCat && tag, state.minSize && '> 50 MB'].filter(Boolean).join(' · ');
      $('m-filters').classList.toggle('active', !!active);
      $('m-filters').setAttribute('aria-label', active ? uiText('Filtrar archivos, ') + active : uiText('Filtrar archivos'));
      $('m-search').placeholder = active || (grid ? uiText('Biblioteca') : state.dir ? uiText('Buscar') : uiText('Buscar archivos'));
      $('m-crumbs').hidden = !state.dir && state.tab === 'files';
      $('m-pane-title').closest('.m-pane-head').hidden = state.tab === 'files' && !active && !$('m-search').value.trim();
    }

    function toggleLayout() {
      const top = mainScroll.getBoundingClientRect().top;
      const anchor = [...document.querySelectorAll('#m-list-view .m-item-open')].find(el => el.getBoundingClientRect().bottom > top + 1);
      const index = anchor ? Number(anchor.dataset.index) : 0;
      state.viewMode = state.viewMode === 'list' ? 'grid' : 'list';
      syncLayout();
      persistState();
      const host = $('m-list-view');
      renderVirtualizedRows(host, state.entries);
      if (index > 0) {
        const grid = state.viewMode === 'grid';
        const sample = host.querySelector(grid ? '.m-grid-card' : '.m-row');
        if (sample) mainScroll.scrollTop += host.getBoundingClientRect().top - mainScroll.getBoundingClientRect().top +
          Math.floor(index / (grid ? 2 : 1)) * (sample.offsetHeight + (grid ? 8 : 0));
        mainScroll.onscroll?.();
        const target = host.querySelector('[data-index="' + index + '"]');
        if (target) mainScroll.scrollTop += target.getBoundingClientRect().top - top;
      } else mainScroll.scrollTop = 0;
      requestAnimationFrame(loadAhead);
    }

    let formatChoices = [];
    function updateFormats(choices) {
      formatChoices = choices || [];
      const active = formatChoices.find(c => c.id === state.format);
      $('m-subformat').hidden = !formatChoices.length;
      $('m-subformat').textContent = uiText(active?.label) || uiText('Formato');
      $('m-format-clear').hidden = !active;
    }
    function chooseFormat(id) {
      if ($('m-sheet-backdrop').open) closeSheet();
      if (state.format === id) return;
      state.format = id;
      updateFormats(formatChoices);
      persistState();
      renderList(false, { reuse: true });
    }
    $('m-format-clear').onclick = () => chooseFormat('');
    $('m-subformat').onclick = () => {
      const label = core.FILTER_CATEGORIES.find(c => c.id === state.filterCat)?.label;
      openSheet(uiText('Formatos · ') + label, '');
      core.renderFormatChoices($('m-sheet-body'), formatChoices, state.format, chooseFormat);
    };

    function renderFilterChips() {
      const row = $('m-filter-row');
      if (!row) return;
      const cats = (core && core.FILTER_CATEGORIES) || [{ id: '', label: uiText('Todos') }];
      row.textContent = '';
      cats.forEach((c, index) => {
        const b = document.createElement('button');
        b.type = 'button';
        const selected = state.filterCat === c.id && (c.id !== '' || !state.minSize);
        b.className = 'm-filter-chip' + (selected ? ' active' : '');
        b.setAttribute('aria-pressed', String(selected));
        b.textContent = c.label;
        b.onclick = () => {
          const hasQuery = !!(($('m-search') && $('m-search').value) || '').trim();
          if (c.id === '') {
            state.format = ''; state.filterCat = '';
            state.minSize = 0;
            if (!hasQuery) state.scopeAll = false;
          } else if (state.filterCat === c.id) {
            return;
          } else {
            state.format = ''; state.filterCat = c.id;
            if (!state.dir) state.scopeAll = true;
          }
          syncSearchScopeUI();
          persistState();
          renderFilterChips();
          row.children[index]?.focus({ preventScroll: true });
          renderList(false);
        };
        row.appendChild(b);
      });
      const heavy = document.createElement('button');
      heavy.type = 'button';
      heavy.className = 'm-filter-chip is-heavy' + (state.minSize >= 50 * 1024 * 1024 ? ' active' : '');
      heavy.setAttribute('aria-pressed', String(state.minSize >= 50 * 1024 * 1024));
      heavy.textContent = '> 50 MB';
      heavy.onclick = () => {
        const hasQuery = !!(($('m-search') && $('m-search').value) || '').trim();
        if (state.minSize >= 50 * 1024 * 1024) {
          state.minSize = 0;
          if (!state.filterCat && !hasQuery) state.scopeAll = false;
        } else {
          state.minSize = 50 * 1024 * 1024;
          if (!state.dir) state.scopeAll = true;
        }
        syncSearchScopeUI();
        persistState();
        renderFilterChips();
        row.lastElementChild?.focus({ preventScroll: true });
        renderList(false);
      };
      row.appendChild(heavy);
    }

    function syncSearchScopeUI() {
      const scBtn = $('m-scope-btn');
      if (scBtn) {
        scBtn.classList.toggle('active', !!state.scopeAll);
        scBtn.setAttribute('aria-pressed', String(!!state.scopeAll));
        scBtn.textContent = state.scopeAll ? uiText('Dispositivo') : uiText('Esta carpeta');
      }
      const clr = $('m-search-clear');
      const inp = $('m-search');
      if (clr && inp) clr.hidden = !inp.value.trim();
    }

    function toast(msg) {
      $('m-toast').textContent = msg;
      $('m-toast').hidden = false;
      $('m-announcement').textContent = msg;
      clearTimeout(toast._t);
      toast._t = setTimeout(() => { $('m-toast').hidden = true; }, 3200);
    }

    function saveRecentFiles() {
      try { localStorage.setItem('fider_mobile_recent_v1', JSON.stringify(state.recent)); } catch {}
    }

    function updateRecentPaths(root, source, destination, destinationRoot) {
      state.recent = core.remapRecentPaths(state.recent, root, source, destination, destinationRoot);
      saveRecentFiles();
    }

    async function moveTrackedFile(root, source, destination, overwrite, destinationRoot) {
      await ad.move(root, source, destination, overwrite, destinationRoot);
      updateRecentPaths(root, source, destination, destinationRoot);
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
        btn.textContent = uiText('Reintentar');
        btn.onclick = () => {
          btn.disabled = true;
          btn.textContent = uiText('Reconectando…');
          setTimeout(() => {
            try {
              const raw = nativeBridge.ensureEngine();
              const parsed = raw ? JSON.parse(raw) : null;
              if (parsed && parsed.baseURL && parsed.token) {
                window.__FIDER_UPDATE_ENGINE__(parsed);
                return;
              }
            } catch {}
            btn.disabled = false;
            btn.textContent = uiText('Reintentar');
            toast(uiText('El explorador todavía se está preparando.'));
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
      const dialog = $('m-sheet-backdrop');
      if (!dialog.open) dialog.showModal();
      else $('m-sheet-close').focus();
    }
    function closeSheet() {
      const cb = activeSheetOnClose;
      activeSheetOnClose = null;
      $('m-sheet-backdrop').close();
      if (typeof cb === 'function') cb();
    }

    function pickFile() {
      if (typeof nativeBridge?.pickFile === 'function') nativeBridge.pickFile();
      else toast(uiText('El selector de archivos está disponible en la app de Android.'));
    }

    function openStorageSheet() {
      if (state.root) {
        openSheet(uiText('Acceso a archivos'), ("<p>" + uiText("El explorador tiene acceso al almacenamiento compartido. Podés cambiar el permiso en Ajustes de Android.") + "</p>"));
        return;
      }
      openSheet(uiText('Explorar el dispositivo'),
        ("<p>" + uiText("El acceso a todos los archivos permite recorrer carpetas, buscar y organizar el almacenamiento compartido. Fider procesa estos archivos en tu dispositivo.") + "</p>") +
        ("<p>" + uiText("También podés abrir archivos de a uno desde el selector de Android.") + "</p>") +
        ("<button id=\"m-perm-grant\" class=\"m-btn primary\" type=\"button\">" + uiText("Configurar acceso a archivos") + "</button>"));
      $('m-perm-grant').onclick = () => {
        closeSheet();
        if (typeof nativeBridge?.requestAllFilesAccess === 'function') nativeBridge.requestAllFilesAccess();
        else toast(uiText('Configurá el acceso desde la app de Android.'));
      };
    }

    function promptSheet(title, label, defaultVal) {
      return new Promise((resolve) => {
        let done = false;
        const finish = (v) => { if (done) return; done = true; activeSheetOnClose = null; closeSheet(); resolve(v); };
        openSheet(title,
          '<p style="margin:0 0 8px">' + esc(label) + '</p>' +
          '<input id="m-prompt-in" class="m-input" type="text" value="' + esc(defaultVal || '') + '" autocomplete="off">' +
          '<div class="m-card-actions" style="margin-top:10px">' +
            ("<button id=\"m-prompt-ok\" class=\"m-btn primary\" type=\"button\">" + uiText("Aceptar") + "</button>") +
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
            '<button id="m-confirm-ok" class="m-btn primary" type="button">' + esc(okLabel || uiText('Confirmar')) + '</button>' +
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
            title: title || uiText('Audio local'),
            artist: artist || 'Fider'
          });
        } catch {}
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
      const baseName = parts.pop() || uiText('archivo');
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
          const verb = cb.mode === 'cut' ? uiText('Cortado') : uiText('Copiado');
          const lbl = cb.items.length === 1 ? ('“' + cb.items[0].name + '”') : (cb.items.length + uiText(' elementos'));
          const sp = document.createElement('span');
          sp.className = 'm-clip-msg';
          sp.textContent = (cb.mode === 'cut' ? '✂ ' : '📋 ') + verb + ': ' + lbl;
          const bPaste = document.createElement('button');
          bPaste.type = 'button'; bPaste.className = 'm-btn primary'; bPaste.textContent = uiText('Pegar aquí');
          bPaste.onclick = () => pasteMobileClipboard();
          const bCancel = document.createElement('button');
          bCancel.type = 'button'; bCancel.className = 'm-btn'; bCancel.textContent = '✕'; bCancel.setAttribute('aria-label', uiText('Cancelar portapapeles'));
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
          cnt.textContent = state.selected.size + uiText(' seleccionado(s)');
          const bAll = document.createElement('button');
          bAll.type = 'button'; bAll.className = 'm-btn';
          bAll.textContent = (state.selected.size === state.entries.length && state.entries.length > 0) ? uiText('Ninguno') : uiText('Todo');
          bAll.onclick = () => {
            if (state.selected.size === state.entries.length && state.entries.length > 0) state.selected.clear();
            else state.entries.forEach((x) => { if (x.relPath) state.selected.add(x.relPath); });
            syncMobileBars();
            renderVirtualizedRows($('m-list-view'), state.entries);
          };
          const bDone = document.createElement('button');
          bDone.type = 'button'; bDone.className = 'm-btn primary'; bDone.textContent = uiText('Listo');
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
            mkAct('📋', uiText('Copiar'), '', () => setMobileClipboard('copy', getMobileSelectedEntries()), none),
            mkAct('✂', uiText('Cortar'), '', () => setMobileClipboard('cut', getMobileSelectedEntries()), none),
            mkAct('↪', uiText('Mover'), '', () => moveOrCopyMobileEntries(true, getMobileSelectedEntries()), none),
            mkAct('🗜', 'ZIP', '', () => createZipMobile(getMobileSelectedEntries()), none),
            mkAct('🗑', uiText('Eliminar'), 'is-danger', () => trashMobileEntries(getMobileSelectedEntries()), none)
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
      if (!state.root || !list.length) { toast(uiText('Seleccioná al menos un elemento.')); return; }
      state.clipboard = {
        mode: mode === 'cut' ? 'cut' : 'copy',
        root: state.root,
        items: list.map((x) => ({ relPath: x.relPath, name: x.name || x.relPath.split('/').pop(), isDir: !!x.isDir }))
      };
      if (state.selectMode) { state.selectMode = false; state.selected.clear(); }
      syncMobileBars();
      renderVirtualizedRows($('m-list-view'), state.entries);
      toast(`${state.clipboard.mode === 'cut' ? uiText('Cortado(s)') : uiText('Copiado(s)')}: ${list.length === 1 ? '“' + list[0].name + '”' : list.length + uiText(' elementos')}${uiText(". Navegá y tocá «Pegar aquí».")}`);
    }

    async function pasteMobileClipboard() {
      if (!state.clipboard || !state.clipboard.items.length || !state.root) return;
      const cb = state.clipboard;
      const isCut = cb.mode === 'cut';
      const sameRoot = cb.root === state.root;
      const existingSet = new Set(state.entries.map((x) => String(x.name || '').toLowerCase()));
      state.entries.forEach((x) => { if (x.relPath) existingSet.add(x.relPath.toLowerCase()); });
      const fn = isCut ? moveTrackedFile : ad.copy.bind(ad);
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
            if (await confirmSheet(uiText('Destino existente'), `Ya existe “${dstRel}${uiText("”. ¿Sobrescribir guardando respaldo?")}`, uiText('Sobrescribir'))) {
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
        toast(`${isCut ? uiText('Movido(s)') : uiText('Copiado(s)')} ${okCount}${uiText(" elemento(s).")}`);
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
      if (okCount > 0) { toast(okCount === 1 ? uiText('Elemento duplicado') : `${okCount} duplicados`); renderList(false); }
    }

    async function moveOrCopyMobileEntries(isMove, entries) {
      if (!state.root || !entries || !entries.length) return;
      const label = isMove ? uiText('Mover') : uiText('Copiar');
      const fn = isMove ? moveTrackedFile : ad.copy.bind(ad);
      const isSingle = entries.length === 1;
      const singleName = isSingle ? entries[0].name : '';
      const defFile = (isSingle && !isMove) ? singleName.replace(/(\.[^/.]+)?$/, '-copia$1') : (isSingle ? singleName : '');
      const dest = (window.FiderViewers && typeof window.FiderViewers.pickFolderInRoot === 'function')
        ? await window.FiderViewers.pickFolderInRoot(ad, state.root, {
            startDir: state.dir,
            title: isSingle ? `${label} “${singleName}”` : `${label} ${entries.length}${uiText(" elementos")}`,
            defaultFileName: defFile,
            confirmLabel: label + uiText(' aquí')
          })
        : await promptSheet(label, isSingle ? `${uiText("Destino relativo para “")}${singleName}”:` : `${uiText("Carpeta destino para ")}${entries.length}${uiText(" elementos:")}`, state.dir);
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
          if (err && err.status === 409 && await confirmSheet(uiText('Destino existente'), `Ya existe “${dstRel}${uiText("”. ¿Sobrescribir guardando respaldo?")}`, uiText('Sobrescribir'))) {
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
      const defZip = (state.dir ? state.dir + '/' : '') + (entries.length === 1 ? (entries[0].name.replace(/\.[^.]+$/, '') || uiText('archivo')) : uiText('archivos')) + '.zip';
      const dest = await promptSheet(uiText('Crear archivo ZIP'), uiText('Nombre del archivo ZIP:'), defZip);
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
      const dest = await promptSheet(uiText('Extraer ZIP'), uiText('Carpeta destino (vacío para raíz):'), defDir);
      if (dest === null || dest === undefined) return;
      try {
        await ad.archiveExtract(state.root, entry.relPath, String(dest).trim(), false);
        toast(uiText('ZIP extraído.'));
        renderList(false);
      } catch (err) {
        if (err && err.status === 409 && await confirmSheet(uiText('Destino existente'), uiText('Ya existen archivos en ese destino. ¿Sobrescribir?'), uiText('Sobrescribir'))) {
          await ad.archiveExtract(state.root, entry.relPath, String(dest).trim(), true);
          toast(uiText('ZIP extraído.'));
          renderList(false);
        } else { toast(err.message); }
      }
    }

    async function trashMobileEntries(entries) {
      if (!state.root || !entries || !entries.length) return;
      const msg = entries.length === 1
        ? `${uiText("¿Enviar “")}${entries[0].name}” a la papelera recuperable?`
        : `${uiText("¿Enviar ")}${entries.length}${uiText(" elementos a la papelera recuperable?")}`;
      if (!await confirmSheet(uiText('Enviar a la papelera'), msg, uiText('Enviar a papelera'))) return;
      const root = state.root;
      const failed = [];
      for (const item of entries) {
        try {
          await ad.trash(root, item.relPath);
          updateRecentPaths(root, item.relPath, null);
        } catch (err) {
          failed.push(item);
        }
      }
      if (state.selectMode) {
        state.selectMode = failed.length > 0;
        state.selected = new Set(failed.map((item) => item.relPath));
      }
      const moved = entries.length - failed.length;
      toast(moved + ' a la papelera.' + (failed.length ? uiText(' No se movieron: ') + failed.map((item) => item.name).join(', ') + '.' : ''));
      renderList(false);
    }

    function openPropsSheet(entry) {
      const sizeStr = entry.isDir
        ? (core && core.formatFolderMeta ? core.formatFolderMeta(entry) : uiText('Carpeta'))
        : (core ? core.fmtSize(entry.size || 0) : ((entry.size || 0) + ' B'));
      const typeStr = core && core.friendlyFileTypeLabel ? core.friendlyFileTypeLabel(entry) : (entry.isDir ? uiText('Carpeta') : extLabel(entry));
      const exactBytes = entry.isDir ? '' : (' (' + Number(entry.size || 0).toLocaleString(uiText('es-AR')) + ' bytes)');
      openSheet(uiText('Información · ') + entry.name,
        '<div class="m-props-grid">' +
          ("<b>" + uiText("Nombre") + "</b><span>") + esc(entry.name) + '</span>' +
          ("<b>" + uiText("Tipo") + "</b><span>") + esc(typeStr) + '</span>' +
          ("<b>" + uiText("Peso") + "</b><span id=\"m-prop-size\">") + esc(sizeStr + exactBytes) + '</span>' +
          ("<b>" + uiText("Modificado") + "</b><span>") + esc(entry.modTime ? new Date(entry.modTime).toLocaleString(uiText('es-AR'), { dateStyle: 'medium', timeStyle: 'short' }) : (entry.date || '—')) + '</span>' +
          ("<b>" + uiText("Ruta") + "</b><span style=\"word-break:break-all\">") + esc(entry.relPath || '/') + '</span>' +
        '</div>' +
        '<div class="m-card-actions" style="margin-top:12px">' +
          ("<button id=\"m-prop-copy-path\" class=\"m-btn\" type=\"button\">" + uiText("Copiar ruta") + "</button>") +
        '</div>'
      );
      const cpBtn = $('m-prop-copy-path');
      if (cpBtn) {
        cpBtn.onclick = () => {
          const full = state.root ? (state.root.replace(/[\\/]+$/, '') + '/' + (entry.relPath || '')) : (entry.relPath || '');
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(full).catch(() => {});
          toast(uiText('Ruta copiada'));
        };
      }
      if (entry.isDir && state.root && ad && typeof ad.folderSize === 'function') {
        const cacheKey = state.root + '|' + (entry.relPath || '');
        const sizeEl = $('m-prop-size');
        const applySz = (res) => {
          if (!sizeEl) return;
          const total = core ? core.fmtSize(res.size || 0) : ((res.size || 0) + ' B');
          sizeEl.textContent = total + ' (' + (res.files || 0) + ' archivos, ' + (res.dirs || 0) + uiText(' carpetas') + (res.truncated ? ', parcial' : '') + ')';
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
      parts.push(choice('data-mi-open', '', '↗', isDir ? uiText('Abrir carpeta') : uiText('Abrir en visor'), isDir ? uiText('Entrar y explorar sus archivos.') : uiText('Ver en el visor integrado.')));
      if (isDir && entry.relPath && !isRecent) {
        parts.push(choice('data-mi-pin', '', isPinned(entry.relPath) ? '★' : '☆', isPinned(entry.relPath) ? uiText('Quitar de Favoritos') : uiText('Fijar en Favoritos'), uiText('Acceso rápido en la pantalla principal.')));
      }
      if (!isDir) {
        parts.push(choice('data-mi-ext', '', '⧉', uiText('Abrir con app externa'), uiText('Elegir otra aplicación de Android.')));
      }
      if (!isRecent && entry.relPath) {
        parts.push(choice('data-mi-copy', '', '📋', uiText('Copiar'), uiText('Copiar al portapapeles para pegar en otra carpeta.')));
        parts.push(choice('data-mi-cut', '', '✂', uiText('Cortar'), uiText('Mover al pegar en otra carpeta.')));
        parts.push(choice('data-mi-move', '', '↪', uiText('Mover a…'), uiText('Elegir carpeta destino directamente.')));
        parts.push(choice('data-mi-dup', '', '⧉', uiText('Duplicar'), uiText('Crear una copia aquí mismo.')));
        parts.push(choice('data-mi-ren', 'green', '✎', uiText('Renombrar'), uiText('Cambiar el nombre de forma segura.')));
        parts.push(choice('data-mi-zip', '', '🗜️', uiText('Comprimir en ZIP'), uiText('Empaquetar en un archivo .zip.')));
        if (isZip) parts.push(choice('data-mi-unzip', '', '📤', uiText('Extraer ZIP'), uiText('Descomprimir en una carpeta.')));
      }
      parts.push(choice('data-mi-props', '', 'ⓘ', uiText('Información'), isDir ? uiText('Calcular peso total, elementos y ruta.') : uiText('Ver peso exacto, tipo, ruta y fecha.')));
      if (!isRecent && entry.relPath) {
        parts.push(choice('data-mi-trash', '', '🗑️', uiText('Eliminar (Papelera)'), uiText('Podés restaurarlo desde Más › Papelera.')));
      }
      openSheet((isDir ? uiText('Carpeta · ') : '') + entry.name, parts.join(''));
      const body = $('m-sheet-body');
      const bind = (sel, fn) => { const b = body.querySelector(sel); if (b) b.onclick = () => { closeSheet(); fn(); }; };
      bind('[data-mi-open]', () => isDir ? (pushNavState(), $('m-search').value = '', state.format = '', state.filterCat = '', state.minSize = 0, state.scopeAll = false, state.dir = entry.relPath, persistState(), syncSearchScopeUI(), renderFilterChips(), renderList(false)) : openEntry(entry, false));
      bind('[data-mi-pin]', () => togglePin(entry));
      bind('[data-mi-ext]', async () => { try { await ad.openExternal(entry._standaloneRoot || state.root, entry.relPath); } catch (err) { toast(err.message); } });
      bind('[data-mi-copy]', () => setMobileClipboard('copy', [entry]));
      bind('[data-mi-cut]', () => setMobileClipboard('cut', [entry]));
      bind('[data-mi-move]', () => moveOrCopyMobileEntries(true, [entry]));
      bind('[data-mi-dup]', () => duplicateMobileEntries([entry]));
      bind('[data-mi-ren]', async () => {
        const root = state.root;
        const next = await promptSheet(uiText('Renombrar'), `${uiText("Nuevo nombre para “")}${entry.name}”:`, entry.name);
        if (!next || !next.trim() || next.trim() === entry.name) return;
        const name = next.trim();
        try {
          try {
            await ad.rename(root, entry.relPath, name, false);
          } catch (err) {
            if (err.status !== 409) throw err;
            if (!await confirmSheet(uiText('Destino existente'), `Ya existe “${name}${uiText("”. ¿Reemplazar?")}`, uiText('Reemplazar'))) return;
            await ad.rename(root, entry.relPath, name, true);
          }
          const parent = entry.relPath.slice(0, entry.relPath.lastIndexOf('/') + 1);
          updateRecentPaths(root, entry.relPath, parent + name);
          toast(uiText('Renombrado a ') + name);
          renderList(false);
        } catch (err) {
          toast(err.message);
        }
      });
      bind('[data-mi-zip]', () => createZipMobile([entry]));
      bind('[data-mi-unzip]', () => extractZipMobile(entry));
      bind('[data-mi-props]', () => openPropsSheet(entry));
      bind('[data-mi-trash]', () => trashMobileEntries([entry]));
    }

    // Bound simultaneous requests so the photo being opened can always get a connection.
    const pendingThumbs = new Set();
    let loadingThumbs = 0;
    function pumpThumbs() {
      if (state.viewing) return;
      for (const img of pendingThumbs) {
        if (loadingThumbs >= 2) break;
        pendingThumbs.delete(img);
        if (!img.isConnected || !img.dataset.src) continue;
        thumbnails.unobserve(img);
        loadingThumbs++;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          loadingThumbs--;
          pumpThumbs();
        };
        img.addEventListener('load', finish, { once: true });
        img.addEventListener('error', finish, { once: true });
        img.loading = 'eager';
        img.src = img.dataset.src;
        delete img.dataset.src;
      }
    }
    const thumbnails = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting && target.isConnected) pendingThumbs.add(target);
        else pendingThumbs.delete(target);
      }
      pumpThumbs();
    }, { root: document.querySelector('.m-main'), rootMargin: '96px 0px' }) : null;
    function makeIconNode(e) {
      if (e.isDir) {
        const icon = document.createElement('span');
        icon.className = 'folder-icon ' + folderTone(e.name);
        icon.setAttribute('aria-hidden', 'true');
        icon.classList.add("aero-folder");
        return icon;
      }
      const chip = document.createElement('span');
      const badge = (core && core.friendlyFileBadge) ? core.friendlyFileBadge(e) : { label: extLabel(e), tone: 'doc', icon: '📄' };
      chip.className = 'file-chip ' + badge.tone;
      if (/\.(xlsx?|xlsm|xlsb|ods|fods)$/i.test(e.name)) chip.dataset.family = 'excel';
      if (/\.(pptx?|pptm|ppsx?|odp)$/i.test(e.name)) chip.dataset.family = 'ppt';
      chip.dataset.type = e.category || (e.name.split('.').pop() || '').toLowerCase();
      if (e.category === 'image' && state.root) {
        const img = document.createElement('img');
        img.fetchPriority = 'low';
        img.onerror = () => { chip.textContent = badge.label || 'IMG'; };
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = '';
        chip.appendChild(img);
        const url = ad.thumbURL(e._root || state.root, e.relPath, e.version);
        if (thumbnails) {
          img.dataset.src = url;
          thumbnails.observe(img);
        } else img.src = url;
      } else {
        chip.textContent = (e.name.includes('.') ? e.name.split('.').pop() : badge.label).toUpperCase().slice(0, 5);
      }
      return chip;
    }

    const shortDate = new Intl.DateTimeFormat(uiText("es-AR"), { day: "2-digit", month: "short" });
    function renderVirtualizedRows(host, entries, opts) {
      const o = opts || {};
      const scroller = document.querySelector('.m-main');
      if (scroller) scroller.style.overflowAnchor = 'none';
      const savedTop = o.restoreScrollTop != null
        ? Math.max(0, Number(o.restoreScrollTop) || 0)
        : (o.preserveScroll !== false && scroller ? scroller.scrollTop : null);
      const prevMinH = host.style.minHeight;
      if (savedTop !== null && host.offsetHeight > 0) {
        host.style.minHeight = host.offsetHeight + 'px';
      }
      // Limpiar siempre el listener anterior: si no, al salir de una carpeta >120
      // archivos y hacer scroll en otra carpeta o en el menú principal, el cierre
      // viejo repintaba la carpeta anterior.
      if (scroller) scroller.onscroll = null;
      pendingThumbs.clear();
      thumbnails?.disconnect();
      host.textContent = '';
      host.className = state.viewMode === 'grid' ? 'm-grid' : '';
      if (!entries.length) {
        host.style.minHeight = prevMinH;
        const p = document.createElement('p');
        p.className = 'm-empty';
        p.textContent = o.emptyText || uiText('Esta carpeta está vacía.');
        host.appendChild(p);
        return;
      }

      const makeRow = (e, index) => {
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
          mb.setAttribute('aria-label', uiText('Opciones de ') + e.name);
          mb.textContent = '•••';
          mb.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); openItemSheet(e); };
          return mb;
        };
        const handleTap = (ev) => {
          if (state.selectMode && state.tab === 'files' && e.relPath) {
            const nowSelected = !state.selected.has(e.relPath);
            if (nowSelected) state.selected.add(e.relPath);
            else state.selected.delete(e.relPath);
            const control = ev.currentTarget;
            const node = control.parentElement;
            if (node) {
              node.classList.toggle('is-selected', nowSelected);
              control.setAttribute('aria-pressed', String(nowSelected));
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
            pushNavState();
            $('m-search').value = '';
            state.dir = e.relPath;
            persistState();
            renderList(false);
            if (ev.detail === 0) $('m-title').focus({ preventScroll: true });
          } else {
            openEntry(e, false);
          }
        };
        const makeOpenBtn = () => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'm-item-open';
          btn.dataset.index = index ?? entries.indexOf(e);
          btn.setAttribute('aria-label', e.name);
          if (state.selectMode && state.tab === 'files') btn.setAttribute('aria-pressed', String(isChecked));
          btn.onclick = handleTap;
          attachLongPress(btn);
          return btn;
        };

        const isDot = String(e.name || '').startsWith('.');
        const typeTxt = core && core.friendlyFileTypeLabel ? core.friendlyFileTypeLabel(e) : extLabel(e);
        const sizeTxt = e.isDir
          ? (core && core.formatFolderMeta ? core.formatFolderMeta(e) : uiText('Carpeta'))
          : (core ? core.fmtSize(e.size || 0) : ((e.size || 0) + ' B'));
        const timestamp = Date.parse(e.modTime);
        const dateShort = Number.isFinite(timestamp) ? shortDate.format(timestamp) : '';
        if (state.viewMode === 'grid') {
          const card = document.createElement('div');
          card.className = 'm-grid-card' + (isChecked ? ' is-selected' : '') + (isCut ? ' is-cut' : '') + (isDot ? ' is-dotfile' : '');
          card.appendChild(makeOpenBtn());
          if (state.selectMode && state.tab === 'files') {
            const cb = document.createElement('span');
            cb.className = 'm-sel-check' + (isChecked ? ' checked' : '');
            cb.textContent = isChecked ? '✓' : '';
            card.appendChild(cb);
          }
          if (!state.selectMode && e.relPath) card.appendChild(makeMoreBtn());
          const b = document.createElement('b');
          b.textContent = displayMobileName(e);
          const sm = document.createElement('small');
          sm.textContent = e.isDir ? sizeTxt : (sizeTxt + (dateShort ? (' · ' + dateShort) : ''));
          card.append(makeIconNode(e), b, sm);
          return card;
        }
        const row = document.createElement('div');
        row.className = 'm-row' + (state.selectMode ? ' is-selecting' : '') + (isChecked ? ' is-selected' : '') + (isCut ? ' is-cut' : '') + (isDot ? ' is-dotfile' : '');
        const open = makeOpenBtn();
        row.appendChild(open);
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
          : (typeTxt + ' · ' + sizeTxt + (dateShort ? (' · ' + dateShort) : '') + (showRelSub && e.relPath && e.relPath.includes('/') ? (' · ' + e.relPath.split('/').slice(0, -1).join('/')) : ''));
        open.setAttribute('aria-description', sb.textContent);
        body.setAttribute('aria-hidden', 'true');
        body.append(nm, sb);
        const rightWrap = document.createElement('span');
        rightWrap.className = 'm-row-right';
        const trailing = state.selectMode
          ? (() => {
              const cb = document.createElement('span');
              cb.className = 'm-sel-check' + (isChecked ? ' checked' : '');
              cb.textContent = isChecked ? '✓' : '';
              return cb;
            })()
          : (e.relPath ? makeMoreBtn() : (() => {
              const arr = document.createElement('span');
              arr.className = 'm-row-arrow';
              arr.textContent = '›';
              return arr;
            })());
        rightWrap.appendChild(trailing);
        row.append(makeIconNode(e), body, rightWrap);
        return row;
      };

      const shouldGroupDate = (state.tab === 'recent' || state.groupByDate) && state.viewMode === 'list' && entries.length <= 120 && core && core.dateGroupLabel;
      // Virtualización DOM para carpetas de 1.000+ archivos/fotos (≤ 30 nodos activos).
      if (entries.length > 120 && core && core.computeVisibleWindow) {
        const activeSeq = state.listSeq;
        const activeTab = state.tab;
        const activeDir = state.dir;
        if (state.viewMode === 'grid') host.classList.add('m-grid-window');
        const sample = makeRow(entries[0], 0);
        host.append(sample);
        const grid = state.viewMode === 'grid';
        const columns = grid ? 2 : 1;
        const rowHeight = (sample.offsetHeight || 72) + (grid ? 8 : 0);
        pendingThumbs.clear();
      thumbnails?.disconnect();
        sample.remove();
        const updateRows = core.createRowWindow(host, i => makeRow(entries[i], i), row => {
          const img = row.querySelector('img[data-src]');
          if (img) { pendingThumbs.delete(img); thumbnails?.unobserve(img); }
        });
        let paintedWindow = '';
        const paint = (overrideTop) => {
          if (state.listSeq !== activeSeq || state.tab !== activeTab || state.dir !== activeDir) {
            if (scroller && scroller.onscroll === onScrollPaint) scroller.onscroll = null;
            return;
          }
          const top = typeof overrideTop === 'number' ? overrideTop : (scroller ? scroller.scrollTop : window.scrollY);
          const vh = scroller ? scroller.clientHeight : (window.innerHeight || 640);
          const inset = scroller ? host.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop : 0;
          const win = core.computeVisibleWindow(Math.ceil(entries.length / columns), Math.max(0, top - inset), rowHeight, vh, 8);
          const key = win.start + ':' + win.end + ':' + entries.length;
          if (key === paintedWindow) return;
          paintedWindow = key;
          updateRows(grid ? { ...win, start: win.start * columns, end: Math.min(entries.length, win.end * columns),
            padTop: win.padTop, padBottom: win.padBottom } : win);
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
      host.style.minHeight = prevMinH;
      if (savedTop !== null && scroller) scroller.scrollTop = savedTop;
    }

    function syncTabs() {
      document.querySelectorAll('[data-mtab]').forEach((b) => {
        const current = b.getAttribute('data-mtab') === state.tab;
        b.classList.toggle('active', current);
        if (current) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      });
      const filesVisible = state.tab === 'files' && !!state.root;
      const listVisible = filesVisible || state.tab === 'recent';
      $('m-welcome').hidden = state.tab !== 'files' || !!state.root;
      $('m-toolbar').hidden = !filesVisible;
      $('m-search-strip').hidden = !filesVisible;
      $('m-filter-row').hidden = !filesVisible;
      $('m-sort-wrap').hidden = !filesVisible;
      $('m-list-pane').hidden = !listVisible;
      $('m-heading').hidden = !listVisible;
      renderPinsBar();
      syncLayout();
      syncMobileBars();
    }

    function setListLoading(loading, append) {
      state.listing = loading;
      $('m-list-pane').setAttribute('aria-busy', String(loading));
      $('m-list-view').inert = loading && !append;
      $('m-load-more').disabled = loading;
      $('m-load-more').textContent = loading ? uiText('Cargando…') : uiText('Cargar más archivos');
    }

    let listRequest;
    let autoPaused = false;
    const mainScroll = document.querySelector('.m-main');
    function loadAhead() {
      if (autoPaused || state.viewing || state.listing || !state.hasMore || state.tab !== 'files' || !state.root) return;
      if (mainScroll.scrollHeight - mainScroll.scrollTop - mainScroll.clientHeight < Math.max(500, mainScroll.clientHeight)) renderList(true);
    }
    mainScroll.addEventListener('scroll', loadAhead, { passive: true });

    async function renderList(append, opts) {
      if (append && (state.listing || !state.hasMore || state.viewing)) return;
      if (!append) {
        clearTimeout(searchTimer);
        listRequest?.abort();
        state.hasMore = false;
        state.listSeq++;
      }
      autoPaused = false;
      listRequest = new AbortController();
      const seq = state.listSeq;
      const offset = append ? state.offset : 0;
      setListLoading(false);
      if (!append) $('m-load-more-wrap').hidden = true;
      const ro = opts || {};
      if (!append && !ro.reuse) updateFormats([]);
      const scroller = document.querySelector('.m-main');
      const restoreTarget = ro.restoreScroll
        ? (state.dirScrollMap.get(currentScrollKey()) || 0)
        : null;
      if (state.viewing && !append) closeViewerOverlay();
      if (!append && !ro.restoreScroll) {
        if (scroller) {
          scroller.onscroll = null;
          scroller.scrollTop = 0;
        }
      }
      if (!append) syncTabs();
      showBanner('');

      $('m-back').disabled = !state.dir && state.tab === 'files' && !state.navStack.length;
      $('m-up').disabled = !state.dir;
      $('m-back').parentElement.hidden = !state.dir;

      if (state.tab === 'recent') {
        $('m-utilities').append($('m-up'));
        $('m-crumbs').textContent = uiText('Recientes');
        $('m-title').textContent = uiText('Recientes');
        $('m-pane-title').textContent = uiText('Archivos recientes');
        const recent = state.root ? state.recent : [];
        $('m-meta').textContent = recent.length === 1 ? uiText('1 archivo') : recent.length + uiText(' archivos');
        renderVirtualizedRows($('m-list-view'), recent, {
          emptyText: state.root ? uiText('Acá van a aparecer los archivos que abras desde el explorador.') : uiText('El historial del explorador aparece al conceder acceso al dispositivo.'),
        });
        return;
      }
      if (!state.root) return;

      const folderLabel = state.dir ? state.dir.split('/').pop() : uiText('Archivos');
      if (!append) renderMobileCrumbs(state.dir);
      $('m-scope-btn').hidden = !state.dir;
      $('m-title').textContent = folderLabel;
      $('m-pane-title').textContent = state.dir ? uiText('Elementos') : uiText('Archivos');

      if (!window.__FIDER_ENGINE__ || !window.__FIDER_ENGINE__.baseURL) {
        if (nativeBridge && typeof nativeBridge.getEngineConfig === 'function') {
          try {
            const raw = nativeBridge.getEngineConfig();
            const parsed = raw ? JSON.parse(raw) : null;
            if (parsed && parsed.baseURL && parsed.token) {
              window.__FIDER_ENGINE__ = Object.assign({}, window.__FIDER_ENGINE__ || {}, parsed);
            }
          } catch {}
        }
      }
      if (!window.__FIDER_ENGINE__ || !window.__FIDER_ENGINE__.baseURL) {
        showBanner(uiText('Preparando el explorador…'), true);
        renderVirtualizedRows($('m-list-view'), [], { emptyText: uiText('El listado aparecerá cuando esté listo.') });
        return;
      }

      if (!append) {
        state.entries = [];
        state.selected.clear();
        state.selectMode = false;
        syncMobileBars();
        $('m-meta').textContent = uiText('Buscando…');
        renderVirtualizedRows($('m-list-view'), [], { emptyText: uiText('Buscando…') });
      }
      setListLoading(true, append);
      try {
        const q = ($('m-search').value || '').trim();
        const hasTypeOrSizeFilter = !!(state.filterCat || state.minSize > 0);
        const isFiltered = !!(q || hasTypeOrSizeFilter || state.scopeAll);
        const searchDir = state.scopeAll ? '' : state.dir;
        const catObj = core && core.FILTER_CATEGORIES ? core.FILTER_CATEGORIES.find((c) => c.id === state.filterCat) : null;
        if (isFiltered) {
          const scopeLbl = state.scopeAll ? uiText('Inicio') : folderLabel;
          const parts = [];
          if (catObj && catObj.id) parts.push(catObj.label);
          if (state.minSize > 0) parts.push('> ' + (core ? core.fmtSize(state.minSize) : state.minSize));
          if (q) parts.push('“' + q + '”');
          $('m-pane-title').textContent = (parts.length ? parts.join(' · ') : uiText('Todos los archivos')) + (state.dir ? ' en ' + scopeLbl : '');
        }
        const search = preview => ad.search(state.root, {
              preview,
              dir: searchDir,
              query: q,
              category: state.filterCat,
              format: state.format, reuse: !!ro.reuse, hideDots: state.appearance.showHidden === false,
              minSize: state.minSize,
              filesOnly: hasTypeOrSizeFilter,
              sortBy: state.sortBy,
              desc: state.desc,
              offset,
              pages: true, signal: listRequest.signal, limit: state.filterCat ? 48 : PAGE_LIMIT
            });
        let res = isFiltered
          ? await search(!append && !!state.filterCat)
          : await ad.list(state.root, {
              dir: state.dir,
              sortBy: state.sortBy,
              desc: state.desc,
              offset,
              pages: true, signal: listRequest.signal, limit: append ? PAGE_LIMIT : 48
            });
        if (seq !== state.listSeq) return;
        const showAll = state.appearance.showHidden !== false;
        if (res.pending) {
          state.entries = res.entries.filter(x => showAll || !x.name.startsWith('.'));
          if (state.entries.length) {
            $('m-meta').textContent = uiText('Primeros resultados · Buscando más…');
            renderVirtualizedRows($('m-list-view'), state.entries);
            $('m-list-view').inert = false;
          }
          res = await search(false);
          if (seq !== state.listSeq) return;
        }
        if (!append) updateFormats(res.formats);
        const received = res.entries || [];
        const batch = showAll ? received : received.filter((x) => !String(x.name || '').startsWith('.'));
        if (append) state.entries.push(...batch);
        else state.entries = batch;
        const rawTotal = Number(res.total) || state.entries.length;
        state.total = showAll || res.formats?.length ? rawTotal : state.entries.length;
        state.offset = res.nextOffset || offset + received.length;
        state.hasMore = !!res.hasMore && state.offset > offset;
        $('m-load-more-wrap').hidden = !state.hasMore;
        const partialTxt = res.truncated ? ' (parcial)' : '';
        $('m-meta').textContent = state.hasMore
          ? (showAll || res.formats?.length ? state.entries.length + uiText(' de ') + rawTotal : state.entries.length + uiText(' cargados')) + partialTxt
          : state.total + (state.total === 1 ? uiText(' elemento') : uiText(' elementos')) + partialTxt;
        if (append && mainScroll.onscroll && $('m-list-view').childElementCount > 1) {
          mainScroll.onscroll();
        } else renderVirtualizedRows($('m-list-view'), state.entries, {
          preserveScroll: !!append,
          restoreScrollTop: restoreTarget,
          emptyText: state.hasMore ? uiText('Buscando archivos visibles…')
            : (isFiltered ? uiText('No encontramos archivos con esta búsqueda y estos filtros.') : uiText('Esta carpeta está vacía.'))
        });
        if (state.format && res.formats && !state.hasMore) {
          $('m-meta').textContent = rawTotal + uiText(' de ') + res.formats.reduce((sum, item) => sum + item.count, 0);
        }
        if (isFiltered) $('m-announcement').textContent = rawTotal
          ? uiText('Resultados de búsqueda: ') + state.entries.length + uiText(' visibles.')
          : uiText('Sin resultados.');
        if (state.viewing && !state.standalone) {
          syncMobileViewerQueue(state.viewerActiveEntry, state.entries);
          updateFilmstrip();
        }
        if (!append) persistState();
        if (state.hasMore) requestAnimationFrame(loadAhead);
      } catch (err) {
        if (seq !== state.listSeq) return;
        autoPaused = true;
        if (!append) {
          state.entries = [];
          state.hasMore = false;
          $('m-meta').textContent = '';
          renderVirtualizedRows($('m-list-view'), [], { emptyText: uiText('No pudimos mostrar esta ubicación.') });
        }
        showBanner(append ? uiText('No pudimos cargar más archivos.') : uiText('No pudimos abrir esta ubicación.'), !append);
        $('m-announcement').textContent = $('m-banner').textContent;
      } finally {
        if (seq === state.listSeq) setListLoading(false);
      }
    }

    async function openEntry(e, isStandalone, queueIndex) {
      const sourceEntries = Number.isInteger(queueIndex) ? state.viewerSourceEntries : (isStandalone ? [e] : (state.tab === 'recent' ? state.recent : state.entries));
      if (!state.viewing) viewerOpener = document.activeElement;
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
        state.recent = [{ ...e, _root: (state.tab === 'recent' && e._root) || state.root }].concat(state.recent.filter((x) => x.relPath !== e.relPath)).slice(0, 15);
        saveRecentFiles();
      }
      $('m-viewer-view').hidden = false;
      document.querySelector('.m-shell').inert = true;
      $('m-viewer-close').focus({ preventScroll: true });
      $('m-viewer-title').textContent = e.name || uiText('Archivo');
      const mod = window.FiderViewers.findForEntry(e);
      state.viewerActiveEntry = e;
      $('m-format').textContent = [extLabel(e), core.fmtSize(e.size || 0)].join(' · ');
      $('m-viewer-view').dataset.reader = mod.id;
      $('m-reading-progress').hidden = true;
      $('m-filmstrip').hidden = true;
      $('m-viewer-file-counter').classList.remove('m-counter-sr');
      applyViewerTheme(window.FiderViewers.viewerSurfaceTheme ? window.FiderViewers.viewerSurfaceTheme(mod.id) : 'dark');
      syncMobileViewerQueue(e, sourceEntries, queueIndex);
      $('m-viewer-head').textContent = (isStandalone ? uiText('Solo lectura · ') : '') +
        (core ? core.fmtSize(e.size || 0) : ((e.size || 0) + ' B')) + ' · ' + mod.nombre;

      const rootToUse = e._standaloneRoot || (state.tab === 'recent' && e._root) || state.root;
      const dlUrl = ad.fileURL(rootToUse, e.relPath, true);
      if (window.FiderViewers && typeof window.FiderViewers.populateViewerGearTools === 'function') {
        window.FiderViewers.populateViewerGearTools(
          $('m-viewer-gear-menu'),
          e,
          {
            root: rootToUse, adapter: ad, standalone: !!isStandalone, notificar: toast,
            onQuickSave: (saved) => {
              Object.assign(e, saved);
              return openEntry(e, false);
            }
          },
          {
            onAction: closeViewerGearMenu,
            downloadUrl: dlUrl,
            fontSlot: $('m-viewer-font-slot'),
            toolsSlot: $('m-viewer-tools-host')
          }
        );
      }

      const previousBody = $('m-viewer-body');
      const body = previousBody.cloneNode(false);
      previousBody.replaceWith(body);
      bindViewerSwipe(body);
      if (window.FiderViewers && typeof window.FiderViewers.dockViewerToolbars === 'function') {
        state.toolbarDock = window.FiderViewers.dockViewerToolbars(
          body,
          $('m-viewer-tools-slot'),
          updateViewerToolsBadge,
          closeViewerToolsDrawer
        );
      }
      if (e.category === 'audio') updateMediaSession(e.name, 'Fider');
      try {
        const handle = await window.FiderViewers.openWithFeedback(mod,
          body,
          Object.assign({}, e, { url: ad.fileURL(rootToUse, e.relPath, false) }),
          {
            root: rootToUse,
            adapter: ad,
            signal: state.toolbarDock?.signal,
            puedeGuardar: !isStandalone && !!e.editable,
            notificar: toast,
            onRefresh: () => renderList(false)
          }
        );
        if (!body.isConnected) {
          handle?.cerrar?.();
          return;
        }
        state.activeHandle = handle;
        bindReadingSurface(body, mod.id);
        updateFilmstrip();
        if (state.toolbarDock) state.toolbarDock.sync();
      } catch (err) {
        if (!body.isConnected) return;
        window.FiderViewers.showOpenError(body, err, () => openEntry(e, isStandalone));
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
      state.viewerActiveEntry = null;
      state.viewerQueue = [];
      state.viewerSourceEntries = [];
      $('m-filmstrip').replaceChildren();
      state.viewing = false;
      pumpThumbs();
      state.standalone = false;
      $('m-viewer-view').hidden = true;
      const body = $('m-viewer-body');
      body.replaceWith(body.cloneNode(false));
      document.querySelector('.m-shell').inert = false;
      if (viewerOpener?.isConnected) viewerOpener.focus({ preventScroll: true });
      viewerOpener = null;
      requestAnimationFrame(loadAhead);
    }

    function closeExitPrompt() {
      const bd = $('m-exit-modal-bd');
      if (bd) bd.hidden = true;
    }

    window.__FIDER_SHOW_EXIT_PROMPT__ = function () {
      const bd = $('m-exit-modal-bd');
      const rem = $('m-exit-remember');
      if (!bd) return false;
      if (rem) rem.checked = false;
      bd.hidden = false;
      return true;
    };

    function openSettingsSheet() {
      const prefs = getLocalPrefs();
      openSheet(uiText('Configuración · Fider'),
        '<div class="m-settings-row">' +
          ("<strong>" + uiText("Al salir de la app") + "</strong>") +
          ("<small>" + uiText("Evitá que se acumulen instancias al cerrar o volver atrás desde la raíz.") + "</small>") +
          ("<select id=\"m-set-exit\" class=\"m-input\" aria-label=\"" + uiText("Comportamiento al salir") + "\">") +
            ("<option value=\"ask\">" + uiText("Preguntar siempre") + "</option>") +
            ("<option value=\"background\">" + uiText("Mantener en segundo plano") + "</option>") +
            ("<option value=\"close\">" + uiText("Cerrar completamente") + "</option>") +
          '</select>' +
        '</div>' +
        '<div class="m-settings-row">' +
          ("<strong>" + uiText("Apariencia, accesibilidad y lista") + "</strong>") +
          ("<small>" + uiText("Tema visual, tamaño de letra e iconos, densidad y visibilidad de archivos.") + "</small>") +
          '<select data-language aria-label="Idioma / Language" class="m-input"><option value="es" lang="es">Español</option><option value="en" lang="en">English</option></select>' +
          ("<select id=\"m-set-theme\" class=\"m-input\" aria-label=\"" + uiText("Tema") + "\">") +
            ("<option value=\"aero\">" + uiText("Fider · Marfil") + "</option>") +
            ("<option value=\"mint\">" + uiText("Menta") + "</option>") +
            ("<option value=\"graphite\">" + uiText("Grafito") + "</option>") +
            ("<option value=\"night\">" + uiText("Noche") + "</option>") +
          '</select>' +
          ("<select id=\"m-set-scale\" class=\"m-input\" aria-label=\"" + uiText("Tamaño de letra e iconos") + "\">") +
            ("<option value=\"100\">" + uiText("Letra e iconos: Normal (100%)") + "</option>") +
            ("<option value=\"115\">" + uiText("Letra e iconos: Grande (115%)") + "</option>") +
            ("<option value=\"130\">" + uiText("Letra e iconos: Muy grande (130%)") + "</option>") +
            ("<option value=\"145\">" + uiText("Letra e iconos: Extra (145%)") + "</option>") +
          '</select>' +
          ("<select id=\"m-set-density\" class=\"m-input\" aria-label=\"" + uiText("Densidad") + "\">") +
            ("<option value=\"normal\">" + uiText("Densidad cómoda") + "</option>") +
            ("<option value=\"compact\">" + uiText("Densidad compacta") + "</option>") +
          '</select>' +
          ("<label class=\"m-exit-check\"><input id=\"m-set-ext\" type=\"checkbox\"><span>" + uiText("Mostrar extensiones (.jpg, .pdf)") + "</span></label>") +
          ("<label class=\"m-exit-check\"><input id=\"m-set-hidden\" type=\"checkbox\"><span>" + uiText("Mostrar todos los archivos (incluidos ocultos y dotfiles)") + "</span></label>") +
        '</div>' +
        ("<button id=\"m-set-reset-exit\" class=\"m-btn\" type=\"button\" style=\"width:100%\">" + uiText("Restaurar «Preguntar siempre al salir»") + "</button>")
      );
      globalThis.FiderLanguage?.sync();
      const selTheme = $('m-set-theme');
      const selScale = $('m-set-scale');
      const selDens = $('m-set-density');
      const chkExt = $('m-set-ext');
      const chkHidden = $('m-set-hidden');
      if (selTheme) { selTheme.value = state.appearance.theme; selTheme.onchange = () => { state.appearance.theme = selTheme.value; saveMobileAppearance(); toast(uiText('Tema actualizado.')); }; }
      if (selScale) { selScale.value = state.appearance.uiScale || '100'; selScale.onchange = () => { state.appearance.uiScale = selScale.value; saveMobileAppearance(); toast(uiText('Tamaño actualizado.')); }; }
      if (selDens) { selDens.value = state.appearance.density; selDens.onchange = () => { state.appearance.density = selDens.value; saveMobileAppearance(); toast(uiText('Densidad actualizada.')); }; }
      if (chkExt) { chkExt.checked = !!state.appearance.extensions; chkExt.onchange = () => { state.appearance.extensions = !!chkExt.checked; saveMobileAppearance(); renderVirtualizedRows($('m-list-view'), state.tab === 'recent' ? state.recent : state.entries); }; }
      if (chkHidden) { chkHidden.checked = !!state.appearance.showHidden; chkHidden.onchange = () => { state.appearance.showHidden = !!chkHidden.checked; saveMobileAppearance(); renderList(false); }; }
      const sel = $('m-set-exit');
      const rst = $('m-set-reset-exit');
      if (sel) {
        sel.value = prefs.exitBehavior || 'ask';
        sel.onchange = () => {
          const val = sel.value;
          if (nativeBridge && typeof nativeBridge.setExitBehavior === 'function') nativeBridge.setExitBehavior(val);
          else saveLocalPrefsFallback({ exitBehavior: val });
          toast(uiText('Preferencia de salida guardada.'));
        };
      }
      if (rst) {
        rst.onclick = () => {
          if (sel) sel.value = 'ask';
          if (nativeBridge && typeof nativeBridge.setExitBehavior === 'function') nativeBridge.setExitBehavior('ask');
          else saveLocalPrefsFallback({ exitBehavior: 'ask' });
          toast(uiText('Volvés a ver la pregunta al salir.'));
        };
      }
    }

    // Invocado por MainActivity.kt si recibe un intent directamente.
    window.__FIDER_OPEN_STANDALONE__ = function (cacheDir, fileName, sizeBytes) {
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
      if (window.FiderQuickEdit?.back()) return true;
      if (!$('m-exit-modal-bd').hidden) { closeExitPrompt(); return true; }
      if ($('m-sheet-backdrop').open) { closeSheet(); return true; }
      if (!$('m-viewer-gear-menu').classList.contains('hidden')) { closeViewerGearMenu(); return true; }
      if (state.viewing) {
        if (window.FiderViewers.closeReaderSearch($('m-viewer-body'))) return true;
        if (state.viewerImmersive) { setViewerImmersive(false); return true; }
        closeViewerOverlay();
        return true;
      }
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
    window.__FIDER_ON_BACK__ = goBack;

    // Actualización en vivo del puerto/token cuando Android reinicia el motor Go.
    window.__FIDER_UPDATE_ENGINE__ = function (cfg) {
      if (!cfg || !cfg.baseURL || !cfg.token) return;
      const hadEngine = !!(window.__FIDER_ENGINE__ && window.__FIDER_ENGINE__.baseURL);
      window.__FIDER_ENGINE__ = Object.assign({}, window.__FIDER_ENGINE__ || {}, cfg);
      ensureMediaCookie(window.__FIDER_ENGINE__);
      if (window.FiderPacksUI && typeof window.FiderPacksUI.createPacksClient === 'function') {
        window.FiderPacksUI.createPacksClient().fetchCatalog().catch(() => {});
      }
      if (typeof cfg.defaultRoot === 'string' && cfg.defaultRoot !== state.root) {
        window.__FIDER_SET_ROOT__(cfg.defaultRoot);
        return;
      }
      if (!state.viewing && (!hadEngine || !state.entries.length || !$('m-banner').hidden)) {
        renderList(false);
      }
    };

    // Notificación de cambio en el permiso de almacenamiento desde MainActivity.kt.
    window.__FIDER_SET_ROOT__ = function (rootPath) {
      const nextRoot = rootPath || '';
      if (nextRoot === state.root) return;
      if ($('m-sheet-backdrop').open) closeSheet();
      state.root = nextRoot;
      state.dir = '';
      state.tab = 'files';
      state.navStack.length = 0;
      state.clipboard = null;
      state.selectMode = false;
      state.selected.clear();
      state.entries = [];
      state.hasMore = false;
      $('m-search').value = '';
      pendingThumbs.clear();
      thumbnails?.disconnect();
      $('m-list-view').textContent = '';
      syncSearchScopeUI();
      persistState();
      renderList(false);
    };

    $('m-back').onclick = goBack;
    if ($('m-viewer-close')) $('m-viewer-close').onclick = closeViewerOverlay;
    if ($('m-viewer-prev-file')) $('m-viewer-prev-file').onclick = () => stepMobileViewerFile(-1);
    if ($('m-viewer-next-file')) $('m-viewer-next-file').onclick = () => stepMobileViewerFile(1);
    function bindViewerSwipe(body) {
      if (typeof window.FiderViewers?.attachSwipe !== 'function') return;
      const pagedIds = new Set(['pdf', 'pptx', 'odp', 'cbz', 'epub', 'model3d']);
      body.addEventListener('fider-viewer-swipe', (ev) => {
        const dir = ev && ev.detail && Number(ev.detail.dir);
        if (dir === 1 || dir === -1) stepMobileViewerFile(dir);
      });
      window.FiderViewers.attachSwipe(
        body,
        () => {
          const curMod = state.viewerActiveEntry ? window.FiderViewers.findForEntry(state.viewerActiveEntry) : null;
          if (!curMod || !pagedIds.has(curMod.id)) stepMobileViewerFile(1);
        },
        () => {
          const curMod = state.viewerActiveEntry ? window.FiderViewers.findForEntry(state.viewerActiveEntry) : null;
          if (!curMod || !pagedIds.has(curMod.id)) stepMobileViewerFile(-1);
        },
        { chainBoundary: false }
      );
    }
    if ($('m-viewer-all-types-toggle')) {
      $('m-viewer-all-types-toggle').checked = !!state.viewerAllTypes;
      $('m-viewer-all-types-toggle').onchange = (ev) => {
        state.viewerAllTypes = !!ev.target.checked;
        try { localStorage.setItem('fider_viewer_all_types', state.viewerAllTypes ? '1' : '0'); } catch {}
        if (state.viewerActiveEntry) syncMobileViewerQueue(state.viewerActiveEntry, state.viewerSourceEntries);
        updateFilmstrip();
        toast(state.viewerAllTypes ? uiText('Ahora las flechas recorren todos los tipos.') : uiText('Ahora las flechas recorren solo el mismo tipo.'));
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
    $('m-viewer-reveal-btn').onclick = () => {
      setViewerImmersive(false);
      $('m-viewer-gear-btn').focus({ preventScroll: true });
    };
    $('m-gear-immersive').onclick = () => {
      closeViewerGearMenu();
      setViewerImmersive(true);
      $('m-viewer-reveal-btn').focus({ preventScroll: true });
    };
    if ($('m-gear-bg')) $('m-gear-bg').onclick = () => {
      const order = ['auto', 'dark', 'light'];
      state.viewerThemeOverride = order[(order.indexOf(state.viewerThemeOverride) + 1) % order.length];
      applyViewerTheme();
    };
    if ($('m-exit-cancel')) $('m-exit-cancel').onclick = closeExitPrompt;
    if ($('m-exit-modal-bd')) $('m-exit-modal-bd').onclick = (ev) => { if (ev.target && ev.target.id === 'm-exit-modal-bd') closeExitPrompt(); };
    if ($('m-exit-yes')) $('m-exit-yes').onclick = () => {
      const remember = !!($('m-exit-remember') && $('m-exit-remember').checked);
      closeExitPrompt();
      if (nativeBridge && typeof nativeBridge.performExit === 'function') {
        nativeBridge.performExit('background', remember);
      } else {
        if (remember) saveLocalPrefsFallback({ exitBehavior: 'background' });
        toast(uiText('Fider quedará en segundo plano.'));
      }
    };
    if ($('m-exit-no')) $('m-exit-no').onclick = () => {
      const remember = !!($('m-exit-remember') && $('m-exit-remember').checked);
      closeExitPrompt();
      if (nativeBridge && typeof nativeBridge.performExit === 'function') {
        nativeBridge.performExit('close', remember);
      } else {
        if (remember) saveLocalPrefsFallback({ exitBehavior: 'close' });
        toast(uiText('Fider se cerrará completamente.'));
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
      state.hasMore = false;
      if (!$('m-search').value.trim()) { renderList(false); return; }
      searchTimer = setTimeout(() => renderList(false), 300);
    };
    $('m-search').onkeydown = (ev) => {
      if (ev.key !== 'Enter' && ev.key !== 'Escape') return;
      ev.preventDefault();
      clearTimeout(searchTimer);
      if (ev.key === 'Escape') $('m-search').value = '';
      syncSearchScopeUI();
      renderList(false);
    };
    if ($('m-search-clear')) {
      $('m-search-clear').onclick = () => {
        clearTimeout(searchTimer);
        $('m-search').value = '';
        syncSearchScopeUI();
        $('m-search').focus({ preventScroll: true });
        persistState();
        renderList(false);
      };
    }
    if ($('m-scope-btn')) {
      $('m-scope-btn').onclick = () => {
        if ($('m-sheet-backdrop').open) closeSheet();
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
    $('m-sheet-backdrop').oncancel = (ev) => { ev.preventDefault(); closeSheet(); };
    $('m-open-file').onclick = pickFile;
    $('m-layout').onclick = toggleLayout;
    $('m-filters').onclick = () => {
      openSheet(uiText('Filtrar archivos'), '');
      const chips = $('m-filter-row');
      const scope = $('m-scope-btn');
      $('m-sheet-body').append(scope, chips);
      activeSheetOnClose = () => {
        $('m-filter-home').append(chips);
        $('m-utilities').append(scope);
      };
    };
    $('m-filter-row').addEventListener('click', ev => {
      if (ev.target.closest('button') && $('m-sheet-backdrop').open) closeSheet();
    });
    $('m-open-picker').onclick = pickFile;
    $('m-explore-device').onclick = openStorageSheet;

    if ($('m-add-btn')) {
      $('m-add-btn').onclick = () => {
        openSheet(uiText('Crear en esta carpeta'),
          ("<button class=\"m-choice\" type=\"button\" data-madd=\"mkdir\"><span class=\"m-choice-ico\">📁</span><span><b>" + uiText("Nueva carpeta") + "</b><small>" + uiText("Crear subcarpeta en la ubicación actual.") + "</small></span><span>›</span></button>") +
          ("<button class=\"m-choice\" type=\"button\" data-madd=\"mkfile\"><span class=\"m-choice-ico\">📄</span><span><b>" + uiText("Nuevo archivo") + "</b><small>" + uiText("Crear un archivo de texto vacío.") + "</small></span><span>›</span></button>")
        );
        const body = $('m-sheet-body');
        body.querySelector('[data-madd="mkdir"]').onclick = async () => {
          closeSheet();
          if (!state.root) { toast(uiText('Concedé acceso a una carpeta primero.')); return; }
          const name = await promptSheet(uiText('Nueva carpeta'), uiText('Nombre de la nueva carpeta:'), uiText('Nueva carpeta'));
          if (!name || !name.trim()) return;
          const rel = state.dir ? state.dir + '/' + name.trim() : name.trim();
          try { await ad.mkdir(state.root, rel); toast(uiText('Carpeta creada: ') + rel); renderList(false); } catch (err) { toast(err.message); }
        };
        body.querySelector('[data-madd="mkfile"]').onclick = async () => {
          closeSheet();
          if (!state.root) { toast(uiText('Concedé acceso a una carpeta primero.')); return; }
          const name = await promptSheet(uiText('Nuevo archivo'), uiText('Nombre del nuevo archivo (ej. notas.txt):'), 'notas.txt');
          if (!name || !name.trim()) return;
          const clean = name.trim();
          if (!isSafeMobileName(clean)) { toast(uiText('Nombre de archivo inválido.')); return; }
          if (state.entries.some((x) => String(x.name || '').toLowerCase() === clean.toLowerCase())) { toast(uiText('Ya existe un elemento con ese nombre.')); return; }
          const rel = state.dir ? state.dir + '/' + clean : clean;
          try { await ad.saveText(state.root, rel, '', { note: uiText('archivo nuevo') }); toast(uiText('Archivo creado: ') + clean); renderList(false); } catch (err) { toast(err.message); }
        };
      };
    }

    if ($('m-more-btn')) {
      $('m-more-btn').onclick = () => {
        openSheet(uiText('Vista y opciones'),
          ("<button class=\"m-choice\" type=\"button\" data-mopt=\"select\"><span class=\"m-choice-ico\">☑</span><span><b>" + uiText("Seleccionar varios") + "</b><small>" + uiText("Copiar, mover, comprimir o eliminar en lote.") + "</small></span><span>›</span></button>") +
          '<button class="m-choice" type="button" data-mopt="view"><span class="m-choice-ico">' + (state.viewMode === 'list' ? '▦' : '☷') + '</span><span><b>' + (state.viewMode === 'list' ? uiText('Cambiar a Iconos') : uiText('Cambiar a Lista')) + ("</b><small>" + uiText("Alternar diseño de la carpeta.") + "</small></span><span>›</span></button>") +
          '<button class="m-choice" type="button" data-mopt="group"><span class="m-choice-ico">◷</span><span><b>' + (state.groupByDate ? uiText('Quitar grupos por fecha') : uiText('Agrupar por fecha')) + ("</b><small>" + uiText("Separar en Hoy, Ayer, Últimos 7 días y Anteriores.") + "</small></span><span>›</span></button>") +
          '<button class="m-choice" type="button" data-mopt="hidden"><span class="m-choice-ico">👁</span><span><b>' + (state.appearance.showHidden !== false ? uiText('Ocultar dotfiles') : uiText('Mostrar ocultos y dotfiles')) + '</b><small>Ahora se muestran ' + (state.appearance.showHidden !== false ? uiText('todos los archivos.') : uiText('solo visibles.')) + '</small></span><span>›</span></button>' +
          ("<button class=\"m-choice\" type=\"button\" data-mopt=\"trash\"><span class=\"m-choice-ico\">🗑️</span><span><b>" + uiText("Papelera recuperable") + "</b><small>" + uiText("Restaurar o eliminar archivos borrados.") + "</small></span><span>›</span></button>")
        );
        const body = $('m-sheet-body');
        body.querySelector('[data-mopt="select"]').onclick = () => {
          closeSheet();
          if (!state.root) { toast(uiText('Concedé acceso a una carpeta primero.')); return; }
          state.selectMode = true;
          state.selected.clear();
          syncMobileBars();
          renderVirtualizedRows($('m-list-view'), state.entries, { preserveScroll: true });
        };
        body.querySelector('[data-mopt="view"]').onclick = () => {
          closeSheet();
          toggleLayout();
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
    async function openTrashSheet() {
      if (!state.root) { toast(uiText('Concedé acceso a carpetas primero.')); return; }
      openSheet(uiText('Papelera · Fider'), ("<p class=\"m-empty\">" + uiText("Cargando papelera…") + "</p>"));
      const out = $('m-sheet-body');
      try {
        const res = await ad.listTrash(state.root);
        const items = res.items || [];
        out.textContent = '';
        if (!items.length) { out.innerHTML = ("<p class=\"m-empty\">" + uiText("La papelera está vacía.") + "</p>"); return; }
        const head = document.createElement('div');
        head.className = 'm-trash-head';
        const cnt = document.createElement('span');
        cnt.textContent = items.length + uiText(' elemento(s) en papelera');
        const bEmpty = document.createElement('button');
        bEmpty.type = 'button'; bEmpty.className = 'm-btn danger'; bEmpty.textContent = uiText('🗑️ Vaciar papelera');
        bEmpty.onclick = async () => {
          if (!await confirmSheet(uiText('Vaciar papelera'), `${uiText("¿Eliminar definitivamente los ")}${items.length}${uiText(" elemento(s)? Esta acción no se puede deshacer.")}`, uiText('Vaciar todo'))) return;
          await ad.purgeAllTrash(state.root);
          toast(uiText('Papelera vaciada'));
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
          bRest.type = 'button'; bRest.className = 'm-btn success'; bRest.textContent = uiText('↺ Restaurar');
          bRest.onclick = async () => {
            try { await ad.restoreTrash(state.root, it.id, false); } catch (err) {
              if (err && err.status === 409 && await confirmSheet(uiText('Archivo existente'), uiText('Ya existe un elemento en esa ruta. ¿Sobrescribir guardando respaldo?'), uiText('Sobrescribir'))) {
                await ad.restoreTrash(state.root, it.id, true);
              } else { toast(err.message); return; }
            }
            toast(uiText('Restaurado'));
            renderList(false);
            openTrashSheet();
          };
          const bDel = document.createElement('button');
          bDel.type = 'button'; bDel.className = 'm-btn danger'; bDel.textContent = uiText('✕ Eliminar');
          bDel.onclick = async () => {
            if (!await confirmSheet(uiText('Eliminar definitivamente'), `${uiText("¿Eliminar definitivamente “")}${it.name}”?`, uiText('Eliminar'))) return;
            await ad.purgeTrash(state.root, it.id);
            toast(uiText('Eliminado definitivamente'));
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
    // Navegación principal y hojas de acciones.
    document.querySelectorAll('[data-mtab]').forEach((btn) => {
      btn.onclick = () => {
        const t = btn.getAttribute('data-mtab');
        if (t === 'pins') { openFavorites(); return; }
        if (t === 'more') {
          openSheet(uiText('Más opciones · Fider'),
            ("<button class=\"m-choice\" type=\"button\" data-mm-settings><span class=\"m-choice-ico\">⚙</span><span><b>" + uiText("Configuración y accesibilidad") + "</b><small>" + uiText("Letra e iconos, tema, ocultos y comportamiento al salir.") + "</small></span><span>›</span></button>") +
            ("<button class=\"m-choice\" type=\"button\" data-mm-trash><span class=\"m-choice-ico\">🗑️</span><span><b>" + uiText("Papelera recuperable") + "</b><small>" + uiText("Restaurar o eliminar archivos borrados.") + "</small></span><span>›</span></button>") +
            ("<button class=\"m-choice\" type=\"button\" data-mm-perm><span class=\"m-choice-ico\">🔐</span><span><b>" + uiText("Acceso a archivos") + "</b><small>" + uiText("Consultar el permiso de almacenamiento.") + "</small></span><span>›</span></button>") +
            ("<button class=\"m-choice\" type=\"button\" data-mm-privacy><span class=\"m-choice-ico\">ⓘ</span><span><b>" + uiText("Privacidad") + "</b><small>" + uiText("Cómo se tratan tus archivos y el historial.") + "</small></span><span>›</span></button>")
          );
          for (const [id, label] of [['m-more-btn', uiText('Opciones de vista y selección')], ['m-add-btn', uiText('Crear archivo o carpeta')], ['m-open-picker', uiText('Abrir archivo con Android')]]) {
            if (id !== 'm-open-picker' && (!state.root || state.tab !== 'files')) continue;
            const action = document.createElement('button');
            action.className = 'm-choice';
            action.textContent = label;
            action.onclick = () => { closeSheet(); $(id).click(); };
            $('m-sheet-body').prepend(action);
          }
          $('m-sheet-body').querySelector('[data-mm-settings]').onclick = () => { closeSheet(); openSettingsSheet(); };
          $('m-sheet-body').querySelector('[data-mm-trash]').onclick = () => { closeSheet(); openTrashSheet(); };
          $('m-sheet-body').querySelector('[data-mm-perm]').onclick = openStorageSheet;
          $('m-sheet-body').querySelector('[data-mm-privacy]').onclick = () => {
            openSheet(uiText('Privacidad'),
              ("<p>" + uiText("Fider procesa los archivos en tu dispositivo y no envía telemetría. Para abrir archivos individuales usa el selector de Android. El explorador completo requiere un permiso adicional que podés revocar en Ajustes.") + "</p>") +
              ("<p>" + uiText("Los archivos abiertos con el selector pueden dejar una copia temporal para que el visor pueda leerlos. Los favoritos, los archivos recientes del explorador y tus preferencias se guardan en el dispositivo.") + "</p>") +
              ("<p>" + uiText("Para borrar los datos y las copias temporales de Fider, usá Ajustes de Android › Aplicaciones › Fider › Almacenamiento. Las copias que guardes en otras carpetas quedan allí.") + "</p>"));
          };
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
      const up = $('m-up');
      box.textContent = '';
      if (up) box.appendChild(up);
      const addChip = (label, targetDir, isLast) => {
        const b = document.createElement(isLast ? 'span' : 'button');
        if (!isLast) b.type = 'button';
        b.className = 'm-crumb-chip' + (isLast ? ' active' : '');
        b.textContent = label;
        if (isLast) b.setAttribute('aria-current', 'location');
        if (!isLast) {
          b.onclick = () => {
            if (targetDir === state.dir && !state.filterCat && !state.minSize && !state.scopeAll) return;
            pushNavState();
            state.dir = targetDir;
            state.tab = 'files';
            state.format = ''; state.filterCat = '';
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
      addChip(parts.length ? uiText('Inicio') : uiText('Archivos'), '', parts.length === 0);
      let acc = '';
      parts.forEach((p, idx) => {
        const sep = document.createElement('span');
        sep.textContent = '›';
        sep.setAttribute('aria-hidden', 'true');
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

    if (window.__FIDER_ENGINE__ && window.__FIDER_ENGINE__.baseURL) {
      ensureMediaCookie(window.__FIDER_ENGINE__);
    }
    renderList(false);
  })();
