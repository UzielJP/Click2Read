'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const VC = require('./viewer-common.js');
const REPO = path.resolve(__dirname, '../../..');

test('detectCSVDelimiter detecta coma, punto y coma y tabulación respetando comillas', () => {
  assert.equal(VC.detectCSVDelimiter('a,b,c\n1,2,3'), ',');
  assert.equal(VC.detectCSVDelimiter('a;b;c\n1;2;3'), ';');
  assert.equal(VC.detectCSVDelimiter('a\tb\tc\n1\t2\t3'), '\t');
  assert.equal(VC.detectCSVDelimiter('"a;1","b;2",c\n1,2,3'), ',');
});

test('compareCellValues ordena números y texto en modo asc/desc', () => {
  assert.ok(VC.compareCellValues('2', '10', 'asc') < 0);
  assert.ok(VC.compareCellValues('10', '2', 'desc') < 0);
  assert.ok(VC.compareCellValues('3,5', '4,1', 'asc') < 0);
  assert.ok(VC.compareCellValues('alfa', 'beta', 'asc') < 0);
});

test('parseYAMLOutline y splitFrontmatter parsean estructura y metadatos Rmd/Qmd', () => {
  const y = 'title: "Informe"\nserver:\n  port: 8080\n  - uno\n  - dos';
  const items = VC.parseYAMLOutline(y);
  assert.ok(items.some((i) => i.kind === 'kv' && i.key === 'title'));
  assert.ok(items.some((i) => i.kind === 'section' && i.key === 'server'));
  assert.ok(items.some((i) => i.kind === 'item' && i.value === 'uno'));

  const rmd = '---\ntitle: Analisis\nauthor: Equipo\n---\n# Inicio\nTexto';
  const split = VC.splitFrontmatter(rmd);
  assert.ok(split.frontmatter.includes('title: Analisis'));
  assert.ok(split.body.startsWith('# Inicio'));
});

test('parseBibTeX extrae entradas académicas con campos anidados', () => {
  const bib = `
    @article{doe2026,
      author = {Jane Doe and John Smith},
      title = {{Click2Read}: Offline Universal Reader},
      journal = "Journal of Local Software",
      year = 2026
    }
    @comment{ignorar}
  `;
  const entries = VC.parseBibTeX(bib);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].type, 'article');
  assert.equal(entries[0].key, 'doe2026');
  assert.equal(entries[0].fields.year, '2026');
  assert.ok(entries[0].fields.title.includes('Click2Read'));
});

test('parseUnifiedDiff agrupa archivos, hunks y calcula números de línea', () => {
  const diff = [
    'diff --git a/foo.go b/foo.go',
    '--- a/foo.go',
    '+++ b/foo.go',
    '@@ -10,3 +10,3 @@ func x()',
    ' line10',
    '-old11',
    '+new11',
    ' line12'
  ].join('\n');
  const files = VC.parseUnifiedDiff(diff);
  assert.equal(files.length, 1);
  assert.equal(files[0].header, 'foo.go');
  assert.equal(files[0].added, 1);
  assert.equal(files[0].deleted, 1);
  const lines = files[0].hunks[0].lines;
  assert.equal(lines[1].kind, 'del');
  assert.equal(lines[1].oldNum, 11);
  assert.equal(lines[2].kind, 'add');
  assert.equal(lines[2].newNum, 11);

  // Multi-archivo sin encabezado "diff --git" y con línea borrada "--- nota"
  const multi = [
    '--- a/src/reader.go',
    '+++ b/src/reader.go',
    '@@ -1,3 +1,3 @@',
    '--- nota sql borrada',
    '-old',
    '+new',
    '--- a/ui/app.js',
    '+++ b/ui/app.js',
    '@@ -10,1 +10,2 @@',
    ' const a = 1;',
    '+const b = 2;'
  ].join('\n');
  const multiFiles = VC.parseUnifiedDiff(multi);
  assert.equal(multiFiles.length, 2);
  assert.equal(multiFiles[0].header, 'src/reader.go');
  assert.equal(multiFiles[0].deleted, 2);
  assert.equal(multiFiles[0].added, 1);
  assert.equal(multiFiles[1].header, 'ui/app.js');
  assert.equal(multiFiles[1].added, 1);
  assert.equal(multiFiles[1].deleted, 0);
});

test('createLRUCache y selectPdfPagesToEvict controlan memoria', () => {
  const evicted = [];
  const lru = VC.createLRUCache(3, (k, v) => evicted.push(k + ':' + v));
  lru.set('1', 'a');
  lru.set('2', 'b');
  lru.set('3', 'c');
  assert.equal(lru.get('1'), 'a'); // refresca 1
  lru.set('4', 'd'); // desaloja 2
  assert.deepEqual(evicted, ['2:b']);
  assert.equal(lru.has('2'), false);
  assert.equal(lru.has('1'), true);

  const toEvict = VC.selectPdfPagesToEvict([1, 2, 3, 18, 19, 20, 21, 22, 23, 24, 25, 40], 20, 8, 6);
  assert.ok(toEvict.includes(40), 'debe desalojar página más lejana (40)');
  assert.ok(toEvict.includes(1), 'debe desalojar página lejana (1)');
  assert.ok(!toEvict.includes(20), 'nunca desalojar página actual');
});

