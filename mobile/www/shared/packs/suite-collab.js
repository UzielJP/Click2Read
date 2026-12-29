'use strict';
/* Suite modular bajo demanda: collab-yjs (cargada solo al abrirla). */
(function (global) {
  'use strict';

  function createSuite(ctx) {
    const PACK_RUNTIME_ASSETS = ctx.PACK_RUNTIME_ASSETS;
    const el = ctx.el;
    const clearNode = ctx.clearNode;
    const base64ToBytes = ctx.base64ToBytes;
    const stampNow = ctx.stampNow;
    const saveTextCopySafe = ctx.saveTextCopySafe;
    const saveBinaryCopySafe = ctx.saveBinaryCopySafe;
    const sanitizeColor = ctx.sanitizeColor;
    const YjsRelayClient = ctx.YjsRelayClient;
    const createYjsCollabSession = ctx.createYjsCollabSession;
    const loadPackScript = ctx.loadPackScript;

  // 14. SUITE 7: COLLAB STUDIO (YJS CRDT REAL SOBRE RELÉ GO STDLIB)
  // ============================================================================

  function mountCollabYjsStudio(doc, host, pack, entryUrl, client, opts) {
    const assets = PACK_RUNTIME_ASSETS['collab-yjs'];
    const notify = typeof opts.toast === 'function' ? opts.toast : () => {};
    let mode = opts.mode || 'markdown';
    let docId = opts.docId || 'click2read-collab-doc';
    let session = null;
    let relay = null;
    let drawing = false;
    let activePoints = [];

    const docInput = el(doc, 'input', { type: 'text', className: 'aero-input sm', value: docId, placeholder: 'ID de documento o sala', 'aria-label': 'ID de documento colaborativo' });
    const statusPill = el(doc, 'span', { className: 'status-pill', textContent: 'Inicializando Yjs…' });
    const stage = el(doc, 'div', { className: 'v-subpanel', 'data-collab-mode': mode });

    // Markdown UI
    const mdArea = el(doc, 'textarea', {
      className: 'aero-input',
      rows: '9',
      value: opts.initialMarkdown || '',
      placeholder: 'Escribí Markdown colaborativo en vivo (sincronizado vía Yjs CRDT)…',
      'aria-label': 'Markdown colaborativo'
    });
    const mdPreview = el(doc, 'div', { className: 'v-text-pane', style: { minHeight: '140px', maxHeight: '240px' } });

    // Kanban UI
    const kbInput = el(doc, 'input', { type: 'text', className: 'aero-input sm', placeholder: 'Nueva tarjeta Kanban…', 'aria-label': 'Nueva tarjeta Kanban' });
    const kbColSel = el(doc, 'select', { className: 'aero-select sm', 'aria-label': 'Columna inicial' }, [
      el(doc, 'option', { value: 'todo', textContent: 'Pendiente' }),
      el(doc, 'option', { value: 'doing', textContent: 'En curso' }),
      el(doc, 'option', { value: 'done', textContent: 'Listo' })
    ]);
    const kbGrid = el(doc, 'div', { className: 'click2read-kanban-grid' });

    // Pizarra colaborativa UI
    const wbColor = el(doc, 'input', { type: 'color', value: '#1675d1', title: 'Color del trazo' });
    const wbWidth = el(doc, 'input', { type: 'range', min: '2', max: '16', value: '4', title: 'Grosor del trazo' });
    const wbCanvas = el(doc, 'canvas', { width: '820', height: '380', className: 'click2read-sketch-canvas' });

    function renderMdPreview(raw) {
      clearNode(mdPreview);
      const blocks = (global.Click2ReadCore && typeof global.Click2ReadCore.parseMarkdownBlocks === 'function')
        ? global.Click2ReadCore.parseMarkdownBlocks(raw)
        : [{ type: 'p', text: raw }];
      blocks.forEach((b) => {
        if (b.type === 'code') mdPreview.appendChild(el(doc, 'pre', { className: 'v-pre', textContent: b.text }));
        else if (b.type === 'h1' || b.type === 'h2' || b.type === 'h3') mdPreview.appendChild(el(doc, b.type, { textContent: b.text }));
        else if (b.type === 'li') mdPreview.appendChild(el(doc, 'div', { textContent: '• ' + b.text }));
        else if (b.type === 'quote') mdPreview.appendChild(el(doc, 'blockquote', { textContent: b.text }));
        else if (b.text) mdPreview.appendChild(el(doc, 'p', { textContent: b.text }));
      });
    }

    function renderKanban(cards) {
      clearNode(kbGrid);
      const cols = [
        ['todo', 'Pendiente'],
        ['doing', 'En curso'],
        ['done', 'Listo']
      ];
      const list = Array.isArray(cards) ? cards : [];
      cols.forEach(([colId, label], cIdx) => {
        const colCards = list.filter((c) => c && (c.col || 'todo') === colId);
        const colBox = el(doc, 'div', { className: 'click2read-kanban-col', 'data-kanban-col': colId }, [
          el(doc, 'strong', { textContent: label + ' (' + colCards.length + ')' })
        ]);
        colCards.forEach((card) => {
          const btns = [];
          if (cIdx > 0) {
            btns.push(el(doc, 'button', {
              type: 'button',
              className: 'pill-btn silver sm',
              textContent: '←',
              title: 'Mover a ' + cols[cIdx - 1][1],
              onclick: () => session && session.moveKanbanCard(card.id, cols[cIdx - 1][0])
            }));
          }
          if (cIdx < cols.length - 1) {
            btns.push(el(doc, 'button', {
              type: 'button',
              className: 'pill-btn silver sm',
              textContent: '→',
              title: 'Mover a ' + cols[cIdx + 1][1],
              onclick: () => session && session.moveKanbanCard(card.id, cols[cIdx + 1][0])
            }));
          }
          btns.push(el(doc, 'button', {
            type: 'button',
            className: 'pill-btn silver sm',
            textContent: '✕',
            title: 'Quitar tarjeta',
            onclick: () => session && session.deleteKanbanCard(card.id)
          }));
          colBox.appendChild(el(doc, 'div', { className: 'click2read-kanban-card' }, [
            el(doc, 'span', { textContent: card.title }),
            el(doc, 'div', { className: 'v-toolbar' }, btns)
          ]));
        });
        kbGrid.appendChild(colBox);
      });
    }

    function redrawWhiteboard(strokes) {
      const c2d = wbCanvas.getContext ? wbCanvas.getContext('2d') : null;
      if (!c2d) return;
      c2d.fillStyle = '#ffffff';
      c2d.fillRect(0, 0, wbCanvas.width, wbCanvas.height);
      (strokes || []).forEach((st) => {
        if (!st || !Array.isArray(st.points) || st.points.length === 0) return;
        c2d.save();
        c2d.strokeStyle = sanitizeColor(st.color, '#1675d1');
        c2d.lineWidth = Math.max(1, Number(st.width) || 3);
        c2d.lineCap = 'round';
        c2d.lineJoin = 'round';
        c2d.beginPath();
        c2d.moveTo(st.points[0][0], st.points[0][1]);
        for (let i = 1; i < st.points.length; i++) c2d.lineTo(st.points[i][0], st.points[i][1]);
        c2d.stroke();
        c2d.restore();
      });
    }

    function syncViewsFromSession() {
      if (!session) return;
      const st = session.getState();
      if (mdArea.value !== st.markdown) mdArea.value = st.markdown;
      renderMdPreview(st.markdown);
      renderKanban(st.kanban);
      redrawWhiteboard(st.strokes);
    }

    mdArea.oninput = () => {
      renderMdPreview(mdArea.value);
      if (session) session.setMarkdown(mdArea.value);
    };

    const btnAddCard = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn blue sm',
      textContent: '+ Agregar tarjeta',
      onclick: () => {
        if (!session) return;
        const added = session.addKanbanCard(kbInput.value, kbColSel.value);
        if (added) kbInput.value = '';
      }
    });

    if (typeof wbCanvas.addEventListener === 'function') {
      const getPos = (ev) => {
        const r = wbCanvas.getBoundingClientRect();
        const src = ev.touches ? ev.touches[0] : ev;
        return [
          ((src.clientX - r.left) / (r.width || 1)) * wbCanvas.width,
          ((src.clientY - r.top) / (r.height || 1)) * wbCanvas.height
        ];
      };
      wbCanvas.addEventListener('mousedown', (ev) => { drawing = true; activePoints = [getPos(ev)]; });
      wbCanvas.addEventListener('mousemove', (ev) => {
        if (!drawing) return;
        const p = getPos(ev);
        activePoints.push(p);
        const c2d = wbCanvas.getContext('2d');
        if (c2d && activePoints.length >= 2) {
          const prev = activePoints[activePoints.length - 2];
          c2d.strokeStyle = wbColor.value;
          c2d.lineWidth = Number(wbWidth.value) || 4;
          c2d.lineCap = 'round';
          c2d.beginPath();
          c2d.moveTo(prev[0], prev[1]);
          c2d.lineTo(p[0], p[1]);
          c2d.stroke();
        }
      });
      const finishStroke = () => {
        if (!drawing) return;
        drawing = false;
        if (session && activePoints.length > 0) {
          session.addStroke({ color: wbColor.value, width: Number(wbWidth.value) || 4, points: activePoints });
        }
        activePoints = [];
      };
      wbCanvas.addEventListener('mouseup', finishStroke);
      wbCanvas.addEventListener('mouseleave', finishStroke);
      wbCanvas.addEventListener('touchstart', (ev) => { ev.preventDefault(); drawing = true; activePoints = [getPos(ev)]; }, { passive: false });
      wbCanvas.addEventListener('touchmove', (ev) => {
        if (!drawing) return;
        ev.preventDefault();
        activePoints.push(getPos(ev));
      }, { passive: false });
      wbCanvas.addEventListener('touchend', finishStroke);
    }

    function renderMode() {
      clearNode(stage);
      stage.setAttribute('data-collab-mode', mode);
      if (mode === 'markdown') {
        stage.appendChild(mdArea);
        stage.appendChild(mdPreview);
        renderMdPreview(mdArea.value);
      } else if (mode === 'kanban') {
        stage.appendChild(el(doc, 'div', { className: 'v-toolbar', style: { marginBottom: '8px' } }, [kbInput, kbColSel, btnAddCard]));
        stage.appendChild(kbGrid);
        renderKanban(session ? session.getState().kanban : []);
      } else {
        stage.appendChild(el(doc, 'div', { className: 'v-toolbar', style: { marginBottom: '8px' } }, [
          el(doc, 'span', { className: 'muted-note', textContent: 'Trazo:' }),
          wbColor,
          wbWidth,
          el(doc, 'button', { type: 'button', className: 'pill-btn silver sm', textContent: 'Limpiar pizarra', onclick: () => session && session.clearStrokes() })
        ]));
        stage.appendChild(wbCanvas);
        redrawWhiteboard(session ? session.getState().strokes : []);
      }
    }

    async function connectDoc(nextDocId) {
      if (session) { session.destroy(); session = null; }
      if (relay) { relay.stop(); relay = null; }
      docId = String(nextDocId || 'click2read-collab-doc').trim() || 'click2read-collab-doc';
      docInput.value = docId;

      relay = new YjsRelayClient({
        baseURL: opts.yjsBaseURL !== undefined ? opts.yjsBaseURL : opts.baseURL,
        docId: docId,
        token: opts.token,
        tokenHeader: opts.tokenHeader,
        fetch: opts.fetch,
        onUpdate: (bytes, seq) => {
          statusPill.className = 'status-pill ok';
          statusPill.textContent = 'Sincronizado · seq ' + seq;
          if (typeof opts.onYjsUpdate === 'function') opts.onYjsUpdate(bytes, seq);
        },
        onStatus: (st) => {
          statusPill.className = st.connected ? 'status-pill ok' : 'status-pill';
          statusPill.textContent = st.connected ? ('Conectado · seq ' + st.seq) : ('Sin conexión · seq ' + st.seq);
        }
      });

      try {
        await loadPackScript(client, 'collab-yjs', assets.script, doc, opts);
        const Y = opts.yjs || global.Click2ReadYjs || global.SuisoYjs || global.Y;
        if (!Y || typeof Y.Doc !== 'function') {
          statusPill.textContent = 'Relé listo · esperando Yjs bundle';
          return;
        }
        session = createYjsCollabSession(Y, relay, {
          onChange: syncViewsFromSession,
          onError: (err) => { statusPill.textContent = 'Error Yjs: ' + (err && err.message || err); }
        });
        if (opts.initialMarkdown && !session.getState().markdown) {
          session.setMarkdown(opts.initialMarkdown);
        }
        if (!opts.skipAutoStart) {
          relay.start();
        }
        statusPill.className = 'status-pill ok';
        statusPill.textContent = 'Yjs CRDT activo · doc "' + docId + '"';
        syncViewsFromSession();
      } catch (err) {
        statusPill.className = 'status-pill err';
        statusPill.textContent = 'Error cargando Yjs: ' + err.message;
      }
    }

    const btnSaveSnap = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn green sm',
      textContent: 'Guardar snapshot',
      onclick: async () => {
        if (mode === 'markdown') {
          await saveTextCopySafe(opts, docId + '-' + stampNow() + '.md', mdArea.value, 'snapshot Markdown colaborativo Yjs');
        } else if (mode === 'kanban') {
          const data = session ? session.getState().kanban : [];
          await saveTextCopySafe(opts, docId + '-kanban-' + stampNow() + '.json', JSON.stringify(data, null, 2), 'snapshot Kanban colaborativo Yjs');
        } else {
          const dataUrl = wbCanvas.toDataURL('image/png');
          await saveBinaryCopySafe(opts, docId + '-pizarra-' + stampNow() + '.png', base64ToBytes(dataUrl.split(',')[1] || ''), 'image/png', 'snapshot Pizarra colaborativa Yjs');
        }
        notify('Snapshot colaborativo guardado.');
      }
    });

    const toolbar = el(doc, 'div', { className: 'v-toolbar' }, [
      docInput,
      el(doc, 'button', { type: 'button', className: 'pill-btn silver sm', textContent: 'Conectar sala', onclick: () => connectDoc(docInput.value) }),
      el(doc, 'button', { type: 'button', className: 'pill-btn blue sm', textContent: 'Markdown', onclick: () => { mode = 'markdown'; renderMode(); } }),
      el(doc, 'button', { type: 'button', className: 'pill-btn silver sm', textContent: 'Kanban', onclick: () => { mode = 'kanban'; renderMode(); } }),
      el(doc, 'button', { type: 'button', className: 'pill-btn silver sm', textContent: 'Pizarra', onclick: () => { mode = 'whiteboard'; renderMode(); } }),
      btnSaveSnap,
      statusPill
    ]);

    renderMode();
    host.appendChild(toolbar);
    host.appendChild(stage);
    host.appendChild(el(doc, 'div', { className: 'muted-note', textContent: 'Relé binario Yjs Go stdlib en 127.0.0.1: /yjs/update y /yjs/updates.' }));

    connectDoc(docId);

    return {
      getRelay: () => relay,
      getSession: () => session,
      getMode: () => mode,
      setMode: (m) => { mode = m; renderMode(); },
      destroy: () => {
        if (session) { session.destroy(); session = null; }
        if (relay) { relay.stop(); relay = null; }
      }
    };
  }

  // ============================================================================

    return mountCollabYjsStudio;
  }

  global.__Click2ReadPacksSuiteFactories = global.__Click2ReadPacksSuiteFactories || {};
  global.__Click2ReadPacksSuiteFactories['collab-yjs'] = createSuite;
  if (typeof module === 'object' && module.exports) {
    module.exports = createSuite;
  }
})(typeof window !== 'undefined' ? window : globalThis);
