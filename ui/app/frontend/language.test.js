const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function shell(saved, locale = 'es-AR') {
  const select = { matches: () => true };
  const document = {
    title: 'Archivo', documentElement: {},
    createTreeWalker: () => ({ nextNode: () => false }),
    querySelectorAll: q => q.startsWith('select') ? [select] : [],
    addEventListener(type, handler) { this.change = handler; }
  };
  const native = { getLanguage: () => saved, setLanguage: value => { native.saved = value; } };
  const ctx = { window: { FiderNative: native }, navigator: { language: locale }, document,
    NodeFilter: { SHOW_TEXT: 4 }, localStorage: { getItem: () => null },
    location: { reload() { native.reloaded = true; } } };
  for (const file of ['language-en.js', 'language.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, file), 'utf8'), ctx);
  }
  return { select, document, native, ...ctx.window.FiderLanguage };
}

test('English shell preserves spacing and unknown labels', () => {
  const app = shell(null, 'en-GB');
  assert.equal(app.document.documentElement.lang, 'en');
  assert.equal(app.document.title, 'File');
  assert.equal(app.text('  Guardar '), '  Save ');
  assert.equal(app.text('Inicio.pdf'), 'Inicio.pdf');
  assert.equal(app.text('Diapositiva anterior'), 'Previous slide');
  assert.equal(app.text('Imágenes'), 'Pictures');
  assert.equal(app.text('Edición rápida'), 'Quick edit');
});
test('Explicit language overrides locale and persists through native bridge', async () => {
  const app = shell('es', 'en-US');
  assert.equal(app.text('Guardar'), 'Guardar');
  assert.equal(app.select.value, 'es');
  app.select.value = 'en';
  await app.document.change({ target: app.select });
  assert.equal(app.native.saved, 'en');
  assert.equal(app.native.reloaded, true);
  assert.equal(shell(app.native.saved).text('Guardar'), 'Save');
});
test('Unsupported language never reaches native preferences', async () => {
  const app = shell('en');
  app.select.value = 'xx';
  await app.document.change({ target: app.select });
  assert.equal(app.native.saved, undefined);
});
