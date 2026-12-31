import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const dist = '../../dist/';
const out = dist + 'site/';
const apk = process.argv[2] || 'Fider-android-arm64-prueba-desde-aab.apk';
const files = [
  ['apk', apk, 'Fider-android-arm64.apk', '504b0304'],
  ['exe', 'Fider-setup-windows-amd64.exe', null, '4d5a'],
  ['linux', 'Fider-setup-linux-amd64', null, '7f454c46']
];
let html = readFileSync('index.html', 'utf8');
const sums = [];
mkdirSync(out + 'files', { recursive:true });
for (const [key,source,alias,magic] of files) {
  const data = readFileSync(dist + source);
  const name = alias || source;
  if (!data.subarray(0,magic.length/2).equals(Buffer.from(magic,'hex')) ||
      !html.includes('href="files/' + name + '" download')) throw Error(source);
  const size = (data.length/1e6).toFixed(1).replace('.',',');
  html = html.replace('@' + key + '@',size);
  writeFileSync(out + 'files/' + name,data);
  sums.push(createHash('sha256').update(data).digest('hex') + '  ' + name);
}
for (const asset of ['demo.mp4','site.css']) copyFileSync(asset,out+asset);
for (const image of ['home','pdf']) copyFileSync('../film/shots/es'+image+'.png',out+image+'.png');
copyFileSync('../../assets/fider/app/fider-app-128.png',out+'icon.png');
writeFileSync(out+'files/SHA256SUMS.txt',sums.join('\n')+'\n');
writeFileSync(out+'index.html',html);
console.log('Fider → dist/site/index.html');
