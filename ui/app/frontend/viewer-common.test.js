'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const VC = require('./viewer-common.js');
const JSZip = require('./vendor/jszip.min.js');

const REPO = path.resolve(__dirname, '../../..');

function makeMemoryStorage(failOnWriteCount) {
  const map = new Map();
  let writes = 0;
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      writes += 1;
      if (failOnWriteCount && writes === failOnWriteCount) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(String(k), String(v));
    },
    removeItem(k) { map.delete(String(k)); },
    keys() { return Array.from(map.keys()); },
    size() { return map.size; }
  };
}

test('ViewerState save/load/remove y límite LRU de 200 entradas', () => {
  const store = makeMemoryStorage();
  const vs = VC.createViewerState({ storage: store, maxEntries: 200, indexKey: 'test_idx' });

  vs.save('doc_a', { slideIndex: 4, fitMode: 'fit-width' });
  assert.deepEqual(vs.load('doc_a', null), { slideIndex: 4, fitMode: 'fit-width' });
  assert.deepEqual(vs.load('missing', { slideIndex: 0 }), { slideIndex: 0 });

  for (let i = 0; i < 210; i++) {
    vs.save('click2read_pptx_state_' + i, { slideIndex: i });
  }
  const idx = JSON.parse(store.getItem('test_idx'));
  assert.ok(idx.length <= 200, 'índice LRU debe mantenerse <= 200, got ' + idx.length);
  assert.equal(vs.load('doc_a', null), null, 'entrada más antigua debe ser desalojada');
  assert.deepEqual(vs.load('click2read_pptx_state_209', null), { slideIndex: 209 });

  vs.remove('click2read_pptx_state_209');
  assert.equal(vs.load('click2read_pptx_state_209', null), null);
});

test('ViewerState maneja QuotaExceededError desalojando entradas viejas sin romper', () => {
  const store = makeMemoryStorage(12);
  const vs = VC.createViewerState({ storage: store, maxEntries: 20, indexKey: 'quota_idx' });
  for (let i = 0; i < 5; i++) {
    vs.save('k' + i, { slideIndex: i });
  }
  const ok = vs.save('k_big', { slideIndex: 99 });
  assert.equal(ok, true);
  assert.deepEqual(vs.load('k_big', null), { slideIndex: 99 });
});

test('computeSlideRenderPlan respeta aspecto 16:9, 4:3, portrait y topes HiDPI', () => {
  // 16:9 fit-screen en desktop
  const p169 = VC.computeSlideRenderPlan({ cx: 12192000, cy: 6858000 }, 1200, 800, 'fit-screen', 100, 2, false);
  assert.ok(Math.abs(p169.aspectRatio - (16 / 9)) < 0.01);
  assert.equal(p169.cssWidth, 1200);
  assert.equal(p169.cssHeight, 675);
  assert.equal(p169.renderWidth, 2400);
  assert.equal(p169.renderHeight, 1350);

  // 4:3 fit-screen limitado por altura
  const p43 = VC.computeSlideRenderPlan({ cx: 9144000, cy: 6858000 }, 1200, 600, 'fit-screen', 100, 1, false);
  assert.ok(Math.abs(p43.aspectRatio - (4 / 3)) < 0.01);
  assert.equal(p43.cssHeight, 600);
  assert.equal(p43.cssWidth, 800);

  // Portrait 9:16
  const pPort = VC.computeSlideRenderPlan({ cx: 6858000, cy: 12192000 }, 800, 800, 'fit-screen', 100, 1, false);
  assert.ok(Math.abs(pPort.aspectRatio - (9 / 16)) < 0.01);
  assert.equal(pPort.cssHeight, 800);
  assert.equal(pPort.cssWidth, 450);

  // fit-width con zoom 200% y tope móvil 2048 px
  const pMob = VC.computeSlideRenderPlan({ cx: 12192000, cy: 6858000 }, 800, 500, 'fit-width', 200, 3, true);
  assert.equal(pMob.cssWidth, 1600);
  assert.ok(Math.max(pMob.renderWidth, pMob.renderHeight) <= 2048, 'tope móvil excedido: ' + pMob.renderWidth);

  // Desktop tope 3200 px
  const pDesk = VC.computeSlideRenderPlan({ cx: 12192000, cy: 6858000 }, 1400, 900, 'fit-width', 300, 2, false);
  assert.ok(Math.max(pDesk.renderWidth, pDesk.renderHeight) <= 3200, 'tope desktop excedido: ' + pDesk.renderWidth);

  // Fallback ante dimensiones inválidas
  const pBad = VC.computeSlideRenderPlan({ cx: 0, cy: -1 }, 800, 600, 'fit-screen', 0, 1, false);
  assert.ok(Math.abs(pBad.aspectRatio - (16 / 9)) < 0.01);
  assert.equal(pBad.effectiveZoomPct, 100);
});

