/* Barra del visor fullscreen de escritorio (cola prev/next, toggle todos los tipos, menú ☰, engranaje ⚙, modo inmersivo). */
(function (global) {
  'use strict';

  global.__Click2ReadExplorerBarFactory = function (ctx) {
    const { st, $, clearSearchBox, openFile, openStandaloneSibling, toast, saveLS } = ctx;

  function updateViewerToolsBadge(count) {
    const badge = $('ex-viewer-tools-count');
    if (!badge) return;
    const n = Number(count || 0);
    badge.textContent = String(n);
    badge.classList.toggle('hidden', n <= 0);
  }

  function applyViewerSurfaceTheme(autoTheme) {
    if (autoTheme) st.viewerAutoTheme = autoTheme;
    const overlay = $('ex-viewer-drawer');
    if (!overlay) return;
    const effective = st.viewerThemeOverride === 'auto' ? (st.viewerAutoTheme || 'dark') : st.viewerThemeOverride;
    overlay.setAttribute('data-vtheme', effective);
    const bgBtn = $('ex-gear-bg-toggle');
    if (bgBtn) {
      const label = st.viewerThemeOverride === 'auto' ? 'Automático' : (st.viewerThemeOverride === 'dark' ? 'Oscuro' : 'Claro');
      bgBtn.textContent = '◑ Fondo: ' + label;
    }
  }

  function closeViewerToolsDrawer() {
    const dr = $('ex-viewer-tools-drawer');
    const bd = $('ex-viewer-tools-bd');
    const btn = $('ex-viewer-menu-btn');
    if (dr) dr.classList.add('hidden');
    if (bd) bd.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function toggleViewerToolsDrawer() {
    const dr = $('ex-viewer-tools-drawer');
    if (!dr) return;
    closeViewerGearMenu();
    const opening = dr.classList.contains('hidden');
    if (opening) {
      dr.classList.remove('hidden');
      if ($('ex-viewer-tools-bd')) $('ex-viewer-tools-bd').classList.remove('hidden');
      if ($('ex-viewer-menu-btn')) $('ex-viewer-menu-btn').setAttribute('aria-expanded', 'true');
    } else {
      closeViewerToolsDrawer();
    }
  }

  function closeViewerGearMenu() {
    const m = $('ex-viewer-gear-menu');
    const btn = $('ex-viewer-gear-btn');
    if (m) m.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function toggleViewerGearMenu() {
    const m = $('ex-viewer-gear-menu');
    if (!m) return;
    closeViewerToolsDrawer();
    const opening = m.classList.contains('hidden');
    m.classList.toggle('hidden', !opening);
    if ($('ex-viewer-gear-btn')) $('ex-viewer-gear-btn').setAttribute('aria-expanded', String(opening));
  }

  function setViewerImmersive(on) {
    st.viewerImmersive = !!on;
    const overlay = $('ex-viewer-drawer');
    const pill = $('ex-viewer-reveal-bar');
    const btn = $('ex-gear-immersive');
    if (overlay) overlay.classList.toggle('immersive', st.viewerImmersive);
    if (pill) pill.classList.toggle('hidden', !st.viewerImmersive);
    if (btn) btn.textContent = st.viewerImmersive ? '⤡ Mostrar barra superior' : '⤢ Ocultar barra superior';
  }

  function detachViewerToolbarDock() {
    if (st.activeToolbarDock && typeof st.activeToolbarDock.disconnect === 'function') {
      try { st.activeToolbarDock.disconnect(); } catch {}
    }
    st.activeToolbarDock = null;
    updateViewerToolsBadge(0);
  }

  function attachViewerToolbarDock(bodyEl) {
    detachViewerToolbarDock();
    const slot = $('ex-viewer-tools-slot');
    if (slot && global.Click2ReadViewers && typeof global.Click2ReadViewers.dockViewerToolbars === 'function') {
      st.activeToolbarDock = global.Click2ReadViewers.dockViewerToolbars(
        bodyEl,
        slot,
        updateViewerToolsBadge,
        closeViewerToolsDrawer
      );
    }
  }

  function syncViewerQueue(currentEntry, sourceEntries) {
    if (Array.isArray(sourceEntries)) st.viewerSourceEntries = sourceEntries;
    const pool = st.viewerSourceEntries || [];
    const core = global.Click2ReadCore;
    const allTypes = !!st.viewerAllTypes;
    const q = (core && typeof core.buildViewerQueue === 'function')
      ? core.buildViewerQueue(pool, currentEntry && currentEntry.relPath, {
          allTypes,
          classifyFn: (e) => (global.Click2ReadViewers ? global.Click2ReadViewers.findForEntry(e).id : 'unsupported')
        })
      : { items: currentEntry ? [currentEntry] : [], index: currentEntry ? 0 : -1, total: currentEntry ? 1 : 0, prev: null, next: null };

    st.viewerQueue = q.items || [];
    st.viewerQueueIdx = q.index;
    const prevDisabled = !q.prev;
    const nextDisabled = !q.next;
    const label = q.total > 0 ? ((q.index + 1) + ' / ' + q.total) : '0 / 0';

    if ($('ex-viewer-prev-file')) $('ex-viewer-prev-file').disabled = prevDisabled;
    if ($('ex-viewer-next-file')) $('ex-viewer-next-file').disabled = nextDisabled;
    if ($('ex-viewer-edge-prev')) $('ex-viewer-edge-prev').disabled = prevDisabled;
    if ($('ex-viewer-edge-next')) $('ex-viewer-edge-next').disabled = nextDisabled;
    if ($('ex-viewer-file-counter')) $('ex-viewer-file-counter').textContent = label;
    if ($('ex-viewer-all-types-toggle')) $('ex-viewer-all-types-toggle').checked = allTypes;
    if ($('ex-viewer-nav-mode-hint')) {
      $('ex-viewer-nav-mode-hint').textContent = allTypes
        ? 'Recorriendo todos los tipos (' + q.total + ')'
        : 'Solo archivos del mismo tipo (' + q.total + ')';
    }
  }

  async function stepViewerFile(delta) {
    if (!st.viewerQueue.length || st.viewerQueueIdx < 0) return;
    const targetIdx = st.viewerQueueIdx + delta;
    if (targetIdx < 0 || targetIdx >= st.viewerQueue.length) return;
    const target = st.viewerQueue[targetIdx];
    if (!target) return;
    if (st.viewerStandaloneSession) {
      await openStandaloneSibling(st.viewerStandaloneSession, target);
    } else {
      await openFile(target);
    }
  }


  function hideViewerDrawer() {
    if (st.slideTimer) {
      clearInterval(st.slideTimer);
      st.slideTimer = null;
    }
    detachViewerToolbarDock();
    closeViewerToolsDrawer();
    closeViewerGearMenu();
    setViewerImmersive(false);
    st.viewerStandaloneSession = null;
    st.viewerCurrentId = '';
    if (st.activeViewerHandle && typeof st.activeViewerHandle.cerrar === 'function') {
      try { st.activeViewerHandle.cerrar(); } catch {}
      st.activeViewerHandle = null;
    }
    if (document.fullscreenElement) {
      try { document.exitFullscreen(); } catch {}
    }
    const drawer = $('ex-viewer-drawer');
    if (drawer) drawer.classList.add('hidden');
    const note = $('ex-viewer-standalone-note');
    if (note) {
      note.textContent = '';
      note.classList.add('hidden');
    }
    const goBtn = $('ex-viewer-go-explorer');
    if (goBtn) goBtn.classList.add('hidden');
    const sendBtn = $('ex-viewer-sendto');
    if (sendBtn) {
      sendBtn.classList.add('hidden');
      sendBtn.onclick = null;
    }
  }

  function wireViewerSendTo(payload) {
    const sendBtn = $('ex-viewer-sendto');
    if (!sendBtn) return;
    if (payload && global.Click2ReadSendTo && typeof global.Click2ReadSendTo.openMenu === 'function') {
      sendBtn.classList.remove('hidden');
      sendBtn.onclick = () => {
        closeViewerToolsDrawer();
        global.Click2ReadSendTo.openMenu(payload);
      };
    } else {
      sendBtn.classList.add('hidden');
      sendBtn.onclick = null;
    }
  }

  function showViewerDrawer(isStandalone) {
    wireViewerSendTo(null);
    closeViewerToolsDrawer();
    closeViewerGearMenu();
    setViewerImmersive(false);
    const note = $('ex-viewer-standalone-note');
    if (note && !isStandalone) {
      note.textContent = '';
      note.classList.add('hidden');
    }
    const drawer = $('ex-viewer-drawer');
    if (drawer) {
      drawer.classList.remove('hidden');
    }
    const goBtn = $('ex-viewer-go-explorer');
    if (goBtn) goBtn.classList.toggle('hidden', !isStandalone);
  }


    return {
      updateViewerToolsBadge,
      applyViewerSurfaceTheme,
      closeViewerToolsDrawer,
      toggleViewerToolsDrawer,
      closeViewerGearMenu,
      toggleViewerGearMenu,
      setViewerImmersive,
      detachViewerToolbarDock,
      attachViewerToolbarDock,
      syncViewerQueue,
      stepViewerFile,
      hideViewerDrawer,
      wireViewerSendTo,
      showViewerDrawer
    };
  };
})(window);
