'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('AndroidManifest.intents.xml cubre los 21 visores sin duplicados ni MANAGE_EXTERNAL_STORAGE', () => {
  const xml = fs.readFileSync(path.join(__dirname, 'AndroidManifest.intents.xml'), 'utf8');
  const stripped = xml.replace(/<!--[\s\S]*?-->/g, '');

  assert.match(stripped, /<manifest\b/);
  assert.match(stripped, /<\/manifest>/);
  assert.ok(!stripped.includes('MANAGE_EXTERNAL_STORAGE'), 'Abrir con content:// no debe pedir MANAGE_EXTERNAL_STORAGE');

  // Validar acción VIEW + categorías DEFAULT y BROWSABLE.
  assert.match(xml, /android\.intent\.action\.VIEW/);
  assert.match(xml, /android\.intent\.category\.DEFAULT/);
  assert.match(xml, /android\.intent\.category\.BROWSABLE/);
  assert.match(xml, /android\.intent\.action\.SEND"/);
  assert.match(xml, /android\.intent\.action\.SEND_MULTIPLE"/);

  // Extraer todos los mimeType dentro del filtro ACTION_VIEW y verificar sin duplicados.
  const viewBlockMatch = xml.match(/<intent-filter>[\s\S]*?action\.VIEW[\s\S]*?<\/intent-filter>/);
  assert.ok(viewBlockMatch, 'falta intent-filter ACTION_VIEW');
  const viewBlock = viewBlockMatch[0];
  const mimes = [];
  const re = /android:mimeType="([^"]+)"/g;
  let m;
  while ((m = re.exec(viewBlock)) !== null) {
    mimes.push(m[1]);
  }
  const unique = new Set(mimes);
  assert.equal(unique.size, mimes.length, 'hay mimeTypes duplicados en ACTION_VIEW: ' + mimes.join(', '));

  const requiredMimes = [
    'image/*', 'audio/*', 'video/*', 'text/*',
    'application/pdf', 'application/json', 'application/octet-stream',
    'application/zip', 'application/x-tar', 'application/gzip',
    'application/vnd.android.package-archive',
    'application/epub+zip', 'application/vnd.comicbook+zip',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'message/rfc822', 'font/ttf', 'application/gpx+xml'
  ];
  for (const req of requiredMimes) {
    assert.ok(unique.has(req), 'falta mimeType en ACTION_VIEW: ' + req);
  }
});

test('iOS Info.plist.additions.xml declara CFBundleDocumentTypes con LSHandlerRank=Alternate', () => {
  const plist = fs.readFileSync(path.join(__dirname, '../ios/Info.plist.additions.xml'), 'utf8');
  assert.match(plist, /<key>LSSupportsOpeningDocumentsInPlace<\/key>\s*<true\/>/);
  assert.match(plist, /<key>CFBundleDocumentTypes<\/key>/);
  assert.ok(!plist.includes('<string>Owner</string>'), 'iOS Info.plist no puede usar Owner');
  assert.match(plist, /<string>Alternate<\/string>/);
  for (const uti of ['public.image', 'com.adobe.pdf', 'org.openxmlformats.spreadsheetml.sheet', 'org.idpf.epub-container', 'public.audio', 'public.movie']) {
    assert.ok(plist.includes(`<string>${uti}</string>`), 'falta UTI iOS: ' + uti);
  }
});

