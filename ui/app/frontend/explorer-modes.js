(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

  function C() { return (global.FiderExplorer && global.FiderExplorer._ctx) || {}; }
  function $(id) { return C().$(id); }
  function adapter() { return C().adapter(); }
  function toast(m) { return C().toast(m); }
  function fmtSize(b) { return C().fmtSize(b); }
  function iconFor(e) { return C().iconFor(e); }
  function openFile(e) { return C().openFile(e); }
  function loadCurrentDir(a) { return C().loadCurrentDir(a); }
  function getSt() { return C().st; }
  function modeHeader(titleText) {
    const row = document.createElement('div');
    row.className = 'ex-mode-head';
    const h = document.createElement('h3');
    h.textContent = titleText;
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'btn small';
    back.textContent = uiText('✕ Cerrar modo');
    back.onclick = () => {
      if (global.FiderExplorer && global.FiderExplorer.setMode) global.FiderExplorer.setMode('files');
    };
    row.append(h, back);
    return row;
  }

  // ---- Modos de uso (H9-01..H9-06) ----

  function startMusicFromEntry(entry) {
    const idx = getSt().musicQueue.findIndex((x) => x.relPath === entry.relPath);
    if (idx >= 0) {
      playMusicAt(idx);
    } else {
      getSt().musicQueue.push(entry);
      playMusicAt(getSt().musicQueue.length - 1);
    }
  }

  function playMusicAt(idx) {
    if (!getSt().musicQueue.length) return;
    getSt().musicIdx = ((idx % getSt().musicQueue.length) + getSt().musicQueue.length) % getSt().musicQueue.length;
    const tr = getSt().musicQueue[getSt().musicIdx];
    const bar = $('fider-music-bar');
    const audio = $('fider-music-audio');
    const lbl = $('fider-music-title');
    if (bar) bar.classList.remove('hidden');
    if (lbl) lbl.textContent = tr.name + ' (' + (getSt().musicIdx + 1) + '/' + getSt().musicQueue.length + ')';
    if (audio) {
      audio.src = adapter().fileURL(getSt().root, tr.relPath, false);
      audio.play().catch(() => {});
    }
    const cov = $('fider-music-cover');
    if (cov) { cov.src = ''; cov.classList.add('hidden'); }
    if (adapter().audioMeta) {
      adapter().audioMeta(getSt().root, tr.relPath).then((m) => {
        if (!m) return;
        if (lbl && (m.title || m.artist)) {
          lbl.textContent = [m.title || tr.name, m.artist, m.album].filter(Boolean).join(' — ');
        }
        if (cov && m.coverDataUri) {
          cov.src = m.coverDataUri;
          cov.classList.remove('hidden');
        }
      }).catch(() => {});
    }
  }

  async function renderMusicMode() {
    const host = $('ex-mode-panel');
    host.textContent = uiText('Buscando pistas de audio...');
    const res = await adapter().search(getSt().root, { dir: getSt().dir, category: 'audio', limit: 500 });
    getSt().musicQueue = res.entries || [];
    host.textContent = '';
    const card = document.createElement('div');
    card.className = 'ex-mode-card';
    const head = modeHeader(uiText('Modo Música (') + getSt().musicQueue.length + ' pistas)');
    const bar = document.createElement('div');
    bar.className = 'v-toolbar';
    const bPlayAll = document.createElement('button');
    bPlayAll.type = 'button'; bPlayAll.className = 'pill-btn green sm'; bPlayAll.textContent = uiText('Reproducir todo (') + getSt().musicQueue.length + ')';
    bPlayAll.onclick = () => playMusicAt(0);
    const bM3U = document.createElement('button');
    bM3U.type = 'button'; bM3U.className = 'pill-btn silver sm'; bM3U.textContent = uiText('Guardar lista .m3u');
    bM3U.onclick = async () => {
      if (!getSt().musicQueue.length) return;
      const m3u = '#EXTM3U\n' + getSt().musicQueue.map((e) => e.relPath).join('\n') + '\n';
      const rel = getSt().dir ? getSt().dir + '/lista-musica.m3u' : 'lista-musica.m3u';
      await adapter().saveText(getSt().root, rel, m3u, { note: uiText('lista M3U generada en Modo Música') });
      toast(uiText('Lista guardada en ') + rel);
      await loadCurrentDir(false);
    };
    bar.append(bPlayAll, bM3U);
    card.append(head, bar);
    getSt().musicQueue.forEach((tr, i) => {
      const row = document.createElement('div');
      row.className = 'v-hist-row';
      row.appendChild(document.createTextNode('🎵 ' + tr.relPath + ' (' + fmtSize(tr.size) + ')'));
      const bp = document.createElement('button');
      bp.type = 'button'; bp.className = 'pill-btn blue sm'; bp.textContent = uiText('Reproducir');
      bp.onclick = () => playMusicAt(i);
      row.appendChild(bp);
      card.appendChild(row);
    });
    host.appendChild(card);
  }

  async function renderPhotosMode() {
    const host = $('ex-mode-panel');
    host.textContent = uiText('Cargando galería de fotos...');
    const res = await adapter().search(getSt().root, { dir: getSt().dir, category: 'image', limit: 400 });
    const photos = res.entries || [];
    host.textContent = '';
    const card = document.createElement('div');
    card.className = 'ex-mode-card';
    const head = modeHeader(uiText('Modo Fotos (') + photos.length + ')');
    let sIdx = 0;
    const bar = document.createElement('div');
    bar.className = 'v-toolbar';
    const bSlide = document.createElement('button');
    bSlide.type = 'button'; bSlide.className = 'pill-btn blue sm'; bSlide.textContent = uiText('Pase de diapositivas');
    bSlide.onclick = () => {
      if (getSt().slideTimer) {
        clearInterval(getSt().slideTimer); getSt().slideTimer = null;
        bSlide.textContent = uiText('Pase de diapositivas');
        return;
      }
      if (!photos.length) return;
      bSlide.textContent = uiText('Detener diapositivas');
      openFile(photos[sIdx]);
      getSt().slideTimer = setInterval(() => {
        sIdx = (sIdx + 1) % photos.length;
        openFile(photos[sIdx]);
      }, 3000);
    };
    bar.append(document.createTextNode(photos.length + ' foto(s)'), bSlide);
    const grid = document.createElement('div');
    grid.className = 'ex-photo-grid';
    photos.forEach((ph) => {
      const img = document.createElement('img');
      img.src = adapter().thumbURL
        ? adapter().thumbURL(getSt().root, ph.relPath, ph.version)
        : adapter().fileURL(getSt().root, ph.relPath, false);
      img.alt = ph.name;
      img.loading = 'lazy';
      img.onclick = () => openFile(ph);
      grid.appendChild(img);
    });
    card.append(head, bar, grid);
    host.appendChild(card);
  }

  async function renderCategoryShelf(cat, titleText) {
    const host = $('ex-mode-panel');
    host.textContent = uiText('Buscando...');
    const list = [];
    for (const c of cat) {
      const res = await adapter().search(getSt().root, { dir: getSt().dir, category: c, limit: 300 });
      (res.entries || []).forEach((e) => list.push(e));
    }
    host.textContent = '';
    const card = document.createElement('div');
    card.className = 'ex-mode-card';
    card.appendChild(modeHeader(titleText + ' (' + list.length + ')'));
    list.forEach((e) => {
      const row = document.createElement('div');
      row.className = 'v-hist-row';
      row.appendChild(document.createTextNode(iconFor(e) + ' ' + e.relPath + ' · ' + fmtSize(e.size)));
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'pill-btn blue sm'; b.textContent = uiText('Abrir');
      b.onclick = () => openFile(e);
      row.appendChild(b);
      card.appendChild(row);
    });
    host.appendChild(card);
  }

  global.FiderExplorerModes = {
    startMusicFromEntry,
    playMusicAt,
    renderMusicMode,
    renderPhotosMode,
    renderCategoryShelf
  };
})(window);