test('canOpenExternal bloquea ejecutables y scripts peligrosos', () => {
  const ctx = { root: '/tmp/root', adapter: { openExternal() {} } };
  assert.equal(VC.canOpenExternal(ctx, { relPath: 'doc.pdf', name: 'doc.pdf' }), true);
  assert.equal(VC.canOpenExternal(ctx, { relPath: 'app.exe', name: 'app.exe' }), false);
  assert.equal(VC.canOpenExternal(ctx, { relPath: 'run.ps1', name: 'run.ps1' }), false);
  assert.equal(VC.canOpenExternal(ctx, { relPath: 'pkg.apk', name: 'pkg.apk' }), false);
  assert.equal(VC.canOpenExternal(ctx, { relPath: 'bin', name: 'bin', executable: true }), false);
});

test('formatLanguageLabel detecta lenguajes y archivos especiales', () => {
  assert.equal(VC.formatLanguageLabel('.py', 'main.py'), 'Python');
  assert.equal(VC.formatLanguageLabel('.bib', 'refs.bib'), 'BibTeX');
  assert.equal(VC.formatLanguageLabel('.rmd', 'informe.rmd'), 'R Markdown');
  assert.equal(VC.formatLanguageLabel('', 'Dockerfile'), 'Dockerfile');
});

test('regresión estructural Sprints B–F en visores, Android manifest y viewer.html', () => {
  const docs = fs.readFileSync(path.join(REPO, 'ui/app/frontend/viewers-docs.js'), 'utf8');
  assert.ok(!docs.includes('Math.min(range.e.c - range.s.c + 1, 80)'), 'XLSX no debe truncar columnas a 80');
  for (const tok of ['renderHeaders: true', 'renderFooters: true', 'renderFootnotes: true', 'renderEndnotes: true', 'Vista: Página real', 'Inmovilizar fila 1', 'v-xlsx-fxbar', 'bookmarks', 'locations.generate', 'createLRUCache', 'document.fonts.delete']) {
    assert.ok(docs.includes(tok), 'viewers-docs.js debe contener ' + tok);
  }

  const pdf = fs.readFileSync(path.join(REPO, 'ui/app/frontend/viewers-pdf.js'), 'utf8');
  for (const tok of ['renderTextLayer', 'getOutline', 'onPassword', 'selectPdfPagesToEvict', 'Ajustar: Página']) {
    assert.ok(pdf.includes(tok), 'viewers-pdf.js debe contener ' + tok);
  }

  const viewers = fs.readFileSync(path.join(REPO, 'ui/app/frontend/viewers.js'), 'utf8');
  for (const tok of ['renderJsonTree', 'renderStructuredXMLView', 'renderStructuredYAMLView', 'renderBibTeXCards', 'detectCSVDelimiter', 'click2read_code_wrap_pref', 'renderSafeMarkdown,']) {
    assert.ok(viewers.includes(tok), 'viewers.js debe contener ' + tok);
  }

  const extra = fs.readFileSync(path.join(REPO, 'ui/app/frontend/viewers-extra.js'), 'utf8');
  for (const tok of ['parseUnifiedDiff', 'createPresentationController', "id: 'xps'", 'image/svg+xml', 'sqlite_master', 'toBlob', 'webglFallbackReason']) {
    assert.ok(extra.includes(tok), 'viewers-extra.js debe contener ' + tok);
  }

  const media = fs.readFileSync(path.join(REPO, 'ui/app/frontend/viewers-media.js'), 'utf8');
  for (const tok of ['playbackRate', 'openExternalAction', 'click2read_audio_state_']) {
    assert.ok(media.includes(tok), 'viewers-media.js debe contener ' + tok);
  }

  const viewerHtml = fs.readFileSync(path.join(REPO, 'mobile/www/viewer.html'), 'utf8');
  assert.ok(!viewerHtml.includes('./shared/packs-ui.js'), 'viewer.html Android no debe cargar packs opt-in eliminados');
  assert.ok(viewerHtml.includes('populateViewerGearTools'), 'viewer.html Android debe cargar herramientas locales en la tuerquita');
  assert.ok(viewerHtml.includes('v-ext-btn'), 'viewer.html Android debe exponer botón app externa');

  assert.ok(viewers.includes('createFontScaleControl') && viewers.includes('populateViewerGearTools'), 'viewers.js debe exportar control de fuente y herramientas de tuerquita');
  assert.ok(pdf.includes('defaultPageAspect') && pdf.includes('disableDoubleTap: true'), 'viewers-pdf.js debe preasignar aspecto y evitar zoom accidental en cascada');
  assert.ok(extra.includes('loadMermaid') && extra.includes('loadRough'), 'viewers-extra.js debe cargar Mermaid/Rough directo desde vendor/');

  const manifest = fs.readFileSync(path.join(REPO, 'mobile/android-app/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.ok(manifest.includes('androidx.core.content.FileProvider'), 'AndroidManifest debe declarar FileProvider');
  assert.ok(manifest.includes('@xml/file_paths'), 'AndroidManifest debe referenciar @xml/file_paths');
});
