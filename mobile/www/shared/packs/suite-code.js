'use strict';
/* Suite modular bajo demanda: code-studio (cargada solo al abrirla). */
(function (global) {
  'use strict';

  function createSuite(ctx) {
    const populateFolderFileSelect = ctx.populateFolderFileSelect;
    const PACK_RUNTIME_ASSETS = ctx.PACK_RUNTIME_ASSETS;
    const el = ctx.el;
    const clearNode = ctx.clearNode;
    const stampNow = ctx.stampNow;
    const getFileAdapter = ctx.getFileAdapter;
    const resolveActiveRoot = ctx.resolveActiveRoot;
    const saveTextCopySafe = ctx.saveTextCopySafe;
    const loadPackScript = ctx.loadPackScript;

  // 11. SUITE 4: CODE STUDIO (CODEMIRROR 6 REAL + SANDBOX PREVIEW)
  // ============================================================================

  function guessCodeLanguage(fileName) {
    const m = String(fileName || '').toLowerCase().match(/\.[^.]+$/);
    const ext = m ? m[0] : '';
    const map = {
      '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
      '.ts': 'typescript', '.tsx': 'typescript',
      '.go': 'go', '.py': 'python', '.html': 'html', '.htm': 'html', '.svg': 'xml', '.xml': 'xml',
      '.xaml': 'xml', '.plist': 'xml', '.csproj': 'xml',
      '.css': 'css', '.scss': 'css', '.less': 'css', '.json': 'json', '.jsonl': 'json', '.ndjson': 'json',
      '.md': 'markdown', '.markdown': 'markdown', '.mdx': 'markdown', '.rmd': 'markdown', '.qmd': 'markdown',
      '.sql': 'sql', '.c': 'cpp', '.h': 'cpp', '.cpp': 'cpp', '.hpp': 'cpp', '.cc': 'cpp',
      '.rs': 'cpp', '.java': 'cpp', '.kt': 'cpp', '.cs': 'cpp', '.yml': 'text', '.yaml': 'text',
      '.toml': 'text', '.ini': 'text', '.sh': 'text', '.ps1': 'text', '.bib': 'text', '.tex': 'text'
    };
    return map[ext] || 'javascript';
  }

  function mountCodeStudio(doc, host, pack, entryUrl, client, opts) {
    const assets = PACK_RUNTIME_ASSETS['code-studio'];
    const notify = typeof opts.toast === 'function' ? opts.toast : () => {};
    let cmEditor = null;
    let currentRelPath = opts.relPath || '';
    let currentVersion = opts.version || '';
    let darkTheme = false;
    let wrapOn = true;
    let codeValue = String(opts.initialCode || '');

    const initialLang = opts.language || guessCodeLanguage(currentRelPath || opts.fileName);
    const langSel = el(doc, 'select', { className: 'aero-select sm', 'aria-label': 'Lenguaje de código' },
      ['javascript', 'typescript', 'go', 'python', 'html', 'css', 'json', 'markdown', 'sql', 'xml', 'cpp', 'text'].map((l) =>
        el(doc, 'option', { value: l, textContent: l, selected: l === initialLang })
      )
    );
    const folderSel = el(doc, 'select', { className: 'aero-select sm', 'aria-label': 'Archivo de código de la carpeta' }, [
      el(doc, 'option', { value: '', textContent: currentRelPath ? ('Actual: ' + currentRelPath) : 'Abrir archivo de la carpeta…' })
    ]);
    populateFolderFileSelect(doc, folderSel, opts, ['.js', '.ts', '.go', '.py', '.html', '.htm', '.css', '.json', '.md', '.sql', '.xml', '.cpp', '.c', '.h', '.txt', '.yml', '.yaml', '.sh', '.ps1']);

    const cmMount = el(doc, 'div', { className: 'click2read-cm-host', 'data-codemirror-mount': entryUrl });
    const fallbackArea = el(doc, 'textarea', {
      className: 'aero-input',
      rows: '14',
      value: codeValue,
      spellcheck: 'false',
      'aria-label': 'Editor de código'
    });
    cmMount.appendChild(fallbackArea);

    const previewFrame = el(doc, 'iframe', {
      sandbox: '',
      title: 'Vista previa HTML aislada',
      className: 'v-subpanel hidden',
      style: { width: '100%', minHeight: '280px', background: '#fff' }
    });
    const status = el(doc, 'div', { className: 'muted-note', textContent: 'Cargando CodeMirror 6 offline…' });

    function getCode() {
      if (cmEditor && typeof cmEditor.getValue === 'function') return cmEditor.getValue();
      return fallbackArea.value || '';
    }
    function setCode(nextVal) {
      codeValue = String(nextVal == null ? '' : nextVal);
      fallbackArea.value = codeValue;
      if (cmEditor && typeof cmEditor.setValue === 'function') {
        cmEditor.setValue(codeValue);
      }
    }

    async function initCodeMirror() {
      try {
        await loadPackScript(client, 'code-studio', assets.script, doc, opts);
        const CM = opts.codeMirror || global.Click2ReadCodeMirror || global.SuisoCodeMirror;
        if (!CM || typeof CM.createEditor !== 'function') {
          status.textContent = 'CodeMirror 6 en espera de bundle (' + entryUrl + ').';
          return;
        }
        clearNode(cmMount);
        cmEditor = CM.createEditor(cmMount, {
          value: getCode(),
          language: langSel.value,
          theme: darkTheme ? 'dark' : 'light',
          dark: darkTheme,
          onChange: (val) => { codeValue = val; }
        });
        status.textContent = 'CodeMirror 6 activo (' + langSel.value + ') · Ctrl+F para buscar/reemplazar.';
      } catch (err) {
        status.textContent = 'No se pudo inicializar CodeMirror 6: ' + err.message;
      }
    }

    langSel.onchange = () => {
      if (cmEditor && typeof cmEditor.setLanguage === 'function') {
        cmEditor.setLanguage(langSel.value);
        status.textContent = 'Sintaxis actualizada: ' + langSel.value;
      }
    };

    const btnTheme = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn silver sm',
      textContent: 'Tema: Claro',
      onclick: () => {
        darkTheme = !darkTheme;
        btnTheme.textContent = darkTheme ? 'Tema: Oscuro' : 'Tema: Claro';
        if (cmEditor && typeof cmEditor.setTheme === 'function') cmEditor.setTheme(darkTheme ? 'dark' : 'light');
        else if (cmEditor && typeof cmEditor.setDark === 'function') cmEditor.setDark(darkTheme);
      }
    });

    const btnWrap = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn silver sm',
      textContent: 'Ajuste: Sí',
      onclick: () => {
        wrapOn = !wrapOn;
        btnWrap.textContent = wrapOn ? 'Ajuste: Sí' : 'Ajuste: No';
        cmMount.style.whiteSpace = wrapOn ? 'pre-wrap' : 'pre';
        fallbackArea.style.whiteSpace = wrapOn ? 'pre-wrap' : 'pre';
        if (cmEditor && typeof cmEditor.setLineWrapping === 'function') cmEditor.setLineWrapping(wrapOn);
      }
    });

    const statsLbl = el(doc, 'span', {
      className: 'muted-note',
      textContent: codeValue.length > 1000000
        ? ('Archivo grande (' + Math.round(codeValue.length / 1024) + ' KB)')
        : (String(codeValue.split('\n').length) + ' líneas · ' + String(codeValue.length) + ' chars')
    });

    const btnSearch = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn silver sm',
      textContent: 'Buscar / Reemplazar',
      onclick: () => {
        if (cmEditor && typeof cmEditor.openSearch === 'function') {
          cmEditor.openSearch();
        } else {
          notify('Usá Ctrl+F dentro del editor CodeMirror 6.');
        }
      }
    });

    const btnSave = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn green sm',
      'data-action': 'code-save',
      textContent: 'Guardar (con respaldo)',
      onclick: async () => {
        try {
          const adapter = getFileAdapter(opts);
          const root = resolveActiveRoot(opts);
          const content = getCode();
          if (adapter && typeof adapter.saveText === 'function' && root && currentRelPath) {
            const res = await adapter.saveText(root, currentRelPath, content, {
              expectedVersion: currentVersion,
              keepConflictCopy: true,
              note: 'editado con Code Studio (CodeMirror 6)'
            });
            if (res && res.conflict) {
              status.textContent = 'Conflicto detectado: guardado en copia ' + res.conflictCopyPath;
            } else {
              if (res && res.entry && res.entry.version) currentVersion = res.entry.version;
              status.textContent = 'Guardado atómico con copia en historial: ' + currentRelPath;
            }
            notify(status.textContent);
            if (opts && typeof opts.onRefresh === 'function') opts.onRefresh();
            return;
          }
          const outName = currentRelPath || ('codigo-' + stampNow() + '.' + (langSel.value === 'javascript' ? 'js' : langSel.value));
          await saveTextCopySafe(opts, outName, content, 'creado en Code Studio');
          status.textContent = 'Archivo guardado: ' + outName;
        } catch (err) {
          status.textContent = 'Error al guardar: ' + err.message;
          notify(status.textContent);
        }
      }
    });

    const btnPreview = el(doc, 'button', {
      type: 'button',
      className: 'pill-btn silver sm',
      'data-action': 'code-preview',
      textContent: 'Vista previa HTML aislada',
      onclick: () => {
        const showing = previewFrame.className.indexOf('hidden') >= 0;
        previewFrame.className = showing ? 'v-subpanel' : 'v-subpanel hidden';
        if (showing) {
          previewFrame.setAttribute('srcdoc', getCode());
          status.textContent = 'Vista previa renderizada en <iframe sandbox=""> sin permisos de script.';
        }
      }
    });

    folderSel.onchange = async () => {
      if (!folderSel.value) return;
      const adapter = getFileAdapter(opts);
      const root = resolveActiveRoot(opts);
      if (!adapter || !root) return;
      try {
        const txt = await adapter.readText(root, folderSel.value);
        currentRelPath = folderSel.value;
        currentVersion = '';
        setCode(txt);
        const detected = guessCodeLanguage(currentRelPath);
        langSel.value = detected;
        if (cmEditor && typeof cmEditor.setLanguage === 'function') cmEditor.setLanguage(detected);
        status.textContent = 'Abierto: ' + currentRelPath + ' (' + detected + ').';
      } catch (err) {
        status.textContent = 'Error leyendo archivo: ' + err.message;
      }
    };

    host.appendChild(el(doc, 'div', { className: 'v-toolbar' }, [folderSel, langSel, btnTheme, btnWrap, btnSearch, btnPreview, btnSave, statsLbl]));
    host.appendChild(cmMount);
    host.appendChild(previewFrame);
    host.appendChild(status);

    // Cargar texto si nos pasaron relPath sin initialCode
    if (!codeValue && currentRelPath && getFileAdapter(opts) && resolveActiveRoot(opts)) {
      getFileAdapter(opts).readText(resolveActiveRoot(opts), currentRelPath)
        .then((txt) => { setCode(txt); })
        .catch(() => {});
    }
    initCodeMirror();

    return {
      getCode: getCode,
      setCode: setCode,
      getLanguage: () => langSel.value,
      destroy: () => {
        if (cmEditor && typeof cmEditor.destroy === 'function') {
          try { cmEditor.destroy(); } catch (_) {}
          cmEditor = null;
        }
      }
    };
  }

  // ============================================================================

    return mountCodeStudio;
  }

  global.__Click2ReadPacksSuiteFactories = global.__Click2ReadPacksSuiteFactories || {};
  global.__Click2ReadPacksSuiteFactories['code-studio'] = createSuite;
  if (typeof module === 'object' && module.exports) {
    module.exports = createSuite;
  }
})(typeof window !== 'undefined' ? window : globalThis);
