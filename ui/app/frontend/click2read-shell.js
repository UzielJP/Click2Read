/* Click2Read Shell Controller — estética Aero Zafiro de lectura (escritorio + móvil)
 * para explorador universal offline, 29 visores, salas QR, herramientas y 7 packs.
 */
(function (global) {
  'use strict';

  const SETTINGS_KEY = 'click2read_ui_settings_v1';
  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const state = {
    home: '',
    primaryHome: '',
    drives: [],
    userRoots: [],
    locations: [],
    booted: false,
    activity: [],
    currentScreen: 'explorer',
    settings: {
      extensions: true,
      showHidden: false,
      autoPreview: true,
      animations: true,
      confirm: true,
      exitBehavior: 'ask'
    }
  };

  function loadSettings() {
    try {
      const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      if (raw && typeof raw === 'object') Object.assign(state.settings, raw);
    } catch {}
    if (!['ask', 'background', 'close'].includes(state.settings.exitBehavior)) {
      state.settings.exitBehavior = 'ask';
    }
    document.documentElement.classList.toggle('no-motion', !state.settings.animations);
    $$('[data-setting]').forEach((btn) => {
      const k = btn.getAttribute('data-setting');
      btn.setAttribute('aria-checked', String(!!state.settings[k]));
    });
    const exitSel = $('click2read-exit-behavior');
    if (exitSel) exitSel.value = state.settings.exitBehavior;
  }

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch {}
  }

  function toast(msg) {
    if (global.__CLICK2READ_APP__ && global.__CLICK2READ_APP__.showToast) {
      global.__CLICK2READ_APP__.showToast(msg);
      return;
    }
    const el = $('toast');
    if (el) {
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(toast._t);
      toast._t = setTimeout(() => el.classList.add('hidden'), 2600);
    }
  }

  function logActivity(text, area) {
    const icons = { Salas: '🔗', Herramientas: '🧰', Packs: '📦', Lectura: '📚' };
    state.activity.unshift({
      text,
      area: area || 'Archivos',
      when: new Date().toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }),
      icon: icons[area] || '▣'
    });
    state.activity = state.activity.slice(0, 60);
    if (state.currentScreen === 'activity') renderActivity();
  }

  const TILE_PATHS = {
    folder:  'M14 22h12l4 5h20v22H14z',
    photo:   '<rect x="14" y="16" width="36" height="32" rx="4"/><path d="M14 42l10-10 8 8 6-6 12 12"/><circle cx="41" cy="26" r="2"/>',
    music:   'M26 44V20l22-4v24M26 44a5 5 0 1 1-5-5M48 40a5 5 0 1 1-5-5',
    doc:     'M20 14h16l10 10v26H20zM36 14v10h10M26 33h14M26 41h14',
    book:    'M14 18h16c3 0 4 2 4 4v26c0-2-1-4-4-4H14zM50 18H34v30h16z',
    cube:    'M32 12l18 10v20L32 52 14 42V22zM14 22l18 10 18-10M32 32v20',
    globe:   '<circle cx="32" cy="32" r="18"/><path d="M14 32h36M32 14c-9 9-9 27 0 36M32 14c9 9 9 27 0 36"/>',
    link:    'M26 38l12-12M23 30l-3 3a7 7 0 0 0 10 10l3-3M41 34l3-3a7 7 0 0 0-10-10l-3 3',
    play:    'M24 18l22 14-22 14z',
    clock:   '<circle cx="32" cy="32" r="18"/><path d="M32 22v11l8 5"/>',
    down:    'M32 14v26M22 31l10 10 10-10M18 50h28',
    monitor: '<rect x="14" y="16" width="36" height="26" rx="3"/><path d="M26 50h12M32 42v8"/>',
    home:    'M14 30L32 14l18 16M20 28v20h24V28',
    gear:    '<circle cx="32" cy="32" r="7"/><path d="M32 12v8M32 44v8M12 32h8M44 32h8M18 18l6 6M40 40l6 6M46 18l-6 6M24 40l-6 6"/>',
    help:    'M24 26a8 8 0 1 1 11 7c-2 1-3 3-3 5M32 47v1',
    pencil:  'M16 48l4-12 22-22 8 8-22 22zM38 18l8 8',
    spark:   'M32 12l4 14 14 4-14 4-4 14-4-14-14-4 14-4z',
    plus:    'M14 22h12l4 5h20v22H14zM32 33v10M27 38h10',
    zip:     '<rect x="16" y="14" width="32" height="36" rx="4"/><path d="M32 14v36M28 22h8M28 30h8M28 38h8"/>',
    trash:   'M18 22h28M24 22v-4h16v4M22 22l2 28h16l2-28M29 30v12M35 30v12',
    diff:    'M18 22h12v20H18zM34 22h12v20H34z',
    wrench:  'M42 16a11 11 0 0 0-12 15L16 45a4 4 0 0 0 6 6l14-14a11 11 0 0 0 14-13l-6 6-6-6 6-6z',
    box:     'M14 23l18-9 18 9v18l-18 9-18-9zM14 23l18 9 18-9M32 32v18'
  };

  function ensureTileDefs() {
    if ($('click2read-svg-defs')) return;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'click2read-svg-defs';
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'absolute';
    svg.innerHTML = '<defs>' +
      '<linearGradient id="sgB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fd0ff"/><stop offset=".49" stop-color="#3a8fe2"/><stop offset=".5" stop-color="#1d6fcf"/><stop offset="1" stop-color="#33a0ee"/></linearGradient>' +
      '<linearGradient id="sgG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a6e896"/><stop offset=".49" stop-color="#48b43a"/><stop offset=".5" stop-color="#2a9a22"/><stop offset="1" stop-color="#59c84a"/></linearGradient>' +
      '<linearGradient id="sgO" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffc484"/><stop offset=".49" stop-color="#f08a1c"/><stop offset=".5" stop-color="#dd6809"/><stop offset="1" stop-color="#f59a30"/></linearGradient>' +
      '<linearGradient id="sgY" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe792"/><stop offset=".49" stop-color="#f3b224"/><stop offset=".5" stop-color="#dc960a"/><stop offset="1" stop-color="#f8c040"/></linearGradient>' +
      '<linearGradient id="sgR" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9e92"/><stop offset=".49" stop-color="#e14630"/><stop offset=".5" stop-color="#c6311e"/><stop offset="1" stop-color="#ef5c46"/></linearGradient>' +
      '<linearGradient id="sgP" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d7b8ff"/><stop offset=".49" stop-color="#9662e0"/><stop offset=".5" stop-color="#7a44c8"/><stop offset="1" stop-color="#a879ee"/></linearGradient>' +
      '<linearGradient id="sgS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e7eef4"/><stop offset=".49" stop-color="#9aa9b9"/><stop offset=".5" stop-color="#7c8b9c"/><stop offset="1" stop-color="#aab8c6"/></linearGradient>' +
      '<linearGradient id="sgGL" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity=".08"/></linearGradient>' +
    '</defs>';
    document.body.prepend(svg);
  }

  function renderTileSVG(colorKey, glyphKey, size) {
    const s = size || 24;
    const p = TILE_PATHS[glyphKey] || TILE_PATHS.doc;
    const body = p[0] === '<' ? p : '<path d="' + p + '"/>';
    const c = ['B', 'G', 'O', 'Y', 'R', 'P', 'S'].includes(colorKey) ? colorKey : 'B';
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 64 64" aria-hidden="true" class="click2read-tile-svg">' +
      '<rect x="2" y="2" width="60" height="60" rx="14" fill="url(#sg' + c + ')" stroke="rgba(0,25,60,.28)"/>' +
      '<g fill="none" stroke="#fff" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round">' + body + '</g>' +
      '<path d="M4 20C4 9 10 4 20 4h24c10 0 16 5 16 16-14 10-42 10-56 0z" fill="url(#sgGL)"/>' +
    '</svg>';
  }

  function hydrateNavTiles() {
    ensureTileDefs();
    $$('[data-tile]').forEach((el) => {
      const spec = (el.getAttribute('data-tile') || 'B:doc').split(':');
      el.innerHTML = renderTileSVG(spec[0], spec[1], 24);
    });
  }

  let activeDialogOnClose = null;

  function promptDialog(title, message, defaultValue, placeholder) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => { if (settled) return; settled = true; closeDialog(); resolve(val); };
      openDialog(
        title,
        (message ? '<p style="margin:0 0 10px">' + esc(message) + '</p>' : '') +
        '<input id="click2read-prompt-input" class="click2read-input" type="text" value="' + esc(defaultValue || '') + '" placeholder="' + esc(placeholder || '') + '" autocomplete="off">',
        '<button class="btn" type="button" id="click2read-prompt-cancel">Cancelar</button>' +
        '<button class="btn primary" type="button" id="click2read-prompt-ok">Aceptar</button>',
        false
      );
      const inp = $('click2read-prompt-input');
      const okBtn = $('click2read-prompt-ok');
      const cancelBtn = $('click2read-prompt-cancel');
      if (okBtn) okBtn.onclick = () => done(inp ? inp.value : '');
      if (cancelBtn) cancelBtn.onclick = () => done(null);
      activeDialogOnClose = () => done(null);
      if (inp) {
        inp.focus();
        inp.select();
        inp.onkeydown = (ev) => {
          if (ev.key === 'Enter') { ev.preventDefault(); done(inp.value); }
          else if (ev.key === 'Escape') { ev.preventDefault(); done(null); }
        };
      }
    });
  }

  function confirmDialog(title, message, confirmLabel, danger) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => { if (settled) return; settled = true; closeDialog(); resolve(val); };
      openDialog(
        title,
        '<p style="margin:0">' + esc(message || '') + '</p>',
        '<button class="btn" type="button" id="click2read-confirm-cancel">Cancelar</button>' +
        '<button class="btn ' + (danger ? 'danger' : 'primary') + '" type="button" id="click2read-confirm-ok">' + esc(confirmLabel || 'Confirmar') + '</button>',
        false
      );
      const okBtn = $('click2read-confirm-ok');
      const cancelBtn = $('click2read-confirm-cancel');
      if (okBtn) { okBtn.onclick = () => done(true); okBtn.focus(); }
      if (cancelBtn) cancelBtn.onclick = () => done(false);
      activeDialogOnClose = () => done(false);
    });
  }

  function closePopoverMenu() {
    const pop = $('click2read-pop');
    const bd = $('click2read-pop-bd');
    if (pop) pop.classList.add('hidden');
    if (bd) bd.classList.add('hidden');
    if ($('click2read-menu-btn')) $('click2read-menu-btn').setAttribute('aria-expanded', 'false');
    if ($('click2read-tools-toggle')) $('click2read-tools-toggle').setAttribute('aria-expanded', 'false');
  }

  function openPopoverMenu(anchorEl) {
    const pop = $('click2read-pop');
    const bd = $('click2read-pop-bd');
    if (!pop || !bd) return;
    if (!pop.classList.contains('hidden')) { closePopoverMenu(); return; }

    const ex = global.Click2ReadExplorer;
    const exSt = ex && ex._ctx ? ex._ctx.st : { root: '', mode: 'files', viewMode: 'list', sortBy: 'name', selected: new Set() };
    const inFolder = !!exSt.root && exSt.virtualMode === 'folder';
    const hasSel = (exSt.selected && exSt.selected.size > 0) || !!exSt.focusedEntry || !!exSt.activeFile;
    const twoSel = exSt.selected && exSt.selected.size === 2;

    const item = (act, color, glyph, label, checked, disabled) =>
      '<button type="button" role="menuitem" class="' + (glyph ? '' : 'pl') + '" data-pop="' + act + '" ' + (disabled ? 'disabled' : '') + '>' +
        (glyph ? renderTileSVG(color, glyph, 26) : '') +
        '<span>' + esc(label) + '</span>' +
        (checked ? '<span class="ck2">✓</span>' : '') +
      '</button>';

    const hasClip = !!(ex && typeof ex.hasClipboard === 'function' && ex.hasClipboard());

    pop.innerHTML =
      '<div class="lb">Acciones rápidas</div>' +
      item('pick', 'Y', 'folder', 'Abrir carpeta…') +
      item('open-path', 'B', 'home', 'Abrir ruta manual…') +
      item('tools', 'O', 'wrench', 'Herramientas locales') +
      item('packs', 'G', 'box', 'Centro de Packs') +
      '<hr><div class="lb">Operaciones de archivo</div>' +
      item('new-folder', 'G', 'plus', 'Nueva carpeta', false, !inFolder) +
      item('new-file', 'B', 'doc', 'Nuevo archivo', false, !inFolder) +
      item('copy-clip', 'B', 'doc', 'Copiar al portapapeles', false, !inFolder || !hasSel) +
      item('cut-clip', 'O', 'pencil', 'Cortar al portapapeles', false, !inFolder || !hasSel) +
      item('paste', 'G', 'down', 'Pegar aquí', false, !inFolder || !hasClip) +
      item('duplicate', 'P', 'doc', 'Duplicar', false, !inFolder || !hasSel) +
      item('copy', 'B', 'doc', 'Copiar a otra carpeta…', false, !inFolder || !hasSel) +
      item('move', 'O', 'folder', 'Mover a otra carpeta…', false, !inFolder || !hasSel) +
      item('rename', 'P', 'pencil', 'Renombrar', false, !inFolder || !hasSel) +
      item('select-all', 'S', 'spark', 'Seleccionar todo', false, !inFolder) +
      item('zip', 'Y', 'zip', 'Crear archivo ZIP', false, !inFolder || !hasSel) +
      item('diff', 'S', 'diff', 'Comparar 2 archivos marcados', false, !inFolder || !twoSel) +
      item('trash', 'R', 'trash', 'Enviar a papelera', false, !inFolder || !hasSel) +
      item('open-trash', 'S', 'trash', 'Ver papelera recuperable', false, !inFolder) +
      '<hr><div class="lb">Modos del explorador</div>' +
      item('mode-files', 'B', 'folder', 'Archivos', exSt.mode === 'files') +
      item('mode-share', 'G', 'link', 'Salas y QR en vivo', exSt.mode === 'share') +
      item('mode-music', 'O', 'music', 'Música', exSt.mode === 'music', !inFolder) +
      item('mode-photos', 'Y', 'photo', 'Fotos y diapositivas', exSt.mode === 'photos', !inFolder) +
      item('mode-reader', 'P', 'book', 'Lectura (PDF/EPUB/MD)', exSt.mode === 'reader', !inFolder) +
      item('mode-video', 'R', 'play', 'Video', exSt.mode === 'video', !inFolder) +
      item('mode-board', 'B', 'spark', 'Pizarra interactiva', exSt.mode === 'board') +
      '<hr><div class="lb">Vista</div>' +
      item('v-list', '', '', 'Lista', exSt.viewMode === 'list') +
      item('v-grid', '', '', 'Iconos', exSt.viewMode === 'grid');

    const isMobile = global.matchMedia && global.matchMedia('(max-width:680px)').matches;
    bd.className = 'click2read-pbd' + (isMobile ? ' dim' : '');
    pop.classList.remove('hidden');
    bd.classList.remove('hidden');
    if (anchorEl) anchorEl.setAttribute('aria-expanded', 'true');
    if (!isMobile && anchorEl) {
      const r = anchorEl.getBoundingClientRect();
      pop.style.top = Math.min(r.bottom + 8, global.innerHeight - 360) + 'px';
      pop.style.right = Math.max(12, global.innerWidth - r.right) + 'px';
      pop.style.left = '';
    } else {
      pop.style.top = '';
      pop.style.right = '';
      pop.style.left = '';
    }

    pop.querySelectorAll('[data-pop]').forEach((b) => {
      b.onclick = async () => {
        const act = b.getAttribute('data-pop');
        closePopoverMenu();
        if (act === 'pick' && $('ex-btn-pick')) $('ex-btn-pick').click();
        else if (act === 'open-path') {
          const val = await promptDialog('Abrir carpeta por ruta', 'Pegá la ruta local de tu carpeta (ej. C:\\Users\\...\\Documentos):', exSt.root || '', 'C:\\ruta\\a\\tu\\carpeta');
          if (val && val.trim() && ex && ex.openFolder) ex.openFolder(val.trim());
        } else if (act === 'tools' && global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('tools');
        else if (act === 'packs' && global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('packs');
        else if (act === 'new-folder' && ex && ex.actions) ex.actions.newFolder();
        else if (act === 'new-file' && ex && ex.actions && ex.actions.newFile) ex.actions.newFile();
        else if (act === 'copy-clip' && ex && ex.actions && ex.actions.copyClip) ex.actions.copyClip();
        else if (act === 'cut-clip' && ex && ex.actions && ex.actions.cutClip) ex.actions.cutClip();
        else if (act === 'paste' && ex && ex.actions && ex.actions.paste) ex.actions.paste();
        else if (act === 'duplicate' && ex && ex.actions && ex.actions.duplicate) ex.actions.duplicate();
        else if (act === 'select-all' && ex && ex.actions && ex.actions.selectAll) ex.actions.selectAll();
        else if (act === 'copy' && ex && ex.actions) ex.actions.copy();
        else if (act === 'move' && ex && ex.actions) ex.actions.move();
        else if (act === 'rename' && ex && ex.actions) ex.actions.rename();
        else if (act === 'zip' && ex && ex.actions) ex.actions.zip();
        else if (act === 'diff' && ex && ex.actions) ex.actions.diff();
        else if (act === 'trash' && ex && ex.actions) ex.actions.trash();
        else if (act === 'open-trash' && ex && ex.actions) ex.actions.openTrash();
        else if (act.startsWith('mode-') && ex && ex.setMode) {
          if (global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('explorer');
          ex.setMode(act.slice(5));
        } else if (act === 'v-list' && $('click2read-view-list')) $('click2read-view-list').click();
        else if (act === 'v-grid' && $('click2read-view-grid')) $('click2read-view-grid').click();
      };
    });
  }

  function openDialog(title, bodyHTML, footHTML, isFolderSheet) {
    activeDialogOnClose = null;
    const bd = $('click2read-dialog-backdrop');
    const dlg = $('click2read-dialog');
    if (!bd || !dlg) return;
    bd.classList.toggle('folder-action-backdrop', !!isFolderSheet);
    dlg.classList.toggle('folder-action-dialog', !!isFolderSheet);
    $('click2read-dialog-title').textContent = title;
    $('click2read-dialog-body').innerHTML = bodyHTML;
    $('click2read-dialog-foot').innerHTML = footHTML || '<button class="btn" type="button" data-click2read-close>Cancelar</button>';
    bd.classList.add('show');
    bd.querySelectorAll('[data-click2read-close]').forEach((b) => { b.onclick = closeDialog; });
    $('click2read-dialog-close').focus();
  }

  function closeDialog() {
    const cb = activeDialogOnClose;
    activeDialogOnClose = null;
    const bd = $('click2read-dialog-backdrop');
    const dlg = $('click2read-dialog');
    if (bd) bd.classList.remove('show', 'folder-action-backdrop');
    if (dlg) dlg.classList.remove('folder-action-dialog');
    if (typeof cb === 'function') cb();
  }

  function openFolderActions(info) {
    const subtitleParts = [];
    if (typeof info.files === 'number') subtitleParts.push(info.files + ' archivos');
    if (typeof info.entries === 'number') subtitleParts.push(info.entries + ' elementos');
    if (!subtitleParts.length) subtitleParts.push('Carpeta local');

    const extraOps = [];
    if (info.onCopy) extraOps.push('<button class="btn small" type="button" data-fa-copy>Copiar</button>');
    if (info.onCut) extraOps.push('<button class="btn small" type="button" data-fa-cut>Cortar</button>');
    if (info.onMove) extraOps.push('<button class="btn small" type="button" data-fa-move>Mover a…</button>');
    if (info.onDuplicate) extraOps.push('<button class="btn small" type="button" data-fa-dup>Duplicar</button>');
    if (info.onRename) extraOps.push('<button class="btn small" type="button" data-fa-rename>Renombrar</button>');
    if (info.onZip) extraOps.push('<button class="btn small" type="button" data-fa-zip>Crear ZIP</button>');
    if (info.onProperties) extraOps.push('<button class="btn small" type="button" data-fa-props>Propiedades</button>');
    if (info.onTrash) extraOps.push('<button class="btn small danger" type="button" data-fa-trash>Papelera</button>');

    const body =
      '<div class="folder-action-head">' +
        '<div class="folder-action-icon"><span class="folder-icon ' + esc(info.tone || 'blue') + '" style="transform:scale(1.2)"><span class="emoji">' + esc(info.emoji || '📁') + '</span></span></div>' +
        '<div><h3>' + esc(info.name) + '</h3><p>' + esc(subtitleParts.join(' · ')) + '</p></div>' +
      '</div>' +
      '<div class="folder-action-privacy"><span>🔒</span><div><b>Esta carpeta es privada</b><small>Primero podés revisarla. Nada se comparte todavía.</small></div></div>' +
      '<div class="folder-action-choices">' +
        '<button class="folder-choice primary-choice" type="button" data-fa-open>' +
          '<span class="folder-choice-icon">↗</span>' +
          '<span><b>Abrir carpeta</b><small>Entrar y explorar sus archivos con 29 visores.</small></span>' +
          '<span class="folder-choice-arrow">›</span>' +
        '</button>' +
        (info.onShare ? '<button class="folder-choice" type="button" data-fa-share>' +
          '<span class="folder-choice-icon">🔗</span>' +
          '<span><b>Compartir sala en vivo (QR)</b><small>Crear enlaces separados de Ver / Editar en 127.0.0.1 o túnel efímero.</small></span>' +
          '<span class="folder-choice-arrow">›</span>' +
        '</button>' : '') +
      '</div>' +
      (extraOps.length ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:11px">' + extraOps.join('') + '</div>' : '') +
      '<div class="folder-action-foot">✓ Se revisarán los archivos y secretos antes de compartir una sala. Nada sale de tu dispositivo sin tu confirmación.</div>';

    openDialog('Opciones de carpeta · ' + info.name, body, '<button class="btn" type="button" data-click2read-close>Cancelar</button>', true);
    const root = $('click2read-dialog-body');
    const bOpen = root.querySelector('[data-fa-open]');
    const bShare = root.querySelector('[data-fa-share]');
    if (bOpen) bOpen.onclick = () => { closeDialog(); info.onOpen && info.onOpen(); };
    if (bShare) bShare.onclick = () => { closeDialog(); info.onShare && info.onShare(); };
    const bCopy = root.querySelector('[data-fa-copy]');
    const bCut = root.querySelector('[data-fa-cut]');
    const bMove = root.querySelector('[data-fa-move]');
    const bDup = root.querySelector('[data-fa-dup]');
    const bRen = root.querySelector('[data-fa-rename]');
    const bZip = root.querySelector('[data-fa-zip]');
    const bProps = root.querySelector('[data-fa-props]');
    const bTr = root.querySelector('[data-fa-trash]');
    if (bCopy) bCopy.onclick = () => { closeDialog(); info.onCopy && info.onCopy(); };
    if (bCut) bCut.onclick = () => { closeDialog(); info.onCut && info.onCut(); };
    if (bMove) bMove.onclick = () => { closeDialog(); info.onMove && info.onMove(); };
    if (bDup) bDup.onclick = () => { closeDialog(); info.onDuplicate && info.onDuplicate(); };
    if (bRen) bRen.onclick = () => { closeDialog(); info.onRename && info.onRename(); };
    if (bZip) bZip.onclick = () => { closeDialog(); info.onZip && info.onZip(); };
    if (bProps) bProps.onclick = () => { closeDialog(); info.onProperties && info.onProperties(); };
    if (bTr) bTr.onclick = () => { closeDialog(); info.onTrash && info.onTrash(); };
  }

  function renderActivity() {
    const host = $('view-activity');
    if (!host) return;
    host.innerHTML =
      '<div class="section-intro"><div><h1>Actividad</h1><p>Registro local de las acciones realizadas en esta sesión.</p></div></div>' +
      '<div class="info-note"><span>◷</span><span>Todas las acciones ocurren en tu dispositivo (127.0.0.1). Ningún evento sale de tu computadora.</span></div>' +
      '<div class="activity-list">' +
        (state.activity.length
          ? state.activity.map((a) => '<div class="activity-item"><span class="activity-icon">' + a.icon + '</span><div><b>' + esc(a.text) + '</b><small>' + esc(a.when) + ' · ' + esc(a.area) + '</small></div></div>').join('')
          : '<div class="empty-state"><div class="empty-ico">◴</div><strong>Todavía no hay actividad</strong>Las acciones que hagas en esta sesión aparecerán acá.</div>') +
      '</div>';
  }

  let activeToolCleanup = null;
  let activeToolSection = 'batch';

  function cleanupToolsView() {
    if (typeof activeToolCleanup === 'function') {
      try { activeToolCleanup(); } catch {}
      activeToolCleanup = null;
    }
  }

  function renderToolsView(initialSection) {
    const host = $('view-tools');
    if (!host) return;
    cleanupToolsView();
    host.textContent = '';

    const suite = global.Click2ReadToolsSuite;
    const ex = global.Click2ReadExplorer;
    const currentRoot = (ex && ex._ctx && ex._ctx.st && ex._ctx.st.root) || '';
    const currentDir = (ex && ex._ctx && ex._ctx.st && ex._ctx.st.dir) || '';
    const displayFolder = (ex && ex.getCurrentRoot && ex.getCurrentRoot()) || '';

    const intro = document.createElement('div');
    intro.className = 'section-intro';
    const introLeft = document.createElement('div');
    const h1 = document.createElement('h1');
    h1.textContent = 'Herramientas locales';
    const p = document.createElement('p');
    p.textContent = 'Renombrado en lote, duplicados, cifrado AES-256-GCM, redacción de imágenes, subtítulos, grabador, etiquetas y utilidades Dev 100 % offline.';
    introLeft.append(h1, p);
    const introRight = document.createElement('div');
    introRight.style.display = 'flex';
    introRight.style.gap = '8px';
    introRight.style.alignItems = 'center';
    introRight.style.flexWrap = 'wrap';
    const folderChip = document.createElement('span');
    folderChip.className = 'status-pill' + (displayFolder ? ' ok' : '');
    folderChip.textContent = displayFolder ? ('📁 ' + displayFolder) : 'Sin carpeta abierta (algunas herramientas piden abrir una)';
    introRight.appendChild(folderChip);
    if (!displayFolder) {
      const btnPick = document.createElement('button');
      btnPick.type = 'button';
      btnPick.className = 'btn small primary';
      btnPick.textContent = 'Elegir carpeta';
      btnPick.onclick = async () => {
        if (global.Click2ReadAdapter && global.Click2ReadAdapter.pickFolder) {
          try {
            const res = await global.Click2ReadAdapter.pickFolder();
            if (res && res.folder && ex && ex.openFolder) {
              await ex.openFolder(res.folder);
              renderToolsView(activeToolSection);
            }
          } catch (err) { toast(err.message); }
        }
      };
      introRight.appendChild(btnPick);
    }
    intro.append(introLeft, introRight);
    host.appendChild(intro);

    if (!suite) {
      const note = document.createElement('div');
      note.className = 'info-note';
      note.textContent = 'El módulo Click2ReadToolsSuite no está cargado en esta vista.';
      host.appendChild(note);
      return;
    }

    const sections = [
      ['batch', '✏ Renombrado masivo', suite.renderBatchRenamePanel],
      ['dups', '🔍 Duplicados', suite.renderDuplicatesPanel],
      ['crypto', '🔒 Cifrado AES-GCM', suite.renderEncryptorPanel],
      ['redact', '🖍️ Tapar datos', suite.renderRedactorPanel],
      ['subs', '💬 Subtítulos', suite.renderSubtitlePanel],
      ['rec', '🎙 Grabador', suite.renderRecorderPanel],
      ['tags', '★ Etiquetas', suite.renderTagsBar],
      ['dev', '🧰 Dev Tools', suite.renderDevToolsPanel]
    ];
    if (initialSection && sections.some((s) => s[0] === initialSection)) {
      activeToolSection = initialSection;
    }

    const chips = document.createElement('div');
    chips.className = 'filter-chips';
    const stage = document.createElement('div');
    stage.className = 'ex-mode-card';
    host.append(chips, stage);

    const mountSection = (sid) => {
      cleanupToolsView();
      activeToolSection = sid;
      chips.textContent = '';
      sections.forEach(([id, lbl]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'filter-chip' + (id === activeToolSection ? ' active' : '');
        b.setAttribute('data-tool-tab', id);
        b.textContent = lbl;
        b.onclick = () => mountSection(id);
        chips.appendChild(b);
      });
      const found = sections.find((s) => s[0] === activeToolSection) || sections[0];
      stage.textContent = '';
      const maybeCleanup = found[2](stage, { root: currentRoot, dir: currentDir });
      if (typeof maybeCleanup === 'function') activeToolCleanup = maybeCleanup;
    };

    mountSection(activeToolSection);
  }

  async function renderPacksView() {
    const host = $('view-packs');
    if (!host) return;
    host.textContent = '';

    const intro = document.createElement('div');
    intro.className = 'section-intro';
    const introLeft = document.createElement('div');
    const h1 = document.createElement('h1');
    h1.textContent = 'Centro de Packs';
    const p = document.createElement('p');
    p.textContent = 'Las 7 suites de lectura y multimedia vienen incluidas de fábrica y verificadas con Ed25519 + SHA-256, desactivadas por defecto (0 MB RAM). Habilitá solo las que necesites.';
    introLeft.append(h1, p);
    intro.appendChild(introLeft);
    host.appendChild(intro);

    const mount = document.createElement('div');
    host.appendChild(mount);

    if (!global.Click2ReadPacksUI || typeof global.Click2ReadPacksUI.renderPackCenter !== 'function') {
      const note = document.createElement('div');
      note.className = 'info-note';
      note.textContent = 'El módulo Click2ReadPacksUI no está cargado en esta vista.';
      mount.appendChild(note);
      return;
    }

    const currentRoot = (global.Click2ReadExplorer && global.Click2ReadExplorer.getCurrentRoot && global.Click2ReadExplorer.getCurrentRoot()) || '';
    await global.Click2ReadPacksUI.renderPackCenter(mount, {
      root: currentRoot,
      toast,
      confirm: (msg) => confirmDialog('Confirmar paquete opcional', msg, 'Confirmar', false)
    });
  }

  function onScreenChanged(name) {
    if (state.currentScreen === 'tools' && name !== 'tools') {
      cleanupToolsView();
    }
    if (state.currentScreen === 'packs' && name !== 'packs' && global.Click2ReadPacksUI && typeof global.Click2ReadPacksUI.destroyAllSuites === 'function') {
      const mount = $('click2read-packs-mount');
      const hasOpenSuite = mount && !!mount.querySelector('[data-suite-active="1"], .click2read-suite-host, iframe');
      if (hasOpenSuite && global.confirm && !global.confirm('¿Salir del Centro de Packs y cerrar las suites activas para liberar RAM?')) {
        if (global.__CLICK2READ_APP__ && global.__CLICK2READ_APP__.showScreen) {
          state.currentScreen = 'packs';
          return;
        }
      }
      global.Click2ReadPacksUI.destroyAllSuites();
    }
    if (!state._handlingPop && global.history && typeof global.history.pushState === 'function' && (!global.location || global.location.hash !== '#' + name)) {
      try { global.history.pushState({ screen: name }, '', '#' + name); } catch (_) {}
    }
    state.currentScreen = name;
    const explorerMode = name === 'explorer';
    if ($('mainToolbar')) $('mainToolbar').style.display = explorerMode ? '' : 'none';
    if ($('fileActions')) $('fileActions').style.display = explorerMode ? '' : 'none';

    const names = {
      explorer: 'Archivos',
      tools: 'Herramientas',
      packs: 'Centro de Packs',
      activity: 'Actividad',
      settings: 'Ajustes',
      help: 'Ayuda'
    };
    if ($('titleCaption')) {
      if (!explorerMode) {
        $('titleCaption').textContent = '— ' + (names[name] || 'Click2Read');
      } else {
        const exSt = global.Click2ReadExplorer && global.Click2ReadExplorer._ctx && global.Click2ReadExplorer._ctx.st;
        if (exSt && exSt.mode === 'share') {
          $('titleCaption').textContent = '— Salas y QR';
        } else {
          const curLbl = ($('click2read-page-title') && $('click2read-page-title').textContent) || 'Esta PC';
          $('titleCaption').textContent = '— Archivos · ' + curLbl;
        }
      }
    }
    $$('[data-nav]').forEach((b) => {
      const k = b.getAttribute('data-nav');
      b.classList.toggle('active', k === name);
    });
    if (!explorerMode) {
      $$('[data-location]').forEach((b) => b.classList.remove('active'));
    }
    $$('[data-mobile]').forEach((b) => {
      const m = b.getAttribute('data-mobile');
      const isRecent = explorerMode && global.Click2ReadExplorer && global.Click2ReadExplorer._ctx.st.virtualMode === 'recent';
      const activeKey = isRecent ? 'recent' : (explorerMode ? 'files' : (m === name ? name : 'more'));
      b.classList.toggle('active', m === activeKey);
    });

    if (name === 'designs') renderDesignsView();
    if (name === 'builder') renderBuilderView();
    if (name === 'editor' && global.Click2ReadVisualEditor) global.Click2ReadVisualEditor.render();
    if (name === 'tools') renderToolsView();
    if (name === 'packs') renderPacksView();
    if (name === 'activity') renderActivity();
  }

  function syncSidebarLocation(locId) {
    $$('[data-nav]').forEach((b) => b.classList.toggle('active', locId === 'recent' && b.getAttribute('data-nav') === 'recent'));
    $$('[data-location]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-location') === locId));
    $$('[data-mobile]').forEach((b) => {
      const m = b.getAttribute('data-mobile');
      b.classList.toggle('active', (locId === 'recent' && m === 'recent') || (locId !== 'recent' && m === 'files'));
    });
  }

  function syncSidebarPath(absPath) {
    const norm = (p) => String(p || '').toLowerCase().replace(/[\\/]+$/, '');
    const clean = norm(absPath);
    if (clean && (clean === norm(state.primaryHome) || clean === norm(state.home))) {
      syncSidebarLocation('home');
      return;
    }
    const match = state.locations.find((l) => l.path && norm(l.path) === clean);
    syncSidebarLocation(match ? match.id : '');
  }

  async function loadLocations() {
    const token = global.__CLICK2READ_UI_TOKEN__ || '';
    try {
      const res = await fetch('/api/locations', { headers: { 'X-UI-Token': token }, cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        state.home = data.home || '';
        state.primaryHome = data.primaryHome || data.home || '';
        state.drives = data.drives || [];
        state.userRoots = data.userRoots || [];
        state.locations = data.locations || [];
      }
    } catch {}
    const ex = global.Click2ReadExplorer;
    const hasStandalone = !!new URLSearchParams(global.location.search || '').get('open');
    if (!state.booted && !hasStandalone && state.primaryHome && ex && ex._ctx && ex._ctx.st.virtualMode === 'thispc' && !ex._ctx.st.root) {
      state.booted = true;
      await ex.openFolder(state.primaryHome, 'replace', { silentActivity: true });
      return;
    }
    state.booted = true;
    if (ex && ex._ctx.st.virtualMode === 'thispc') {
      ex.renderThisPC();
    }
  }

  function wireEvents() {
    // Barra lateral: ubicaciones del dispositivo
    $$('[data-location]').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute('data-location');
        if (global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('explorer');
        if (id === 'root') {
          if (global.Click2ReadExplorer) global.Click2ReadExplorer.showThisPC(true);
          return;
        }
        if (id === 'home') {
          const homeTarget = state.primaryHome || state.home;
          if (homeTarget && global.Click2ReadExplorer) {
            global.Click2ReadExplorer.openFolder(homeTarget, true);
          } else if (global.Click2ReadExplorer) {
            global.Click2ReadExplorer.showThisPC(true);
          }
          return;
        }
        const found = state.locations.find((l) => l.id === id);
        if (found && found.path && global.Click2ReadExplorer) {
          global.Click2ReadExplorer.openFolder(found.path, true);
        } else {
          toast('Esa carpeta estándar no existe en este usuario. Usá «＋ Importar carpeta».');
        }
      };
    });

    // Barra lateral: secciones Click2Read
    $$('[data-nav]').forEach((btn) => {
      btn.onclick = () => {
        const target = btn.getAttribute('data-nav');
        if (target === 'recent') {
          if (global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('explorer');
          if (global.Click2ReadExplorer) global.Click2ReadExplorer.showRecent(true);
          return;
        }
        if (target === 'share') {
          if (global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('explorer');
          if (global.Click2ReadExplorer) global.Click2ReadExplorer.setMode('share');
          if ($('titleCaption')) $('titleCaption').textContent = '— Salas y QR';
          return;
        }
        if (global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen(target);
      };
    });

    // Navegación inferior móvil (5 accesos)
    $$('[data-mobile]').forEach((btn) => {
      btn.onclick = () => {
        const m = btn.getAttribute('data-mobile');
        if (m === 'files') {
          if (global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('explorer');
          if (global.Click2ReadExplorer) global.Click2ReadExplorer.showThisPC(true);
          return;
        }
        if (m === 'recent') {
          if (global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('explorer');
          if (global.Click2ReadExplorer) global.Click2ReadExplorer.showRecent(true);
          return;
        }
        // "Más"
        openDialog(
          'Más opciones',
          '<div class="choice-grid">' +
            '<button class="choice" type="button" data-more="tools"><b>⚙ Acciones y modos</b><small>Copiar, mover, ZIP, papelera, música, fotos y pizarra.</small></button>' +
            '<button class="choice" type="button" data-more="tools-suite"><b>🧰 Herramientas locales</b><small>Renombrado en lote, duplicados, AES-GCM, subtítulos y Dev Tools.</small></button>' +
            '<button class="choice" type="button" data-more="packs"><b>📦 Centro de Packs</b><small>7 suites de lectura y multimedia verificadas con Ed25519.</small></button>' +
            '<button class="choice" type="button" data-more="share"><b>🔗 Salas y QR</b><small>Compartir carpetas con Ver / Editar.</small></button>' +
            '<button class="choice" type="button" data-more="activity"><b>◴ Actividad</b><small>Ver cambios de esta sesión.</small></button>' +
            '<button class="choice" type="button" data-more="settings"><b>⚙ Ajustes</b><small>Preferencias y motor local en 127.0.0.1.</small></button>' +
            '<button class="choice" type="button" data-more="help"><b>❔ Ayuda</b><small>Cómo se usa Click2Read.</small></button>' +
          '</div>',
          '<button class="btn" type="button" data-click2read-close>Cerrar</button>',
          true
        );
        $('click2read-dialog-body').querySelectorAll('[data-more]').forEach((x) => {
          x.onclick = () => {
            const dest = x.getAttribute('data-more');
            closeDialog();
            if (dest === 'tools') {
              if (global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('explorer');
              openPopoverMenu($('click2read-menu-btn'));
            } else if (dest === 'tools-suite') {
              if (global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('tools');
            } else if (dest === 'share') {
              if (global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('explorer');
              if (global.Click2ReadExplorer) global.Click2ReadExplorer.setMode('share');
            } else if (global.__CLICK2READ_APP__) {
              global.__CLICK2READ_APP__.showScreen(dest);
            }
          };
        });
      };
    });

    // Menú contextual ☰ estilo referencia.html (botón superior + botón Acciones y modos)
    if ($('click2read-menu-btn')) {
      $('click2read-menu-btn').onclick = () => openPopoverMenu($('click2read-menu-btn'));
    }
    if ($('click2read-tools-toggle')) {
      $('click2read-tools-toggle').onclick = () => openPopoverMenu($('click2read-tools-toggle'));
    }
    if ($('click2read-pop-bd')) {
      $('click2read-pop-bd').onclick = closePopoverMenu;
    }

    // Switches de Ajustes
    $$('[data-setting]').forEach((btn) => {
      btn.onclick = () => {
        const key = btn.getAttribute('data-setting');
        state.settings[key] = !state.settings[key];
        btn.setAttribute('aria-checked', String(state.settings[key]));
        document.documentElement.classList.toggle('no-motion', !state.settings.animations);
        saveSettings();
        if (['extensions', 'showHidden'].includes(key) && global.Click2ReadExplorer) {
          if (global.Click2ReadExplorer._ctx.st.virtualMode === 'folder') global.Click2ReadExplorer._ctx.loadCurrentDir(false);
          else global.Click2ReadExplorer.renderEntries();
        }
        toast('Preferencia actualizada');
      };
    });

    // Acordeón de Ayuda
    $$('#click2read-help-list .help-question').forEach((btn) => {
      btn.onclick = () => {
        const card = btn.closest('.help-card');
        if (!card) return;
        card.classList.toggle('open');
        btn.setAttribute('aria-expanded', String(card.classList.contains('open')));
      };
    });

    // Diálogo contextual Click2Read
    if ($('click2read-dialog-close')) $('click2read-dialog-close').onclick = closeDialog;
    if ($('click2read-dialog-backdrop')) {
      $('click2read-dialog-backdrop').onclick = (ev) => {
        if (ev.target && ev.target.id === 'click2read-dialog-backdrop') closeDialog();
      };
    }

    // Preferencia de salida (PC)
    if ($('click2read-exit-behavior')) {
      $('click2read-exit-behavior').onchange = (ev) => {
        const val = ev.target.value;
        state.settings.exitBehavior = ['ask', 'background', 'close'].includes(val) ? val : 'ask';
        saveSettings();
        toast('Preferencia al salir actualizada');
      };
    }

    // Botón único de salida en barra de título
    if ($('click2read-win-close')) {
      $('click2read-win-close').onclick = () => handleExitRequest();
    }

    // Banner de bienvenida descartable (persistido en localStorage)
    try {
      const ws = $('click2read-welcome-strip');
      if (ws && localStorage.getItem('click2read_welcome_dismissed_v1') === '1') {
        ws.classList.add('hidden');
      }
      const wc = $('click2read-welcome-close');
      if (wc) {
        wc.onclick = () => {
          if (ws) ws.classList.add('hidden');
          try { localStorage.setItem('click2read_welcome_dismissed_v1', '1'); } catch (_) {}
        };
      }
    } catch (_) {}

    // Sincronizar botón atrás del navegador / mouse con pantallas internas
    window.addEventListener('popstate', (ev) => {
      const target = (ev.state && ev.state.screen) || (location.hash || '').replace(/^#/, '') || 'explorer';
      if (target && target !== state.currentScreen && global.__CLICK2READ_APP__ && global.__CLICK2READ_APP__.showScreen) {
        state._handlingPop = true;
        try { global.__CLICK2READ_APP__.showScreen(target); } finally { state._handlingPop = false; }
      }
    });

    // Atajos de teclado Click2Read (Esc cierra solo el diálogo/menú superior)
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        const popOpen = $('click2read-pop') && !$('click2read-pop').classList.contains('hidden');
        const dlgOpen = $('click2read-dialog-backdrop') && $('click2read-dialog-backdrop').classList.contains('show');
        if (popOpen) {
          closePopoverMenu();
          ev.stopImmediatePropagation();
          return;
        }
        if (dlgOpen) {
          closeDialog();
          ev.stopImmediatePropagation();
          return;
        }
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f' && state.currentScreen === 'explorer') {
        ev.preventDefault();
        if ($('ex-search-input')) $('ex-search-input').focus();
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        if (global.__CLICK2READ_APP__) global.__CLICK2READ_APP__.showScreen('explorer');
        if ($('ex-search-input')) $('ex-search-input').focus();
      }
    });
  }

  function init() {
    hydrateNavTiles();
    loadSettings();
    wireEvents();
    onScreenChanged('explorer');
    loadLocations();
  }

  async function performExitAction(action) {
    const token = global.__CLICK2READ_UI_TOKEN__ || '';
    if (action === 'close') {
      await fetch('/api/daemon/stop', { method: 'POST', headers: { 'X-UI-Token': token } }).catch(() => {});
    }
    await fetch('/api/shutdown', { method: 'POST', headers: { 'X-UI-Token': token } }).catch(() => {});
    window.close();
  }

  function handleExitRequest() {
    const mode = state.settings.exitBehavior || 'ask';
    if (mode === 'background') { performExitAction('background'); return; }
    if (mode === 'close') { performExitAction('close'); return; }
    openDialog(
      '¿Salir de Click2Read?',
      '<p style="margin:0 0 10px">Estás saliendo de la app. ¿Deseás mantenerla abierta en segundo plano?</p>' +
      '<p class="muted-note" style="margin:0 0 12px">Si la mantenés en segundo plano, el motor local y tus salas compartidas activas siguen corriendo en <code>127.0.0.1</code> sin abrir otra instancia al volver.</p>' +
      '<label style="display:flex;align-items:flex-start;gap:8px;padding:9px 10px;border:1px solid #c6def0;border-radius:9px;background:#f2f9ff;font-size:12.5px;color:#1d4667">' +
        '<input id="click2read-exit-remember" type="checkbox" style="margin-top:2px">' +
        '<span>Conservar decisión y no volver a preguntar (podés cambiarlo en <b>Ajustes › Motor local y arranque</b>).</span>' +
      '</label>',
      '<button class="btn" type="button" data-click2read-close>Cancelar</button>' +
      '<button class="btn" type="button" id="click2read-exit-no">No, cerrar</button>' +
      '<button class="btn primary" type="button" id="click2read-exit-yes">Sí, mantener en segundo plano</button>',
      false
    );
    const yesBtn = $('click2read-exit-yes');
    const noBtn = $('click2read-exit-no');
    const rem = $('click2read-exit-remember');
    const finish = (choice) => {
      if (rem && rem.checked) {
        state.settings.exitBehavior = choice;
        const sel = $('click2read-exit-behavior');
        if (sel) sel.value = choice;
        saveSettings();
      }
      closeDialog();
      performExitAction(choice);
    };
    if (yesBtn) yesBtn.onclick = () => finish('background');
    if (noBtn) noBtn.onclick = () => finish('close');
  }

  global.Click2ReadShell = {
    settings: state.settings,
    toast,
    getLocations: () => state.locations,
    getDrives: () => state.drives,
    getUserRoots: () => state.userRoots,
    getPrimaryHome: () => state.primaryHome || state.home,
    logActivity,
    renderToolsView,
    renderPacksView,
    openFolderActions,
    openDialog,
    closeDialog,
    promptDialog,
    confirmDialog,
    handleExitRequest,
    openPopoverMenu,
    closePopoverMenu,
    renderTileSVG,
    onScreenChanged,
    syncSidebarLocation,
    syncSidebarPath,
    goToThisPC: () => {
      if (!global.Click2ReadExplorer) return;
      const homeTarget = state.primaryHome || state.home;
      if (homeTarget) global.Click2ReadExplorer.openFolder(homeTarget, true);
      else global.Click2ReadExplorer.showThisPC(true);
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
