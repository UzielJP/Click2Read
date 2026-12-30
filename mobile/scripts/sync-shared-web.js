#!/usr/bin/env node
'use strict';
// Copia (o verifica con --check) los módulos compartidos y las librerías vendoreadas
// offline desde ui/app/frontend hacia mobile/www/shared para garantizar un único
// motor de visualización en PC y móvil (cero CDN).
const fs = require('fs');
const path = require('path');

const SHARED_FILES = [
  'storage-keys.js',
  'ui-kit.js',
  'tokens.css',
  'viewers.css',
  'formats-generated.js',
  'explorer-core.js',
  'file-adapter.js',
  'file-adapter-contract.js',
  'vendor-loader.js',
  'viewer-common.js',
  'office/zip-guard.js',
  'office/office-readers.js',
  'office/unified-viewer.js',
  'viewers.js',
  'viewers-pdf.js',
  'viewers-media.js',
  'viewers-docs.js',
  'viewers-extra.js',
  'share-live.js',
  'tools/tool-common.js',
  'tools/tool-batch-rename.js',
  'tools/tool-duplicates.js',
  'tools/tool-crypto.js',
  'tools/tool-redact.js',
  'tools/tool-subtitles.js',
  'tools/tool-recorder.js',
  'tools/tool-tags.js',
  'tools/tool-devtools.js',
  'tools-suite.js',
  'packs/packs-client.js',
  'packs/packs-center.js',
  'packs/suite-ocr.js',
  'packs/suite-media.js',
  'packs/suite-audio.js',
  'packs/suite-code.js',
  'packs/suite-diagram.js',
  'packs/suite-collab.js',
  'packs/suite-office.js',
  'packs-ui.js',
  'icons.js'
];

const VENDOR_FILES = [
  'vendor/MANIFEST.json',
  'vendor/pdf.min.js',
  'vendor/pdf.worker.min.js',
  'vendor/jszip.min.js',
  'vendor/docx-preview.min.js',
  'vendor/xlsx.full.min.js',
  'vendor/sql-wasm.js',
  'vendor/sql-wasm.wasm',
  'vendor/chart.umd.min.js',
  'vendor/PptxViewJS.min.js',
  'vendor/libarchive.js',
  'vendor/worker-bundle.js',
  'vendor/libarchive.wasm',
  'vendor/pdf-lib.min.js',
  'vendor/epub.min.js',
  'vendor/three.min.js',
  'vendor/three-orbit-controls.js',
  'vendor/three-gltf-loader.js',
  'vendor/three-stl-loader.js',
  'vendor/three-obj-loader.js',
  'vendor/heic2any.min.js',
  'vendor/pako_inflate.min.js',
  'vendor/utif.js',
  'vendor/ag-psd.bundle.js',
  'vendor/pptx-renderer.min.js',
  'vendor/ppt-legacy.min.js',
  'vendor/office-fonts.css',
  'vendor/fonts/carlito-latin-400-normal.woff2',
  'vendor/fonts/carlito-latin-700-normal.woff2',
  'vendor/fonts/carlito-latin-400-italic.woff2',
  'vendor/fonts/carlito-latin-700-italic.woff2',
  'vendor/fonts/arimo-latin-400-normal.woff2',
  'vendor/fonts/arimo-latin-700-normal.woff2',
  'vendor/fonts/arimo-latin-400-italic.woff2',
  'vendor/fonts/arimo-latin-700-italic.woff2',
  'vendor/fonts/caladea-latin-400-normal.woff2',
  'vendor/fonts/caladea-latin-700-normal.woff2',
  'vendor/office-kit-xlsx.min.js'
];

const ALL_FILES = SHARED_FILES.concat(VENDOR_FILES);
const checkOnly = process.argv.includes('--check');
const srcDir = path.resolve(__dirname, '../../ui/app/frontend');
const dstDir = path.resolve(__dirname, '../www/shared');

if (!checkOnly) {
  fs.mkdirSync(path.join(dstDir, 'vendor'), { recursive: true });
}

function filesEqual(aPath, bPath, isBinary) {
  if (isBinary) {
    return fs.readFileSync(aPath).equals(fs.readFileSync(bPath));
  }
  const a = fs.readFileSync(aPath, 'utf8').replace(/\r\n/g, '\n');
  const b = fs.readFileSync(bPath, 'utf8').replace(/\r\n/g, '\n');
  return a === b;
}

const diffs = [];
for (const file of ALL_FILES) {
  const src = path.join(srcDir, file);
  const dst = path.join(dstDir, file);
  const isBinary = file.endsWith('.wasm') || file.startsWith('vendor/');
  if (!fs.existsSync(src)) {
    console.error('Falta fuente compartida:', src);
    process.exit(1);
  }
  if (checkOnly) {
    if (!fs.existsSync(dst)) {
      diffs.push(file + ' (falta en mobile/www/shared)');
      continue;
    }
    if (!filesEqual(src, dst, isBinary)) {
      diffs.push(file + ' (contenido desincronizado)');
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    console.log('Synced', file, '->', dst);
  }
}

if (checkOnly) {
  if (diffs.length > 0) {
    console.error('mobile/www/shared desincronizado con ui/app/frontend:');
    for (const d of diffs) console.error(' - ' + d);
    console.error('Ejecutá: node mobile/scripts/sync-shared-web.js');
    process.exit(1);
  }
  console.log('mobile/www/shared OK (' + ALL_FILES.length + ' archivos sincronizados)');
}
