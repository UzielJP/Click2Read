'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('./explorer-core.js');

test('fmtSize formatea bytes en unidades legibles', () => {
  assert.equal(core.fmtSize(0), '0 B');
  assert.equal(core.fmtSize(512), '512 B');
  assert.equal(core.fmtSize(1536), '1.5 KB');
  assert.equal(core.fmtSize(2 * 1024 * 1024), '2.0 MB');
  assert.equal(core.fmtSize(3 * 1024 * 1024 * 1024), '3.00 GB');
});

test('normalizeRelPath bloquea traversal, absolutas, NUL y Windows', () => {
  assert.equal(core.normalizeRelPath('docs/manual.pdf'), 'docs/manual.pdf');
  assert.equal(core.normalizeRelPath('./a/b/c.txt'), 'a/b/c.txt');
  assert.equal(core.normalizeRelPath(''), '');
  for (const bad of ['../x', 'a/../../b', '/etc/passwd', '\\Windows\\win.ini', 'C:\\file.txt', 'a\0b.txt', 'nota.txt:stream']) {
    assert.throws(() => core.normalizeRelPath(bad), /ruta/);
  }
});

test('srtToVtt convierte marcas de tiempo SRT a WebVTT', () => {
  const vtt = core.srtToVtt('1\r\n00:00:01,500 --> 00:00:04,250\r\nHola mundo');
  assert.match(vtt, /^WEBVTT\n\n/);
  assert.match(vtt, /00:00:01\.500 --> 00:00:04\.250/);
  assert.match(vtt, /Hola mundo/);
});

test('parseM3U extrae pistas seguras e ignora traversal', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:180,Tema Uno',
    './tema1.mp3',
    '#EXTINF:200,Malicioso',
    '../../secreto.mp3',
    'sub/tema2.ogg'
  ].join('\n');
  const tracks = core.parseM3U(m3u, 'musica');
  assert.deepEqual(tracks, [
    { relPath: 'musica/tema1.mp3', title: 'Tema Uno' },
    { relPath: 'musica/sub/tema2.ogg', title: 'tema2.ogg' }
  ]);
});

test('parseCSV respeta comillas y separadores', () => {
  const rows = core.parseCSV('Nombre,Nota\n"Ana, María","Dijo ""hola"""\nLuis,10', ',');
  assert.deepEqual(rows, [
    ['Nombre', 'Nota'],
    ['Ana, María', 'Dijo "hola"'],
    ['Luis', '10']
  ]);
});

test('parseVCF, parseICS y parseGPXPoints extraen datos estructurados', () => {
  const cards = core.parseVCF('BEGIN:VCARD\nFN:Ada Lovelace\nORG:Analytical\nTEL:+54111234\nEMAIL:ada@example.test\nEND:VCARD');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].fn, 'Ada Lovelace');
  assert.equal(cards[0].tel[0], '+54111234');

  const events = core.parseICS('BEGIN:VEVENT\nSUMMARY:Reunión\nDTSTART:20261220T100000Z\nLOCATION:Sala 1\nEND:VEVENT');
  assert.equal(events.length, 1);
  assert.equal(events[0].summary, 'Reunión');

  const pts = core.parseGPXPoints('<gpx><trk><trkseg><trkpt lat="-34.60" lon="-58.38"><ele>25</ele></trkpt><trkpt lat="-34.61" lon="-58.39"><ele>40</ele></trkpt></trkseg></trk></gpx>');
  assert.equal(pts.length, 2);
  assert.equal(pts[0].lat, -34.6);
  assert.equal(pts[0].ele, 25);
  const stats = core.computeGPXStats(pts);
  assert.equal(stats.count, 2);
  assert.ok(stats.distKm > 1.0 && stats.distKm < 2.0, 'distancia GPX inesperada: ' + stats.distKm);
  assert.equal(stats.minEle, 25);
  assert.equal(stats.maxEle, 40);
  assert.match(stats.polyline, /^\d+\.\d+,\d+\.\d+ \d+\.\d+,\d+\.\d+$/);
});

