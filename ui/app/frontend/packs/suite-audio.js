'use strict';
/* Suite modular bajo demanda: audio-studio (cargada solo al abrirla). */
(function (global) {
  'use strict';

  function createSuite(ctx) {
    const populateFolderFileSelect = ctx.populateFolderFileSelect;
    const PACK_RUNTIME_ASSETS = ctx.PACK_RUNTIME_ASSETS;
    const el = ctx.el;
    const clearNode = ctx.clearNode;
    const makeSuffixedRelPath = ctx.makeSuffixedRelPath;
    const triggerLocalDownload = ctx.triggerLocalDownload;
    const getFileAdapter = ctx.getFileAdapter;
    const resolveActiveRoot = ctx.resolveActiveRoot;
    const saveBinaryCopySafe = ctx.saveBinaryCopySafe;
    const fetchLocalFileArrayBuffer = ctx.fetchLocalFileArrayBuffer;
    const sliceAudioBufferToWav = ctx.sliceAudioBufferToWav;
    const loadPackScript = ctx.loadPackScript;

  // 10. SUITE 3: AUDIO STUDIO (WAVESURFER.JS + RECORTADOR REAL WAV PCM)
  // ============================================================================

  function mountAudioStudio(doc, host, pack, entryUrl, client, opts) {
    const assets = PACK_RUNTIME_ASSETS['audio-studio'];
    const notify = typeof opts.toast === 'function' ? opts.toast : () => {};
    let ws = null;
    let regionsPlugin = null;
    let activeRegion = null;
    let currentAudioArrayBuffer = null;
    let currentFileName = opts.relPath || opts.fileName || 'audio.wav';
    let audioObjUrl = '';
    let croppedObjUrl = '';
    let lastCroppedBytes = null;
    let audioCtx = null;

    const folderSel = el(doc, 'select', { className: 'aero-select sm', 'aria-label': 'Audio de la carpeta activa' }, [
      el(doc, 'option', { value: '', textContent: 'Elegir audio de la carpeta…' })
    ]);
    if (opts.relPath) {
      folderSel.appendChild(el(doc, 'option', { value: opts.relPath, textContent: '🎵 ' + opts.relPath, selected: true }));
    }
    populateFolderFileSelect(doc, folderSel, opts, ['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.flac', '.aac', '.opus']);

    const fileInput = el(doc, 'input', { type: 'file', accept: 'audio/*', 'aria-label': 'Cargar audio local' });
    const waveBox = el(doc, 'div', { className: 'click2read-wave-host', 'data-wavesurfer-mount': '1', textContent: 'Elegí un audio para renderizar la forma de onda con WaveSurfer.js.' });
    const timeLbl = el(doc, 'span', { className: 'muted-note', textContent: '00:00.0 / 00:00.0' });
    const zoomSlider = el(doc, 'input', { type: 'range', min: '10', max: '200', value: '40', title: 'Zoom de onda', 'aria-label': 'Zoom de forma de onda' });
    const startSec = el(doc, 'input', { type: 'number', className: 'aero-input sm', value: '0', min: '0', step: '0.1', style: { width: '88px' }, 'aria-label': 'Inicio de región en segundos' });
    const endSec = el(doc, 'input', { type: 'number', className: 'aero-input sm', value: '10', min: '0', step: '0.1', style: { width: '88px' }, 'aria-label': 'Fin de región en segundos' });
    const status = el(doc, 'div', { className: 'info-note', textContent: 'Arrastrá la región en la onda o ajustá Inicio/Fin para exportar un recorte WAV sin alterar el original.' });
    const croppedHost = el(doc, 'div', { className: 'v-subpanel hidden' });

    function fmtTime(sec) {
      const s = Math.max(0, Number(sec) || 0);
      const m = Math.floor(s / 60);
      const rem = (s % 60).toFixed(1).padStart(4, '0');
      return String(m).padStart(2, '0') + ':' + rem;
    }

    function syncRegionFromInputs() {
      if (!activeRegion) return;
      const s = Math.max(0, Number(startSec.value) || 0);
      const e = Math.max(s + 0.1, Number(endSec.value) || (s + 1));
      if (typeof activeRegion.setOptions === 'function') {
        activeRegion.setOptions({ start: s, end: e });
      }
    }
    startSec.onchange = syncRegionFromInputs;
    endSec.onchange = syncRegionFromInputs;

    async function loadAudioIntoWaveSurfer(arrayBuffer, name) {
      currentAudioArrayBuffer = arrayBuffer.slice(0);
      currentFileName = name || 'audio.wav';
      status.textContent = 'Cargando WaveSurfer.js offline…';
      await loadPackScript(client, 'audio-studio', assets.script, doc, opts);
      const wsNS = global.Click2ReadWaveSurfer || global.SuisoWaveSurfer;
      if (assets.regionsScript && !(wsNS && wsNS.RegionsPlugin) && !(global.WaveSurfer && global.WaveSurfer.Regions)) {
        try { await loadPackScript(client, 'audio-studio', assets.regionsScript, doc, opts); } catch (_) {}
      }
      const wsNS2 = global.Click2ReadWaveSurfer || global.SuisoWaveSurfer;
      const WS = (opts.wavesurfer) ||
        (wsNS2 && wsNS2.WaveSurfer) ||
        global.WaveSurfer;
      const RegionsMod = (wsNS2 && wsNS2.RegionsPlugin) ||
        (WS && WS.Regions) ||
        global.RegionsPlugin;
      if (!WS || typeof WS.create !== 'function') {
        throw new Error('WaveSurfer.js no se inicializó correctamente.');
      }

      if (ws) { try { ws.destroy(); } catch (_) {} ws = null; activeRegion = null; regionsPlugin = null; }
      clearNode(waveBox);

      const plugins = [];
      if (RegionsMod && typeof RegionsMod.create === 'function') {
        regionsPlugin = RegionsMod.create();
        plugins.push(regionsPlugin);
      }
      ws = WS.create({
        container: waveBox,
        waveColor: '#4da8e8',
        progressColor: '#1365ba',
        cursorColor: '#e0483a',
        height: 124,
        barWidth: 2,
        barRadius: 2,
        normalize: true,
        plugins: plugins
      });

      if (audioObjUrl) { try { URL.revokeObjectURL(audioObjUrl); } catch (_) {} }
      audioObjUrl = URL.createObjectURL(new Blob([arrayBuffer]));

      ws.on('ready', () => {
        const dur = Number(ws.getDuration()) || 10;
        const initEnd = Math.min(dur, Math.max(1, Number((dur * 0.5).toFixed(1))));
        startSec.value = '0';
        endSec.value = String(initEnd);
        timeLbl.textContent = '00:00.0 / ' + fmtTime(dur);
        if (regionsPlugin && typeof regionsPlugin.addRegion === 'function') {
          if (typeof regionsPlugin.clearRegions === 'function') regionsPlugin.clearRegions();
          activeRegion = regionsPlugin.addRegion({
            start: 0,
            end: initEnd,
            color: 'rgba(26, 125, 224, 0.24)',
            drag: true,
            resize: true
          });
          activeRegion.on('update-end', () => {
            startSec.value = activeRegion.start.toFixed(2);
            endSec.value = activeRegion.end.toFixed(2);
          });
        }
        status.textContent = 'Forma de onda lista (' + currentFileName + ' · ' + fmtTime(dur) + ').';
      });
      ws.on('timeupdate', (cur) => {
        const dur = ws ? ws.getDuration() : 0;
        timeLbl.textContent = fmtTime(cur) + ' / ' + fmtTime(dur);
      });
      await ws.load(audioObjUrl);
    }

    folderSel.onchange = async () => {
      if (!folderSel.value) return;
      try {
        const adapter = getFileAdapter(opts);
        const root = resolveActiveRoot(opts);
        const ab = await fetchLocalFileArrayBuffer(adapter.fileURL(root, folderSel.value, false), opts);
        await loadAudioIntoWaveSurfer(ab, folderSel.value);
      } catch (err) {
        status.textContent = 'Error cargando audio: ' + err.message;
      }
    };

    fileInput.onchange = async () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      try {
        await loadAudioIntoWaveSurfer(await f.arrayBuffer(), f.name);
      } catch (err) {
        status.textContent = 'Error cargando audio: ' + err.message;
      }
    };

    zoomSlider.oninput = () => {
      if (ws && typeof ws.zoom === 'function') {
        try { ws.zoom(Number(zoomSlider.value)); } catch (_) {}
      }
    };

    const btnPlay = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn blue sm',
      textContent: '▶ Reproducir / Pausa',
      onclick: () => { if (ws && typeof ws.playPause === 'function') ws.playPause(); }
    });
    const btnPlayReg = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn silver sm',
      textContent: '▶ Escuchar región',
      onclick: () => {
        if (activeRegion && typeof activeRegion.play === 'function') {
          activeRegion.play();
        } else if (ws && typeof ws.play === 'function') {
          ws.play(Number(startSec.value) || 0, Number(endSec.value) || undefined);
        }
      }
    });
    const btnStop = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn silver sm',
      textContent: '■ Detener',
      onclick: () => { if (ws && typeof ws.stop === 'function') ws.stop(); }
    });

    const btnCut = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn green sm',
      'data-action': 'audio-cut',
      textContent: 'Recortar y generar .wav',
      onclick: async () => {
        const s = Number(startSec.value) || 0;
        const e = Number(endSec.value) || 0;
        if (e <= s) {
          status.textContent = 'El fin de la región debe ser mayor al inicio.';
          return;
        }
        if (typeof opts.onRegionCut === 'function') opts.onRegionCut({ start: s, end: e });
        if (!currentAudioArrayBuffer) {
          status.textContent = 'Región seleccionada: ' + s + 's → ' + e + 's. Cargá un archivo de audio para exportar el .wav.';
          return;
        }
        try {
          status.textContent = 'Decodificando PCM y generando recorte WAV (' + s + 's → ' + e + 's)…';
          const AudioCtx = global.AudioContext || global.webkitAudioContext;
          if (!AudioCtx) throw new Error('Web Audio API (AudioContext) no disponible.');
          if (!audioCtx) audioCtx = new AudioCtx();
          const decoded = await audioCtx.decodeAudioData(currentAudioArrayBuffer.slice(0));
          const cropped = sliceAudioBufferToWav(decoded, s, e);
          lastCroppedBytes = cropped.bytes;
          const wavBlob = new Blob([cropped.bytes], { type: 'audio/wav' });
          if (croppedObjUrl) { try { URL.revokeObjectURL(croppedObjUrl); } catch (_) {} }
          croppedObjUrl = URL.createObjectURL(wavBlob);

          clearNode(croppedHost);
          croppedHost.className = 'v-subpanel';
          croppedHost.appendChild(el(doc, 'strong', { textContent: 'Recorte WAV listo (' + cropped.durationSec.toFixed(2) + 's · ' + cropped.sampleRate + ' Hz · ' + cropped.channels + ' canal(es) · ' + Math.round(cropped.bytes.byteLength / 1024) + ' KB)' }));
          croppedHost.appendChild(el(doc, 'audio', { controls: 'true', src: croppedObjUrl, style: { width: '100%', marginTop: '6px' } }));
          croppedHost.appendChild(el(doc, 'div', { className: 'v-toolbar', style: { marginTop: '8px' } }, [
            el(doc, 'button', {
              type: 'button',
              className: 'pill-btn green sm',
              textContent: 'Guardar copia .wav en carpeta',
              onclick: async () => {
                const outRel = makeSuffixedRelPath(currentFileName, 'recorte', '.wav');
                const res = await saveBinaryCopySafe(opts, outRel, lastCroppedBytes, 'audio/wav', 'audio recortado en Audio Studio');
                status.textContent = 'Recorte guardado en ' + res.relPath + ' (original intacto).';
              }
            }),
            el(doc, 'button', {
              type: 'button',
              className: 'pill-btn silver sm',
              textContent: 'Descargar .wav',
              onclick: () => triggerLocalDownload(wavBlob, makeSuffixedRelPath(currentFileName, 'recorte', '.wav').split('/').pop(), 'audio/wav')
            })
          ]));
          status.textContent = 'Recorte WAV generado localmente sin pérdida PCM (' + s + 's → ' + e + 's).';
        } catch (err) {
          status.textContent = 'Error recortando audio: ' + (err && err.message ? err.message : String(err));
          notify(status.textContent);
        }
      }
    });

    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [folderSel, fileInput]));
    host.appendChild(waveBox);
    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [
      btnPlay, btnPlayReg, btnStop, timeLbl,
      el(doc, 'span', { className: 'muted-note', textContent: 'Zoom:' }), zoomSlider
    ]));
    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [
      el(doc, 'span', { className: 'muted-note', textContent: 'Inicio (s):' }), startSec,
      el(doc, 'span', { className: 'muted-note', textContent: 'Fin (s):' }), endSec,
      btnCut
    ]));
    host.appendChild(status);
    host.appendChild(croppedHost);

    // Auto-cargar si llegó desde visor de audio
    if (opts.fileUrl || (opts.relPath && getFileAdapter(opts) && resolveActiveRoot(opts))) {
      const adapter = getFileAdapter(opts);
      const url = opts.fileUrl || adapter.fileURL(resolveActiveRoot(opts), opts.relPath, false);
      fetchLocalFileArrayBuffer(url, opts)
        .then((ab) => loadAudioIntoWaveSurfer(ab, opts.relPath || opts.fileName))
        .catch((err) => { status.textContent = 'Listo para abrir audio (' + err.message + ').'; });
    }

    return {
      getRegion: () => ({ start: Number(startSec.value) || 0, end: Number(endSec.value) || 0 }),
      destroy: () => {
        if (ws) { try { ws.destroy(); } catch (_) {} ws = null; }
        activeRegion = null;
        regionsPlugin = null;
        if (audioCtx && typeof audioCtx.close === 'function') { try { audioCtx.close(); } catch (_) {} audioCtx = null; }
        if (audioObjUrl) { try { URL.revokeObjectURL(audioObjUrl); } catch (_) {} audioObjUrl = ''; }
        if (croppedObjUrl) { try { URL.revokeObjectURL(croppedObjUrl); } catch (_) {} croppedObjUrl = ''; }
      }
    };
  }

  // ============================================================================

    return mountAudioStudio;
  }

  global.__Click2ReadPacksSuiteFactories = global.__Click2ReadPacksSuiteFactories || {};
  global.__Click2ReadPacksSuiteFactories['audio-studio'] = createSuite;
  if (typeof module === 'object' && module.exports) {
    module.exports = createSuite;
  }
})(typeof window !== 'undefined' ? window : globalThis);
