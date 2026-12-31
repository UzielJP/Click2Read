'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }

/* Módulo de herramienta local Fider: devtools */
(function (global) {
  'use strict';

  function init(C) {
    const getWebCrypto = C.getWebCrypto;
    const joinRelPath = C.joinRelPath;
    const bytesToBase64 = C.bytesToBase64;
    const encodeBase64UTF8 = C.encodeBase64UTF8;
    const decodeBase64UTF8 = C.decodeBase64UTF8;
    const decodeBase64URLToString = C.decodeBase64URLToString;
    const FiderSendTo = C.FiderSendTo;
    const ToolsAPI = C.ToolsAPI;
    const showToast = C.showToast;
    const triggerDownloadBlob = C.triggerDownloadBlob;
    const getActiveExplorerContext = C.getActiveExplorerContext;
    const el = C.el;
    const makeInfoNote = C.makeInfoNote;
    const makeLabeledInput = C.makeLabeledInput;

  // 5. QUICK DEV TOOLS (Regex, JWT offline, UUID v4, Cron, WCAG, Favicon PNG)
  // ==========================================================================

  function runRegexTest(pattern, flags, text) {
    const rawPat = String(pattern == null ? '' : pattern);
    const allowedFlags = new Set(['g', 'i', 'm', 's', 'u', 'd']);
    const cleanFlags = Array.from(new Set(String(flags || '').split('').filter((f) => allowedFlags.has(f)))).join('');
    let re;
    try {
      re = new RegExp(rawPat, cleanFlags);
    } catch (err) {
      return { ok: false, error: err.message, flags: cleanFlags, count: 0, truncated: false, matches: [] };
    }
    const input = String(text == null ? '' : text);
    const matches = [];
    const maxMatches = 2000;
    let truncated = false;

    if (cleanFlags.includes('g')) {
      let m;
      while ((m = re.exec(input)) !== null) {
        matches.push({
          index: m.index,
          end: m.index + m[0].length,
          match: m[0],
          groups: m.slice(1),
          namedGroups: m.groups ? Object.assign({}, m.groups) : null
        });
        if (matches.length >= maxMatches) {
          truncated = true;
          break;
        }
        if (m[0].length === 0) {
          re.lastIndex++;
          if (re.lastIndex > input.length) break;
        }
      }
    } else {
      const m = re.exec(input);
      if (m) {
        matches.push({
          index: m.index,
          end: m.index + m[0].length,
          match: m[0],
          groups: m.slice(1),
          namedGroups: m.groups ? Object.assign({}, m.groups) : null
        });
      }
    }
    return { ok: true, flags: cleanFlags, count: matches.length, truncated, matches };
  }

  function decodeJWT(rawToken, nowSec) {
    const token = String(rawToken || '').trim();
    if (!token) throw new Error(uiText('Pegá un token JWT para decodificar.'));
    const parts = token.split('.');
    if (parts.length < 2 || parts.length > 3) {
      throw new Error(uiText('Formato JWT inválido (se esperan 3 partes separadas por punto).'));
    }
    let header;
    let payload;
    try {
      header = JSON.parse(decodeBase64URLToString(parts[0]));
    } catch (_e) {
      throw new Error(uiText('Header JWT inválido o no es JSON UTF-8.'));
    }
    try {
      payload = JSON.parse(decodeBase64URLToString(parts[1]));
    } catch (_e) {
      throw new Error(uiText('Payload JWT inválido o no es JSON UTF-8.'));
    }
    const refNow = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
    const dates = {};
    if (typeof payload.iat === 'number') dates.iat = new Date(payload.iat * 1000).toISOString();
    if (typeof payload.nbf === 'number') dates.nbf = new Date(payload.nbf * 1000).toISOString();
    if (typeof payload.exp === 'number') dates.exp = new Date(payload.exp * 1000).toISOString();

    const expired = typeof payload.exp === 'number' ? refNow >= payload.exp : null;
    const notYetValid = typeof payload.nbf === 'number' ? refNow < payload.nbf : null;

    return {
      header,
      payload,
      signature: parts[2] || '',
      hasSignature: !!(parts[2] && parts[2].length > 0),
      verified: false,
      expired,
      notYetValid,
      dates,
      note: uiText('Decodificado 100% offline; la firma criptográfica no se verificó.')
    };
  }

  function generateUUIDv4() {
    const wc = getWebCrypto();
    const b = wc.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; // versión 4
    b[8] = (b[8] & 0x3f) | 0x80; // variante RFC 4122
    const hex = [];
    for (let i = 0; i < 16; i++) hex.push(b[i].toString(16).padStart(2, '0'));
    return (
      hex.slice(0, 4).join('') + '-' +
      hex.slice(4, 6).join('') + '-' +
      hex.slice(6, 8).join('') + '-' +
      hex.slice(8, 10).join('') + '-' +
      hex.slice(10, 16).join('')
    );
  }

  // ---- Cron Expression Parser & Spanish Humanizer ----

  const CRON_ALIASES = {
    '@yearly': '0 0 1 1 *',
    '@annually': '0 0 1 1 *',
    '@monthly': '0 0 1 * *',
    '@weekly': '0 0 * * 0',
    '@daily': '0 0 * * *',
    '@midnight': '0 0 * * *',
    '@hourly': '0 * * * *'
  };

  const CRON_MONTH_MAP = {
    JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
    JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12
  };
  const CRON_MONTH_NAMES = [
    '', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
  ];
  const CRON_DOW_MAP = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };
  const CRON_DOW_NAMES = ['domingo', 'lunes', 'martes', uiText('miércoles'), 'jueves', 'viernes', uiText('sábado')];

  function parseCronField(raw, min, max, nameMap, isDow) {
    const token = String(raw || '').trim().toUpperCase();
    if (!token) throw new Error(uiText('campo cron vacío'));
    const values = new Set();
    const segments = token.split(',');

    const resolveVal = (v) => {
      if (nameMap && Object.prototype.hasOwnProperty.call(nameMap, v)) {
        return nameMap[v];
      }
      if (!/^\d+$/.test(v)) throw new Error(uiText('valor cron inválido: ') + v);
      let n = Number(v);
      if (isDow && n === 7) n = 0;
      if (n < min || n > max) throw new Error('valor fuera de rango (' + min + '-' + max + '): ' + v);
      return n;
    };

    for (const seg of segments) {
      if (!seg) throw new Error(uiText('segmento cron vacío'));
      const slashParts = seg.split('/');
      if (slashParts.length > 2) throw new Error(uiText('paso cron inválido: ') + seg);
      const base = slashParts[0];
      const step = slashParts.length === 2 ? Number(slashParts[1]) : 1;
      if (!Number.isInteger(step) || step <= 0) throw new Error(uiText('paso cron inválido: ') + seg);

      if (base === '*') {
        for (let v = min; v <= max; v += step) values.add(isDow && v === 7 ? 0 : v);
        continue;
      }
      if (base.includes('-')) {
        const range = base.split('-');
        if (range.length !== 2) throw new Error(uiText('rango cron inválido: ') + seg);
        let a = resolveVal(range[0]);
        let b = resolveVal(range[1]);
        if (isDow && range[1] === '7') b = 7;
        if (a > b) throw new Error(uiText('rango invertido en cron: ') + seg);
        for (let v = a; v <= b; v += step) values.add(isDow && v === 7 ? 0 : v);
        continue;
      }
      const single = resolveVal(base);
      if (slashParts.length === 2) {
        for (let v = single; v <= max; v += step) values.add(isDow && v === 7 ? 0 : v);
      } else {
        values.add(single);
      }
    }
    return {
      raw: String(raw || '').trim(),
      wildcard: token === '*',
      values: Array.from(values).sort((a, b) => a - b)
    };
  }

  function humanizeCron(expr) {
    const raw = String(expr || '').trim();
    if (!raw) return { valid: false, error: uiText('Ingresá una expresión cron de 5 campos.') };
    const normalized = CRON_ALIASES[raw.toLowerCase()] || raw.replace(/\s+/g, ' ');
    const parts = normalized.split(' ');
    if (parts.length !== 5) {
      return { valid: false, error: uiText('Se esperan exactamente 5 campos (minuto hora día-mes mes día-semana).') };
    }
    let fields;
    try {
      fields = {
        minute: parseCronField(parts[0], 0, 59, null, false),
        hour: parseCronField(parts[1], 0, 23, null, false),
        dom: parseCronField(parts[2], 1, 31, null, false),
        month: parseCronField(parts[3], 1, 12, CRON_MONTH_MAP, false),
        dow: parseCronField(parts[4], 0, 7, CRON_DOW_MAP, true)
      };
    } catch (err) {
      return { valid: false, error: err.message };
    }

    const segments = [];
    const mRaw = parts[0];
    const hRaw = parts[1];
    const domRaw = parts[2];
    const monRaw = parts[3];
    const dowRaw = parts[4];

    // Tiempo (minuto y hora)
    if (mRaw === '*' && hRaw === '*') {
      segments.push(uiText('Cada minuto'));
    } else if (/^\*\/(\d+)$/.test(mRaw) && hRaw === '*') {
      const step = Number(mRaw.slice(2));
      segments.push(step === 1 ? uiText('Cada minuto') : uiText('Cada ') + step + ' minutos');
    } else if (fields.minute.values.length === 1 && hRaw === '*') {
      const mm = fields.minute.values[0];
      segments.push(mm === 0 ? uiText('Cada hora en punto') : uiText('Cada hora al minuto :') + String(mm).padStart(2, '0'));
    } else if (fields.minute.values.length === 1 && /^\*\/(\d+)$/.test(hRaw)) {
      const stepH = Number(hRaw.slice(2));
      const mm = fields.minute.values[0];
      segments.push(uiText('Cada ') + stepH + ' horas (minuto :' + String(mm).padStart(2, '0') + ')');
    } else if (fields.minute.values.length === 1 && fields.hour.values.length === 1) {
      const hh = String(fields.hour.values[0]).padStart(2, '0');
      const mm = String(fields.minute.values[0]).padStart(2, '0');
      segments.push('A las ' + hh + ':' + mm);
    } else {
      const mDesc = mRaw === '*' ? 'cada minuto' : uiText('en minuto(s) ') + fields.minute.values.join(', ');
      const hDesc = hRaw === '*' ? uiText('todas las horas') : 'a la(s) ' + fields.hour.values.map((h) => String(h).padStart(2, '0') + 'h').join(', ');
      segments.push(mDesc.charAt(0).toUpperCase() + mDesc.slice(1) + ', ' + hDesc);
    }

    // Día del mes
    if (domRaw !== '*') {
      if (fields.dom.values.length === 1) {
        segments.push(uiText('el día ') + fields.dom.values[0] + ' de cada mes');
      } else {
        segments.push(uiText('los días ') + fields.dom.values.join(', ') + uiText(' del mes'));
      }
    }

    // Mes
    if (monRaw !== '*') {
      const mNames = fields.month.values.map((m) => CRON_MONTH_NAMES[m]);
      segments.push('en ' + mNames.join(', '));
    }

    // Día de la semana
    if (dowRaw !== '*') {
      const dVals = fields.dow.values;
      if (dVals.length === 5 && dVals.join(',') === '1,2,3,4,5') {
        segments.push('de lunes a viernes');
      } else if (dVals.length === 2 && dVals.join(',') === '0,6') {
        segments.push(uiText('fines de semana (sábado y domingo)'));
      } else {
        segments.push('los ' + dVals.map((d) => CRON_DOW_NAMES[d]).join(', '));
      }
    }

    return {
      valid: true,
      normalized,
      description: segments.join(', '),
      fields
    };
  }

  function nextCronDates(expr, count, fromDate) {
    const parsed = humanizeCron(expr);
    if (!parsed.valid) return [];
    const want = Math.min(20, Math.max(1, Number(count) || 5));
    const f = parsed.fields;
    const minSet = new Set(f.minute.values);
    const hourSet = new Set(f.hour.values);
    const domSet = new Set(f.dom.values);
    const monSet = new Set(f.month.values);
    const dowSet = new Set(f.dow.values);

    const start = fromDate instanceof Date ? new Date(fromDate.getTime()) : new Date();
    start.setUTCSeconds(0, 0);
    start.setUTCMinutes(start.getUTCMinutes() + 1);

    const results = [];
    const maxSteps = 525600 * 2; // hasta 2 años de búsqueda acotada
    let cur = new Date(start.getTime());

    for (let step = 0; step < maxSteps && results.length < want; step++) {
      const mon = cur.getUTCMonth() + 1;
      if (!monSet.has(mon)) {
        cur.setUTCMonth(cur.getUTCMonth() + 1, 1);
        cur.setUTCHours(0, 0, 0, 0);
        continue;
      }
      const dom = cur.getUTCDate();
      const dow = cur.getUTCDay();
      const dayMatch = (!f.dom.wildcard && !f.dow.wildcard)
        ? (domSet.has(dom) || dowSet.has(dow))
        : (domSet.has(dom) && dowSet.has(dow));
      if (!dayMatch) {
        cur.setUTCDate(cur.getUTCDate() + 1);
        cur.setUTCHours(0, 0, 0, 0);
        continue;
      }
      if (!hourSet.has(cur.getUTCHours())) {
        cur.setUTCHours(cur.getUTCHours() + 1, 0, 0, 0);
        continue;
      }
      if (!minSet.has(cur.getUTCMinutes())) {
        cur.setUTCMinutes(cur.getUTCMinutes() + 1, 0, 0);
        continue;
      }
      results.push(new Date(cur.getTime()));
      cur.setUTCMinutes(cur.getUTCMinutes() + 1, 0, 0);
    }
    return results;
  }

  // ---- Color Palette + WCAG 2.1 Contrast Checker ----

  function parseHexColor(input) {
    const raw = String(input || '').trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(raw)) {
      const r = parseInt(raw[0] + raw[0], 16);
      const g = parseInt(raw[1] + raw[1], 16);
      const b = parseInt(raw[2] + raw[2], 16);
      return { r, g, b, hex: '#' + (raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]).toLowerCase() };
    }
    if (/^[0-9a-fA-F]{6}$/.test(raw)) {
      const r = parseInt(raw.slice(0, 2), 16);
      const g = parseInt(raw.slice(2, 4), 16);
      const b = parseInt(raw.slice(4, 6), 16);
      return { r, g, b, hex: '#' + raw.toLowerCase() };
    }
    return null;
  }

  function rgbToHex(r, g, b) {
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    return '#' +
      clamp(r).toString(16).padStart(2, '0') +
      clamp(g).toString(16).padStart(2, '0') +
      clamp(b).toString(16).padStart(2, '0');
  }

  function relativeLuminance(rgb) {
    const lin = (channel) => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
  }

  function contrastRatio(fgHex, bgHex) {
    const fg = parseHexColor(fgHex);
    const bg = parseHexColor(bgHex);
    if (!fg || !bg) throw new Error(uiText('Color hexadecimal inválido (use #RRGGBB o #RGB).'));
    const l1 = relativeLuminance(fg);
    const l2 = relativeLuminance(bg);
    const lighter = Math.max(l1, l2);
    const darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function evaluateWCAG(fgHex, bgHex) {
    const ratio = contrastRatio(fgHex, bgHex);
    const rounded = Math.round(ratio * 100) / 100;
    const aaLarge = ratio >= 3.0;
    const aaNormal = ratio >= 4.5;
    const aaaLarge = ratio >= 4.5;
    const aaaNormal = ratio >= 7.0;
    let grade = uiText('Insuficiente');
    if (aaaNormal) grade = 'AAA';
    else if (aaNormal) grade = 'AA';
    else if (aaLarge) grade = 'AA Grande';
    return {
      fg: parseHexColor(fgHex).hex,
      bg: parseHexColor(bgHex).hex,
      ratio: rounded,
      ratioText: rounded.toFixed(2) + ':1',
      aaNormal,
      aaLarge,
      aaaNormal,
      aaaLarge,
      grade
    };
  }

  function generateColorPalette(baseHex) {
    const c = parseHexColor(baseHex) || { r: 22, g: 121, b: 202, hex: '#1679ca' };
    const mix = (a, b, t) => rgbToHex(
      a.r + (b.r - a.r) * t,
      a.g + (b.g - a.g) * t,
      a.b + (b.b - a.b) * t
    );
    const white = { r: 255, g: 255, b: 255 };
    const black = { r: 12, g: 28, b: 44 };
    const comp = rgbToHex(255 - c.r, 255 - c.g, 255 - c.b);
    const bestText = contrastRatio('#ffffff', c.hex) >= contrastRatio('#173b59', c.hex) ? '#ffffff' : '#173b59';
    return {
      base: c.hex,
      bestText,
      swatches: [
        { label: uiText('Brillo'), hex: mix(c, white, 0.78) },
        { label: uiText('Claro'), hex: mix(c, white, 0.42) },
        { label: 'Base', hex: c.hex },
        { label: uiText('Oscuro'), hex: mix(c, black, 0.35) },
        { label: uiText('Profundo'), hex: mix(c, black, 0.65) },
        { label: uiText('Complementario'), hex: comp }
      ]
    };
  }

  // ---- Pure JS PNG Favicon Encoder (zero dependencies, zero EXIF) ----

  const CRC32_TABLE = (function () {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function adler32(bytes) {
    let a = 1;
    let b = 0;
    const MOD = 65521;
    for (let i = 0; i < bytes.length; i++) {
      a = (a + bytes[i]) % MOD;
      b = (b + a) % MOD;
    }
    return ((b << 16) | a) >>> 0;
  }

  function makePngChunk(type, data) {
    const chunk = new Uint8Array(12 + data.length);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i);
    chunk.set(data, 8);
    const crc = crc32(chunk.subarray(4, 8 + data.length));
    dv.setUint32(8 + data.length, crc, false);
    return chunk;
  }

  function zlibStore(raw) {
    const maxBlock = 65535;
    const numBlocks = Math.max(1, Math.ceil(raw.length / maxBlock));
    const out = new Uint8Array(2 + raw.length + numBlocks * 5 + 4);
    out[0] = 0x78; // CMF: deflate, 32K window
    out[1] = 0x01; // FLG: no preset dict, FCHECK valid (0x7801 % 31 === 0)
    let pos = 2;
    let offset = 0;
    for (let b = 0; b < numBlocks; b++) {
      const len = Math.min(maxBlock, raw.length - offset);
      const isLast = b === numBlocks - 1 ? 1 : 0;
      out[pos++] = isLast;
      out[pos++] = len & 0xff;
      out[pos++] = (len >>> 8) & 0xff;
      const nlen = (~len) & 0xffff;
      out[pos++] = nlen & 0xff;
      out[pos++] = (nlen >>> 8) & 0xff;
      out.set(raw.subarray(offset, offset + len), pos);
      pos += len;
      offset += len;
    }
    const sum = adler32(raw);
    const dv = new DataView(out.buffer);
    dv.setUint32(pos, sum, false);
    return out;
  }

  // Genera un favicon PNG RGBA válido (estética cristal Aero redondeado, 0 EXIF).
  function generateFaviconPNGBytes(opts) {
    const o = opts || {};
    const size = Math.min(128, Math.max(16, Math.round(Number(o.size) || 32)));
    const bg = parseHexColor(o.bgHex || '#1679ca') || { r: 22, g: 121, b: 202 };
    const fg = parseHexColor(o.fgHex || '#ffffff') || { r: 255, g: 255, b: 255 };
    const radius = size * 0.22;

    const stride = 1 + size * 4;
    const raw = new Uint8Array(stride * size);
    const cx = size / 2;
    const cy = size / 2;
    const innerR = size * 0.24;

    for (let y = 0; y < size; y++) {
      const rowOff = y * stride;
      raw[rowOff] = 0; // filter None
      for (let x = 0; x < size; x++) {
        const px = rowOff + 1 + x * 4;
        // Esquinas redondeadas
        const rx = Math.max(radius - x - 0.5, x + 0.5 - (size - radius), 0);
        const ry = Math.max(radius - y - 0.5, y + 0.5 - (size - radius), 0);
        const cornerDist = Math.hypot(rx, ry);
        if (cornerDist > radius) {
          raw[px] = 0; raw[px + 1] = 0; raw[px + 2] = 0; raw[px + 3] = 0;
          continue;
        }
        // Brillo superior Aero + degradado vertical
        const t = y / Math.max(1, size - 1);
        const gloss = y < size * 0.46 ? 0.28 * (1 - y / (size * 0.46)) : 0;
        let r = bg.r * (1 - t * 0.22) + (255 - bg.r) * gloss;
        let g = bg.g * (1 - t * 0.22) + (255 - bg.g) * gloss;
        let b = bg.b * (1 - t * 0.22) + (255 - bg.b) * gloss;

        // Orbe/símbolo central en color de primer plano
        const dCenter = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (dCenter <= innerR) {
          r = fg.r; g = fg.g; b = fg.b;
        }
        raw[px] = Math.max(0, Math.min(255, Math.round(r)));
        raw[px + 1] = Math.max(0, Math.min(255, Math.round(g)));
        raw[px + 2] = Math.max(0, Math.min(255, Math.round(b)));
        raw[px + 3] = 255;
      }
    }

    const ihdr = new Uint8Array(13);
    const idv = new DataView(ihdr.buffer);
    idv.setUint32(0, size, false);
    idv.setUint32(4, size, false);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const cIHDR = makePngChunk('IHDR', ihdr);
    const cIDAT = makePngChunk('IDAT', zlibStore(raw));
    const cIEND = makePngChunk('IEND', new Uint8Array(0));

    const png = new Uint8Array(sig.length + cIHDR.length + cIDAT.length + cIEND.length);
    let p = 0;
    png.set(sig, p); p += sig.length;
    png.set(cIHDR, p); p += cIHDR.length;
    png.set(cIDAT, p); p += cIDAT.length;
    png.set(cIEND, p);
    return png;
  }

  // ==========================================================================

  // 16. PANEL: QUICK DEV TOOLS DRAWER (100% OFFLINE)
  // ==========================================================================

  function renderDevToolsPanel(host, opts) {
    const o = opts || {};
    const ctx = getActiveExplorerContext();
    const root = o.root || ctx.root;

    host.textContent = '';
    const tabsBar = el('div', 'filter-chips');
    const stage = el('div', 'v-subpanel');
    host.append(tabsBar, stage);

    const tabs = [
      ['regex', 'Regex'],
      ['jwt', 'JWT Offline'],
      ['base64', 'Base64'],
      ['uuid', 'UUID v4'],
      ['cron', 'Cron'],
      ['color', 'Color · WCAG · Favicon']
    ];
    let activeTab = o.tab || 'regex';

    function renderTabButtons() {
      tabsBar.textContent = '';
      tabs.forEach(([id, label]) => {
        const b = el('button', 'filter-chip' + (activeTab === id ? ' active' : ''), label);
        b.type = 'button';
        b.onclick = () => {
          activeTab = id;
          renderTabButtons();
          renderActiveTab();
        };
        tabsBar.appendChild(b);
      });
    }

    function renderActiveTab() {
      stage.textContent = '';
      if (activeTab === 'regex') renderDevRegex(stage);
      else if (activeTab === 'jwt') renderDevJWT(stage);
      else if (activeTab === 'base64') renderDevBase64(stage, o.payload);
      else if (activeTab === 'uuid') renderDevUUID(stage);
      else if (activeTab === 'cron') renderDevCron(stage);
      else renderDevColorFavicon(stage, root, ctx);
    }

    renderTabButtons();
    renderActiveTab();
  }

  function renderDevRegex(stage) {
    const row = el('div', 'v-toolbar');
    const patIn = el('input', 'aero-input sm');
    patIn.placeholder = 'Expresión regular (ej. \\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\\b)';
    patIn.style.flex = '1';
    patIn.value = '\\b\\d{4}-\\d{2}-\\d{2}\\b';
    const flagsIn = el('input', 'aero-input sm');
    flagsIn.value = 'gi';
    flagsIn.style.width = '74px';
    row.append(patIn, flagsIn);

    const textIn = el('textarea', 'aero-input sm');
    textIn.rows = 4;
    textIn.style.width = '100%';
    textIn.value = uiText('Fechas: 2026-03-14 y 2026-12-19 en el registro local.');

    const summary = el('div', 'muted-note');
    summary.style.margin = '8px 0';
    const preview = el('pre', 'v-subpanel');
    preview.style.whiteSpace = 'pre-wrap';
    preview.style.wordBreak = 'break-word';

    stage.append(row, textIn, summary, preview);

    function update() {
      const res = runRegexTest(patIn.value, flagsIn.value, textIn.value);
      preview.textContent = '';
      if (!res.ok) {
        summary.textContent = uiText('⚠ Error de regex: ') + res.error;
        summary.style.color = '#b91c1c';
        return;
      }
      summary.textContent = uiText('Coincidencias: ') + res.count + (res.truncated ? ' (mostrando primeras 2000)' : '');
      summary.style.color = '#173b59';

      // Resaltado seguro con DOM puro (<mark> creado con textContent, cero innerHTML).
      const txt = textIn.value;
      let cursor = 0;
      res.matches.forEach((m) => {
        if (m.index > cursor) {
          preview.appendChild(document.createTextNode(txt.slice(cursor, m.index)));
        }
        const mark = el('mark', '', m.match || '∅');
        mark.style.background = '#ffe58f';
        mark.style.borderRadius = '3px';
        mark.style.padding = '0 2px';
        preview.appendChild(mark);
        cursor = Math.max(cursor, m.end);
      });
      if (cursor < txt.length) {
        preview.appendChild(document.createTextNode(txt.slice(cursor)));
      }
    }
    patIn.oninput = update;
    flagsIn.oninput = update;
    textIn.oninput = update;
    update();
  }

  function renderDevJWT(stage) {
    stage.appendChild(makeInfoNote('JWT Offline:', uiText('Decodifica header y payload localmente sin enviar el token por red. No verifica firmas remotas.')));
    const ta = el('textarea', 'aero-input sm');
    ta.rows = 3;
    ta.style.width = '100%';
    ta.placeholder = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
    const out = el('pre', 'v-subpanel');
    out.style.whiteSpace = 'pre-wrap';
    stage.append(ta, out);

    ta.oninput = () => {
      if (!ta.value.trim()) { out.textContent = ''; return; }
      try {
        const res = decodeJWT(ta.value);
        out.textContent = JSON.stringify(res, null, 2);
      } catch (err) {
        out.textContent = '⚠ ' + err.message;
      }
    };
  }

  function renderDevBase64(stage, initialPayload) {
    const plainIn = el('textarea', 'aero-input sm');
    plainIn.rows = 3;
    plainIn.style.width = '100%';
    plainIn.placeholder = uiText('Texto UTF-8…');
    const b64In = el('textarea', 'aero-input sm');
    b64In.rows = 3;
    b64In.style.width = '100%';
    b64In.placeholder = 'Base64…';

    const bar = el('div', 'v-toolbar');
    const btnEnc = el('button', 'btn small', uiText('Texto → Base64'));
    btnEnc.type = 'button';
    const btnDec = el('button', 'btn small', uiText('Base64 → Texto'));
    btnDec.type = 'button';
    const fileIn = el('input');
    fileIn.type = 'file';
    bar.append(btnEnc, btnDec, fileIn);
    stage.append(plainIn, bar, b64In);

    btnEnc.onclick = () => { b64In.value = encodeBase64UTF8(plainIn.value); };
    btnDec.onclick = () => {
      try { plainIn.value = decodeBase64UTF8(b64In.value); } catch (e) { showToast(e.message); }
    };
    fileIn.onchange = async () => {
      const f = fileIn.files && fileIn.files[0];
      if (!f) return;
      const bytes = new Uint8Array(await f.arrayBuffer());
      b64In.value = 'data:' + (f.type || 'application/octet-stream') + ';base64,' + bytesToBase64(bytes);
    };

    if (initialPayload) {
      FiderSendTo.ensureBytes(initialPayload)
        .then((bytes) => {
          b64In.value = bytesToBase64(bytes);
        })
        .catch(() => {});
    }
  }

  function renderDevUUID(stage) {
    const bar = el('div', 'v-toolbar');
    const out = el('pre', 'v-subpanel');
    const gen = (n) => {
      const arr = [];
      for (let i = 0; i < n; i++) arr.push(generateUUIDv4());
      out.textContent = arr.join('\n');
    };
    [1, 5, 10].forEach((n) => {
      const b = el('button', 'btn small', uiText('Generar ') + n + ' UUID v4');
      b.type = 'button';
      b.onclick = () => gen(n);
      bar.appendChild(b);
    });
    const btnCopy = el('button', 'pill-btn blue sm', uiText('Copiar'));
    btnCopy.type = 'button';
    btnCopy.onclick = () => {
      if (navigator.clipboard && out.textContent) {
        navigator.clipboard.writeText(out.textContent).then(() => showToast('UUID copiado.'));
      }
    };
    bar.appendChild(btnCopy);
    stage.append(bar, out);
    gen(1);
  }

  function renderDevCron(stage) {
    const inp = el('input', 'aero-input sm');
    inp.value = '0 9 * * 1-5';
    inp.style.width = '100%';
    const desc = el('div', 'info-note');
    const nextList = el('pre', 'v-subpanel');
    stage.append(makeLabeledInput(uiText('Expresión Cron (5 campos o @daily/@hourly)'), inp), desc, nextList);

    function update() {
      const res = humanizeCron(inp.value);
      desc.textContent = '';
      if (!res.valid) {
        desc.append(el('b', '', uiText('⚠ Inválida: ')), el('span', '', res.error));
        nextList.textContent = '';
        return;
      }
      desc.append(el('b', '', 'Resumen: '), el('span', '', res.description + ' (' + res.normalized + ')'));
      const dates = nextCronDates(inp.value, 5);
      nextList.textContent = uiText('Próximas ejecuciones (UTC):\n') + dates.map((d) => '• ' + d.toISOString()).join('\n');
    }
    inp.oninput = update;
    update();
  }

  function renderDevColorFavicon(stage, root, ctx) {
    const bar = el('div', 'v-toolbar');
    const fgIn = el('input', 'aero-input sm');
    fgIn.type = 'color'; fgIn.value = '#ffffff';
    const bgIn = el('input', 'aero-input sm');
    bgIn.type = 'color'; bgIn.value = '#1679ca';
    const sizeSel = el('select', 'aero-select sm');
    [16, 32, 48, 64].forEach((sz) => {
      const opt = el('option', '', sz + '×' + sz + ' px');
      opt.value = String(sz);
      if (sz === 32) opt.selected = true;
      sizeSel.appendChild(opt);
    });
    const btnFav = el('button', 'pill-btn green sm', uiText('🖼 Generar favicon.png'));
    btnFav.type = 'button';
    bar.append(
      makeLabeledInput(uiText('Texto / Símbolo'), fgIn),
      makeLabeledInput(uiText('Fondo'), bgIn),
      makeLabeledInput(uiText('Tamaño Favicon'), sizeSel),
      btnFav
    );

    const wcagBox = el('div', 'v-subpanel');
    const swatchesRow = el('div', 'v-toolbar');
    swatchesRow.style.marginTop = '8px';
    const favPreview = el('img');
    favPreview.alt = uiText('Vista previa favicon PNG');
    favPreview.style.width = '48px';
    favPreview.style.height = '48px';
    favPreview.style.borderRadius = '8px';
    favPreview.style.border = '1px solid #b8d1e3';
    stage.append(bar, wcagBox, swatchesRow, favPreview);

    let favUrl = '';
    function update() {
      const ev = evaluateWCAG(fgIn.value, bgIn.value);
      wcagBox.textContent = '';
      const sample = el('div', '', uiText('Texto de muestra — Contraste ') + ev.ratioText + ' (' + ev.grade + ')');
      sample.style.background = ev.bg;
      sample.style.color = ev.fg;
      sample.style.padding = '10px 12px';
      sample.style.borderRadius = '8px';
      sample.style.fontWeight = '700';
      sample.style.marginBottom = '8px';

      const badges = el('div', 'v-toolbar');
      [
        ['AA Normal (≥4.5)', ev.aaNormal],
        ['AA Grande (≥3.0)', ev.aaLarge],
        ['AAA Normal (≥7.0)', ev.aaaNormal],
        ['AAA Grande (≥4.5)', ev.aaaLarge]
      ].forEach(([lbl, pass]) => {
        const chip = el('span', 'filter-chip', (pass ? '✓ ' : '✕ ') + lbl);
        chip.style.color = pass ? '#166534' : '#991b1b';
        badges.appendChild(chip);
      });
      wcagBox.append(sample, badges);

      const pal = generateColorPalette(bgIn.value);
      swatchesRow.textContent = '';
      pal.swatches.forEach((sw) => {
        const chip = el('button', 'btn small', sw.label + ' ' + sw.hex);
        chip.type = 'button';
        chip.style.background = sw.hex;
        chip.style.color = contrastRatio('#ffffff', sw.hex) >= 4.5 ? '#ffffff' : '#173b59';
        chip.onclick = () => { bgIn.value = sw.hex; update(); };
        swatchesRow.appendChild(chip);
      });

      const pngBytes = generateFaviconPNGBytes({ size: Number(sizeSel.value) || 32, bgHex: bgIn.value, fgHex: fgIn.value });
      if (favUrl) URL.revokeObjectURL(favUrl);
      favUrl = URL.createObjectURL(new Blob([pngBytes], { type: 'image/png' }));
      favPreview.src = favUrl;
    }

    fgIn.oninput = update;
    bgIn.oninput = update;
    sizeSel.onchange = update;
    btnFav.onclick = async () => {
      const sz = Number(sizeSel.value) || 32;
      const pngBytes = generateFaviconPNGBytes({ size: sz, bgHex: bgIn.value, fgHex: fgIn.value });
      const fname = 'favicon-' + sz + 'x' + sz + '.png';
      if (root) {
        const rel = joinRelPath(ctx.dir, fname);
        await ToolsAPI.saveBinaryCopy(root, rel, pngBytes, 'favicon PNG generado localmente');
        showToast(uiText('Favicon guardado en: ') + rel);
        if (ctx.refresh) ctx.refresh();
      } else {
        triggerDownloadBlob(new Blob([pngBytes], { type: 'image/png' }), fname);
      }
    };
    update();
  }

  // ==========================================================================

    return {
      runRegexTest,
      decodeJWT,
      generateUUIDv4,
      humanizeCron,
      nextCronDates,
      parseHexColor,
      relativeLuminance,
      contrastRatio,
      evaluateWCAG,
      generateColorPalette,
      generateFaviconPNGBytes,
      renderDevToolsPanel
    };
  }

  global.__FiderToolFactories = global.__FiderToolFactories || {};
  global.__FiderToolFactories['devtools'] = init;
  if (typeof module !== 'undefined' && module.exports) module.exports = init;
})(typeof window !== 'undefined' ? window : globalThis);
