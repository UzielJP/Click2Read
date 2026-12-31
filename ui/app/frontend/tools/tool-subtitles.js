'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

/* Módulo de herramienta local Fider: subtitles */
(function (global) {
  'use strict';

  function init(C) {
    const joinRelPath = C.joinRelPath;
    const baseOfRel = C.baseOfRel;
    const FiderSendTo = C.FiderSendTo;
    const ToolsAPI = C.ToolsAPI;
    const showToast = C.showToast;
    const triggerDownloadBlob = C.triggerDownloadBlob;
    const getActiveExplorerContext = C.getActiveExplorerContext;
    const el = C.el;
    const makeInfoNote = C.makeInfoNote;

  // 4. EDITOR DE SUBTÍTULOS (.srt / .vtt)
  // ==========================================================================

  function parseTimestampMs(raw) {
    const s = String(raw || '').trim();
    const mFull = s.match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
    if (mFull) {
      const h = Number(mFull[1]);
      const min = Number(mFull[2]);
      const sec = Number(mFull[3]);
      const ms = Number(mFull[4].padEnd(3, '0'));
      if (min > 59 || sec > 59) return NaN;
      return ((h * 60 + min) * 60 + sec) * 1000 + ms;
    }
    const mShort = s.match(/^(\d{1,2}):(\d{2})\.(\d{1,3})$/);
    if (mShort) {
      const min = Number(mShort[1]);
      const sec = Number(mShort[2]);
      const ms = Number(mShort[3].padEnd(3, '0'));
      if (min > 59 || sec > 59) return NaN;
      return (min * 60 + sec) * 1000 + ms;
    }
    return NaN;
  }

  function formatTimestampMs(ms, format) {
    const safe = Math.max(0, Math.round(Number(ms) || 0));
    const h = Math.floor(safe / 3600000);
    const min = Math.floor((safe % 3600000) / 60000);
    const sec = Math.floor((safe % 60000) / 1000);
    const rem = safe % 1000;
    const sep = String(format || 'srt').toLowerCase() === 'vtt' ? '.' : ',';
    return (
      String(h).padStart(2, '0') + ':' +
      String(min).padStart(2, '0') + ':' +
      String(sec).padStart(2, '0') + sep +
      String(rem).padStart(3, '0')
    );
  }

  function parseSubtitles(rawText, formatHint) {
    const cleaned = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const trimmedStart = cleaned.trimStart();
    let format = String(formatHint || '').toLowerCase();
    if (trimmedStart.startsWith('WEBVTT')) {
      format = 'vtt';
    } else if (format !== 'vtt') {
      format = 'srt';
    }

    const blocks = cleaned.split(/\n{2,}/);
    const cues = [];
    for (let b = 0; b < blocks.length; b++) {
      const lines = blocks[b].split('\n');
      while (lines.length && lines[0].trim() === '') lines.shift();
      while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
      if (lines.length === 0) continue;

      if (b === 0 && /^WEBVTT(\s|$)/i.test(lines[0])) {
        lines.shift();
        while (lines.length && !lines[0].includes('-->')) {
          if (lines.length > 1 && lines[1].includes('-->')) break;
          lines.shift();
        }
        if (lines.length === 0) continue;
      }
      if (/^(NOTE|STYLE|REGION)(\s|$)/i.test(lines[0])) continue;

      let timeLineIdx = -1;
      for (let i = 0; i < Math.min(2, lines.length); i++) {
        if (lines[i].includes('-->')) {
          timeLineIdx = i;
          break;
        }
      }
      if (timeLineIdx < 0) continue;

      const id = timeLineIdx === 1 ? lines[0].trim() : '';
      const timeParts = lines[timeLineIdx].split('-->');
      if (timeParts.length < 2) continue;
      const startToken = timeParts[0].trim();
      const endTokens = timeParts[1].trim().split(/\s+/);
      const endToken = endTokens[0] || '';
      const settings = endTokens.slice(1).join(' ');

      const startMs = parseTimestampMs(startToken);
      const endMs = parseTimestampMs(endToken);
      const text = lines.slice(timeLineIdx + 1).join('\n');

      cues.push({
        index: cues.length + 1,
        id,
        startMs,
        endMs,
        settings,
        text
      });
    }
    return { format, cues };
  }

  function shiftSubtitles(cues, deltaMs) {
    const delta = Math.round(Number(deltaMs) || 0);
    return (Array.isArray(cues) ? cues : []).map((cue, idx) => ({
      index: idx + 1,
      id: cue.id || '',
      startMs: Math.max(0, Math.round((Number(cue.startMs) || 0) + delta)),
      endMs: Math.max(0, Math.round((Number(cue.endMs) || 0) + delta)),
      settings: cue.settings || '',
      text: String(cue.text == null ? '' : cue.text)
    }));
  }

  function validateSubtitles(cues) {
    const list = Array.isArray(cues) ? cues : [];
    const errors = [];
    const warnings = [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const num = i + 1;
      if (!Number.isFinite(c.startMs) || !Number.isFinite(c.endMs)) {
        errors.push({ cueIndex: num, message: uiText('Marca de tiempo inválida en el bloque #') + num });
        continue;
      }
      if (c.startMs < 0) {
        errors.push({ cueIndex: num, message: uiText('Inicio negativo en el bloque #') + num });
      }
      if (c.endMs <= c.startMs) {
        errors.push({ cueIndex: num, message: uiText('El tiempo de fin debe ser mayor al inicio en el bloque #') + num });
      }
      if (i > 0 && Number.isFinite(list[i - 1].endMs) && c.startMs < list[i - 1].endMs) {
        warnings.push({ cueIndex: num, message: uiText('El bloque #') + num + uiText(' se solapa con el bloque #') + (num - 1) });
      }
      if (!String(c.text || '').trim()) {
        warnings.push({ cueIndex: num, message: uiText('Texto vacío en el bloque #') + num });
      }
    }
    return { valid: errors.length === 0, errors, warnings };
  }

  function serializeSubtitles(cues, format) {
    const fmt = String(format || 'srt').toLowerCase() === 'vtt' ? 'vtt' : 'srt';
    const list = Array.isArray(cues) ? cues : [];
    const blocks = list.map((c, idx) => {
      const startStr = formatTimestampMs(c.startMs, fmt);
      const endStr = formatTimestampMs(c.endMs, fmt);
      const settingsSuffix = fmt === 'vtt' && c.settings ? ' ' + c.settings : '';
      const timeLine = startStr + ' --> ' + endStr + settingsSuffix;
      const body = String(c.text == null ? '' : c.text);
      if (fmt === 'vtt') {
        return (c.id ? c.id + '\n' : '') + timeLine + '\n' + body;
      }
      return String(idx + 1) + '\n' + timeLine + '\n' + body;
    });
    if (fmt === 'vtt') {
      return 'WEBVTT\n\n' + blocks.join('\n\n') + (blocks.length ? '\n' : '');
    }
    return blocks.join('\n\n') + (blocks.length ? '\n' : '');
  }

  // ==========================================================================

  // 13. PANEL: EDITOR DE SUBTÍTULOS (.srt / .vtt)
  // ==========================================================================

  function renderSubtitlePanel(host, opts) {
    const o = opts || {};
    const ctx = getActiveExplorerContext();
    const root = o.root || ctx.root;
    let relPath = (o.payload && o.payload.relPath) || o.relPath || '';
    let expectedVersion = o.expectedVersion || '';
    let state = { format: 'srt', cues: [] };

    host.textContent = '';
    host.appendChild(makeInfoNote(
      uiText('Editor de subtítulos (.srt / .vtt):'),
      uiText('Editá cada bloque inline, desplazá todos los tiempos en milisegundos, validá solapamientos y guardá con respaldo automático en el historial de Fider.')
    ));

    const bar = el('div', 'v-toolbar');
    const filePicker = el('input');
    filePicker.type = 'file';
    filePicker.accept = '.srt,.vtt,text/plain';
    const fmtSel = el('select', 'aero-select sm');
    [['srt', uiText('Formato SRT')], ['vtt', uiText('Formato WebVTT')]].forEach(([v, l]) => {
      const opt = el('option', '', l);
      opt.value = v;
      fmtSel.appendChild(opt);
    });
    const shiftIn = el('input', 'aero-input sm');
    shiftIn.type = 'number';
    shiftIn.value = '500';
    shiftIn.style.width = '96px';
    shiftIn.title = uiText('Desplazamiento en milisegundos (+ o -)');
    const btnShift = el('button', 'btn small', uiText('⏱ Desplazar ms'));
    btnShift.type = 'button';
    const btnAddCue = el('button', 'btn small', uiText('＋ Bloque'));
    btnAddCue.type = 'button';
    const btnSave = el('button', 'pill-btn green sm', uiText('💾 Guardar con respaldo'));
    btnSave.type = 'button';
    const btnSend = el('button', 'btn small', uiText('➜ Enviar a…'));
    btnSend.type = 'button';
    bar.append(filePicker, fmtSel, shiftIn, btnShift, btnAddCue, btnSave, btnSend);

    const quickShift = el('div', 'v-toolbar');
    [-1000, -250, 250, 1000].forEach((ms) => {
      const b = el('button', 'btn small', (ms > 0 ? '+' : '') + ms + ' ms');
      b.type = 'button';
      b.onclick = () => {
        state.cues = shiftSubtitles(state.cues, ms);
        renderCues();
      };
      quickShift.appendChild(b);
    });

    const valBanner = el('div', 'muted-note');
    valBanner.style.marginBottom = '8px';
    const cuesHost = el('div', 'v-subpanel');
    cuesHost.style.maxHeight = '420px';
    cuesHost.style.overflow = 'auto';
    const sendHost = el('div');

    host.append(bar, quickShift, valBanner, cuesHost, sendHost);

    function updateValidation() {
      const v = validateSubtitles(state.cues);
      if (v.valid && v.warnings.length === 0) {
        valBanner.textContent = '✓ ' + state.cues.length + uiText(' bloque(s) válidos (') + state.format.toUpperCase() + ').';
        valBanner.style.color = '#166534';
      } else if (!v.valid) {
        valBanner.textContent = '⚠ ' + v.errors.length + ' error(es): ' + v.errors[0].message;
        valBanner.style.color = '#b91c1c';
      } else {
        valBanner.textContent = 'ℹ ' + v.warnings.length + ' aviso(s): ' + v.warnings[0].message;
        valBanner.style.color = '#92400e';
      }
      return v;
    }

    function renderCues() {
      cuesHost.textContent = '';
      fmtSel.value = state.format;
      updateValidation();
      if (state.cues.length === 0) {
        cuesHost.appendChild(el('div', 'muted-note', uiText('Cargá un archivo .srt/.vtt o agregá un bloque nuevo.')));
        return;
      }
      state.cues.forEach((cue, idx) => {
        const row = el('div', 'v-hist-row');
        row.style.flexDirection = 'column';
        row.style.alignItems = 'stretch';

        const top = el('div', 'v-toolbar');
        top.style.marginBottom = '4px';
        const startIn = el('input', 'aero-input sm');
        startIn.value = formatTimestampMs(cue.startMs, state.format);
        startIn.style.width = '122px';
        startIn.onchange = () => {
          cue.startMs = parseTimestampMs(startIn.value);
          updateValidation();
        };
        const endIn = el('input', 'aero-input sm');
        endIn.value = formatTimestampMs(cue.endMs, state.format);
        endIn.style.width = '122px';
        endIn.onchange = () => {
          cue.endMs = parseTimestampMs(endIn.value);
          updateValidation();
        };
        const btnDel = el('button', 'btn small', '✕');
        btnDel.type = 'button';
        btnDel.title = uiText('Eliminar bloque');
        btnDel.onclick = () => {
          state.cues.splice(idx, 1);
          renderCues();
        };
        top.append(el('strong', '', '#' + (idx + 1)), startIn, el('span', '', '→'), endIn, btnDel);

        const ta = el('textarea', 'aero-input sm');
        ta.rows = 2;
        ta.value = cue.text;
        ta.oninput = () => {
          cue.text = ta.value;
          updateValidation();
        };
        row.append(top, ta);
        cuesHost.appendChild(row);
      });
    }

    fmtSel.onchange = () => {
      state.format = fmtSel.value;
      renderCues();
    };
    btnShift.onclick = () => {
      state.cues = shiftSubtitles(state.cues, Number(shiftIn.value) || 0);
      renderCues();
    };
    btnAddCue.onclick = () => {
      const lastEnd = state.cues.length ? (Number(state.cues[state.cues.length - 1].endMs) || 0) : 0;
      state.cues.push({ index: state.cues.length + 1, id: '', startMs: lastEnd + 200, endMs: lastEnd + 2500, settings: '', text: '' });
      renderCues();
    };

    filePicker.onchange = async () => {
      const f = filePicker.files && filePicker.files[0];
      if (!f) return;
      const hint = f.name.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt';
      state = parseSubtitles(await f.text(), hint);
      relPath = joinRelPath(ctx.dir, f.name);
      renderCues();
    };

    btnSave.onclick = async () => {
      const v = updateValidation();
      if (!v.valid) { showToast(uiText('Corregí los errores de tiempo antes de guardar.')); return; }
      const output = serializeSubtitles(state.cues, state.format);
      const targetRel = relPath || joinRelPath(ctx.dir, 'subtitulos.' + state.format);
      if (root) {
        try {
          const res = await ToolsAPI.saveTextWithBackup(root, targetRel, output, {
            expectedVersion,
            keepConflictCopy: true,
            note: uiText('edición de subtítulos (') + state.format + ')'
          });
          if (res && res.entry && res.entry.version) expectedVersion = res.entry.version;
          showToast(uiText('Subtítulos guardados con respaldo en historial: ') + targetRel);
          if (ctx.refresh) ctx.refresh();
        } catch (err) {
          showToast(err.message);
        }
      } else {
        triggerDownloadBlob(new Blob([output], { type: 'text/plain;charset=utf-8' }), baseOfRel(targetRel));
      }
    };

    btnSend.onclick = () => {
      const output = serializeSubtitles(state.cues, state.format);
      const name = baseOfRel(relPath) || ('subtitulos.' + state.format);
      FiderSendTo.openMenu({ text: output, name, mime: 'text/plain;charset=utf-8', root, relPath }, sendHost);
    };

    if (o.payload) {
      FiderSendTo.ensureText(o.payload)
        .then((txt) => {
          const hint = String(o.payload.name || relPath || '').toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt';
          state = parseSubtitles(txt, hint);
          renderCues();
        })
        .catch((err) => { valBanner.textContent = err.message; });
    } else {
      renderCues();
    }
  }

  // ==========================================================================

    return {
      parseTimestampMs,
      formatTimestampMs,
      parseSubtitles,
      shiftSubtitles,
      validateSubtitles,
      serializeSubtitles,
      renderSubtitlePanel
    };
  }

  global.__FiderToolFactories = global.__FiderToolFactories || {};
  global.__FiderToolFactories['subtitles'] = init;
  if (typeof module !== 'undefined' && module.exports) module.exports = init;
})(typeof window !== 'undefined' ? window : globalThis);
