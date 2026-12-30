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
  assert.equal(reg.resolve('viejo.ppt').engine, '@file-viewer/ppt');
  assert.equal(reg.resolve('show.pps').engine, '@file-viewer/ppt');
  assert.equal(reg.resolve('tema.pot').engine, '@file-viewer/ppt');
  assert.equal(reg.resolve('libro.xlsx').id, 'xlsx');
  assert.equal(reg.resolve('viejo.ods').id, 'xlsx');
  assert.equal(reg.resolve('viejo.xls').id, 'xlsx');
  assert.equal(reg.resolve('.pdf'), null);

  for (const ext of ['.pptx', '.ppt']) {
    const r = reg.createReader(ext);
    for (const method of ['open', 'close', 'metadata', 'search', 'currentPosition', 'restorePosition']) {
      assert.equal(typeof r[method], 'function', `falta método común en ${ext}: ${method}`);
    }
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
  assert.ok(names.includes('ppt-legacy.min.js'));
  assert.equal(manifest.files.find((f) => f.file === 'ppt-legacy.min.js').version, '1.0.2');
  assert.equal(manifest.files.find((f) => f.file === 'ppt-legacy.min.js').license, 'Apache-2.0');
  assert.ok(names.includes('office-fonts.css'));
  assert.ok(names.includes('fonts/carlito-latin-400-normal.woff2'));
  assert.ok(names.includes('fonts/arimo-latin-400-normal.woff2'));
  assert.ok(names.includes('fonts/caladea-latin-400-normal.woff2'));
  assert.ok(!names.includes('pptxjs-v2.min.js'), 'pptxjs-v2 debe haber sido reemplazado');
  assert.ok(names.includes('office-kit-xlsx.min.js'));
  assert.equal(manifest.files.find((f) => f.file === 'docx-preview.min.js').version, '0.4.1');
});

