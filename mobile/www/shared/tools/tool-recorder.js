'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

/* Módulo de herramienta local Fider: recorder */
(function (global) {
  'use strict';

  function init(C) {
    const fmtSize = C.fmtSize;
    const joinRelPath = C.joinRelPath;
    const FiderSendTo = C.FiderSendTo;
    const ToolsAPI = C.ToolsAPI;
    const showToast = C.showToast;
    const triggerDownloadBlob = C.triggerDownloadBlob;
    const getActiveExplorerContext = C.getActiveExplorerContext;
    const el = C.el;
    const makeInfoNote = C.makeInfoNote;

  // 14. PANEL: GRABADOR PANTALLA / CÁMARA / MICRÓFONO (MediaRecorder -> .webm)
  // ==========================================================================

  function detectRecorderSupport() {
    const hasMediaRecorder = typeof global.MediaRecorder !== 'undefined';
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    const md = nav && nav.mediaDevices;
    const hasCameraMic = !!(md && typeof md.getUserMedia === 'function');
    const hasScreen = !!(md && typeof md.getDisplayMedia === 'function');
    let preferredVideoMime = '';
    let preferredAudioMime = '';
    if (hasMediaRecorder && typeof global.MediaRecorder.isTypeSupported === 'function') {
      const vCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      preferredVideoMime = vCandidates.find((m) => global.MediaRecorder.isTypeSupported(m)) || '';
      const aCandidates = ['audio/webm;codecs=opus', 'audio/webm'];
      preferredAudioMime = aCandidates.find((m) => global.MediaRecorder.isTypeSupported(m)) || '';
    }
    return {
      supported: hasMediaRecorder && (hasCameraMic || hasScreen),
      hasMediaRecorder,
      hasCameraMic,
      hasScreen,
      preferredVideoMime,
      preferredAudioMime
    };
  }

  function renderRecorderPanel(host, opts) {
    const o = opts || {};
    const ctx = getActiveExplorerContext();
    const root = o.root || ctx.root;
    const sup = detectRecorderSupport();

    host.textContent = '';
    host.appendChild(makeInfoNote(
      uiText('Grabador local (Pantalla / Cámara / Micrófono):'),
      uiText('Usa la API nativa MediaRecorder del navegador. Todo queda en tu dispositivo y se guarda como copia .webm en la carpeta activa.')
    ));

    if (!sup.supported) {
      host.appendChild(makeInfoNote(
        uiText('No disponible en este navegador:'),
        uiText('Tu navegador o WebView actual no expone MediaRecorder/mediaDevices. Abrí Fider en un escritorio moderno (Edge/Chrome/Firefox) para grabar pantalla, cámara o micrófono.')
      ));
      return () => {};
    }

    const bar = el('div', 'v-toolbar');
    const modeSel = el('select', 'aero-select sm');
    if (sup.hasScreen) {
      const op = el('option', '', uiText('🖥 Pantalla (video + audio)'));
      op.value = 'screen';
      modeSel.appendChild(op);
    }
    if (sup.hasCameraMic) {
      const opCam = el('option', '', uiText('📷 Cámara + Micrófono'));
      opCam.value = 'camera';
      const opMic = el('option', '', uiText('🎙 Solo Micrófono'));
      opMic.value = 'mic';
      modeSel.append(opCam, opMic);
    }

    const btnStart = el('button', 'pill-btn red sm', uiText('● Iniciar grabación'));
    btnStart.type = 'button';
    const btnStop = el('button', 'pill-btn silver sm', uiText('■ Detener'));
    btnStop.type = 'button';
    btnStop.disabled = true;
    const btnSave = el('button', 'pill-btn green sm', uiText('💾 Guardar .webm en carpeta'));
    btnSave.type = 'button';
    btnSave.disabled = true;
    const btnSend = el('button', 'btn small', uiText('➜ Enviar a…'));
    btnSend.type = 'button';
    btnSend.disabled = true;
    const timerBadge = el('span', 'filter-chip', '00:00');
    bar.append(modeSel, btnStart, btnStop, timerBadge, btnSave, btnSend);

    const previewBox = el('div', 'v-subpanel');
    const videoEl = el('video');
    videoEl.controls = true;
    videoEl.playsInline = true;
    videoEl.style.width = '100%';
    videoEl.style.maxHeight = '360px';
    videoEl.style.borderRadius = '8px';
    videoEl.style.background = '#0d1b2a';
    previewBox.appendChild(videoEl);

    const sendHost = el('div');
    host.append(bar, previewBox, sendHost);

    let stream = null;
    let recorder = null;
    let chunks = [];
    let recordedBlob = null;
    let recordedName = '';
    let previewUrl = '';
    let timerInt = null;
    let startedAt = 0;

    function stopTracks() {
      if (timerInt) { clearInterval(timerInt); timerInt = null; }
      if (stream) {
        stream.getTracks().forEach((tr) => { try { tr.stop(); } catch (_e) {} });
        stream = null;
      }
    }

    function cleanup() {
      if (recorder && recorder.state !== 'inactive') {
        try { recorder.stop(); } catch (_e) {}
      }
      stopTracks();
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        previewUrl = '';
      }
    }

    btnStart.onclick = async () => {
      cleanup();
      chunks = [];
      recordedBlob = null;
      btnSave.disabled = true;
      btnSend.disabled = true;
      const mode = modeSel.value;
      try {
        if (mode === 'screen') {
          stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        } else if (mode === 'camera') {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        } else {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        }
        videoEl.srcObject = stream;
        videoEl.muted = true;
        videoEl.play().catch(() => {});

        const mime = mode === 'mic' ? sup.preferredAudioMime : sup.preferredVideoMime;
        recorder = mime ? new global.MediaRecorder(stream, { mimeType: mime }) : new global.MediaRecorder(stream);
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onstop = () => {
          stopTracks();
          const finalMime = mime || (mode === 'mic' ? 'audio/webm' : 'video/webm');
          recordedBlob = new Blob(chunks, { type: finalMime });
          const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
          recordedName = 'grabacion-' + mode + '-' + stamp + '.webm';
          videoEl.srcObject = null;
          videoEl.muted = false;
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          previewUrl = URL.createObjectURL(recordedBlob);
          videoEl.src = previewUrl;
          btnStart.disabled = false;
          btnStop.disabled = true;
          btnSave.disabled = false;
          btnSend.disabled = false;
          showToast(uiText('Grabación lista (') + fmtSize(recordedBlob.size) + ').');
        };

        // Si el usuario detiene desde la barra nativa de compartir pantalla.
        stream.getTracks().forEach((tr) => {
          tr.onended = () => {
            if (recorder && recorder.state !== 'inactive') recorder.stop();
          };
        });

        startedAt = Date.now();
        timerInt = setInterval(() => {
          const sec = Math.floor((Date.now() - startedAt) / 1000);
          timerBadge.textContent = String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
        }, 500);
        recorder.start(500);
        btnStart.disabled = true;
        btnStop.disabled = false;
      } catch (err) {
        stopTracks();
        showToast(uiText('No se pudo iniciar la grabación: ') + err.message);
      }
    };

    btnStop.onclick = () => {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    };

    btnSave.onclick = async () => {
      if (!recordedBlob) return;
      btnSave.disabled = true;
      try {
        const bytes = new Uint8Array(await recordedBlob.arrayBuffer());
        const targetRel = joinRelPath(ctx.dir, recordedName);
        if (root) {
          await ToolsAPI.saveBinaryCopy(root, targetRel, bytes, uiText('grabación local MediaRecorder'));
          showToast(uiText('Grabación guardada en: ') + targetRel);
          if (ctx.refresh) ctx.refresh();
        } else {
          triggerDownloadBlob(recordedBlob, recordedName);
        }
      } catch (err) {
        showToast(err.message);
      } finally {
        btnSave.disabled = false;
      }
    };

    btnSend.onclick = () => {
      if (!recordedBlob) return;
      FiderSendTo.openMenu({ blob: recordedBlob, name: recordedName, mime: recordedBlob.type, root }, sendHost);
    };

    return cleanup;
  }

  // ==========================================================================

    return {
      detectRecorderSupport,
      renderRecorderPanel
    };
  }

  global.__FiderToolFactories = global.__FiderToolFactories || {};
  global.__FiderToolFactories['recorder'] = init;
  if (typeof module !== 'undefined' && module.exports) module.exports = init;
})(typeof window !== 'undefined' ? window : globalThis);
