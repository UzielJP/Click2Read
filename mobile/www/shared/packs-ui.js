'use strict';
/* Fachada del Centro de Packs y Suites Offline (Click2Read).
 * Arquitectura modular:
 * - packs/packs-client.js  (catálogo, helpers WAV/Excalidraw/SVG, cliente HTTP, Yjs relay, assets)
 * - packs/packs-center.js  (Centro de Packs, lanzador overlay, sync SendTo y carga perezosa)
 * - packs/suite-*.js       (8 suites independientes cargadas bajo demanda al abrirlas)
 */
(function (global) {
  'use strict';

  const isNode = typeof require === 'function' && typeof module === 'object' && module.exports;
  let baseDirUrl = '/packs/';
  if (!isNode && global.document && global.document.currentScript && global.document.currentScript.src) {
    baseDirUrl = global.document.currentScript.src.replace(/[^/?#]+(?:[?#].*)?$/, '') + 'packs/';
  }

  const clientCtx = isNode ? require('./packs/packs-client.js') : global.__Click2ReadPacksClient;
  const centerFactory = isNode ? require('./packs/packs-center.js') : global.__Click2ReadPacksCenterFactory;
  if (!clientCtx || typeof centerFactory !== 'function') {
    throw new Error('Click2ReadPacksUI: faltan packs/packs-client.js o packs/packs-center.js');
  }
  const center = centerFactory(clientCtx, baseDirUrl);

  function initBrowserSync() {
    if (typeof global.fetch !== 'function') return;
    const hasSession = Boolean((global.__CLICK2READ_ENGINE__ && global.__CLICK2READ_ENGINE__.baseURL) || global.__CLICK2READ_UI_TOKEN__);
    if (!hasSession) return;
    const client = clientCtx.createPacksClient();
    client.fetchCatalog().catch(() => {});
  }

  const Click2ReadPacksUI = {
    OFFICIAL_PACKS: clientCtx.OFFICIAL_PACKS,
    PACK_RUNTIME_ASSETS: clientCtx.PACK_RUNTIME_ASSETS,
    PACK_UX_META: clientCtx.PACK_UX_META,
    FFMPEG_OPERATIONS: clientCtx.FFMPEG_OPERATIONS,
    checkEnvironmentCompatibility: clientCtx.checkEnvironmentCompatibility,
    buildConfirmInstallMessage: clientCtx.buildConfirmInstallMessage,
    buildConfirmEnableAndOpenMessage: clientCtx.buildConfirmEnableAndOpenMessage,
    packRamEstimateMb: clientCtx.packRamEstimateMb,
    statusBadgeFor: center.statusBadgeFor,
    createPacksClient: clientCtx.createPacksClient,
    buildFFmpegRunPayload: clientCtx.buildFFmpegRunPayload,
    buildFFmpegWasmArgs: clientCtx.buildFFmpegWasmArgs,
    encodeWavFromPCM: clientCtx.encodeWavFromPCM,
    sliceAudioBufferToWav: clientCtx.sliceAudioBufferToWav,
    exportExcalidrawJSON: clientCtx.exportExcalidrawJSON,
    parseExcalidrawJSON: clientCtx.parseExcalidrawJSON,
    renderSketchElementsToSVG: clientCtx.renderSketchElementsToSVG,
    buildCleanExportedSiteHtml: clientCtx.buildCleanExportedSiteHtml,
    YjsRelayClient: clientCtx.YjsRelayClient,
    createYjsCollabSession: clientCtx.createYjsCollabSession,
    renderPackCenter: center.renderPackCenter,
    openSuite: center.openSuite,
    openSuiteOverlay: center.openSuiteOverlay,
    destroySuite: clientCtx.destroySuite,
    destroyAllSuites: clientCtx.destroyAllSuites,
    syncSendToTargets: center.syncSendToTargets,
    loadSuiteModule: center.loadSuiteModule,
    bytesToBase64: clientCtx.bytesToBase64,
    base64ToBytes: clientCtx.base64ToBytes
  };

  if (global.Click2Read && typeof global.Click2Read.register === 'function') {
    global.Click2Read.register('packs', Click2ReadPacksUI, ['Click2ReadPacksUI']);
  } else {
    global.Click2ReadPacksUI = Click2ReadPacksUI;
  }

  if (isNode) {
    module.exports = Click2ReadPacksUI;
  } else if (typeof global.document !== 'undefined') {
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', initBrowserSync);
    } else {
      setTimeout(initBrowserSync, 50);
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