test('Paso 7: mobile-adapter.js (SAF) fue eliminado y mobile/www/index.html usa el adaptador HTTP compartido', () => {
  const safPath = path.join(__dirname, '../www/mobile-adapter.js');
  assert.equal(fs.existsSync(safPath), false, 'mobile-adapter.js (SAF) debía eliminarse al unificar FileAdapter');

  const html = fs.readFileSync(path.join(__dirname, '../www/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(__dirname, '../www/mobile-app.js'), 'utf8');
  const combined = html + '\n' + appJs;
  assert.ok(!combined.includes('mobile-adapter.js'), 'index.html móvil no debe referenciar mobile-adapter.js');
  assert.ok(html.includes('./shared/file-adapter.js'), 'index.html móvil debe usar ./shared/file-adapter.js');
  assert.ok(html.includes('./mobile-app.js'), 'index.html móvil debe cargar ./mobile-app.js');
  assert.ok(!combined.includes('data-mtab="guest"') && !combined.includes('data-mtab="tools"'), 'index.html móvil no debe tener Salas ni Herramientas en la barra inferior');
  assert.ok(combined.includes('m-viewer-gear-menu') && combined.includes('populateViewerGearTools'), 'móvil debe incluir herramientas en la tuerquita del visor');
  assert.ok(html.includes('id="m-explore-device"'), 'el acceso global debe ofrecerse por separado');
  assert.ok(combined.includes('__CLICK2READ_OPEN_STANDALONE__'), 'mobile-app.js debe manejar content:// suelto');
  assert.ok(combined.includes('__CLICK2READ_ON_BACK__'), 'mobile-app.js debe manejar botón atrás');
});

test('Paso 7: mobile/android-app AndroidManifest.xml, build.gradle.kts y network_security_config.xml cumplen seguridad y 21 visores', () => {
  const manifestPath = path.join(__dirname, '../android-app/app/src/main/AndroidManifest.xml');
  const xml = fs.readFileSync(manifestPath, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const gradleKts = fs.readFileSync(path.join(__dirname, '../android-app/app/build.gradle.kts'), 'utf8');

  // El motor ejecutable debe quedar extraído de los APK directos y de los generados desde el AAB.
  assert.ok(!xml.includes('android:extractNativeLibs'), 'usar useLegacyPackaging = true en build.gradle.kts en vez de android:extractNativeLibs en AndroidManifest.xml');
  assert.match(gradleKts, /useLegacyPackaging\s*=\s*true/);
  assert.match(gradleKts, /useLegacyPackagingFromBundle\.set\(true\)/);
  assert.match(gradleKts, /compileSdk\s*=\s*36/);
  assert.match(gradleKts, /targetSdk\s*=\s*36/);
  assert.match(gradleKts, /compilerOptions\s*\{/);
  assert.ok(!gradleKts.includes('kotlinOptions'), 'no usar kotlinOptions obsoleto; usar compilerOptions');

  assert.match(xml, /android:theme="@style\/Theme\.AppCompat\./);
  assert.match(xml, /android:name="\.Click2ReadEngineService"[\s\S]*?android:exported="false"/);
  assert.doesNotMatch(xml, /FOREGROUND_SERVICE|foregroundServiceType/);
  assert.match(xml, /android:networkSecurityConfig="@xml\/network_security_config"/);
  assert.match(xml, /android:configChanges="[^"]*orientation[^"]*screenSize/);

  const viewBlockMatch = xml.match(/<intent-filter>[\s\S]*?action\.VIEW[\s\S]*?<\/intent-filter>/);
  assert.ok(viewBlockMatch, 'falta ACTION_VIEW en android-app AndroidManifest.xml');
  assert.match(xml, /android:name="\.ViewerActivity"[\s\S]*?android:documentLaunchMode="intoExisting"/, 'Opción B requiere ViewerActivity dedicada con documentLaunchMode=intoExisting');
  const viewerHtml = fs.readFileSync(path.join(__dirname, '../www/viewer.html'), 'utf8');
  assert.ok(viewerHtml.includes('./shared/vendor-loader.js') && viewerHtml.includes('./shared/viewers-extra.js'), 'viewer.html debe cargar vendor-loader.js y viewers-extra.js');
  const mimes = [];
  const re = /android:mimeType="([^"]+)"/g;
  let m;
  while ((m = re.exec(viewBlockMatch[0])) !== null) mimes.push(m[1]);
  assert.equal(new Set(mimes).size, mimes.length, 'mimeTypes duplicados en android-app AndroidManifest.xml');
  assert.ok(mimes.includes('application/pdf') && mimes.includes('application/vnd.android.package-archive') && mimes.includes('application/gpx+xml'));
  assert.ok(mimes.includes('application/vnd.comicbook-rar') && mimes.includes('application/x-mspublisher') && mimes.includes('application/vnd.oasis.opendocument.text'));

  const netSec = fs.readFileSync(path.join(__dirname, '../android-app/app/src/main/res/xml/network_security_config.xml'), 'utf8');
  assert.match(netSec, /<base-config\s+cleartextTrafficPermitted="false"\s*\/>/);
  assert.match(netSec, /<domain\s+includeSubdomains="false">127\.0\.0\.1<\/domain>/);
});

test('Android abre archivos elegidos con OpenDocument y devuelve el control al cancelar', () => {
  const activity = fs.readFileSync(path.join(__dirname,
    '../android-app/app/src/main/java/app/click2read/android/MainActivity.kt'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../www/index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '../www/mobile-app.js'), 'utf8');
  assert.match(activity, /ActivityResultContracts\.OpenDocument\(\)\) \{ uri ->\s*if \(uri == null\) return@registerForActivityResult/);
  assert.match(activity, /Intent\(this, ViewerActivity::class\.java\)[\s\S]*?data = uri[\s\S]*?FLAG_GRANT_READ_URI_PERMISSION/);
  assert.doesNotMatch(activity, /OpenDocumentTree|resolveTreeUriToReadablePath/);
  assert.match(html, /id="m-open-file"[^>]*>Abrir un archivo/);
  assert.match(app, /\$\('m-open-file'\)\.onclick = pickFile/);
});

test('Regresión Kotlin: comentarios de bloque anidados (/* ... */) y llaves balanceadas en mobile/android-app', () => {
  const ktDir = path.join(__dirname, '../android-app/app/src/main/java/app/click2read/android');
  const files = fs.readdirSync(ktDir).filter((f) => f.endsWith('.kt'));
  assert.ok(files.length >= 5, 'se esperaban los archivos Kotlin en ' + ktDir);

  for (const file of files) {
    const src = fs.readFileSync(path.join(ktDir, file), 'utf8');
    let commentDepth = 0;
    let braceDepth = 0;
    let inLineComment = false;
    let inString = false;
    let inTripleString = false;

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      const next = src[i + 1] || '';
      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        continue;
      }
      if (commentDepth > 0) {
        if (ch === '/' && next === '*') { commentDepth++; i++; }
        else if (ch === '*' && next === '/') { commentDepth--; i++; }
        continue;
      }
      if (inTripleString) {
        if (src.slice(i, i + 3) === '"""') { inTripleString = false; i += 2; }
        continue;
      }
      if (inString) {
        if (ch === '\\') { i++; continue; }
        if (ch === '"') inString = false;
        continue;
      }
      if (ch === '/' && next === '/') { inLineComment = true; i++; continue; }
      if (ch === '/' && next === '*') { commentDepth++; i++; continue; }
      if (src.slice(i, i + 3) === '"""') { inTripleString = true; i += 2; continue; }
      if (ch === '"') { inString = true; continue; }
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth--;
      assert.ok(braceDepth >= 0, `${file}: llave '}' sin apertura cerca del índice ${i}`);
    }
    assert.equal(commentDepth, 0, `${file}: comentario de bloque /* sin cerrar (profundidad final ${commentDepth}, revisá /* dentro de KDoc)`);
    assert.equal(braceDepth, 0, `${file}: llaves { } desbalanceadas (profundidad final ${braceDepth})`);
  }
});

test('Click2Read Brand Kit: íconos multiplataforma (Windows/Linux/macOS/Android) y estética Aero 2007 presentes', () => {
  const root = path.join(__dirname, '../..');
  const requiredFiles = [
    'assets/click2read/windows/click2read.ico',
    'assets/click2read/windows/click2read-setup.ico',
    'assets/click2read/windows/click2read-uninstall.ico',
    'assets/click2read/windows/click2read-shortcut.ico',
    'assets/click2read/macos/Click2Read.icns',
    'assets/click2read/linux/click2read.desktop',
    'mobile/android-app/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
    'mobile/android-app/app/src/main/res/mipmap-nodpi/ic_launcher_foreground.png',
    'mobile/android-app/app/src/main/res/mipmap-nodpi/ic_launcher_background.png',
    'mobile/android-app/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png',
    'ui/app/frontend/click2read.css',
    'ui/app/frontend/click2read-shell.js',
    'mobile/www/icon-256.png'
  ];
  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(root, rel)), 'falta recurso Click2Read: ' + rel);
  }
  const mHtml = fs.readFileSync(path.join(root, 'mobile/www/index.html'), 'utf8');
  assert.ok(mHtml.includes('Fider') && !mHtml.includes('AERO 2007'), 'mobile/www/index.html debe mostrar Fider sin banner AERO 2007');
  assert.ok(!mHtml.includes('data-mtab="guest"') && !mHtml.includes('data-mtab="tools"'), 'barra inferior móvil no debe incluir Salas ni Herramientas');
  const dHtml = fs.readFileSync(path.join(root, 'ui/app/frontend/index.html'), 'utf8');
  assert.ok(dHtml.includes('Fider') && dHtml.includes('click2read.css') && dHtml.includes('click2read-shell.js') && !dHtml.includes('AERO 2007'), 'ui/app/frontend/index.html debe mostrar Fider sin banner AERO 2007');
});

