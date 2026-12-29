'use strict';
/* Centro de Packs, lanzador con carga perezosa por suite (packs/suite-*.js), overlay y sync SendTo. */
(function (global) {
  'use strict';

  const SUITE_SLUGS = {
    "ocr-studio": "ocr",
    "media-studio": "media",
    "audio-studio": "audio",
    "code-studio": "code",
    "diagram-studio": "diagram",
    "collab-yjs": "collab",
    "office-wasm": "office"
};
  const loadedMounters = new Map();
  const loadingPromises = new Map();

  function createCenter(ctx, baseDirUrl) {
    const OFFICIAL_PACKS = ctx.OFFICIAL_PACKS;
    const PACK_RUNTIME_ASSETS = ctx.PACK_RUNTIME_ASSETS;
    const PACK_UX_META = ctx.PACK_UX_META;
    const el = ctx.el;
    const clearNode = ctx.clearNode;
    const getFileAdapter = ctx.getFileAdapter;
    const resolveActiveRoot = ctx.resolveActiveRoot;
    const checkEnvironmentCompatibility = ctx.checkEnvironmentCompatibility;
    const packRamEstimateMb = ctx.packRamEstimateMb;
    const buildConfirmInstallMessage = ctx.buildConfirmInstallMessage;
    const buildConfirmEnableAndOpenMessage = ctx.buildConfirmEnableAndOpenMessage;
    const createPacksClient = ctx.createPacksClient;
    const registerActiveSuite = ctx.registerActiveSuite;
    const destroySuite = ctx.destroySuite;
    const packStateCache = ctx.packStateCache;

    async function loadSuiteModule(suiteId, doc) {
      if (loadedMounters.has(suiteId)) return loadedMounters.get(suiteId);
      const slug = SUITE_SLUGS[suiteId];
      if (!slug) return null;

      // Node (node --test): cargar módulo de forma local y síncrona.
      if (typeof require === 'function' && typeof module === 'object' && module.exports) {
        const factory = require('./suite-' + slug + '.js');
        const mounter = factory(ctx);
        loadedMounters.set(suiteId, mounter);
        return mounter;
      }

      // Navegador (PC / Android WebView): cargar <script> de forma perezosa solo al abrir la suite.
      global.__Click2ReadPacksSuiteFactories = global.__Click2ReadPacksSuiteFactories || {};
      if (typeof global.__Click2ReadPacksSuiteFactories[suiteId] === 'function') {
        const mounter = global.__Click2ReadPacksSuiteFactories[suiteId](ctx);
        loadedMounters.set(suiteId, mounter);
        return mounter;
      }
      if (loadingPromises.has(suiteId)) return loadingPromises.get(suiteId);

      const url = (baseDirUrl || './packs/') + 'suite-' + slug + '.js';
      const p = new Promise((resolve, reject) => {
        const d = doc || global.document;
        if (!d || !d.head) return reject(new Error('DOM no disponible para cargar ' + suiteId));
        const sc = d.createElement('script');
        sc.src = url;
        sc.async = true;
        sc.onload = () => {
          const factory = global.__Click2ReadPacksSuiteFactories[suiteId];
          if (typeof factory !== 'function') {
            reject(new Error('Suite cargada sin fábrica registrada: ' + suiteId));
            return;
          }
          const mounter = factory(ctx);
          loadedMounters.set(suiteId, mounter);
          resolve(mounter);
        };
        sc.onerror = () => reject(new Error('No se pudo cargar el módulo de suite: ' + url));
        d.head.appendChild(sc);
      }).finally(() => loadingPromises.delete(suiteId));

      loadingPromises.set(suiteId, p);
      return p;
    }

  // 6. BADGES Y CENTRO DE PACKS (INCLUIDOS DE FÁBRICA, DESACTIVADOS 0 MB RAM)
  // ============================================================================

  function statusBadgeFor(pack) {
    if (pack.revoked) {
      return { text: 'Revocado', cls: 'status-pill err' };
    }
    if (pack.installed && pack.verifyError) {
      return { text: 'Verificación fallida', cls: 'status-pill err' };
    }
    if (pack.installed && pack.enabled) {
      return { text: 'Activo (~' + packRamEstimateMb(pack) + ' MB RAM)', cls: 'status-pill ok' };
    }
    if (pack.installed && !pack.enabled) {
      return { text: 'Incluido · Desactivado (0 MB RAM)', cls: 'status-pill' };
    }
    return { text: 'Disponible', cls: 'status-pill' };
  }

  async function renderPackCenter(container, options) {
    if (!container) throw new Error('Se requiere un contenedor DOM para Centro de Packs.');
    const opts = options || {};
    const doc = opts.document || container.ownerDocument || global.document;
    const client = opts.client || createPacksClient(opts);
    const confirmFn = typeof opts.confirm === 'function'
      ? opts.confirm
      : (msg) => Promise.resolve(typeof global.confirm === 'function' ? global.confirm(msg) : false);
    const notify = typeof opts.toast === 'function' ? opts.toast : () => {};
    const onOpenSuite = typeof opts.onOpenSuite === 'function'
      ? opts.onOpenSuite
      : (suiteId, pack, state) => openSuite(suiteId, container, Object.assign({}, opts, {
          client: client,
          pack: pack,
          ffmpeg: state && state.ffmpeg ? state.ffmpeg : opts.ffmpeg,
          onOpenPackCenter: () => renderPackCenter(container, opts)
        }));

    let catalogState = {
      packs: OFFICIAL_PACKS.map((p) => Object.assign({ installed: true, verified: true, bundled: true, enabled: false }, p)),
      ffmpeg: opts.ffmpeg || { available: false },
      indexUrl: opts.indexUrl || '',
      filter: 'all' // 'all' | 'enabled' | 'disabled'
    };

    const root = el(doc, 'div', { className: 'ex-mode-card click2read-packs-center', 'data-click2read-packs-center': '1' });
    const summaryBar = el(doc, 'div', { className: 'click2read-packs-summary' });
    const filterBar = el(doc, 'div', { className: 'v-toolbar click2read-packs-filters', role: 'group', 'aria-label': 'Filtrar packs' });
    const statusBanner = el(doc, 'div', {
      className: 'info-note',
      textContent: 'Todos los packs ya vienen instalados de fábrica (sin descargar nada), pero arrancan apagados para no consumir RAM. Tocá Habilitar → Abrir; cuando termines, Deshabilitar libera la memoria.'
    });
    const listWrap = el(doc, 'div', { className: 'click2read-packs-list' });
    const advBody = el(doc, 'div', { className: 'click2read-packs-adv-body' });

    const indexInput = el(doc, 'input', {
      type: 'url',
      className: 'aero-input sm',
      value: catalogState.indexUrl,
      placeholder: 'URL de índice firmado packs-index.json (opcional)',
      'aria-label': 'URL de índice firmado packs-index.json'
    });
    indexInput.oninput = () => {
      catalogState.indexUrl = indexInput.value.trim();
    };

    const hiddenZipInput = el(doc, 'input', {
      type: 'file',
      accept: '.zip,application/zip',
      className: 'hidden',
      'aria-label': 'Importar paquete .zip offline'
    });
    hiddenZipInput.onchange = async () => {
      const file = hiddenZipInput.files && hiddenZipInput.files[0];
      if (!file) return;
      try {
        statusBanner.textContent = 'Verificando firma Ed25519 y SHA-256 de ' + (file.name || 'paquete.zip') + '…';
        const res = await client.importZip(file);
        if (res && Array.isArray(res.packs)) catalogState.packs = res.packs;
        statusBanner.textContent = 'Paquete importado y verificado correctamente: ' + (res.manifest ? res.manifest.id + '@' + res.manifest.version : 'OK');
        notify(statusBanner.textContent);
        renderAll();
      } catch (err) {
        statusBanner.textContent = 'Error importando .zip: ' + err.message;
        notify(statusBanner.textContent);
      } finally {
        hiddenZipInput.value = '';
      }
    };

    async function refreshCatalog() {
      try {
        const res = await client.fetchCatalog();
        if (res && Array.isArray(res.packs) && res.packs.length > 0) {
          catalogState.packs = res.packs;
        }
        if (res && res.ffmpeg) {
          catalogState.ffmpeg = res.ffmpeg;
        }
      } catch (err) {
        statusBanner.textContent = 'Catálogo local sin conexión al demonio (' + err.message + '). Mostrando especificaciones offline.';
      }
      renderAll();
    }

    async function handleToggle(pack, targetEnabled) {
      try {
        if (!targetEnabled) {
          destroySuite(pack.id);
        }
        statusBanner.textContent = targetEnabled
          ? ('Habilitando ' + (pack.displayName || pack.id) + '…')
          : ('Deshabilitando ' + (pack.displayName || pack.id) + ' y liberando RAM…');
        const res = await client.togglePack(pack.id, targetEnabled);
        if (res && Array.isArray(res.packs)) {
          catalogState.packs = res.packs;
        } else {
          pack.enabled = targetEnabled;
        }
        statusBanner.textContent = targetEnabled
          ? ((pack.displayName || pack.id) + ' habilitado (sin descargas externas).')
          : ((pack.displayName || pack.id) + ' deshabilitado · RAM liberada (0 MB RAM).');
        notify(statusBanner.textContent);
        renderAll();
        return (res && res.pack) || catalogState.packs.find((p) => p.id === pack.id) || pack;
      } catch (err) {
        statusBanner.textContent = 'No se pudo cambiar estado de ' + pack.id + ': ' + err.message;
        notify(statusBanner.textContent);
        return null;
      }
    }

    function renderSummary() {
      clearNode(summaryBar);
      const enabledCount = catalogState.packs.filter((p) => p.installed && p.enabled).length;
      const disabledCount = catalogState.packs.length - enabledCount;
      const estRam = catalogState.packs
        .filter((p) => p.installed && p.enabled)
        .reduce((acc, p) => acc + packRamEstimateMb(p), 0);
      summaryBar.appendChild(el(doc, 'strong', {
        'data-packs-counter': '1',
        textContent: enabledCount + ' de ' + catalogState.packs.length + ' activos · RAM estimada: ' + (enabledCount ? ('~' + estRam + ' MB RAM') : '0 MB RAM (apagados)')
      }));
      summaryBar.appendChild(el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        'data-action': 'refresh',
        textContent: 'Actualizar estado',
        onclick: refreshCatalog
      }));

      clearNode(filterBar);
      [
        ['all', 'Todos (' + catalogState.packs.length + ')'],
        ['enabled', 'Activos (' + enabledCount + ')'],
        ['disabled', 'Apagados (' + disabledCount + ')']
      ].forEach(([fid, lbl]) => {
        filterBar.appendChild(el(doc, 'button', {
          type: 'button',
          className: catalogState.filter === fid ? 'pill-btn blue sm' : 'pill-btn silver sm',
          'data-pack-filter': fid,
          textContent: lbl,
          onclick: () => {
            catalogState.filter = fid;
            renderSummary();
            renderCards();
          }
        }));
      });
    }

    function renderCards() {
      clearNode(listWrap);
      const filteredPacks = catalogState.packs.filter((pack) => {
        const on = Boolean(pack.installed && pack.enabled && !pack.revoked && !pack.verifyError);
        if (catalogState.filter === 'enabled') return on;
        if (catalogState.filter === 'disabled') return !on;
        return true;
      });
      if (filteredPacks.length === 0) {
        listWrap.appendChild(el(doc, 'div', {
          className: 'v-subpanel muted-note',
          textContent: catalogState.filter === 'enabled'
            ? 'No tenés ningún pack activo ahora (0 MB RAM en uso). Tocá «Todos» o «Apagados» para habilitar uno.'
            : 'Todos los packs están activos en este momento.'
        }));
        return;
      }
      filteredPacks.forEach((pack) => {
        const badge = statusBadgeFor(pack);
        const compat = checkEnvironmentCompatibility(pack, Object.assign({}, opts.env, { ffmpeg: catalogState.ffmpeg }));
        const isEnabled = Boolean(pack.installed && pack.enabled && !pack.revoked && !pack.verifyError);
        const isBundledDisabled = Boolean(pack.installed && !pack.enabled && !pack.revoked && !pack.verifyError);
        const canNativeMedia = pack.id === 'media-studio' && catalogState.ffmpeg && catalogState.ffmpeg.available;
        const uxMeta = PACK_UX_META[pack.id] || null;
        const ramLabel = isEnabled
          ? ('~' + packRamEstimateMb(pack) + ' MB RAM')
          : '0 MB RAM (apagado)';

        const card = el(doc, 'section', {
          className: 'click2read-pack-card' + (isEnabled ? ' is-enabled' : ''),
          'data-pack-id': pack.id,
          'data-pack-enabled': isEnabled ? 'true' : 'false'
        });

        const header = el(doc, 'div', { className: 'click2read-pack-card-head' }, [
          el(doc, 'div', {}, [
            el(doc, 'span', { className: 'click2read-pack-title', textContent: pack.displayName || pack.id }),
            el(doc, 'span', {
              className: 'click2read-pack-meta',
              textContent: 'v' + (pack.installedVersion || pack.pinnedVersion || '') + ' · ~' + (pack.estimatedSizeMb || 1) + ' MB disco · ' + ramLabel + ' · ' + (pack.license || '')
            })
          ]),
          el(doc, 'span', { className: badge.cls, 'data-pack-status': pack.id, textContent: badge.text })
        ]);

        const desc = el(doc, 'p', { className: 'muted-note', textContent: pack.purpose || '' });
        const whenNote = uxMeta && uxMeta.whenToUse
          ? el(doc, 'div', { className: 'click2read-pack-when', 'data-pack-when': pack.id, textContent: 'Cuándo usarlo: ' + uxMeta.whenToUse })
          : null;

        const capsRow = el(doc, 'div', { className: 'click2read-pack-caps' },
          (pack.capabilities || []).map((cap) => el(doc, 'span', { className: 'click2read-pack-cap-chip', textContent: cap }))
        );

        const notices = [];
        if (pack.revoked) {
          notices.push(el(doc, 'div', { className: 'aero-callout-red', textContent: 'Revocado: ' + (pack.revokedReason || 'versión bloqueada por seguridad') }));
        }
        if (pack.verifyError && !pack.revoked) {
          notices.push(el(doc, 'div', { className: 'aero-callout-red', textContent: 'Verificación fallida: ' + pack.verifyError }));
        }
        compat.warnings.forEach((w) => {
          notices.push(el(doc, 'div', { className: 'info-note', textContent: 'Aviso: ' + w }));
        });
        compat.notes.forEach((n) => {
          notices.push(el(doc, 'div', { className: 'muted-note', textContent: n }));
        });

        const actions = el(doc, 'div', { className: 'click2read-pack-actions' });

        if (pack.installed) {
          const btnToggle = el(doc, 'button', {
            type: 'button',
            className: isEnabled ? 'pill-btn silver sm click2read-pack-disable-btn' : 'pill-btn blue sm',
            'data-action': 'toggle',
            'data-target-enabled': isEnabled ? 'false' : 'true',
            textContent: isEnabled ? 'Deshabilitar' : 'Habilitar',
            disabled: Boolean(pack.revoked || pack.verifyError || (!isEnabled && !compat.compatible)),
            onclick: () => handleToggle(pack, !isEnabled)
          });
          actions.appendChild(btnToggle);
        }

        const btnOpen = el(doc, 'button', {
          type: 'button',
          className: (isEnabled || canNativeMedia) ? 'pill-btn green sm' : 'pill-btn silver sm',
          'data-action': 'open',
          textContent: 'Abrir',
          onclick: async () => {
            if (isEnabled || canNativeMedia) {
              onOpenSuite(pack.id, pack, catalogState);
              return;
            }
            if (isBundledDisabled) {
              const ok = await confirmFn(buildConfirmEnableAndOpenMessage(pack));
              if (!ok) return;
              const updated = await handleToggle(pack, true);
              if (updated && updated.enabled) {
                onOpenSuite(pack.id, updated, catalogState);
              }
              return;
            }
            onOpenSuite(pack.id, pack, catalogState);
          }
        });
        actions.appendChild(btnOpen);

        card.appendChild(header);
        card.appendChild(desc);
        if (whenNote) card.appendChild(whenNote);
        if (capsRow.childNodes.length > 0) card.appendChild(capsRow);
        notices.forEach((n) => card.appendChild(n));
        card.appendChild(actions);
        listWrap.appendChild(card);
      });
    }

    function renderAdvancedSection() {
      clearNode(advBody);
      const topTools = el(doc, 'div', { className: 'v-toolbar' }, [
        indexInput,
        el(doc, 'button', {
          type: 'button',
          className: 'pill-btn blue sm',
          'data-action': 'import-zip-global',
          textContent: 'Importar .zip offline',
          onclick: () => {
            if (typeof hiddenZipInput.click === 'function') hiddenZipInput.click();
          }
        }),
        hiddenZipInput
      ]);
      advBody.appendChild(topTools);

      catalogState.packs.forEach((pack) => {
        const compat = checkEnvironmentCompatibility(pack, Object.assign({}, opts.env, { ffmpeg: catalogState.ffmpeg }));
        const btnInstall = el(doc, 'button', {
          type: 'button',
          className: 'pill-btn silver sm',
          'data-action': 'install',
          'data-pack-target': pack.id,
          textContent: pack.installed ? 'Actualizar' : 'Instalar (con confirmación)',
          disabled: !compat.compatible,
          onclick: async () => {
            const approved = await confirmFn(buildConfirmInstallMessage(pack, compat));
            if (!approved) {
              statusBanner.textContent = 'Instalación cancelada por el usuario (' + pack.id + ').';
              return;
            }
            const url = (catalogState.indexUrl || indexInput.value || '').trim();
            if (!url) {
              statusBanner.textContent = 'Ingresá la URL de packs-index.json firmado o usá "Importar .zip offline".';
              notify(statusBanner.textContent);
              return;
            }
            try {
              statusBanner.textContent = 'Descargando y verificando firma Ed25519 de ' + pack.id + '…';
              const res = await client.installPack(pack.id, url, true);
              if (res && Array.isArray(res.packs)) catalogState.packs = res.packs;
              statusBanner.textContent = 'Instalado y verificado: ' + pack.id + ' v' + (res.manifest ? res.manifest.version : pack.pinnedVersion);
              notify(statusBanner.textContent);
              renderAll();
            } catch (err) {
              statusBanner.textContent = 'No se pudo instalar ' + pack.id + ': ' + err.message;
              notify(statusBanner.textContent);
            }
          }
        });

        const btnRollback = el(doc, 'button', {
          type: 'button',
          className: 'pill-btn silver sm',
          'data-action': 'rollback',
          'data-pack-target': pack.id,
          textContent: pack.previousVersion ? ('Rollback v' + pack.previousVersion) : 'Rollback',
          disabled: !(pack.canRollback && pack.previousVersion),
          onclick: async () => {
            const ok = await confirmFn('¿Restaurar ' + pack.id + ' a la versión anterior verificada v' + pack.previousVersion + '?');
            if (!ok) return;
            try {
              destroySuite(pack.id);
              const res = await client.rollbackPack(pack.id);
              if (res && Array.isArray(res.packs)) catalogState.packs = res.packs;
              statusBanner.textContent = 'Rollback completado en ' + pack.id + ' -> v' + (res.manifest ? res.manifest.version : pack.previousVersion);
              notify(statusBanner.textContent);
              renderAll();
            } catch (err) {
              statusBanner.textContent = 'Error en rollback: ' + err.message;
              notify(statusBanner.textContent);
            }
          }
        });

        const btnUninstall = el(doc, 'button', {
          type: 'button',
          className: 'pill-btn silver sm',
          'data-action': 'uninstall',
          'data-pack-target': pack.id,
          textContent: pack.bundled ? 'Restaurar fábrica' : 'Desinstalar',
          disabled: !pack.installed,
          onclick: async () => {
            const ok = await confirmFn('¿Eliminar la versión de usuario de "' + (pack.displayName || pack.id) + '"? Tus archivos personales no se tocan.');
            if (!ok) return;
            try {
              destroySuite(pack.id);
              const res = await client.uninstallPack(pack.id);
              if (res && Array.isArray(res.packs)) catalogState.packs = res.packs;
              statusBanner.textContent = 'Paquete actualizado/desinstalado: ' + pack.id;
              notify(statusBanner.textContent);
              renderAll();
            } catch (err) {
              statusBanner.textContent = 'Error desinstalando: ' + err.message;
              notify(statusBanner.textContent);
            }
          }
        });

        const row = el(doc, 'div', { className: 'click2read-packs-adv-row', 'data-adv-pack': pack.id }, [
          el(doc, 'span', { textContent: (pack.displayName || pack.id) + ' (v' + (pack.installedVersion || pack.pinnedVersion || '') + ')' }),
          el(doc, 'div', { className: 'v-toolbar' }, [btnInstall, btnRollback, btnUninstall])
        ]);
        advBody.appendChild(row);
      });
    }

    function renderAll() {
      renderSummary();
      renderCards();
      renderAdvancedSection();
    }

    const head = el(doc, 'div', { className: 'ex-mode-head' }, [
      el(doc, 'h3', { textContent: 'Centro de Packs Integrados' }),
      el(doc, 'span', { className: 'status-pill ok', textContent: 'Ed25519 + SHA-256 · 0 MB RAM inactivos · Cero CDN' })
    ]);

    const advancedDetails = el(doc, 'details', { className: 'click2read-packs-advanced', 'data-packs-advanced': '1' }, [
      el(doc, 'summary', { textContent: 'Opciones avanzadas (actualizar / importar .zip / rollback)' }),
      advBody
    ]);

    clearNode(container);
    root.appendChild(head);
    root.appendChild(statusBanner);
    root.appendChild(summaryBar);
    root.appendChild(filterBar);
    root.appendChild(listWrap);
    root.appendChild(advancedDetails);
    container.appendChild(root);

    if (opts.initialCatalog) {
      if (Array.isArray(opts.initialCatalog.packs)) catalogState.packs = opts.initialCatalog.packs;
      if (opts.initialCatalog.ffmpeg) catalogState.ffmpeg = opts.initialCatalog.ffmpeg;
      renderAll();
    } else if (opts.skipInitialFetch) {
      renderAll();
    } else {
      await refreshCatalog();
    }

    return {
      refresh: refreshCatalog,
      getState: () => catalogState
    };
  }

  // ============================================================================
  // 7. LANZADOR DE SUITES + 1-CLIC "HABILITAR Y ABRIR" + OVERLAY AERO
  // ============================================================================

  async function openSuite(suiteId, container, options) {
    if (!container) throw new Error('Se requiere contenedor DOM para abrir suite.');
    const opts = options || {};
    const doc = opts.document || container.ownerDocument || global.document;
    const client = opts.client || createPacksClient(opts);
    const notify = typeof opts.toast === 'function' ? opts.toast : () => {};
    const openPackCenterFn = typeof opts.onOpenPackCenter === 'function'
      ? opts.onOpenPackCenter
      : () => renderPackCenter(container, opts);

    if (typeof container._click2readSuiteCleanup === 'function') {
      try { container._click2readSuiteCleanup(); } catch (_) {}
      container._click2readSuiteCleanup = null;
    }

    let pack = opts.pack || null;
    let ffmpeg = opts.ffmpeg || null;
    if (!pack && !opts.skipCatalogFetch) {
      try {
        const cat = await client.fetchCatalog();
        if (cat && Array.isArray(cat.packs)) {
          pack = cat.packs.find((p) => p.id === suiteId) || null;
        }
        if (cat && cat.ffmpeg) ffmpeg = cat.ffmpeg;
      } catch (_) {}
    }
    if (!pack) {
      const base = OFFICIAL_PACKS.find((p) => p.id === suiteId);
      pack = base ? Object.assign({ installed: false, verified: false, enabled: false }, base) : null;
    }
    if (!pack) {
      clearNode(container);
      container.appendChild(el(doc, 'div', { className: 'v-subpanel', textContent: 'Suite desconocida: ' + suiteId }));
      return { mounted: false, reason: 'unknown_suite', destroy: () => {} };
    }

    const canRunNativeMedia = suiteId === 'media-studio' && ffmpeg && ffmpeg.available;
    const isInstalledVerified = Boolean(pack.installed && pack.verified && !pack.revoked && !pack.verifyError);
    // Compatibilidad: si el llamador pasa explicitamente pack sin campo `enabled` en tests antiguos,
    // respetamos enabled === false como desactivado; cuando `enabled` no está definido, se trata como desactivado por defecto.
    const isEnabled = Boolean(pack.enabled === true);

    if (isInstalledVerified && !isEnabled && !canRunNativeMedia) {
      clearNode(container);
      const ramMb = packRamEstimateMb(pack);
      const enableAndOpen = async () => {
        try {
          const res = await client.togglePack(pack.id, true);
          const nextPack = (res && res.pack) ||
            (res && Array.isArray(res.packs) && res.packs.find((p) => p.id === pack.id)) ||
            Object.assign({}, pack, { enabled: true });
          notify((pack.displayName || pack.id) + ' habilitado.');
          return openSuite(suiteId, container, Object.assign({}, opts, {
            client: client,
            pack: nextPack,
            ffmpeg: ffmpeg
          }));
        } catch (err) {
          statusMsg.textContent = 'No se pudo habilitar ' + pack.id + ': ' + err.message;
          notify(statusMsg.textContent);
          return { mounted: false, reason: 'enable_failed', error: err.message, destroy: () => {} };
        }
      };

      const statusMsg = el(doc, 'div', {
        className: 'info-note',
        textContent: 'Este módulo viene incluido de fábrica (sin descargas externas) pero permanece desactivado para mantener 0 MB de RAM al iniciar. Al habilitarlo usará ~' + ramMb + ' MB de RAM; podés deshabilitarlo después en 1 clic.'
      });
      const btnEnableOpen = el(doc, 'button', {
        type: 'button',
        className: 'pill-btn blue sm',
        'data-action': 'enable-and-open',
        textContent: 'Habilitar ' + (pack.displayName || pack.id) + ' (~' + ramMb + ' MB RAM) y abrir',
        onclick: enableAndOpen
      });
      const btnCenter = el(doc, 'button', {
        type: 'button',
        className: 'pill-btn silver sm',
        'data-action': 'open-pack-center',
        textContent: 'Ir al Centro de Packs',
        onclick: () => openPackCenterFn(pack.id)
      });

      const disabledCard = el(doc, 'section', {
        className: 'ex-mode-card click2read-suite-disabled',
        'data-suite-disabled': pack.id
      }, [
        el(doc, 'div', { className: 'ex-mode-head' }, [
          el(doc, 'h3', { textContent: (pack.displayName || pack.id) + ' — Desactivado (0 MB RAM)' }),
          el(doc, 'span', { className: 'status-pill', textContent: 'Incluido · ~' + ramMb + ' MB RAM' })
        ]),
        el(doc, 'p', { textContent: pack.purpose || '' }),
        statusMsg,
        el(doc, 'div', { className: 'v-toolbar' }, [btnEnableOpen, btnCenter])
      ]);
      container.appendChild(disabledCard);
      return { mounted: false, reason: 'disabled', pack: pack, enableAndOpen: enableAndOpen, destroy: () => {} };
    }

    if (!isInstalledVerified && !canRunNativeMedia) {
      clearNode(container);
      const notInstalled = el(doc, 'section', {
        className: 'ex-mode-card click2read-suite-missing',
        'data-suite-missing': pack.id
      }, [
        el(doc, 'div', { className: 'ex-mode-head' }, [
          el(doc, 'h3', { textContent: (pack.displayName || pack.id) + ' — Paquete no instalado' }),
          el(doc, 'span', { className: 'status-pill', textContent: 'Opcional · ~' + (pack.estimatedSizeMb || 1) + ' MB' })
        ]),
        el(doc, 'p', { textContent: pack.purpose || '' }),
        el(doc, 'div', {
          className: 'info-note',
          textContent: pack.revoked
            ? ('La versión instalada fue revocada (' + (pack.revokedReason || 'seguridad') + '). Abrí el Centro de Packs para actualizar o volver a una versión segura.')
            : ('Este módulo pesado no está disponible en disco todavía (licencia ' + (pack.license || '') + '). Abrí el Centro de Packs para habilitarlo o importar su .zip firmado con Ed25519.')
        }),
        el(doc, 'div', { className: 'v-toolbar' }, [
          el(doc, 'button', {
            type: 'button',
            className: 'pill-btn blue sm',
            'data-action': 'open-pack-center',
            textContent: 'Abrir Centro de Packs',
            onclick: () => openPackCenterFn(pack.id)
          })
        ])
      ]);
      container.appendChild(notInstalled);
      return { mounted: false, reason: pack.revoked ? 'revoked' : 'not_installed', pack: pack, destroy: () => {} };
    }

    clearNode(container);
    const runtimeSpec = PACK_RUNTIME_ASSETS[suiteId] || {};
    const entryRel = pack.entryFile || runtimeSpec.script || runtimeSpec.hostHtml || 'index.js';
    const entryUrl = (isInstalledVerified && isEnabled) ? client.packFileUrl(pack.id, entryRel) : '';
    const wrapper = el(doc, 'section', {
      className: 'ex-mode-card click2read-suite-host',
      'data-suite-id': pack.id,
      'data-pack-entry': entryUrl
    });

    const disableBtn = (isInstalledVerified && isEnabled)
      ? el(doc, 'button', {
          type: 'button',
          className: 'pill-btn silver sm click2read-pack-disable-btn',
          'data-action': 'disable-from-suite',
          textContent: 'Deshabilitar y liberar RAM',
          onclick: async () => {
            destroySuite(pack.id);
            try {
              await client.togglePack(pack.id, false);
              notify((pack.displayName || pack.id) + ' deshabilitado · RAM liberada.');
            } catch (err) {
              notify('Error deshabilitando: ' + err.message);
            }
            if (typeof opts.onCloseOverlay === 'function') opts.onCloseOverlay();
            else openPackCenterFn(pack.id);
          }
        })
      : null;

    const headerBtns = [];
    if (disableBtn) headerBtns.push(disableBtn);
    headerBtns.push(el(doc, 'button', {
      type: 'button',
      className: 'pill-btn silver sm',
      textContent: 'Volver al Centro de Packs',
      onclick: () => {
        if (controller && typeof controller.destroy === 'function') controller.destroy();
        openPackCenterFn(pack.id);
      }
    }));

    const header = el(doc, 'div', { className: 'ex-mode-head' }, [
      el(doc, 'div', {}, [
        el(doc, 'h3', { textContent: pack.displayName || pack.id }),
        el(doc, 'span', {
          className: 'muted-note',
          textContent: (isInstalledVerified && isEnabled)
            ? ('Verificado Ed25519 · v' + (pack.installedVersion || pack.pinnedVersion) + ' · ~' + packRamEstimateMb(pack) + ' MB RAM · ' + (pack.license || ''))
            : 'Modo puente FFmpeg nativo en PC (sin cargar WASM)'
        })
      ]),
      el(doc, 'div', { className: 'v-toolbar' }, headerBtns)
    ]);
    wrapper.appendChild(header);

    const suiteUx = PACK_UX_META[pack.id];
    if (suiteUx && suiteUx.steps) {
      wrapper.appendChild(el(doc, 'div', {
        className: 'info-note click2read-suite-howto',
        'data-suite-howto': pack.id,
        textContent: 'Cómo usarlo: ' + suiteUx.steps
      }));
    }

    let controller = { mounted: true, suiteId: pack.id, entryUrl: entryUrl, destroy: () => {} };
    const suiteMounter = await loadSuiteModule(suiteId, doc);
    if (typeof suiteMounter === 'function') {
      const res = suiteId === 'media-studio'
        ? suiteMounter(doc, wrapper, pack, entryUrl, client, ffmpeg, opts)
        : suiteMounter(doc, wrapper, pack, entryUrl, client, opts);
      controller = Object.assign(controller, res);
    } else {
      wrapper.appendChild(el(doc, 'div', { className: 'v-subpanel', textContent: 'Host listo en ' + entryUrl }));
    }

    registerActiveSuite(pack.id, controller);
    container._click2readSuiteCleanup = () => controller.destroy();
    container.appendChild(wrapper);
    return controller;
  }

  /**
   * Abre cualquier suite en un modal/overlay Frutiger Aero dedicado desde cualquier
   * visor, editor, sala compartida o menú "Enviar a…" sin perder el contexto actual.
   */
  async function openSuiteOverlay(suiteId, options) {
    const opts = options || {};
    const doc = opts.document || global.document;
    if (!doc || !doc.body) {
      throw new Error('DOM no disponible para abrir overlay de suite.');
    }
    const existing = doc.getElementById('click2read-suite-overlay');
    if (existing) {
      if (typeof existing._closeOverlay === 'function') existing._closeOverlay();
      else existing.remove();
    }

    const spec = OFFICIAL_PACKS.find((p) => p.id === suiteId);
    const overlay = el(doc, 'div', {
      id: 'click2read-suite-overlay',
      className: 'click2read-suite-overlay',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': (spec ? spec.displayName : suiteId)
    });
    const modal = el(doc, 'section', { className: 'click2read-suite-modal' });
    const body = el(doc, 'div', { className: 'click2read-suite-body' });

    let mountedCtrl = null;
    let keyListener = null;

    const closeOverlay = () => {
      if (keyListener && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('keydown', keyListener);
        keyListener = null;
      }
      if (mountedCtrl && typeof mountedCtrl.destroy === 'function') {
        try { mountedCtrl.destroy(); } catch (_) {}
        mountedCtrl = null;
      }
      if (typeof body._click2readSuiteCleanup === 'function') {
        try { body._click2readSuiteCleanup(); } catch (_) {}
        body._click2readSuiteCleanup = null;
      }
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (typeof opts.onClose === 'function') opts.onClose();
    };
    overlay._closeOverlay = closeOverlay;

    const topbar = el(doc, 'header', { className: 'click2read-suite-topbar' }, [
      el(doc, 'strong', { textContent: (spec ? spec.displayName : suiteId) + (opts.fileName ? (' · ' + opts.fileName) : '') }),
      el(doc, 'div', { className: 'v-toolbar' }, [
        el(doc, 'button', {
          type: 'button',
          className: 'pill-btn silver sm ex-viewer-close-btn',
          'data-action': 'close-suite-overlay',
          textContent: '✕ Cerrar',
          onclick: closeOverlay
        })
      ])
    ]);

    modal.appendChild(topbar);
    modal.appendChild(body);
    overlay.appendChild(modal);
    doc.body.appendChild(overlay);

    keyListener = (ev) => {
      if (ev.key === 'Escape') {
        const tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        ev.preventDefault();
        closeOverlay();
      }
    };
    if (typeof doc.addEventListener === 'function') {
      doc.addEventListener('keydown', keyListener);
    }

    const toastFn = opts.toast ||
      (global.Click2ReadShell && global.Click2ReadShell.toast) ||
      (global.__CLICK2READ_APP__ && global.__CLICK2READ_APP__.showToast) ||
      (() => {});

    mountedCtrl = await openSuite(suiteId, body, Object.assign({}, opts, {
      document: doc,
      toast: toastFn,
      onCloseOverlay: closeOverlay,
      onOpenPackCenter: () => {
        closeOverlay();
        if (global.__CLICK2READ_APP__ && typeof global.__CLICK2READ_APP__.showScreen === 'function') {
          global.__CLICK2READ_APP__.showScreen('packs');
        }
      }
    }));

    return {
      overlay: overlay,
      controller: mountedCtrl,
      close: closeOverlay
    };
  }

  const populateFolderFileSelect = ctx.populateFolderFileSelect;
  const makeProgressWidget = ctx.makeProgressWidget;

  // ============================================================================

  // 16. INTEGRACIÓN CON BUS "ENVIAR A…" (window.Click2ReadSendTo)
  // ============================================================================

  const SENDTO_PACK_DEFS = [
    {
      packId: 'ocr-studio',
      id: 'pack-ocr-studio',
      label: 'OCR Studio (Tesseract.js)',
      icon: '🔎',
      description: 'Extraer texto offline de imágenes y PDFs',
      accepts: (p) => {
        const mime = String((p && p.mime) || '').toLowerCase();
        const name = String((p && (p.name || p.relPath)) || '').toLowerCase();
        return mime.startsWith('image/') || mime === 'application/pdf' ||
          /\.(png|jpe?g|webp|bmp|gif|tif|tiff|pdf)$/i.test(name);
      }
    },
    {
      packId: 'media-studio',
      id: 'pack-media-studio',
      label: 'Media Studio (FFmpeg)',
      icon: '🎬',
      description: 'Recortar, extraer audio, GIF o convertir multimedia offline',
      accepts: (p) => {
        const mime = String((p && p.mime) || '').toLowerCase();
        const name = String((p && (p.name || p.relPath)) || '').toLowerCase();
        return mime.startsWith('video/') || mime.startsWith('audio/') ||
          /\.(mp4|webm|mov|mkv|ogv|mp3|wav|ogg|oga|m4a|flac|aac|opus)$/i.test(name);
      }
    },
    {
      packId: 'audio-studio',
      id: 'pack-audio-studio',
      label: 'Audio Studio (WaveSurfer)',
      icon: '🎵',
      description: 'Editar forma de onda y recortar región WAV',
      accepts: (p) => {
        const mime = String((p && p.mime) || '').toLowerCase();
        const name = String((p && (p.name || p.relPath)) || '').toLowerCase();
        return mime.startsWith('audio/') || /\.(mp3|wav|ogg|oga|m4a|flac|aac|opus)$/i.test(name);
      }
    },
    {
      packId: 'diagram-studio',
      id: 'pack-diagram-studio',
      label: 'Diagram Studio (Mermaid/Bocetos)',
      icon: '📐',
      description: 'Abrir en Mermaid, Fabric.js o pizarra .excalidraw',
      accepts: (p) => {
        const name = String((p && (p.name || p.relPath)) || '').toLowerCase();
        const mime = String((p && p.mime) || '').toLowerCase();
        return /\.(mmd|mermaid|excalidraw|svg)$/i.test(name) || mime.startsWith('image/');
      }
    },
    {
      packId: 'code-studio',
      id: 'pack-code-studio',
      label: 'Code Studio (CodeMirror 6)',
      icon: '💻',
      description: 'Editar con resaltado de sintaxis, búsqueda y vista previa aislada',
      accepts: (p) => {
        const name = String((p && (p.name || p.relPath)) || '').toLowerCase();
        const mime = String((p && p.mime) || '').toLowerCase();
        return mime.startsWith('text/') || mime === 'application/json' ||
          /\.(txt|log|js|mjs|cjs|ts|tsx|jsx|go|py|html|htm|css|scss|json|jsonl|md|markdown|sql|xml|svg|yml|yaml|c|h|cpp|hpp|sh|ps1)$/i.test(name);
      }
    }
  ];

  function syncSendToTargets(packsList, ffmpegInfo, sendToBus) {
    const bus = sendToBus || global.Click2ReadSendTo;
    if (!bus || typeof bus.registerTarget !== 'function' || typeof bus.unregisterTarget !== 'function') {
      return [];
    }
    const list = Array.isArray(packsList) ? packsList : packStateCache.packs;
    const byId = new Map(list.map((p) => [p.id, p]));
    const registered = [];

    SENDTO_PACK_DEFS.forEach((def) => {
      const p = byId.get(def.packId);
      const nativeMediaOk = def.packId === 'media-studio' && ffmpegInfo && ffmpegInfo.available;
      const isEnabled = Boolean((p && p.installed && p.enabled && !p.revoked && !p.verifyError) || nativeMediaOk);
      if (isEnabled) {
        bus.registerTarget({
          id: def.id,
          label: def.label,
          icon: def.icon,
          description: def.description,
          accepts: def.accepts,
          handler: (payload) => {
            const p0 = payload || {};
            const root = p0.root || resolveActiveRoot({});
            const adapter = getFileAdapter({});
            const fileUrl = p0.url || (adapter && root && p0.relPath ? adapter.fileURL(root, p0.relPath, false) : '');
            openSuiteOverlay(def.packId, {
              root: root,
              relPath: p0.relPath || '',
              inputRel: p0.relPath || '',
              fileName: p0.name || (p0.relPath ? p0.relPath.split('/').pop() : ''),
              fileUrl: fileUrl,
              fileBlob: p0.blob || null
            });
            return { forwarded: def.packId, name: p0.name || p0.relPath || '' };
          }
        });
        registered.push(def.id);
      } else {
        bus.unregisterTarget(def.id);
      }
    });
    return registered;
  }


    if (typeof ctx.setSyncSendToHook === 'function') {
      ctx.setSyncSendToHook(syncSendToTargets);
    }

    return {
      statusBadgeFor,
      renderPackCenter,
      openSuite,
      openSuiteOverlay,
      syncSendToTargets,
      loadSuiteModule
    };
  }

  global.__Click2ReadPacksCenterFactory = createCenter;
  if (typeof module === 'object' && module.exports) {
    module.exports = createCenter;
  }
})(typeof window !== 'undefined' ? window : globalThis);
