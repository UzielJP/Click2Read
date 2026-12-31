/* Cargador perezoso (lazy-loader) 100 % offline para librerías JS/WASM vendoreadas.
 * Cero CDN: solo carga cada librería desde /vendor/ (PC) o /shared/vendor/ (Android)
 * cuando el usuario abre un archivo del formato correspondiente.
 */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }


  // Polyfill para WebViews de Android 10–13 donde Promise.withResolvers aún no existe.
  if (typeof Promise.withResolvers !== 'function') {
    Promise.withResolvers = function () {
      let resolve, reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };
  }

  const inflight = Object.create(null);
  let pdfBlobWorkerUrl = '';
  let archiveBlobWorkerUrl = '';

  function vendorBase() {
    if (typeof global.__FIDER_VENDOR_BASE__ === 'string' && global.__FIDER_VENDOR_BASE__) {
      return global.__FIDER_VENDOR_BASE__.replace(/\/+$/, '') + '/';
    }
    if (global.__FIDER_ENGINE__ && global.__FIDER_ENGINE__.platform === 'android') {
      return '/shared/vendor/';
    }
    return '/vendor/';
  }

  function liveVendorBase() {
    if (global.__FIDER_ENGINE__ && global.__FIDER_ENGINE__.platform === 'android' && global.__FIDER_ENGINE__.baseURL) {
      return String(global.__FIDER_ENGINE__.baseURL).replace(/\/+$/, '') + '/shared/vendor/';
    }
    return vendorBase();
  }

  function isCrossOriginVendor() {
    try {
      const targetOrigin = new URL(liveVendorBase(), global.location.href).origin;
      return targetOrigin !== global.location.origin;
    } catch (_) {
      return false;
    }
  }

  function loadScriptOnce(fileName) {
    const src = vendorBase() + fileName;
    if (inflight[src]) return inflight[src];
    inflight[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        delete inflight[src];
        reject(new Error(uiText('No se pudo cargar el módulo local ') + fileName));
      };
      document.head.appendChild(s);
    });
    return inflight[src];
  }

  async function loadPDFJS() {
    if (!global.pdfjsLib) {
      await loadScriptOnce('pdf.min.js');
    }
    const lib = global.pdfjsLib;
    if (!lib) throw new Error(uiText('PDF.js no se inicializó correctamente.'));
    if (lib.GlobalWorkerOptions) {
      if (isCrossOriginVendor()) {
        if (!pdfBlobWorkerUrl) {
          const workerUrl = liveVendorBase() + 'pdf.worker.min.js';
          pdfBlobWorkerUrl = URL.createObjectURL(
            new Blob(['importScripts(' + JSON.stringify(workerUrl) + ');'], { type: 'application/javascript' })
          );
        }
        lib.GlobalWorkerOptions.workerSrc = pdfBlobWorkerUrl;
      } else {
        lib.GlobalWorkerOptions.workerSrc = vendorBase() + 'pdf.worker.min.js';
      }
    }
    return lib;
  }

  async function loadPDFLib() {
    if (!global.PDFLib) {
      await loadScriptOnce('pdf-lib.min.js');
    }
    if (!global.PDFLib || !global.PDFLib.PDFDocument) {
      throw new Error(uiText('pdf-lib no se inicializó correctamente.'));
    }
    return global.PDFLib;
  }

  async function loadJSZip() {
    if (!global.JSZip) {
      await loadScriptOnce('jszip.min.js');
    }
    if (!global.JSZip) {
      throw new Error(uiText('JSZip no se inicializó correctamente.'));
    }
    return global.JSZip;
  }

  async function loadDocxPreview() {
    await loadJSZip();
    if (!global.docx) {
      await loadScriptOnce('docx-preview.min.js');
    }
    if (!global.docx || typeof global.docx.renderAsync !== 'function') {
      throw new Error(uiText('docx-preview no se inicializó correctamente.'));
    }
    return global.docx;
  }

  async function loadSheetJS() {
    if (!global.XLSX) {
      await loadScriptOnce('xlsx.full.min.js');
    }
    if (!global.XLSX || typeof global.XLSX.read !== 'function') {
      throw new Error(uiText('SheetJS no se inicializó correctamente.'));
    }
    return global.XLSX;
  }

  async function loadPptxViewJS() {
    await loadJSZip();
    if (!global.Chart) {
      await loadScriptOnce('chart.umd.min.js');
    }
    if (!global.PptxViewJS) {
      await loadScriptOnce('PptxViewJS.min.js');
    }
    if (!global.PptxViewJS || typeof global.PptxViewJS.PPTXViewer !== 'function') {
      throw new Error(uiText('PptxViewJS no se inicializó correctamente.'));
    }
    return global.PptxViewJS;
  }

  async function loadEpubJS() {
    await loadJSZip();
    if (typeof global.ePub !== 'function') {
      await loadScriptOnce('epub.min.js');
    }
    if (typeof global.ePub !== 'function') {
      throw new Error(uiText('epub.js no se inicializó correctamente.'));
    }
    return global.ePub;
  }

  function requireFullViewer(name) {
    if (global.document?.documentElement?.dataset?.fdroid === 'true') {
      const message = global.FiderLanguage?.language === 'en'
        ? 'This viewer is unavailable in the F-Droid build.'
        : 'Este visor no está disponible en la edición de F-Droid.';
      throw new Error(name + ' · ' + message);
    }
  }

  let archivePromise = null;
  async function loadLibArchive() {
    requireFullViewer('libarchive');
    if (archivePromise) return archivePromise;
    archivePromise = (async () => {
      const modUrl = vendorBase() + 'libarchive.js';
      const mod = await import(modUrl);
      if (!mod || !mod.Archive) {
        throw new Error('libarchive.js no expuso Archive.');
      }
      if (isCrossOriginVendor()) {
        mod.Archive.init({
          getWorker: () => {
            if (!archiveBlobWorkerUrl) {
              const workerUrl = liveVendorBase() + 'worker-bundle.js';
              archiveBlobWorkerUrl = URL.createObjectURL(
                new Blob(['import ' + JSON.stringify(workerUrl) + ';'], { type: 'application/javascript' })
              );
            }
            return new Worker(archiveBlobWorkerUrl, { type: 'module' });
          }
        });
      } else {
        mod.Archive.init({ workerUrl: vendorBase() + 'worker-bundle.js' });
      }
      return mod;
    })().catch((err) => {
      archivePromise = null;
      throw err;
    });
    return archivePromise;
  }

  let threePromise = null;
  async function loadThreeJS() {
    if (threePromise) return threePromise;
    threePromise = (async () => {
      if (!global.THREE) {
        await loadScriptOnce('three.min.js');
      }
      if (!global.THREE) {
        throw new Error(uiText('Three.js no se inicializó correctamente.'));
      }
      await Promise.all([
        global.THREE.OrbitControls ? Promise.resolve() : loadScriptOnce('three-orbit-controls.js'),
        global.THREE.GLTFLoader ? Promise.resolve() : loadScriptOnce('three-gltf-loader.js'),
        global.THREE.STLLoader ? Promise.resolve() : loadScriptOnce('three-stl-loader.js'),
        global.THREE.OBJLoader ? Promise.resolve() : loadScriptOnce('three-obj-loader.js')
      ]);
      return global.THREE;
    })().catch((err) => {
      threePromise = null;
      throw err;
    });
    return threePromise;
  }

  async function loadHeic2Any() {
    requireFullViewer('HEIC');
    if (typeof global.heic2any !== 'function') {
      await loadScriptOnce('heic2any.min.js');
    }
    if (typeof global.heic2any !== 'function') {
      throw new Error(uiText('heic2any no se inicializó correctamente.'));
    }
    return global.heic2any;
  }

  async function loadUTIF() {
    if (!global.pako) {
      await loadScriptOnce('pako_inflate.min.js');
    }
    if (!global.UTIF) {
      await loadScriptOnce('utif.js');
    }
    if (!global.UTIF || typeof global.UTIF.decode !== 'function') {
      throw new Error(uiText('UTIF no se inicializó correctamente.'));
    }
    return global.UTIF;
  }

  async function loadAgPsd() {
    if (!global.agPsd) {
      await loadScriptOnce('ag-psd.bundle.js');
    }
    if (!global.agPsd || typeof global.agPsd.readPsd !== 'function') {
      throw new Error(uiText('ag-psd no se inicializó correctamente.'));
    }
    return global.agPsd;
  }

  let sqlPromise = null;
  async function loadSQLJS() {
    requireFullViewer('SQLite');
    if (sqlPromise) return sqlPromise;
    sqlPromise = (async () => {
      if (typeof global.initSqlJs !== 'function') {
        await loadScriptOnce('sql-wasm.js');
      }
      if (typeof global.initSqlJs !== 'function') {
        throw new Error(uiText('sql.js no se inicializó correctamente.'));
      }
      const wasmURL = vendorBase() + 'sql-wasm.wasm';
      return global.initSqlJs({ locateFile: () => wasmURL });
    })().catch((err) => {
      sqlPromise = null;
      throw err;
    });
    return sqlPromise;
  }

  let officeFontsLoaded = false;
  function ensureOfficeMetricFonts() {
    if (officeFontsLoaded || typeof document === 'undefined') return;
    officeFontsLoaded = true;
    const href = vendorBase() + 'office-fonts.css';
    if (document.querySelector('link[data-c2r-office-fonts="1"]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute('data-c2r-office-fonts', '1');
    document.head.appendChild(link);
  }

  async function loadPptxRenderer() {
    ensureOfficeMetricFonts();
    if (!global.FiderPptxRenderer) {
      await loadScriptOnce('pptx-renderer.min.js');
    }
    if (!global.FiderPptxRenderer || typeof global.FiderPptxRenderer.PptxViewer !== 'function') {
      throw new Error(uiText('@aiden0z/pptx-renderer no se inicializó correctamente.'));
    }
    return global.FiderPptxRenderer;
  }

  async function loadPptLegacy() {
    ensureOfficeMetricFonts();
    if (!global.FiderPptLegacy) {
      await loadScriptOnce('ppt-legacy.min.js');
    }
    if (!global.FiderPptLegacy || typeof global.FiderPptLegacy.parsePpt !== 'function' || typeof global.FiderPptLegacy.renderSlide !== 'function') {
      throw new Error(uiText('@file-viewer/ppt no se inicializó correctamente.'));
    }
    return global.FiderPptLegacy;
  }

  async function loadOfficeKitXlsx() {
    if (!global.FiderOfficeKitXlsx) {
      await loadScriptOnce('office-kit-xlsx.min.js');
    }
    if (!global.FiderOfficeKitXlsx || typeof global.FiderOfficeKitXlsx.loadWorkbook !== 'function') {
      throw new Error(uiText('@office-kit/xlsx no se inicializó correctamente.'));
    }
    return global.FiderOfficeKitXlsx;
  }

  async function loadMermaid() {
    if (!global.mermaid) {
      await loadScriptOnce('mermaid.min.js');
    }
    if (!global.mermaid || typeof global.mermaid.render !== 'function') {
      throw new Error(uiText('Mermaid no se inicializó correctamente.'));
    }
    return global.mermaid;
  }

  async function loadRough() {
    if (!global.rough) {
      await loadScriptOnce('rough.min.js');
    }
    return global.rough || null;
  }

  global.FiderVendor = {
    vendorBase,
    ensureOfficeMetricFonts,
    loadPDFJS,
    loadPDFLib,
    loadJSZip,
    loadDocxPreview,
    loadSheetJS,
    loadOfficeKitXlsx,
    loadPptxViewJS,
    loadPptxRenderer,
    loadPptLegacy,
    loadEpubJS,
    loadLibArchive,
    loadThreeJS,
    loadHeic2Any,
    loadUTIF,
    loadAgPsd,
    loadSQLJS,
    loadMermaid,
    loadRough
  };
})(window);