test('Factory-Bundled Packs Android: build.gradle.kts, Click2ReadEngineService y LoopbackWebViewClient cableados', () => {
  const gradleKts = fs.readFileSync(path.join(__dirname, '../android-app/app/build.gradle.kts'), 'utf8');
  assert.match(gradleKts, /syncBundledPacksAssets/);
  assert.ok(gradleKts.includes('../../packs'), 'build.gradle.kts debe sincronizar ../../packs en assets del APK');
  assert.ok(gradleKts.includes('**/*.key'), 'build.gradle.kts debe excluir claves privadas .key del APK');

  const engineKt = fs.readFileSync(path.join(__dirname, '../android-app/app/src/main/java/app/click2read/android/Click2ReadEngineService.kt'), 'utf8');
  assert.ok(engineKt.includes('CLICK2READ_BUNDLED_PACKS_DIR'), 'Click2ReadEngineService debe pasar CLICK2READ_BUNDLED_PACKS_DIR al motor Go');
  assert.ok(engineKt.includes('bundled-packs'), 'Click2ReadEngineService debe sincronizar assets/packs hacia filesDir/bundled-packs');

  const clientKt = fs.readFileSync(path.join(__dirname, '../android-app/app/src/main/java/app/click2read/android/LoopbackWebViewClient.kt'), 'utf8');
  assert.ok(clientKt.includes('/packs/serve/'), 'LoopbackWebViewClient debe manejar /packs/serve/');
  assert.ok(clientKt.includes('Cross-Origin-Embedder-Policy'), 'LoopbackWebViewClient debe preservar COEP');
});

