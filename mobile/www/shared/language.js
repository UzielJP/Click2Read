// Only translate UI literals and the static shell, before any files are loaded.
(() => {
  'use strict';
  const native = window.FiderNative;
  const desktop = window.__FIDER_UI_TOKEN__;
  let saved;
  try {
    saved = native?.getLanguage?.() || window.__FIDER_LANGUAGE__ || localStorage.getItem('fider.language');
  } catch {}
  const language = saved === 'en' || saved === 'es' ? saved : /^en\b/i.test(navigator.language) ? 'en' : 'es';
  const text = value => {
    if (language !== 'en' || typeof value !== 'string') return value;
    const key = value.trim();
    const translated = window.FiderEnglish[key];
    return typeof translated === 'string' ? value.replace(key, () => translated) : value;
  };
  const sync = () => {
    document.querySelectorAll('select[data-language]').forEach(select => { select.value = language; });
  };
  window.FiderLanguage = Object.freeze({ language, text, sync });
  document.documentElement.lang = language;
  if (language === 'en') {
    document.title = text(document.title);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.parentElement.closest('script,style')) node.data = text(node.data);
    }
    for (const el of document.querySelectorAll('[title],[placeholder],[aria-label],[data-tip]')) {
      for (const attr of ['title', 'placeholder', 'aria-label', 'data-tip']) {
        if (el.hasAttribute(attr)) el.setAttribute(attr, text(el.getAttribute(attr)));
      }
    }
  }
  sync();
  document.addEventListener('change', async event => {
    const select = event.target;
    if (!select.matches('select[data-language]')) return;
    const next = select.value;
    if (next === language || !['en', 'es'].includes(next)) return;
    select.disabled = true;
    try {
      if (native?.setLanguage) native.setLanguage(next);
      else if (desktop) {
        const response = await fetch('/api/language?lang=' + next, {
          method: 'POST', headers: { 'X-UI-Token': desktop }
        });
        if (!response.ok) throw Error('language');
      } else localStorage.setItem('fider.language', next);
      location.reload();
    } catch {
      select.disabled = false;
      sync();
      alert(language === 'en' ? 'Could not save language.' : 'No se pudo guardar el idioma.');
    }
  });
})();
