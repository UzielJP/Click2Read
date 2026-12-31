/* Guardia anti-ZIP-bomb en JavaScript puro (cero dependencias, cero descompresión).
 * Inspecciona el End of Central Directory (EOCD) y Central Directory del archivo ZIP
 * antes de entregar bytes a docx-preview, PPTXjs v2, @office-kit/xlsx o SheetJS.
 */
(function (global) {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }


  const EOCD_SIG = 0x06054b50;
  const CD_SIG = 0x02014b50;
  const LOCAL_SIG = 0x04034b50;
  const ZIP64_MAGIC = 0xffffffff;

  class ZipBombError extends Error {
    constructor(message, code, stats) {
      super(message);
      this.name = 'ZipBombError';
      this.code = code || 'zip_limit';
      this.stats = stats || null;
    }
  }

  function defaultLimits(platform) {
    const isMobile = platform === 'android' || platform === 'mobile';
    return {
      maxEntries: isMobile ? 2500 : 5000,
      maxSingleEntryBytes: (isMobile ? 48 : 96) * 1024 * 1024,
      maxTotalUncompressedBytes: (isMobile ? 128 : 256) * 1024 * 1024,
      maxCompressionRatio: 100,
      ratioCheckMinUncompressedBytes: 1024 * 1024,
    };
  }

  function isUnsafeEntryName(name) {
    const norm = String(name || '').replace(/\\/g, '/');
    if (!norm || norm.includes('\u0000')) return true;
    if (norm.startsWith('/') || /^[a-zA-Z]:/.test(norm)) return true;
    const parts = norm.split('/');
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] === '..') return true;
    }
    return false;
  }

  function decodeEntryName(bytes, start, len, utf8Flag) {
    const slice = bytes.subarray(start, start + len);
    if (utf8Flag && typeof TextDecoder === 'function') {
      try {
        return new TextDecoder('utf-8').decode(slice);
      } catch (_) {}
    }
    let out = '';
    for (let i = 0; i < slice.length; i++) {
      out += String.fromCharCode(slice[i]);
    }
    return out;
  }

  /**
   * Inspecciona un ZIP (DOCX/PPTX/XLSX/ODS) sin descomprimir ninguna entrada.
   * Lanza ZipBombError si supera los límites de seguridad o detecta traversal.
   */
  function inspectZipBuffer(input, userOpts) {
    const bytes = input instanceof Uint8Array
      ? input
      : (input instanceof ArrayBuffer ? new Uint8Array(input) : null);
    if (!bytes || bytes.byteLength < 22) {
      throw new ZipBombError(uiText('El archivo no contiene una estructura ZIP válida.'), 'invalid_zip');
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const localSig = view.getUint32(0, true);
    if (localSig !== LOCAL_SIG && localSig !== EOCD_SIG) {
      throw new ZipBombError(uiText('Firma ZIP inválida (no comienza con PK).'), 'invalid_zip');
    }

    const limits = Object.assign(
      defaultLimits(userOpts && userOpts.platform),
      userOpts || {}
    );

    // Localizar End of Central Directory (últimos 65 557 bytes).
    const minOff = Math.max(0, bytes.byteLength - 65557);
    let eocdOff = -1;
    for (let i = bytes.byteLength - 22; i >= minOff; i--) {
      if (view.getUint32(i, true) === EOCD_SIG) {
        const commentLen = view.getUint16(i + 20, true);
        if (i + 22 + commentLen === bytes.byteLength) {
          eocdOff = i;
          break;
        }
      }
    }
    if (eocdOff < 0) {
      throw new ZipBombError(uiText('No se encontró el directorio central ZIP (archivo corrupto o truncado).'), 'invalid_zip');
    }

    const totalEntries = view.getUint16(eocdOff + 10, true);
    const cdSize = view.getUint32(eocdOff + 12, true);
    const cdOffset = view.getUint32(eocdOff + 16, true);

    if (totalEntries === 0xffff || cdSize === ZIP64_MAGIC || cdOffset === ZIP64_MAGIC) {
      throw new ZipBombError(uiText('Archivo ZIP64 rechazado por seguridad (excede límites del lector ligero).'), 'zip64_blocked');
    }
    if (totalEntries > limits.maxEntries) {
      throw new ZipBombError(
        `${uiText("El archivo contiene demasiadas entradas internas (")}${totalEntries} > ${limits.maxEntries}).`,
        'too_many_entries',
        { entryCount: totalEntries }
      );
    }
    if (cdOffset + cdSize > bytes.byteLength) {
      throw new ZipBombError(uiText('Directorio central ZIP fuera de los límites del archivo.'), 'invalid_zip');
    }

    let pos = cdOffset;
    let totalCompressed = 0;
    let totalUncompressed = 0;
    let maxRatio = 0;
    let seen = 0;
    const entryNames = [];

    while (pos < cdOffset + cdSize) {
      if (seen >= limits.maxEntries) {
        throw new ZipBombError(
          `${uiText("El archivo contiene más entradas internas que las permitidas (")}${seen + 1} > ${limits.maxEntries}).`,
          'too_many_entries',
          { entryCount: seen + 1 }
        );
      }
      if (pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== CD_SIG) {
        throw new ZipBombError(uiText('Entrada corrupta en el directorio central ZIP.'), 'invalid_zip');
      }
      const flags = view.getUint16(pos + 8, true);
      const compSize = view.getUint32(pos + 20, true);
      const uncompSize = view.getUint32(pos + 24, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);

      if (pos + 46 + nameLen > bytes.byteLength) {
        throw new ZipBombError(uiText('Nombre de entrada ZIP truncado.'), 'invalid_zip');
      }
      if (compSize === ZIP64_MAGIC || uncompSize === ZIP64_MAGIC) {
        throw new ZipBombError(uiText('Entrada ZIP64 rechazada por seguridad.'), 'zip64_blocked');
      }

      const name = decodeEntryName(bytes, pos + 46, nameLen, (flags & 0x0800) !== 0);
      if (isUnsafeEntryName(name)) {
        throw new ZipBombError(uiText('Ruta interna insegura detectada en el paquete ZIP: ') + name, 'unsafe_entry');
      }

      if (uncompSize > limits.maxSingleEntryBytes) {
        throw new ZipBombError(
          `${uiText("Una entrada interna supera el tamaño máximo seguro (")}${(uncompSize / 1048576).toFixed(1)} MB > ${(limits.maxSingleEntryBytes / 1048576).toFixed(0)} MB): ${name}`,
          'entry_too_large',
          { name, uncompSize }
        );
      }

      totalCompressed += compSize;
      totalUncompressed += uncompSize;

      if (totalUncompressed > limits.maxTotalUncompressedBytes) {
        throw new ZipBombError(
          `${uiText("Posible bomba ZIP bloqueada: tamaño descomprimido acumulado (")}${(totalUncompressed / 1048576).toFixed(1)}${uiText(" MB) supera el límite seguro de ")}${(limits.maxTotalUncompressedBytes / 1048576).toFixed(0)} MB.`,
          'total_too_large',
          { totalCompressed, totalUncompressed }
        );
      }

      if (compSize > 0) {
        const ratio = uncompSize / compSize;
        if (ratio > maxRatio) maxRatio = ratio;
        if (uncompSize >= limits.ratioCheckMinUncompressedBytes && ratio > limits.maxCompressionRatio) {
          throw new ZipBombError(
            `${uiText("Posible bomba ZIP bloqueada: ratio de compresión extremo (")}${ratio.toFixed(0)}× > ${limits.maxCompressionRatio}${uiText("×) en ")}${name}.`,
            'ratio_exceeded',
            { name, compSize, uncompSize, ratio }
          );
        }
      }

      entryNames.push(name);
      seen++;
      pos += 46 + nameLen + extraLen + commentLen;
    }

    return {
      ok: true,
      entryCount: seen,
      totalCompressed,
      totalUncompressed,
      maxRatio: Math.round(maxRatio * 100) / 100,
      entries: entryNames,
    };
  }

  function looksLikeZip(input) {
    const bytes = input instanceof Uint8Array
      ? input
      : (input instanceof ArrayBuffer ? new Uint8Array(input) : null);
    if (!bytes || bytes.byteLength < 4) return false;
    return bytes[0] === 0x50 && bytes[1] === 0x4b &&
      ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06));
  }

  const api = {
    ZipBombError,
    defaultLimits,
    inspectZipBuffer,
    looksLikeZip,
    isUnsafeEntryName,
  };

  if (global.Fider && typeof global.Fider.register === 'function') {
    global.Fider.register('zipGuard', api, ['FiderZipGuard']);
  } else {
    global.FiderZipGuard = api;
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