test('parseMarkdownBlocks separa encabezados, listas, citas y bloques de código sin HTML crudo', () => {
  const blocks = core.parseMarkdownBlocks('# Título\n## Sub\n- Ítem 1\n> Cita\n```\nconst x = 1;\n```\nPárrafo final');
  assert.deepEqual(blocks.map((b) => b.type), ['h1', 'h2', 'li', 'quote', 'code', 'p']);
  assert.equal(blocks[0].text, 'Título');
  assert.equal(blocks[4].text, 'const x = 1;');
});

test('computeVisibleWindow calcula ventana virtualizada para 10.000 elementos', () => {
  const w = core.computeVisibleWindow(10000, 4800, 48, 480, 5);
  assert.equal(w.start, 95);
  assert.equal(w.end, 115);
  assert.equal(w.padTop, 95 * 48);
  assert.equal(w.totalHeight, 10000 * 48);
  assert.equal(w.padTop + (w.end - w.start) * 48 + w.padBottom, w.totalHeight);
});

test('classifyViewerExtension mapea los 20 formatos + unsupported (21 visores)', () => {
  const samples = {
    'foto.png': 'image', 'nota.txt': 'text', 'doc.md': 'markdown', 'cfg.json': 'json',
    'datos.csv': 'csv', 'manual.pdf': 'pdf', 'cancion.mp3': 'audio', 'clip.mp4': 'video',
    'index.html': 'isolated-web', 'pack.zip': 'archive', 'app.apk': 'apk', 'libro.epub': 'epub',
    'comic.cbz': 'cbz', 'hoja.xlsx': 'xlsx', 'carta.docx': 'docx', 'charla.pptx': 'pptx',
    'contacto.vcf': 'contact-cal', 'correo.eml': 'eml', 'fuente.ttf': 'font', 'ruta.gpx': 'gpx',
    'programa.exe': 'unsupported'
  };
  const seen = new Set();
  for (const [file, want] of Object.entries(samples)) {
    const got = core.classifyViewerExtension(file);
    assert.equal(got, want, file);
    seen.add(got);
  }
  assert.equal(seen.size, 21);

  // Formatos adicionales incorporados (CBR/CB7, RAR/7Z/XZ, HEIC/HEIF/TIFF/PSD, XLS/ODS, ODT/ODP, RTF, PUB/DOC/PPT, 3D, SQLite, Jupyter, Diff, código).
  const extra = {
    'tomo1.cbr': 'cbz',
    'tomo2.cb7': 'cbz',
    'archivo.rar': 'archive',
    'respaldo.7z': 'archive',
    'paquete.xz': 'archive',
    'foto-iphone.heic': 'image',
    'foto-hdr.heif': 'image',
    'escaner.tif': 'image',
    'impresion.tiff': 'image',
    'diseno.psd': 'image',
    'planilla.xls': 'xlsx',
    'calc.ods': 'xlsx',
    'escrito.odt': 'odt',
    'charla.odp': 'odp',
    'memo.rtf': 'rtf',
    'folleto.pub': 'legacy-office',
    'viejo.doc': 'legacy-office',
    'viejo.ppt': 'pptx',
    'show.pps': 'pptx',
    'plantilla.pot': 'pptx',
    'pieza.glb': 'model3d',
    'impresion.stl': 'model3d',
    'datos.sqlite': 'sqlite',
    'analisis.ipynb': 'notebook',
    'cambio.diff': 'diff',
    'App.kt': 'text',
    'main.rs': 'text'
  };
  for (const [file, want] of Object.entries(extra)) {
    assert.equal(core.classifyViewerExtension(file), want, file);
  }
});

