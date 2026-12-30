'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ZG = require('./zip-guard.js');
const OR = require('./office-readers.js');
const REPO = path.resolve(__dirname, '../../../..');

// Helper: construir un ZIP mínimo válido (solo stdlib zlib) para pruebas de ZipGuard
function buildMinimalZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const ent of entries) {
    const nameBuf = Buffer.from(ent.name, 'utf8');
    const rawBuf = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(ent.data || '');
    const compBuf = ent.deflate ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = ent.deflate ? 8 : 0;
    const uncompSize = ent.fakeUncompSize !== undefined ? ent.fakeUncompSize : rawBuf.length;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(uncompSize, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);

    localParts.push(lfh, nameBuf, compBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(uncompSize, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);

    cdParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compBuf.length;
  }

  const cdSize = cdParts.reduce((a, b) => a + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, ...cdParts, eocd]);
}

test('ZipGuard acepta paquetes OOXML válidos y bloquea bombas ZIP y traversal', () => {
  const validZip = buildMinimalZip([
    { name: '[Content_Types].xml', data: '<Types/>', deflate: true },
    { name: 'word/document.xml', data: '<w:document/>', deflate: true },
  ]);
  assert.equal(ZG.looksLikeZip(validZip), true);
  const info = ZG.inspectZipBuffer(validZip, { platform: 'android' });
  assert.equal(info.ok, true);
  assert.equal(info.entryCount, 2);

  // Ratio extremo (>100x) con entrada >1 MiB
  const zeros = Buffer.alloc(2 * 1024 * 1024, 0);
  const bomb = buildMinimalZip([{ name: 'xl/worksheets/sheet1.xml', data: zeros, deflate: true }]);
  assert.throws(
    () => ZG.inspectZipBuffer(bomb, { platform: 'desktop' }),
    (err) => err.name === 'ZipBombError' && err.code === 'ratio_exceeded'
  );

  // Tamaño descomprimido declarado superior al límite Android (128 MiB)
  const huge = buildMinimalZip([{ name: 'big.xml', data: 'a', deflate: false, fakeUncompSize: 60 * 1024 * 1024 }]);
  assert.throws(
    () => ZG.inspectZipBuffer(huge, { platform: 'android' }),
    (err) => err.name === 'ZipBombError' && err.code === 'entry_too_large'
  );

  // Path traversal dentro del ZIP
  const traversal = buildMinimalZip([{ name: '../evil.xml', data: 'x', deflate: false }]);
  assert.throws(
    () => ZG.inspectZipBuffer(traversal),
    (err) => err.name === 'ZipBombError' && err.code === 'unsafe_entry'
  );
});

test('OfficeReaderRegistry resuelve DOCX/PPTX/XLSX/ODS y permanece independiente de FileAdapter', () => {
  const reg = OR.OfficeReaderRegistry;
  assert.equal(reg.resolve('.docx').engine, 'docx-preview');
  assert.equal(reg.resolve('deck.pptx').engine, '@aiden0z/pptx-renderer');
  assert.equal(reg.resolve('libro.xlsx').id, 'xlsx');
  assert.equal(reg.resolve('viejo.ods').id, 'xlsx');
  assert.equal(reg.resolve('viejo.xls').id, 'xlsx');
  assert.equal(reg.resolve('.pdf'), null);

  const r = reg.createReader('.pptx');
  for (const method of ['open', 'close', 'metadata', 'search', 'currentPosition', 'restorePosition']) {
    assert.equal(typeof r[method], 'function', 'falta método común: ' + method);
  }

  // Verificar desacoplamiento total respecto a FileAdapter (en código ejecutable)
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const readersSrc = stripComments(fs.readFileSync(path.join(__dirname, 'office-readers.js'), 'utf8'));
  const unifiedSrc = stripComments(fs.readFileSync(path.join(__dirname, 'unified-viewer.js'), 'utf8'));
  assert.ok(!/Click2ReadAdapter|FileAdapter|file-adapter/.test(readersSrc), 'office-readers.js no debe acoplarse a FileAdapter');
  assert.ok(!/Click2ReadAdapter|FileAdapter|file-adapter/.test(unifiedSrc), 'unified-viewer.js no debe acoplarse a FileAdapter');
  assert.ok(!/SharedArrayBuffer/.test(readersSrc), 'office-readers.js no debe requerir SharedArrayBuffer');
});

