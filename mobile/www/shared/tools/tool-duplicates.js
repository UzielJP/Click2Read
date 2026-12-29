'use strict';
/* Módulo de herramienta local Click2Read: duplicates */
(function (global) {
  'use strict';

  function init(C) {
    const fmtSize = C.fmtSize;
    const ToolsAPI = C.ToolsAPI;
    const showToast = C.showToast;
    const getActiveExplorerContext = C.getActiveExplorerContext;
    const el = C.el;
    const makeInfoNote = C.makeInfoNote;

  // 10. PANEL: BUSCADOR DE DUPLICADOS (solo lectura + Papelera Click2Read)
  // ==========================================================================

  function renderDuplicatesPanel(host, opts) {
    const o = opts || {};
    const ctx = getActiveExplorerContext();
    const root = o.root || ctx.root;
    const relDir = o.dir != null ? o.dir : ctx.dir;

    host.textContent = '';
    host.appendChild(makeInfoNote(
      'Buscador de duplicados (solo lectura):',
      'Agrupa primero por tamaño exacto y luego por SHA-256 en streaming. Jamás borra nada automáticamente: podés enviar las copias elegidas a la Papelera recuperable de Click2Read.'
    ));

    const bar = el('div', 'v-toolbar');
    const btnScan = el('button', 'pill-btn blue sm', '🔍 Escanear carpeta');
    btnScan.type = 'button';
    const btnTrashSel = el('button', 'pill-btn red sm', '🗑 Mover seleccionados a Papelera Click2Read');
    btnTrashSel.type = 'button';
    btnTrashSel.disabled = true;
    bar.append(btnScan, btnTrashSel);

    const summary = el('div', 'muted-note');
    summary.style.marginBottom = '10px';
    const resultsBox = el('div');
    host.append(bar, summary, resultsBox);

    const checkedPaths = new Set();
    function syncTrashBtn() {
      btnTrashSel.disabled = checkedPaths.size === 0 || !root;
      btnTrashSel.textContent = checkedPaths.size > 0
        ? '🗑 Mover ' + checkedPaths.size + ' copia(s) a Papelera Click2Read'
        : '🗑 Mover seleccionados a Papelera Click2Read';
    }

    async function runScan() {
      if (!root) {
        summary.textContent = 'Abrí una carpeta primero para buscar duplicados.';
        return;
      }
      checkedPaths.clear();
      syncTrashBtn();
      btnScan.disabled = true;
      summary.textContent = 'Escaneando archivos (tamaño exacto + SHA-256 en streaming)…';
      resultsBox.textContent = '';
      try {
        const rep = await ToolsAPI.findDuplicates(root, { dir: relDir });
        summary.textContent =
          'Escaneados: ' + rep.scannedFiles + ' · Hasheados: ' + rep.hashedFiles +
          ' · Grupos duplicados: ' + rep.totalGroups +
          ' · Espacio recuperable: ' + fmtSize(rep.reclaimableBytes) +
          (rep.truncated ? ' (escaneo acotado por límite máximo de archivos)' : '') +
          ' · ' + rep.elapsedMs + ' ms.';

        if (!rep.groups || rep.groups.length === 0) {
          resultsBox.appendChild(makeInfoNote('¡Todo limpio!', 'No se encontraron archivos duplicados en esta carpeta.'));
          return;
        }

        rep.groups.forEach((grp) => {
          const card = el('div', 'v-subpanel');
          const head = el('div', 'v-toolbar');
          head.append(
            el('strong', '', grp.count + ' copias idénticas · ' + fmtSize(grp.size) + ' c/u'),
            el('span', 'muted-note', 'Ahorro potencial: ' + fmtSize(grp.wastedBytes) + ' · SHA-256: ' + grp.sha256.slice(0, 12) + '…')
          );
          card.appendChild(head);

          (grp.files || []).forEach((f, idx) => {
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
            if (idx === 0) {
              const badge = el('span', 'filter-chip', 'Original sugerido');
              badge.style.minHeight = '22px';
              badge.style.padding = '2px 8px';
              left.append(cb, nameSpan, badge);
            } else {
              left.append(cb, nameSpan);
            }
            const right = el('span', 'muted-note', fmtSize(f.size));
            row.append(left, right);
            card.appendChild(row);
          });
          resultsBox.appendChild(card);
        });
      } catch (err) {
        summary.textContent = 'Error en escaneo: ' + err.message;
      } finally {
        btnScan.disabled = false;
      }
    }

    btnScan.onclick = runScan;
    btnTrashSel.onclick = async () => {
      const targets = Array.from(checkedPaths);
      if (targets.length === 0 || !root) return;
      btnTrashSel.disabled = true;
      let moved = 0;
      for (const rel of targets) {
        try {
          await ToolsAPI.trashPath(root, rel);
          moved++;
        } catch (err) {
          showToast('Error con ' + rel + ': ' + err.message);
        }
      }
      showToast('Enviados ' + moved + ' archivo(s) a la Papelera recuperable de Click2Read.');
      if (ctx.refresh) ctx.refresh();
      await runScan();
    };

    if (root) runScan();
  }

  // ==========================================================================

    return {
      renderDuplicatesPanel
    };
  }

  global.__Click2ReadToolFactories = global.__Click2ReadToolFactories || {};
  global.__Click2ReadToolFactories['duplicates'] = init;
  if (typeof module !== 'undefined' && module.exports) module.exports = init;
})(typeof window !== 'undefined' ? window : globalThis);
