'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

/* Módulo de herramienta local Fider: crypto */
(function (global) {
  'use strict';

  function init(C) {
    const FIDERENC_MAGIC = C.FIDERENC_MAGIC;
    const FIDERENC_SALT_LEN = C.FIDERENC_SALT_LEN;
    const FIDERENC_IV_LEN = C.FIDERENC_IV_LEN;
    const FIDERENC_HEADER_LEN = C.FIDERENC_HEADER_LEN;
    const FIDERENC_PBKDF2_ITERATIONS = C.FIDERENC_PBKDF2_ITERATIONS;
    const getWebCrypto = C.getWebCrypto;
    const fmtSize = C.fmtSize;
    const sanitizeFilename = C.sanitizeFilename;
    const joinRelPath = C.joinRelPath;
    const dirOfRel = C.dirOfRel;
    const baseOfRel = C.baseOfRel;
    const splitStemExt = C.splitStemExt;
    const FiderSendTo = C.FiderSendTo;
    const ToolsAPI = C.ToolsAPI;
    const showToast = C.showToast;
    const triggerDownloadBlob = C.triggerDownloadBlob;
    const getActiveExplorerContext = C.getActiveExplorerContext;
    const el = C.el;
    const makeInfoNote = C.makeInfoNote;
    const makeLabeledInput = C.makeLabeledInput;

  // 3. CIFRADO / DESCIFRADO AES-256-GCM (Web Crypto API, C2RENC01\x01)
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
        iterations: FIDERENC_PBKDF2_ITERATIONS,
        hash: 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      usages
    );
  }

  function parseFiderEncHeader(data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || 0);
    if (bytes.byteLength < FIDERENC_HEADER_LEN + 16) {
      throw new Error(uiText('Archivo .c2renc demasiado corto o inválido.'));
    }
    for (let i = 0; i < FIDERENC_MAGIC.length; i++) {
      if (bytes[i] !== FIDERENC_MAGIC[i]) {
        throw new Error(uiText('Cabecera inválida: no es un archivo C2RENC01 v1.'));
      }
    }
    const salt = bytes.slice(FIDERENC_MAGIC.length, FIDERENC_MAGIC.length + FIDERENC_SALT_LEN);
    const iv = bytes.slice(FIDERENC_MAGIC.length + FIDERENC_SALT_LEN, FIDERENC_HEADER_LEN);
    const header = bytes.slice(0, FIDERENC_HEADER_LEN);
    const ciphertext = bytes.slice(FIDERENC_HEADER_LEN);
    return { version: 1, salt, iv, header, ciphertext };
  }

  async function encryptBytes(plainInput, password, meta) {
    if (typeof password !== 'string' || password.length === 0) {
      throw new Error(uiText('La contraseña no puede estar vacía.'));
    }
    const wc = getWebCrypto();
    const plain = plainInput instanceof Uint8Array ? plainInput : new Uint8Array(plainInput || 0);
    const salt = wc.getRandomValues(new Uint8Array(FIDERENC_SALT_LEN));
    const iv = wc.getRandomValues(new Uint8Array(FIDERENC_IV_LEN));

    const header = new Uint8Array(FIDERENC_HEADER_LEN);
    header.set(FIDERENC_MAGIC, 0);
    header.set(salt, FIDERENC_MAGIC.length);
    header.set(iv, FIDERENC_MAGIC.length + FIDERENC_SALT_LEN);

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
      throw new Error(uiText('Ingresá la contraseña para descifrar.'));
    }
    const wc = getWebCrypto();
    const parsed = parseFiderEncHeader(encInput);
    const key = await deriveAesGcmKey(password, parsed.salt, ['decrypt']);

    let plainBuf;
    try {
      plainBuf = await wc.subtle.decrypt(
        { name: 'AES-GCM', iv: parsed.iv, additionalData: parsed.header, tagLength: 128 },
        key,
        parsed.ciphertext
      );
    } catch (_err) {
      throw new Error(uiText('Contraseña incorrecta o archivo .c2renc alterado.'));
    }

    const envelope = new Uint8Array(plainBuf);
    if (envelope.byteLength < 4) {
      throw new Error(uiText('Contenido descifrado corrupto.'));
    }
    const dv = new DataView(envelope.buffer, envelope.byteOffset, envelope.byteLength);
    const metaLen = dv.getUint32(0, false);
    if (metaLen > envelope.byteLength - 4 || metaLen > 65536) {
      throw new Error(uiText('Metadatos de archivo .c2renc corruptos.'));
    }
    let meta = {};
    try {
      meta = JSON.parse(new TextDecoder('utf-8').decode(envelope.slice(4, 4 + metaLen)));
    } catch (_err) {
      throw new Error(uiText('Metadatos JSON de .c2renc inválidos.'));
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
    const base = sanitizeFilename(baseOfRel(relPath), uiText('archivo'));
    let candidate = base + '.c2renc';
    let n = 1;
    while (existing.has(joinRelPath(dir, candidate).toLowerCase()) || existing.has(candidate.toLowerCase())) {
      candidate = base + '-copia-' + n + '.c2renc';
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

  // 11. PANEL: CIFRADO / DESCIFRADO AES-256-GCM (.c2renc)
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
      uiText('Cifrado local AES-256-GCM (C2RENC01 v1):'),
      uiText('Deriva la clave con PBKDF2-SHA256 (600.000 iteraciones), salt de 16 bytes e IV de 12 bytes aleatorios. Guarda siempre una copia nueva (.c2renc o descifrada) y jamás sobrescribe el archivo original.')
    ));

    const panel = el('div', 'v-subpanel');
    const filePicker = el('input');
    filePicker.type = 'file';
    const fileLabel = el('div', 'muted-note');
    fileLabel.style.margin = '6px 0';
    const syncFileLabel = () => {
      fileLabel.textContent = currentPayload
        ? uiText('Archivo activo: ') + sanitizeFilename(currentPayload.name || baseOfRel(currentPayload.relPath || ''), uiText('archivo'))
        : uiText('Elegí un archivo local o envialo desde cualquier visor con "Enviar a…".');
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
    pwIn.placeholder = uiText('Contraseña fuerte');

    const pwConfirmIn = el('input', 'aero-input sm');
    pwConfirmIn.type = 'password';
    pwConfirmIn.autocomplete = 'new-password';
    pwConfirmIn.placeholder = uiText('Repetir contraseña (solo al cifrar)');

    const formGrid = el('div');
    formGrid.style.display = 'grid';
    formGrid.style.gridTemplateColumns = 'repeat(auto-fit, minmax(220px, 1fr))';
    formGrid.style.gap = '10px';
    formGrid.style.margin = '10px 0';
    formGrid.append(
      makeLabeledInput(uiText('Contraseña'), pwIn),
      makeLabeledInput(uiText('Confirmar contraseña (al cifrar)'), pwConfirmIn)
    );

    const bar = el('div', 'v-toolbar');
    const btnEnc = el('button', 'pill-btn blue sm', uiText('🔒 Cifrar copia (.c2renc)'));
    btnEnc.type = 'button';
    const btnDec = el('button', 'pill-btn green sm', uiText('🔓 Descifrar .c2renc'));
    btnDec.type = 'button';
    const btnSendOut = el('button', 'btn small', uiText('➜ Enviar resultado a…'));
    btnSendOut.type = 'button';
    btnSendOut.disabled = true;
    bar.append(btnEnc, btnDec, btnSendOut);

    const outMsg = el('div', 'muted-note');
    const sendHost = el('div');
    panel.append(filePicker, fileLabel, formGrid, bar, outMsg, sendHost);
    host.appendChild(panel);

    let lastOutputPayload = null;

    btnEnc.onclick = async () => {
      if (!currentPayload) { showToast(uiText('Elegí un archivo primero.')); return; }
      const pw = pwIn.value;
      if (pw.length < 6) { outMsg.textContent = uiText('Usá una contraseña de al menos 6 caracteres.'); return; }
      if (pw !== pwConfirmIn.value) { outMsg.textContent = uiText('Confirmá la contraseña en ambos campos antes de cifrar.'); return; }
      btnEnc.disabled = true;
      outMsg.textContent = uiText('Derivando clave PBKDF2-SHA256 (600.000 iteraciones) y cifrando…');
      try {
        const plainBytes = await FiderSendTo.ensureBytes(currentPayload);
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
          await ToolsAPI.saveBinaryCopy(root, targetRel, encrypted, uiText('archivo cifrado AES-256-GCM'));
          outMsg.textContent = uiText('✓ Copia cifrada guardada en: ') + targetRel + ' (' + fmtSize(encrypted.byteLength) + uiText('). Original intacto.');
          showToast(uiText('Cifrado guardado: ') + baseOfRel(targetRel));
          if (ctx.refresh) ctx.refresh();
        } else {
          triggerDownloadBlob(lastOutputPayload.blob, lastOutputPayload.name);
          outMsg.textContent = uiText('✓ Archivo cifrado descargado: ') + lastOutputPayload.name;
        }
      } catch (err) {
        outMsg.textContent = uiText('Error al cifrar: ') + err.message;
      } finally {
        btnEnc.disabled = false;
      }
    };

    btnDec.onclick = async () => {
      if (!currentPayload) { showToast(uiText('Elegí un archivo .c2renc primero.')); return; }
      const pw = pwIn.value;
      if (!pw) { outMsg.textContent = uiText('Ingresá la contraseña para descifrar.'); return; }
      btnDec.disabled = true;
      outMsg.textContent = uiText('Verificando cabecera C2RENC01 v1 y descifrando…');
      try {
        const encBytes = await FiderSendTo.ensureBytes(currentPayload);
        const dec = await decryptBytes(encBytes, pw);
        const existingNames = ctx.entries.map((e) => e.relPath);
        const targetRel = buildDecryptedCopyName(dec.filename, currentPayload.relPath || joinRelPath(ctx.dir, 'archivo.c2renc'), existingNames);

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
          await ToolsAPI.saveBinaryCopy(root, targetRel, dec.bytes, uiText('archivo descifrado desde .c2renc'));
          outMsg.textContent = uiText('✓ Copia descifrada guardada en: ') + targetRel + ' (original ' + dec.filename + uiText(' restaurado sin pisar nada).');
          showToast(uiText('Descifrado guardado: ') + baseOfRel(targetRel));
          if (ctx.refresh) ctx.refresh();
        } else {
          triggerDownloadBlob(lastOutputPayload.blob, lastOutputPayload.name);
          outMsg.textContent = uiText('✓ Archivo descifrado descargado: ') + lastOutputPayload.name;
        }
      } catch (err) {
        outMsg.textContent = '⚠ ' + err.message;
      } finally {
        btnDec.disabled = false;
      }
    };

    btnSendOut.onclick = () => {
      if (lastOutputPayload) FiderSendTo.openMenu(lastOutputPayload, sendHost);
    };
  }

  // ==========================================================================

    return {
      encryptBytes,
      decryptBytes,
      parseFiderEncHeader,
      buildEncryptedCopyName,
      buildDecryptedCopyName,
      renderEncryptorPanel
    };
  }

  global.__FiderToolFactories = global.__FiderToolFactories || {};
  global.__FiderToolFactories['crypto'] = init;
  if (typeof module !== 'undefined' && module.exports) module.exports = init;
})(typeof window !== 'undefined' ? window : globalThis);
