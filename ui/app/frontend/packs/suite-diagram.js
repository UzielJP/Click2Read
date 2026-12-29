'use strict';
/* Suite modular bajo demanda: diagram-studio (cargada solo al abrirla). */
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
    const exportExcalidrawJSON = ctx.exportExcalidrawJSON;
    const parseExcalidrawJSON = ctx.parseExcalidrawJSON;
    const renderSketchElementsToSVG = ctx.renderSketchElementsToSVG;
    const loadPackScript = ctx.loadPackScript;

  // 13. SUITE 6: DIAGRAM STUDIO (MERMAID + FABRIC.JS + BOCETOS EXCALIDRAW)
  // ============================================================================

  const MERMAID_PRESETS = {
    flowchart: 'flowchart LR\n  A[Carpeta local] --> B{Click2Read Offline}\n  B --> C[Visores 100% locales]\n  B --> D[Publicar con confirmación]',
    sequence: 'sequenceDiagram\n  Usuario->>Click2Read: Abrir archivo local\n  Click2Read->>MotorGo: Leer en 127.0.0.1\n  MotorGo-->>Usuario: Render offline seguro',
    state: 'stateDiagram-v2\n  [*] --> Privado\n  Privado --> Revision: Preparar\n  Revision --> Publicado: Confirmación usuario\n  Publicado --> Privado: Apagar',
    class: 'classDiagram\n  class Pack {\n    +string id\n    +bool enabled\n    +toggle()\n  }',
    er: 'erDiagram\n  CARPETA ||--o{ ARCHIVO : contiene\n  CARPETA ||--o{ SALA : comparte'
  };

  function safeMountSvgString(doc, targetEl, svgMarkup) {
    clearNode(targetEl);
    if (typeof DOMParser !== 'function') {
      targetEl.textContent = svgMarkup;
      return null;
    }
    const parser = new DOMParser();
    const parsed = parser.parseFromString(String(svgMarkup || ''), 'image/svg+xml');
    const svgRoot = parsed && parsed.documentElement && parsed.documentElement.tagName.toLowerCase() === 'svg'
      ? parsed.documentElement
      : null;
    if (!svgRoot) {
      targetEl.textContent = 'No se pudo interpretar el SVG generado.';
      return null;
    }
    // Eliminar cualquier nodo peligroso o manejador de evento inline antes de insertar (M-12).
    const dangerous = svgRoot.querySelectorAll('script, iframe, object, embed, foreignObject, animate, set, animateTransform');
    dangerous.forEach((n) => n.remove());
    const allNodes = svgRoot.querySelectorAll('*');
    allNodes.forEach((n) => {
      Array.from(n.attributes || []).forEach((at) => {
        const name = at.name.toLowerCase();
        const val = String(at.value || '').trim().toLowerCase();
        const isRef = name === 'href' || name === 'xlink:href' || name === 'src';
        const unsafeRef = isRef && (val.startsWith('javascript:') || val.startsWith('data:') || /^https?:/i.test(val));
        if (name.startsWith('on') || unsafeRef) {
          n.removeAttribute(at.name);
        }
      });
    });
    const imported = typeof doc.importNode === 'function' ? doc.importNode(svgRoot, true) : svgRoot;
    targetEl.appendChild(imported);
    return imported;
  }

  async function svgStringToPngBlob(doc, svgMarkup, fallbackW, fallbackH) {
    const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('No se pudo rasterizar SVG a PNG'));
        im.src = url;
      });
      const cv = doc.createElement('canvas');
      cv.width = Math.max(100, img.naturalWidth || fallbackW || 900);
      cv.height = Math.max(100, img.naturalHeight || fallbackH || 520);
      const c2d = cv.getContext('2d');
      c2d.fillStyle = '#ffffff';
      c2d.fillRect(0, 0, cv.width, cv.height);
      c2d.drawImage(img, 0, 0, cv.width, cv.height);
      return await new Promise((resolve) => cv.toBlob((b) => resolve(b), 'image/png'));
    } finally {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }
  }

  function mountDiagramStudio(doc, host, pack, entryUrl, client, opts) {
    const assets = PACK_RUNTIME_ASSETS['diagram-studio'];
    const notify = typeof opts.toast === 'function' ? opts.toast : () => {};
    let activeTool = opts.initialTool || (/\.excalidraw$/i.test(opts.relPath || '') ? 'excalidraw' : 'mermaid');
    let fabricCanvas = null;
    let lastMermaidSvg = '';
    let mermaidCounter = 0;
    let renderDebounce = null;
    const cleanups = [];

    // --- Tab 1: Mermaid ---
    const mermaidPane = el(doc, 'div', { className: 'click2read-suite-host' });
    const presetSel = el(doc, 'select', {
      className: 'aero-select sm',
      'aria-label': 'Plantilla Mermaid',
      onchange: () => {
        if (MERMAID_PRESETS[presetSel.value]) {
          srcArea.value = MERMAID_PRESETS[presetSel.value];
          renderMermaidLive();
        }
      }
    }, [
      el(doc, 'option', { value: '', textContent: 'Plantillas Mermaid…' }),
      el(doc, 'option', { value: 'flowchart', textContent: 'Diagrama de flujo' }),
      el(doc, 'option', { value: 'sequence', textContent: 'Secuencia' }),
      el(doc, 'option', { value: 'state', textContent: 'Estados' }),
      el(doc, 'option', { value: 'class', textContent: 'Clases' }),
      el(doc, 'option', { value: 'er', textContent: 'Entidad-Relación' })
    ]);
    const srcArea = el(doc, 'textarea', {
      className: 'aero-input',
      rows: '6',
      value: opts.initialDiagram || MERMAID_PRESETS.flowchart,
      'aria-label': 'Código Mermaid'
    });
    const mermaidStage = el(doc, 'div', { className: 'click2read-diagram-svg-stage', textContent: 'Mermaid listo. Tocá "Renderizar" para dibujar el diagrama.' });
    const mermaidStatus = el(doc, 'div', { className: 'muted-note', textContent: 'Mermaid con securityLevel: strict (cero scripts, cero CDN).' });

    async function renderMermaidLive() {
      try {
        await loadPackScript(client, 'diagram-studio', assets.mermaidScript, doc, opts);
        const mmd = opts.mermaid || global.mermaid;
        if (!mmd || typeof mmd.render !== 'function') {
          mermaidStatus.textContent = 'Mermaid no disponible en este entorno.';
          return;
        }
        if (typeof mmd.initialize === 'function') {
          mmd.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default' });
        }
        mermaidCounter += 1;
        const out = await mmd.render('click2read-mmd-' + Date.now() + '-' + mermaidCounter, srcArea.value || '');
        const svgText = typeof out === 'string' ? out : (out && out.svg ? out.svg : '');
        lastMermaidSvg = svgText;
        safeMountSvgString(doc, mermaidStage, svgText);
        mermaidStatus.textContent = 'Diagrama Mermaid renderizado localmente.';
      } catch (err) {
        mermaidStatus.textContent = 'Error de sintaxis Mermaid: ' + (err && err.message ? err.message : String(err));
      }
    }

    srcArea.oninput = () => {
      clearTimeout(renderDebounce);
      renderDebounce = setTimeout(renderMermaidLive, 450);
    };

    mermaidPane.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [
      presetSel,
      el(doc, 'button', { type: 'button', className: 'pill-btn blue sm', textContent: 'Renderizar', onclick: renderMermaidLive }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: 'Guardar .mmd',
        onclick: () => saveTextCopySafe(opts, opts.relPath && /\.mmd$|\.mermaid$/i.test(opts.relPath) ? opts.relPath : ('diagrama-' + stampNow() + '.mmd'), srcArea.value, 'diagrama Mermaid')
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn green sm',
        textContent: 'Exportar SVG',
        onclick: () => {
          if (!lastMermaidSvg) { notify('Renderizá el diagrama primero.'); return; }
          saveTextCopySafe(opts, 'diagrama-' + stampNow() + '.svg', lastMermaidSvg, 'SVG exportado desde Mermaid');
        }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: 'Exportar PNG',
        onclick: async () => {
          if (!lastMermaidSvg) { notify('Renderizá el diagrama primero.'); return; }
          try {
            const png = await svgStringToPngBlob(doc, lastMermaidSvg, 960, 540);
            await saveBinaryCopySafe(opts, 'diagrama-' + stampNow() + '.png', png, 'image/png', 'PNG exportado desde Mermaid');
          } catch (err) {
            mermaidStatus.textContent = 'Error exportando PNG: ' + err.message;
          }
        }
      })
    ]));
    mermaidPane.appendChild(srcArea);
    mermaidPane.appendChild(mermaidStage);
    mermaidPane.appendChild(mermaidStatus);

    // --- Tab 2: Fabric.js ---
    const fabricPane = el(doc, 'div', { className: 'click2read-suite-host hidden' });
    const fabColor = el(doc, 'input', { type: 'color', value: '#1a7de0', title: 'Color Fabric.js', 'aria-label': 'Color del objeto' });
    const fabSize = el(doc, 'input', { type: 'range', min: '1', max: '20', value: '3', title: 'Grosor de trazo' });
    const fabImgInput = el(doc, 'input', { type: 'file', accept: 'image/*', className: 'hidden' });
    const fabCanvasEl = el(doc, 'canvas', { width: '860', height: '460' });
    const fabStatus = el(doc, 'div', { className: 'muted-note', textContent: 'Lienzo vectorial Fabric.js offline.' });

    async function ensureFabricCanvas() {
      if (fabricCanvas) return fabricCanvas;
      await loadPackScript(client, 'diagram-studio', assets.fabricScript, doc, opts);
      const F = opts.fabric || global.fabric;
      if (!F || !F.Canvas) {
        fabStatus.textContent = 'Fabric.js no disponible en este entorno.';
        return null;
      }
      fabricCanvas = new F.Canvas(fabCanvasEl, {
        width: 860,
        height: 460,
        backgroundColor: '#ffffff',
        isDrawingMode: false
      });
      fabStatus.textContent = 'Fabric.js activo: seleccioná, dibujá o agregá formas vectoriales.';
      return fabricCanvas;
    }

    fabImgInput.onchange = async () => {
      const f = fabImgInput.files && fabImgInput.files[0];
      if (!f) return;
      const cv = await ensureFabricCanvas();
      const F = opts.fabric || global.fabric;
      if (!cv || !F) return;
      const objUrl = URL.createObjectURL(f);
      try {
        const ImgCls = F.FabricImage || F.Image;
        if (ImgCls && typeof ImgCls.fromURL === 'function') {
          const maybePromise = ImgCls.fromURL(objUrl, { crossOrigin: 'anonymous' });
          const imgObj = (maybePromise && typeof maybePromise.then === 'function')
            ? await maybePromise
            : await new Promise((res) => ImgCls.fromURL(objUrl, res));
          if (imgObj) {
            imgObj.scaleToWidth(Math.min(320, imgObj.width || 320));
            cv.add(imgObj);
            cv.renderAll();
          }
        }
      } catch (err) {
        fabStatus.textContent = 'Error insertando imagen: ' + err.message;
      } finally {
        fabImgInput.value = '';
      }
    };

    fabricPane.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [
      el(doc, 'button', { type: 'button', className: 'pill-btn silver sm', textContent: 'Seleccionar', onclick: async () => { const cv = await ensureFabricCanvas(); if (cv) cv.isDrawingMode = false; } }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn blue sm',
        textContent: 'Dibujo libre',
        onclick: async () => {
          const cv = await ensureFabricCanvas();
          const F = opts.fabric || global.fabric;
          if (!cv) return;
          cv.isDrawingMode = true;
          if (!cv.freeDrawingBrush && F && F.PencilBrush) cv.freeDrawingBrush = new F.PencilBrush(cv);
          if (cv.freeDrawingBrush) {
            cv.freeDrawingBrush.color = fabColor.value;
            cv.freeDrawingBrush.width = Number(fabSize.value) || 3;
          }
        }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: '+ Rect',
        onclick: async () => {
          const cv = await ensureFabricCanvas();
          const F = opts.fabric || global.fabric;
          if (!cv || !F) return;
          cv.isDrawingMode = false;
          cv.add(new F.Rect({ left: 80, top: 80, width: 140, height: 90, fill: 'transparent', stroke: fabColor.value, strokeWidth: Number(fabSize.value) || 2, rx: 6, ry: 6 }));
          cv.renderAll();
        }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: '+ Círculo',
        onclick: async () => {
          const cv = await ensureFabricCanvas();
          const F = opts.fabric || global.fabric;
          if (!cv || !F) return;
          cv.isDrawingMode = false;
          cv.add(new F.Circle({ left: 160, top: 120, radius: 54, fill: 'transparent', stroke: fabColor.value, strokeWidth: Number(fabSize.value) || 2 }));
          cv.renderAll();
        }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: '+ Triángulo',
        onclick: async () => {
          const cv = await ensureFabricCanvas();
          const F = opts.fabric || global.fabric;
          if (!cv || !F) return;
          cv.isDrawingMode = false;
          cv.add(new F.Triangle({ left: 240, top: 100, width: 110, height: 100, fill: 'transparent', stroke: fabColor.value, strokeWidth: Number(fabSize.value) || 2 }));
          cv.renderAll();
        }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: '+ Texto',
        onclick: async () => {
          const cv = await ensureFabricCanvas();
          const F = opts.fabric || global.fabric;
          if (!cv || !F) return;
          cv.isDrawingMode = false;
          const TxtCls = F.IText || F.Textbox || F.Text;
          cv.add(new TxtCls('Etiqueta Click2Read', { left: 120, top: 140, fill: fabColor.value, fontSize: 22, fontFamily: 'Segoe UI, sans-serif' }));
          cv.renderAll();
        }
      }),
      fabColor,
      fabSize,
      el(doc, 'button', { type: 'button', className: 'pill-btn silver sm', textContent: '+ Imagen', onclick: () => fabImgInput.click() }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: 'Borrar sel.',
        onclick: () => {
          if (!fabricCanvas) return;
          const act = fabricCanvas.getActiveObjects ? fabricCanvas.getActiveObjects() : [];
          act.forEach((o) => fabricCanvas.remove(o));
          if (fabricCanvas.discardActiveObject) fabricCanvas.discardActiveObject();
          fabricCanvas.renderAll();
        }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: 'Limpiar',
        onclick: () => { if (fabricCanvas) { fabricCanvas.clear(); fabricCanvas.backgroundColor = '#ffffff'; fabricCanvas.renderAll(); } }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn green sm',
        textContent: 'Exportar PNG',
        onclick: async () => {
          const cv = await ensureFabricCanvas();
          if (!cv) return;
          const dataUrl = cv.toDataURL({ format: 'png' });
          const bytes = base64ToBytes(dataUrl.split(',')[1] || '');
          await saveBinaryCopySafe(opts, 'lienzo-fabric-' + stampNow() + '.png', bytes, 'image/png', 'exportado desde Fabric.js');
        }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: 'Exportar SVG',
        onclick: async () => {
          const cv = await ensureFabricCanvas();
          if (!cv) return;
          await saveTextCopySafe(opts, 'lienzo-fabric-' + stampNow() + '.svg', cv.toSVG(), 'SVG exportado desde Fabric.js');
        }
      }),
      fabImgInput
    ]));
    fabricPane.appendChild(el(doc, 'div', { className: 'click2read-diagram-canvas-wrap' }, [fabCanvasEl]));
    fabricPane.appendChild(fabStatus);

    // --- Tab 3: Bocetos / Excalidraw (Rough.js + JSON .excalidraw) ---
    const sketchPane = el(doc, 'div', { className: 'click2read-suite-host hidden' });
    let sketchTool = 'rectangle';
    let sketchElements = [];
    let undoStack = [];
    let redoStack = [];
    let roughLib = null;
    let draftEl = null;

    if (opts.initialExcalidraw) {
      try {
        sketchElements = parseExcalidrawJSON(opts.initialExcalidraw).elements;
      } catch (_) {}
    }

    const skToolSel = el(doc, 'select', {
      className: 'aero-select sm',
      'aria-label': 'Herramienta de boceto',
      onchange: () => { sketchTool = skToolSel.value; }
    }, [
      ['rectangle', 'Rectángulo'],
      ['ellipse', 'Elipse'],
      ['diamond', 'Rombo'],
      ['arrow', 'Flecha'],
      ['line', 'Línea'],
      ['freedraw', 'Trazo libre'],
      ['text', 'Texto']
    ].map(([v, l]) => el(doc, 'option', { value: v, textContent: l })));

    const skColor = el(doc, 'input', { type: 'color', value: '#103c64', title: 'Color de trazo' });
    const skFill = el(doc, 'input', { type: 'color', value: '#dff1ff', title: 'Color de relleno' });
    const skFillChk = el(doc, 'input', { type: 'checkbox', checked: false, 'aria-label': 'Usar relleno' });
    const skCanvas = el(doc, 'canvas', { width: '860', height: '460', className: 'click2read-sketch-canvas' });
    const skImportInp = el(doc, 'input', { type: 'file', accept: '.excalidraw,.json,application/json', className: 'hidden' });
    const skStatus = el(doc, 'div', { className: 'muted-note', textContent: 'Pizarra de bocetos Rough.js compatible con formato .excalidraw (v2).' });

    function pushUndoSnapshot() {
      undoStack.push(JSON.parse(JSON.stringify(sketchElements)));
      if (undoStack.length > 50) undoStack.shift();
      redoStack = [];
    }

    function redrawSketch() {
      const c2d = skCanvas.getContext ? skCanvas.getContext('2d') : null;
      if (!c2d) return;
      c2d.fillStyle = '#ffffff';
      c2d.fillRect(0, 0, skCanvas.width, skCanvas.height);
      const rc = roughLib && typeof roughLib.canvas === 'function' ? roughLib.canvas(skCanvas) : null;
      const list = draftEl ? sketchElements.concat([draftEl]) : sketchElements;
      list.forEach((it) => {
        const ropts = {
          stroke: it.strokeColor || '#103c64',
          strokeWidth: it.strokeWidth || 2,
          roughness: it.roughness !== undefined ? it.roughness : 1.4,
          seed: it.seed || 42,
          fill: it.backgroundColor && it.backgroundColor !== 'transparent' ? it.backgroundColor : undefined,
          fillStyle: it.fillStyle || 'hachure'
        };
        if (it.type === 'rectangle') {
          if (rc) rc.rectangle(it.x, it.y, it.width, it.height, ropts);
          else { c2d.strokeStyle = ropts.stroke; c2d.strokeRect(it.x, it.y, it.width, it.height); }
        } else if (it.type === 'ellipse') {
          if (rc) rc.ellipse(it.x + it.width / 2, it.y + it.height / 2, Math.abs(it.width), Math.abs(it.height), ropts);
          else { c2d.beginPath(); c2d.ellipse(it.x + it.width / 2, it.y + it.height / 2, Math.abs(it.width / 2), Math.abs(it.height / 2), 0, 0, Math.PI * 2); c2d.stroke(); }
        } else if (it.type === 'diamond') {
          const pts = [
            [it.x + it.width / 2, it.y],
            [it.x + it.width, it.y + it.height / 2],
            [it.x + it.width / 2, it.y + it.height],
            [it.x, it.y + it.height / 2]
          ];
          if (rc) rc.polygon(pts, ropts);
          else { c2d.beginPath(); c2d.moveTo(pts[0][0], pts[0][1]); pts.slice(1).forEach((p) => c2d.lineTo(p[0], p[1])); c2d.closePath(); c2d.stroke(); }
        } else if (it.type === 'line' || it.type === 'arrow') {
          const x2 = it.x + it.width;
          const y2 = it.y + it.height;
          if (rc) rc.line(it.x, it.y, x2, y2, ropts);
          else { c2d.beginPath(); c2d.moveTo(it.x, it.y); c2d.lineTo(x2, y2); c2d.stroke(); }
          if (it.type === 'arrow') {
            const ang = Math.atan2(y2 - it.y, x2 - it.x);
            const hl = 14;
            const p1 = [x2 - hl * Math.cos(ang - 0.45), y2 - hl * Math.sin(ang - 0.45)];
            const p2 = [x2 - hl * Math.cos(ang + 0.45), y2 - hl * Math.sin(ang + 0.45)];
            if (rc) {
              rc.line(x2, y2, p1[0], p1[1], ropts);
              rc.line(x2, y2, p2[0], p2[1], ropts);
            } else {
              c2d.beginPath(); c2d.moveTo(p1[0], p1[1]); c2d.lineTo(x2, y2); c2d.lineTo(p2[0], p2[1]); c2d.stroke();
            }
          }
        } else if (it.type === 'freedraw' && Array.isArray(it.points) && it.points.length > 1) {
          c2d.save();
          c2d.strokeStyle = ropts.stroke;
          c2d.lineWidth = ropts.strokeWidth;
          c2d.lineCap = 'round';
          c2d.lineJoin = 'round';
          c2d.beginPath();
          c2d.moveTo(it.x + it.points[0][0], it.y + it.points[0][1]);
          for (let i = 1; i < it.points.length; i++) {
            c2d.lineTo(it.x + it.points[i][0], it.y + it.points[i][1]);
          }
          c2d.stroke();
          c2d.restore();
        } else if (it.type === 'text') {
          c2d.save();
          c2d.fillStyle = ropts.stroke;
          c2d.font = (it.fontSize || 18) + 'px "Segoe UI", sans-serif';
          c2d.fillText(it.text || '', it.x, it.y + (it.fontSize || 18));
          c2d.restore();
        }
      });
    }

    async function ensureRoughReady() {
      if (roughLib) return roughLib;
      try {
        await loadPackScript(client, 'diagram-studio', assets.roughScript, doc, opts);
        roughLib = opts.rough || global.rough || null;
        if (roughLib) skStatus.textContent = 'Rough.js activo · dibujá libremente o importá/exportá .excalidraw.';
      } catch (err) {
        skStatus.textContent = 'Rough.js pendiente (' + err.message + '), usando trazado Canvas 2D.';
      }
      redrawSketch();
      return roughLib;
    }

    if (typeof skCanvas.addEventListener === 'function') {
      const toPt = (ev) => {
        const r = skCanvas.getBoundingClientRect();
        const src = ev.touches ? ev.touches[0] : ev;
        return {
          x: ((src.clientX - r.left) / (r.width || 1)) * skCanvas.width,
          y: ((src.clientY - r.top) / (r.height || 1)) * skCanvas.height
        };
      };
      const onDown = (ev) => {
        const pt = toPt(ev);
        if (sketchTool === 'text') {
          const txt = typeof global.prompt === 'function' ? global.prompt('Texto para el boceto:', 'Idea clave') : 'Nota';
          if (txt && txt.trim()) {
            pushUndoSnapshot();
            sketchElements.push({
              id: 'sk-' + Date.now(),
              type: 'text',
              x: pt.x,
              y: pt.y,
              width: txt.length * 10,
              height: 24,
              text: txt.trim(),
              fontSize: 18,
              strokeColor: skColor.value,
              backgroundColor: 'transparent',
              strokeWidth: 2,
              roughness: 1.4,
              seed: Math.floor(Math.random() * 99999)
            });
            redrawSketch();
          }
          return;
        }
        draftEl = {
          id: 'sk-' + Date.now(),
          type: sketchTool,
          x: pt.x,
          y: pt.y,
          width: 0,
          height: 0,
          strokeColor: skColor.value,
          backgroundColor: skFillChk.checked ? skFill.value : 'transparent',
          strokeWidth: 2,
          roughness: 1.4,
          seed: Math.floor(Math.random() * 99999),
          points: sketchTool === 'freedraw' ? [[0, 0]] : undefined
        };
      };
      const onMove = (ev) => {
        if (!draftEl) return;
        if (ev.cancelable) ev.preventDefault();
        const pt = toPt(ev);
        if (draftEl.type === 'freedraw') {
          draftEl.points.push([pt.x - draftEl.x, pt.y - draftEl.y]);
        } else {
          draftEl.width = pt.x - draftEl.x;
          draftEl.height = pt.y - draftEl.y;
          if (draftEl.type === 'line' || draftEl.type === 'arrow') {
            draftEl.points = [[0, 0], [draftEl.width, draftEl.height]];
          }
        }
        redrawSketch();
      };
      const onUp = () => {
        if (!draftEl) return;
        pushUndoSnapshot();
        sketchElements.push(draftEl);
        draftEl = null;
        redrawSketch();
      };
      skCanvas.addEventListener('mousedown', onDown);
      skCanvas.addEventListener('mousemove', onMove);
      if (typeof global.addEventListener === 'function') {
        global.addEventListener('mouseup', onUp);
        cleanups.push(() => global.removeEventListener('mouseup', onUp));
      }
      skCanvas.addEventListener('touchstart', onDown, { passive: false });
      skCanvas.addEventListener('touchmove', onMove, { passive: false });
      skCanvas.addEventListener('touchend', onUp);
    }

    skImportInp.onchange = async () => {
      const f = skImportInp.files && skImportInp.files[0];
      if (!f) return;
      try {
        const parsed = parseExcalidrawJSON(await f.text());
        pushUndoSnapshot();
        sketchElements = parsed.elements;
        redrawSketch();
        skStatus.textContent = 'Importado .excalidraw (' + sketchElements.length + ' elementos).';
      } catch (err) {
        skStatus.textContent = 'Error importando .excalidraw: ' + err.message;
      } finally {
        skImportInp.value = '';
      }
    };

    sketchPane.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [
      skToolSel,
      skColor,
      el(doc, 'label', { className: 'muted-note' }, [skFillChk, ' Relleno']),
      skFill,
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: '↶ Deshacer',
        onclick: () => {
          if (!undoStack.length) return;
          redoStack.push(JSON.parse(JSON.stringify(sketchElements)));
          sketchElements = undoStack.pop();
          redrawSketch();
        }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: '↷ Rehacer',
        onclick: () => {
          if (!redoStack.length) return;
          undoStack.push(JSON.parse(JSON.stringify(sketchElements)));
          sketchElements = redoStack.pop();
          redrawSketch();
        }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: 'Limpiar',
        onclick: () => { pushUndoSnapshot(); sketchElements = []; redrawSketch(); }
      }),
      el(doc, 'button', { type: 'button', className: 'pill-btn silver sm', textContent: 'Importar .excalidraw', onclick: () => skImportInp.click() }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn green sm',
        textContent: 'Guardar .excalidraw',
        onclick: () => {
          const json = JSON.stringify(exportExcalidrawJSON(sketchElements), null, 2);
          const target = (opts.relPath && /\.excalidraw$/i.test(opts.relPath)) ? opts.relPath : ('boceto-' + stampNow() + '.excalidraw');
          saveTextCopySafe(opts, target, json, 'boceto guardado desde Diagram Studio');
        }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: 'Exportar SVG',
        onclick: () => {
          const svg = renderSketchElementsToSVG(sketchElements, { width: skCanvas.width, height: skCanvas.height });
          saveTextCopySafe(opts, 'boceto-' + stampNow() + '.svg', svg, 'SVG exportado desde Bocetos');
        }
      }),
      el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        textContent: 'Exportar PNG',
        onclick: async () => {
          const dataUrl = skCanvas.toDataURL('image/png');
          const bytes = base64ToBytes(dataUrl.split(',')[1] || '');
          await saveBinaryCopySafe(opts, 'boceto-' + stampNow() + '.png', bytes, 'image/png', 'PNG exportado desde Bocetos');
        }
      }),
      skImportInp
    ]));
    sketchPane.appendChild(el(doc, 'div', { className: 'click2read-diagram-canvas-wrap' }, [skCanvas]));
    sketchPane.appendChild(skStatus);

    const btnTabMmd = el(doc, 'button', { type: 'button', className: 'pill-btn blue sm', textContent: 'Mermaid', onclick: () => setTool('mermaid') });
    const btnTabFab = el(doc, 'button', { type: 'button', className: 'pill-btn silver sm', textContent: 'Fabric.js', onclick: () => setTool('fabric') });
    const btnTabEx = el(doc, 'button', { type: 'button', className: 'pill-btn silver sm', textContent: 'Bocetos / Excalidraw', onclick: () => setTool('excalidraw') });
    const stageWrap = el(doc, 'div', { 'data-diagram-stage': activeTool }, [mermaidPane, fabricPane, sketchPane]);

    function setTool(tool) {
      activeTool = tool;
      stageWrap.setAttribute('data-diagram-stage', tool);
      mermaidPane.className = tool === 'mermaid' ? 'click2read-suite-host' : 'click2read-suite-host hidden';
      fabricPane.className = tool === 'fabric' ? 'click2read-suite-host' : 'click2read-suite-host hidden';
      sketchPane.className = tool === 'excalidraw' ? 'click2read-suite-host' : 'click2read-suite-host hidden';
      btnTabMmd.className = 'pill-btn ' + (tool === 'mermaid' ? 'blue' : 'silver') + ' sm';
      btnTabFab.className = 'pill-btn ' + (tool === 'fabric' ? 'blue' : 'silver') + ' sm';
      btnTabEx.className = 'pill-btn ' + (tool === 'excalidraw' ? 'blue' : 'silver') + ' sm';
      if (tool === 'mermaid') renderMermaidLive();
      else if (tool === 'fabric') ensureFabricCanvas();
      else if (tool === 'excalidraw') ensureRoughReady();
    }

    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [btnTabMmd, btnTabFab, btnTabEx]));
    host.appendChild(stageWrap);
    setTool(activeTool);

    return {
      getTool: () => activeTool,
      setTool: setTool,
      getSketchElements: () => sketchElements.slice(),
      destroy: () => {
        clearTimeout(renderDebounce);
        cleanups.forEach((fn) => { try { fn(); } catch (_) {} });
        if (fabricCanvas && typeof fabricCanvas.dispose === 'function') {
          try { fabricCanvas.dispose(); } catch (_) {}
          fabricCanvas = null;
        }
      }
    };
  }

  // ============================================================================

    return mountDiagramStudio;
  }

  global.__Click2ReadPacksSuiteFactories = global.__Click2ReadPacksSuiteFactories || {};
  global.__Click2ReadPacksSuiteFactories['diagram-studio'] = createSuite;
  if (typeof module === 'object' && module.exports) {
    module.exports = createSuite;
  }
})(typeof window !== 'undefined' ? window : globalThis);