test('buildViewerQueue filtra por mismo tipo o recorre todos los tipos en orden de carpeta', () => {
  const entries = [
    { name: 'carpeta', relPath: 'carpeta', isDir: true },
    { name: 'a.png', relPath: 'a.png', isDir: false },
    { name: 'libro1.epub', relPath: 'libro1.epub', isDir: false },
    { name: 'hoja.xlsx', relPath: 'hoja.xlsx', isDir: false },
    { name: 'foto.jpg', relPath: 'foto.jpg', isDir: false },
    { name: 'libro2.epub', relPath: 'libro2.epub', isDir: false },
    { name: 'calc.ods', relPath: 'calc.ods', isDir: false },
    { name: 'informe.docx', relPath: 'informe.docx', isDir: false }
  ];

  // Modo mismo tipo: EPUB -> solo EPUB
  const qEpub = core.buildViewerQueue(entries, 'libro1.epub', { allTypes: false });
  assert.deepEqual(qEpub.items.map((x) => x.relPath), ['libro1.epub', 'libro2.epub']);
  assert.equal(qEpub.index, 0);
  assert.equal(qEpub.total, 2);
  assert.equal(qEpub.prev, null);
  assert.equal(qEpub.next.relPath, 'libro2.epub');

  // Modo mismo tipo: imágenes distintas extensiones comparten visor image
  const qImg = core.buildViewerQueue(entries, 'foto.jpg', { allTypes: false });
  assert.deepEqual(qImg.items.map((x) => x.relPath), ['a.png', 'foto.jpg']);
  assert.equal(qImg.prev.relPath, 'a.png');
  assert.equal(qImg.next, null);

  // Modo mismo tipo: xlsx y ods comparten visor xlsx
  const qSheet = core.buildViewerQueue(entries, 'hoja.xlsx', { allTypes: false });
  assert.deepEqual(qSheet.items.map((x) => x.relPath), ['hoja.xlsx', 'calc.ods']);

  // Modo "Visualizar todos los tipos": omite carpetas y recorre cualquier archivo en orden
  const qAll = core.buildViewerQueue(entries, 'libro1.epub', { allTypes: true });
  assert.deepEqual(qAll.items.map((x) => x.relPath), [
    'a.png', 'libro1.epub', 'hoja.xlsx', 'foto.jpg', 'libro2.epub', 'calc.ods', 'informe.docx'
  ]);
  assert.equal(qAll.index, 1);
  assert.equal(qAll.total, 7);
  assert.equal(qAll.prev.relPath, 'a.png');
  assert.equal(qAll.next.relPath, 'hoja.xlsx');
});

test('Markdown extendido, inline seguro y nuevos lenguajes/archivos sin extensión', () => {
  const blocks = core.parseMarkdownBlocks([
    '# Principal',
    '#### Nivel 4',
    '---',
    '- [x] Hecho',
    '- [ ] Pendiente',
    '1. Primero',
    '| ColA | ColB |',
    '| --- | --- |',
    '| 1 | 2 |',
    '```rust',
    'fn main() {}',
    '```'
  ].join('\n'));
  assert.deepEqual(blocks.map((b) => b.type), ['h1', 'h4', 'hr', 'task', 'task', 'oli', 'table', 'code']);
  assert.equal(blocks[3].checked, true);
  assert.equal(blocks[4].checked, false);
  assert.deepEqual(blocks[6].headers, ['ColA', 'ColB']);
  assert.deepEqual(blocks[6].rows, [['1', '2']]);
  assert.equal(blocks[7].lang, 'rust');

  const safe = core.parseMarkdownInline('Hola **mundo** con `codigo`, *énfasis*, ~~viejo~~, [ok](https://example.com) y [mal](javascript:alert(1))');
  assert.ok(safe.some((t) => t.type === 'bold' && t.text === 'mundo'));
  assert.ok(safe.some((t) => t.type === 'code' && t.text === 'codigo'));
  assert.ok(safe.some((t) => t.type === 'italic' && t.text === 'énfasis'));
  assert.ok(safe.some((t) => t.type === 'strike' && t.text === 'viejo'));
  assert.ok(safe.some((t) => t.type === 'link' && t.href === 'https://example.com'));
  assert.ok(!safe.some((t) => t.type === 'link' && String(t.href).startsWith('javascript:')));

  for (const [nm, want] of Object.entries({
    'notas.mdx': 'markdown',
    'README.md': 'markdown',
    'main.zig': 'text',
    'infra.tf': 'text',
    'Contract.sol': 'text',
    'Dockerfile': 'text',
    'Makefile': 'text',
    '.gitignore': 'text',
    '.env.local': 'text',
    'shader.wgsl': 'text'
  })) {
    assert.equal(core.classifyViewerExtension(nm), want, nm);
  }
});