test('Regresión Android: LoopbackWebViewClient intercepta TODOS los assets locales de mobile/www/index.html y viewer.html', () => {
  const clientKt = fs.readFileSync(path.join(__dirname, '../android-app/app/src/main/java/app/click2read/android/LoopbackWebViewClient.kt'), 'utf8');
  assert.ok(clientKt.includes('"/mobile-app.js"'), 'LoopbackWebViewClient debe interceptar /mobile-app.js');
  assert.ok(clientKt.includes('"/index.html"'), 'LoopbackWebViewClient debe interceptar /index.html');
  assert.ok(clientKt.includes('path.startsWith("/shared/")'), 'LoopbackWebViewClient debe interceptar /shared/');

  const allowBlock = clientKt.match(/val isBundledAsset\s*=[\s\S]*?if \(isBundledAsset\)/);
  assert.ok(allowBlock, 'se esperaba bloque isBundledAsset en LoopbackWebViewClient.kt');
  const allowSrc = allowBlock[0];

  const exactAllowed = new Set([...allowSrc.matchAll(/path\s*==\s*"([^"]+)"/g)].map((m) => m[1]));
  const prefixAllowed = [...allowSrc.matchAll(/path\.startsWith\("([^"]+)"\)/g)].map((m) => m[1]);
  const isIntercepted = (p) => exactAllowed.has(p) || prefixAllowed.some((pre) => p.startsWith(pre));

  const htmlFiles = ['../www/index.html', '../www/viewer.html'];
  for (const hf of htmlFiles) {
    const html = fs.readFileSync(path.join(__dirname, hf), 'utf8');
    const re = /<(?:script\b[^>]*\bsrc|link\b[^>]*\brel="stylesheet"[^>]*\bhref|img\b[^>]*\bsrc)="([^"]+)"/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const ref = m[1].split('?')[0];
      if (/^(https?:|data:|blob:)/i.test(ref)) continue;
      const webPath = '/' + ref.replace(/^\.?\//, '');
      assert.ok(isIntercepted(webPath), `${hf} referencia ${webPath} pero LoopbackWebViewClient.kt no lo intercepta`);
    }
  }
});