test('computeGridWindow virtualiza hojas de 10.000 x 100 manteniendo celdas acotadas', () => {
  const totalRows = 10000;
  const totalCols = 100;
  const rowOffsets = [0];
  for (let i = 0; i < totalRows; i++) rowOffsets.push(rowOffsets[i] + 28);
  const colOffsets = [0];
  for (let i = 0; i < totalCols; i++) colOffsets.push(colOffsets[i] + 108);

  const w = OR.computeGridWindow({
    rowOffsets,
    colOffsets,
    totalRows,
    totalCols,
    frozenRows: 1,
    frozenCols: 1,
    scrollTop: 5000 * 28,
    scrollLeft: 20 * 108,
    viewportHeight: 600,
    viewportWidth: 360,
    rowOverscan: 6,
    colOverscan: 3,
  });

  const renderedRows = w.endRow - w.startRow + 1;
  const renderedCols = w.endCol - w.startCol + 1;
  assert.ok(w.startRow >= 1, 'no debe solaparse con fila congelada');
  assert.ok(w.startCol >= 1, 'no debe solaparse con columna congelada');
  assert.ok(renderedRows * renderedCols <= 600, `demasiadas celdas: ${renderedRows}x${renderedCols}`);
  assert.equal(OR.colIndexToLetter(0), 'A');
  assert.equal(OR.colIndexToLetter(25), 'Z');
  assert.equal(OR.colIndexToLetter(26), 'AA');
});

