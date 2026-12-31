/* Explorador Universal Fider 2007 + Compartir + Modos (Música/Fotos/Lectura/Video)
 * + Pizarra propia en Canvas + Apariencia (H1, H2, H3, H4, H5, H7, H8, H9, H10).
 * Usa exclusivamente window.FiderAdapter y window.FiderViewers.
 */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }


  const KEYS = (global.Fider && global.Fider.keys) || global.FiderStorageKeys || {};
  const STORAGE_VIEW = KEYS.explorerViewMode || 'fider_explorer_view_mode';
  const STORAGE_THEME = KEYS.uiTheme || 'fider_ui_theme';
  const STORAGE_DENSITY = KEYS.uiDensity || 'fider_ui_density';
  const STORAGE_UI_SCALE = KEYS.uiScale || 'fider_ui_scale';
  const STORAGE_LAST_ROOT = KEYS.explorerLastRoot || 'fider_explorer_last_root';

  const st = {
    root: '',       // '' = vista raíz "Esta PC" (ubicaciones del dispositivo)
    dir: '',
    virtualMode: 'thispc', // 'thispc' | 'folder' | 'recent'
    entries: [],
    total: 0,
    offset: 0,
    hasMore: false,
    listing: false,
    sortBy: 'name',
    desc: false,
    filterCat: '',
    format: '',
    scopeAll: false,
    minSize: 0,
    folderSizeCache: new Map(),
    detailSizeSeq: 0,
    viewMode: loadLS(STORAGE_VIEW, 'list'), // 'list' | 'grid'
    mode: 'files',
    selected: new Set(),
    focusedEntry: null,
    activeFile: null,
    clipboard: null, // { mode: 'copy'|'cut', root, items: [{ relPath, name, isDir }] }
    lastClickedIdx: -1,
    activeViewerHandle: null,
    activeToolbarDock: null,
    viewerThemeOverride: 'auto', // 'auto' | 'dark' | 'light'
    viewerAutoTheme: 'dark',
    viewerImmersive: false,
    viewerAllTypes: loadLS('fider_viewer_all_types', '0') === '1',
    viewerQueue: [],
    viewerQueueIdx: -1,
    viewerSourceEntries: [],
    viewerCurrentId: '',
    viewerStandaloneSession: null,
    history: [{ virtualMode: 'thispc', root: '', dir: '' }],
    historyIdx: 0,
    recentFiles: [],
    // Modo Música persistente (H9-01, H9-02)
    musicQueue: [],
    musicIdx: -1,
    musicShuffle: false,
    musicRepeat: false,
    // Modo Fotos diapositivas (H9-04)
    slideTimer: null,
    listSeq: 0
  };

  function loadLS(k, def) {
    try { return localStorage.getItem(k) || def; } catch { return def; }
  }
  function saveLS(k, v) {
    try { localStorage.setItem(k, v); } catch {}
  }

  function $(id) { return document.getElementById(id); }
  function adapter() { return global.FiderAdapter; }
  function shell() { return global.FiderShell || null; }
  function uiSettings() { return (shell() && shell().settings) || { extensions: true, showHidden: false, autoPreview: true }; }

  function toast(msg) {
    const el = $('toast');
    if (el) {
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(toast._t);
      toast._t = setTimeout(() => el.classList.add('hidden'), 3200);
    }
  }

  function logActivity(text, area) {
    if (shell() && typeof shell().logActivity === 'function') shell().logActivity(text, area);
  }

  function fmtSize(bytes) {
    if (!bytes) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB'];
    let v = bytes, i = 0;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v : v.toFixed(1)) + ' ' + u[i];
  }

  function fmtDate(iso) {
    if (!iso) return uiText('Hoy');
    const d = new Date(iso);
    if (isNaN(d.getTime())) return uiText('Hoy');
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return uiText('Hoy');
    return d.toLocaleDateString(uiText('es-AR'), { day: '2-digit', month: 'short' });
  }

  function displayName(entry) {
    if (!entry) return '';
    if (entry.isDir || uiSettings().extensions !== false) return entry.name;
    return entry.name.replace(/\.[^.]+$/, '');
  }

  function iconFor(entry) {
    if (entry.isDir) return entry.emoji || '📁';
    switch (entry.category) {
      case 'image': return '🖼️';
      case 'pdf': return '📕';
      case 'markdown': return '📝';
      case 'text': return '📄';
      case 'data': return '📊';
      case 'audio': return '🎵';
      case 'video': return '🎬';
      case 'archive': return '🗜️';
      case 'office': return '📑';
      case 'web': return '🌐';
      case 'extra': return '🧩';
      default: return '📦';
    }
  }

  function extBadge(entry) {
    const raw = (entry.ext || '').replace(/^\./, '').toUpperCase();
    if (raw) return raw.slice(0, 5);
    const parts = (entry.name || '').split('.');
    return parts.length > 1 ? parts.pop().toUpperCase().slice(0, 5) : 'FILE';
  }

  function chipTone(entry) {
    const c = (entry.category || '').toLowerCase();
    if (c === 'audio') return 'audio';
    if (c === 'image') return 'image';
    if (c === 'video') return 'video';
    if (c === 'data' || c === 'web' || c === 'code') return 'code';
    return 'doc';
  }

  function folderTone(entry) {
    if (entry.tone) return entry.tone;
    const n = (entry.name || '').toLowerCase();
    if (n.includes('descarg') || n.includes('download') || n.includes('escrit') || n.includes('desktop')) return 'gold';
    if (n.includes('músic') || n.includes('music') || n.includes('audio')) return 'green';
    if (n.includes('imág') || n.includes('imag') || n.includes('foto') || n.includes('pict')) return 'purple';
    if (n.includes('video')) return 'orange';
    return 'blue';
  }

  function buildFolderNode(entry, withLaunch) {
    const tone = folderTone(entry);
    const glyph = entry.emoji || '';
    const art = document.createElement('span');
    art.className = 'folder-icon ' + tone;
    const em = document.createElement('span');
    em.className = 'emoji';
    em.textContent = glyph;
    if (glyph && glyph !== "📁") art.appendChild(em);

    if (!withLaunch) return art;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'folder-launch';
    btn.setAttribute('aria-label', uiText('Opciones de la carpeta ') + entry.name);
    btn.title = uiText('Abrir opciones de ') + entry.name;
    const dots = document.createElement('span');
    dots.className = 'folder-menu-dots';
    dots.setAttribute('aria-hidden', 'true');
    dots.textContent = '•••';
    btn.append(art, dots);
    btn.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openFolderOptionsFor(entry);
    };
    return btn;
  }

  function buildFileChip(entry) {
    const core = global.FiderCore;
    const badge = (core && core.friendlyFileBadge) ? core.friendlyFileBadge(entry) : { label: extBadge(entry), tone: chipTone(entry), icon: '📄' };
    const chip = document.createElement('span');
    chip.className = 'file-chip ' + badge.tone;
    if (entry.category === 'image' && (entry._root || st.root)) {
      const thumb = document.createElement('img');
      thumb.loading = 'lazy';
      thumb.decoding = 'async';
      thumb.alt = entry.name;
      thumb.src = adapter().thumbURL
        ? adapter().thumbURL(entry._root || st.root, entry.relPath, entry.version)
        : adapter().fileURL(entry._root || st.root, entry.relPath, false);
      thumb.onerror = () => { thumb.remove(); chip.textContent = badge.label; };
      chip.appendChild(thumb);
    } else {
      chip.textContent = badge.tone === 'other' ? badge.icon : badge.label;
    }
    return chip;
  }

  function joinRootAndRel(root, relPath) {
    if (!root) return '';
    const isWin = /^[A-Za-z]:/.test(root) || root.includes('\\');
    const sep = isWin ? '\\' : '/';
    const cleanRel = String(relPath || '').replace(/^[\\/]+/, '').replace(/[\\/]+/g, sep);
    if (!cleanRel) {
      if (isWin && /^[A-Za-z]:[\\/]?$/.test(root)) return root.slice(0, 2) + '\\';
      if (!isWin && /^\/+$/.test(root)) return '/';
      return root.replace(/[\\/]+$/, '') || sep;
    }
    if (isWin && /^[A-Za-z]:[\\/]?$/.test(root)) return root.slice(0, 2) + '\\' + cleanRel;
    if (!isWin && /^\/+$/.test(root)) return '/' + cleanRel;
    return root.replace(/[\\/]+$/, '') + sep + cleanRel;
  }

  function decomposeDiskPath(absPath) {
    const raw = String(absPath || '').trim().replace(/^["']|["']$/g, '');
    if (!raw) return { root: '', dir: '' };
    const winMatch = raw.match(/^([A-Za-z]:)(?:[\\/](.*))?$/);
    if (winMatch) {
      const drive = winMatch[1].toUpperCase() + '\\';
      const rel = (winMatch[2] || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      return { root: drive, dir: rel };
    }
    if (raw.startsWith('/') && !raw.startsWith('//')) {
      const rel = raw.replace(/^\/+|\/+$/g, '');
      return { root: '/', dir: rel };
    }
    return { root: raw, dir: '' };
  }

  function currentFolderPath() {
    if (!st.root) return '';
    return joinRootAndRel(st.root, st.dir);
  }

  function isSystemNoise(name) {
    if (!name) return false;
    const low = name.toLowerCase();
    if (low.startsWith('.') || low.startsWith('$')) return true;
    return low === 'desktop.ini' || low === 'thumbs.db' || low === 'ntuser.dat' ||
      low.startsWith('ntuser.dat.') || low === 'pagefile.sys' || low === 'hiberfil.sys' ||
      low === 'swapfile.sys' || low === 'dumpstack.log.tmp' || low === 'system volume information' ||
      low === 'config.msi' || low === 'recovery' || low === 'msocache';
  }

  function fullPathOf(entry) {
    if (!entry) return currentFolderPath();
    if (entry.absPath) return entry.absPath;
    const root = entry._root || st.root;
    return root ? joinRootAndRel(root, entry.relPath || '') : '';
  }

  function updateRecentPaths(root, source, destination, destinationRoot) {
    st.recentFiles = global.FiderCore.remapRecentPaths(st.recentFiles, root, source, destination, destinationRoot);
  }

  async function moveTrackedFile(root, source, destination, overwrite, destinationRoot) {
    await adapter().move(root, source, destination, overwrite, destinationRoot);
    updateRecentPaths(root, source, destination, destinationRoot);
  }

  function openFolderOptionsFor(entry) {
    const absPath = fullPathOf(entry);
    if (shell() && typeof shell().openFolderActions === 'function') {
      shell().openFolderActions({
        name: entry.name,
        absPath: absPath,
        relPath: entry.relPath || '',
        tone: folderTone(entry),
        emoji: entry.emoji || '📁',
        files: entry.files,
        entries: entry.entries,
        size: entry.size || 0,
        isRootLocation: !!entry._isLocation,
        onOpen: () => {
          if (entry._isLocation && entry.absPath) {
            openFolder(entry.absPath);
          } else {
            navigateToDir(entry.relPath);
          }
        },
        onCopy: !entry._isLocation ? () => setClipboard('copy', [entry]) : null,
        onCut: !entry._isLocation ? () => setClipboard('cut', [entry]) : null,
        onMove: !entry._isLocation ? () => actionCopyOrMove(true, [entry]) : null,
        onDuplicate: !entry._isLocation ? () => actionDuplicate([entry]) : null,
        onRename: !entry._isLocation ? () => { st.selected.clear(); st.selected.add(entry.relPath); actionRename(); } : null,
        onZip: !entry._isLocation ? () => { st.selected.clear(); st.selected.add(entry.relPath); actionCreateZip(); } : null,
        onProperties: () => actionShowProperties(entry),
        onTrash: !entry._isLocation ? () => { st.selected.clear(); st.selected.add(entry.relPath); actionTrashSelected(); } : null
      });
    }
  }

  function applyAppearance() {
    const theme = loadLS(STORAGE_THEME, 'aero');
    const density = loadLS(STORAGE_DENSITY, 'normal');
    const rawScale = String(loadLS(STORAGE_UI_SCALE, '100'));
    const uiScale = ['100', '115', '130', '145'].includes(rawScale) ? rawScale : '100';
    document.documentElement.setAttribute('data-fider-theme', theme);
    document.documentElement.setAttribute('data-fider-density', density);
    document.documentElement.setAttribute('data-ui-scale', uiScale);
    const tSel = $('ex-theme-select');
    if (tSel) tSel.value = theme;
    const dSel = $('ex-density-select');
    if (dSel) dSel.value = density;
    const sSel = $('ex-ui-scale-select');
    if (sSel) sSel.value = uiScale;
  }

  function pushHistory(snap) {
    const cur = st.history[st.historyIdx];
    if (cur && cur.virtualMode === snap.virtualMode && cur.root === snap.root && cur.dir === snap.dir) return;
    st.history = st.history.slice(0, st.historyIdx + 1);
    st.history.push(snap);
    st.historyIdx = st.history.length - 1;
    syncNavButtons();
  }

  function syncNavButtons() {
    const back = $('fider-back-btn');
    const fwd = $('fider-forward-btn');
    const up = $('fider-up-btn');
    if (back) back.disabled = st.historyIdx <= 0;
    if (fwd) fwd.disabled = st.historyIdx >= st.history.length - 1;
    if (up) up.disabled = st.virtualMode === 'thispc' || st.virtualMode === 'recent';
  }

  function syncViewSwitch() {
    const listBtn = $('fider-view-list');
    const gridBtn = $('fider-view-grid');
    if (listBtn) {
      listBtn.classList.toggle('active', st.viewMode === 'list');
      listBtn.setAttribute('aria-pressed', String(st.viewMode === 'list'));
    }
    if (gridBtn) {
      gridBtn.classList.toggle('active', st.viewMode === 'grid');
      gridBtn.setAttribute('aria-pressed', String(st.viewMode === 'grid'));
    }
    const legacy = $('ex-btn-view-mode');
    if (legacy) legacy.textContent = st.viewMode === 'grid' ? uiText('Vista lista') : uiText('Vista grilla');
  }


  const __bar = (typeof global.__FiderExplorerBarFactory === 'function')
    ? global.__FiderExplorerBarFactory({
        st, $,
        clearSearchBox: () => clearSearchBox(),
        openFile: (e) => openFile(e),
        openStandaloneSibling: (sess, e) => openStandaloneSibling(sess, e),
        toast,
        saveLS
      })
    : {};
  const {
    updateViewerToolsBadge, applyViewerSurfaceTheme, closeViewerToolsDrawer,
    toggleViewerToolsDrawer, closeViewerGearMenu, toggleViewerGearMenu,
    setViewerImmersive, detachViewerToolbarDock, attachViewerToolbarDock,
    syncViewerQueue, stepViewerFile, hideViewerDrawer, wireViewerSendTo, showViewerDrawer
  } = __bar;

  function clearSearchBox() {
    const inp = $('ex-search-input');
    const ext = $('ex-ext-input');
    const box = $('fider-searchbox');
    if (inp) inp.value = '';
    if (ext) ext.value = '';
    if (box) box.classList.remove('has');
  }

  function isCutEntry(entry) {
    if (!st.clipboard || st.clipboard.mode !== 'cut' || !entry || entry._isLocation) return false;
    if (String(st.clipboard.root || '').toLowerCase() !== String(st.root || '').toLowerCase()) return false;
    return st.clipboard.items.some((x) => x.relPath === entry.relPath);
  }

  function updateSelectionClasses() {
    const list = $('ex-file-list');
    if (!list) return;
    const rows = Array.from(list.querySelectorAll('[data-entry-key]'));
    const curKey = st.focusedEntry
      ? ((st.focusedEntry.absPath || '') + '|' + (st.focusedEntry.relPath || ''))
      : (st.activeFile ? ((st.activeFile.absPath || '') + '|' + (st.activeFile.relPath || '')) : '');
    rows.forEach((row) => {
      const hit = curKey && row.getAttribute('data-entry-key') === curKey;
      const rel = row.getAttribute('data-rel-path') || '';
      const isChecked = !!(rel && st.selected.has(rel));
      row.classList.toggle('selected', !!(hit || isChecked));
      row.setAttribute('aria-pressed', String(!!(hit || isChecked)));
      row.classList.toggle('is-cut', !!(st.clipboard && st.clipboard.mode === 'cut' && rel && String(st.clipboard.root || '').toLowerCase() === String(st.root || '').toLowerCase() && st.clipboard.items.some((x) => x.relPath === rel)));
      const cb = row.querySelector('.file-check');
      if (cb && rel) cb.checked = isChecked;
    });
    syncSelectionBar();
  }

  function syncClipboardBar() {
    const bar = $('ex-clipboard-bar');
    if (!bar) return;
    const cb = st.clipboard;
    if (!cb || !cb.items || !cb.items.length || st.virtualMode !== 'folder') {
      bar.classList.add('hidden');
      bar.textContent = '';
      return;
    }
    const verb = cb.mode === 'cut' ? uiText('Cortado') : uiText('Copiado');
    const label = cb.items.length === 1 ? ('“' + cb.items[0].name + '”') : (cb.items.length + uiText(' elementos'));
    bar.classList.remove('hidden');
    bar.textContent = '';
    const msg = document.createElement('span');
    msg.className = 'ex-clip-msg';
    msg.textContent = (cb.mode === 'cut' ? '✂ ' : '📋 ') + verb + ': ' + label;
    const bPaste = document.createElement('button');
    bPaste.type = 'button'; bPaste.className = 'btn small primary'; bPaste.textContent = uiText('Pegar aquí');
    bPaste.onclick = () => actionPaste();
    const bCancel = document.createElement('button');
    bCancel.type = 'button'; bCancel.className = 'btn small'; bCancel.textContent = uiText('Cancelar');
    bCancel.onclick = () => { st.clipboard = null; syncClipboardBar(); updateSelectionClasses(); };
    bar.append(msg, bPaste, bCancel);
  }

  function syncSelectionBar() {
    const bar = $('ex-selection-bar');
    if (!bar) return;
    if (st.virtualMode !== 'folder' || st.selected.size === 0) {
      bar.classList.add('hidden');
      bar.textContent = '';
      return;
    }
    bar.classList.remove('hidden');
    bar.textContent = '';
    const cnt = document.createElement('span');
    cnt.className = 'ex-sel-count';
    cnt.textContent = st.selected.size + uiText(' seleccionado(s)');
    const mk = (txt, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn small' + (cls ? ' ' + cls : ''); b.textContent = txt; b.onclick = fn;
      return b;
    };
    bar.append(
      cnt,
      mk(uiText('Todo'), '', actionSelectAll),
      mk(uiText('Copiar'), '', () => setClipboard('copy', getSelectedEntries())),
      mk(uiText('Cortar'), '', () => setClipboard('cut', getSelectedEntries())),
      mk(uiText('Mover a…'), '', () => actionCopyOrMove(true, getSelectedEntries())),
      mk(uiText('Duplicar'), '', () => actionDuplicate(getSelectedEntries())),
      mk('ZIP', '', actionCreateZip),
      mk(uiText('Papelera'), 'danger', actionTrashSelected),
      mk('✕', '', clearSelection)
    );
  }


  function showThisPC(recordHistory) {
    ++st.listSeq;
    setListing(false);
    hideViewerDrawer();
    st.virtualMode = 'thispc';
    renderDesktopFilterChips();
    st.root = '';
    st.dir = '';
    st.selected.clear();
    st.focusedEntry = null;
    st.activeFile = null;
    st.mode = 'files';
    renderCurrentMode();
    syncClipboardBar();
    syncSelectionBar();
    if (recordHistory !== false) pushHistory({ virtualMode: 'thispc', root: '', dir: '' });
    renderThisPC();
  }

  function showRecent(recordHistory) {
    ++st.listSeq;
    setListing(false);
    hideViewerDrawer();
    st.virtualMode = 'recent';
    renderDesktopFilterChips();
    st.selected.clear();
    st.focusedEntry = null;
    st.mode = 'files';
    renderCurrentMode();
    syncClipboardBar();
    syncSelectionBar();
    if (recordHistory !== false) pushHistory({ virtualMode: 'recent', root: '', dir: '' });
    renderRecent();
  }

  function renderThisPC() {
    const s = shell();
    const userRoots = (s && s.getUserRoots ? s.getUserRoots() : []);
    const drives = (s && s.getDrives ? s.getDrives() : []);
    const locs = (s && s.getLocations ? s.getLocations() : []);
    const q = ($('ex-search-input') && $('ex-search-input').value || '').trim().toLowerCase();

    const seen = new Set();
    const mapLoc = (l, defaultKind) => ({
      name: l.name,
      relPath: l.id,
      absPath: l.path,
      isDir: true,
      tone: l.tone || 'blue',
      emoji: l.emoji || '📁',
      entries: l.entries,
      files: l.files,
      date: uiText('Hoy'),
      kind: l.kind || defaultKind,
      _isLocation: true
    });
    const combined = [];
    const pushUnique = (arr, kind) => {
      arr.forEach((l) => {
        if (!l || !l.path) return;
        const key = String(l.path).toLowerCase().replace(/[\\/]+$/, '') || '/';
        if (seen.has(key)) return;
        seen.add(key);
        combined.push(mapLoc(l, kind));
      });
    };
    pushUnique(userRoots, 'home');
    pushUnique(drives, 'drive');
    pushUnique(locs, 'known');

    let items = combined;
    if (q) items = items.filter((x) => x.name.toLowerCase().includes(q) || String(x.absPath || '').toLowerCase().includes(q));
    if (st.desc) items = items.slice().reverse();

    st.entries = items;
    st.total = items.length;
    st.hasMore = false;

    const crumbs = $('ex-breadcrumbs');
    if (crumbs) crumbs.innerHTML = ("<span class=\"crumb current\">" + uiText("Esta PC") + "</span>");
    if ($('ex-search-input')) $('ex-search-input').placeholder = uiText('Buscar discos o carpetas en Esta PC…');
    if ($('fider-page-title')) $('fider-page-title').textContent = uiText('Esta PC');
    if ($('fider-page-sub')) $('fider-page-sub').textContent = uiText('Tus unidades de disco y carpetas de usuario, accesibles para moverte libremente.');
    if ($('fider-page-meta')) $('fider-page-meta').textContent = uiText('🔒 Privado · ') + items.length + (items.length === 1 ? uiText(' ubicación') : ' ubicaciones');
    if ($('fider-pane-title')) $('fider-pane-title').textContent = uiText('Discos y carpetas del equipo');
    if ($('titleCaption')) $('titleCaption').textContent = uiText('— Archivos · Esta PC');
    if ($('statusLeft')) $('statusLeft').textContent = drives.length + ' disco(s) y ' + locs.length + uiText(' carpetas estándar · privado por defecto');
    if ($('statusRight')) $('statusRight').textContent = uiText('Tocá cualquier disco o carpeta para explorar');

    const totalFiles = locs.reduce((n, l) => n + (l.files || 0), 0);
    if ($('fider-m-folders')) $('fider-m-folders').textContent = String(items.length);
    if ($('fider-m-files')) $('fider-m-files').textContent = totalFiles.toLocaleString(uiText('es-AR'));
    if ($('fider-mobile-space-summary')) {
      $('fider-mobile-space-summary').textContent = drives.length + ' discos · ' + locs.length + ' carpetas · privado';
    }
    const mobileInfo = $('fider-mobile-space-info');
    if (mobileInfo) mobileInfo.classList.remove('hidden');

    renderEntries();
    renderDetailPane();
    syncNavButtons();
    if (shell() && shell().syncSidebarLocation) shell().syncSidebarLocation('root');
  }

  function renderRecent() {
    const q = ($('ex-search-input') && $('ex-search-input').value || '').trim().toLowerCase();
    let items = st.recentFiles.slice();
    if (q) items = items.filter((x) => x.name.toLowerCase().includes(q));
    st.entries = items;
    st.total = items.length;
    st.hasMore = false;

    const crumbs = $('ex-breadcrumbs');
    if (crumbs) crumbs.innerHTML = ("<span class=\"crumb current\">" + uiText("Recientes") + "</span>");
    if ($('ex-search-input')) $('ex-search-input').placeholder = uiText('Buscar en Recientes…');
    if ($('fider-page-title')) $('fider-page-title').textContent = uiText('Recientes');
    if ($('fider-page-sub')) $('fider-page-sub').textContent = uiText('Los archivos que abriste hace poco en esta sesión.');
    if ($('fider-page-meta')) $('fider-page-meta').textContent = items.length + (items.length === 1 ? uiText(' archivo') : uiText(' archivos'));
    if ($('fider-pane-title')) $('fider-pane-title').textContent = uiText('Archivos recientes');
    if ($('titleCaption')) $('titleCaption').textContent = uiText('— Recientes');
    if ($('statusLeft')) $('statusLeft').textContent = items.length + uiText(' archivo(s) recientes');
    if ($('statusRight')) $('statusRight').textContent = uiText('Tus archivos originales no se modifican');
    const mobileInfo = $('fider-mobile-space-info');
    if (mobileInfo) mobileInfo.classList.add('hidden');

    renderEntries();
    renderDetailPane();
    syncNavButtons();
    if (shell() && shell().syncSidebarLocation) shell().syncSidebarLocation('recent');
  }

  async function openFolder(rootPath, recordHistory, opts) {
    const cleaned = (rootPath || '').trim().replace(/^["']|["']$/g, '');
    if (!cleaned) return;
    hideViewerDrawer();
    const keepExact = !!(opts && opts.keepExactRoot);
    const parts = keepExact ? { root: cleaned, dir: '' } : decomposeDiskPath(cleaned);

    st.virtualMode = 'folder';
    st.root = parts.root || cleaned;
    st.dir = parts.dir || '';
    st.selected.clear();
    st.focusedEntry = null;
    st.activeFile = null;
    clearSearchBox();
    saveLS(STORAGE_LAST_ROOT, cleaned);
    const inp = $('ex-root-input');
    if (inp) inp.value = cleaned;

    const mobileInfo = $('fider-mobile-space-info');
    if (mobileInfo) mobileInfo.classList.add('hidden');

    const ok = await loadCurrentDir(false, true);
    if (!ok && parts.dir) {
      // Respaldo si el disco padre tiene permisos restringidos: abrir la carpeta exacta como raíz.
      st.root = cleaned;
      st.dir = '';
      await loadCurrentDir(false, false);
    }
    if (recordHistory === 'replace') {
      st.history = [{ virtualMode: 'folder', root: st.root, dir: st.dir }];
      st.historyIdx = 0;
      syncNavButtons();
    } else if (recordHistory !== false) {
      pushHistory({ virtualMode: 'folder', root: st.root, dir: st.dir });
    }
    if (st.mode !== 'files') renderCurrentMode();
    if (!(opts && opts.silentActivity)) {
      logActivity(uiText('Abriste la carpeta “') + (cleaned.split(/[\\/]/).filter(Boolean).pop() || cleaned) + '”', uiText('Archivos'));
    }
    if (shell() && shell().syncSidebarPath) shell().syncSidebarPath(currentFolderPath());
  }

  function navigateToDir(relDir) {
    hideViewerDrawer();
    st.dir = relDir || '';
    st.format = ''; st.filterCat = '';
    st.minSize = 0;
    st.scopeAll = false;
    st.selected.clear();
    st.lastClickedIdx = -1;
    st.focusedEntry = null;
    clearSearchBox();
    syncDesktopScopeAndSort();
    renderDesktopFilterChips();
    pushHistory({ virtualMode: 'folder', root: st.root, dir: st.dir });
    loadCurrentDir(false);
    if (shell() && shell().syncSidebarPath) shell().syncSidebarPath(currentFolderPath());
  }

  async function goHistory(delta) {
    const idx = st.historyIdx + delta;
    if (idx < 0 || idx >= st.history.length) return;
    st.historyIdx = idx;
    const snap = st.history[idx];
    if (snap.virtualMode === 'thispc') {
      showThisPC(false);
    } else if (snap.virtualMode === 'recent') {
      showRecent(false);
    } else {
      st.virtualMode = 'folder';
      st.root = snap.root;
      st.dir = snap.dir;
      st.selected.clear();
      st.focusedEntry = null;
      if ($('ex-root-input')) $('ex-root-input').value = currentFolderPath();
      await loadCurrentDir(false);
      if (shell() && shell().syncSidebarPath) shell().syncSidebarPath(currentFolderPath());
    }
    syncNavButtons();
  }

  async function goUp() {
    if (st.virtualMode !== 'folder') return;
    if (!st.dir) {
      showThisPC(true);
      return;
    }
    const parts = st.dir.split('/').filter(Boolean);
    parts.pop();
    navigateToDir(parts.join('/'));
  }

  function setListing(value) {
    st.listing = value;
    const list = $('ex-file-list');
    if (list) list.setAttribute('aria-busy', String(value));
    const more = $('ex-btn-load-more');
    if (more) more.disabled = value;
  }

  function applyDesktopPage(res, offset, append) {
    const received = res.entries || [];
    const showAll = uiSettings().showHidden !== false;
    const visible = showAll ? received : received.filter((entry) => !isSystemNoise(entry.name));
    st.entries = append ? st.entries.concat(visible) : visible;
    const rawTotal = Number(res.total) || st.entries.length;
    st.total = showAll || res.formats?.length ? rawTotal : st.entries.length;
    st.offset = res.nextOffset || offset + received.length;
    st.hasMore = st.offset > offset && !!res.hasMore;
    return rawTotal;
  }

  async function loadCurrentDir(append, silentOnError) {
    if (!st.root) {
      renderThisPC();
      return true;
    }
    if (!silentOnError && st.virtualMode === 'folder' && hasActiveDesktopFilter()) {
      await runSearch(append);
      return true;
    }
    if (append && (st.listing || !st.hasMore)) return true;
    const seq = ++st.listSeq;
    const offset = append ? st.offset : 0;
    setListing(true);
    const prevMeta = $('fider-page-meta') ? $('fider-page-meta').textContent : '';
    if (!append && $('fider-page-meta')) $('fider-page-meta').textContent = uiText('Cargando…');
    try {
      const res = await adapter().list(st.root, {
        dir: st.dir,
        sortBy: st.sortBy,
        desc: st.desc,
        offset,
        limit: 200
      });
      if (seq !== st.listSeq) return true;
      const rawTotal = applyDesktopPage(res, offset, append);

      const folderLabel = st.dir
        ? st.dir.split('/').pop()
        : (res.rootName || st.root.split(/[\\/]/).filter(Boolean).pop() || st.root);
      renderBreadcrumbs(res.breadcrumbs || []);
      if ($('ex-search-input')) $('ex-search-input').placeholder = uiText('Buscar en ') + folderLabel + '…';
      if ($('fider-page-title')) $('fider-page-title').textContent = folderLabel;
      if ($('fider-page-sub')) $('fider-page-sub').textContent = '';
      const metaLabel = (rawTotal > st.total)
        ? (uiText('🔒 Privado · ') + st.total + ' visibles de ' + rawTotal)
        : (uiText('🔒 Privado · ') + st.total + (st.total === 1 ? uiText(' elemento') : uiText(' elementos')));
      if ($('fider-page-meta')) $('fider-page-meta').textContent = metaLabel;
      if ($('fider-pane-title')) $('fider-pane-title').textContent = uiText('Elementos');
      if ($('titleCaption')) $('titleCaption').textContent = uiText('— Archivos · ') + folderLabel;
      if ($('statusLeft')) $('statusLeft').textContent = st.total + uiText(' elementos en ') + folderLabel + uiText(' · privado por defecto');
      if ($('statusRight')) $('statusRight').textContent = '';

      renderEntries(undefined, { preserveScroll: !!append });
      renderDetailPane();
      syncClipboardBar();
      syncSelectionBar();
      syncNavButtons();
      syncDesktopScopeAndSort();
      renderDesktopFilterChips();
      return true;
    } catch (err) {
      if (seq !== st.listSeq) return true;
      if ($('fider-page-meta') && prevMeta) $('fider-page-meta').textContent = prevMeta;
      if (!silentOnError) toast(uiText('Error abriendo carpeta: ') + err.message);
      return false;
    } finally {
      if (seq === st.listSeq) setListing(false);
    }
  }

  function syncDesktopScopeAndSort() {
    const sc = $('ex-scope-btn');
    if (sc) {
      sc.classList.toggle('active', !!st.scopeAll);
      sc.setAttribute('aria-pressed', String(!!st.scopeAll));
      sc.textContent = st.scopeAll ? uiText('Todo el dispositivo') : uiText('Esta carpeta');
    }
    const dirBtn = $('ex-sort-dir');
    if (dirBtn) {
      dirBtn.textContent = st.desc ? '↓' : '↑';
      const lbl = st.sortBy === 'date' ? (st.desc ? uiText('Más nuevo') : uiText('Más viejo'))
        : st.sortBy === 'size' ? (st.desc ? uiText('Más pesado') : uiText('Más liviano'))
        : (st.desc ? 'Z–A' : 'A–Z');
      dirBtn.title = lbl + uiText(' (clic para invertir)');
    }
  }

  function updateDesktopFormats(choices = []) {
    const trigger = $('ex-format');
    const panel = $('ex-formats');
    if (!trigger || !panel) return;
    if (panel.matches(':popover-open')) panel.hidePopover();
    trigger.hidden = !choices.length;
    const active = choices.find(x => x.id === st.format);
    trigger.textContent = uiText(active?.label) || uiText('Formato');
    $('ex-format-clear').hidden = !active;
    if (!choices.length) return;
    const choose = id => {
      panel.hidePopover();
      trigger.focus({ preventScroll: true });
      if (st.format === id) return;
      st.format = id;
      runSearch(false, true);
    };
    $('ex-format-clear').onclick = () => choose('');
    global.FiderCore.renderFormatChoices(panel, choices, st.format, choose);
    panel.onbeforetoggle = event => {
      if (event.newState !== 'open') return;
      const r = trigger.getBoundingClientRect();
      panel.style.left = Math.max(4, Math.min(r.left, innerWidth - 300)) + 'px';
      panel.style.top = (r.bottom + 4) + 'px';
      panel.style.maxHeight = Math.max(80, innerHeight - r.bottom - 15) + 'px';
    };
  }

  function renderDesktopFilterChips() {
    if (st.virtualMode !== 'folder' || !st.filterCat) updateDesktopFormats();
    const row = $('ex-filter-row');
    if (!row) return;
    const core = global.FiderCore;
    const cats = (core && core.FILTER_CATEGORIES) || [{ id: '', label: uiText('Todos') }];
    row.textContent = '';
    if (!st.root || st.virtualMode !== 'folder') {
      row.classList.add('hidden');
      return;
    }
    row.classList.remove('hidden');
    cats.forEach((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ex-filter-chip' + (st.filterCat === c.id ? ' active' : '');
      b.textContent = c.label;
      b.onclick = () => {
        const hasText = !!(($('ex-search-input') && $('ex-search-input').value || '').trim() || ($('ex-ext-input') && $('ex-ext-input').value || '').trim());
        if (c.id === '') {
          st.format = ''; st.filterCat = '';
          st.minSize = 0;
          if (!hasText) st.scopeAll = false;
        } else if (st.filterCat === c.id) {
          return;
        } else {
          st.format = ''; st.filterCat = c.id;
          if (!st.dir) st.scopeAll = true;
        }
        syncDesktopScopeAndSort();
        renderDesktopFilterChips();
        runSearch(false);
      };
      row.appendChild(b);
    });
    const heavy = document.createElement('button');
    heavy.type = 'button';
    heavy.className = 'ex-filter-chip is-heavy' + (st.minSize >= 50 * 1024 * 1024 ? ' active' : '');
    heavy.textContent = '> 50 MB';
    heavy.onclick = () => {
      const hasText = !!(($('ex-search-input') && $('ex-search-input').value || '').trim() || ($('ex-ext-input') && $('ex-ext-input').value || '').trim());
      if (st.minSize >= 50 * 1024 * 1024) {
        st.minSize = 0;
        if (!st.filterCat && !hasText) st.scopeAll = false;
      } else {
        st.minSize = 50 * 1024 * 1024;
        if (!st.dir) st.scopeAll = true;
      }
      syncDesktopScopeAndSort();
      renderDesktopFilterChips();
      runSearch(false);
    };
    row.appendChild(heavy);
  }

  function hasActiveDesktopFilter() {
    const query = ($('ex-search-input') && $('ex-search-input').value || '').trim();
    const ext = ($('ex-ext-input') && $('ex-ext-input').value || '').trim();
    return !!(query || ext || st.filterCat || st.minSize > 0 || st.scopeAll);
  }

  async function runSearch(append, reuse = false) {
    if (st.virtualMode === 'thispc') { renderThisPC(); return; }
    if (st.virtualMode === 'recent') { renderRecent(); return; }
    if (!st.root) { toast(uiText('Elegí una carpeta primero.')); return; }
    const query = ($('ex-search-input') && $('ex-search-input').value || '').trim();
    const ext = ($('ex-ext-input') && $('ex-ext-input').value || '').trim();
    const hasTypeOrSize = !!(st.filterCat || st.minSize > 0 || ext);
    if (!query && !ext && !st.filterCat && !st.minSize && !st.scopeAll) {
      await loadCurrentDir(false);
      return;
    }
    if (append && (st.listing || !st.hasMore)) return;
    const seq = ++st.listSeq;
    const offset = append ? st.offset : 0;
    setListing(true);
    try {
      if (!append) {
        updateDesktopFormats();
        st.entries = [];
        st.selected.clear();
        syncSelectionBar();
        st.hasMore = false;
        const list = $('ex-file-list');
        if (list) {
          list.onscroll = null;
          list.textContent = uiText('Buscando…');
        }
      }
      renderDesktopFilterChips();
      const res = await adapter().search(st.root, {
        pages: true,
        dir: st.scopeAll ? '' : st.dir,
        query,
        ext,
        category: st.filterCat, format: st.format, reuse, hideNoise: uiSettings().showHidden === false,
        minSize: st.minSize,
        filesOnly: hasTypeOrSize,
        sortBy: st.sortBy,
        desc: st.desc,
        offset,
        limit: 200
      });
      if (seq !== st.listSeq) return;
      applyDesktopPage(res, offset, append);
      const scopeTxt = st.scopeAll ? uiText('todo el dispositivo') : (st.dir || uiText('esta carpeta'));
      const partialTxt = res.truncated ? ' (parcial)' : '';
      const hdr = uiText('Resultados (') + st.total + ')' + partialTxt + ' en ' + scopeTxt;
      if (!append) updateDesktopFormats(res.formats);
      const cat = global.FiderCore.FILTER_CATEGORIES.find(x => x.id === st.filterCat);
      if ($('fider-pane-title')) $('fider-pane-title').textContent = res.formats?.length ? cat.label : hdr;
      if ($('fider-page-meta')) $('fider-page-meta').textContent = uiText('🔒 Privado · ') + st.total + (st.total === 1 ? ' coincidencia' : ' coincidencias') + partialTxt;
      renderEntries(hdr, { preserveScroll: !!append });
      renderDetailPane();
    } catch (err) {
      if (seq === st.listSeq) {
        if (!append && $('ex-file-list')) $('ex-file-list').textContent = uiText('No se pudo completar la búsqueda.');
        toast(uiText('Error buscando: ') + err.message);
      }
    } finally {
      if (seq === st.listSeq) setListing(false);
    }
  }

  function renderBreadcrumbs(crumbs) {
    const box = $('ex-breadcrumbs');
    if (!box) return;
    box.textContent = '';

    const rootBtn = document.createElement('button');
    rootBtn.type = 'button';
    rootBtn.className = 'crumb';
    rootBtn.textContent = uiText('Esta PC');
    rootBtn.onclick = () => showThisPC(true);
    box.appendChild(rootBtn);

    crumbs.forEach((c, idx) => {
      const sep = document.createElement('span');
      sep.textContent = '›';
      sep.className = 'crumb-sep';
      box.appendChild(sep);

      const isLast = idx === crumbs.length - 1;
      if (isLast) {
        const span = document.createElement('span');
        span.className = 'crumb current';
        span.textContent = c.name;
        box.appendChild(span);
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'crumb';
        btn.textContent = c.name;
        btn.onclick = () => navigateToDir(c.relPath);
        box.appendChild(btn);
      }
    });
    box.scrollLeft = box.scrollWidth;
  }

  function renderEntries(customHeader, opts) {
    const o = opts || {};
    const list = $('ex-file-list');
    const meta = $('ex-list-meta');
    const loadWrap = $('ex-load-more-wrap');
    const loadBtn = $('ex-btn-load-more');
    if (!list) return;
    list.onscroll = null;
    list.style.overflowAnchor = 'none';
    const savedListTop = o.preserveScroll ? list.scrollTop : null;
    const mainPane = list.closest ? (list.closest('.main-pane') || document.querySelector('.main-pane')) : null;
    const savedMainTop = (o.preserveScroll && mainPane) ? mainPane.scrollTop : null;
    const prevMinH = list.style.minHeight;
    if (o.preserveScroll && list.offsetHeight > 0) {
      list.style.minHeight = list.offsetHeight + 'px';
    }
    list.textContent = '';
    list.className = st.viewMode === 'grid' ? 'grid-view' : 'file-list';
    if (meta) {
      meta.textContent = customHeader || (st.total + uiText(' elemento(s)'));
    }
    if (loadWrap) loadWrap.classList.toggle('hidden', !st.hasMore);
    if (loadBtn) loadBtn.classList.toggle('hidden', !st.hasMore);

    if (!st.entries.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const ico = document.createElement('div');
      ico.className = 'empty-ico';
      ico.textContent = st.virtualMode === 'recent' ? '◷' : '📂';
      const stg = document.createElement('strong');
      stg.textContent = st.virtualMode === 'recent'
        ? uiText('Todavía no abriste archivos')
        : (hasActiveDesktopFilter() ? uiText('No encontramos coincidencias')
          : (st.root ? uiText('Esta carpeta está vacía') : uiText('No se encontraron ubicaciones')));
      const hint = document.createElement('span');
      hint.textContent = st.virtualMode === 'recent'
        ? uiText('Los archivos que abras desde el explorador aparecerán acá.')
        : (st.hasMore ? uiText('Podés cargar más archivos.')
          : (hasActiveDesktopFilter() ? uiText('Probá otra búsqueda o quitá los filtros.')
            : (st.root ? uiText('Podés crear un archivo o carpeta aquí.') : uiText('Usá «Abrir carpeta» para elegir una ubicación.'))));
      empty.append(ico, stg, hint);
      list.appendChild(empty);
      return;
    }

    const isMobile = () => global.matchMedia && global.matchMedia('(max-width:650px)').matches;
    const isRealFolder = st.virtualMode === 'folder';

    function buildItem(entry, entryIdx) {
      const isFolder = !!entry.isDir;
      const isChecked = !!(isRealFolder && entry.relPath && st.selected.has(entry.relPath));
      const isSel = isChecked ||
        (st.focusedEntry && st.focusedEntry.relPath === entry.relPath && st.focusedEntry.absPath === entry.absPath) ||
        (st.activeFile && st.activeFile.relPath === entry.relPath);

      const el = document.createElement('div');
      const entryKey = (entry.absPath || '') + '|' + (entry.relPath || '');
      el.setAttribute('data-entry-key', entryKey);
      if (entry.relPath) el.setAttribute('data-rel-path', entry.relPath);
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.setAttribute('aria-pressed', String(!!isSel));
      if (isCutEntry(entry)) el.classList.add('is-cut');
      if (isRealFolder && entry.relPath) {
        el.draggable = true;
        el.ondragstart = (ev) => {
          try {
            ev.dataTransfer.setData('text/x-fider-relpath', entry.relPath);
            ev.dataTransfer.effectAllowed = 'move';
          } catch {}
        };
        if (isFolder) {
          el.ondragover = (ev) => {
            if (ev.dataTransfer && ev.dataTransfer.types && Array.from(ev.dataTransfer.types).includes('text/x-fider-relpath')) {
              ev.preventDefault();
              el.classList.add('drop-target');
            }
          };
          el.ondragleave = () => el.classList.remove('drop-target');
          el.ondrop = async (ev) => {
            el.classList.remove('drop-target');
            const srcRel = ev.dataTransfer ? ev.dataTransfer.getData('text/x-fider-relpath') : '';
            if (!srcRel || srcRel === entry.relPath || srcRel.startsWith(entry.relPath + '/')) return;
            ev.preventDefault();
            ev.stopPropagation();
            const base = srcRel.split('/').pop();
            const dstRel = entry.relPath + '/' + base;
            if (dstRel === srcRel) return;
            try {
              await adapter().move(st.root, srcRel, dstRel, false);
              toast(uiText('Movido a ') + entry.name);
              logActivity(uiText('Moviste “') + base + '” → ' + entry.name, uiText('Archivos'));
              await loadCurrentDir(false);
            } catch (err) {
              if (err.status === 409 && await askConfirm(uiText('Destino existente'), uiText('Ya existe “') + dstRel + uiText('”. ¿Sobrescribir guardando respaldo?'), uiText('Sobrescribir'), true)) {
                await adapter().move(st.root, srcRel, dstRel, true);
                toast(uiText('Movido con respaldo a ') + entry.name);
                await loadCurrentDir(false);
              } else {
                toast(err.message);
              }
            }
          };
        }
      }

      const core = global.FiderCore;
      const isDot = String(entry.name || '').startsWith('.');
      const folderMetaTxt = (core && core.formatFolderMeta) ? core.formatFolderMeta(entry) : uiText('Carpeta');
      const typeTxt = (core && core.friendlyFileTypeLabel) ? core.friendlyFileTypeLabel(entry) : extBadge(entry);
      const sizeTxt = isFolder ? folderMetaTxt : fmtSize(entry.size || 0);
      const iconNode = isFolder ? buildFolderNode(entry, true) : buildFileChip(entry);
      const showSubDir = hasActiveDesktopFilter();
      const subText = isFolder
        ? (entry._isLocation && typeof entry.entries === 'number'
            ? (entry.kind === 'drive' ? uiText('Unidad') : entry.kind === 'home' ? uiText('Carpeta de usuario') : uiText('Carpeta'))
            : (uiText('Carpeta') + (entry.relPath && showSubDir && entry.relPath.includes('/') ? (' · ' + entry.relPath.split('/').slice(0, -1).join('/')) : '')))
        : (typeTxt + (entry.relPath && showSubDir && entry.relPath.includes('/') ? (' · ' + entry.relPath.split('/').slice(0, -1).join('/')) : ''));

      const makeFileMoreBtn = () => {
        const mb = document.createElement('button');
        mb.type = 'button';
        mb.className = 'row-more-btn';
        mb.setAttribute('aria-label', uiText('Más opciones de ') + entry.name);
        mb.title = uiText('Opciones de ') + entry.name;
        mb.textContent = '•••';
        mb.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          st.focusedEntry = entry;
          updateSelectionClasses();
          renderDetailPane();
          openContextMenu(ev, entry, mb);
        };
        return mb;
      };

      if (st.viewMode === 'grid') {
        el.className = 'grid-card' + (isSel ? ' selected' : '') + (isCutEntry(entry) ? ' is-cut' : '') + (isDot ? ' is-dotfile' : '');
        if (isRealFolder) {
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'file-check';
          cb.checked = st.selected.has(entry.relPath);
          cb.onclick = (ev) => {
            ev.stopPropagation();
            if (cb.checked) st.selected.add(entry.relPath); else st.selected.delete(entry.relPath);
            st.lastClickedIdx = entryIdx;
            updateSelectionClasses();
            if ($('statusLeft')) $('statusLeft').textContent = st.total + uiText(' elementos · ') + st.selected.size + uiText(' seleccionado(s)');
          };
          el.appendChild(cb);
          if (!isFolder) el.appendChild(makeFileMoreBtn());
        }
        const b = document.createElement('b');
        b.textContent = displayName(entry);
        const sm = document.createElement('small');
        sm.textContent = isFolder ? sizeTxt : (sizeTxt + ' · ' + (entry.date || fmtDate(entry.modTime)));
        el.append(iconNode, b, sm);
      } else {
        el.className = 'file-row' + (isRealFolder ? ' with-check' : '') + (isSel ? ' selected' : '') + (isCutEntry(entry) ? ' is-cut' : '') + (isDot ? ' is-dotfile' : '');
        if (isRealFolder) {
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'file-check';
          cb.checked = st.selected.has(entry.relPath);
          cb.onclick = (ev) => {
            ev.stopPropagation();
            if (cb.checked) st.selected.add(entry.relPath); else st.selected.delete(entry.relPath);
            st.lastClickedIdx = entryIdx;
            updateSelectionClasses();
            if ($('statusLeft')) $('statusLeft').textContent = st.total + uiText(' elementos · ') + st.selected.size + uiText(' seleccionado(s)');
          };
          el.appendChild(cb);
        }
        const body = document.createElement('span');
        const nm = document.createElement('span');
        nm.className = 'file-name';
        nm.textContent = displayName(entry);
        nm.title = entry.absPath || entry.relPath;
        const sb = document.createElement('span');
        sb.className = 'file-sub';
        sb.textContent = subText;
        body.append(nm, sb);
        const rightMeta = document.createElement('span');
        rightMeta.className = 'file-meta';
        const dB = document.createElement('b');
        dB.className = 'file-size-strong';
        dB.textContent = sizeTxt;
        rightMeta.append(dB, document.createTextNode(entry.date || fmtDate(entry.modTime)));

        const trail = (isRealFolder && !isFolder) ? makeFileMoreBtn() : (() => {
          const arrow = document.createElement('span');
          arrow.className = 'row-arrow';
          arrow.textContent = '›';
          return arrow;
        })();
        el.append(iconNode, body, rightMeta, trail);
      }

      el.addEventListener('contextmenu', (ev) => {
        if (!isRealFolder && entry._isLocation) return;
        ev.preventDefault();
        ev.stopPropagation();
        st.focusedEntry = entry;
        if (isRealFolder && entry.relPath && !st.selected.has(entry.relPath)) {
          st.selected.clear();
          st.selected.add(entry.relPath);
          st.lastClickedIdx = entryIdx;
        }
        updateSelectionClasses();
        renderDetailPane();
        openContextMenu(ev, entry);
      });

      const openThis = () => {
        if (isFolder) {
          if (entry._isLocation && entry.absPath) openFolder(entry.absPath);
          else navigateToDir(entry.relPath);
        } else {
          openFile(entry);
        }
      };

      el.onclick = (ev) => {
        st.focusedEntry = entry;
        if (ev && ev.shiftKey && isRealFolder && st.lastClickedIdx >= 0 && typeof entryIdx === 'number') {
          const lo = Math.min(st.lastClickedIdx, entryIdx);
          const hi = Math.max(st.lastClickedIdx, entryIdx);
          if (!(ev.ctrlKey || ev.metaKey)) st.selected.clear();
          for (let i = lo; i <= hi; i++) {
            const it = st.entries[i];
            if (it && it.relPath && !it._isLocation) st.selected.add(it.relPath);
          }
          updateSelectionClasses();
          renderDetailPane();
          if ($('statusLeft')) $('statusLeft').textContent = st.total + uiText(' elementos · ') + st.selected.size + uiText(' seleccionado(s)');
          return;
        }
        if (ev && (ev.ctrlKey || ev.metaKey) && isRealFolder && entry.relPath) {
          if (st.selected.has(entry.relPath)) st.selected.delete(entry.relPath);
          else st.selected.add(entry.relPath);
          st.lastClickedIdx = entryIdx;
          updateSelectionClasses();
          renderDetailPane();
          if ($('statusLeft')) $('statusLeft').textContent = st.total + uiText(' elementos · ') + st.selected.size + uiText(' seleccionado(s)');
          return;
        }
        st.lastClickedIdx = entryIdx;
        updateSelectionClasses();
        renderDetailPane();
        openThis();
      };
      el.onmouseenter = () => {
        if (!isMobile()) {
          if (st.selected.size || st.focusedEntry === entry) return;
          st.focusedEntry = entry;
          renderDetailPane();
        }
      };
      el.onkeydown = (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          openThis();
        } else if (ev.key === ' ') {
          ev.preventDefault();
          if (isRealFolder && entry.relPath) {
            if (st.selected.has(entry.relPath)) st.selected.delete(entry.relPath);
            else st.selected.add(entry.relPath);
            const cb = el.querySelector('.file-check');
            if (cb) cb.checked = st.selected.has(entry.relPath);
            if ($('statusLeft')) $('statusLeft').textContent = st.total + uiText(' elementos · ') + st.selected.size + uiText(' seleccionado(s)');
          } else {
            openThis();
          }
        }
      };
      return el;
    }

    // Virtualización DOM para carpetas con 150..10.000+ elementos
    if (st.viewMode === 'list' && st.entries.length > 150 && global.FiderCore && global.FiderCore.computeVisibleWindow) {
      const sample = buildItem(st.entries[0], 0);
      list.appendChild(sample);
      const rowHeight = sample.offsetHeight || 72;
      sample.remove();
      const paint = global.FiderCore.createRowWindow(list, i => buildItem(st.entries[i], i));
      const renderSlice = (overrideTop) => {
        const curTop = typeof overrideTop === 'number' ? overrideTop : list.scrollTop;
        const win = global.FiderCore.computeVisibleWindow(st.entries.length, curTop, rowHeight, list.clientHeight || 520, 8);
        paint(win);
      };
      list.onscroll = () => renderSlice();
      renderSlice(savedListTop !== null ? savedListTop : undefined);
    } else {
      st.entries.forEach((e, i) => list.appendChild(buildItem(e, i)));
    }
    list.style.minHeight = prevMinH;
    if (savedListTop !== null) list.scrollTop = savedListTop;
    if (savedMainTop !== null && mainPane) mainPane.scrollTop = savedMainTop;
  }

  function renderDetailPane() {
    const pane = $('fider-detail-pane');
    if (!pane) return;
    pane.textContent = '';

    const item = st.focusedEntry;
    if (!item && st.virtualMode === 'thispc') {
      const locs = (shell() && shell().getLocations ? shell().getLocations() : []);
      const totalFiles = locs.reduce((n, l) => n + (l.files || 0), 0);
      pane.innerHTML =
        '<div class="space-overview">' +
          '<img class="space-logo" src="/icon-256.png" width="68" height="68" alt="Fider">' +
          ("<h2>" + uiText("Tu espacio") + "</h2>") +
          ("<div class=\"detail-subtitle\">" + uiText("Todo empieza por tus carpetas.") + "</div>") +
          '<div class="space-metrics">' +
            '<div><b>' + locs.length + ("</b><span>" + uiText("Carpetas principales") + "</span></div>") +
            '<div><b>' + totalFiles.toLocaleString(uiText('es-AR')) + ("</b><span>" + uiText("Archivos") + "</span></div>") +
          '</div>' +
          ("<div class=\"space-privacy\"><span>🔒</span><div><b>" + uiText("Privado por defecto") + "</b><small>" + uiText("Nada se comparte sin tu confirmación.") + "</small></div></div>") +
          ("<div class=\"detail-tip\">" + uiText("Elegí una carpeta. Su ícono") + " <b>•••</b> " + uiText("abre las opciones; su nombre te lleva adentro.") + "</div>") +
          ("<div class=\"detail-actions\"><button id=\"fider-detail-import\" class=\"btn primary\" type=\"button\">" + uiText("＋ Abrir carpeta") + "</button></div>") +
        '</div>';
      const imp = $('fider-detail-import');
      if (imp) imp.onclick = () => $('ex-btn-pick').click();
      return;
    }

    if (!item && st.virtualMode === 'recent') {
      pane.innerHTML =
        '<div class="detail-preview"><span class="folder-icon orange"><span class="emoji">◷</span></span></div>' +
        ("<h2>" + uiText("Recientes") + "</h2>") +
        ("<div class=\"detail-subtitle\">" + uiText("Elegí un archivo para abrirlo en el visor.") + "</div>") +
        ("<div class=\"detail-tip\">" + uiText("Tus archivos permanecen privados mientras no los prepares para compartir.") + "</div>");
      return;
    }

    const target = item || {
      name: (st.dir ? st.dir.split('/').pop() : (st.root.split(/[\\/]/).filter(Boolean).pop() || uiText('Carpeta'))),
      isDir: true,
      absPath: st.dir ? fullPathOf({ relPath: st.dir }) : st.root,
      relPath: st.dir,
      tone: 'blue',
      emoji: '📁',
      entries: st.total
    };

    const preview = document.createElement('div');
    preview.className = 'detail-preview';
    preview.appendChild(target.isDir ? buildFolderNode(target, false) : buildFileChip(target));

    const h2 = document.createElement('h2');
    h2.textContent = target.name;
    const core = global.FiderCore;
    const typeLbl = (core && core.friendlyFileTypeLabel) ? core.friendlyFileTypeLabel(target) : (target.isDir ? uiText('Carpeta') : extBadge(target));
    const folderCountLbl = (core && core.formatFolderMeta) ? core.formatFolderMeta(target) : uiText('Carpeta local');
    const sub = document.createElement('div');
    sub.className = 'detail-subtitle';
    sub.textContent = target.isDir ? folderCountLbl : (typeLbl + ' · ' + fmtSize(target.size || 0));

    const div = document.createElement('div');
    div.className = 'detail-divider';

    const facts = document.createElement('div');
    facts.className = 'detail-facts-grid';
    const addFact = (k, v) => {
      const kb = document.createElement('b'); kb.textContent = k;
      const vs = document.createElement('span'); vs.textContent = v;
      facts.append(kb, vs);
      return vs;
    };
    addFact(uiText('Tipo'), typeLbl);
    let folderSizeSpan = null;
    if (target.isDir) {
      folderSizeSpan = addFact(uiText('Peso'), folderCountLbl);
      if (typeof target.itemCount === 'number' && target.itemCount >= 0) addFact(uiText('Elementos'), folderCountLbl);
    } else {
      addFact(uiText('Peso'), fmtSize(target.size || 0));
      const viewerMod = global.FiderViewers ? global.FiderViewers.findForEntry(target) : null;
      addFact(uiText('Visor'), viewerMod ? viewerMod.nombre : (target.category || uiText('archivo')));
    }
    addFact(uiText('Modificado'), target.date || fmtDate(target.modTime));

    if (folderSizeSpan && target.isDir && st.root && adapter() && typeof adapter().folderSize === 'function' && !target._isLocation) {
      const szKey = st.root + '|' + (target.relPath || '');
      const seq = ++st.detailSizeSeq;
      const showSz = (r) => {
        if (seq !== st.detailSizeSeq) return;
        folderSizeSpan.textContent = fmtSize(r.size || 0) + ' (' + (r.files || 0) + ' arch., ' + (r.dirs || 0) + ' carp.' + (r.truncated ? ', parcial' : '') + ')';
      };
      if (st.folderSizeCache.has(szKey)) {
        showSz(st.folderSizeCache.get(szKey));
      } else {
        const calculate = document.createElement('button');
        calculate.type = 'button';
        calculate.className = 'pill-btn silver sm';
        calculate.textContent = uiText('Calcular tamaño');
        folderSizeSpan.replaceChildren(calculate);
        calculate.onclick = () => {
          folderSizeSpan.textContent = uiText('Calculando…');
          adapter().folderSize(st.root, target.relPath || '').then((r) => {
            st.folderSizeCache.set(szKey, r);
            showSz(r);
          }).catch(() => {
            if (seq === st.detailSizeSeq) folderSizeSpan.textContent = folderCountLbl;
          });
        };
      }
    }

    const actions = document.createElement('div');
    actions.className = 'detail-actions';

    const btnOpen = document.createElement('button');
    btnOpen.type = 'button';
    btnOpen.className = 'btn primary';
    btnOpen.textContent = target.isDir ? uiText('◉ Abrir carpeta') : uiText('◉ Abrir en visor');
    btnOpen.onclick = () => {
      if (target.isDir) {
        if (target._isLocation && target.absPath) openFolder(target.absPath);
        else if (target.relPath && target.relPath !== st.dir) navigateToDir(target.relPath);
        else loadCurrentDir(false);
      } else {
        openFile(target);
      }
    };
    actions.appendChild(btnOpen);

    const mkDetailBtn = (txt, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn' + (cls ? ' ' + cls : '');
      b.textContent = txt;
      b.onclick = fn;
      return b;
    };

    if (target.isDir) {
      if (item && st.virtualMode === 'folder' && target.relPath && !target._isLocation) {
        actions.append(
          mkDetailBtn(uiText('📋 Copiar'), '', () => setClipboard('copy', [target])),
          mkDetailBtn(uiText('✂ Cortar'), '', () => setClipboard('cut', [target])),
          mkDetailBtn(uiText('↪ Mover a…'), '', () => actionCopyOrMove(true, [target])),
          mkDetailBtn(uiText('⧉ Duplicar'), '', () => actionDuplicate([target])),
          mkDetailBtn(uiText('✎ Renombrar'), '', () => { st.selected.clear(); st.selected.add(target.relPath); actionRename(); }),
          mkDetailBtn('🗜 ZIP', '', () => { st.selected.clear(); st.selected.add(target.relPath); actionCreateZip(); }),
          mkDetailBtn(uiText('🗑 Papelera'), 'danger', () => { st.selected.clear(); st.selected.add(target.relPath); actionTrashSelected(); })
        );
      }
    } else {
      const targetRoot = target._root || st.root;
      if (st.virtualMode === 'folder' && target.relPath && !target._isLocation) {
        actions.append(
          mkDetailBtn(uiText('📋 Copiar'), '', () => setClipboard('copy', [target])),
          mkDetailBtn(uiText('✂ Cortar'), '', () => setClipboard('cut', [target])),
          mkDetailBtn(uiText('↪ Mover a…'), '', () => actionCopyOrMove(true, [target])),
          mkDetailBtn(uiText('⧉ Duplicar'), '', () => actionDuplicate([target])),
          mkDetailBtn(uiText('✎ Renombrar'), '', () => { st.selected.clear(); st.selected.add(target.relPath); actionRename(); }),
          mkDetailBtn(uiText('🗜 Comprimir ZIP'), '', () => { st.selected.clear(); st.selected.add(target.relPath); actionCreateZip(); })
        );
        if (isZipEntry(target)) {
          actions.appendChild(mkDetailBtn(uiText('📤 Extraer ZIP'), '', () => actionExtractZip(target)));
        }
        actions.append(
          mkDetailBtn(uiText('↗ Abrir externamente'), '', () => actionOpenExternal(target)),
          mkDetailBtn(uiText('🗑 Papelera'), 'danger', () => { st.selected.clear(); st.selected.add(target.relPath); actionTrashSelected(); })
        );
      }
      if (global.FiderSendTo && typeof global.FiderSendTo.openMenu === 'function' && targetRoot) {
        const btnSendTo = document.createElement('button');
        btnSendTo.type = 'button';
        btnSendTo.className = 'btn';
        btnSendTo.textContent = uiText('↗ Enviar a…');
        btnSendTo.onclick = () => {
          global.FiderSendTo.openMenu({
            root: targetRoot,
            relPath: target.relPath,
            name: target.name,
            mime: target.mime || '',
            source: 'explorer'
          });
        };
        actions.appendChild(btnSendTo);
      }
    }

    const tip = document.createElement('div');
    tip.className = 'detail-tip';
    tip.textContent = target.isDir
      ? uiText('Nada se comparte ni modifica hasta que vos lo confirmes explícitamente.')
      : uiText('Tus archivos originales no se mueven ni alteran al abrir el visor.');

    pane.append(preview, h2, sub, div, facts, actions, tip);
  }

  function replaceViewerBody() {
    const old = $('ex-viewer-body');
    if (!old) return null;
    const exViewerBody = old.cloneNode(false);
    old.replaceWith(exViewerBody);
    if (exViewerBody && global.FiderViewers && typeof global.FiderViewers.attachSwipe === 'function') {
      const pagedIds = new Set(['pdf', 'pptx', 'odp', 'cbz', 'epub', 'model3d']);
      exViewerBody.addEventListener('fider-viewer-swipe', (ev) => {
        const dir = ev && ev.detail && Number(ev.detail.dir);
        if (dir === 1 || dir === -1) stepViewerFile(dir);
      });
      global.FiderViewers.attachSwipe(
        exViewerBody,
        () => { if (!pagedIds.has(st.viewerCurrentId)) stepViewerFile(1); },
        () => { if (!pagedIds.has(st.viewerCurrentId)) stepViewerFile(-1); },
        { chainBoundary: false }
      );
    }
    return exViewerBody;
  }

  async function mountViewer(mod, body, archivo, context) {
    const signal = st.activeToolbarDock?.signal;
    const handle = await global.FiderViewers.openWithFeedback(mod, body, archivo, { ...context, signal });
    if (!body.isConnected || signal?.aborted) {
      handle?.cerrar?.();
      return false;
    }
    st.activeViewerHandle = handle;
    return true;
  }

  async function openFile(entry) {
    if (!uiSettings().autoPreview) {
      toast(uiText('La vista previa al abrir archivos está desactivada en Ajustes.'));
      return;
    }
    if (st.activeViewerHandle && typeof st.activeViewerHandle.cerrar === 'function') {
      try { st.activeViewerHandle.cerrar(); } catch {}
      st.activeViewerHandle = null;
    }
    const useRoot = entry._root || st.root;
    st.activeFile = entry;
    st.focusedEntry = entry;
    st.viewerStandaloneSession = null;
    if (st.virtualMode !== 'recent') {
      st.recentFiles = [Object.assign({}, entry, { _root: useRoot })]
        .concat(st.recentFiles.filter((x) => !(x.relPath === entry.relPath && x._root === useRoot)))
        .slice(0, 20);
    }
    updateSelectionClasses();
    renderDetailPane();
    showViewerDrawer();

    const title = $('ex-viewer-title');
    const sub = $('ex-viewer-sub');
    const body = replaceViewerBody();
    const mod = global.FiderViewers.findForEntry(entry);
    st.viewerCurrentId = mod.id;
    const autoTheme = global.FiderViewers.viewerSurfaceTheme ? global.FiderViewers.viewerSurfaceTheme(mod.id) : 'dark';
    applyViewerSurfaceTheme(autoTheme);
    syncViewerQueue(entry, st.virtualMode === 'recent' ? st.recentFiles : st.entries);

    if (title) title.textContent = entry.name;
    if (sub) sub.textContent = entry.relPath + ' · ' + fmtSize(entry.size) + uiText(' · Visor: ') + mod.nombre;
    if (!body) return;
    body.textContent = '';
    attachViewerToolbarDock(body);

    const archivo = Object.assign({}, entry, {
      url: adapter().fileURL(useRoot, entry.relPath, false)
    });
    wireViewerSendTo({
      root: useRoot,
      relPath: entry.relPath,
      name: entry.name,
      mime: entry.mime || '',
      source: 'viewer'
    });
    const contexto = {
      root: useRoot,
      adapter: adapter(),
      puedeGuardar: !!entry.editable,
      onQuickSave: (saved) => {
        Object.assign(entry, saved);
        return openFile(entry);
      },
      notificar: toast,
      onRefresh: () => loadCurrentDir(false),
      onPlayAudio: (a) => startMusicFromEntry(a)
    };
    if (global.FiderViewers && typeof global.FiderViewers.populateViewerGearTools === 'function') {
      global.FiderViewers.populateViewerGearTools(
        $('ex-viewer-gear-menu'),
        entry,
        contexto,
        {
          onAction: closeViewerGearMenu,
          downloadUrl: adapter().fileURL(useRoot, entry.relPath, true),
          fontSlot: $('ex-viewer-font-slot'),
          toolsSlot: $('ex-viewer-tools-host')
        }
      );
    }
    try {
      if (!await mountViewer(mod, body, archivo, contexto)) return;
      if (st.activeToolbarDock) st.activeToolbarDock.sync();
      logActivity(uiText('Abriste “') + entry.name + '” (' + mod.nombre + ')', uiText('Archivos'));
    } catch (err) {
      if (!body.isConnected || err.name === 'AbortError') return;
      global.FiderViewers.showOpenError(body, err, () => openFile(entry));
    }
  }

  // ---- Operaciones sobre archivos (H1-04, H1-05, H2-06, H7-07) ----

  async function askPrompt(title, msg, defVal, ph) {
    if (shell() && typeof shell().promptDialog === 'function') {
      return shell().promptDialog(title, msg, defVal, ph);
    }
    return global.prompt(msg || title, defVal || '');
  }

  async function askConfirm(title, msg, okLbl, danger) {
    if (shell() && typeof shell().confirmDialog === 'function') {
      return shell().confirmDialog(title, msg, okLbl, danger);
    }
    return global.confirm(msg || title);
  }

  function isSafeItemName(raw) {
    const s = String(raw || '').trim();
    if (!s || s === '.' || s === '..') return false;
    return !/[\\/:*?"<>|\x00]/.test(s);
  }

  function isZipEntry(entry) {
    if (!entry || entry.isDir) return false;
    return /\.zip$/i.test(entry.name || entry.relPath || '');
  }

  function uniqueCopyRel(srcRel, existingSet) {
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
      if (!existingSet.has(rel.toLowerCase()) && !existingSet.has(candidate.toLowerCase())) {
        return rel;
      }
    }
    return parent ? `${parent}/${stem} (copia-${Date.now()})${ext}` : `${stem} (copia-${Date.now()})${ext}`;
  }

  function getSelectedEntries(fallbackEntry) {
    if (fallbackEntry && !fallbackEntry._isLocation) return [fallbackEntry];
    if (st.selected.size > 0) {
      const out = [];
      st.selected.forEach((rel) => {
        const hit = st.entries.find((e) => e.relPath === rel && !e._isLocation);
        if (hit) out.push(hit);
        else out.push({ relPath: rel, name: rel.split('/').pop(), isDir: false });
      });
      if (out.length) return out;
    }
    if (st.focusedEntry && !st.focusedEntry._isLocation && st.focusedEntry.relPath) return [st.focusedEntry];
    if (st.activeFile && st.activeFile.relPath) return [st.activeFile];
    return [];
  }

  function setClipboard(mode, entries) {
    if (!st.root || st.virtualMode !== 'folder') { toast(uiText('Abrí una carpeta primero.')); return; }
    const list = (entries && entries.length ? entries : getSelectedEntries()).filter((e) => e && e.relPath && !e._isLocation);
    if (!list.length) { toast(uiText('Seleccioná al menos un archivo o carpeta.')); return; }
    st.clipboard = {
      mode: mode === 'cut' ? 'cut' : 'copy',
      root: st.root,
      items: list.map((e) => ({ relPath: e.relPath, name: e.name || e.relPath.split('/').pop(), isDir: !!e.isDir }))
    };
    syncClipboardBar();
    updateSelectionClasses();
    const verb = st.clipboard.mode === 'cut' ? uiText('Cortado(s)') : uiText('Copiado(s)');
    toast(`${verb}: ${list.length === 1 ? '“' + list[0].name + '”' : list.length + uiText(' elementos')}${uiText(". Navegá y pegá con Ctrl+V o «Pegar aquí».")}`);
  }

  function clearSelection() {
    st.selected.clear();
    updateSelectionClasses();
    if ($('statusLeft')) $('statusLeft').textContent = st.total + uiText(' elementos · 0 seleccionado(s)');
  }

  function actionSelectAll() {
    if (st.virtualMode !== 'folder') return;
    st.selected.clear();
    st.entries.forEach((e) => { if (e && e.relPath && !e._isLocation) st.selected.add(e.relPath); });
    updateSelectionClasses();
    if ($('statusLeft')) $('statusLeft').textContent = st.total + uiText(' elementos · ') + st.selected.size + uiText(' seleccionado(s)');
  }

  async function actionNewFile() {
    if (!st.root || st.virtualMode !== 'folder') {
      toast(uiText('Primero entrá a una carpeta para crear un archivo nuevo.'));
      return;
    }
    const name = await askPrompt(uiText('Nuevo archivo'), uiText('Escribí el nombre del nuevo archivo (ej. notas.txt):'), 'notas.txt', 'nombre.txt');
    if (!name || !name.trim()) return;
    const clean = name.trim();
    if (!isSafeItemName(clean)) { toast(uiText('Nombre de archivo inválido.')); return; }
    const rel = st.dir ? st.dir + '/' + clean : clean;
    if (st.entries.some((e) => String(e.name || '').toLowerCase() === clean.toLowerCase())) {
      toast(uiText('Ya existe un elemento con ese nombre.'));
      return;
    }
    try {
      await adapter().saveText(st.root, rel, '', { note: uiText('archivo nuevo') });
      toast(uiText('Archivo creado: ') + clean);
      logActivity(uiText('Creaste el archivo “') + clean + '”', uiText('Archivos'));
      await loadCurrentDir(false);
    } catch (err) { toast(err.message); }
  }

  async function actionDuplicate(explicitEntries) {
    if (!st.root || st.virtualMode !== 'folder') { toast(uiText('Abrí una carpeta primero.')); return; }
    const targets = getSelectedEntries(explicitEntries && explicitEntries.length === 1 ? explicitEntries[0] : null);
    const list = (explicitEntries && explicitEntries.length) ? explicitEntries : targets;
    if (!list.length) { toast(uiText('Seleccioná al menos un elemento para duplicar.')); return; }
    const existingSet = new Set(st.entries.map((e) => String(e.name || '').toLowerCase()));
    st.entries.forEach((e) => { if (e.relPath) existingSet.add(e.relPath.toLowerCase()); });
    let okCount = 0;
    for (const item of list) {
      let dstRel = uniqueCopyRel(item.relPath, existingSet);
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          await adapter().copy(st.root, item.relPath, dstRel, false, st.root);
          existingSet.add(dstRel.toLowerCase());
          existingSet.add((dstRel.split('/').pop() || '').toLowerCase());
          okCount++;
          break;
        } catch (err) {
          if (err && err.status === 409) {
            existingSet.add(dstRel.toLowerCase());
            dstRel = uniqueCopyRel(item.relPath, existingSet);
          } else {
            toast(uiText('Error duplicando “') + item.name + '”: ' + err.message);
            break;
          }
        }
      }
    }
    if (okCount > 0) {
      toast(okCount === 1 ? uiText('Elemento duplicado.') : `${okCount}${uiText(" elementos duplicados.")}`);
      logActivity(`${uiText("Duplicaste ")}${okCount}${uiText(" elemento(s)")}`, uiText('Archivos'));
      await loadCurrentDir(false);
    }
  }

  async function actionPaste() {
    if (!st.clipboard || !st.clipboard.items.length) { toast(uiText('El portapapeles está vacío.')); return; }
    if (!st.root || st.virtualMode !== 'folder') { toast(uiText('Entrá a una carpeta destino antes de pegar.')); return; }
    const cb = st.clipboard;
    const isCut = cb.mode === 'cut';
    const sameRoot = String(cb.root || '').toLowerCase() === String(st.root || '').toLowerCase();
    const existingSet = new Set(st.entries.map((e) => String(e.name || '').toLowerCase()));
    st.entries.forEach((e) => { if (e.relPath) existingSet.add(e.relPath.toLowerCase()); });
    const fn = isCut ? moveTrackedFile : adapter().copy.bind(adapter());
    let okCount = 0;
    let hadErr = false;

    for (const item of cb.items) {
      const baseName = item.name || item.relPath.split('/').pop();
      const srcDir = item.relPath.includes('/') ? item.relPath.slice(0, item.relPath.lastIndexOf('/')) : '';
      let dstRel = st.dir ? `${st.dir}/${baseName}` : baseName;
      if (isCut && sameRoot && dstRel === item.relPath) {
        okCount++;
        continue;
      }
      if (!isCut && sameRoot && srcDir === st.dir) {
        dstRel = uniqueCopyRel(item.relPath, existingSet);
      }
      try {
        await fn(cb.root, item.relPath, dstRel, false, st.root);
        existingSet.add(dstRel.toLowerCase());
        existingSet.add((dstRel.split('/').pop() || '').toLowerCase());
        okCount++;
      } catch (err) {
        if (err && err.status === 409) {
          if (!isCut && sameRoot && srcDir === st.dir) {
            existingSet.add(dstRel.toLowerCase());
            const retryDst = uniqueCopyRel(item.relPath, existingSet);
            try {
              await fn(cb.root, item.relPath, retryDst, false, st.root);
              existingSet.add(retryDst.toLowerCase());
              okCount++;
              continue;
            } catch (e2) { hadErr = true; toast(e2.message); continue; }
          }
          if (await askConfirm(uiText('Destino existente'), `Ya existe “${dstRel}${uiText("”. ¿Sobrescribir guardando respaldo?")}`, uiText('Sobrescribir'), true)) {
            try {
              await fn(cb.root, item.relPath, dstRel, true, st.root);
              okCount++;
            } catch (e3) { hadErr = true; toast(e3.message); }
          }
        } else {
          hadErr = true;
          toast(`Error pegando “${baseName}”: ${err.message}`);
        }
      }
    }
    if (isCut && !hadErr && okCount > 0) {
      st.clipboard = null;
    }
    syncClipboardBar();
    if (okCount > 0) {
      toast(`${isCut ? uiText('Movido(s)') : uiText('Copiado(s)')} ${okCount}${uiText(" elemento(s) aquí.")}`);
      logActivity(`${isCut ? uiText('Moviste') : uiText('Pegaste')} ${okCount}${uiText(" elemento(s)")}`, uiText('Archivos'));
      await loadCurrentDir(false);
    }
  }

  async function actionExtractZip(entry) {
    if (!st.root || !entry || !entry.relPath) return;
    const stem = (entry.name || 'archivo.zip').replace(/\.zip$/i, '') || 'extraido';
    const defDir = st.dir ? `${st.dir}/${stem}` : stem;
    const destDir = await askPrompt(uiText('Extraer ZIP'), uiText('Carpeta destino (relativa a la raíz):'), defDir);
    if (!destDir || !destDir.trim()) return;
    try {
      await adapter().archiveExtract(st.root, entry.relPath, destDir.trim(), false);
      toast(uiText('ZIP extraído en: ') + destDir.trim());
      logActivity(`Extrajiste “${entry.name}” → ${destDir.trim()}`, uiText('Archivos'));
      await loadCurrentDir(false);
    } catch (err) {
      if (err && err.status === 409 && await askConfirm(uiText('Destino existente'), uiText('Algunos archivos ya existen en ese destino. ¿Sobrescribir?'), uiText('Sobrescribir'), true)) {
        await adapter().archiveExtract(st.root, entry.relPath, destDir.trim(), true);
        toast(uiText('ZIP extraído (con sobrescritura).'));
        await loadCurrentDir(false);
      } else {
        toast(err.message);
      }
    }
  }

  async function actionOpenExternal(entry) {
    if (!entry || !entry.relPath) return;
    try {
      await adapter().openExternal(entry._root || st.root, entry.relPath);
    } catch (err) { toast(err.message); }
  }

  function actionShowProperties(entry) {
    if (!entry) return;
    const abs = fullPathOf(entry);
    const kind = entry.isDir ? uiText('Carpeta') : (extBadge(entry) + ' (' + (entry.category || uiText('archivo')) + ')');
    const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const body =
      '<div class="ex-props-grid">' +
        ("<b>" + uiText("Nombre") + "</b><span>") + esc(entry.name) + '</span>' +
        ("<b>" + uiText("Tipo") + "</b><span>") + esc(kind) + '</span>' +
        ("<b>" + uiText("Tamaño") + "</b><span>") + esc(entry.isDir ? (typeof entry.entries === 'number' ? entry.entries + uiText(' elementos') : uiText('Carpeta')) : fmtSize(entry.size || 0)) + '</span>' +
        ("<b>" + uiText("Modificado") + "</b><span>") + esc(entry.modTime || entry.date || '—') + '</span>' +
        ("<b>" + uiText("Ruta") + "</b><span style=\"word-break:break-all\">") + esc(abs || entry.relPath || '—') + '</span>' +
      '</div>';
    if (shell() && typeof shell().openDialog === 'function') {
      shell().openDialog(uiText('Propiedades · ') + entry.name, body, ("<button class=\"btn primary\" type=\"button\" data-fider-close>" + uiText("Cerrar") + "</button>"), false);
    } else {
      toast(`${entry.name} · ${kind} · ${abs}`);
    }
  }

  function closeContextMenu() {
    const m = $('ex-context-menu');
    if (m) { m.classList.add('hidden'); m.textContent = ''; }
  }

  function openContextMenu(ev, targetEntry, anchorBtn) {
    const m = $('ex-context-menu');
    if (!m) return;
    m.textContent = '';
    const isRealFolder = st.virtualMode === 'folder' && !!st.root;
    const addItem = (label, fn, opts) => {
      const o = opts || {};
      const b = document.createElement('button');
      b.type = 'button';
      if (o.danger) b.className = 'danger';
      if (o.disabled) b.disabled = true;
      b.textContent = label;
      b.onclick = () => { closeContextMenu(); fn(); };
      m.appendChild(b);
    };
    const addSep = () => m.appendChild(document.createElement('hr'));

    if (!targetEntry) {
      addItem(uiText('📋 Pegar aquí'), actionPaste, { disabled: !isRealFolder || !st.clipboard });
      addSep();
      addItem(uiText('＋ Nueva carpeta'), actionNewFolder, { disabled: !isRealFolder });
      addItem(uiText('＋ Nuevo archivo'), actionNewFile, { disabled: !isRealFolder });
      addItem(uiText('☑ Seleccionar todo'), actionSelectAll, { disabled: !isRealFolder || !st.entries.length });
      addSep();
      addItem(uiText('↻ Actualizar'), () => loadCurrentDir(false));
    } else if (targetEntry.isDir) {
      addItem(uiText('◉ Abrir carpeta'), () => {
        if (targetEntry._isLocation && targetEntry.absPath) openFolder(targetEntry.absPath);
        else navigateToDir(targetEntry.relPath);
      });
      if (isRealFolder && !targetEntry._isLocation) {
        addSep();
        addItem(uiText('📋 Copiar'), () => setClipboard('copy', getSelectedEntries(targetEntry)));
        addItem(uiText('✂ Cortar'), () => setClipboard('cut', getSelectedEntries(targetEntry)));
        addItem(uiText('↪ Mover a…'), () => actionCopyOrMove(true, getSelectedEntries(targetEntry)));
        addItem(uiText('⧉ Duplicar'), () => actionDuplicate(getSelectedEntries(targetEntry)));
        addItem(uiText('✎ Renombrar'), () => { st.selected.clear(); st.selected.add(targetEntry.relPath); actionRename(); });
        addItem(uiText('🗜 Comprimir ZIP'), () => { st.selected.clear(); st.selected.add(targetEntry.relPath); actionCreateZip(); });
      }
      addSep();
      addItem(uiText('ⓘ Propiedades'), () => actionShowProperties(targetEntry));
      if (isRealFolder && !targetEntry._isLocation) {
        addItem(uiText('🗑 Enviar a papelera'), () => { st.selected.clear(); st.selected.add(targetEntry.relPath); actionTrashSelected(); }, { danger: true });
      }
    } else {
      addItem(uiText('◉ Abrir en visor'), () => openFile(targetEntry));
      addItem(uiText('↗ Abrir externamente'), () => actionOpenExternal(targetEntry));
      if (isRealFolder && !targetEntry._isLocation) {
        addSep();
        addItem(uiText('📋 Copiar'), () => setClipboard('copy', getSelectedEntries(targetEntry)));
        addItem(uiText('✂ Cortar'), () => setClipboard('cut', getSelectedEntries(targetEntry)));
        addItem(uiText('↪ Mover a…'), () => actionCopyOrMove(true, getSelectedEntries(targetEntry)));
        addItem(uiText('⧉ Duplicar'), () => actionDuplicate(getSelectedEntries(targetEntry)));
        addItem(uiText('✎ Renombrar'), () => { st.selected.clear(); st.selected.add(targetEntry.relPath); actionRename(); });
        addItem(uiText('🗜 Comprimir ZIP'), () => { st.selected.clear(); st.selected.add(targetEntry.relPath); actionCreateZip(); });
        if (isZipEntry(targetEntry)) addItem(uiText('📤 Extraer ZIP'), () => actionExtractZip(targetEntry));
      }
      addSep();
      addItem(uiText('ⓘ Propiedades'), () => actionShowProperties(targetEntry));
      if (isRealFolder && !targetEntry._isLocation) {
        addItem(uiText('🗑 Enviar a papelera'), () => { st.selected.clear(); st.selected.add(targetEntry.relPath); actionTrashSelected(); }, { danger: true });
      }
    }

    m.classList.remove('hidden');
    let x = ev.clientX || 0;
    let y = ev.clientY || 0;
    if (anchorBtn && typeof anchorBtn.getBoundingClientRect === 'function') {
      const r = anchorBtn.getBoundingClientRect();
      x = r.right - 210;
      y = r.bottom + 4;
    }
    const mw = m.offsetWidth || 220;
    const mh = m.offsetHeight || 240;
    m.style.left = Math.max(8, Math.min(global.innerWidth - mw - 8, x)) + 'px';
    m.style.top = Math.max(8, Math.min(global.innerHeight - mh - 8, y)) + 'px';
  }

  async function actionNewFolder() {
    if (!st.root) {
      toast(uiText('Primero entrá a una carpeta (o importá una) para crear subcarpetas reales.'));
      return;
    }
    const name = await askPrompt(uiText('Nueva carpeta'), uiText('Escribí el nombre de la nueva subcarpeta:'), uiText('Nueva carpeta'), uiText('Nombre de carpeta'));
    if (!name || !name.trim()) return;
    const rel = st.dir ? st.dir + '/' + name.trim() : name.trim();
    try {
      await adapter().mkdir(st.root, rel);
      toast(uiText('Carpeta creada: ') + rel);
      logActivity(uiText('Creaste la carpeta “') + name.trim() + '”', uiText('Archivos'));
      await loadCurrentDir(false);
    } catch (err) { toast(err.message); }
  }

  function singleTarget() {
    if (st.selected.size === 1) return Array.from(st.selected)[0];
    if (st.focusedEntry && !st.focusedEntry._isLocation) return st.focusedEntry.relPath;
    if (st.activeFile) return st.activeFile.relPath;
    toast(uiText('Seleccioná un archivo o carpeta primero.'));
    return '';
  }

  async function actionRename() {
    if (!st.root) { toast(uiText('Abrí una carpeta primero.')); return; }
    const src = singleTarget();
    if (!src) return;
    const curName = src.split('/').pop();
    const next = await askPrompt(uiText('Renombrar'), uiText('Nuevo nombre para “') + curName + '”:', curName);
    if (!next || !next.trim() || next.trim() === curName) return;
    const root = st.root;
    const name = next.trim();
    try {
      try {
        await adapter().rename(root, src, name, false);
      } catch (err) {
        if (err.status !== 409) throw err;
        if (!await askConfirm(uiText('Destino existente'), uiText('¿Querés reemplazar “') + name + '”?', uiText('Reemplazar'), true)) return;
        await adapter().rename(root, src, name, true);
      }
      const parent = src.slice(0, src.lastIndexOf('/') + 1);
      updateRecentPaths(root, src, parent + name);
      st.selected.clear();
      st.focusedEntry = null;
      toast(uiText('Renombrado a ') + name);
      logActivity(uiText('Renombraste “') + curName + '” → “' + name + '”', uiText('Archivos'));
      await loadCurrentDir(false);
    } catch (err) {
      toast(err.message);
    }
  }

  async function actionCopyOrMove(isMove, explicitEntries) {
    if (!st.root) { toast(uiText('Abrí una carpeta primero.')); return; }
    const targets = (explicitEntries && explicitEntries.length)
      ? explicitEntries.map((e) => e.relPath).filter(Boolean)
      : (st.selected.size ? Array.from(st.selected) : (() => { const s = singleTarget(); return s ? [s] : []; })());
    if (!targets.length) return;
    const label = isMove ? uiText('Mover') : uiText('Copiar');
    const fn = isMove ? moveTrackedFile : adapter().copy.bind(adapter());

    if (targets.length === 1) {
      const src = targets[0];
      const srcName = src.split('/').pop();
      const defName = isMove ? srcName : srcName.replace(/(\.[^/.]+)?$/, '-copia$1');
      const srcDir = src.includes('/') ? src.slice(0, src.lastIndexOf('/')) : st.dir;
      const dst = (global.FiderViewers && typeof global.FiderViewers.pickFolderInRoot === 'function')
        ? await global.FiderViewers.pickFolderInRoot(adapter(), st.root, {
            startDir: srcDir,
            title: label + ' “' + srcName + '”',
            defaultFileName: defName,
            confirmLabel: label
          })
        : await askPrompt(label + uiText(' archivo'), label + ' “' + src + '” hacia la ruta relativa:', isMove ? src : src.replace(/(\.[^/.]+)?$/, '-copia$1'));
      if (!dst || !dst.trim() || dst.trim() === src) return;
      try {
        await fn(st.root, src, dst.trim(), false, st.root);
        toast(label + ' completado: ' + dst.trim());
        logActivity(label + ': ' + dst.trim(), uiText('Archivos'));
        await loadCurrentDir(false);
      } catch (err) {
        if (err.status === 409 && await askConfirm(uiText('Destino existente'), uiText('Ya existe “') + dst.trim() + uiText('”. ¿Sobrescribir guardando respaldo en historial?'), uiText('Sobrescribir'), true)) {
          await fn(st.root, src, dst.trim(), true, st.root);
          toast(label + uiText(' completado con respaldo.'));
          await loadCurrentDir(false);
        } else {
          toast(err.message);
        }
      }
      return;
    }

    // Selección múltiple (2+ archivos o carpetas)
    const destFolder = (global.FiderViewers && typeof global.FiderViewers.pickFolderInRoot === 'function')
      ? await global.FiderViewers.pickFolderInRoot(adapter(), st.root, {
          startDir: st.dir,
          title: `${label} ${targets.length}${uiText(" elementos a carpeta")}`,
          defaultFileName: '',
          confirmLabel: label + uiText(' aquí')
        })
      : await askPrompt(`${label} ${targets.length}${uiText(" elementos")}`, uiText('Carpeta destino (ruta relativa):'), st.dir);
    if (destFolder === null || destFolder === undefined) return;
    const cleanFolder = String(destFolder).trim().replace(/^\/+|\/+$/g, '');
    let okCount = 0;
    for (const src of targets) {
      const baseName = src.split('/').pop();
      const dstRel = cleanFolder ? `${cleanFolder}/${baseName}` : baseName;
      if (dstRel === src) continue;
      try {
        await fn(st.root, src, dstRel, false, st.root);
        okCount++;
      } catch (err) {
        if (err.status === 409 && await askConfirm(uiText('Destino existente'), `Ya existe “${dstRel}${uiText("”. ¿Sobrescribir guardando respaldo?")}`, uiText('Sobrescribir'), true)) {
          try { await fn(st.root, src, dstRel, true, st.root); okCount++; } catch (e2) { toast(e2.message); }
        } else {
          toast(`${uiText("Error con “")}${baseName}”: ${err.message}`);
        }
      }
    }
    if (okCount > 0) {
      if (isMove) st.selected.clear();
      toast(`${label} completado (${okCount}${uiText(" elemento(s)).")}`);
      logActivity(`${label} ${okCount}${uiText(" elemento(s) → ")}${cleanFolder || '/'}`, uiText('Archivos'));
      await loadCurrentDir(false);
    }
  }

  async function actionTrashSelected() {
    if (!st.root) { toast(uiText('Abrí una carpeta primero.')); return; }
    const targets = st.selected.size
      ? Array.from(st.selected)
      : (st.focusedEntry && !st.focusedEntry._isLocation ? [st.focusedEntry.relPath] : (st.activeFile ? [st.activeFile.relPath] : []));
    if (!targets.length || targets.some((rel) => !rel)) { toast(uiText('Seleccioná al menos un elemento.')); return; }
    const root = st.root;
    const label = targets.length === 1 ? '“' + targets[0] + '”' : targets.length + uiText(' elementos seleccionados');
    if (!await askConfirm(uiText('Enviar a la papelera'), uiText('¿Enviar ') + label + uiText(' a la papelera recuperable?'), uiText('Enviar a papelera'), true)) return;
    const failed = [];
    for (const rel of targets) {
      try {
        await adapter().trash(root, rel);
        updateRecentPaths(root, rel, null);
      } catch (err) {
        failed.push(rel);
      }
    }
    const moved = targets.length - failed.length;
    st.selected = new Set(failed);
    st.focusedEntry = null;
    st.activeFile = null;
    toast(moved + ' a la papelera.' + (failed.length ? uiText(' No se movieron: ') + failed.join(', ') + '.' : ''));
    if (moved) logActivity(uiText('Enviaste ') + moved + uiText(' elemento(s) a la papelera'), uiText('Archivos'));
    await loadCurrentDir(false);
  }

  async function actionShowTrash() {
    if (!st.root) { toast(uiText('Abrí una carpeta primero.')); return; }
    showViewerDrawer();
    const body = replaceViewerBody();
    const title = $('ex-viewer-title');
    const sub = $('ex-viewer-sub');
    if (title) title.textContent = uiText('Papelera recuperable');
    if (sub) sub.textContent = uiText('Elementos borrados externamente sin crear archivos ocultos en tu carpeta.');
    body.textContent = uiText('Cargando papelera...');
    const out = await adapter().listTrash(st.root);
    const items = out.items || [];
    body.textContent = '';
    if (!items.length) {
      body.textContent = uiText('La papelera está vacía.');
      return;
    }
    const head = document.createElement('div');
    head.className = 'ex-trash-head';
    const cnt = document.createElement('span');
    cnt.textContent = items.length + uiText(' elemento(s) en papelera');
    const bEmpty = document.createElement('button');
    bEmpty.type = 'button'; bEmpty.className = 'btn small danger'; bEmpty.textContent = uiText('🗑 Vaciar papelera');
    bEmpty.onclick = async () => {
      if (!await askConfirm(uiText('Vaciar papelera'), `${uiText("¿Eliminar definitivamente los ")}${items.length}${uiText(" elemento(s) de la papelera? Esta acción no se puede deshacer.")}`, uiText('Vaciar todo'), true)) return;
      await adapter().purgeAllTrash(st.root);
      toast(uiText('Papelera vaciada.'));
      await actionShowTrash();
    };
    head.append(cnt, bEmpty);
    body.appendChild(head);
    items.forEach((it) => {
      const row = document.createElement('div');
      row.className = 'v-hist-row';
      const lbl = document.createElement('span');
      lbl.textContent = (it.isDir ? '📁 ' : '📄 ') + it.originalRelPath + ' · ' + it.deletedAt;
      const bRest = document.createElement('button');
      bRest.type = 'button'; bRest.className = 'btn success small'; bRest.textContent = uiText('Restaurar');
      bRest.onclick = async () => {
        try {
          await adapter().restoreTrash(st.root, it.id, false);
        } catch (e) {
          if (e.status === 409 && await askConfirm(uiText('Archivo existente'), uiText('Ya existe un archivo en esa ruta. ¿Sobrescribir guardando respaldo?'), uiText('Restaurar y reemplazar'), true)) {
            await adapter().restoreTrash(st.root, it.id, true);
          } else { toast(e.message); return; }
        }
        toast(uiText('Restaurado: ') + it.originalRelPath);
        await loadCurrentDir(false);
        await actionShowTrash();
      };
      const bDel = document.createElement('button');
      bDel.type = 'button'; bDel.className = 'btn small danger'; bDel.textContent = uiText('Eliminar');
      bDel.onclick = async () => {
        if (!await askConfirm(uiText('Eliminar definitivamente'), uiText('¿Eliminar definitivamente “') + it.name + '” de la papelera?', uiText('Eliminar'), true)) return;
        await adapter().purgeTrash(st.root, it.id);
        await actionShowTrash();
      };
      row.append(lbl, bRest, bDel);
      body.appendChild(row);
    });
  }

  async function actionCreateZip() {
    if (!st.root) { toast(uiText('Abrí una carpeta primero.')); return; }
    const targets = st.selected.size
      ? Array.from(st.selected)
      : (st.focusedEntry && !st.focusedEntry._isLocation ? [st.focusedEntry.relPath] : (st.activeFile ? [st.activeFile.relPath] : []));
    if (!targets.length) { toast(uiText('Seleccioná archivos o carpetas para comprimir.')); return; }
    const dest = await askPrompt(uiText('Crear archivo ZIP'), uiText('Nombre del archivo ZIP a crear (ruta relativa):'), (st.dir ? st.dir + '/' : '') + 'archivos.zip');
    if (!dest || !dest.trim()) return;
    try {
      const e = await adapter().archiveCreate(st.root, targets, dest.trim(), false);
      toast('ZIP creado: ' + e.relPath + ' (' + fmtSize(e.size) + ')');
      logActivity(uiText('Creaste el comprimido “') + e.relPath + '”', uiText('Archivos'));
      await loadCurrentDir(false);
    } catch (err) { toast(err.message); }
  }

  async function actionCompareTwoFiles() {
    if (!st.root) { toast(uiText('Abrí una carpeta primero.')); return; }
    const targets = Array.from(st.selected);
    if (targets.length !== 2) {
      toast(uiText('Marcá la casilla de exactamente 2 archivos de texto para compararlos.'));
      return;
    }
    showViewerDrawer();
    const body = replaceViewerBody();
    $('ex-viewer-title').textContent = uiText('Comparación: ') + targets[0] + ' ↔ ' + targets[1];
    $('ex-viewer-sub').textContent = uiText('Diferencias línea por línea');
    body.textContent = uiText('Calculando diferencias...');
    try {
      const res = await adapter().diffTexts({ root: st.root, pathA: targets[0], pathB: targets[1] });
      body.textContent = '';
      const pre = document.createElement('div');
      pre.className = 'v-diff-box';
      (res.lines || []).forEach((ln) => {
        const div = document.createElement('div');
        div.className = 'v-diff-' + ln.kind;
        div.textContent = (ln.kind === 'add' ? '+ ' : ln.kind === 'del' ? '- ' : '  ') + ln.text;
        pre.appendChild(div);
      });
      body.appendChild(pre);
    } catch (err) {
      body.textContent = err.message;
    }
  }

  function modes() { return global.FiderExplorerModes || {}; }
  function startMusicFromEntry(e) { if (modes().startMusicFromEntry) modes().startMusicFromEntry(e); }
  function playMusicAt(i) { if (modes().playMusicAt) modes().playMusicAt(i); }
  function renderMusicMode() { if (modes().renderMusicMode) modes().renderMusicMode(); }
  function renderPhotosMode() { if (modes().renderPhotosMode) modes().renderPhotosMode(); }
  function renderCategoryShelf(c, t) { if (modes().renderCategoryShelf) modes().renderCategoryShelf(c, t); }

  function renderCurrentMode() {
    if (st.slideTimer) { clearInterval(st.slideTimer); st.slideTimer = null; }
    const panel = $('ex-mode-panel');
    if (!panel) return;
    document.querySelectorAll('[data-ex-mode]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-ex-mode') === st.mode);
    });
    if (st.mode === 'files') {
      panel.classList.add('hidden');
      panel.textContent = '';
      return;
    }
    panel.classList.remove('hidden');
    if (st.mode === 'tools' && global.__FIDER_APP__) {
      st.mode = 'files';
      panel.classList.add('hidden');
      global.__FIDER_APP__.showScreen('tools');
      return;
    }
    if (st.mode === 'packs' && global.__FIDER_APP__) {
      st.mode = 'files';
      panel.classList.add('hidden');
      global.__FIDER_APP__.showScreen('packs');
      return;
    }
    if (!st.root) {
      panel.innerHTML = ("<div class=\"info-note\"><span>ℹ️</span><span>" + uiText("Abrí una carpeta de tu computadora para usar este modo.") + "</span></div>");
      return;
    }
    if (st.mode === 'music') renderMusicMode();
    else if (st.mode === 'photos') renderPhotosMode();
    else if (st.mode === 'reader') renderCategoryShelf(['ebook', 'pdf', 'markdown', 'text'], uiText('Modo Lectura (EPUB, CBZ, PDF, Markdown)'));
    else if (st.mode === 'video') renderCategoryShelf(['video'], uiText('Modo Video'));
  }

  function setViewMode(mode) {
    st.viewMode = mode === 'grid' ? 'grid' : 'list';
    saveLS(STORAGE_VIEW, st.viewMode);
    syncViewSwitch();
    renderEntries(undefined, { preserveScroll: true });
  }

  let _inited = false;
  function init() {
    if (_inited) return;
    applyAppearance();
    const view = $('view-explorer');
    if (!view) return;
    _inited = true;

    if ($('ex-btn-pick')) {
      $('ex-btn-pick').onclick = async () => {
        try {
          const res = await adapter().pickFolder();
          if (res && res.folder) openFolder(res.folder);
        } catch (err) { toast(err.message); }
      };
    }
    if ($('ex-btn-open')) $('ex-btn-open').onclick = () => openFolder($('ex-root-input').value);
    if ($('ex-root-input')) $('ex-root-input').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') openFolder(ev.target.value); });

    if ($('fider-back-btn')) $('fider-back-btn').onclick = () => goHistory(-1);
    if ($('fider-forward-btn')) $('fider-forward-btn').onclick = () => goHistory(1);
    if ($('fider-up-btn')) $('fider-up-btn').onclick = () => goUp();
    const toggleViewerFullscreen = () => {
      const overlay = $('ex-viewer-drawer');
      if (!overlay) return;
      closeViewerGearMenu();
      closeViewerToolsDrawer();
      if (document.fullscreenElement) {
        try { document.exitFullscreen(); } catch {}
      } else if (overlay.requestFullscreen) {
        overlay.requestFullscreen().catch(() => {});
      }
    };
    if ($('ex-viewer-close')) $('ex-viewer-close').onclick = hideViewerDrawer;
    if ($('ex-viewer-back-icon')) $('ex-viewer-back-icon').onclick = hideViewerDrawer;
    if ($('ex-viewer-prev-file')) $('ex-viewer-prev-file').onclick = () => stepViewerFile(-1);
    if ($('ex-viewer-next-file')) $('ex-viewer-next-file').onclick = () => stepViewerFile(1);
    if ($('ex-viewer-edge-prev')) $('ex-viewer-edge-prev').onclick = () => stepViewerFile(-1);
    if ($('ex-viewer-edge-next')) $('ex-viewer-edge-next').onclick = () => stepViewerFile(1);
    if ($('ex-viewer-all-types-toggle')) {
      $('ex-viewer-all-types-toggle').checked = !!st.viewerAllTypes;
      $('ex-viewer-all-types-toggle').onchange = (ev) => {
        st.viewerAllTypes = !!ev.target.checked;
        saveLS('fider_viewer_all_types', st.viewerAllTypes ? '1' : '0');
        const cur = st.viewerQueue[st.viewerQueueIdx] || st.activeFile;
        if (cur) syncViewerQueue(cur, st.viewerSourceEntries);
        toast(st.viewerAllTypes ? uiText('Ahora las flechas recorren todos los tipos de archivo.') : uiText('Ahora las flechas recorren solo el mismo tipo de archivo.'));
      };
    }
    if ($('ex-viewer-gear-btn')) $('ex-viewer-gear-btn').onclick = toggleViewerGearMenu;
    document.addEventListener('click', (ev) => {
      const gm = $('ex-viewer-gear-menu');
      const gb = $('ex-viewer-gear-btn');
      if (!gm || gm.classList.contains('hidden')) return;
      if (gm.contains(ev.target) || (gb && gb.contains(ev.target))) return;
      closeViewerGearMenu();
    });
    if ($('ex-viewer-reveal-btn')) $('ex-viewer-reveal-btn').onclick = () => setViewerImmersive(false);
    if ($('ex-gear-fullscreen')) $('ex-gear-fullscreen').onclick = toggleViewerFullscreen;
    if ($('ex-gear-immersive')) $('ex-gear-immersive').onclick = () => { closeViewerGearMenu(); setViewerImmersive(!st.viewerImmersive); };
    if ($('ex-gear-bg-toggle')) $('ex-gear-bg-toggle').onclick = () => {
      const order = ['auto', 'dark', 'light'];
      st.viewerThemeOverride = order[(order.indexOf(st.viewerThemeOverride) + 1) % order.length];
      applyViewerSurfaceTheme();
    };
    if ($('ex-viewer-go-explorer')) $('ex-viewer-go-explorer').onclick = () => {
      const targetDir = st.standaloneDir || currentFolderPath();
      hideViewerDrawer();
      if (targetDir) openFolder(targetDir, true);
    };
    if ($('ex-viewer-fullscreen')) $('ex-viewer-fullscreen').onclick = toggleViewerFullscreen;
    const pagedViewers = new Set(['pdf', 'epub', 'cbz', 'pptx', 'odp']);
    document.addEventListener('keydown', (ev) => {
      if (document.querySelector('.fider-picker-bd, .qe[open]')) return;
      const overlay = $('ex-viewer-drawer');
      const tag = (ev.target && ev.target.tagName) ? ev.target.tagName.toLowerCase() : '';
      const inEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || (ev.target && ev.target.isContentEditable);

      if (overlay && !overlay.classList.contains('hidden')) {
        if (ev.key === 'Escape') {
          if (inEditable) return;
          // Si hay un diálogo, popover o modal por encima del visor, dejar que Esc cierre solo la capa superior.
          const topDlg = $('fider-dialog-backdrop');
          const topPop = $('fider-pop');
          const topModal = document.querySelector('.modal-backdrop.show, .fider-picker-bd, #modal-backdrop:not(.hidden)');
          if ((topDlg && topDlg.classList.contains('show')) || (topPop && !topPop.classList.contains('hidden')) || topModal) {
            return;
          }
          ev.preventDefault();
          const gm = $('ex-viewer-gear-menu');
          if (gm && !gm.classList.contains('hidden')) { closeViewerGearMenu(); return; }
          if (global.FiderViewers.closeReaderSearch($('ex-viewer-body'))) return;
          if (st.viewerImmersive) { setViewerImmersive(false); return; }
          hideViewerDrawer();
          return;
        }
        if (!inEditable) {
          if ((ev.altKey && ev.key === 'ArrowLeft') || ev.key === '[') { ev.preventDefault(); stepViewerFile(-1); return; }
          if ((ev.altKey && ev.key === 'ArrowRight') || ev.key === ']') { ev.preventDefault(); stepViewerFile(1); return; }
          if (!ev.altKey && !ev.ctrlKey && !ev.metaKey && !pagedViewers.has(st.viewerCurrentId)) {
            if (ev.key === 'ArrowLeft') { ev.preventDefault(); stepViewerFile(-1); return; }
            if (ev.key === 'ArrowRight') { ev.preventDefault(); stepViewerFile(1); return; }
          }
        }
        return;
      }

      // Navegación por teclado en el explorador (flechas ↑/↓, Enter, Backspace)
      const viewEx = $('view-explorer');
      if (!viewEx || viewEx.classList.contains('hidden') || inEditable) return;
      if ($('fider-dialog-backdrop') && $('fider-dialog-backdrop').classList.contains('show')) return;
      if (ev.key === 'Escape') {
        const cm = $('ex-context-menu');
        if (cm && !cm.classList.contains('hidden')) { ev.preventDefault(); closeContextMenu(); return; }
        if (st.selected.size > 0) { ev.preventDefault(); clearSelection(); return; }
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'n') {
        ev.preventDefault(); actionNewFolder(); return;
      }
      if (st.virtualMode === 'folder' && st.root) {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'c') {
          const sel = getSelectedEntries();
          if (sel.length) { ev.preventDefault(); setClipboard('copy', sel); return; }
        }
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'x') {
          const sel = getSelectedEntries();
          if (sel.length) { ev.preventDefault(); setClipboard('cut', sel); return; }
        }
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'v') {
          if (st.clipboard) { ev.preventDefault(); actionPaste(); return; }
        }
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a') {
          ev.preventDefault(); actionSelectAll(); return;
        }
        if (ev.key === 'F2') {
          ev.preventDefault(); actionRename(); return;
        }
        if (ev.key === 'Delete') {
          ev.preventDefault(); actionTrashSelected(); return;
        }
      }
      if (st.mode !== 'files' || !st.entries.length) return;
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        const delta = ev.key === 'ArrowDown' ? 1 : -1;
        const curIdx = st.focusedEntry
          ? st.entries.findIndex((x) => x.relPath === st.focusedEntry.relPath && x.absPath === st.focusedEntry.absPath)
          : -1;
        const nextIdx = Math.max(0, Math.min(st.entries.length - 1, curIdx + delta));
        st.focusedEntry = st.entries[nextIdx];
        updateSelectionClasses();
        renderDetailPane();
        const row = $('ex-file-list') && $('ex-file-list').querySelector('[data-entry-key="' + CSS.escape((st.focusedEntry.absPath || '') + '|' + (st.focusedEntry.relPath || '')) + '"]');
        if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
      } else if (ev.key === 'Enter' && st.focusedEntry) {
        ev.preventDefault();
        const e = st.focusedEntry;
        if (e.isDir) {
          if (e._isLocation && e.absPath) openFolder(e.absPath);
          else navigateToDir(e.relPath);
        } else {
          openFile(e);
        }
      } else if (ev.key === 'Backspace' && st.virtualMode === 'folder') {
        ev.preventDefault();
        goUp();
      }
    });

    // Drag-and-drop de archivos externos hacia la carpeta abierta
    const fileListEl = $('ex-file-list');
    document.addEventListener('click', (ev) => {
      const cm = $('ex-context-menu');
      if (cm && !cm.classList.contains('hidden') && !cm.contains(ev.target)) closeContextMenu();
    });
    if (fileListEl) {
      fileListEl.addEventListener('contextmenu', (ev) => {
        if (ev.target === fileListEl && st.virtualMode === 'folder' && st.root) {
          ev.preventDefault();
          openContextMenu(ev, null);
        }
      });
      fileListEl.addEventListener('dragover', (ev) => {
        if (st.virtualMode !== 'folder' || !st.root) return;
        if (ev.dataTransfer && ev.dataTransfer.types && Array.from(ev.dataTransfer.types).includes('Files')) {
          ev.preventDefault();
          fileListEl.classList.add('ex-drop-active');
        }
      });
      fileListEl.addEventListener('dragleave', (ev) => {
        if (ev.target === fileListEl) fileListEl.classList.remove('ex-drop-active');
      });
      fileListEl.addEventListener('drop', async (ev) => {
        fileListEl.classList.remove('ex-drop-active');
        if (st.virtualMode !== 'folder' || !st.root) return;
        const dropped = ev.dataTransfer && ev.dataTransfer.files ? Array.from(ev.dataTransfer.files) : [];
        if (!dropped.length) return;
        ev.preventDefault();
        let savedCount = 0;
        for (const f of dropped) {
          if (f.size > 32 * 1024 * 1024) {
            toast('“' + f.name + uiText('” supera 32 MB para soltar directo en la ventana.'));
            continue;
          }
          try {
            const buf = new Uint8Array(await f.arrayBuffer());
            const b64 = global.FiderViewers.bytesToBase64(buf);
            const rel = st.dir ? (st.dir + '/' + f.name) : f.name;
            await adapter().saveBinary(st.root, rel, b64, { note: uiText('arrastrado al explorador') });
            savedCount++;
          } catch (err) {
            toast(uiText('Error guardando ') + f.name + ': ' + err.message);
          }
        }
        if (savedCount > 0) {
          toast(uiText('Se guardaron ') + savedCount + uiText(' archivo(s) en la carpeta.'));
          await loadCurrentDir(false);
        }
      });
    }

    let searchDebounce = null;
    if ($('ex-btn-search')) $('ex-btn-search').onclick = () => { clearTimeout(searchDebounce); runSearch(false); };
    const syncSearchClear = () => {
      const box = $('fider-searchbox');
      const inp = $('ex-search-input');
      if (box && inp) box.classList.toggle('has', !!inp.value);
    };
    if ($('ex-search-input')) {
      $('ex-search-input').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { clearTimeout(searchDebounce); runSearch(false); } });
      $('ex-search-input').addEventListener('input', () => {
        syncSearchClear();
        clearTimeout(searchDebounce);
        ++st.listSeq;
        st.hasMore = false;
        if ($('ex-load-more-wrap')) $('ex-load-more-wrap').classList.add('hidden');
        if (st.virtualMode === 'thispc') renderThisPC();
        else if (st.virtualMode === 'recent') renderRecent();
        else if (!$('ex-search-input').value.trim()) runSearch(false);
        else searchDebounce = setTimeout(() => runSearch(false), 320);
      });
    }
    const clearSearchAction = () => {
      clearTimeout(searchDebounce);
      if ($('ex-search-input')) $('ex-search-input').value = '';
      if ($('ex-ext-input')) $('ex-ext-input').value = '';
      syncSearchClear();
      if (st.virtualMode === 'thispc') renderThisPC();
      else if (st.virtualMode === 'recent') renderRecent();
      else runSearch(false);
      if ($('ex-search-input')) $('ex-search-input').focus();
    };
    if ($('ex-search-clear')) $('ex-search-clear').onclick = clearSearchAction;
    if ($('ex-btn-clear-search')) $('ex-btn-clear-search').onclick = clearSearchAction;

    if ($('fider-view-list')) $('fider-view-list').onclick = () => setViewMode('list');
    if ($('fider-view-grid')) $('fider-view-grid').onclick = () => setViewMode('grid');
    if ($('ex-btn-view-mode')) $('ex-btn-view-mode').onclick = () => setViewMode(st.viewMode === 'grid' ? 'list' : 'grid');
    syncViewSwitch();

    if ($('ex-sort-select')) {
      $('ex-sort-select').onchange = (ev) => {
        st.sortBy = ev.target.value;
        syncDesktopScopeAndSort();
        if (st.virtualMode === 'thispc') renderThisPC();
        else if (st.virtualMode === 'folder') runSearch();
      };
    }
    if ($('ex-sort-dir')) {
      $('ex-sort-dir').onclick = () => {
        st.desc = !st.desc;
        syncDesktopScopeAndSort();
        if (st.virtualMode === 'thispc') renderThisPC();
        else if (st.virtualMode === 'folder') runSearch();
      };
    }
    if ($('ex-scope-btn')) {
      $('ex-scope-btn').onclick = () => {
        st.scopeAll = !st.scopeAll;
        syncDesktopScopeAndSort();
        runSearch();
      };
    }
    syncDesktopScopeAndSort();
    renderDesktopFilterChips();
    if ($('ex-btn-load-more')) $('ex-btn-load-more').onclick = () => (hasActiveDesktopFilter() ? runSearch(true) : loadCurrentDir(true));

    if ($('ex-btn-mkdir')) $('ex-btn-mkdir').onclick = actionNewFolder;
    if ($('ex-btn-newfile')) $('ex-btn-newfile').onclick = actionNewFile;
    if ($('ex-btn-rename')) $('ex-btn-rename').onclick = actionRename;
    if ($('ex-btn-copy')) $('ex-btn-copy').onclick = () => actionCopyOrMove(false);
    if ($('ex-btn-move')) $('ex-btn-move').onclick = () => actionCopyOrMove(true);
    if ($('ex-btn-trash')) $('ex-btn-trash').onclick = actionTrashSelected;
    if ($('ex-btn-open-trash')) $('ex-btn-open-trash').onclick = actionShowTrash;
    if ($('ex-btn-zip')) $('ex-btn-zip').onclick = actionCreateZip;
    if ($('ex-btn-diff')) $('ex-btn-diff').onclick = actionCompareTwoFiles;

    document.querySelectorAll('[data-ex-mode]').forEach((b) => {
      b.onclick = () => { st.mode = b.getAttribute('data-ex-mode'); renderCurrentMode(); };
    });

    if ($('ex-theme-select')) $('ex-theme-select').onchange = (ev) => { saveLS(STORAGE_THEME, ev.target.value); applyAppearance(); };
    if ($('ex-density-select')) $('ex-density-select').onchange = (ev) => { saveLS(STORAGE_DENSITY, ev.target.value); applyAppearance(); };
    if ($('ex-ui-scale-select')) $('ex-ui-scale-select').onchange = (ev) => { saveLS(STORAGE_UI_SCALE, ev.target.value); applyAppearance(); };

    // Barra persistente de Modo Música (H9-01)
    const audio = $('fider-music-audio');
    if (audio) {
      audio.onended = () => {
        if (st.musicRepeat) { audio.currentTime = 0; audio.play().catch(() => {}); return; }
        if (st.musicShuffle && st.musicQueue.length > 1) {
          playMusicAt(Math.floor(Math.random() * st.musicQueue.length));
        } else {
          playMusicAt(st.musicIdx + 1);
        }
      };
    }
    if ($('fider-music-prev')) $('fider-music-prev').onclick = () => playMusicAt(st.musicIdx - 1);
    if ($('fider-music-next')) $('fider-music-next').onclick = () => playMusicAt(st.musicIdx + 1);
    if ($('fider-music-shuffle')) $('fider-music-shuffle').onclick = (ev) => { st.musicShuffle = !st.musicShuffle; ev.target.classList.toggle('active', st.musicShuffle); };
    if ($('fider-music-repeat')) $('fider-music-repeat').onclick = (ev) => { st.musicRepeat = !st.musicRepeat; ev.target.classList.toggle('active', st.musicRepeat); };
    if ($('fider-music-close')) $('fider-music-close').onclick = () => { if (audio) audio.pause(); $('fider-music-bar').classList.add('hidden'); };

    const last = loadLS(STORAGE_LAST_ROOT, '');
    if (last && $('ex-root-input')) $('ex-root-input').value = last;
  }

  async function openStandaloneSession(sessionId) {
    init();
    const token = global.__FIDER_UI_TOKEN__ || '';
    try {
      const res = await fetch('/api/standalone/list', {
        headers: { 'X-UI-Token': token },
        cache: 'no-store'
      });
      if (!res.ok) return;
      const data = await res.json();
      const sessions = data.sessions || [];
      if (!sessions.length) return;
      const sess = (sessionId && sessionId !== 'latest' && sessions.find((x) => x.id === sessionId)) || sessions[sessions.length - 1];
      if (!sess) return;

      st.standaloneDir = sess.containingDir || '';
      const decomp = decomposeDiskPath(st.standaloneDir);
      st.virtualMode = 'folder';
      st.root = decomp.root || st.standaloneDir;
      st.dir = decomp.dir || '';
      if ($('ex-root-input') && st.standaloneDir) $('ex-root-input').value = st.standaloneDir;

      const entry = {
        name: sess.fileName,
        relPath: sess.relPath,
        size: sess.size || 0,
        ext: sess.ext || '',
        viewerId: sess.viewerId || '',
        category: sess.executable ? 'unsupported' : (sess.viewerId === 'unsupported' ? 'unsupported' : ''),
        editable: !sess.readOnly && !sess.executable
      };

      showViewerDrawer(true);
      const title = $('ex-viewer-title');
      const sub = $('ex-viewer-sub');
      const body = replaceViewerBody();
      st.viewerStandaloneSession = sess;
      const mod = sess.executable ? global.FiderViewers.findForEntry({ ext: '.exe', category: 'unsupported' }) : global.FiderViewers.findForEntry(entry);
      st.viewerCurrentId = mod.id;
      const autoTheme = global.FiderViewers.viewerSurfaceTheme ? global.FiderViewers.viewerSurfaceTheme(mod.id) : 'dark';
      applyViewerSurfaceTheme(autoTheme);

      // Cargar archivos hermanos para habilitar Anterior/Siguiente y "Visualizar todos los tipos" en Abrir con Fider
      if (adapter() && typeof adapter().list === 'function' && sess.containingDir) {
        try {
          const sibRes = await adapter().list(sess.containingDir, { sortBy: 'name', limit: 500 });
          syncViewerQueue(entry, (sibRes && sibRes.entries) || [entry]);
        } catch {
          syncViewerQueue(entry, [entry]);
        }
      } else {
        syncViewerQueue(entry, [entry]);
      }

      if (title) title.textContent = sess.fileName;
      if (sub) {
        sub.textContent = (sess.readOnly ? uiText('Solo lectura (Abrir con Fider) · ') : uiText('Edición confirmada · ')) +
          fmtSize(sess.size || 0) + uiText(' · Visor: ') + mod.nombre;
      }
      if (!body) return;
      body.textContent = '';

      const noteBox = $('ex-viewer-standalone-note');
      if (noteBox) {
        noteBox.textContent = '';
        if (sess.executable) {
          noteBox.textContent = uiText('FG-104 · Archivo ejecutable (') + (sess.ext || 'bin') + uiText('): solo se muestran metadatos. Fider nunca ejecuta programas externos.');
          noteBox.classList.remove('hidden');
        } else {
          noteBox.textContent = uiText('Solo lectura. Para editar código, abrí el archivo desde su carpeta en Fider.');
          noteBox.classList.remove('hidden');
        }
      }

      if (sess.executable) {
        const execBanner = document.createElement('div');
        execBanner.className = 'v-subpanel';
        execBanner.textContent = uiText('FG-104 · Archivo ejecutable (') + (sess.ext || 'bin') + uiText('): solo se muestran metadatos. Fider nunca ejecuta programas externos.');
        body.appendChild(execBanner);
      }

      attachViewerToolbarDock(body);

      const fileURL = '/standalone-file?id=' + encodeURIComponent(sess.id) + '&path=' + encodeURIComponent(sess.relPath) + '&t=' + encodeURIComponent(token);
      const archivo = Object.assign({}, entry, { url: fileURL });
      if (!sess.executable) {
        wireViewerSendTo({
          root: sess.containingDir,
          relPath: sess.relPath,
          name: sess.fileName,
          mime: '',
          source: 'standalone-viewer'
        });
      } else {
        wireViewerSendTo(null);
      }
      const contexto = {
        root: sess.containingDir,
        adapter: adapter(),
        puedeGuardar: !sess.readOnly && !sess.executable,
        standalone: true,
        notificar: toast,
        onRefresh: () => loadCurrentDir(false),
        onPlayAudio: (a) => startMusicFromEntry(a),
        informarPosicion: () => {}
      };
      if (!await mountViewer(mod, body, archivo, contexto)) return;
      if (st.activeToolbarDock) st.activeToolbarDock.sync();
    } catch (err) {
      toast(uiText('Error abriendo archivo suelto: ') + err.message);
    }
  }

  async function openStandaloneSibling(sess, targetEntry) {
    if (!sess || !targetEntry) return;
    if (st.activeViewerHandle && typeof st.activeViewerHandle.cerrar === 'function') {
      try { st.activeViewerHandle.cerrar(); } catch {}
      st.activeViewerHandle = null;
    }
    const token = global.__FIDER_UI_TOKEN__ || '';
    const title = $('ex-viewer-title');
    const sub = $('ex-viewer-sub');
    const body = replaceViewerBody();
    const mod = global.FiderViewers.findForEntry(targetEntry);
    st.viewerCurrentId = mod.id;
    const autoTheme = global.FiderViewers.viewerSurfaceTheme ? global.FiderViewers.viewerSurfaceTheme(mod.id) : 'dark';
    applyViewerSurfaceTheme(autoTheme);
    syncViewerQueue(targetEntry, st.viewerSourceEntries);
    if (title) title.textContent = targetEntry.name;
    if (sub) sub.textContent = uiText('Solo lectura (Abrir con Fider) · ') + fmtSize(targetEntry.size || 0) + uiText(' · Visor: ') + mod.nombre;
    if (!body) return;
    body.textContent = '';
    attachViewerToolbarDock(body);
    const fileURL = '/standalone-file?id=' + encodeURIComponent(sess.id) + '&path=' + encodeURIComponent(targetEntry.relPath) + '&t=' + encodeURIComponent(token);
    const archivo = Object.assign({}, targetEntry, { url: fileURL, editable: false });
    wireViewerSendTo({ root: sess.containingDir, relPath: targetEntry.relPath, name: targetEntry.name, mime: targetEntry.mime || '', source: 'standalone-viewer' });
    await mountViewer(mod, body, archivo, {
      root: sess.containingDir,
      adapter: adapter(),
      puedeGuardar: false,
      standalone: true,
      notificar: toast,
      onRefresh: () => {},
      onPlayAudio: (a) => startMusicFromEntry(a),
      informarPosicion: () => {}
    });
    if (st.activeToolbarDock) st.activeToolbarDock.sync();
  }

  global.FiderExplorer = {
    init,
    openFolder,
    openStandaloneSession,
    showThisPC,
    showRecent,
    renderThisPC,
    renderEntries,
    renderCurrentMode,
    setMode: (m) => { st.mode = m; renderCurrentMode(); },
    getCurrentRoot: () => currentFolderPath(),
    getCurrentFolderPath: () => currentFolderPath(),
    hasClipboard: () => !!(st.clipboard && st.clipboard.items && st.clipboard.items.length),
    actions: {
      newFolder: actionNewFolder,
      newFile: actionNewFile,
      copyClip: () => setClipboard('copy', getSelectedEntries()),
      cutClip: () => setClipboard('cut', getSelectedEntries()),
      paste: actionPaste,
      duplicate: () => actionDuplicate(getSelectedEntries()),
      selectAll: actionSelectAll,
      clearSelection,
      extractZip: actionExtractZip,
      rename: actionRename,
      copy: () => actionCopyOrMove(false),
      move: () => actionCopyOrMove(true),
      trash: actionTrashSelected,
      openTrash: actionShowTrash,
      zip: actionCreateZip,
      diff: actionCompareTwoFiles
    },
    _ctx: { st, $, adapter, toast, fmtSize, iconFor, openFile, loadCurrentDir, currentFolderPath }
  };
  if ($('view-explorer')) init();
  else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
