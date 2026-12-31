'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('Android identity, F-Droid release and listing agree', () => {
  const gradle = read('mobile/android-app/app/build.gradle.kts');
  const recipe = read('fdroid/app.fider.android.yml');
  for (const key of ['applicationId', 'namespace']) assert.ok(gradle.includes(key + ' = "app.fider.android"'));
  assert.ok(gradle.includes('fiderFdroid') && recipe.includes('fiderFdroid=true'));
  const code = recipe.match(/CurrentVersionCode: (\d+)/)[1];
  assert.ok(gradle.includes('gradleProperty("fiderVersionCode").orElse("' + code + '")'));
  for (const lang of ['es-ES', 'en-US']) {
    const folder = 'fastlane/metadata/android/' + lang + '/';
    assert.equal(read(folder + 'title.txt').trim(), 'Fider');
    assert.ok(read(folder + 'short_description.txt').trim().length <= 80);
    assert.match(read(folder + 'full_description.txt'), /F-Droid/);
    assert.ok(read(folder + 'changelogs/' + code + '.txt').trim());
  }
});

test('All Android vendor files are inventoried with licenses and digests', () => {
  const dir = 'mobile/www/shared/vendor/';
  const files = JSON.parse(read(dir + 'MANIFEST.json')).files;
  const notices = read('mobile/www/THIRD-PARTY-NOTICES.txt');
  const paths = fs.readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name !== 'MANIFEST.json')
    .map(entry => path.relative(path.join(root, dir), path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
  assert.deepEqual(files.map(f => f.file).sort(), paths.sort());
  for (const item of files) {
    const data = fs.readFileSync(path.join(root, dir, item.file));
    assert.equal(crypto.createHash('sha256').update(data).digest('hex'), item.sha256, item.file);
    assert.ok(item.license && item.origin);
    if (item.package !== 'fider-office-fonts') assert.ok(notices.includes(item.package + ' ' + item.version), item.package);
  }
});

test('F-Droid reports unsupported codecs before requesting excluded scripts', async () => {
  const window = { document: { documentElement: { dataset: { fdroid: 'true' } } } };
  vm.runInNewContext(read('mobile/www/shared/vendor-loader.js'), { window });
  for (const method of ['loadLibArchive', 'loadHeic2Any', 'loadSQLJS']) {
    await assert.rejects(window.FiderVendor[method](), /F-Droid/);
  }
});
