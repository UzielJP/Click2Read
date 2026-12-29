/* Click2Read Desktop Controller — explorador universal offline-first, 29 visores,
 * salas colaborativas QR, herramientas de archivo y Centro de Packs (7 suites).
 * Sin dependencias ni pantallas de publicación web.
 */
(function (global) {
  'use strict';

  const kit = global.Click2ReadKit || (global.Click2Read && global.Click2Read.kit);
  const $ = kit ? kit.$ : (id) => document.getElementById(id);

  let currentScreen = 'explorer';
  let toastTimer = null;

  function uiToken() {
    return global.__CLICK2READ_UI_TOKEN__ || '';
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
    const valid = new Set(['explorer', 'tools', 'packs', 'activity', 'settings', 'help']);
    const target = valid.has(name) ? name : 'explorer';
    currentScreen = target;
    valid.forEach((id) => {
      const sec = $('view-' + id);
      if (sec) sec.classList.toggle('hidden', id !== target);
    });
    document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-nav') === target);
    });
    if (global.Click2ReadShell && typeof global.Click2ReadShell.onScreenChanged === 'function') {
      global.Click2ReadShell.onScreenChanged(target);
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
      if (h) h.textContent = st.running ? 'Motor local: activo' : 'Motor local: apagado';
      if (d) d.textContent = st.running ? 'Escuchando solo en 127.0.0.1 (cero telemetría).' : 'Pulsá Encender para iniciar el motor local.';
      if (btn) btn.textContent = st.running ? 'Detener' : 'Encender';
      if (badge) badge.textContent = st.running ? '● Tus archivos siguen privados' : '○ Motor local apagado';
    } catch (_) {
      if (h) h.textContent = 'Motor local: sin respuesta';
      if (btn) btn.textContent = 'Encender';
    }
  }

  function wireControls() {
    document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nav = btn.getAttribute('data-nav');
        if (nav === 'recent' || nav === 'share') {
          showScreen('explorer');
          if (global.Click2ReadExplorer && nav === 'share' && typeof global.Click2ReadExplorer.openShareModal === 'function') {
            global.Click2ReadExplorer.openShareModal();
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
          showToast(isStop ? 'Motor local detenido.' : 'Motor local iniciado.');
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
          showToast(data.message || 'Versión verificada.');
        } catch (err) {
          showToast(err.message);
        }
      });
    }

    const closeBtn = $('click2read-win-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        if (global.Click2ReadShell && typeof global.Click2ReadShell.handleExitRequest === 'function') {
          global.Click2ReadShell.handleExitRequest();
        }
      });
    }
  }

  function startKeepAliveStream() {
    if (typeof EventSource !== 'function' || !uiToken()) return;
    try {
      const es = new EventSource('/window-stream?t=' + encodeURIComponent(uiToken()));
      es.addEventListener('standalone-open', (ev) => {
        if (global.Click2ReadExplorer && typeof global.Click2ReadExplorer.openStandaloneSession === 'function') {
          global.Click2ReadExplorer.openStandaloneSession(String(ev.data || '').trim());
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
      showToast('Iniciando motor Click2Read: ' + err.message);
    }
    refreshDaemonStatus();
    if (global.Click2ReadExplorer && typeof global.Click2ReadExplorer.init === 'function') {
      global.Click2ReadExplorer.init();
    }
    showScreen('explorer');
  }

  global.__CLICK2READ_APP__ = {
    showScreen,
    showToast,
    getCurrentScreen: () => currentScreen,
    apiJSON
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