test('computeContainRect encaja proporciones en vertical y horizontal sin desbordar', () => {
  const portrait = core.computeContainRect(390, 740, 16 / 9);
  assert.equal(portrait.width, 390);
  assert.equal(portrait.height, 219);
  assert.ok(portrait.width <= 390 && portrait.height <= 740);

  const landscape = core.computeContainRect(844, 330, 16 / 9);
  assert.equal(landscape.height, 330);
  assert.equal(landscape.width, 587);
  assert.ok(landscape.width <= 844 && landscape.height <= 330);

  assert.deepEqual(core.computeContainRect(0, 400, 16 / 9), { width: 0, height: 0 });
});

test('computeTableAutoFitScale ajusta tablas anchas respetando piso legible', () => {
  assert.equal(core.computeTableAutoFitScale(390, 320), 1);
  assert.equal(core.computeTableAutoFitScale(0, 800), 1);
  assert.equal(core.computeTableAutoFitScale(390, 520), 0.75);
  assert.equal(core.computeTableAutoFitScale(390, 1500), 0.58);
  assert.equal(core.computeTableAutoFitScale(390, 1500, 0.5), 0.5);
});

test('buildResponsiveIframeSrcdoc agrega viewport, CSP estricto, CSS responsive y viewBox SVG sin scripts', () => {
  const svgDoc = core.buildResponsiveIframeSrcdoc('<svg width="800" height="400"><script>alert(1)</script><rect width="800" height="400"/></svg>', { isSvg: true });
  assert.match(svgDoc, /name="viewport" content="width=device-width,initial-scale=1"/);
  assert.match(svgDoc, /http-equiv="Content-Security-Policy" content="default-src 'none'/);
  assert.match(svgDoc, /viewBox="0 0 800 400"/);
  assert.doesNotMatch(svgDoc, /<script/i);
  assert.match(svgDoc, /max-width:100%!important;max-height:100%!important/);

  const htmlDoc = core.buildResponsiveIframeSrcdoc('<html><head><title>Test</title></head><body><script>evil()</script><table style="width:1200px"><tr><td>Hola</td></tr></table></body></html>');
  assert.match(htmlDoc, /name="viewport" content="width=device-width,initial-scale=1"/);
  assert.match(htmlDoc, /http-equiv="Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(htmlDoc, /<script/i);
  assert.match(htmlDoc, /overflow-x:hidden/);
  assert.match(htmlDoc, /overflow-x:auto/);
});

test('la ventana conserva las filas visibles al desplazar una selección', () => {
  const children = [];
  const host = {
    append(...nodes) { children.push(...nodes); },
    insertBefore(row, next) { children.splice(children.indexOf(next), 0, row); }
  };
  const previous = global.document;
  global.document = { createElement: () => ({ style: {} }) };
  try {
    const released = new Set();
    const paint = core.createRowWindow(host, i => ({
      i, remove() { children.splice(children.indexOf(this), 1); }
    }), row => {
      assert.ok(children.includes(row));
      assert.equal(released.has(row), false);
      released.add(row);
    });
    const move = n => paint(core.computeVisibleWindow(300, n * 72, 72, 720, 3));
    move(90);
    const selected = children.find(row => row.i === 95);
    for (const top of [93, 92, 92]) {
      move(top);
      assert.equal(children.find(row => row.i === 95), selected);
      assert.deepEqual(children.slice(1, -1).map(row => row.i), Array.from({ length: 16 }, (_, i) => top - 3 + i));
    }
    assert.equal(released.has(selected), false);
    move(400);
    assert.equal(released.has(selected), true);
    assert.equal(children.at(-2).i, 299);
  } finally {
    if (previous === undefined) delete global.document;
    else global.document = previous;
  }
});
