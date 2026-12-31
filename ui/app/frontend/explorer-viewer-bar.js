/* Barra del visor fullscreen de escritorio (cola prev/next, toggle todos los tipos, menú ☰, engranaje ⚙, modo inmersivo). */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }


  global.__FiderExplorerBarFactory = function (ctx) {
    const { st, $, clearSearchBox, openFile, openStandaloneSibling, toast, saveLS } = ctx;

  function updateViewerToolsBadge(count) {
    const sec = $('ex-viewer-controls-sec');
    if (sec) sec.classList.toggle('hidden', Number(count || 0) <= 0);
  }

  function applyViewerSurfaceTheme(autoTheme) {
    if (autoTheme) st.viewerAutoTheme = autoTheme;
    const overlay = $('ex-viewer-drawer');
    if (!overlay) return;
    const effective = st.viewerThemeOverride === 'auto' ? (st.viewerAutoTheme || 'dark') : st.viewerThemeOverride;
    overlay.setAttribute('data-vtheme', effective);
    const bgBtn = $('ex-gear-bg-toggle');
    if (bgBtn) {
      const label = st.viewerThemeOverride === 'auto' ? uiText('Automático') : (st.viewerThemeOverride === 'dark' ? uiText('Oscuro') : uiText('Claro'));
      bgBtn.textContent = uiText('◑ Fondo: ') + label;
    }
  }

  function closeViewerToolsDrawer() {
    closeViewerGearMenu();
  }

  function toggleViewerToolsDrawer() {
    toggleViewerGearMenu();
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
    if (btn) btn.textContent = st.viewerImmersive ? uiText('⤡ Mostrar barra superior') : uiText('⤢ Ocultar barra superior');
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
    if (slot && global.FiderViewers && typeof global.FiderViewers.dockViewerToolbars === 'function') {
      st.activeToolbarDock = global.FiderViewers.dockViewerToolbars(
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
    const core = global.FiderCore;
    const allTypes = !!st.viewerAllTypes;
    const q = (core && typeof core.buildViewerQueue === 'function')
      ? core.buildViewerQueue(pool, currentEntry && currentEntry.relPath, {
          allTypes,
          classifyFn: (e) => (global.FiderViewers ? global.FiderViewers.findForEntry(e).id : 'unsupported')
        })
      : { items: currentEntry ? [currentEntry] : [], index: currentEntry ? 0 : -1, total: currentEntry ? 1 : 0, prev: null, next: null };

    st.viewerQueue = q.items || [];
    st.viewerQueueIdx = q.index;
    const prevDisabled = !q.prev;
    const nextDisabled = !q.next;
    const label = q.total > 0 ? ((q.index + 1) + ' / ' + q.total) : '0 / 0';
    if ($('ex-viewer-file-nav')) $('ex-viewer-file-nav').classList.toggle('hidden', q.total <= 1);

    if ($('ex-viewer-prev-file')) $('ex-viewer-prev-file').disabled = prevDisabled;
    if ($('ex-viewer-next-file')) $('ex-viewer-next-file').disabled = nextDisabled;
    if ($('ex-viewer-edge-prev')) $('ex-viewer-edge-prev').disabled = prevDisabled;
    if ($('ex-viewer-edge-next')) $('ex-viewer-edge-next').disabled = nextDisabled;
    if ($('ex-viewer-file-counter')) $('ex-viewer-file-counter').textContent = label;
    if ($('ex-viewer-all-types-toggle')) $('ex-viewer-all-types-toggle').checked = allTypes;
    if ($('ex-viewer-nav-mode-hint')) {
      $('ex-viewer-nav-mode-hint').textContent = allTypes
        ? uiText('Recorriendo todos los tipos (') + q.total + ')'
        : uiText('Solo archivos del mismo tipo (') + q.total + ')';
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
    const body = $('ex-viewer-body');
    if (body) body.replaceWith(body.cloneNode(false));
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
  }

  function wireViewerSendTo() {
    // Unificado dentro de la tuerquita (⚙) por populateViewerGearTools.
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
