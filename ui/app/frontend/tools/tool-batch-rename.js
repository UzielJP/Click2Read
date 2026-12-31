'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

/* Módulo de herramienta local Fider: batchRename */
(function (global) {
  'use strict';

  function init(C) {
    const WIN_RESERVED = C.WIN_RESERVED;
    const joinRelPath = C.joinRelPath;
    const dirOfRel = C.dirOfRel;
    const baseOfRel = C.baseOfRel;
    const splitStemExt = C.splitStemExt;
    const ToolsAPI = C.ToolsAPI;
    const showToast = C.showToast;
    const getActiveExplorerContext = C.getActiveExplorerContext;
    const el = C.el;
    const makeInfoNote = C.makeInfoNote;
    const makeLabeledInput = C.makeLabeledInput;

  // 2. BATCH RENAME (reglas deterministas espejo del motor Go)
  // ==========================================================================

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function joinSlugWords(str, sep) {
    const chars = Array.from(String(str || ''));
    let out = '';
    let prevSep = true;
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (/\s/.test(ch) || ch === '-' || ch === '_') {
        if (!prevSep) {
          out += sep;
          prevSep = true;
        }
        continue;
      }
      const isUpper = ch !== ch.toLowerCase() && ch === ch.toUpperCase();
      if (i > 0 && isUpper && !prevSep) {
        const prev = chars[i - 1];
        const prevLower = prev === prev.toLowerCase() && prev !== prev.toUpperCase();
        const prevDigit = /[0-9]/.test(prev);
        const prevUpper = prev !== prev.toLowerCase() && prev === prev.toUpperCase();
        const next = chars[i + 1];
        const nextLower = next && next === next.toLowerCase() && next !== next.toUpperCase();
        if (prevLower || prevDigit || (prevUpper && nextLower)) {
          out += sep;
        }
      }
      out += ch.toLowerCase();
      prevSep = false;
    }
    while (out.startsWith(sep)) out = out.slice(sep.length);
    while (out.endsWith(sep)) out = out.slice(0, out.length - sep.length);
    return out;
  }

  function transformCase(str, mode) {
    const s = String(str || '');
    switch (String(mode || '').trim().toLowerCase()) {
      case '':
      case 'none':
        return s;
      case 'lower':
        return s.toLowerCase();
      case 'upper':
        return s.toUpperCase();
      case 'title': {
        let out = '';
        let newWord = true;
        for (const ch of Array.from(s)) {
          if (/\s/.test(ch) || ch === '-' || ch === '_' || ch === '.') {
            out += ch;
            newWord = true;
          } else if (newWord) {
            out += ch.toUpperCase();
            newWord = false;
          } else {
            out += ch.toLowerCase();
          }
        }
        return out;
      }
      case 'kebab':
        return joinSlugWords(s, '-');
      case 'snake':
        return joinSlugWords(s, '_');
      default:
        return s;
    }
  }

  function validateBatchFileName(name) {
    const n = String(name || '');
    if (!n || n === '.' || n === '..') return uiText('nombre de archivo inválido');
    if (n.length > 255) return uiText('nombre de archivo demasiado largo');
    if (/[\\/:*?"<>|\x00-\x1f]/.test(n)) return uiText('el nombre contiene caracteres prohibidos');
    if (n.endsWith(' ') || n.endsWith('.')) return uiText('el nombre no puede terminar en espacio ni punto');
    const base = n.split('.')[0].toUpperCase();
    if (WIN_RESERVED.has(base)) return uiText('nombre reservado del sistema');
    return '';
  }

  function applyBatchRenameRule(name, isDir, idx, rule) {
    const r = rule || {};
    const parts = splitStemExt(String(name || ''), !!isDir, !!r.includeExt);
    let stem = parts.stem;
    let ext = parts.ext;

    if (r.find) {
      const repl = String(r.replace == null ? '' : r.replace);
      if (r.caseInsensitive) {
        const re = new RegExp(escapeRegExp(r.find), 'gi');
        stem = stem.replace(re, () => repl);
      } else {
        stem = stem.split(String(r.find)).join(repl);
      }
    }

    stem = transformCase(stem, r.caseTransform);
    stem = String(r.prefix || '') + stem + String(r.suffix || '');

    const numCfg = r.numbering || {};
    if (numCfg.enabled) {
      const step = Number(numCfg.step) > 0 ? Math.floor(Number(numCfg.step)) : 1;
      const start = Number(numCfg.start) >= 0 ? Math.floor(Number(numCfg.start)) : 0;
      const padding = Math.min(12, Math.max(1, Number(numCfg.padding) > 0 ? Math.floor(Number(numCfg.padding)) : 1));
      const numStr = String(start + idx * step).padStart(padding, '0');
      const sep = String(numCfg.separator == null ? '' : numCfg.separator);
      if (String(numCfg.position || '').toLowerCase() === 'prefix') {
        stem = numStr + sep + stem;
      } else {
        stem = stem + sep + numStr;
      }
    }

    if (r.lowerExt && ext) {
      ext = ext.toLowerCase();
    }
    return stem + ext;
  }

  function computeBatchRenamePreview(entries, rule, existingSet) {
    const list = Array.isArray(entries) ? entries : [];
    const existing = existingSet instanceof Set ? existingSet : new Set(existingSet || []);
    const items = [];
    const conflicts = [];
    const targetOwners = new Map();
    const vacated = new Set();
    let changeCount = 0;

    list.forEach((entry, idx) => {
      const rel = typeof entry === 'string' ? entry : String(entry.relPath || entry.name || '');
      const isDir = !!(entry && typeof entry === 'object' && entry.isDir);
      const oldName = baseOfRel(rel);
      const parent = dirOfRel(rel);
      const newName = applyBatchRenameRule(oldName, isDir, idx, rule);
      const newRel = joinRelPath(parent, newName);
      const changed = newRel !== rel;
      if (changed) {
        changeCount++;
        vacated.add(rel.toLowerCase());
      }
      const item = {
        oldRelPath: rel,
        newRelPath: newRel,
        oldName,
        newName,
        isDir,
        changed,
        conflict: ''
      };
      const bad = validateBatchFileName(newName);
      if (bad) {
        item.conflict = bad;
        conflicts.push({ oldRelPath: rel, newRelPath: newRel, reason: bad });
      } else {
        const key = newRel.toLowerCase();
        if (!targetOwners.has(key)) targetOwners.set(key, []);
        targetOwners.get(key).push(idx);
      }
      items.push(item);
    });

    targetOwners.forEach((owners) => {
      if (owners.length > 1) {
        owners.forEach((idx) => {
          const reason = uiText('destino duplicado dentro del mismo lote');
          if (!items[idx].conflict) items[idx].conflict = reason;
          conflicts.push({ oldRelPath: items[idx].oldRelPath, newRelPath: items[idx].newRelPath, reason });
        });
      }
    });

    items.forEach((it) => {
      if (!it.changed || it.conflict) return;
      const dstLow = it.newRelPath.toLowerCase();
      const srcLow = it.oldRelPath.toLowerCase();
      let existsOnDisk = false;
      existing.forEach((ex) => {
        if (String(ex).toLowerCase() === dstLow) existsOnDisk = true;
      });
      if (existsOnDisk && dstLow !== srcLow && !vacated.has(dstLow)) {
        const reason = uiText('ya existe un archivo o carpeta en el destino');
        it.conflict = reason;
        conflicts.push({ oldRelPath: it.oldRelPath, newRelPath: it.newRelPath, reason });
      }
    });

    return {
      items,
      conflicts,
      totalCount: items.length,
      changeCount,
      canApply: conflicts.length === 0 && changeCount > 0
    };
  }

  // ==========================================================================

  // 9. PANEL: BATCH RENAME (vista previa en vivo + aplicar + deshacer)
  // ==========================================================================

  function renderBatchRenamePanel(host, opts) {
    const o = opts || {};
    const ctx = getActiveExplorerContext();
    const root = o.root || ctx.root;
    const initialPaths = (Array.isArray(o.paths) && o.paths.length)
      ? o.paths.slice()
      : ctx.selected.slice();

    host.textContent = '';
    host.appendChild(makeInfoNote(
      uiText('Renombrado masivo seguro:'),
      uiText('Revisá la vista previa y conflictos antes de tocar el disco. Cada lote guarda un punto para deshacer en un clic.')
    ));

    let lastBatchId = '';
    let selectedPaths = initialPaths.slice();
    let previewSeq = 0;
    let approvedPreview = null;
    let applying = false;

    const grid = el('div', 'v-subpanel');
    grid.style.display = 'grid';
    grid.style.gridTemplateColumns = 'repeat(auto-fit, minmax(170px, 1fr))';
    grid.style.gap = '10px';

    const prefixIn = el('input', 'aero-input sm');
    prefixIn.placeholder = uiText('Ej. 2026_');
    const suffixIn = el('input', 'aero-input sm');
    suffixIn.placeholder = uiText('Ej. _final');
    const findIn = el('input', 'aero-input sm');
    findIn.placeholder = uiText('Texto a buscar');
    const replaceIn = el('input', 'aero-input sm');
    replaceIn.placeholder = uiText('Reemplazar por');

    const ciCheck = el('input');
    ciCheck.type = 'checkbox';
    ciCheck.checked = true;
    const ciLabel = el('label');
    ciLabel.style.display = 'flex';
    ciLabel.style.alignItems = 'center';
    ciLabel.style.gap = '6px';
    ciLabel.append(ciCheck, el('span', '', uiText('Ignorar mayúsculas al buscar')));

    const caseSel = el('select', 'aero-select sm');
    [
      ['', uiText('Sin cambiar mayúsculas')],
      ['lower', uiText('minúsculas')],
      ['upper', uiText('MAYÚSCULAS')],
      ['title', uiText('Tipo Título')],
      ['kebab', 'kebab-case'],
      ['snake', 'snake_case']
    ].forEach(([val, lbl]) => {
      const opt = el('option', '', lbl);
      opt.value = val;
      caseSel.appendChild(opt);
    });

    const lowerExtCheck = el('input');
    lowerExtCheck.type = 'checkbox';
    const lowerExtLabel = el('label');
    lowerExtLabel.style.display = 'flex';
    lowerExtLabel.style.alignItems = 'center';
    lowerExtLabel.style.gap = '6px';
    lowerExtLabel.append(lowerExtCheck, el('span', '', uiText('Extensión en minúsculas')));

    const numEnable = el('input');
    numEnable.type = 'checkbox';
    const numEnableLabel = el('label');
    numEnableLabel.style.display = 'flex';
    numEnableLabel.style.alignItems = 'center';
    numEnableLabel.style.gap = '6px';
    numEnableLabel.append(numEnable, el('span', '', uiText('Numeración secuencial')));

    const numStart = el('input', 'aero-input sm');
    numStart.type = 'number'; numStart.value = '1'; numStart.min = '0';
    const numPad = el('input', 'aero-input sm');
    numPad.type = 'number'; numPad.value = '3'; numPad.min = '1'; numPad.max = '12';
    const numSep = el('input', 'aero-input sm');
    numSep.value = '-';
    const numPos = el('select', 'aero-select sm');
    [['suffix', uiText('Al final (sufijo)')], ['prefix', uiText('Al inicio (prefijo)')]].forEach(([v, l]) => {
      const opt = el('option', '', l);
      opt.value = v;
      numPos.appendChild(opt);
    });

    grid.append(
      makeLabeledInput(uiText('Prefijo'), prefixIn),
      makeLabeledInput(uiText('Sufijo (antes de extensión)'), suffixIn),
      makeLabeledInput(uiText('Buscar'), findIn),
      makeLabeledInput(uiText('Reemplazar'), replaceIn),
      makeLabeledInput(uiText('Transformar texto'), caseSel),
      makeLabeledInput(uiText('Inicio secuencia'), numStart),
      makeLabeledInput(uiText('Ceros (padding)'), numPad),
      makeLabeledInput(uiText('Separador número'), numSep),
      makeLabeledInput(uiText('Posición número'), numPos)
    );

    const flagsRow = el('div', 'v-toolbar');
    flagsRow.style.marginTop = '8px';
    flagsRow.append(ciLabel, lowerExtLabel, numEnableLabel);

    const actions = el('div', 'v-toolbar');
    actions.style.marginTop = '10px';
    const btnPreview = el('button', 'btn small', uiText('↻ Verificar con disco'));
    btnPreview.type = 'button';
    const btnApply = el('button', 'pill-btn green sm', uiText('Aplicar renombrado'));
    btnApply.type = 'button';
    btnApply.disabled = true;
    const btnUndo = el('button', 'pill-btn silver sm', uiText('↶ Deshacer último lote'));
    btnUndo.type = 'button';
    btnUndo.disabled = true;
    actions.append(btnPreview, btnApply, btnUndo);

    const statusLine = el('div', 'muted-note');
    statusLine.style.marginBottom = '8px';
    const tableWrap = el('div', 'v-subpanel');
    tableWrap.style.maxHeight = '320px';
    tableWrap.style.overflow = 'auto';

    host.append(grid, flagsRow, actions, statusLine, tableWrap);

    function currentRule() {
      return {
        prefix: prefixIn.value,
        suffix: suffixIn.value,
        find: findIn.value,
        replace: replaceIn.value,
        caseInsensitive: ciCheck.checked,
        caseTransform: caseSel.value,
        lowerExt: lowerExtCheck.checked,
        numbering: {
          enabled: numEnable.checked,
          start: Number(numStart.value) || 0,
          step: 1,
          padding: Number(numPad.value) || 1,
          position: numPos.value,
          separator: numSep.value
        }
      };
    }

    function renderPreviewResult(res) {
      tableWrap.textContent = '';
      const items = (res && res.items) || [];
      const conflicts = (res && res.conflicts) || [];
      statusLine.textContent =
        items.length + uiText(' elemento(s) · ') + (res.changeCount || 0) + uiText(' con cambios · ') +
        conflicts.length + ' conflicto(s).';
      btnApply.disabled = applying || !approvedPreview || !res.canApply || !root;

      if (items.length === 0) {
        tableWrap.appendChild(el('div', 'muted-note', uiText('Marcá explícitamente los archivos en el explorador y volvé a abrir esta herramienta.')));
        return;
      }

      const table = el('table');
      table.style.width = '100%';
      table.style.borderCollapse = 'collapse';
      table.style.fontSize = '12px';

      const thead = el('thead');
      const hrow = el('tr');
      ['Original', uiText('Nuevo nombre'), uiText('Estado')].forEach((h) => {
        const th = el('th', '', h);
        th.style.textAlign = 'left';
        th.style.padding = '6px 8px';
        th.style.borderBottom = '1px solid #cde0ed';
        hrow.appendChild(th);
      });
      thead.appendChild(hrow);
      table.appendChild(thead);

      const tbody = el('tbody');
      items.forEach((it) => {
        const tr = el('tr');
        tr.style.borderBottom = '1px solid #e6f0f7';
        const tdOld = el('td', '', it.oldRelPath);
        tdOld.style.padding = '5px 8px';
        const tdNew = el('td', '', it.newRelPath);
        tdNew.style.padding = '5px 8px';
        tdNew.style.fontWeight = it.changed ? '700' : '400';
        const tdSt = el('td');
        tdSt.style.padding = '5px 8px';
        if (it.conflict) {
          tdSt.textContent = '⚠ ' + it.conflict;
          tdSt.style.color = '#b91c1c';
        } else if (it.changed) {
          tdSt.textContent = uiText('✓ Cambiará');
          tdSt.style.color = '#166534';
        } else {
          tdSt.textContent = uiText('— Sin cambios');
          tdSt.style.color = '#638097';
        }
        tr.append(tdOld, tdNew, tdSt);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      tableWrap.appendChild(table);
    }

    let previewTimer = null;
    async function refreshPreview(remote) {
      const seq = ++previewSeq;
      approvedPreview = null;
      if (selectedPaths.length === 0) {
        renderPreviewResult({ items: [], conflicts: [], changeCount: 0, canApply: false });
        return;
      }
      const rule = currentRule();
      const localPrev = computeBatchRenamePreview(selectedPaths, rule);
      renderPreviewResult(localPrev);
      if (remote && root) {
        try {
          const paths = selectedPaths.slice();
          const srvPrev = await ToolsAPI.batchRenamePreview(root, paths, rule);
          if (seq !== previewSeq) return;
          if (srvPrev.canApply) approvedPreview = { paths, rule };
          renderPreviewResult(srvPrev);
        } catch (err) {
          if (seq !== previewSeq) return;
          statusLine.textContent = uiText('Error verificando en disco: ') + err.message;
          btnApply.disabled = true;
        }
      }
    }

    const scheduleRefresh = () => {
      clearTimeout(previewTimer);
      refreshPreview(false);
      previewTimer = setTimeout(() => refreshPreview(true), 260);
    };

    [prefixIn, suffixIn, findIn, replaceIn, numStart, numPad, numSep].forEach((inp) => inp.addEventListener('input', scheduleRefresh));
    [ciCheck, caseSel, lowerExtCheck, numEnable, numPos].forEach((inp) => inp.addEventListener('change', () => refreshPreview(true)));

    btnPreview.onclick = () => refreshPreview(true);
    btnApply.onclick = async () => {
      if (!root || !approvedPreview || applying) return;
      const { paths, rule } = approvedPreview;
      if (JSON.stringify(rule) !== JSON.stringify(currentRule())) {
        await refreshPreview(true);
        return;
      }
      applying = true;
      approvedPreview = null;
      btnApply.disabled = true;
      try {
        const res = await ToolsAPI.batchRenameApply(root, paths, rule);
        lastBatchId = res.batchId || '';
        btnUndo.disabled = !lastBatchId;
        selectedPaths = (res.items || []).map((it) => it.newRelPath);
        showToast(uiText('Renombrados ') + res.renamedCount + uiText(' elemento(s).'));
        if (ctx.refresh) ctx.refresh();
        if (typeof o.onDone === 'function') o.onDone(res);
      } catch (err) {
        if (err.payload && err.payload.conflicts) {
          renderPreviewResult({
            items: err.payload.items || [],
            conflicts: err.payload.conflicts || [],
            changeCount: 0,
            canApply: false
          });
        }
        showToast(err.message);
      } finally {
        applying = false;
        await refreshPreview(true);
      }
    };

    btnUndo.onclick = async () => {
      if (!root || !lastBatchId) return;
      btnUndo.disabled = true;
      try {
        const res = await ToolsAPI.batchRenameUndo(root, lastBatchId);
        selectedPaths = (res.items || []).map((it) => it.newRelPath);
        lastBatchId = '';
        showToast(uiText('Deshecho: ') + res.revertedCount + uiText(' elemento(s) restaurados.'));
        if (ctx.refresh) ctx.refresh();
        await refreshPreview(true);
      } catch (err) {
        btnUndo.disabled = false;
        showToast(err.message);
      }
    };

    refreshPreview(true);
  }

  // ==========================================================================

    return {
      computeBatchRenamePreview,
      applyBatchRenameRule,
      transformCase,
      validateBatchFileName,
      renderBatchRenamePanel
    };
  }

  global.__FiderToolFactories = global.__FiderToolFactories || {};
  global.__FiderToolFactories['batchRename'] = init;
  if (typeof module !== 'undefined' && module.exports) module.exports = init;
})(typeof window !== 'undefined' ? window : globalThis);
