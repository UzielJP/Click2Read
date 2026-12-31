/* Loaded only from the local file tools menu. No HTML evaluation or execution. */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

  const limit = 1024 * 1024;
  let active = null;

  function decode(bytes) {
    if (bytes.byteLength > limit) throw Error(uiText('Edición rápida admite hasta 1 MiB.'));
    let raw;
    try { raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch { throw Error(uiText('Para conservar la codificación, solo se edita texto UTF-8.')); }
    if (raw.includes('\0')) throw Error(uiText('El archivo contiene datos binarios.'));
    const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
    const text = raw.slice(bom.length);
    const eol = text.match(/\r\n?|\n/)?.[0] || '\n';
    const normalized = text.replace(/\r\n?/g, '\n');
    if (normalized.replace(/\n/g, eol) !== text) {
      throw Error(uiText('Hay saltos de línea mezclados. Conservamos el original en modo lectura.'));
    }
    return { raw, normalized, encode: value => bom + value.replace(/\n/g, eol) };
  }

  function indent(value, pos) {
    const line = value.slice(value.lastIndexOf('\n', pos - 1) + 1, pos);
    return '\n' + line.match(/^[\t ]*/)[0] + (/[{[(:]$/.test(line.trimEnd()) ? '  ' : '');
  }

  function profile(name) {
    const ext = name.split('.').pop().toLowerCase();
    if (ext === 'txt') return { kind: 'prose', label: uiText('Texto'), keys: [] };
    if (ext === 'md' || ext === 'markdown') return { kind: 'prose', label: 'Markdown', keys: ['# ', '**', '- ', '> ', '[]', '()'] };
    const config = ['json', 'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg'].includes(ext);
    const markup = ['html', 'htm', 'xml'].includes(ext);
    const keys = config ? ['"', ':', ',', '{', '}', '[', ']', '=']
      : markup ? ['<', '>', '/', '=', '"', '-']
      : ext === 'py' ? [':', '(', ')', '#', '=', '[', ']']
      : ['{', '}', '(', ')', ';', '=', ':', '[', ']', '/', '"'];
    return { kind: 'code', label: ext.toUpperCase(), keys };
  }

  async function open(file, ctx) {
    if (active || ctx.standalone || !file.editable || !file.version) return;
    const V = global.FiderViewers;
    const el = V.el;
    const format = profile(file.name);
    const prose = format.kind === 'prose';
    const root = ctx.root;
    const path = file.relPath;
    const version = file.version;
    const read = async () => decode(await V.fetchFileBuffer({ relPath: path }, { ...ctx, maxBytes: limit }));
    const box = el('dialog', { className: 'qe', 'aria-label': uiText('Edición rápida de ') + file.name });
    box.dataset.kind = format.kind;
    const button = (label, title, click) => {
      const b = el('button', { type: 'button', title, 'aria-label': title }, label);
      b.onclick = click;
      return b;
    };
    let source, busy = false, timer, composing = false;
    const head = el('div', { className: 'qe-head' });
    const status = el('div', { className: 'qe-status', role: 'status' }, uiText('Abriendo…'));
    const field = el('textarea', {
      'aria-label': format.label + ' · ' + file.name, wrap: prose ? 'soft' : 'off', spellcheck: 'false',
      autocorrect: 'off', autocapitalize: 'off', autocomplete: 'off', dir: 'ltr'
    });
    field.disabled = true;
    const gutter = el('pre', { className: 'qe-lines', 'aria-hidden': 'true' });
    const mirror = el('div', { className: 'qe-mirror', 'aria-hidden': 'true' });
    const sheet = el('div', { className: 'qe-sheet' });
    sheet.append(gutter, mirror, field);
    const tools = el('div', { className: 'qe-tools', role: 'group', 'aria-label': uiText('Atajos de edición') });
    const find = el('div', { className: 'qe-find' });
    const input = (type, label) => el('input', { type, placeholder: label, 'aria-label': label, autocapitalize: 'off', spellcheck: 'false' });
    const query = input('search', uiText('Buscar'));
    const replacement = input('text', uiText('Reemplazo'));
    const line = input('number', uiText('Línea'));
    line.min = 1;
    const dirty = () => source && field.value !== source.normalized;
    const warning = el('div', { className: 'qe-warn', role: 'alert' });
    const cancel = button(uiText('Cancelar'), uiText('Cancelar edición'), back);
    const save = button(uiText('Guardar'), uiText('Guardar con respaldo'), commit);
    save.disabled = true;
    const title = el('div', { className: 'qe-title' });
    title.append(el('strong', { title: file.name }, file.name), el('small', {}, format.label));
    head.append(cancel, title, save);
    warning.append(el('span', {}, uiText('¿Descartar los cambios?')),
      button(uiText('Seguir'), uiText('Seguir editando'), () => { warning.hidden = true; field.focus(); }),
      button(uiText('Descartar'), uiText('Descartar cambios'), close));
    warning.hidden = find.hidden = true;
    const preview = el('div', { className: 'qe-preview', tabindex: '0', 'aria-label': uiText('Vista previa de Markdown') });
    preview.hidden = true;
    const togglePreview = button(uiText('Vista previa'), uiText('Vista previa de Markdown'), () => {
      if (!preview.hidden) return editSource();
      find.hidden = true;
      preview.replaceChildren();
      V.renderSafeMarkdown(preview, field.value);
      preview.hidden = false;
      sheet.hidden = true;
      togglePreview.textContent = uiText('Editar');
      togglePreview.setAttribute('aria-pressed', 'true');
      preview.focus();
    });
    function editSource() {
      if (preview.hidden) return;
      preview.hidden = true;
      preview.replaceChildren();
      sheet.hidden = false;
      togglePreview.textContent = uiText('Vista previa');
      togglePreview.setAttribute('aria-pressed', 'false');
      field.focus();
    }
    const position = el('span', {className:'qe-position'});
    const footer = el('div', {className:'qe-footer'});
    footer.append(position,status);
    box.append(head, warning, find, sheet, preview, footer, tools);
    let starts = [0];
    function showPosition() {
      if (prose || !starts.length) return;
      const index = field.selectionStart;
      let low = 0, high = starts.length;
      while (low + 1 < high) {
        const mid = (low + high) >> 1;
        if (starts[mid] <= index) low = mid;
        else high = mid;
      }
      const location = uiText('Línea ') + (low + 1) + uiText(' · Col. ') + (index - starts[low] + 1);
      if (location !== position.textContent) position.textContent = location;
      sheet.style.setProperty('--active-y', (parseFloat(getComputedStyle(field).paddingTop) + low * parseFloat(getComputedStyle(field).lineHeight) - field.scrollTop) + 'px');
    }
    for (const event of ['keyup','click','select','selectionchange']) field.addEventListener(event, showPosition);
    document.body.append(box);
    active = back;
    function resize() {
      const vv = global.visualViewport;
      if (vv) {
        box.style.height = vv.height + 'px';
        box.style.top = vv.offsetTop + 'px';
      }
    }
    function unload(ev) {
      if (dirty()) { ev.preventDefault(); ev.returnValue = ''; }
    }
    function close() {
      if (busy || !box.isConnected) return;
      active = null;
      observer.disconnect();
      clearTimeout(timer);
      global.removeEventListener('beforeunload', unload);
      global.visualViewport?.removeEventListener('resize', resize);
      global.visualViewport?.removeEventListener('scroll', resize);
      box.close();
      box.remove();
    }
    function back() {
      if (busy) return;
      if (!warning.hidden) { warning.hidden = true; field.focus(); return; }
      if (!preview.hidden) return editSource();
      if (!find.hidden) { find.hidden = true; field.focus(); return; }
      if (!dirty()) return close();
      warning.hidden = false;
      warning.querySelector('button').focus();
    }
    async function commit() {
      if (!dirty() || busy || field.disabled) return;
      const text = source.encode(field.value);
      if (new TextEncoder().encode(text).length > limit) {
        status.textContent = uiText('Superaste 1 MiB. Reducí el contenido para guardar.');
        return;
      }
      busy = field.readOnly = save.disabled = true;
      status.textContent = uiText('Guardando con respaldo…');
      let result;
      try {
        if ((await read()).raw !== source.raw) throw Error(uiText('El original cambió. Copiá tus cambios y volvé a abrirlo.'));
        result = await ctx.adapter.saveText(root, path, text, {
          expectedVersion: version, keepConflictCopy: false, note: uiText('Edición rápida')
        });
        if (!result?.entry || result.conflict) throw Error(uiText('El archivo cambió. Conservamos tu edición abierta.'));
      } catch (err) {
        busy = field.readOnly = save.disabled = false;
        status.textContent = err.message || uiText('No se pudo guardar.');
        return;
      }
      busy = false;
      close();
      ctx.notificar(uiText('Guardado con respaldo.'));
      try { await ctx.onQuickSave(result.entry); }
      catch { ctx.notificar(uiText('Guardado. Volvé a abrir el archivo para actualizar la vista.')); }
    }
    function syncScroll() {
      mirror.style.width = field.clientWidth + 'px';
      mirror.style.height = field.clientHeight + 'px';
      gutter.scrollTop = mirror.scrollTop = field.scrollTop;
      mirror.scrollLeft = field.scrollLeft;
      showPosition();
    }
    function paint() {
      const value = field.value;
      starts = [0];
      for (let i = 0; i < value.length && starts.length < 25000; i++) if (value[i] === '\n') starts.push(i + 1);
      const count = starts.length;
      if (count >= 25000 || prose) starts = [];
      position.hidden = !starts.length;
      if (!starts.length) sheet.style.removeProperty('--active-y');
      if (format.label === 'Markdown') togglePreview.disabled = value.length > 250000;
      const rich = !prose && !composing && value.length <= 32000 && count < 3000;
      const numbered = !prose && count < 25000;
      gutter.textContent = numbered ? Array.from({ length: count }, (_, i) => i + 1).join('\n') : '';
      sheet.style.setProperty('--gutter', numbered ? (String(count).length + 2) + 'ch' : '0px');
      mirror.replaceChildren();
      if (rich) mirror.appendChild(V.renderHighlightedCode(value + '\n'));
      sheet.classList.toggle('qe-rich', rich);
      syncScroll();
    }
    function changed() {
      warning.hidden = true;
      save.disabled = !dirty();
      title.querySelector('small').textContent = dirty() ? format.label + uiText(' · Sin guardar') : format.label;
      status.textContent = dirty() ? 'UTF-8' : uiText('Respaldo al guardar');
      sheet.classList.remove('qe-rich');
      clearTimeout(timer);
      timer = setTimeout(paint, 100);
    }
    function insert(value) {
      if (busy || field.disabled) return;
      field.focus({ preventScroll: true });
      if (!document.execCommand('insertText', false, value)) {
        field.setRangeText(value, field.selectionStart, field.selectionEnd, 'end');
        changed();
      }
    }
    function select(start, end) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(start, end);
      const row = field.value.slice(0, start).split('\n').length - 1;
      // Measure the target with the same wrapping, tab size and font as the field.
      const probe = field.cloneNode(false);
      probe.value = field.value.slice(0, start);
      probe.style.cssText = 'height:1px;visibility:hidden;overflow:hidden;width:' + field.clientWidth + 'px';
      sheet.append(probe);
      const style = getComputedStyle(field);
      const y = probe.scrollHeight - parseFloat(style.paddingBottom) - parseFloat(style.lineHeight);
      field.scrollTop = Math.max(0, y - field.clientHeight / 3);
      if (!prose) {
        probe.value = field.value.slice(field.value.lastIndexOf('\n', start - 1) + 1, start);
        field.scrollLeft = probe.scrollWidth > field.clientWidth ? probe.scrollWidth - field.clientWidth * .7 : 0;
      }
      probe.remove();
      status.textContent = uiText('Línea ') + (row + 1);
    }
    function search() {
      const q = query.value;
      if (!q) return query.focus();
      const text = field.value;
      let pos = text.indexOf(q, field.selectionEnd);
      if (pos < 0) pos = text.indexOf(q);
      if (pos < 0) { status.textContent = uiText('Sin coincidencias'); return; }
      select(pos, pos + q.length);
    }
    function goto() {
      const n = Number(line.value);
      const rows = field.value.split('\n');
      if (!Number.isInteger(n) || n < 1 || n > rows.length) {
        status.textContent = uiText('Elegí una línea entre 1 y ') + rows.length;
        return;
      }
      const pos = rows.slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0);
      select(pos, pos);
    }
    function showFind(target) {
      editSource();
      find.hidden = false;
      target.focus();
      target.select();
    }
    find.append(query, button('↓', uiText('Buscar siguiente'), search), line, button('Ir', uiText('Ir a línea'), goto),
      replacement, button(uiText('Reemplazar'), uiText('Reemplazar selección'), () => {
        if (query.value && field.value.slice(field.selectionStart, field.selectionEnd) === query.value) insert(replacement.value);
        else search();
      }), button('×', uiText('Cerrar búsqueda'), () => { find.hidden = true; field.focus(); }));
    tools.append(button(uiText('Buscar'), uiText('Buscar y reemplazar'), () => showFind(query)),
      button('↶', 'Deshacer', () => { field.focus(); document.execCommand('undo'); }),
      button('↷', 'Rehacer', () => { field.focus(); document.execCommand('redo'); }));
    if (format.label === 'Markdown') {
      togglePreview.setAttribute('aria-pressed', 'false');
      tools.insertBefore(togglePreview, tools.children[1]);
    }
    if (!prose) tools.appendChild(button('Tab', uiText('Insertar tabulación'), () => insert('\t')));
    for (const symbol of format.keys) {
      tools.appendChild(button(symbol, symbol, () => {
        const wrap = ['**', '[]', '()'].includes(symbol);
        if (!prose || !wrap) return insert(symbol);
        const start = field.selectionStart;
        const selected = field.value.slice(start, field.selectionEnd);
        const left = symbol === '**' ? symbol : symbol[0];
        const right = symbol === '**' ? symbol : symbol[1];
        insert(left + selected + right);
        field.setSelectionRange(start + left.length, start + left.length + selected.length);
      }));
    }
    tools.onmousedown = ev => ev.preventDefault();
    const observer = new ResizeObserver(syncScroll);
    observer.observe(field);
    field.oncompositionstart = () => { composing = true; sheet.classList.remove('qe-rich'); };
    field.oncompositionend = () => { composing = false; changed(); };
    field.oninput = changed;
    field.onscroll = syncScroll;
    field.onbeforeinput = ev => {
      if (!prose && ev.inputType === 'insertLineBreak' && ev.cancelable && !ev.isComposing) {
        ev.preventDefault();
        insert(indent(field.value, field.selectionStart));
      }
    };
    box.onkeydown = ev => {
      ev.stopPropagation();
      if (ev.isComposing) return;
      const key = ev.key.toLowerCase();
      if (!prose && ev.target === field && key === 'tab' && !ev.shiftKey && !ev.ctrlKey && !ev.altKey) {
        ev.preventDefault();
        insert('\t');
        return;
      }
      if (key === 'escape') { ev.preventDefault(); back(); }
      if (ev.ctrlKey || ev.metaKey) {
        if (['s','f','g'].includes(key)) {
          ev.preventDefault();
          if (key === 's') commit();
          else showFind(key === 'g' ? line : query);
        }
      }
      if (key === 'enter' && find.contains(ev.target) && ev.target.tagName === 'INPUT') {
        ev.preventDefault();
        if (ev.target === line) goto(); else search();
      }
    };
    box.oncancel = ev => { ev.preventDefault(); back(); };
    global.addEventListener('beforeunload', unload);
    global.visualViewport?.addEventListener('resize', resize);
    global.visualViewport?.addEventListener('scroll', resize);
    box.showModal();
    resize();
    try {
      source = await read();
      if (!box.isConnected) return;
      field.value = source.normalized;
      field.disabled = false;
      field.setSelectionRange(0, 0);
      field.focus();
      changed();
      clearTimeout(timer);
      paint();
    } catch (err) {
      close();
      throw err;
    }
  }

  const api = { open, back() { if (!active) return false; active(); return true; } };
  if (typeof module === 'object' && module.exports) module.exports = { decode, indent, profile };
  else global.FiderQuickEdit = api;
})(globalThis);

