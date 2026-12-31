/* Fider Desktop Controller — explorador universal offline-first, 30 visores,
 * salas colaborativas QR y herramientas locales integradas.
 * Sin dependencias ni pantallas de publicación web.
 */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }


  const kit = global.FiderKit || (global.Fider && global.Fider.kit);
  const $ = kit ? kit.$ : (id) => document.getElementById(id);

  let currentScreen = 'explorer';
  let toastTimer = null;

  function uiToken() {
    return global.__FIDER_UI_TOKEN__ || '';
  }

  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function showScreen(name) {
    const valid = new Set(['explorer', 'tools', 'activity', 'settings', 'help']);
    const target = valid.has(name) ? name : 'explorer';
    currentScreen = target;
    valid.forEach((id) => {
      const sec = $('view-' + id);
      if (sec) sec.classList.toggle('hidden', id !== target);
    });
    document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-nav') === target);
    });
    if (global.FiderShell && typeof global.FiderShell.onScreenChanged === 'function') {
      global.FiderShell.onScreenChanged(target);
    }
  }

  async function apiJSON(url, opts) {
    const o = Object.assign({ method: 'GET' }, opts || {});
    o.headers = Object.assign({ 'X-UI-Token': uiToken() }, o.headers || {});
    if (o.body && typeof o.body !== 'string') {
      o.headers['Content-Type'] = 'application/json';
      o.body = JSON.stringify(o.body);
    }
    const res = await fetch(url, o);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.message || ('HTTP ' + res.status));
    return data;
  }

  async function refreshDaemonStatus() {
    const h = $('daemon-status-heading');
    const d = $('daemon-status-desc');
    const btn = $('daemon-toggle-btn');
    const badge = $('home-engine-badge');
    try {
      const st = await apiJSON('/api/daemon/status');
      if (h) h.textContent = st.running ? uiText('Motor local: activo') : uiText('Motor local: apagado');
      if (d) d.textContent = st.running ? uiText('Escuchando solo en 127.0.0.1 (cero telemetría).') : uiText('Pulsá Encender para iniciar el motor local.');
      if (btn) btn.textContent = st.running ? uiText('Detener') : uiText('Encender');
      if (badge) badge.textContent = st.running ? uiText('● Tus archivos siguen privados') : uiText('○ Motor local apagado');
    } catch (_) {
      if (h) h.textContent = uiText('Motor local: sin respuesta');
      if (btn) btn.textContent = uiText('Encender');
    }
  }

  function wireControls() {
    document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nav = btn.getAttribute('data-nav');
        if (nav === 'recent' || nav === 'share') {
          showScreen('explorer');
          if (global.FiderExplorer && nav === 'share' && typeof global.FiderExplorer.openShareModal === 'function') {
            global.FiderExplorer.openShareModal();
          }
          return;
        }
        showScreen(nav);
      });
    });

    const toggleBtn = $('daemon-toggle-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', async () => {
        const isStop = toggleBtn.textContent.trim().toLowerCase() === 'detener';
        try {
          await apiJSON(isStop ? '/api/daemon/stop' : '/api/daemon/start', { method: 'POST' });
          showToast(isStop ? uiText('Motor local detenido.') : uiText('Motor local iniciado.'));
        } catch (err) {
          showToast(err.message);
        }
        refreshDaemonStatus();
      });
    }

    const updBtn = $('c2r-btn-updates');
    if (updBtn) {
      updBtn.addEventListener('click', async () => {
        try {
          const data = await apiJSON('/api/updates/check', { method: 'POST', body: { confirmExternal: true } });
          showToast(data.message || uiText('Versión verificada.'));
        } catch (err) {
          showToast(err.message);
        }
      });
    }

    const closeBtn = $('fider-win-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        if (global.FiderShell && typeof global.FiderShell.handleExitRequest === 'function') {
          global.FiderShell.handleExitRequest();
        }
      });
    }
  }

  function startKeepAliveStream() {
    if (typeof EventSource !== 'function' || !uiToken()) return;
    try {
      const es = new EventSource('/window-stream?t=' + encodeURIComponent(uiToken()));
      es.addEventListener('standalone-open', (ev) => {
        if (global.FiderExplorer && typeof global.FiderExplorer.openStandaloneSession === 'function') {
          global.FiderExplorer.openStandaloneSession(String(ev.data || '').trim());
        }
      });
    } catch (_) {}
  }

  async function init() {
    wireControls();
    startKeepAliveStream();
    try {
      await apiJSON('/api/bootstrap');
    } catch (err) {
      showToast(uiText('Iniciando motor Fider: ') + err.message);
    }
    refreshDaemonStatus();
    if (global.FiderExplorer && typeof global.FiderExplorer.init === 'function') {
      global.FiderExplorer.init();
    }
    showScreen('explorer');
  }

  global.__FIDER_APP__ = {
    showScreen,
    showToast,
    getCurrentScreen: () => currentScreen,
    apiJSON
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
