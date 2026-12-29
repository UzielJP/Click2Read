'use strict';
/* Cliente, catálogo, helpers puros (WAV, Excalidraw/SVG, FFmpeg), Yjs relay y carga de assets de packs. */
(function (global) {
  'use strict';

const OFFICIAL_PACKS = [
    {
      order: 1,
      id: 'ocr-studio',
      displayName: 'OCR Studio (Tesseract.js)',
      purpose: 'Reconocimiento óptico de texto offline en español e inglés sobre imágenes y PDFs escaneados sin IA ni nube.',
      category: 'ocr',
      pinnedVersion: '5.1.1',
      packages: ['tesseract.js@5.1.1', 'tessdata-spa', 'tessdata-eng'],
      license: 'Apache-2.0',
      attribution: 'Tesseract.js 5.1.1 & Tesseract OCR (spa/eng) — Apache-2.0',
      optional: true,
      bundled: true,
      enabled: false,
      entryFile: 'tesseract.min.js',
      estimatedSizeMb: 13,
      maxInstallerBudgetMb: 20,
      maxAndroidRamMb: 120,
      capabilities: ['ocr-image', 'ocr-pdf', 'lang-spa', 'lang-eng'],
      needsCrossOriginIsolation: false,
      minEngine: '1.0.0',
      warnings: []
    },
    {
      order: 2,
      id: 'media-studio',
      displayName: 'Media Studio (FFmpeg WASM + Híbrido PC)',
      purpose: 'Recorte, extracción de audio, GIF, compresión y conversión multimedia local con ffmpeg.wasm o FFmpeg nativo en PC.',
      category: 'media',
      pinnedVersion: '0.12.10',
      packages: ['@ffmpeg/ffmpeg@0.12.10', '@ffmpeg/core@0.12.6'],
      license: 'MIT AND LGPL-2.1',
      attribution: '@ffmpeg/ffmpeg 0.12.10 (MIT) + FFmpeg WebAssembly core (LGPL-2.1, paquete externo opcional)',
      optional: true,
      bundled: true,
      enabled: false,
      entryFile: 'ffmpeg.min.js',
      estimatedSizeMb: 31,
      maxInstallerBudgetMb: 36,
      maxAndroidRamMb: 256,
      capabilities: ['video-trim', 'extract-audio', 'video-to-gif', 'video-compress', 'media-convert', 'native-pc-ffmpeg'],
      needsCrossOriginIsolation: true,
      nativeBridge: 'ffmpeg',
      minEngine: '1.0.0',
      warnings: [
        'Requiere Cross-Origin Isolation (COOP/COEP) para modo WASM multihilo; en PC usa automáticamente FFmpeg nativo si está instalado.'
      ]
    },
    {
      order: 3,
      id: 'audio-studio',
      displayName: 'Audio Studio (WaveSurfer.js)',
      purpose: 'Visualización de forma de onda, marcadores y recorte preciso de regiones de audio en WAV sin subir archivos.',
      category: 'audio',
      pinnedVersion: '7.8.11',
      packages: ['wavesurfer.js@7.8.11'],
      license: 'BSD-3-Clause',
      attribution: 'wavesurfer.js 7.8.11 — katspaugh and contributors (BSD-3-Clause)',
      optional: true,
      bundled: true,
      enabled: false,
      entryFile: 'wavesurfer.min.js',
      estimatedSizeMb: 1,
      maxInstallerBudgetMb: 4,
      maxAndroidRamMb: 64,
      capabilities: ['audio-waveform', 'region-cut', 'audio-markers', 'wav-export'],
      needsCrossOriginIsolation: false,
      minEngine: '1.0.0',
      warnings: []
    },
    {
      order: 4,
      id: 'code-studio',
      displayName: 'Code Studio (CodeMirror 6)',
      purpose: 'Editor de código con resaltado de sintaxis, búsqueda/reemplazo y vista previa aislada en sandbox.',
      category: 'code',
      pinnedVersion: '6.0.1',
      packages: ['codemirror@6.0.1'],
      license: 'MIT',
      attribution: 'CodeMirror 6 (6.0.1) — Marijn Haverbeke and contributors (MIT)',
      optional: true,
      bundled: true,
      enabled: false,
      entryFile: 'codemirror.bundle.js',
      estimatedSizeMb: 2,
      maxInstallerBudgetMb: 6,
      maxAndroidRamMb: 55,
      capabilities: ['syntax-highlight', 'search-replace', 'code-folding', 'isolated-preview'],
      needsCrossOriginIsolation: false,
      minEngine: '1.0.0',
      warnings: []
    },
    {
      order: 5,
      id: 'diagram-studio',
      displayName: 'Diagram Studio (Mermaid + Fabric + Bocetos)',
      purpose: 'Diagramas técnicos con Mermaid, lienzo vectorial con Fabric.js y pizarra de bocetos compatible con .excalidraw 100% offline.',
      category: 'diagram',
      pinnedVersion: '11.4.1',
      packages: ['mermaid@11.4.1', 'fabric@6.5.4', 'roughjs@4.6.6'],
      license: 'MIT',
      attribution: 'Mermaid 11.4.1 (MIT) + Fabric.js 6.5.4 (MIT) + Rough.js 4.6.6 (MIT)',
      optional: true,
      bundled: true,
      enabled: false,
      entryFile: 'mermaid.min.js',
      estimatedSizeMb: 3,
      maxInstallerBudgetMb: 18,
      maxAndroidRamMb: 150,
      capabilities: ['mermaid-diagrams', 'fabric-canvas', 'excalidraw-sketch', 'svg-png-export'],
      needsCrossOriginIsolation: false,
      minEngine: '1.0.0',
      warnings: []
    },
    {
      order: 6,
      id: 'collab-yjs',
      displayName: 'Collab Studio (Yjs CRDT)',
      purpose: 'Edición simultánea local de Markdown, Kanban y Pizarra mediante el relé Yjs en Go stdlib sin nube.',
      category: 'collab',
      pinnedVersion: '13.6.20',
      packages: ['yjs@13.6.20'],
      license: 'MIT',
      attribution: 'Yjs 13.6.20 — Kevin Jahns and contributors (MIT)',
      optional: true,
      bundled: true,
      enabled: false,
      entryFile: 'yjs.bundle.js',
      estimatedSizeMb: 1,
      maxInstallerBudgetMb: 4,
      maxAndroidRamMb: 48,
      capabilities: ['collab-markdown', 'collab-kanban', 'collab-whiteboard', 'yjs-relay'],
      needsCrossOriginIsolation: false,
      minEngine: '1.0.0',
      warnings: []
    },
    {
      order: 7,
      id: 'office-wasm',
      displayName: 'Office WASM (zetajs / LibreOffice WebAssembly)',
      purpose: 'Apertura completa de .pub, .doc, .ppt y .odp en WebAssembly sin instalar LibreOffice en el equipo.',
      category: 'office',
      pinnedVersion: '1.1.0',
      packages: ['zetajs@1.1.0', 'libreoffice-wasm'],
      license: 'MPL-2.0',
      attribution: 'zetajs / LibreOffice WebAssembly (MPL-2.0, paquete externo opcional)',
      optional: true,
      bundled: true,
      enabled: false,
      entryFile: 'host.html',
      estimatedSizeMb: 51,
      maxInstallerBudgetMb: 95,
      maxAndroidRamMb: 384,
      capabilities: ['office-pub', 'office-doc', 'office-ppt', 'office-odp', 'office-wasm'],
      needsCrossOriginIsolation: true,
      minEngine: '1.0.0',
      warnings: [
        'Paquete pesado (~51 MB comprimido Brotli) y alto uso de RAM (~384 MB en teléfonos). En PC preferí LibreOffice local si ya lo tenés instalado; requiere COOP/COEP.'
      ]
    }
  ];

  const PACK_UX_META = {
    'ocr-studio': {
      whenToUse: 'Cuando tenés una foto de un documento, factura o PDF escaneado y querés copiar o guardar su texto sin subirlo a internet.',
      steps: '1. Elegí una imagen o PDF (o abrí uno en el explorador) → 2. Elegí el idioma (Español / Inglés) → 3. Tocá «Reconocer texto» y guardá la copia .txt.'
    },
    'media-studio': {
      whenToUse: 'Cuando querés recortar un video, sacar el audio en MP3, armar un GIF rápido, comprimir peso o convertir formato sin instalar programas aparte.',
      steps: '1. Elegí el video o audio y la operación → 2. Ajustá inicio, duración o formato → 3. Tocá «Procesar copia segura» (tu archivo original queda intacto).'
    },
    'audio-studio': {
      whenToUse: 'Cuando necesitás ver la forma de onda de una grabación o tema musical y recortar un fragmento exacto en formato WAV limpio.',
      steps: '1. Elegí tu audio para ver la onda → 2. Arrastrá la región azul o ajustá Inicio/Fin en segundos → 3. Tocá «Recortar y generar .wav» y guardá la copia.'
    },
    'code-studio': {
      whenToUse: 'Cuando querés editar código, JSON, Markdown o HTML con colores por sintaxis, búsqueda/reemplazo y vista previa HTML aislada.',
      steps: '1. Elegí un archivo de tu carpeta y el lenguaje → 2. Editá con Ctrl+F para buscar/reemplazar → 3. Tocá «Guardar (con respaldo)» o probá la vista previa aislada.'
    },
    'diagram-studio': {
      whenToUse: 'Cuando querés dibujar diagramas de flujo con texto (Mermaid), componer piezas vectoriales (Fabric.js) o hacer bocetos estilo pizarra (.excalidraw).',
      steps: '1. Elegí pestaña (Mermaid, Fabric.js o Bocetos) → 2. Editá o dibujá en el lienzo → 3. Exportá en SVG, PNG o .excalidraw directo a tu carpeta.'
    },
    'collab-yjs': {
      whenToUse: 'Cuando estás compartiendo una sala local y querés escribir apuntes Markdown, organizar un Kanban o dibujar en pizarra al mismo tiempo con otros.',
      steps: '1. Usá el ID de sala y tocá «Conectar sala» → 2. Elegí Markdown, Kanban o Pizarra → 3. Todo se sincroniza por tu motor local y podés guardar un snapshot.'
    },
    'office-wasm': {
      whenToUse: 'Cuando recibís un .pub, .doc, .ppt, .odt o .odp y NO tenés LibreOffice instalado en tu compu (consume bastante RAM, cerralo al terminar).',
      steps: '1. Elegí el documento Office (.pub/.doc/.ppt/.odp/.odt) → 2. Tocá «Abrir / Convertir documento» y esperá la conversión offline → 3. Leelo o guardá su copia PDF.'
    }
  };

  // Mapa centralizado de archivos runtime dentro de /packs-serve/<id>/ (sincronizado con packs-assets).
  const PACK_RUNTIME_ASSETS = {
    'ocr-studio': {
      script: 'tesseract.min.js',
      worker: 'worker.min.js',
      core: 'tesseract-core-lstm.wasm.js',
      coreSimd: 'tesseract-core-simd-lstm.wasm.js',
      langDir: 'lang-data'
    },
    'media-studio': {
      script: 'ffmpeg.min.js',
      core: 'ffmpeg-core.js',
      wasm: 'ffmpeg-core.wasm',
      worker: 'ffmpeg-worker.js'
    },
    'audio-studio': {
      script: 'wavesurfer.min.js',
      regionsScript: 'regions.min.js'
    },
    'code-studio': {
      script: 'codemirror.bundle.js'
    },
    'diagram-studio': {
      mermaidScript: 'mermaid.min.js',
      fabricScript: 'fabric.min.js',
      roughScript: 'rough.min.js'
    },
    'collab-yjs': {
      script: 'yjs.bundle.js'
    },
    'office-wasm': {
      hostHtml: 'host.html',
      script: 'zeta.js'
    }
  };

  const FFMPEG_OPERATIONS = ['trim', 'extract-audio', 'gif', 'compress', 'convert'];
  const PACK_ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;

  // Registro vivo de suites montadas y recursos cargados para liberar RAM al cerrar o deshabilitar.
  const activeSuiteControllers = new Map(); // suiteId -> Set<controller>
  const loadedScriptPromises = new Map();   // key -> Promise
  const loadedStyleNodes = new Map();       // packId -> Set<HTMLLinkElement>
  const packStateCache = {
    packs: OFFICIAL_PACKS.map((p) => Object.assign({ installed: true, verified: true }, p)),
    ffmpeg: { available: false },
    synced: false
  };

  // ============================================================================
  // 1. UTILIDADES DOM SEGURAS Y HELPERS PUROS
  // ============================================================================

  function el(doc, tag, attrs, children) {
    const node = doc.createElement(tag);
    if (attrs && typeof attrs === 'object') {
      Object.keys(attrs).forEach((k) => {
        const v = attrs[k];
        if (v === undefined || v === null || v === false) return;
        if (k === 'className') {
          node.className = String(v);
        } else if (k === 'textContent') {
          node.textContent = String(v);
        } else if (k === 'disabled' || k === 'checked' || k === 'selected' || k === 'hidden') {
          node[k] = Boolean(v);
          if (v) node.setAttribute(k, '');
        } else if (k === 'value') {
          node.value = String(v);
          node.setAttribute('value', String(v));
        } else if (k === 'onclick' || k === 'onchange' || k === 'oninput' || k === 'onkeydown') {
          node[k] = v;
        } else if (k === 'style' && typeof v === 'object') {
          Object.keys(v).forEach((sk) => {
            node.style[sk] = v[sk];
          });
        } else {
          node.setAttribute(k, String(v));
        }
      });
    }
    if (Array.isArray(children)) {
      children.forEach((child) => {
        if (child === null || child === undefined || child === false) return;
        if (typeof child === 'string') {
          node.appendChild(doc.createTextNode(child));
        } else {
          node.appendChild(child);
        }
      });
    }
    return node;
  }

  function clearNode(node) {
    if (!node) return;
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function validateRelPackPath(relPath) {
    const s = String(relPath || '').trim();
    if (!s || s.startsWith('/') || s.includes('\\') || s.includes('..') || s.includes(':') || s.includes('\0')) {
      throw new Error('Ruta de archivo de paquete inválida: ' + relPath);
    }
    return s;
  }

  function bytesToBase64(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64');
    }
    const chunkSize = 0x8000;
    const parts = [];
    for (let i = 0; i < arr.length; i += chunkSize) {
      parts.push(String.fromCharCode.apply(null, arr.subarray(i, Math.min(i + chunkSize, arr.length))));
    }
    return global.btoa(parts.join(''));
  }

  function base64ToBytes(b64) {
    const s = String(b64 || '').trim();
    if (!s) return new Uint8Array(0);
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(s, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const bin = global.atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function stampNow() {
    return new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  }

  function makeSuffixedRelPath(baseRel, suffix, newExt) {
    const clean = String(baseRel || 'archivo').replace(/\\/g, '/').replace(/^\/+/, '');
    const slash = clean.lastIndexOf('/');
    const dir = slash >= 0 ? clean.slice(0, slash + 1) : '';
    const file = slash >= 0 ? clean.slice(slash + 1) : clean;
    const dot = file.lastIndexOf('.');
    const stem = dot > 0 ? file.slice(0, dot) : (file || 'archivo');
    const ext = newExt !== undefined && newExt !== null
      ? (newExt.startsWith('.') ? newExt : '.' + newExt)
      : (dot > 0 ? file.slice(dot) : '.bin');
    return dir + stem + '-' + (suffix || 'copia') + '-' + stampNow() + ext;
  }

  function triggerLocalDownload(blobOrBytes, fileName, mime) {
    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return false;
    }
    const blob = blobOrBytes instanceof Blob ? blobOrBytes : new Blob([blobOrBytes], { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'archivo';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 4000);
    return true;
  }

  function getFileAdapter(opts) {
    return (opts && opts.adapter) || global.Click2ReadAdapter || null;
  }

  function resolveActiveRoot(opts) {
    if (opts && opts.root) return String(opts.root);
    if (global.Click2ReadExplorer && typeof global.Click2ReadExplorer.getCurrentRoot === 'function') {
      return String(global.Click2ReadExplorer.getCurrentRoot() || '');
    }
    return '';
  }

  async function saveTextCopySafe(opts, suggestedRel, text, note) {
    const adapter = getFileAdapter(opts);
    const root = resolveActiveRoot(opts);
    const notify = (opts && typeof opts.toast === 'function') ? opts.toast : () => {};
    if (adapter && typeof adapter.saveText === 'function' && root) {
      const res = await adapter.saveText(root, suggestedRel, String(text || ''), {
        keepConflictCopy: true,
        note: note || 'generado offline por Click2Read Packs'
      });
      if (opts && typeof opts.onRefresh === 'function') opts.onRefresh();
      else if (global.Click2ReadExplorer && global.Click2ReadExplorer._ctx && typeof global.Click2ReadExplorer._ctx.loadCurrentDir === 'function') {
        global.Click2ReadExplorer._ctx.loadCurrentDir(false);
      }
      const savedPath = (res && res.entry && res.entry.relPath) || suggestedRel;
      notify('Guardado en ' + savedPath);
      return { savedToFolder: true, relPath: savedPath, res: res };
    }
    const baseName = String(suggestedRel || 'salida.txt').split('/').pop();
    triggerLocalDownload(new Blob([String(text || '')], { type: 'text/plain;charset=utf-8' }), baseName, 'text/plain;charset=utf-8');
    notify('Descargado localmente: ' + baseName);
    return { savedToFolder: false, relPath: baseName };
  }

  async function saveBinaryCopySafe(opts, suggestedRel, bytesOrBlob, mime, note) {
    const adapter = getFileAdapter(opts);
    const root = resolveActiveRoot(opts);
    const notify = (opts && typeof opts.toast === 'function') ? opts.toast : () => {};
    let u8;
    if (bytesOrBlob instanceof Uint8Array) {
      u8 = bytesOrBlob;
    } else if (typeof Blob !== 'undefined' && bytesOrBlob instanceof Blob) {
      u8 = new Uint8Array(await bytesOrBlob.arrayBuffer());
    } else if (bytesOrBlob instanceof ArrayBuffer) {
      u8 = new Uint8Array(bytesOrBlob);
    } else {
      u8 = new Uint8Array(bytesOrBlob || []);
    }
    if (adapter && typeof adapter.saveBinary === 'function' && root) {
      const dataUrl = 'data:' + (mime || 'application/octet-stream') + ';base64,' + bytesToBase64(u8);
      const res = await adapter.saveBinary(root, suggestedRel, dataUrl, {
        note: note || 'copia binaria offline generada por Click2Read Packs'
      });
      if (opts && typeof opts.onRefresh === 'function') opts.onRefresh();
      else if (global.Click2ReadExplorer && global.Click2ReadExplorer._ctx && typeof global.Click2ReadExplorer._ctx.loadCurrentDir === 'function') {
        global.Click2ReadExplorer._ctx.loadCurrentDir(false);
      }
      const savedPath = (res && res.entry && res.entry.relPath) || suggestedRel;
      notify('Copia guardada en ' + savedPath + ' (original intacto).');
      return { savedToFolder: true, relPath: savedPath, res: res };
    }
    const baseName = String(suggestedRel || 'copia.bin').split('/').pop();
    triggerLocalDownload(new Blob([u8], { type: mime || 'application/octet-stream' }), baseName, mime);
    notify('Copia descargada: ' + baseName);
    return { savedToFolder: false, relPath: baseName };
  }

  async function fetchLocalFileArrayBuffer(fileUrl, opts) {
    const fetchImpl = (opts && opts.fetch) || global.fetch.bind(global);
    const cfg = global.__CLICK2READ_ENGINE__ || null;
    const headers = {};
    if (cfg && cfg.token) {
      headers[cfg.tokenHeader || 'X-Click2Read-Token'] = cfg.token;
    } else if (global.__CLICK2READ_UI_TOKEN__) {
      headers['X-UI-Token'] = global.__CLICK2READ_UI_TOKEN__;
    }
    const res = await fetchImpl(fileUrl, { headers: headers, cache: 'no-store' });
    if (!res.ok) throw new Error('No se pudo leer el archivo local (HTTP ' + res.status + ')');
    return res.arrayBuffer();
  }

  // ============================================================================
  // 2. ENCODER WAV PCM 16-BIT PURO (Audio Studio)
  // ============================================================================

  function encodeWavFromPCM(channels, sampleRate) {
    if (!Array.isArray(channels) || channels.length === 0) {
      throw new Error('Se requiere al menos un canal PCM para codificar WAV.');
    }
    const sr = Math.floor(Number(sampleRate) || 0);
    if (sr <= 0 || sr > 384000) {
      throw new Error('Frecuencia de muestreo WAV inválida: ' + sampleRate);
    }
    const numChannels = channels.length;
    const numFrames = channels[0] ? channels[0].length : 0;
    const bytesPerSample = 2; // PCM 16-bit signed LE
    const blockAlign = numChannels * bytesPerSample;
    const byteRate = sr * blockAlign;
    const dataBytes = numFrames * blockAlign;
    const buf = new ArrayBuffer(44 + dataBytes);
    const dv = new DataView(buf);

    function writeAscii(offset, str) {
      for (let i = 0; i < str.length; i++) dv.setUint8(offset + i, str.charCodeAt(i));
    }

    writeAscii(0, 'RIFF');
    dv.setUint32(4, 36 + dataBytes, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    dv.setUint32(16, 16, true);            // Subchunk1Size (PCM)
    dv.setUint16(20, 1, true);             // AudioFormat = 1 (PCM)
    dv.setUint16(22, numChannels, true);   // NumChannels
    dv.setUint32(24, sr, true);            // SampleRate
    dv.setUint32(28, byteRate, true);      // ByteRate
    dv.setUint16(32, blockAlign, true);    // BlockAlign
    dv.setUint16(34, 16, true);            // BitsPerSample
    writeAscii(36, 'data');
    dv.setUint32(40, dataBytes, true);

    let offset = 44;
    for (let i = 0; i < numFrames; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const chData = channels[ch];
        const raw = chData && i < chData.length ? chData[i] : 0;
        const clamped = Math.max(-1, Math.min(1, Number.isFinite(raw) ? raw : 0));
        const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
        dv.setInt16(offset, int16, true);
        offset += 2;
      }
    }
    return new Uint8Array(buf);
  }

  function sliceAudioBufferToWav(audioBuffer, startSec, endSec) {
    if (!audioBuffer || typeof audioBuffer.getChannelData !== 'function') {
      throw new Error('AudioBuffer inválido para recorte.');
    }
    const sr = Number(audioBuffer.sampleRate) || 44100;
    const totalFrames = Number(audioBuffer.length) || 0;
    const s = Math.max(0, Number(startSec) || 0);
    const e = Math.min(totalFrames / sr, Number(endSec) || (totalFrames / sr));
    if (e <= s) {
      throw new Error('El fin de la región debe ser mayor al inicio.');
    }
    const startIdx = Math.max(0, Math.min(totalFrames, Math.floor(s * sr)));
    const endIdx = Math.max(startIdx + 1, Math.min(totalFrames, Math.floor(e * sr)));
    const channels = [];
    const numCh = Math.max(1, Number(audioBuffer.numberOfChannels) || 1);
    for (let ch = 0; ch < numCh; ch++) {
      channels.push(audioBuffer.getChannelData(ch).subarray(startIdx, endIdx));
    }
    return {
      bytes: encodeWavFromPCM(channels, sr),
      durationSec: (endIdx - startIdx) / sr,
      sampleRate: sr,
      channels: numCh,
      frames: endIdx - startIdx
    };
  }

  // ============================================================================
  // 3. HELPERS PUROS EXCALIDRAW JSON + SVG (Diagram Studio Bocetos)
  // ============================================================================

  const EXCALIDRAW_ALLOWED_TYPES = new Set(['rectangle', 'ellipse', 'diamond', 'arrow', 'line', 'freedraw', 'text']);

  function sanitizeColor(c, fallback) {
    const s = String(c || '').trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(s) || s === 'transparent') return s;
    return fallback || '#103c64';
  }

  function exportExcalidrawJSON(elements, appState) {
    const list = Array.isArray(elements) ? elements : [];
    const outEls = list.map((it, idx) => {
      const type = EXCALIDRAW_ALLOWED_TYPES.has(it && it.type) ? it.type : 'rectangle';
      const base = {
        id: String((it && it.id) || ('click2read-el-' + (idx + 1))),
        type: type,
        x: Number(it && it.x) || 0,
        y: Number(it && it.y) || 0,
        width: Number(it && it.width) || 0,
        height: Number(it && it.height) || 0,
        angle: Number(it && it.angle) || 0,
        strokeColor: sanitizeColor(it && it.strokeColor, '#103c64'),
        backgroundColor: sanitizeColor(it && it.backgroundColor, 'transparent'),
        fillStyle: String((it && it.fillStyle) || 'hachure'),
        strokeWidth: Math.max(1, Math.min(20, Number(it && it.strokeWidth) || 2)),
        strokeStyle: 'solid',
        roughness: Math.max(0, Math.min(4, Number(it && it.roughness !== undefined ? it.roughness : 1.4))),
        opacity: Math.max(0, Math.min(100, Number(it && it.opacity !== undefined ? it.opacity : 100))),
        seed: Number(it && it.seed) || (1000 + idx * 37),
        version: Number(it && it.version) || 1,
        isDeleted: false
      };
      if (type === 'line' || type === 'arrow' || type === 'freedraw') {
        const pts = Array.isArray(it && it.points) && it.points.length
          ? it.points.map((p) => [Number(p[0]) || 0, Number(p[1]) || 0])
          : [[0, 0], [base.width, base.height]];
        base.points = pts;
      }
      if (type === 'text') {
        base.text = String((it && it.text) || '');
        base.fontSize = Math.max(10, Math.min(72, Number(it && it.fontSize) || 18));
        base.fontFamily = 1;
      }
      return base;
    });
    return {
      type: 'excalidraw',
      version: 2,
      source: 'click2read-offline',
      elements: outEls,
      appState: {
        viewBackgroundColor: sanitizeColor(appState && appState.viewBackgroundColor, '#ffffff'),
        gridSize: null
      },
      files: {}
    };
  }

  function parseExcalidrawJSON(raw) {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!data || typeof data !== 'object' || !Array.isArray(data.elements)) {
      throw new Error('Archivo .excalidraw inválido: falta arreglo elements.');
    }
    const elements = [];
    data.elements.forEach((it, idx) => {
      if (!it || it.isDeleted) return;
      const type = EXCALIDRAW_ALLOWED_TYPES.has(it.type) ? it.type : null;
      if (!type) return;
      const elObj = {
        id: String(it.id || ('imp-' + (idx + 1))),
        type: type,
        x: Number(it.x) || 0,
        y: Number(it.y) || 0,
        width: Number(it.width) || 0,
        height: Number(it.height) || 0,
        angle: Number(it.angle) || 0,
        strokeColor: sanitizeColor(it.strokeColor, '#103c64'),
        backgroundColor: sanitizeColor(it.backgroundColor, 'transparent'),
        fillStyle: String(it.fillStyle || 'hachure'),
        strokeWidth: Math.max(1, Math.min(20, Number(it.strokeWidth) || 2)),
        roughness: Math.max(0, Math.min(4, Number(it.roughness !== undefined ? it.roughness : 1.4))),
        opacity: Math.max(0, Math.min(100, Number(it.opacity !== undefined ? it.opacity : 100))),
        seed: Number(it.seed) || (1000 + idx * 37),
        version: Number(it.version) || 1
      };
      if (type === 'line' || type === 'arrow' || type === 'freedraw') {
        elObj.points = Array.isArray(it.points) && it.points.length
          ? it.points.map((p) => [Number(p[0]) || 0, Number(p[1]) || 0])
          : [[0, 0], [elObj.width, elObj.height]];
      }
      if (type === 'text') {
        elObj.text = String(it.text || '');
        elObj.fontSize = Math.max(10, Math.min(72, Number(it.fontSize) || 18));
      }
      elements.push(elObj);
    });
    return {
      elements: elements,
      appState: {
        viewBackgroundColor: sanitizeColor(data.appState && data.appState.viewBackgroundColor, '#ffffff')
      }
    };
  }

  function escapeXml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderSketchElementsToSVG(elements, opts) {
    const o = opts || {};
    const w = Math.max(200, Number(o.width) || 860);
    const h = Math.max(200, Number(o.height) || 460);
    const bg = sanitizeColor(o.backgroundColor, '#ffffff');
    const parts = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">',
      '<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="' + bg + '"/>'
    ];
    (elements || []).forEach((it) => {
      const stroke = sanitizeColor(it.strokeColor, '#103c64');
      const fill = it.backgroundColor && it.backgroundColor !== 'transparent' ? sanitizeColor(it.backgroundColor, 'none') : 'none';
      const sw = Math.max(1, Number(it.strokeWidth) || 2);
      if (it.type === 'rectangle') {
        const rx = it.width < 0 ? it.x + it.width : it.x;
        const ry = it.height < 0 ? it.y + it.height : it.y;
        parts.push('<rect x="' + rx + '" y="' + ry + '" width="' + Math.abs(it.width) + '" height="' + Math.abs(it.height) + '" rx="4" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + sw + '"/>');
      } else if (it.type === 'ellipse') {
        const cx = it.x + it.width / 2;
        const cy = it.y + it.height / 2;
        parts.push('<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + Math.abs(it.width / 2) + '" ry="' + Math.abs(it.height / 2) + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + sw + '"/>');
      } else if (it.type === 'diamond') {
        const cx = it.x + it.width / 2;
        const cy = it.y + it.height / 2;
        const pts = [
          cx + ',' + it.y,
          (it.x + it.width) + ',' + cy,
          cx + ',' + (it.y + it.height),
          it.x + ',' + cy
        ].join(' ');
        parts.push('<polygon points="' + pts + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + sw + '"/>');
      } else if (it.type === 'line' || it.type === 'arrow' || it.type === 'freedraw') {
        const pts = Array.isArray(it.points) && it.points.length
          ? it.points.map((p) => (it.x + p[0]) + ',' + (it.y + p[1]))
          : [it.x + ',' + it.y, (it.x + it.width) + ',' + (it.y + it.height)];
        parts.push('<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + stroke + '" stroke-width="' + sw + '" stroke-linecap="round" stroke-linejoin="round"/>');
        if (it.type === 'arrow' && pts.length >= 2) {
          const last = it.points ? it.points[it.points.length - 1] : [it.width, it.height];
          const prev = it.points && it.points.length >= 2 ? it.points[it.points.length - 2] : [0, 0];
          const x2 = it.x + last[0], y2 = it.y + last[1];
          const ang = Math.atan2(last[1] - prev[1], last[0] - prev[0]);
          const hl = 12;
          const ax1 = (x2 - hl * Math.cos(ang - 0.5)).toFixed(1);
          const ay1 = (y2 - hl * Math.sin(ang - 0.5)).toFixed(1);
          const ax2 = (x2 - hl * Math.cos(ang + 0.5)).toFixed(1);
          const ay2 = (y2 - hl * Math.sin(ang + 0.5)).toFixed(1);
          parts.push('<polyline points="' + ax1 + ',' + ay1 + ' ' + x2 + ',' + y2 + ' ' + ax2 + ',' + ay2 + '" fill="none" stroke="' + stroke + '" stroke-width="' + sw + '" stroke-linecap="round"/>');
        }
      } else if (it.type === 'text') {
        const fs = Math.max(10, Number(it.fontSize) || 18);
        parts.push('<text x="' + it.x + '" y="' + (it.y + fs) + '" fill="' + stroke + '" font-family="Segoe UI, sans-serif" font-size="' + fs + '">' + escapeXml(it.text || '') + '</text>');
      }
    });
    parts.push('</svg>');
    return parts.join('\n');
  }

  // ============================================================================
  // 4. COMPATIBILIDAD, CLIENTE API Y RELÉ YJS
  // ============================================================================

  function detectRuntimeEnv(overrides) {
    const nav = global.navigator || {};
    const ua = String(nav.userAgent || '');
    const isMobile = /android|iphone|ipad|mobile/i.test(ua);
    return Object.assign({
      hasWebAssembly: typeof global.WebAssembly === 'object',
      crossOriginIsolated: Boolean(global.crossOriginIsolated),
      hasSharedArrayBuffer: typeof global.SharedArrayBuffer === 'function',
      deviceMemoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
      isMobile: isMobile,
      ffmpeg: null
    }, overrides || {});
  }

  function checkEnvironmentCompatibility(pack, envOverrides) {
    const env = detectRuntimeEnv(envOverrides);
    const warnings = [];
    const notes = [];
    let blocked = false;

    if (!env.hasWebAssembly && pack.id !== 'audio-studio' && pack.id !== 'code-studio' && pack.id !== 'collab-yjs') {
      warnings.push('WebAssembly no está disponible en este entorno.');
      if (!(pack.nativeBridge === 'ffmpeg' && env.ffmpeg && env.ffmpeg.available)) {
        blocked = true;
      }
    }

    if (pack.needsCrossOriginIsolation) {
      if (!env.hasSharedArrayBuffer) {
        warnings.push('SharedArrayBuffer no disponible en la ventana actual; el paquete se servirá aislado con cabeceras COOP/COEP desde 127.0.0.1.');
      } else if (!env.crossOriginIsolated) {
        notes.push('Aislamiento COOP/COEP activado automáticamente al abrir desde /packs-serve/.');
      } else {
        notes.push('Cross-Origin Isolation (COOP/COEP) activo.');
      }
    }

    const ramMB = Number(pack.maxAndroidRamMb || 0);
    const sizeMB = Number(pack.estimatedSizeMb || 0);
    if (sizeMB >= 50) {
      warnings.push('Módulo pesado (~' + sizeMB + ' MB): activalo solo cuando necesites abrir documentos legados sin LibreOffice.');
    }
    if (ramMB >= 250 && (env.isMobile || (env.deviceMemoryGB !== null && env.deviceMemoryGB <= 4))) {
      warnings.push('Alto consumo de RAM estimado (~' + ramMB + ' MB); en teléfonos con poca memoria puede ir lento.');
    }

    if (pack.nativeBridge === 'ffmpeg') {
      if (env.ffmpeg && env.ffmpeg.available) {
        notes.push('FFmpeg nativo detectado en PC (' + (env.ffmpeg.version || 'disponible') + '): funciona rápido sin cargar WASM.');
      } else {
        notes.push('FFmpeg nativo no detectado en PC; habilitá Media Studio para procesar offline con FFmpeg WASM.');
      }
    }

    if (Array.isArray(pack.warnings)) {
      pack.warnings.forEach((w) => {
        if (w && warnings.indexOf(w) === -1) warnings.push(w);
      });
    }

    const level = blocked ? 'blocked' : (warnings.length > 0 ? 'warn' : 'ok');
    return {
      compatible: !blocked,
      level: level,
      warnings: warnings,
      notes: notes
    };
  }

  function packRamEstimateMb(pack) {
    if (!pack) return 64;
    return Number(pack.maxAndroidRamMb || pack.estimatedSizeMb || 64);
  }

  function buildConfirmInstallMessage(pack, compat) {
    const lines = [
      'Vas a instalar/actualizar el paquete opcional "' + (pack.displayName || pack.id) + '" v' + (pack.pinnedVersion || '1.0.0') + '.',
      'Tamaño estimado: ~' + (pack.estimatedSizeMb || 1) + ' MB · Licencia: ' + (pack.license || 'desconocida') + '.',
      'Se verificará firma Ed25519 y checksum SHA-256 antes de activar (cero CDN, versión previa protegida).'
    ];
    if (compat && Array.isArray(compat.warnings) && compat.warnings.length > 0) {
      lines.push('Advertencias: ' + compat.warnings.join(' '));
    }
    lines.push('¿Confirmás la descarga e instalación?');
    return lines.join('\n');
  }

  function buildConfirmEnableAndOpenMessage(pack) {
    const ramMb = packRamEstimateMb(pack);
    const sizeMb = Number(pack.estimatedSizeMb || 1);
    return [
      '"' + (pack.displayName || pack.id) + '" viene incluido de fábrica, pero está desactivado para mantener 0 MB de RAM al iniciar.',
      'Presupuesto estimado al habilitarlo: ~' + ramMb + ' MB RAM (~' + sizeMb + ' MB en disco, cero descargas externas).',
      'Podés deshabilitarlo en cualquier momento para liberar la memoria al instante.',
      '¿Querés habilitarlo y abrirlo ahora?'
    ].join('\n');
  }

  function createPacksClient(options) {
    const opts = options || {};
    const fetchImpl = opts.fetch || (typeof global.fetch === 'function' ? global.fetch.bind(global) : null);

    function resolveConfig() {
      const eng = global.__CLICK2READ_ENGINE__ || null;
      const baseURL = opts.baseURL !== undefined
        ? String(opts.baseURL).replace(/\/+$/, '')
        : (eng && eng.baseURL ? String(eng.baseURL).replace(/\/+$/, '') : '');
      const token = opts.token !== undefined
        ? String(opts.token)
        : ((eng && eng.token) || global.__CLICK2READ_UI_TOKEN__ || '');
      const tokenHeader = opts.tokenHeader || (eng && eng.tokenHeader) || (baseURL ? 'X-Click2Read-Token' : 'X-UI-Token');
      return { baseURL: baseURL, token: token, tokenHeader: tokenHeader };
    }

    function endpoint(path) {
      const cfg = resolveConfig();
      if (cfg.baseURL) return cfg.baseURL + path;
      return '/api' + path;
    }

    async function requestJSON(path, reqOpts) {
      if (!fetchImpl) throw new Error('fetch no disponible en este entorno');
      const cfg = resolveConfig();
      const o = Object.assign({ method: 'GET', headers: {} }, reqOpts || {});
      o.headers = Object.assign({}, o.headers || {});
      if (cfg.token) o.headers[cfg.tokenHeader] = cfg.token;
      if (o.body && typeof o.body === 'object' && !(o.body instanceof Uint8Array) && !(typeof Blob !== 'undefined' && o.body instanceof Blob)) {
        o.headers['Content-Type'] = 'application/json';
        o.body = JSON.stringify(o.body);
      }
      const res = await fetchImpl(endpoint(path), o);
      const ct = (res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : '') || '';
      const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text().catch(() => '');
      if (!res.ok) {
        const err = new Error((data && data.error) || (typeof data === 'string' && data) || ('HTTP ' + res.status));
        err.status = res.status;
        err.code = (data && data.code) || '';
        err.payload = data;
        throw err;
      }
      return data;
    }

    function updateCacheFromResponse(res) {
      if (res && Array.isArray(res.packs)) {
        packStateCache.packs = res.packs;
        packStateCache.synced = true;
      }
      if (res && res.ffmpeg) {
        packStateCache.ffmpeg = res.ffmpeg;
      }
      if (typeof _syncSendToHook === 'function') {
        _syncSendToHook(packStateCache.packs, packStateCache.ffmpeg);
      }
      return res;
    }

    return {
      getConfig: resolveConfig,
      fetchCatalog: function () {
        return requestJSON('/packs/catalog', { method: 'GET' }).then(updateCacheFromResponse);
      },
      togglePack: function (id, enabled) {
        const cleanId = String(id || '').trim().toLowerCase();
        if (!PACK_ID_RE.test(cleanId)) {
          return Promise.reject(new Error('ID de paquete inválido: ' + id));
        }
        return requestJSON('/packs/toggle', {
          method: 'POST',
          body: { id: cleanId, enabled: Boolean(enabled) }
        }).then(updateCacheFromResponse);
      },
      installPack: function (id, indexUrl, confirm) {
        if (confirm !== true) {
          return Promise.reject(new Error('Confirmación explícita requerida (confirm: true) antes de instalar.'));
        }
        return requestJSON('/packs/install', {
          method: 'POST',
          body: { id: id, indexUrl: indexUrl || '', confirm: true }
        }).then(updateCacheFromResponse);
      },
      importZip: function (fileOrPath) {
        const p = typeof fileOrPath === 'string'
          ? requestJSON('/packs/import-zip', { method: 'POST', body: { zipPath: fileOrPath } })
          : requestJSON('/packs/import-zip', {
              method: 'POST',
              headers: { 'Content-Type': 'application/zip' },
              body: fileOrPath
            });
        return p.then(updateCacheFromResponse);
      },
      rollbackPack: function (id) {
        return requestJSON('/packs/rollback', {
          method: 'POST',
          body: { id: id }
        }).then(updateCacheFromResponse);
      },
      uninstallPack: function (id) {
        return requestJSON('/packs/uninstall', {
          method: 'POST',
          body: { id: id }
        }).then(updateCacheFromResponse);
      },
      packBaseUrl: function (id) {
        const cleanId = String(id || '').trim().toLowerCase();
        if (!PACK_ID_RE.test(cleanId)) {
          throw new Error('ID de paquete inválido: ' + id);
        }
        const cfg = resolveConfig();
        if (cfg.baseURL) {
          return cfg.baseURL + '/packs/serve/' + encodeURIComponent(cleanId) + '/';
        }
        return '/packs-serve/' + encodeURIComponent(cleanId) + '/';
      },
      packFileUrl: function (id, relPath) {
        const cleanId = String(id || '').trim().toLowerCase();
        if (!PACK_ID_RE.test(cleanId)) {
          throw new Error('ID de paquete inválido: ' + id);
        }
        const cleanRel = validateRelPackPath(relPath);
        const encodedRel = cleanRel.split('/').map(encodeURIComponent).join('/');
        const cfg = resolveConfig();
        const base = cfg.baseURL
          ? (cfg.baseURL + '/packs/serve/' + encodeURIComponent(cleanId) + '/' + encodedRel)
          : ('/packs-serve/' + encodeURIComponent(cleanId) + '/' + encodedRel);
        return cfg.token ? (base + '?t=' + encodeURIComponent(cfg.token)) : base;
      },
      ffmpegStatus: function () {
        return requestJSON('/packs/ffmpeg/status', { method: 'GET' });
      },
      ffmpegRun: function (req) {
        return requestJSON('/packs/ffmpeg/run', {
          method: 'POST',
          body: req
        });
      }
    };
  }

  function buildFFmpegRunPayload(opts) {
    const o = opts || {};
    const op = String(o.operation || '').trim().toLowerCase();
    if (FFMPEG_OPERATIONS.indexOf(op) === -1) {
      throw new Error('Operación FFmpeg inválida: ' + op);
    }
    const root = String(o.root || '').trim();
    const inputRel = validateRelPackPath(o.inputRel || '');
    if (!root) {
      throw new Error('Falta carpeta raíz (root) para FFmpeg.');
    }
    const payload = {
      root: root,
      operation: op,
      inputRel: inputRel
    };
    if (o.outputRel && String(o.outputRel).trim()) {
      const outRel = validateRelPackPath(o.outputRel);
      if (outRel.toLowerCase() === inputRel.toLowerCase()) {
        throw new Error('La salida nunca puede sobrescribir el archivo original.');
      }
      payload.outputRel = outRel;
    }
    if (op === 'trim') {
      if (o.startTime) payload.startTime = String(o.startTime).trim();
      if (o.duration) payload.duration = String(o.duration).trim();
      if (o.endTime) payload.endTime = String(o.endTime).trim();
      if (!payload.startTime && !payload.duration && !payload.endTime) {
        throw new Error('Recortar requiere tiempo de inicio, duración o fin.');
      }
    } else if (op === 'extract-audio') {
      payload.audioFormat = String(o.audioFormat || o.format || 'mp3').trim().toLowerCase();
    } else if (op === 'gif') {
      if (o.startTime) payload.startTime = String(o.startTime).trim();
      if (o.duration) payload.duration = String(o.duration).trim();
      payload.fps = Number(o.fps) || 12;
      payload.width = Number(o.width) || 480;
    } else if (op === 'compress') {
      payload.crf = Number(o.crf) || 28;
      payload.preset = String(o.preset || 'fast').trim().toLowerCase();
      if (o.width) payload.width = Number(o.width);
    } else if (op === 'convert') {
      const fmt = String(o.format || '').trim().toLowerCase();
      if (!fmt) throw new Error('Convertir requiere un formato de destino.');
      payload.format = fmt;
    }
    return payload;
  }

  class YjsRelayClient {
    constructor(options) {
      const opts = options || {};
      const eng = global.__CLICK2READ_ENGINE__ || null;
      const resolvedBase = opts.baseURL !== undefined
        ? String(opts.baseURL || '')
        : (eng && eng.baseURL ? String(eng.baseURL) : (global.__CLICK2READ_UI_TOKEN__ ? '/api' : ''));
      this.baseURL = resolvedBase.replace(/\/+$/, '');
      this.docId = String(opts.docId || 'default').trim();
      this.token = opts.token !== undefined
        ? String(opts.token || '')
        : String((eng && eng.token) || global.__CLICK2READ_UI_TOKEN__ || '');
      this.tokenHeader = opts.tokenHeader || (eng && eng.tokenHeader) || (!eng && global.__CLICK2READ_UI_TOKEN__ ? 'X-UI-Token' : 'X-Click2Read-Token');
      this.fetchImpl = opts.fetch || (typeof global.fetch === 'function' ? global.fetch.bind(global) : null);
      this.onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : () => {};
      this.onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : () => {};
      this.since = Number(opts.since || 0);
      this.running = false;
      this._abort = null;
      this._timer = null;
    }

    _headers(extra) {
      const h = Object.assign({}, extra || {});
      if (this.token) h[this.tokenHeader] = this.token;
      return h;
    }

    _url(path) {
      return (this.baseURL || '') + path;
    }

    async pushUpdate(updateBytes) {
      if (!this.fetchImpl) throw new Error('fetch no disponible');
      const bytes = updateBytes instanceof Uint8Array ? updateBytes : new Uint8Array(updateBytes || []);
      const url = this._url('/yjs/update?doc=' + encodeURIComponent(this.docId));
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: this._headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          doc: this.docId,
          update: bytesToBase64(bytes)
        })
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error('Error enviando actualización Yjs (HTTP ' + res.status + '): ' + text);
      }
      const data = await res.json().catch(() => ({}));
      if (typeof data.seq === 'number' && data.seq > this.since) {
        this.since = data.seq;
      }
      return data;
    }

    async pollOnce(signal) {
      if (!this.fetchImpl) throw new Error('fetch no disponible');
      const url = this._url('/yjs/updates?doc=' + encodeURIComponent(this.docId) + '&since=' + encodeURIComponent(String(this.since)));
      const res = await this.fetchImpl(url, {
        method: 'GET',
        headers: this._headers(),
        signal: signal
      });
      if (!res.ok) {
        throw new Error('Error consultando /yjs/updates (HTTP ' + res.status + ')');
      }
      const data = await res.json().catch(() => ({}));
      const list = Array.isArray(data.updates) ? data.updates : [];
      const applied = [];
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const seq = typeof item.seq === 'number' ? item.seq : (this.since + 1);
        const rawB64 = typeof item === 'string' ? item : (item.data || item.update || item.payload || '');
        const bytes = base64ToBytes(rawB64);
        if (seq > this.since) this.since = seq;
        applied.push({ seq: seq, bytes: bytes });
        this.onUpdate(bytes, seq);
      }
      const topSeq = typeof data.lastSeq === 'number' ? data.lastSeq : data.seq;
      if (typeof topSeq === 'number' && topSeq > this.since) {
        this.since = topSeq;
      }
      this.onStatus({ connected: true, seq: this.since });
      return { seq: this.since, lastSeq: this.since, updates: applied };
    }

    start() {
      if (this.running) return;
      this.running = true;
      const loop = async () => {
        while (this.running) {
          this._abort = typeof AbortController === 'function' ? new AbortController() : null;
          try {
            await this.pollOnce(this._abort ? this._abort.signal : undefined);
          } catch (err) {
            if (!this.running) break;
            this.onStatus({ connected: false, seq: this.since, error: err && err.message ? err.message : String(err) });
            await new Promise((resolve) => {
              this._timer = setTimeout(resolve, 1200);
            });
          }
        }
      };
      loop();
    }

    stop() {
      this.running = false;
      if (this._abort) {
        try { this._abort.abort(); } catch (_) {}
        this._abort = null;
      }
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      this.onStatus({ connected: false, seq: this.since });
    }
  }

  /**
   * Sesión CRDT real sobre Y.Doc sincronizada con YjsRelayClient.
   * Evita bucles de eco etiquetando las actualizaciones remotas con origin === 'remote'.
   */
  function createYjsCollabSession(Y, relay, callbacks) {
    if (!Y || typeof Y.Doc !== 'function' || typeof Y.applyUpdate !== 'function' || typeof Y.encodeStateAsUpdate !== 'function') {
      throw new Error('Librería Yjs no inicializada (falta Doc/applyUpdate/encodeStateAsUpdate).');
    }
    const cb = callbacks || {};
    const ydoc = new Y.Doc();
    const yMarkdown = ydoc.getText('markdown');
    const yKanban = ydoc.getArray('kanban');
    const yStrokes = ydoc.getArray('strokes');
    let destroyed = false;
    let pushChain = Promise.resolve();

    const onDocUpdate = (update, origin) => {
      if (destroyed || origin === 'remote') return;
      if (relay && typeof relay.pushUpdate === 'function') {
        const copy = update instanceof Uint8Array ? update : new Uint8Array(update);
        pushChain = pushChain
          .then(() => relay.pushUpdate(copy))
          .catch((err) => {
            if (typeof cb.onError === 'function') cb.onError(err);
          });
      }
    };
    ydoc.on('update', onDocUpdate);

    const notifyChange = () => {
      if (destroyed) return;
      if (typeof cb.onChange === 'function') {
        cb.onChange({
          markdown: yMarkdown.toString(),
          kanban: yKanban.toArray(),
          strokes: yStrokes.toArray()
        });
      }
    };

    if (typeof yMarkdown.observe === 'function') yMarkdown.observe(notifyChange);
    if (typeof yKanban.observe === 'function') yKanban.observe(notifyChange);
    if (typeof yStrokes.observe === 'function') yStrokes.observe(notifyChange);

    if (relay) {
      const prevOnUpdate = relay.onUpdate;
      relay.onUpdate = (bytes, seq) => {
        if (!destroyed && bytes && bytes.length > 0) {
          try {
            Y.applyUpdate(ydoc, bytes, 'remote');
          } catch (err) {
            if (typeof cb.onError === 'function') cb.onError(err);
          }
        }
        if (typeof prevOnUpdate === 'function') prevOnUpdate(bytes, seq);
      };
    }

    return {
      ydoc: ydoc,
      yMarkdown: yMarkdown,
      yKanban: yKanban,
      yStrokes: yStrokes,
      setMarkdown: function (nextText) {
        const target = String(nextText == null ? '' : nextText);
        const current = yMarkdown.toString();
        if (target === current) return;
        ydoc.transact(() => {
          if (current.length > 0) yMarkdown.delete(0, current.length);
          if (target.length > 0) yMarkdown.insert(0, target);
        }, 'local');
      },
      addKanbanCard: function (title, col) {
        const clean = String(title || '').trim();
        if (!clean) return null;
        const column = (col === 'doing' || col === 'done') ? col : 'todo';
        const card = {
          id: 'k-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
          title: clean,
          col: column
        };
        ydoc.transact(() => {
          yKanban.push([card]);
        }, 'local');
        return card;
      },
      moveKanbanCard: function (cardId, nextCol) {
        if (nextCol !== 'todo' && nextCol !== 'doing' && nextCol !== 'done') return false;
        const arr = yKanban.toArray();
        const idx = arr.findIndex((c) => c && c.id === cardId);
        if (idx < 0) return false;
        const updated = Object.assign({}, arr[idx], { col: nextCol });
        ydoc.transact(() => {
          yKanban.delete(idx, 1);
          yKanban.insert(idx, [updated]);
        }, 'local');
        return true;
      },
      deleteKanbanCard: function (cardId) {
        const arr = yKanban.toArray();
        const idx = arr.findIndex((c) => c && c.id === cardId);
        if (idx < 0) return false;
        ydoc.transact(() => {
          yKanban.delete(idx, 1);
        }, 'local');
        return true;
      },
      addStroke: function (stroke) {
        if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return;
        const clean = {
          id: String(stroke.id || ('st-' + Date.now() + '-' + Math.floor(Math.random() * 1000))),
          color: sanitizeColor(stroke.color, '#1675d1'),
          width: Math.max(1, Math.min(30, Number(stroke.width) || 3)),
          points: stroke.points.map((p) => [Math.round(Number(p[0]) || 0), Math.round(Number(p[1]) || 0)])
        };
        ydoc.transact(() => {
          yStrokes.push([clean]);
        }, 'local');
      },
      clearStrokes: function () {
        const len = yStrokes.length;
        if (len <= 0) return;
        ydoc.transact(() => {
          yStrokes.delete(0, len);
        }, 'local');
      },
      encodeSnapshot: function () {
        return Y.encodeStateAsUpdate(ydoc);
      },
      applyRemoteUpdate: function (bytes) {
        if (destroyed || !bytes || !bytes.length) return;
        Y.applyUpdate(ydoc, bytes, 'remote');
      },
      flush: function () {
        return pushChain;
      },
      getState: function () {
        return {
          markdown: yMarkdown.toString(),
          kanban: yKanban.toArray(),
          strokes: yStrokes.toArray()
        };
      },
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        if (relay && typeof relay.stop === 'function') relay.stop();
        try { ydoc.off('update', onDocUpdate); } catch (_) {}
        try { ydoc.destroy(); } catch (_) {}
      }
    };
  }

  // ============================================================================
  // 5. CARGA PEREZOSA DE ASSETS DE PACK + REGISTRO DE CICLO DE VIDA (TEARDOWN)
  // ============================================================================

  function registerActiveSuite(suiteId, controller) {
    if (!suiteId || !controller) return controller;
    if (!activeSuiteControllers.has(suiteId)) {
      activeSuiteControllers.set(suiteId, new Set());
    }
    const set = activeSuiteControllers.get(suiteId);
    const origDestroy = typeof controller.destroy === 'function' ? controller.destroy.bind(controller) : () => {};
    let cleaned = false;
    controller.destroy = () => {
      if (cleaned) return;
      cleaned = true;
      set.delete(controller);
      try { origDestroy(); } catch (_) {}
    };
    set.add(controller);
    return controller;
  }

  function destroySuite(suiteId) {
    let count = 0;
    const set = activeSuiteControllers.get(suiteId);
    if (set) {
      Array.from(set).forEach((ctrl) => {
        try { ctrl.destroy(); } catch (_) {}
        count += 1;
      });
      set.clear();
    }
    // Liberar hojas CSS del paquete si se inyectaron
    const styles = loadedStyleNodes.get(suiteId);
    if (styles) {
      styles.forEach((lnk) => {
        try { if (lnk.parentNode) lnk.parentNode.removeChild(lnk); } catch (_) {}
      });
      styles.clear();
    }
    // Limpiar caché de scripts del pack deshabilitado
    for (const key of Array.from(loadedScriptPromises.keys())) {
      if (key.startsWith(suiteId + ':')) {
        loadedScriptPromises.delete(key);
      }
    }
    return count;
  }

  function destroyAllSuites() {
    let total = 0;
    Array.from(activeSuiteControllers.keys()).forEach((id) => {
      total += destroySuite(id);
    });
    return total;
  }

  function loadPackScript(client, packId, relPath, doc, opts) {
    const url = client.packFileUrl(packId, relPath);
    if (opts && typeof opts.loadScript === 'function') {
      return Promise.resolve(opts.loadScript(url, packId, relPath));
    }
    const cacheKey = packId + ':' + relPath;
    if (loadedScriptPromises.has(cacheKey)) {
      return loadedScriptPromises.get(cacheKey);
    }
    const d = doc || global.document;
    if (!d || typeof d.createElement !== 'function' || !d.head) {
      return Promise.reject(new Error('DOM no disponible para cargar script local: ' + relPath));
    }
    const promise = new Promise((resolve, reject) => {
      const s = d.createElement('script');
      s.src = url;
      s.async = true;
      s.setAttribute('data-click2read-pack-script', packId);
      s.onload = () => resolve(url);
      s.onerror = () => {
        loadedScriptPromises.delete(cacheKey);
        reject(new Error('No se pudo cargar ' + relPath + ' desde el pack "' + packId + '". Verificá que esté habilitado.'));
      };
      d.head.appendChild(s);
    });
    loadedScriptPromises.set(cacheKey, promise);
    return promise;
  }

  function loadPackCSS(client, packId, relPath, doc, opts) {
    const url = client.packFileUrl(packId, relPath);
    if (opts && typeof opts.loadCSS === 'function') {
      return Promise.resolve(opts.loadCSS(url, packId, relPath));
    }
    const d = doc || global.document;
    if (!d || typeof d.createElement !== 'function' || !d.head) {
      return Promise.resolve(url);
    }
    if (!loadedStyleNodes.has(packId)) loadedStyleNodes.set(packId, new Set());
    const set = loadedStyleNodes.get(packId);
    for (const existing of set) {
      if (existing.getAttribute('data-click2read-pack-css') === relPath) return Promise.resolve(url);
    }
    return new Promise((resolve) => {
      const lnk = d.createElement('link');
      lnk.rel = 'stylesheet';
      lnk.href = url;
      lnk.setAttribute('data-click2read-pack-css', relPath);
      lnk.onload = () => resolve(url);
      lnk.onerror = () => resolve(url);
      d.head.appendChild(lnk);
      set.add(lnk);
    });
  }

  async function fetchPackAssetBlobUrl(client, packId, relPath, mime, opts) {
    const url = client.packFileUrl(packId, relPath);
    const fetchImpl = (opts && opts.fetch) || global.fetch.bind(global);
    const cfg = client.getConfig ? client.getConfig() : {};
    const headers = {};
    if (cfg.token) headers[cfg.tokenHeader || 'X-UI-Token'] = cfg.token;
    const res = await fetchImpl(url, { headers: headers, cache: 'no-store' });
    if (!res.ok) {
      throw new Error('No se pudo cargar recurso del pack ' + packId + '/' + relPath + ' (HTTP ' + res.status + ')');
    }
    const buf = await res.arrayBuffer();
    const blob = new Blob([buf], { type: mime || 'application/octet-stream' });
    const objUrl = URL.createObjectURL(blob);
    return {
      url: objUrl,
      revoke: () => { try { URL.revokeObjectURL(objUrl); } catch (_) {} }
    };
  }

  async function createTokenizedWorkerBlobUrl(client, packId, relPath, opts) {
    const url = client.packFileUrl(packId, relPath);
    const fetchImpl = (opts && opts.fetch) || global.fetch.bind(global);
    const cfg = client.getConfig ? client.getConfig() : {};
    const headers = {};
    if (cfg.token) headers[cfg.tokenHeader || 'X-UI-Token'] = cfg.token;
    const res = await fetchImpl(url, { headers: headers, cache: 'no-store' });
    if (!res.ok) {
      throw new Error('No se pudo cargar worker local ' + packId + '/' + relPath + ' (HTTP ' + res.status + ')');
    }
    const code = await res.text();
    const pageOrigin = (global.location && global.location.origin) ? global.location.origin : '';
    const preamble = [
      '(function(){',
      '  var __tok = ' + JSON.stringify(cfg.token || '') + ';',
      '  var __hdr = ' + JSON.stringify(cfg.tokenHeader || 'X-UI-Token') + ';',
      '  var __base = ' + JSON.stringify(cfg.baseURL || '') + ';',
      '  var __origin = ' + JSON.stringify(pageOrigin) + ';',
      '  function __rewrite(u){',
      '    try{',
      '      var s = typeof u === "string" ? u : (u && u.url ? u.url : "");',
      '      if(!s || !__tok) return s;',
      '      var p = new URL(s, __origin || "http://127.0.0.1");',
      '      if(!__base && __origin && p.origin === __origin && p.pathname.indexOf("/packs-serve/") === 0 && !p.searchParams.has("t")){',
      '        p.searchParams.set("t", __tok);',
      '        return p.toString();',
      '      }',
      '      return s;',
      '    }catch(_){ return u; }',
      '  }',
      '  var __origFetch = self.fetch;',
      '  if(typeof __origFetch === "function"){',
      '    self.fetch = function(input, init){',
      '      var rawUrl = typeof input === "string" ? input : (input && input.url ? input.url : "");',
      '      var nextUrl = __rewrite(rawUrl);',
      '      var opts = init ? Object.assign({}, init) : {};',
      '      if(__tok && ((__base && nextUrl.indexOf(__base) === 0) || (!__base && nextUrl.indexOf("/packs-serve/") >= 0))){',
      '        var h = new Headers(opts.headers || (input && input.headers) || {});',
      '        if(!h.has(__hdr)) h.set(__hdr, __tok);',
      '        opts.headers = h;',
      '      }',
      '      if(typeof input === "string") return __origFetch.call(this, nextUrl, opts);',
      '      if(nextUrl !== rawUrl) return __origFetch.call(this, new Request(nextUrl, input), opts);',
      '      return __origFetch.call(this, input, opts);',
      '    };',
      '  }',
      '  var __origImport = self.importScripts;',
      '  if(typeof __origImport === "function"){',
      '    self.importScripts = function(){',
      '      var args = Array.prototype.map.call(arguments, __rewrite);',
      '      return __origImport.apply(this, args);',
      '    };',
      '  }',
      '})();\n'
    ].join('\n');
    const blob = new Blob([preamble, code], { type: 'application/javascript' });
    const objUrl = URL.createObjectURL(blob);
    return {
      url: objUrl,
      revoke: () => { try { URL.revokeObjectURL(objUrl); } catch (_) {} }
    };
  }

  // ============================================================================

  function buildFFmpegWasmArgs(op, inName, outName, params) {
    const p = params || {};
    if (op === 'trim') {
      const args = [];
      if (p.startTime) args.push('-ss', String(p.startTime));
      args.push('-i', inName);
      if (p.duration) args.push('-t', String(p.duration));
      args.push('-c', 'copy', outName);
      return args;
    }
    if (op === 'extract-audio') {
      return ['-i', inName, '-vn', outName];
    }
    if (op === 'gif') {
      const args = [];
      if (p.startTime) args.push('-ss', String(p.startTime));
      args.push('-i', inName);
      if (p.duration) args.push('-t', String(p.duration));
      const fps = Math.max(2, Math.min(30, Number(p.fps) || 12));
      const width = Math.max(120, Math.min(1280, Number(p.width) || 480));
      args.push('-vf', 'fps=' + fps + ',scale=' + width + ':-1:flags=lanczos', outName);
      return args;
    }
    if (op === 'compress') {
      const crf = Math.max(18, Math.min(40, Number(p.crf) || 28));
      return ['-i', inName, '-crf', String(crf), '-preset', String(p.preset || 'fast'), outName];
    }
    return ['-i', inName, outName];
  }

  function guessMediaMime(ext) {
    const e = String(ext || '').toLowerCase().replace(/^\./, '');
    const map = {
      mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
      mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac',
      gif: 'image/gif'
    };
    return map[e] || 'application/octet-stream';
  }

  function buildCleanExportedSiteHtml(bodyHtml, cssText, opts) {
    const o = opts || {};
    const title = escapeXml(o.title || 'Mi sitio Click2Read');
    const customLink = o.preserveCustomCSS ? '  <link rel="stylesheet" href="custom.css">\n' : '';
    return [
      '<!doctype html>',
      '<html lang="es">',
      '<head>',
      '  <meta charset="utf-8">',
      '  <meta name="viewport" content="width=device-width,initial-scale=1">',
      '  <title>' + title + '</title>',
      '  <style>',
      String(cssText || '').replace(/<\/?style/gi, ''),
      '  </style>',
      customLink + '</head>',
      '<body>',
      String(bodyHtml || '').replace(/<script\b[\s\S]*?<\/script>/gi, ''),
      '</body>',
      '</html>'
    ].join('\n');
  }


  let _syncSendToHook = null;
  function setSyncSendToHook(fn) { _syncSendToHook = typeof fn === 'function' ? fn : null; }

  function populateFolderFileSelect(doc, selectEl, opts, allowedExts) {
    const adapter = getFileAdapter(opts);
    const st = global.Click2ReadExplorer && global.Click2ReadExplorer._ctx && global.Click2ReadExplorer._ctx.st;
    const hasExplicitRoot = Boolean(opts && opts.root);
    const root = hasExplicitRoot ? String(opts.root) : ((st && st.root) ? String(st.root) : resolveActiveRoot(opts));
    if (!adapter || typeof adapter.list !== 'function' || !root) return;
    const extSet = new Set((allowedExts || []).map((e) => e.toLowerCase()));
    const dir = (opts && opts.dir !== undefined)
      ? String(opts.dir || '')
      : ((!hasExplicitRoot && st && st.root && st.dir) ? String(st.dir) : '');
    adapter.list(root, { dir: dir, limit: 200 }).then((res) => {
      const entries = (res && res.entries) || [];
      const matching = entries.filter((e) => {
        if (!e || e.isDir) return false;
        if (extSet.size === 0) return true;
        const m = String(e.name || '').toLowerCase().match(/\.[^.]+$/);
        return m ? extSet.has(m[0]) : false;
      });
      matching.forEach((e) => {
        const opt = el(doc, 'option', { value: e.relPath, textContent: '📁 ' + e.name });
        if (opts && opts.relPath === e.relPath) opt.selected = true;
        selectEl.appendChild(opt);
      });
    }).catch(() => {});
  }

  function makeProgressWidget(doc) {
    const wrap = el(doc, 'div', { className: 'click2read-progress-wrap hidden' });
    const bar = el(doc, 'div', { className: 'click2read-progress-bar' });
    wrap.appendChild(bar);
    return {
      wrap: wrap,
      set: function (pct) {
        const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
        wrap.className = 'click2read-progress-wrap';
        bar.style.width = clamped + '%';
      },
      hide: function () {
        wrap.className = 'click2read-progress-wrap hidden';
        bar.style.width = '0%';
      }
    };
  }

  const __clientExports = {
    setSyncSendToHook: setSyncSendToHook,
    populateFolderFileSelect: populateFolderFileSelect,
    makeProgressWidget: makeProgressWidget,
    OFFICIAL_PACKS: OFFICIAL_PACKS,
    PACK_RUNTIME_ASSETS: PACK_RUNTIME_ASSETS,
    PACK_UX_META: PACK_UX_META,
    FFMPEG_OPERATIONS: FFMPEG_OPERATIONS,
    el: el,
    clearNode: clearNode,
    validateRelPackPath: validateRelPackPath,
    bytesToBase64: bytesToBase64,
    base64ToBytes: base64ToBytes,
    stampNow: stampNow,
    makeSuffixedRelPath: makeSuffixedRelPath,
    triggerLocalDownload: triggerLocalDownload,
    getFileAdapter: getFileAdapter,
    resolveActiveRoot: resolveActiveRoot,
    saveTextCopySafe: saveTextCopySafe,
    saveBinaryCopySafe: saveBinaryCopySafe,
    fetchLocalFileArrayBuffer: fetchLocalFileArrayBuffer,
    encodeWavFromPCM: encodeWavFromPCM,
    sliceAudioBufferToWav: sliceAudioBufferToWav,
    sanitizeColor: sanitizeColor,
    exportExcalidrawJSON: exportExcalidrawJSON,
    parseExcalidrawJSON: parseExcalidrawJSON,
    escapeXml: escapeXml,
    renderSketchElementsToSVG: renderSketchElementsToSVG,
    detectRuntimeEnv: detectRuntimeEnv,
    checkEnvironmentCompatibility: checkEnvironmentCompatibility,
    packRamEstimateMb: packRamEstimateMb,
    buildConfirmInstallMessage: buildConfirmInstallMessage,
    buildConfirmEnableAndOpenMessage: buildConfirmEnableAndOpenMessage,
    createPacksClient: createPacksClient,
    buildFFmpegRunPayload: buildFFmpegRunPayload,
    buildFFmpegWasmArgs: buildFFmpegWasmArgs,
    guessMediaMime: guessMediaMime,
    YjsRelayClient: YjsRelayClient,
    createYjsCollabSession: createYjsCollabSession,
    buildCleanExportedSiteHtml: buildCleanExportedSiteHtml,
    loadPackScript: loadPackScript,
    loadPackCSS: loadPackCSS,
    fetchPackAssetBlobUrl: fetchPackAssetBlobUrl,
    createTokenizedWorkerBlobUrl: createTokenizedWorkerBlobUrl,
    registerActiveSuite: registerActiveSuite,
    destroySuite: destroySuite,
    destroyAllSuites: destroyAllSuites,
    packStateCache: packStateCache
  };

  global.__Click2ReadPacksClient = __clientExports;
  if (typeof module === 'object' && module.exports) {
    module.exports = __clientExports;
  }
})(typeof window !== 'undefined' ? window : globalThis);
