// Builds the home-screen copy of the reader into dist/tablet: a static site that works offline.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.join(__dirname, '..');
const out = path.join(root, 'dist', 'tablet');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'app/src/main/assets/web'), out, { recursive: true });
fs.cpSync(path.join(root, 'tablet'), out, { recursive: true });

function edit(file, pairs) {
  const p = path.join(out, file);
  let s = fs.readFileSync(p, 'utf8');
  for (const [a, b] of pairs) {
    if (s.split(a).length !== 2) throw new Error(`${file}: expected exactly one ${a}`);
    s = s.replace(a, () => b);
  }
  fs.writeFileSync(p, s);
}
edit('index.html', [
  ['<html lang="en">', '<html lang="en" data-app="tablet">'],
  ['<title>', '<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" href="icon-180.png">\n<title>'],
  ['<script src="app.js">', '<script src="local.js"></script>\n<script src="app.js">'],
]);
const files = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
  .map((d) => path.relative(out, path.join(d.parentPath, d.name)).replace(/\\/g, '/')).sort();
const hash = crypto.createHash('sha256');
for (const f of files) hash.update(f).update(fs.readFileSync(path.join(out, f)));
const version = hash.digest('hex').slice(0, 12);
edit('sw.js', [
  ["'__VERSION__'", `'${version}'`],
  ["'__FILES__'", JSON.stringify(['./', ...files.filter((f) => f !== 'sw.js' && f !== 'index.html')])],
]);
console.log(`dist/tablet: ${files.length} files, version ${version}`);