test('lector .ppt binario: detección de magia, extracción de texto, sanitización SVG y parseo real MS-PPT', () => {
  const vm = require('node:vm');

  // 1. detectPresentationMagic
  assert.equal(OR.detectPresentationMagic(new Uint8Array([0x50, 0x4B, 0x03, 0x04, 0x14])), 'zip');
  assert.equal(OR.detectPresentationMagic(new Uint8Array([0xD0, 0xCF, 0x11, 0xE0, 0xA1])), 'ole2');
  assert.equal(OR.detectPresentationMagic(new Uint8Array([0x25, 0x50, 0x44, 0x46])), 'unknown');

  // 2. extractPptTextFramesText & extractPptShapesText (incluye grupos children)
  const text = OR.extractPptShapesText([
    { text: { paragraphs: [{ runs: [{ text: 'Título ' }, { text: 'principal' }] }] } },
    { children: [{ text: { paragraphs: [{ runs: [{ text: 'Dentro de grupo' }] }] } }] },
  ]);
  assert.equal(text, 'Título principal\nDentro de grupo');

  // 3. sanitizeSvgElementTree bloquea script/onload/javascript:/data:svg y conserva foreignObject + img png + link https seguro
  function makeNode(tag, attrs = {}, children = []) {
    const attrMap = new Map(Object.entries(attrs));
    const n = {
      nodeType: 1,
      tagName: tag,
      localName: tag,
      parentNode: null,
      children: [],
      get attributes() {
        return Array.from(attrMap.entries()).map(([name, value]) => ({ name, value }));
      },
      removeAttribute(k) { attrMap.delete(k); },
      setAttribute(k, v) { attrMap.set(k, String(v)); },
      getAttribute(k) { return attrMap.get(k); },
      removeChild(ch) {
        const idx = this.children.indexOf(ch);
        if (idx >= 0) { this.children.splice(idx, 1); ch.parentNode = null; }
      },
      querySelectorAll() {
        const out = [];
        for (const c of this.children) { out.push(c, ...c.querySelectorAll()); }
        return out;
      },
    };
    for (const c of children) { c.parentNode = n; n.children.push(c); }
    return n;
  }
  const scriptNode = makeNode('script', {});
  const foNode = makeNode('foreignObject', { onload: 'evil()' }, [
    makeNode('a', { href: 'javascript:alert(1)' }),
    makeNode('a', { href: 'data:image/svg+xml;base64,PHN2Zz4=' }),
    makeNode('a', { href: 'https://example.com' }),
  ]);
  const svgMetafileImg = makeNode('image', { href: 'data:image/svg+xml;base64,PHN2Zz4=' });
  const badHtmlImg = makeNode('image', { href: 'data:text/html;base64,PGh0bWw+' });
  const goodImg = makeNode('image', { href: 'data:image/png;base64,AAAA' });
  const svgRoot = makeNode('svg', { onclick: 'x()' }, [scriptNode, foNode, svgMetafileImg, badHtmlImg, goodImg]);
  OR.sanitizeSvgElementTree(svgRoot);
  assert.equal(svgRoot.getAttribute('onclick'), undefined);
  assert.ok(!svgRoot.children.includes(scriptNode), 'debe eliminar <script>');
  assert.ok(svgRoot.children.includes(foNode), 'debe conservar <foreignObject>');
  assert.equal(foNode.getAttribute('onload'), undefined, 'debe eliminar onload');
  assert.equal(foNode.children[0].getAttribute('href'), undefined, 'debe bloquear javascript:');
  assert.equal(foNode.children[1].getAttribute('href'), undefined, 'debe bloquear data:image/svg+xml en enlaces <a>');
  assert.equal(foNode.children[2].getAttribute('href'), 'https://example.com');
  assert.equal(foNode.children[2].getAttribute('rel'), 'noopener noreferrer');
  assert.equal(svgMetafileImg.getAttribute('href'), 'data:image/svg+xml;base64,PHN2Zz4=', 'debe permitir SVG data URI aislado en <image> (WMF/EMF/PICT)');
  assert.equal(badHtmlImg.getAttribute('href'), undefined, 'debe bloquear data:text/html en <image>');
  assert.equal(goodImg.getAttribute('href'), 'data:image/png;base64,AAAA');

  // 4. Parseo real MS-PPT + render SVG con vendor/ppt-legacy.min.js
  function rec(type, payload, ver = 0, inst = 0) {
    const hdr = Buffer.alloc(8);
    hdr.writeUInt16LE((ver & 0xF) | ((inst & 0xFFF) << 4), 0);
    hdr.writeUInt16LE(type, 2);
    hdr.writeUInt32LE(payload.length, 4);
    return Buffer.concat([hdr, payload]);
  }
  const cont = (type, kids, inst = 0) => rec(type, Buffer.concat(kids), 0xF, inst);
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0, 0); return b; };
  const makeSlide = (spid, text) => {
    const atom = Buffer.alloc(24, 0); atom.writeUInt16LE(3, 20);
    const hdr = rec(3999, u32(0), 0, 0);
    const chars = rec(4000, Buffer.from(text, 'utf16le'), 0, 0);
    const fsp = rec(0xF00A, Buffer.concat([u32(spid), u32(0xA00)]), 2, 1);
    const anchor = Buffer.alloc(8); anchor.writeInt16LE(40 * 6, 0); anchor.writeInt16LE(40 * 6, 2); anchor.writeInt16LE(200 * 6, 4); anchor.writeInt16LE(600 * 6, 6);
    const sp = cont(0xF004, [fsp, rec(0xF010, anchor, 0, 0), cont(0xF00D, [hdr, chars])]);
    const spgr = cont(0xF003, [cont(0xF004, [rec(0xF009, Buffer.alloc(16), 1, 0), rec(0xF00A, Buffer.concat([u32(spid - 1), u32(5)]), 2, 1)]), sp]);
    return cont(1006, [rec(1007, atom, 2, 0), cont(1036, [cont(0xF002, [rec(0xF008, Buffer.concat([u32(2), u32(spid)]), 0, 1), spgr])])]);
  };
  const docAtom = Buffer.alloc(40, 0);
  docAtom.writeInt32LE(960 * 6, 0); docAtom.writeInt32LE(540 * 6, 4);
  docAtom.writeInt32LE(540 * 6, 8); docAtom.writeInt32LE(720 * 6, 12);
  docAtom.writeUInt16LE(1, 32);
  const spa = (pid, sid) => { const b = Buffer.alloc(20, 0); b.writeUInt32LE(pid, 0); b.writeUInt32LE(sid, 12); return rec(1011, b, 0, 0); };
  const docC = cont(1000, [rec(1001, docAtom, 1, 0), cont(4080, [spa(2, 256), spa(3, 257)], 0), rec(1002, Buffer.alloc(0))]);
  const s1 = makeSlide(1025, 'Hola Diapositiva Uno');
  const s2 = makeSlide(2025, 'Hola Diapositiva Dos');
  const objs = [docC, s1, s2];
  const offs = []; let pos = 0; for (const o of objs) { offs.push(pos); pos += o.length; }
  const pdOff = pos;
  const pd = rec(6002, Buffer.concat([u32(1 | (objs.length << 20)), ...offs.map(u32)]));
  const ueOff = pdOff + pd.length;
  const ueData = Buffer.alloc(32, 0);
  ueData.writeUInt32LE(257, 0); ueData.writeUInt32LE(pdOff, 12); ueData.writeUInt32LE(1, 16); ueData.writeUInt32LE(4, 20);
  const pptDocRaw = Buffer.concat([...objs, pd, rec(4085, ueData)]);
  const pptDoc = Buffer.concat([pptDocRaw, Buffer.alloc(Math.max(0, 4096 - pptDocRaw.length))]);
  const cuData = Buffer.alloc(20, 0); cuData.writeUInt32LE(20, 0); cuData.writeUInt32LE(0xE391C05F, 4); cuData.writeUInt32LE(ueOff, 8);
  const cuRaw = rec(4086, cuData);
  const cu = Buffer.concat([cuRaw, Buffer.alloc(Math.max(0, 4096 - cuRaw.length))]);
  const sect = 512, FREE = 0xFFFFFFFF, EOC = 0xFFFFFFFE, FATSECT = 0xFFFFFFFD;
  const s1S = Math.ceil(pptDoc.length / sect), s2S = Math.ceil(cu.length / sect);
  const fat = [];
  for (let i = 0; i < s1S; i++) fat.push(i + 1 < s1S ? i + 1 : EOC);
  const cuStart = s1S;
  for (let i = 0; i < s2S; i++) fat.push(i + 1 < s2S ? cuStart + i + 1 : EOC);
  const dirStart = cuStart + s2S; fat.push(EOC);
  const fatStart = dirStart + 1; fat.push(FATSECT);
  while (fat.length < 128) fat.push(FREE);
  const hdr = Buffer.alloc(512, 0);
  Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]).copy(hdr, 0);
  hdr.writeUInt16LE(0x3E, 24); hdr.writeUInt16LE(3, 26); hdr.writeUInt16LE(0xFFFE, 28);
  hdr.writeUInt16LE(9, 30); hdr.writeUInt16LE(6, 32); hdr.writeUInt32LE(1, 44);
  hdr.writeUInt32LE(dirStart, 48); hdr.writeUInt32LE(4096, 56);
  hdr.writeUInt32LE(EOC, 60); hdr.writeUInt32LE(EOC, 68);
  for (let i = 0; i < 109; i++) hdr.writeUInt32LE(i === 0 ? fatStart : FREE, 76 + i * 4);
  const dir = Buffer.alloc(512, 0);
  const wEnt = (i, name, typ, l, r, ch, st, sz) => {
    const o = i * 128, nb = Buffer.from(name + '\0', 'utf16le');
    nb.copy(dir, o); dir.writeUInt16LE(nb.length, o + 64); dir.writeUInt8(typ, o + 66); dir.writeUInt8(1, o + 67);
    dir.writeUInt32LE(l, o + 68); dir.writeUInt32LE(r, o + 72); dir.writeUInt32LE(ch, o + 76);
    dir.writeUInt32LE(st, o + 116); dir.writeUInt32LE(sz, o + 120);
  };
  wEnt(0, 'Root Entry', 5, FREE, FREE, 1, EOC, 0);
  wEnt(1, 'PowerPoint Document', 2, 2, FREE, FREE, 0, pptDoc.length);
  wEnt(2, 'Current User', 2, FREE, FREE, FREE, cuStart, cu.length);
  const fatBuf = Buffer.alloc(512); fat.forEach((v, i) => fatBuf.writeUInt32LE(v, i * 4));
  const cfb = Buffer.concat([hdr, pptDoc, cu, dir, fatBuf]);
  const bundleSrc = fs.readFileSync(path.join(REPO, 'ui/app/frontend/vendor/ppt-legacy.min.js'), 'utf8');
  const sb = { TextDecoder, TextEncoder, DataView, Uint8Array, Uint16Array, Uint32Array, Int16Array, Int32Array, ArrayBuffer, Map, Set, Math, Number, String, Array, Object, Error, RegExp, Date, console, performance, btoa, atob };
  sb.globalThis = sb;
  vm.runInNewContext(bundleSrc, sb);
  const parsed = sb.Click2ReadPptLegacy.parsePpt(new Uint8Array(cfb));
  assert.equal(parsed.slides.length, 2);
  const svg1 = sb.Click2ReadPptLegacy.renderSlide(parsed, 0, { mediaControls: false });
  assert.ok(svg1.html.includes('<svg') && svg1.html.includes('pptjs-slide') && svg1.html.includes('Hola Diapositiva Uno'));
});