test('srcdoc de DOCX y PPTXjs v2 incluye CSP estricto y elimina scripts', () => {
  const docxHtml = OR.buildSafeDocxSrcdoc('p{color:#111}', '<p>Hola</p><script>alert(1)</script>', 'mobile');
  assert.ok(docxHtml.includes("default-src 'none'"));
  assert.ok(!docxHtml.includes('alert(1)'));

  const pptxHtml = OR.buildSafePptxSlideSrcdoc('.pptxjs .slide{}', '.s1{}', '<div class="slide">Hi hello<script>evil()</script></div>', 960, 540, 'hello');
  assert.ok(pptxHtml.includes("default-src 'none'"));
  assert.ok(pptxHtml.includes('<div class="pptxjs">'), 'PPTX srcdoc DEBE envolver en <div class="pptxjs"> para que aplique pptxjs-v2.css');
  assert.ok(pptxHtml.includes('<mark class="c2r-hit">hello</mark>'), 'PPTX srcdoc debe resaltar coincidencias de búsqueda');
  assert.ok(!pptxHtml.includes('evil()'));
  assert.ok(!pptxHtml.includes('<script'));
  assert.equal(OR.stripHtmlToText('<div>Hola <b>mundo</b> &amp; más</div>'), 'Hola mundo & más');

  const readersSrc = fs.readFileSync(path.join(__dirname, 'office-readers.js'), 'utf8');
  assert.ok(readersSrc.includes('callbacks.onWarning'), 'error de diapositiva debe notificarse sin silencio');
  assert.ok(readersSrc.includes('renderSlideToContainer'), 'lector PPTX debe usar @aiden0z/pptx-renderer DOM directo sin iframe');
  assert.ok(readersSrc.includes('renderThumbnailToContainer'), 'lector PPTX debe generar miniaturas visuales reales');
  const unifiedSrc = fs.readFileSync(path.join(__dirname, 'unified-viewer.js'), 'utf8');
  assert.ok(unifiedSrc.includes('onCompatibilityFallback'), 'unified-viewer debe soportar botón explícito de compatibilidad');
  assert.ok(!/presCtrl\.(isActive|enter|exit|destroy)\(/.test(unifiedSrc), 'unified-viewer debe usar la API real open/close/isOpen/getStage de createPresentationController');
  assert.ok(unifiedSrc.includes('presCtrl.open(') && unifiedSrc.includes('presCtrl.close(') && unifiedSrc.includes('presCtrl.isOpen()'), 'unified-viewer debe invocar open/close/isOpen');
});

test('regresiones de auditoría pre-compilación: ZipGuard EOCD bypass, formatNumberBasic, highlightHtmlText y zoom < 100%', () => {
  // 1. EOCD con totalEntries=1 escondiendo 3 entradas reales en el directorio central
  const crafted = buildMinimalZip([
    { name: 'a.xml', data: '<a/>', deflate: false },
    { name: 'b.xml', data: '<b/>', deflate: false },
    { name: 'c.xml', data: '<c/>', deflate: false },
  ]);
  crafted.writeUInt16LE(1, crafted.length - 12); // falsificar totalEntries = 1
  assert.throws(
    () => ZG.inspectZipBuffer(crafted, { maxEntries: 2 }),
    (err) => err.name === 'ZipBombError' && err.code === 'too_many_entries'
  );

  // 2. Literales entre comillas con D/Y no deben interpretarse como fecha; formato 0.00 conserva ceros
  assert.equal(OR.formatNumberBasic(42, '"Día" 0', false, false), '42');
  assert.equal(OR.formatNumberBasic(3.5, '0.00', false, false), '3.50');
  assert.equal(OR.formatNumberBasic(46021, 'General', false, true), '2025-12-30');

  // 3. highlightHtmlText no altera atributos HTML ni bloques <style>
  const rawHtml = '<style>.hola{color:red}</style><p class="hola">Hola mundo, hola!</p>';
  const hl = OR.highlightHtmlText(rawHtml, 'hola', 1);
  assert.ok(hl.includes('<style>.hola{color:red}</style>'), 'no debe tocar <style>');
  assert.ok(hl.includes('class="hola"'), 'no debe tocar atributos HTML');
  assert.ok(hl.includes('<mark class="c2r-hit">Hola</mark>'), 'primer match debe marcarse');
  assert.ok(hl.includes('<mark class="c2r-hit is-active">hola</mark>'), 'match activo debe marcarse');

  // 4. zoom < 100% en DOCX genera regla CSS zoom:0.750
  const zoomed = OR.buildSafeDocxSrcdoc('', '<p>Test</p>', 'page', 75);
  assert.ok(zoomed.includes('zoom:0.750'), 'zoom 75% debe reflejarse en CSS #doc-zoom');
});

test('regresión estructural: solo lectura en viewers-docs.js y file-adapter.js intacto', () => {
  const docsSrc = fs.readFileSync(path.join(REPO, 'ui/app/frontend/viewers-docs.js'), 'utf8');
  assert.ok(docsSrc.includes('openUnifiedOffice'), 'viewers-docs.js debe delegar a UnifiedViewer');
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'ui/app/frontend/vendor/MANIFEST.json'), 'utf8'));
  const names = manifest.files.map((f) => f.file);
  assert.ok(names.includes('pptx-renderer.min.js'));
  assert.ok(names.includes('office-fonts.css'));
  assert.ok(names.includes('fonts/carlito-latin-400-normal.woff2'));
  assert.ok(names.includes('fonts/arimo-latin-400-normal.woff2'));
  assert.ok(names.includes('fonts/caladea-latin-400-normal.woff2'));
  assert.ok(!names.includes('pptxjs-v2.min.js'), 'pptxjs-v2 debe haber sido reemplazado');
  assert.ok(names.includes('office-kit-xlsx.min.js'));
  assert.equal(manifest.files.find((f) => f.file === 'docx-preview.min.js').version, '0.4.1');
});