test('extractPptxNotesFromZip extrae notas reales con entidades XML y omite placeholders', async () => {
  const zip = new JSZip();
  zip.file('ppt/slides/slide1.xml', '<p:sld/>');
  zip.file('ppt/slides/slide2.xml', '<p:sld/>');
  zip.file('ppt/slides/slide3.xml', '<p:sld/>');
  zip.file(
    'ppt/slides/_rels/slide1.xml.rels',
    '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>'
  );
  zip.file(
    'ppt/notesSlides/notesSlide1.xml',
    '<p:notes><p:cSld><p:spTree>' +
      '<p:sp><p:nvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Miniatura</a:t></a:r></a:p></p:txBody></p:sp>' +
      '<p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Nota 1 &amp; detalle</a:t></a:r></a:p><a:p><a:r><a:t>Segunda línea</a:t></a:r></a:p></p:txBody></p:sp>' +
      '<p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>1</a:t></a:r></a:p></p:txBody></p:sp>' +
    '</p:spTree></p:cSld></p:notes>'
  );
  zip.file(
    'ppt/slides/_rels/slide3.xml.rels',
    '<Relationships><Relationship Id="rId2" Target="../notesSlides/notesSlide3.xml"/></Relationships>'
  );
  zip.file(
    'ppt/notesSlides/notesSlide3.xml',
    '<p:notes><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Nota final</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>'
  );

  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  const notes = await VC.extractPptxNotesFromZip(JSZip, buf);
  assert.deepEqual(notes, ['Nota 1 & detalle\nSegunda línea', '', 'Nota final']);

  // Buffer corrupto devuelve [] sin lanzar excepción
  const bad = await VC.extractPptxNotesFromZip(JSZip, Buffer.from('corrupto'));
  assert.deepEqual(bad, []);
});

test('regresión estructural: viewer.html Android y visor PPTX en viewers-docs.js', () => {
  const viewerHtml = fs.readFileSync(path.join(REPO, 'mobile/www/viewer.html'), 'utf8');
  assert.ok(viewerHtml.includes("cfg.tokenHeader || 'X-Click2Read-Token'"), 'viewer.html debe respetar tokenHeader X-Click2Read-Token');
  assert.ok(!/X-(?:Sui|Fisch)/i.test(viewerHtml), 'viewer.html no debe usar headers heredados');
  assert.ok(viewerHtml.includes("'click2read-viewer-swipe'"), 'viewer.html debe escuchar el evento real click2read-viewer-swipe');
  assert.ok(!/(?:sui|fisch)[^\s'"]*-viewer-swipe/i.test(viewerHtml), 'viewer.html no debe escuchar el evento obsoleto');
  assert.ok(viewerHtml.includes('./shared/viewer-common.js'), 'viewer.html debe cargar ./shared/viewer-common.js');

  const docsSrc = fs.readFileSync(path.join(REPO, 'ui/app/frontend/viewers-docs.js'), 'utf8');
  for (const token of [
    'getSlideDimensions',
    'generateSlideThumbnail',
    'extractPptxNotesFromZip',
    'createPresentationController',
    'showFallbackNotice',
    'computeSlideRenderPlan',
    'ViewerState'
  ]) {
    assert.ok(docsSrc.includes(token), 'viewers-docs.js PPTX debe integrar ' + token);
  }
  assert.ok(!docsSrc.includes("'office-wasm'"), 'viewers-docs.js no debe exponer office-wasm opt-in');
  assert.ok(!/catch\s*\(_\)\s*\{\s*if\s*\(!closed\)\s*await\s*openSurgicalGoMode\(false\);\s*\}/.test(docsSrc), 'PPTX no debe degradar silenciosamente a Go');
});
