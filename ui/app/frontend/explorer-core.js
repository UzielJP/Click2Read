/* Lógica pura libre de DOM para el Explorador y los 21 Visores de Fider.
 * Compatible tanto con <script> en navegador/WebView (window.FiderCore)
 * como con Node.js (module.exports) para ejecutarse con `node --test` sin jsdom.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.FiderCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';
  function uiText(value) { return globalThis.FiderLanguage?.text(value) ?? value; }


  function fmtSize(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  function iconFor(entry) {
    if (!entry) return '📄';
    if (entry.isDir) return '📁';
    switch (entry.category) {
      case 'image': return '🖼️';
      case 'pdf': return '📕';
      case 'audio': return '🎵';
      case 'video': return '🎬';
      case 'archive': return '🗜️';
      case 'apk': return '📦';
      case 'ebook': return '📚';
      case 'spreadsheet': return '📊';
      case 'document': return '📝';
      case 'presentation': return '📽️';
      case 'email': return '✉️';
      case 'contact': return '👤';
      case 'calendar': return '📅';
      case 'font': return '🔤';
      case 'map': return '🗺️';
      case 'web': return '🌐';
      case 'markdown': return '🗒️';
      case 'data': return '🧾';
      default: return '📄';
    }
  }

  function escapeHTML(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeRelPath(raw) {
    const s = String(raw || '').trim();
    if (!s || s === '.') return '';
    if (s.includes('\0') || s.startsWith('/') || s.startsWith('\\') || /^[a-zA-Z]:/.test(s)) {
      throw new Error(uiText('ruta relativa inválida'));
    }
    const parts = s.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
    if (parts.some((p) => p === '..' || p.includes(':'))) {
      throw new Error(uiText('ruta fuera de la carpeta abierta'));
    }
    return parts.join('/');
  }

  // Convierte subtítulos SubRip (.srt) a WebVTT (.vtt) para <track>.
  function srtToVtt(srtText) {
    const normalized = String(srtText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!normalized) return 'WEBVTT\n\n';
    if (normalized.startsWith('WEBVTT')) return normalized + '\n';
    const body = normalized.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    return 'WEBVTT\n\n' + body + '\n';
  }

  // Parsea listas de reproducción .m3u / .m3u8 devolviendo rutas relativas seguras.
  function parseM3U(text, baseDir) {
    const dir = String(baseDir || '').replace(/^\/+|\/+$/g, '');
    const out = [];
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    let pendingTitle = '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF:')) {
        const comma = line.indexOf(',');
        pendingTitle = comma >= 0 ? line.slice(comma + 1).trim() : '';
        continue;
      }
      if (line.startsWith('#')) continue;
      const joined = dir ? (dir + '/' + line.replace(/^\.\//, '')) : line.replace(/^\.\//, '');
      try {
        const relPath = normalizeRelPath(joined);
        if (relPath) {
          out.push({ relPath, title: pendingTitle || relPath.split('/').pop() });
        }
      } catch {
        // Ignorar entradas inseguras (p. ej. .. o URLs externas).
      }
      pendingTitle = '';
    }
    return out;
  }

  // Parser CSV/TSV determinista compatible con comillas escapadas "".
  function parseCSV(text, delimiter) {
    const sep = delimiter || ',';
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    const src = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"' && src[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === sep) {
        row.push(cell);
        cell = '';
      } else if (ch === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      rows.push(row);
    }
    return rows;
  }

  function parseVCF(text) {
    const cards = [];
    const blocks = String(text || '').split(/BEGIN:VCARD/i).slice(1);
    for (const block of blocks) {
      const card = { fn: '', tel: [], email: [], org: '' };
      const lines = block.replace(/\r\n/g, '\n').split('\n');
      for (const line of lines) {
        const idx = line.indexOf(':');
        if (idx < 0) continue;
        const key = line.slice(0, idx).toUpperCase();
        const val = line.slice(idx + 1).trim();
        if (!val) continue;
        if (key === 'FN' || key.startsWith('FN;')) card.fn = val;
        else if (key === 'ORG' || key.startsWith('ORG;')) card.org = val;
        else if (key === 'TEL' || key.startsWith('TEL;')) card.tel.push(val);
        else if (key === 'EMAIL' || key.startsWith('EMAIL;')) card.email.push(val);
      }
      if (card.fn || card.tel.length || card.email.length || card.org) {
        cards.push(card);
      }
    }
    return cards;
  }

  function parseICS(text) {
    const events = [];
    const blocks = String(text || '').split(/BEGIN:VEVENT/i).slice(1);
    for (const block of blocks) {
      const ev = { summary: '', dtstart: '', dtend: '', location: '' };
      const lines = block.replace(/\r\n/g, '\n').split('\n');
      for (const line of lines) {
        const idx = line.indexOf(':');
        if (idx < 0) continue;
        const key = line.slice(0, idx).toUpperCase();
        const val = line.slice(idx + 1).trim();
        if (key === 'SUMMARY' || key.startsWith('SUMMARY;')) ev.summary = val;
        else if (key === 'DTSTART' || key.startsWith('DTSTART;')) ev.dtstart = val;
        else if (key === 'DTEND' || key.startsWith('DTEND;')) ev.dtend = val;
        else if (key === 'LOCATION' || key.startsWith('LOCATION;')) ev.location = val;
      }
      if (ev.summary || ev.dtstart) events.push(ev);
    }
    return events;
  }

  function parseGPXPoints(xmlText) {
    const pts = [];
    const re = /<(?:trkpt|wpt|rtept)\b([^>]*)>([\s\S]*?)<\/(?:trkpt|wpt|rtept)>|<(?:trkpt|wpt|rtept)\b([^>]*)\/>/gi;
    let m;
    while ((m = re.exec(String(xmlText || ''))) !== null) {
      const attrs = m[1] || m[3] || '';
      const inner = m[2] || '';
      const latM = /\blat="([^"]+)"/i.exec(attrs);
      const lonM = /\blon="([^"]+)"/i.exec(attrs);
      if (!latM || !lonM) continue;
      const lat = Number(latM[1]);
      const lon = Number(lonM[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const eleM = /<ele>([^<]+)<\/ele>/i.exec(inner);
      const ele = eleM ? Number(eleM[1]) : 0;
      pts.push({ lat, lon, ele: Number.isFinite(ele) ? ele : 0 });
    }
    return pts;
  }

  function computeGPXStats(pts) {
    if (!Array.isArray(pts) || !pts.length) {
      return { count: 0, distKm: 0, minEle: 0, maxEle: 0, polyline: '' };
    }
    let distKm = 0;
    let minEle = Number(pts[0].ele || 0), maxEle = minEle;
    let minLat = pts[0].lat, maxLat = pts[0].lat, minLon = pts[0].lon, maxLon = pts[0].lon;
    const toRad = (d) => (d * Math.PI) / 180;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const ele = Number(p.ele || 0);
      minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat);
      minLon = Math.min(minLon, p.lon); maxLon = Math.max(maxLon, p.lon);
      minEle = Math.min(minEle, ele); maxEle = Math.max(maxEle, ele);
      if (i > 0) {
        const q = pts[i - 1];
        const dLat = toRad(p.lat - q.lat), dLon = toRad(p.lon - q.lon);
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(q.lat)) * Math.cos(toRad(p.lat)) * Math.sin(dLon / 2) ** 2;
        distKm += 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      }
    }
    const dLonSpan = Math.max(0.0001, maxLon - minLon);
    const dLatSpan = Math.max(0.0001, maxLat - minLat);
    const polyline = pts.map((p) => {
      const x = 20 + ((p.lon - minLon) / dLonSpan) * 560;
      const y = 240 - ((p.lat - minLat) / dLatSpan) * 220;
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    return { count: pts.length, distKm, minEle, maxEle, polyline };
  }

  function parseMarkdownInline(raw) {
    const src = String(raw == null ? '' : raw);
    const out = [];
    const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|_[^_\n]+_|\[[^\]\n]+\]\(([^)\s]+)\))/g;
    let last = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) out.push({ type: 'text', text: src.slice(last, m.index) });
      const tok = m[0];
      if (tok.startsWith('`') && tok.endsWith('`')) {
        out.push({ type: 'code', text: tok.slice(1, -1) });
      } else if ((tok.startsWith('**') && tok.endsWith('**')) || (tok.startsWith('__') && tok.endsWith('__'))) {
        out.push({ type: 'bold', text: tok.slice(2, -2) });
      } else if (tok.startsWith('~~') && tok.endsWith('~~')) {
        out.push({ type: 'strike', text: tok.slice(2, -2) });
      } else if ((tok.startsWith('*') && tok.endsWith('*')) || (tok.startsWith('_') && tok.endsWith('_'))) {
        out.push({ type: 'italic', text: tok.slice(1, -1) });
      } else if (tok.startsWith('[')) {
        const sep = tok.indexOf('](');
        const label = sep >= 0 ? tok.slice(1, sep) : tok;
        const href = String(m[2] || '').trim();
        const safeHref = /^(?:https?:\/\/|mailto:|#)/i.test(href) ? href : '';
        if (safeHref) out.push({ type: 'link', text: label, href: safeHref });
        else out.push({ type: 'text', text: label });
      } else {
        out.push({ type: 'text', text: tok });
      }
      last = m.index + tok.length;
    }
    if (last < src.length) out.push({ type: 'text', text: src.slice(last) });
    return out.length ? out : [{ type: 'text', text: src }];
  }

  function splitMarkdownTableRow(line) {
    let s = String(line || '').trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map((c) => c.trim());
  }

  function isMarkdownTableSep(line) {
    const s = String(line || '').trim();
    if (!s.includes('|') && !s.includes('-')) return false;
    const cells = splitMarkdownTableRow(s);
    return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
  }

  function parseMarkdownBlocks(raw) {
    const lines = String(raw || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const blocks = [];
    let inCode = false;
    let codeLang = '';
    let codeBuf = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (trimmed.startsWith('```')) {
        if (inCode) {
          blocks.push({ type: 'code', lang: codeLang, text: codeBuf.join('\n') });
          codeBuf = [];
          codeLang = '';
          inCode = false;
        } else {
          inCode = true;
          codeLang = trimmed.slice(3).trim().toLowerCase();
        }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }
      if (/^######\s+/.test(line)) blocks.push({ type: 'h6', text: line.replace(/^######\s+/, '') });
      else if (/^#####\s+/.test(line)) blocks.push({ type: 'h5', text: line.replace(/^#####\s+/, '') });
      else if (/^####\s+/.test(line)) blocks.push({ type: 'h4', text: line.replace(/^####\s+/, '') });
      else if (/^###\s+/.test(line)) blocks.push({ type: 'h3', text: line.replace(/^###\s+/, '') });
      else if (/^##\s+/.test(line)) blocks.push({ type: 'h2', text: line.replace(/^##\s+/, '') });
      else if (/^#\s+/.test(line)) blocks.push({ type: 'h1', text: line.replace(/^#\s+/, '') });
      else if (/^(?:---|\*\*\*|___)\s*$/.test(trimmed)) blocks.push({ type: 'hr', text: '' });
      else if (line.includes('|') && i + 1 < lines.length && isMarkdownTableSep(lines[i + 1])) {
        const headers = splitMarkdownTableRow(line);
        const rows = [];
        i += 1;
        while (i + 1 < lines.length && lines[i + 1].trim() !== '' && lines[i + 1].includes('|')) {
          i += 1;
          rows.push(splitMarkdownTableRow(lines[i]));
        }
        blocks.push({ type: 'table', headers, rows });
      }
      else if (/^\s*[-*+]\s+\[([ xX])\]\s+/.test(line)) {
        const m = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/);
        blocks.push({ type: 'task', checked: m[1].toLowerCase() === 'x', text: m[2] });
      }
      else if (/^\s*[-*+]\s+/.test(line)) blocks.push({ type: 'li', text: line.replace(/^\s*[-*+]\s+/, '') });
      else if (/^\s*\d+\.\s+/.test(line)) blocks.push({ type: 'oli', text: line.replace(/^\s*\d+\.\s+/, '') });
      else if (/^>\s?/.test(line)) blocks.push({ type: 'quote', text: line.replace(/^>\s?/, '') });
      else if (trimmed === '') blocks.push({ type: 'spacer', text: '' });
      else blocks.push({ type: 'p', text: line });
    }
    if (inCode && codeBuf.length) blocks.push({ type: 'code', lang: codeLang, text: codeBuf.join('\n') });
    return blocks;
  }

  // Cálculo de ventana visible para listas virtualizadas (1.000+ archivos sin saturar DOM).
  // Keep the rows under the pointer and keyboard focus mounted across scroll events.
  function createRowWindow(host, buildRow, releaseRow) {
    const before = document.createElement('div');
    const after = document.createElement('div');
    before.style.flex = after.style.flex = 'none';
    host.append(before, after);
    const rows = new Map();
    return ({ start, end, padTop, padBottom }) => {
      before.style.height = padTop + 'px';
      after.style.height = padBottom + 'px';
      for (const [index, row] of rows) {
        if (index < start || index >= end) {
          releaseRow?.(row);
          row.remove();
          rows.delete(index);
        }
      }
      let next = after;
      for (let i = end - 1; i >= start; i--) {
        if (!rows.has(i)) {
          const row = buildRow(i);
          host.insertBefore(row, next);
          rows.set(i, row);
        }
        next = rows.get(i);
      }
    };
  }

  function computeVisibleWindow(total, scrollTop, rowHeight, viewportHeight, overscan) {
    const count = Math.max(0, Math.floor(Number(total) || 0));
    const rh = Math.max(1, Number(rowHeight) || 48);
    const vh = Math.max(rh, Number(viewportHeight) || 480);
    const over = Math.max(0, Math.floor(Number(overscan) || 6));
    const st = Math.max(0, Number(scrollTop) || 0);
    if (count === 0) {
      return { start: 0, end: 0, padTop: 0, padBottom: 0, totalHeight: 0 };
    }
    const first = Math.min(count - 1, Math.floor(st / rh));
    const visible = Math.ceil(vh / rh);
    const start = Math.max(0, first - over);
    const end = Math.min(count, first + visible + over);
    return {
      start,
      end,
      padTop: start * rh,
      padBottom: Math.max(0, (count - end) * rh),
      totalHeight: count * rh
    };
  }

  const _generatedCatalog = (typeof window !== 'undefined' && window.FiderFormatsCatalog)
    ? window.FiderFormatsCatalog
    : (typeof require === 'function' ? require('./formats-generated.js') : null);
  const VIEWER_EXT_MAP = Object.assign({}, (_generatedCatalog && _generatedCatalog.VIEWER_EXT_BASE_MAP) || {}, {
    '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.jfif': 'image', '.jpe': 'image', '.pjpeg': 'image', '.webp': 'image', '.gif': 'image', '.bmp': 'image', '.ico': 'image', '.avif': 'image',
    '.heic': 'image', '.heif': 'image', '.tif': 'image', '.tiff': 'image', '.psd': 'image',
    '.txt': 'text', '.log': 'text', '.js': 'text', '.mjs': 'text', '.cjs': 'text', '.ts': 'text', '.tsx': 'text', '.jsx': 'text',
    '.go': 'text', '.py': 'text', '.css': 'text', '.scss': 'text', '.less': 'text', '.sass': 'text', '.styl': 'text', '.pcss': 'text',
    '.xml': 'text', '.yml': 'text', '.yaml': 'text', '.ini': 'text', '.cfg': 'text', '.conf': 'text', '.toml': 'text', '.env': 'text',
    '.sh': 'text', '.bash': 'text', '.zsh': 'text', '.fish': 'text', '.ps1': 'text', '.psm1': 'text', '.psd1': 'text', '.bat': 'text', '.cmd': 'text',
    '.sql': 'text', '.c': 'text', '.h': 'text', '.cpp': 'text', '.hpp': 'text', '.cc': 'text', '.cs': 'text', '.rs': 'text',
    '.java': 'text', '.kt': 'text', '.kts': 'text', '.rb': 'text', '.php': 'text', '.swift': 'text', '.dart': 'text', '.lua': 'text',
    '.vue': 'text', '.svelte': 'text', '.astro': 'text', '.prisma': 'text', '.gradle': 'text', '.properties': 'text',
    '.graphql': 'text', '.gql': 'text', '.proto': 'text', '.m3u': 'text', '.m3u8': 'text', '.srt': 'text', '.vtt': 'text',
    '.ass': 'text', '.ssa': 'text', '.lrc': 'text', '.nfo': 'text',
    '.rst': 'text', '.adoc': 'text', '.asciidoc': 'text', '.tex': 'text', '.bib': 'text', '.org': 'text',
    '.jsonc': 'text', '.json5': 'text', '.ndjson': 'text', '.tf': 'text', '.tfvars': 'text', '.hcl': 'text',
    '.nix': 'text', '.zig': 'text', '.nim': 'text', '.ex': 'text', '.exs': 'text', '.erl': 'text', '.hrl': 'text',
    '.hs': 'text', '.lhs': 'text', '.ml': 'text', '.mli': 'text', '.fs': 'text', '.fsx': 'text', '.fsi': 'text',
    '.clj': 'text', '.cljs': 'text', '.cljc': 'text', '.edn': 'text', '.scala': 'text', '.sc': 'text', '.groovy': 'text',
    '.r': 'text', '.jl': 'text', '.m': 'text', '.mm': 'text', '.pl': 'text', '.pm': 'text',
    '.pas': 'text', '.pp': 'text', '.f90': 'text', '.f95': 'text', '.f03': 'text', '.asm': 'text', '.s': 'text', '.nasm': 'text',
    '.wat': 'text', '.v': 'text', '.sv': 'text', '.vhd': 'text', '.vhdl': 'text', '.sol': 'text',
    '.wgsl': 'text', '.glsl': 'text', '.vert': 'text', '.frag': 'text', '.hlsl': 'text', '.metal': 'text',
    '.cu': 'text', '.cuh': 'text', '.ino': 'text', '.vb': 'text', '.vbs': 'text', '.awk': 'text', '.sed': 'text',
    '.cmake': 'text', '.mk': 'text', '.make': 'text', '.ninja': 'text', '.bazel': 'text', '.bzl': 'text',
    '.csproj': 'text', '.vbproj': 'text', '.fsproj': 'text', '.sln': 'text', '.xaml': 'text', '.plist': 'text',
    '.editorconfig': 'text', '.gitignore': 'text', '.gitattributes': 'text', '.dockerignore': 'text', '.npmrc': 'text',
    '.htaccess': 'text', '.lock': 'text', '.mod': 'text', '.sum': 'text', '.inf': 'text', '.reg': 'text',
    '.diff': 'diff', '.patch': 'diff',
    '.ipynb': 'notebook',
    '.md': 'markdown', '.markdown': 'markdown', '.mdx': 'markdown', '.mdown': 'markdown', '.mkd': 'markdown', '.rmd': 'markdown', '.qmd': 'markdown',
    '.xps': 'xps', '.oxps': 'xps',
    '.json': 'json', '.jsonl': 'json',
    '.csv': 'csv', '.tsv': 'csv',
    '.pdf': 'pdf',
    '.mp3': 'audio', '.wav': 'audio', '.ogg': 'audio', '.oga': 'audio', '.m4a': 'audio', '.m4b': 'audio', '.flac': 'audio', '.aac': 'audio', '.opus': 'audio', '.amr': 'audio', '.wma': 'audio', '.aiff': 'audio',
    '.mp4': 'video', '.m4v': 'video', '.webm': 'video', '.ogv': 'video', '.mov': 'video', '.mkv': 'video', '.3gp': 'video', '.avi': 'video', '.wmv': 'video',
    '.html': 'isolated-web', '.htm': 'isolated-web', '.svg': 'isolated-web',
    '.zip': 'archive', '.tar': 'archive', '.gz': 'archive', '.tgz': 'archive', '.rar': 'archive', '.7z': 'archive', '.xz': 'archive',
    '.apk': 'apk',
    '.epub': 'epub',
    '.cbz': 'cbz', '.cbr': 'cbz', '.cb7': 'cbz',
    '.xlsx': 'xlsx', '.xls': 'xlsx', '.ods': 'xlsx', '.xlsm': 'xlsx', '.xlsb': 'xlsx', '.fods': 'xlsx',
    '.docx': 'docx', '.docm': 'docx', '.dotx': 'docx',
    '.pptx': 'pptx', '.pptm': 'pptx', '.ppsx': 'pptx', '.potx': 'pptx', '.ppt': 'pptx', '.pps': 'pptx', '.pot': 'pptx',
    '.odt': 'odt',
    '.odp': 'odp',
    '.rtf': 'rtf',
    '.pub': 'legacy-office', '.doc': 'legacy-office',
    '.glb': 'model3d', '.gltf': 'model3d', '.stl': 'model3d', '.obj': 'model3d',
    '.sqlite': 'sqlite', '.sqlite3': 'sqlite', '.db': 'sqlite',
    '.vcf': 'contact-cal', '.ics': 'contact-cal',
    '.eml': 'eml',
    '.ttf': 'font', '.otf': 'font', '.woff': 'font', '.woff2': 'font',
    '.gpx': 'gpx',
    '.mmd': 'diagram', '.mermaid': 'diagram', '.excalidraw': 'diagram'
  });

  const VIEWER_EXACT_NAMES = new Set([
    'readme', 'license', 'notice', 'makefile', 'dockerfile', 'containerfile',
    'jenkinsfile', 'vagrantfile', 'procfile', 'gemfile', 'rakefile', 'brewfile',
    'justfile', 'taskfile', 'changelog', 'contributing', 'authors', 'codeowners',
    '.prettierrc', '.eslintrc', '.babelrc', '.editorconfig', '.gitignore',
    '.gitattributes', '.dockerignore', '.npmrc', '.htaccess'
  ]);

  function classifyViewerExtension(name) {
    const s = String(name || '');
    const base = s.replace(/\\/g, '/').split('/').pop().toLowerCase();
    if (!base) return 'unsupported';
    if (VIEWER_EXACT_NAMES.has(base) || base.startsWith('.env')) return 'text';
    const dot = base.lastIndexOf('.');
    if (dot < 0) return 'unsupported';
    const ext = base.slice(dot);
    return VIEWER_EXT_MAP[ext] || 'unsupported';
  }

  function buildViewerQueue(entries, currentRelPath, opts) {
    const o = opts || {};
    const allTypes = !!o.allTypes;
    const classify = typeof o.classifyFn === 'function'
      ? o.classifyFn
      : (e) => (e && e.viewerId) || classifyViewerExtension((e && (e.name || e.relPath)) || '');
    const list = Array.isArray(entries) ? entries.filter((e) => e && !e.isDir && e.relPath) : [];
    const curRel = String(currentRelPath || '');
    const curEntry = list.find((e) => e.relPath === curRel) || null;
    const curType = curEntry ? String(classify(curEntry) || 'unsupported') : '';

    const items = allTypes
      ? list.slice()
      : list.filter((e) => e.relPath === curRel || String(classify(e) || 'unsupported') === curType);

    if (curEntry && !items.some((e) => e.relPath === curRel)) {
      items.unshift(curEntry);
    }
    const index = curEntry ? items.findIndex((e) => e.relPath === curRel) : -1;
    return {
      items,
      index,
      total: items.length,
      prev: index > 0 ? items[index - 1] : null,
      next: index >= 0 && index + 1 < items.length ? items[index + 1] : null,
      viewerType: allTypes ? 'all' : curType
    };
  }

  function computeContainRect(availW, availH, aspectRatio) {
    const aw = Math.max(0, Number(availW) || 0);
    const ah = Math.max(0, Number(availH) || 0);
    const ar = Number(aspectRatio) > 0 ? Number(aspectRatio) : (16 / 9);
    if (aw <= 0) return { width: 0, height: 0 };
    if (ah <= 0) return { width: Math.round(aw), height: Math.round(aw / ar) };
    let w = aw;
    let h = w / ar;
    if (h > ah) {
      h = ah;
      w = h * ar;
    }
    return {
      width: Math.max(1, Math.round(w)),
      height: Math.max(1, Math.round(h))
    };
  }

  function computeTableAutoFitScale(availW, tableW, minScale) {
    const aw = Number(availW) || 0;
    const tw = Number(tableW) || 0;
    const minS = Number(minScale) > 0 ? Math.min(1, Number(minScale)) : 0.58;
    if (aw <= 0 || tw <= 0 || tw <= aw) return 1;
    return Math.max(minS, Math.min(1, Math.round((aw / tw) * 1000) / 1000));
  }

  function buildResponsiveIframeSrcdoc(rawHtml, opts) {
    const o = opts || {};
    const csp = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:;";
    const stripped = String(rawHtml == null ? '' : rawHtml).replace(/<script\b[\s\S]*?<\/script>/gi, '');

    if (o.isSvg) {
      let svgMarkup = stripped;
      const tagMatch = svgMarkup.match(/<svg\b[^>]*>/i);
      if (tagMatch) {
        let openTag = tagMatch[0];
        if (!/\bviewBox\s*=/i.test(openTag)) {
          const wm = openTag.match(/\bwidth\s*=\s*["']?\s*([0-9.]+)(?:px)?\s*["']?/i);
          const hm = openTag.match(/\bheight\s*=\s*["']?\s*([0-9.]+)(?:px)?\s*["']?/i);
          const vw = wm ? parseFloat(wm[1]) : 0;
          const vh = hm ? parseFloat(hm[1]) : 0;
          if (vw > 0 && vh > 0) {
            openTag = openTag.replace(/>$/, ' viewBox="0 0 ' + vw + ' ' + vh + '">');
            svgMarkup = svgMarkup.replace(tagMatch[0], openTag);
          }
        }
      }
      const svgCss =
        'html,body{margin:0;padding:0;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:auto;background:' + (o.background || '#ffffff') + ';box-sizing:border-box}' +
        'svg{max-width:100%!important;max-height:100%!important;width:auto!important;height:auto!important;display:block;flex:0 1 auto}';
      return '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
        '<style>' + svgCss + '</style></head><body>' + svgMarkup + '</body></html>';
    }

    const htmlCss =
      'html,body{margin:0;padding:' + (o.compact ? '8px' : '12px') + ';width:100%;max-width:100%;overflow-x:hidden;box-sizing:border-box;overflow-wrap:anywhere;word-break:break-word;-webkit-text-size-adjust:100%;background:' + (o.background || '#ffffff') + ';color:#1a2430;font-family:system-ui,-apple-system,sans-serif}' +
      '*{box-sizing:border-box;max-width:100%}' +
      'img,svg,video,canvas,iframe{max-width:100%!important;height:auto!important}' +
      'table{max-width:100%!important;display:block;overflow-x:auto;border-collapse:collapse}' +
      'pre,code{white-space:pre-wrap!important;word-break:break-word!important;overflow-wrap:anywhere!important}';

    const headInject = '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
      '<style>' + htmlCss + '</style>';

    if (/<html\b/i.test(stripped)) {
      if (/<head\b[^>]*>/i.test(stripped)) {
        return stripped.replace(/<head\b[^>]*>/i, (m) => m + headInject);
      }
      if (/<body\b[^>]*>/i.test(stripped)) {
        return stripped.replace(/<body\b[^>]*>/i, (m) => '<head><meta charset="utf-8">' + headInject + '</head>' + m);
      }
      return '<!doctype html><html lang="es"><head><meta charset="utf-8">' + headInject + '</head><body>' + stripped + '</body></html>';
    }
    return '<!doctype html><html lang="es"><head><meta charset="utf-8">' + headInject + '</head><body>' + stripped + '</body></html>';
  }

  function renderFormatChoices(host, choices, selected, choose) {
    host.replaceChildren();
    const all = { id: '', label: uiText('Todos los formatos'), count: choices.reduce((n, item) => n + item.count, 0) };
    for (const item of [all, ...choices]) {
      if (item.id && !item.count && selected !== item.id) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'format-option';
      button.dataset.format = item.id;
      button.setAttribute('aria-pressed', String(selected === item.id));
      const badge = document.createElement('span');
      badge.className = 'format-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = item.hint?.split(' ')[0].slice(0, 4) || '☰';
      const label = document.createElement('span');
      label.textContent = uiText(item.label);
      if (item.hint && item.hint !== item.label) {
        const hint = document.createElement('small');
        hint.textContent = item.hint;
        label.append(hint);
      }
      const count = document.createElement('span');
      count.textContent = String(item.count);
      button.append(badge, label, count);
      button.onclick = () => choose(item.id);
      host.append(button);
    }
  }

  const FILTER_CATEGORIES = [
    { id: '', label: uiText('Todos') },
    { id: 'image', label: uiText('Imágenes') },
    { id: 'pdf', label: 'PDF' },
    { id: 'docs', label: 'Docs' },
    { id: 'ebook', label: uiText('Libros') },
    { id: 'audio', label: 'Audio' },
    { id: 'video', label: 'Video' },
    { id: 'archive', label: 'ZIP/Arch.' },
    { id: 'code', label: uiText('Código') },
    { id: 'other', label: uiText('Otros') }
  ];

  const SORT_PRESETS = [
    { value: 'name:0', label: uiText('Nombre (A–Z)'), sortBy: 'name', desc: false },
    { value: 'name:1', label: uiText('Nombre (Z–A)'), sortBy: 'name', desc: true },
    { value: 'date:1', label: uiText('Más nuevo'), sortBy: 'date', desc: true },
    { value: 'date:0', label: uiText('Más viejo'), sortBy: 'date', desc: false },
    { value: 'size:1', label: uiText('Más pesado'), sortBy: 'size', desc: true },
    { value: 'size:0', label: uiText('Más liviano'), sortBy: 'size', desc: false },
    { value: 'type:0', label: uiText('Tipo'), sortBy: 'type', desc: false }
  ];

  function parseSortPreset(val) {
    const raw = String(val || 'name:0');
    const parts = raw.split(':');
    const sortBy = ['name', 'date', 'size', 'type'].includes(parts[0]) ? parts[0] : 'name';
    return { sortBy, desc: parts[1] === '1' };
  }

  function friendlyFileBadge(entry) {
    if (!entry) return { label: 'FILE', tone: 'doc', icon: '📄' };
    const ext = String(entry.ext || '').toLowerCase();
    const cat = String(entry.category || '').toLowerCase();
    if (cat === 'pdf' || ext === '.pdf') return { label: 'PDF', tone: 'pdf', icon: 'PDF' };
    if (cat === 'image') return { label: ext.replace(/^\./, '').toUpperCase().slice(0, 4) || 'IMG', tone: 'image', icon: '🖼' };
    if (cat === 'audio') return { label: ext.replace(/^\./, '').toUpperCase().slice(0, 4) || 'AUD', tone: 'audio', icon: '♪' };
    if (cat === 'video') return { label: ext.replace(/^\./, '').toUpperCase().slice(0, 4) || 'VID', tone: 'video', icon: '▶' };
    if (cat === 'ebook') return { label: ext.replace(/^\./, '').toUpperCase().slice(0, 4) || 'LIB', tone: 'ebook', icon: '📖' };
    if (cat === 'archive') return { label: ext.replace(/^\./, '').toUpperCase().slice(0, 4) || 'ZIP', tone: 'archive', icon: '🗜' };
    if (cat === 'office') {
      if (/^\.(xlsx?|xlsm|xlsb|ods|fods)$/.test(ext)) return { label: 'XLS', tone: 'sheet', icon: '▦' };
      if (/^\.(pptx?|pps|pot|odp)$/.test(ext)) return { label: 'PPT', tone: 'slide', icon: '◫' };
      return { label: 'DOC', tone: 'doc', icon: 'W' };
    }
    if (cat === 'markdown' || cat === 'web' || cat === 'data' || cat === 'text') {
      if (['.md', '.markdown', '.txt', '.log', '.rst'].includes(ext)) return { label: ext === '.txt' ? 'TXT' : 'MD', tone: 'text', icon: '≡' };
      if (['.json', '.jsonl', '.csv', '.tsv', '.yaml', '.yml', '.xml', '.toml', '.sql'].includes(ext)) return { label: ext.replace(/^\./, '').toUpperCase().slice(0, 4), tone: 'code', icon: '{}' };
      return { label: ext ? ext.replace(/^\./, '').toUpperCase().slice(0, 4) : 'TXT', tone: 'code', icon: '</>' };
    }
    // Binarios / formatos sin lector: ícono limpio genérico (evita etiquetas truncadas tipo OCULT / QWERT).
    return { label: 'BIN', tone: 'other', icon: '📄' };
  }

  function friendlyFileTypeLabel(entry) {
    if (!entry) return uiText('Archivo');
    if (entry.isDir) return uiText('Carpeta');
    const ext = String(entry.ext || '').replace(/^\./, '').toUpperCase();
    const cat = String(entry.category || '').toLowerCase();
    if (cat === 'image') return ext ? (uiText('Imagen ') + ext) : uiText('Imagen');
    if (cat === 'pdf') return 'PDF';
    if (cat === 'audio') return ext ? ('Audio ' + ext) : 'Audio';
    if (cat === 'video') return ext ? ('Video ' + ext) : 'Video';
    if (cat === 'ebook') return ext ? (uiText('Libro ') + ext) : uiText('Libro');
    if (cat === 'archive') return ext ? (uiText('Archivo ') + ext) : uiText('Comprimido');
    if (cat === 'office') return ext ? (uiText('Documento ') + ext) : uiText('Documento Office');
    if (cat === 'markdown') return 'Markdown';
    if (cat === 'data') return ext ? (uiText('Datos ') + ext) : uiText('Datos');
    if (cat === 'web') return ext ? ('Web ' + ext) : 'Web';
    if (cat === 'text') return ext && ext.length <= 6 ? (uiText('Texto ') + ext) : uiText('Texto');
    return ext && ext.length <= 6 ? ext : uiText('Archivo');
  }

  function formatFolderMeta(entry) {
    if (!entry || !entry.isDir) return '';
    if (typeof entry.itemCount === 'number' && entry.itemCount >= 0) {
      if (entry.itemCount === 0) return uiText('Vacía');
      return entry.itemCount === 1 ? uiText('1 elemento') : (entry.itemCount + uiText(' elementos'));
    }
    if (typeof entry.entries === 'number') {
      return entry.entries === 1 ? uiText('1 elemento') : (entry.entries + uiText(' elementos'));
    }
    return uiText('Carpeta');
  }

  function dateGroupLabel(isoStr, nowMs) {
    const t = Date.parse(isoStr || '');
    if (!Number.isFinite(t)) return uiText('Anteriores');
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const dNow = new Date(now);
    const startToday = new Date(dNow.getFullYear(), dNow.getMonth(), dNow.getDate()).getTime();
    const startYesterday = startToday - 86400000;
    const startWeek = startToday - 6 * 86400000;
    if (t >= startToday) return uiText('Hoy');
    if (t >= startYesterday) return uiText('Ayer');
    if (t >= startWeek) return uiText('Últimos 7 días');
    return uiText('Anteriores');
  }

  function remapRecentPaths(entries, root, source, destination, destinationRoot = root) {
    return entries.flatMap((entry) => {
      const relPath = entry.relPath || '';
      if ((entry._root || root) !== root || (relPath !== source && !relPath.startsWith(source + '/'))) {
        return [entry];
      }
      if (!destination) return [];
      const next = destination + relPath.slice(source.length);
      return [{ ...entry, _root: destinationRoot, relPath: next, absPath: '', name: next.split('/').pop() }];
    });
  }

  return {
    fmtSize,
    iconFor,
    escapeHTML,
    normalizeRelPath,
    srtToVtt,
    parseM3U,
    parseCSV,
    parseVCF,
    parseICS,
    parseGPXPoints,
    computeGPXStats,
    parseMarkdownBlocks,
    parseMarkdownInline,
    createRowWindow,
    computeVisibleWindow,
    computeContainRect,
    computeTableAutoFitScale,
    buildResponsiveIframeSrcdoc,
    classifyViewerExtension,
    buildViewerQueue,
    VIEWER_EXT_MAP,
    FILTER_CATEGORIES,
    renderFormatChoices,
    SORT_PRESETS,
    parseSortPreset,
    friendlyFileBadge,
    friendlyFileTypeLabel,
    formatFolderMeta,
    dateGroupLabel,
    remapRecentPaths
  };
});
