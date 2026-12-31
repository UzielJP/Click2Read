'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

/* Módulo de herramienta local Fider: duplicates */
(function (global) {
  'use strict';

  function init(C) {
    const fmtSize = C.fmtSize;
    const ToolsAPI = C.ToolsAPI;
    const showToast = C.showToast;
    const getActiveExplorerContext = C.getActiveExplorerContext;
    const el = C.el;
    const makeInfoNote = C.makeInfoNote;

  // 10. PANEL: BUSCADOR DE DUPLICADOS (solo lectura + Papelera Fider)
  // ==========================================================================

  function renderDuplicatesPanel(host, opts) {
    const o = opts || {};
    const ctx = getActiveExplorerContext();
    const root = o.root || ctx.root;
    const relDir = o.dir != null ? o.dir : ctx.dir;

    host.textContent = '';
    host.appendChild(makeInfoNote(
      uiText('Buscador de duplicados (solo lectura):'),
      uiText('Agrupa primero por tamaño exacto y luego por SHA-256 en streaming. Jamás borra nada automáticamente: podés enviar las copias elegidas a la Papelera recuperable de Fider.')
    ));

    const bar = el('div', 'v-toolbar');
    const btnScan = el('button', 'pill-btn blue sm', uiText('🔍 Escanear carpeta'));
    btnScan.type = 'button';
    const btnTrashSel = el('button', 'pill-btn red sm', uiText('🗑 Mover seleccionados a Papelera Fider'));
    btnTrashSel.type = 'button';
    btnTrashSel.disabled = true;
    bar.append(btnScan, btnTrashSel);

    const summary = el('div', 'muted-note');
    summary.style.marginBottom = '10px';
    const resultsBox = el('div');
    host.append(bar, summary, resultsBox);

    const checkedPaths = new Set();
    let groups = [];
    let transferring = false;
    const groupWouldBeRemoved = () => groups.some((group) =>
      group.files.length > 0 && group.files.every((file) => checkedPaths.has(file.relPath)));
    function syncTrashBtn() {
      const removeEntireGroup = groupWouldBeRemoved();
      btnTrashSel.disabled = checkedPaths.size === 0 || !root || transferring || removeEntireGroup;
      btnTrashSel.title = removeEntireGroup ? uiText('Dejá al menos un archivo sin marcar en cada grupo.') : '';
      if (removeEntireGroup) {
        btnTrashSel.textContent = uiText('Dejá un archivo de cada grupo');
        return;
      }
      btnTrashSel.textContent = checkedPaths.size > 0
        ? uiText('🗑 Mover ') + checkedPaths.size + uiText(' copia(s) a Papelera Fider')
        : uiText('🗑 Mover seleccionados a Papelera Fider');
    }

    async function runScan() {
      if (!root) {
        summary.textContent = uiText('Abrí una carpeta primero para buscar duplicados.');
        return;
      }
      checkedPaths.clear();
      groups = [];
      syncTrashBtn();
      btnScan.disabled = true;
      summary.textContent = uiText('Escaneando archivos (tamaño exacto + SHA-256 en streaming)…');
      resultsBox.textContent = '';
      try {
        const rep = await ToolsAPI.findDuplicates(root, { dir: relDir });
        summary.textContent =
          uiText('Escaneados: ') + rep.scannedFiles + uiText(' · Hasheados: ') + rep.hashedFiles +
          uiText(' · Grupos duplicados: ') + rep.totalGroups +
          uiText(' · Espacio recuperable: ') + fmtSize(rep.reclaimableBytes) +
          (rep.truncated ? uiText(' (escaneo acotado por límite máximo de archivos)') : '') +
          ' · ' + rep.elapsedMs + ' ms.';

        if (!rep.groups || rep.groups.length === 0) {
          resultsBox.appendChild(makeInfoNote(uiText('¡Todo limpio!'), uiText('No se encontraron archivos duplicados en esta carpeta.')));
          return;
        }

        groups = rep.groups;
        groups.forEach((grp) => {
          const card = el('div', 'v-subpanel');
          const head = el('div', 'v-toolbar');
          head.append(
            el('strong', '', grp.count + uiText(' copias idénticas · ') + fmtSize(grp.size) + ' c/u'),
            el('span', 'muted-note', uiText('Ahorro potencial: ') + fmtSize(grp.wastedBytes) + ' · SHA-256: ' + grp.sha256.slice(0, 12) + '…')
          );
          card.appendChild(head);

          (grp.files || []).forEach((f) => {
            const row = el('label', 'v-hist-row');
            row.style.cursor = 'pointer';
            const left = el('span');
            left.style.display = 'flex';
            left.style.alignItems = 'center';
            left.style.gap = '8px';
            const cb = el('input');
            cb.type = 'checkbox';
            cb.checked = false;
            cb.onchange = () => {
              if (cb.checked) checkedPaths.add(f.relPath);
              else checkedPaths.delete(f.relPath);
              syncTrashBtn();
            };
            const nameSpan = el('span', '', f.relPath);
            left.append(cb, nameSpan);
            const right = el('span', 'muted-note', fmtSize(f.size));
            row.append(left, right);
            card.appendChild(row);
          });
          resultsBox.appendChild(card);
        });
      } catch (err) {
        summary.textContent = uiText('Error en escaneo: ') + err.message;
      } finally {
        btnScan.disabled = false;
      }
    }

    btnScan.onclick = runScan;
    btnTrashSel.onclick = async () => {
      const targets = Array.from(checkedPaths);
      if (targets.length === 0 || !root || transferring || groupWouldBeRemoved()) return;
      if (!global.confirm(uiText('¿Mover ') + targets.length + uiText(' archivo(s) seleccionados a la papelera?'))) return;
      transferring = true;
      syncTrashBtn();
      btnScan.disabled = true;
      let moved = 0;
      const failed = [];
      try {
        const fresh = await ToolsAPI.findDuplicates(root, { dir: relDir });
        const selected = new Set(targets);
        for (const rel of targets) {
          const old = groups.find((group) => group.files.some((file) => file.relPath === rel));
          const current = (fresh.groups || []).find((group) => group.sha256 === old?.sha256 &&
            group.files.some((file) => file.relPath === rel) &&
            group.files.some((file) => !selected.has(file.relPath)));
          if (!current) {
            failed.push(rel);
            continue;
          }
          try {
            await ToolsAPI.trashPath(root, rel);
            moved++;
          } catch (err) {
            failed.push(rel);
          }
        }
        showToast(moved + ' a la papelera.' + (failed.length ? uiText(' No se movieron: ') + failed.join(', ') + '.' : ''));
        if (moved && ctx.refresh) ctx.refresh();
        await runScan();
      } catch (err) {
        showToast(uiText('No se pudieron verificar los duplicados: ') + err.message);
      } finally {
        transferring = false;
        btnScan.disabled = false;
        syncTrashBtn();
      }
    };

    if (root) runScan();
  }

  // ==========================================================================

    return {
      renderDuplicatesPanel
    };
  }

  global.__FiderToolFactories = global.__FiderToolFactories || {};
  global.__FiderToolFactories['duplicates'] = init;
  if (typeof module !== 'undefined' && module.exports) module.exports = init;
})(typeof window !== 'undefined' ? window : globalThis);
