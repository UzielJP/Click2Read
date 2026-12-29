'use strict';
/* Módulo de herramienta local Suiso: crypto */
(function (global) {
  'use strict';

  function init(C) {
    const SUISOENC_MAGIC = C.SUISOENC_MAGIC;
    const SUISOENC_SALT_LEN = C.SUISOENC_SALT_LEN;
    const SUISOENC_IV_LEN = C.SUISOENC_IV_LEN;
    const SUISOENC_HEADER_LEN = C.SUISOENC_HEADER_LEN;
    const SUISOENC_PBKDF2_ITERATIONS = C.SUISOENC_PBKDF2_ITERATIONS;
    const getWebCrypto = C.getWebCrypto;
    const fmtSize = C.fmtSize;
    const sanitizeFilename = C.sanitizeFilename;
    const joinRelPath = C.joinRelPath;
    const dirOfRel = C.dirOfRel;
    const baseOfRel = C.baseOfRel;
    const splitStemExt = C.splitStemExt;
    const SuisoSendTo = C.SuisoSendTo;
    const ToolsAPI = C.ToolsAPI;
    const showToast = C.showToast;
    const triggerDownloadBlob = C.triggerDownloadBlob;
    const getActiveExplorerContext = C.getActiveExplorerContext;
    const el = C.el;
    const makeInfoNote = C.makeInfoNote;
    const makeLabeledInput = C.makeLabeledInput;

  // 3. CIFRADO / DESCIFRADO AES-256-GCM (Web Crypto API, SUISOENC\x01)
  // ==========================================================================

  async function deriveAesGcmKey(password, salt, usages) {
    const wc = getWebCrypto();
    const enc = new TextEncoder();
    const keyMaterial = await wc.subtle.importKey(
      'raw',
      enc.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return wc.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations: SUISOENC_PBKDF2_ITERATIONS,
        hash: 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      usages
    );
  }

  function parseSuisoEncHeader(data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || 0);
    if (bytes.byteLength < SUISOENC_HEADER_LEN + 16) {
      throw new Error('Archivo .suisoenc demasiado corto o inválido.');
    }
    for (let i = 0; i < SUISOENC_MAGIC.length; i++) {
      if (bytes[i] !== SUISOENC_MAGIC[i]) {
        throw new Error('Cabecera inválida: no es un archivo SUISOENC v1.');
      }
    }
    const salt = bytes.slice(SUISOENC_MAGIC.length, SUISOENC_MAGIC.length + SUISOENC_SALT_LEN);
    const iv = bytes.slice(SUISOENC_MAGIC.length + SUISOENC_SALT_LEN, SUISOENC_HEADER_LEN);
    const header = bytes.slice(0, SUISOENC_HEADER_LEN);
    const ciphertext = bytes.slice(SUISOENC_HEADER_LEN);
    return { version: 1, salt, iv, header, ciphertext };
  }

  async function encryptBytes(plainInput, password, meta) {
    if (typeof password !== 'string' || password.length === 0) {
      throw new Error('La contraseña no puede estar vacía.');
    }
    const wc = getWebCrypto();
    const plain = plainInput instanceof Uint8Array ? plainInput : new Uint8Array(plainInput || 0);
    const salt = wc.getRandomValues(new Uint8Array(SUISOENC_SALT_LEN));
    const iv = wc.getRandomValues(new Uint8Array(SUISOENC_IV_LEN));

    const header = new Uint8Array(SUISOENC_HEADER_LEN);
    header.set(SUISOENC_MAGIC, 0);
    header.set(salt, SUISOENC_MAGIC.length);
    header.set(iv, SUISOENC_MAGIC.length + SUISOENC_SALT_LEN);

    const safeMeta = {
      filename: sanitizeFilename((meta && meta.filename) || 'archivo.bin', 'archivo.bin'),
      mime: String((meta && meta.mime) || 'application/octet-stream').slice(0, 120),
      size: plain.byteLength,
      createdAt: new Date().toISOString()
    };
    const metaBytes = new TextEncoder().encode(JSON.stringify(safeMeta));
    const envelope = new Uint8Array(4 + metaBytes.byteLength + plain.byteLength);
    const dv = new DataView(envelope.buffer);
    dv.setUint32(0, metaBytes.byteLength, false);
    envelope.set(metaBytes, 4);
    envelope.set(plain, 4 + metaBytes.byteLength);

    const key = await deriveAesGcmKey(password, salt, ['encrypt']);
    const cipherBuf = await wc.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: header, tagLength: 128 },
      key,
      envelope
    );
    const cipherBytes = new Uint8Array(cipherBuf);
    const out = new Uint8Array(header.byteLength + cipherBytes.byteLength);
    out.set(header, 0);
    out.set(cipherBytes, header.byteLength);
    return out;
  }

  async function decryptBytes(encInput, password) {
    if (typeof password !== 'string' || password.length === 0) {
      throw new Error('Ingresá la contraseña para descifrar.');
    }
    const wc = getWebCrypto();
    const parsed = parseSuisoEncHeader(encInput);
    const key = await deriveAesGcmKey(password, parsed.salt, ['decrypt']);

    let plainBuf;
    try {
      plainBuf = await wc.subtle.decrypt(
        { name: 'AES-GCM', iv: parsed.iv, additionalData: parsed.header, tagLength: 128 },
        key,
        parsed.ciphertext
      );
    } catch (_err) {
      throw new Error('Contraseña incorrecta o archivo .suisoenc alterado.');
    }

    const envelope = new Uint8Array(plainBuf);
    if (envelope.byteLength < 4) {
      throw new Error('Contenido descifrado corrupto.');
    }
    const dv = new DataView(envelope.buffer, envelope.byteOffset, envelope.byteLength);
    const metaLen = dv.getUint32(0, false);
    if (metaLen > envelope.byteLength - 4 || metaLen > 65536) {
      throw new Error('Metadatos de archivo .suisoenc corruptos.');
    }
    let meta = {};
    try {
      meta = JSON.parse(new TextDecoder('utf-8').decode(envelope.slice(4, 4 + metaLen)));
    } catch (_err) {
      throw new Error('Metadatos JSON de .suisoenc inválidos.');
    }
    const fileBytes = envelope.slice(4 + metaLen);
    return {
      version: parsed.version,
      filename: sanitizeFilename(meta.filename, 'archivo-descifrado.bin'),
      mime: String(meta.mime || 'application/octet-stream'),
      createdAt: String(meta.createdAt || ''),
      bytes: fileBytes
    };
  }

  function buildEncryptedCopyName(relPath, existingNames) {
    const existing = new Set(Array.from(existingNames || []).map((x) => String(x).toLowerCase()));
    const dir = dirOfRel(relPath);
    const base = sanitizeFilename(baseOfRel(relPath), 'archivo');
    let candidate = base + '.suisoenc';
    let n = 1;
    while (existing.has(joinRelPath(dir, candidate).toLowerCase()) || existing.has(candidate.toLowerCase())) {
      candidate = base + '-copia-' + n + '.suisoenc';
      n++;
    }
    return joinRelPath(dir, candidate);
  }

  function buildDecryptedCopyName(restoredFilename, encRelPath, existingNames) {
    const existing = new Set(Array.from(existingNames || []).map((x) => String(x).toLowerCase()));
    const dir = dirOfRel(encRelPath);
    const encBase = baseOfRel(encRelPath).toLowerCase();
    const safeName = sanitizeFilename(restoredFilename, 'archivo-descifrado.bin');
    const parts = splitStemExt(safeName, false, false);

    let candidate = safeName;
    const collides = (c) => {
      const cl = c.toLowerCase();
      return cl === encBase || existing.has(cl) || existing.has(joinRelPath(dir, c).toLowerCase());
    };
    if (collides(candidate)) {
      candidate = parts.stem + '-descifrado' + parts.ext;
      let n = 2;
      while (collides(candidate)) {
        candidate = parts.stem + '-descifrado-' + n + parts.ext;
        n++;
      }
    }
    return joinRelPath(dir, candidate);
  }

  // ==========================================================================

  // 11. PANEL: CIFRADO / DESCIFRADO AES-256-GCM (.suisoenc)
  // ==========================================================================

  function renderEncryptorPanel(host, opts) {
    const o = opts || {};
    const ctx = getActiveExplorerContext();
    const root = o.root || ctx.root;
    let currentPayload = o.payload || null;
    if (!currentPayload && o.relPath && root) {
      currentPayload = { root, relPath: o.relPath, name: baseOfRel(o.relPath) };
    }

    host.textContent = '';
    host.appendChild(makeInfoNote(
      'Cifrado local AES-256-GCM (SUISOENC v1):',
      'Deriva la clave con PBKDF2-SHA256 (600.000 iteraciones), salt de 16 bytes e IV de 12 bytes aleatorios. Guarda siempre una copia nueva (.suisoenc o descifrada) y jamás sobrescribe el archivo original.'
    ));

    const panel = el('div', 'v-subpanel');
    const filePicker = el('input');
    filePicker.type = 'file';
    const fileLabel = el('div', 'muted-note');
    fileLabel.style.margin = '6px 0';
    const syncFileLabel = () => {
      fileLabel.textContent = currentPayload
        ? 'Archivo activo: ' + sanitizeFilename(currentPayload.name || baseOfRel(currentPayload.relPath || ''), 'archivo')
        : 'Elegí un archivo local o envialo desde cualquier visor con "Enviar a…".';
    };
    syncFileLabel();

    filePicker.onchange = () => {
      const f = filePicker.files && filePicker.files[0];
      if (!f) return;
      currentPayload = { blob: f, name: f.name, mime: f.type || 'application/octet-stream' };
      syncFileLabel();
    };

    const pwIn = el('input', 'aero-input sm');
    pwIn.type = 'password';
    pwIn.autocomplete = 'new-password';
    pwIn.placeholder = 'Contraseña fuerte';

    const pwConfirmIn = el('input', 'aero-input sm');
    pwConfirmIn.type = 'password';
    pwConfirmIn.autocomplete = 'new-password';
    pwConfirmIn.placeholder = 'Repetir contraseña (solo al cifrar)';

    const formGrid = el('div');
    formGrid.style.display = 'grid';
    formGrid.style.gridTemplateColumns = 'repeat(auto-fit, minmax(220px, 1fr))';
    formGrid.style.gap = '10px';
    formGrid.style.margin = '10px 0';
    formGrid.append(
      makeLabeledInput('Contraseña', pwIn),
      makeLabeledInput('Confirmar contraseña (al cifrar)', pwConfirmIn)
    );

    const bar = el('div', 'v-toolbar');
    const btnEnc = el('button', 'pill-btn blue sm', '🔒 Cifrar copia (.suisoenc)');
    btnEnc.type = 'button';
    const btnDec = el('button', 'pill-btn green sm', '🔓 Descifrar .suisoenc');
    btnDec.type = 'button';
    const btnSendOut = el('button', 'btn small', '➜ Enviar resultado a…');
    btnSendOut.type = 'button';
    btnSendOut.disabled = true;
    bar.append(btnEnc, btnDec, btnSendOut);

    const outMsg = el('div', 'muted-note');
    const sendHost = el('div');
    panel.append(filePicker, fileLabel, formGrid, bar, outMsg, sendHost);
    host.appendChild(panel);

    let lastOutputPayload = null;

    btnEnc.onclick = async () => {
      if (!currentPayload) { showToast('Elegí un archivo primero.'); return; }
      const pw = pwIn.value;
      if (pw.length < 6) { outMsg.textContent = 'Usá una contraseña de al menos 6 caracteres.'; return; }
      if (pw !== pwConfirmIn.value) { outMsg.textContent = 'Confirmá la contraseña en ambos campos antes de cifrar.'; return; }
      btnEnc.disabled = true;
      outMsg.textContent = 'Derivando clave PBKDF2-SHA256 (600.000 iteraciones) y cifrando…';
      try {
        const plainBytes = await SuisoSendTo.ensureBytes(currentPayload);
        const origName = sanitizeFilename(currentPayload.name || baseOfRel(currentPayload.relPath || ''), 'archivo.bin');
        const encrypted = await encryptBytes(plainBytes, pw, { filename: origName, mime: currentPayload.mime });
        const existingNames = ctx.entries.map((e) => e.relPath);
        const targetRel = buildEncryptedCopyName(currentPayload.relPath || joinRelPath(ctx.dir, origName), existingNames);

        lastOutputPayload = {
          bytes: encrypted,
          blob: new Blob([encrypted], { type: 'application/octet-stream' }),
          name: baseOfRel(targetRel),
          mime: 'application/octet-stream',
          root,
          relPath: targetRel
        };
        btnSendOut.disabled = false;

        if (root) {
          await ToolsAPI.saveBinaryCopy(root, targetRel, encrypted, 'archivo cifrado AES-256-GCM');
          outMsg.textContent = '✓ Copia cifrada guardada en: ' + targetRel + ' (' + fmtSize(encrypted.byteLength) + '). Original intacto.';
          showToast('Cifrado guardado: ' + baseOfRel(targetRel));
          if (ctx.refresh) ctx.refresh();
        } else {
          triggerDownloadBlob(lastOutputPayload.blob, lastOutputPayload.name);
          outMsg.textContent = '✓ Archivo cifrado descargado: ' + lastOutputPayload.name;
        }
      } catch (err) {
        outMsg.textContent = 'Error al cifrar: ' + err.message;
      } finally {
        btnEnc.disabled = false;
      }
    };

    btnDec.onclick = async () => {
      if (!currentPayload) { showToast('Elegí un archivo .suisoenc primero.'); return; }
      const pw = pwIn.value;
      if (!pw) { outMsg.textContent = 'Ingresá la contraseña para descifrar.'; return; }
      btnDec.disabled = true;
      outMsg.textContent = 'Verificando cabecera SUISOENC v1 y descifrando…';
      try {
        const encBytes = await SuisoSendTo.ensureBytes(currentPayload);
        const dec = await decryptBytes(encBytes, pw);
        const existingNames = ctx.entries.map((e) => e.relPath);
        const targetRel = buildDecryptedCopyName(dec.filename, currentPayload.relPath || joinRelPath(ctx.dir, 'archivo.suisoenc'), existingNames);

        lastOutputPayload = {
          bytes: dec.bytes,
          blob: new Blob([dec.bytes], { type: dec.mime }),
          name: baseOfRel(targetRel),
          mime: dec.mime,
          root,
          relPath: targetRel
        };
        btnSendOut.disabled = false;

        if (root) {
          await ToolsAPI.saveBinaryCopy(root, targetRel, dec.bytes, 'archivo descifrado desde .suisoenc');
          outMsg.textContent = '✓ Copia descifrada guardada en: ' + targetRel + ' (original ' + dec.filename + ' restaurado sin pisar nada).';
          showToast('Descifrado guardado: ' + baseOfRel(targetRel));
          if (ctx.refresh) ctx.refresh();
        } else {
          triggerDownloadBlob(lastOutputPayload.blob, lastOutputPayload.name);
          outMsg.textContent = '✓ Archivo descifrado descargado: ' + lastOutputPayload.name;
        }
      } catch (err) {
        outMsg.textContent = '⚠ ' + err.message;
      } finally {
        btnDec.disabled = false;
      }
    };

    btnSendOut.onclick = () => {
      if (lastOutputPayload) SuisoSendTo.openMenu(lastOutputPayload, sendHost);
    };
  }

  // ==========================================================================

    return {
      encryptBytes,
      decryptBytes,
      parseSuisoEncHeader,
      buildEncryptedCopyName,
      buildDecryptedCopyName,
      renderEncryptorPanel
    };
  }

  global.__SuisoToolFactories = global.__SuisoToolFactories || {};
  global.__SuisoToolFactories['crypto'] = init;
  if (typeof module !== 'undefined' && module.exports) module.exports = init;
})(typeof window !== 'undefined' ? window : globalThis);
