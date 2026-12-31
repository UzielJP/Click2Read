'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

/* Módulo de herramienta local Fider: tags */
(function (global) {
  'use strict';

  function init(C) {
    const ToolsAPI = C.ToolsAPI;
    const showToast = C.showToast;
    const getActiveExplorerContext = C.getActiveExplorerContext;
    const el = C.el;

  // 15. BARRA / CHIPS DE ETIQUETAS Y FAVORITOS
  // ==========================================================================

  function renderTagsBar(host, opts) {
    const o = opts || {};
    const ctx = getActiveExplorerContext();
    const root = o.root || ctx.root;
    const relPath = o.relPath != null ? o.relPath : (ctx.selected[0] || '');

    host.textContent = '';
    const box = el('div', 'v-subpanel');
    const chipsRow = el('div', 'filter-chips');
    const itemRow = el('div', 'v-toolbar');
    itemRow.style.marginTop = '8px';
    box.append(chipsRow, itemRow);
    host.appendChild(box);

    let activeFilter = { favoritesOnly: false, tag: '' };

    async function load() {
      if (!root) {
        chipsRow.textContent = '';
        chipsRow.appendChild(el('span', 'muted-note', uiText('Abrí una carpeta para gestionar etiquetas y favoritos (se guardan solo en explorer-meta/tags.json).')));
        return;
      }
      try {
        const data = await ToolsAPI.getTags(root, { relPath });
        chipsRow.textContent = '';

        const allChip = el('button', 'filter-chip' + (!activeFilter.favoritesOnly && !activeFilter.tag ? ' active' : ''), uiText('Todos'));
        allChip.type = 'button';
        allChip.onclick = () => {
          activeFilter = { favoritesOnly: false, tag: '' };
          emitFilter(data);
          load();
        };
        chipsRow.appendChild(allChip);

        const favChip = el('button', 'filter-chip' + (activeFilter.favoritesOnly ? ' active' : ''), uiText('★ Favoritos (') + (data.favoritesCount || 0) + ')');
        favChip.type = 'button';
        favChip.onclick = async () => {
          activeFilter = { favoritesOnly: !activeFilter.favoritesOnly, tag: '' };
          const filtered = await ToolsAPI.getTags(root, { favoritesOnly: activeFilter.favoritesOnly });
          emitFilter(filtered);
          load();
        };
        chipsRow.appendChild(favChip);

        (data.allTags || []).forEach((t) => {
          const isAct = activeFilter.tag.toLowerCase() === t.name.toLowerCase();
          const c = el('button', 'filter-chip' + (isAct ? ' active' : ''), '#' + t.name + ' (' + t.count + ')');
          c.type = 'button';
          c.onclick = async () => {
            activeFilter = { favoritesOnly: false, tag: isAct ? '' : t.name };
            const filtered = await ToolsAPI.getTags(root, { tag: activeFilter.tag });
            emitFilter(filtered);
            load();
          };
          chipsRow.appendChild(c);
        });

        itemRow.textContent = '';
        if (relPath) {
          const curItem = data.item || { tags: [], favorite: false };
          const btnStar = el('button', 'btn small', curItem.favorite ? uiText('★ Quitar favorito') : uiText('☆ Marcar favorito'));
          btnStar.type = 'button';
          btnStar.onclick = async () => {
            await ToolsAPI.mutateTags({ root, relPath, action: 'toggle_favorite' });
            await load();
          };
          itemRow.appendChild(btnStar);

          (curItem.tags || []).forEach((tg) => {
            const chip = el('button', 'filter-chip', '#' + tg + ' ×');
            chip.type = 'button';
            chip.title = uiText('Quitar etiqueta ') + tg;
            chip.onclick = async () => {
              await ToolsAPI.mutateTags({ root, relPath, action: 'remove_tag', tag: tg });
              await load();
            };
            itemRow.appendChild(chip);
          });

          const addIn = el('input', 'aero-input sm');
          addIn.placeholder = uiText('Nueva etiqueta…');
          addIn.style.width = '140px';
          const btnAdd = el('button', 'btn small', uiText('＋ Etiqueta'));
          btnAdd.type = 'button';
          const doAdd = async () => {
            const val = addIn.value.trim();
            if (!val) return;
            try {
              await ToolsAPI.mutateTags({ root, relPath, action: 'add_tag', tag: val });
              addIn.value = '';
              await load();
            } catch (err) {
              showToast(err.message);
            }
          };
          btnAdd.onclick = doAdd;
          addIn.onkeydown = (ev) => { if (ev.key === 'Enter') doAdd(); };
          itemRow.append(addIn, btnAdd);
        }
      } catch (err) {
        chipsRow.textContent = uiText('Error cargando etiquetas: ') + err.message;
      }
    }

    function emitFilter(filteredData) {
      if (typeof o.onFilterChange === 'function') {
        o.onFilterChange(Object.assign({}, activeFilter, { items: (filteredData && filteredData.items) || [] }));
      }
    }

    load();
    return { reload: load };
  }

  // ==========================================================================

    return {
      renderTagsBar
    };
  }

  global.__FiderToolFactories = global.__FiderToolFactories || {};
  global.__FiderToolFactories['tags'] = init;
  if (typeof module !== 'undefined' && module.exports) module.exports = init;
})(typeof window !== 'undefined' ? window : globalThis);
