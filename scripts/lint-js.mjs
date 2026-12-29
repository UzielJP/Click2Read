#!/usr/bin/env node
'use strict';
// Lint estático JS cero-dependencias:
// 1. node --check sobre todos los .js/.mjs propios (excluyendo vendor/ y shared/ copias).
// 2. Cero URLs de CDN externas.
// 3. Cero innerHTML en módulos de seguridad estricta (ui-kit, storage-keys, packs-ui, packs/*, tools/*).
// 4. Todos los <script src> y <link rel="stylesheet"> en index.html / mobile/www/*.html existen en disco.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const CDN_RE = /https?:\/\/(cdn\.|unpkg\.com|jsdelivr\.net|cdnjs\.|fonts\.googleapis)/i;

const errors = [];
let checkedFiles = 0;

function walk(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'vendor' || ent.name === 'node_modules' || ent.name === 'shared' || ent.name === 'bundled-packs') continue;
      walk(full, out);
    } else if (ent.isFile() && /\.(js|mjs|cjs)$/.test(ent.name)) {
      out.push(full);
    }
  }
}

const files = [];
walk(path.join(REPO, 'ui/app/frontend'), files);
walk(path.join(REPO, 'mobile/www'), files);
walk(path.join(REPO, 'scripts'), files);
walk(path.join(REPO, 'mobile/scripts'), files);

for (const f of files) {
  const rel = path.relative(REPO, f).replace(/\\/g, '/');
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    errors.push(`SyntaxError en ${rel}: ${err.stderr ? err.stderr.toString().trim() : err.message}`);
  }
  const src = fs.readFileSync(f, 'utf8');
  if (!rel.endsWith('.test.js') && rel !== 'scripts/lint-js.mjs' && CDN_RE.test(src)) {
    errors.push(`CDN prohibido detectado en ${rel}`);
  }
  const strictNoInnerHTML =
    rel === 'ui/app/frontend/ui-kit.js' ||
    rel === 'ui/app/frontend/storage-keys.js' ||
    rel === 'ui/app/frontend/packs-ui.js' ||
    rel.startsWith('ui/app/frontend/packs/') ||
    rel.startsWith('ui/app/frontend/tools/');
  const codeNoComments = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  if (strictNoInnerHTML && /\binnerHTML\b/.test(codeNoComments)) {
    errors.push(`innerHTML prohibido detectado en ${rel}`);
  }
  checkedFiles++;
}

// Verificar que todos los <script src> y <link rel="stylesheet" href> existan en disco
const htmlTargets = [
  { file: 'ui/app/frontend/index.html', base: 'ui/app/frontend' },
  { file: 'mobile/www/index.html', base: 'mobile/www' },
  { file: 'mobile/www/viewer.html', base: 'mobile/www' }
];
let checkedRefs = 0;
for (const h of htmlTargets) {
  const fullHtml = path.join(REPO, h.file);
  if (!fs.existsSync(fullHtml)) { errors.push(`HTML faltante: ${h.file}`); continue; }
  const html = fs.readFileSync(fullHtml, 'utf8');
  const baseDir = path.join(REPO, h.base);
  const re = /<(?:script\b[^>]*\bsrc|link\b[^>]*\brel="stylesheet"[^>]*\bhref)="([^"]+)"/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const ref = m[1].split('?')[0];
    if (/^https?:/i.test(ref)) {
      errors.push(`Referencia externa prohibida en ${h.file}: ${ref}`);
      continue;
    }
    const localRel = ref.replace(/^\.?\//, '');
    const resolved = path.join(baseDir, localRel);
    if (!fs.existsSync(resolved)) {
      errors.push(`Asset faltante referenciado en ${h.file}: ${ref} (${path.relative(REPO, resolved)})`);
    }
    checkedRefs++;
  }
}

// 5. Verificar que los módulos partidos de tools/ no referencien helpers no exportados por tool-common.js
//    ni funciones locales de otros tool-*.js (regresión Bloque C: ReferenceError en Herramientas).
{
  const toolCommonPath = path.join(REPO, 'ui/app/frontend/tools/tool-common.js');
  if (fs.existsSync(toolCommonPath)) {
    const tcSrc = fs.readFileSync(toolCommonPath, 'utf8');
    const expMatch = tcSrc.match(/const __exports\s*=\s*\{([\s\S]*?)\};/);
    const exported = new Set();
    if (expMatch) {
      for (const tok of expMatch[1].split(',')) {
        const name = tok.trim().split(':')[0].trim();
        if (/^[A-Za-z_$][\w$]*$/.test(name)) exported.add(name);
      }
    }
    const requiredToolHelpers = ['getActiveExplorerContext', 'showToast', 'triggerDownloadBlob', 'makeInfoNote', 'makeLabeledInput', 'joinRelPath', 'splitStemExt'];
    for (const h of requiredToolHelpers) {
      if (!exported.has(h)) {
        errors.push(`tool-common.js no exporta el helper requerido: ${h}`);
      }
    }
    const toolDir = path.join(REPO, 'ui/app/frontend/tools');
    const toolConsumers = fs.readdirSync(toolDir)
      .filter((n) => n.endsWith('.js') && n !== 'tool-common.js')
      .map((n) => path.join(toolDir, n))
      .concat([path.join(REPO, 'ui/app/frontend/tools-suite.js')]);
    for (const cf of toolConsumers) {
      const rel = path.relative(REPO, cf).replace(/\\/g, '/');
      const code = fs.readFileSync(cf, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
        .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`/g, "''");
      for (const h of requiredToolHelpers) {
        const useRe = new RegExp(`(?<![.\\w$])${h}\\s*\\(`);
        if (!useRe.test(code)) continue;
        const boundRe = new RegExp(`(?:const|let|var)\\s+${h}\\s*=\\s*C\\.${h}|\\bconst\\s*\\{[^}]*\\b${h}\\b[^}]*\\}\\s*=\\s*C\\b`);
        if (!boundRe.test(code)) {
          errors.push(`${rel} invoca ${h}() sin importarlo desde C (tool-common.js)`);
        }
      }
    }
  }
}


if (errors.length > 0) {
  console.error('lint-js FALLÓ:');
  for (const e of errors) console.error(' - ' + e);
  process.exit(1);
}
console.log(`lint-js OK (${checkedFiles} archivos JS verificados, ${checkedRefs} referencias HTML válidas, 0 CDN, 0 innerHTML inseguro)`);
