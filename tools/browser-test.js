// Drives both pages in headless Chrome: node tools/browser-test.js [screenshot-dir]
const { spawn, execFileSync } = require('child_process');
const assert = require('assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.join(__dirname, '..');
const shots = process.argv[2];
const CHROME = process.env.CHROME || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find(fs.existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, f, ms = 8000) {
  const end = Date.now() + ms; let v;
  for (;;) { try { v = await f(); } catch (e) { v = undefined; } if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(40); }
}
const step = (s) => console.log('  ok', s);

async function launch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvspritz-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'about:blank'], { stdio: 'ignore' });
  const port = await until('chrome', () => fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n'), 20000);
  const ws = new WebSocket(`ws://127.0.0.1:${port[0]}${port[1]}`);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const wait = new Map(), errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (wait.has(m.id)) { const [ok, no] = wait.get(m.id); wait.delete(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result); }
  };
  const call = (method, params = {}, sessionId) => new Promise((ok, no) => { wait.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  async function page(url, w = 1180, h = 820) {
    const { browserContextId } = await call('Target.createBrowserContext');
    const { targetId } = await call('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    const c = (m, p) => call(m, p, sessionId);
    await c('Runtime.enable'); await c('Page.enable');
    await c('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await c('Page.navigate', { url });
    const js = async (expression) => {
      const r = await c('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    return {
      js, c,
      click: (s) => js(`document.querySelector(${JSON.stringify(s)}).click()`),
      place: () => js(`+document.querySelector('#scrub').value`),
      text: (s) => js(`document.querySelector(${JSON.stringify(s)}).textContent`),
      hidden: (s) => js(`!document.querySelector(${JSON.stringify(s)}).offsetParent && getComputedStyle(document.querySelector(${JSON.stringify(s)})).display === 'none'`),
      async shot(name) { if (shots) fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from((await c('Page.captureScreenshot')).data, 'base64')); },
    };
  }
  return { page, errors, async close() { const gone = new Promise((r) => proc.once('exit', r));
    ws.send(JSON.stringify({ id: ++id, method: 'Browser.close' })); await Promise.race([gone, sleep(5000)]);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.warn('left behind:', dir); } } };
}

function tvClient(port) { // a second controller: sees what the real TV would be told
  const ws = new WebSocket(`ws://localhost:${port}/ws`), t = { s: null, send: (o) => ws.send(JSON.stringify(o)), close: () => ws.close() };
  ws.onmessage = (e) => { t.s = JSON.parse(e.data); };
  return t;
}
async function mock(port) {
  const p = spawn(process.execPath, [path.join(__dirname, 'mock-tv.js'), port], { stdio: 'ignore' });
  await until('mock TV', async () => (await fetch(`http://localhost:${port}/api/books`)).ok);
  return p;
}

async function withStick(b) {
  const port = 8391; let tvp = await mock(port), tv = tvClient(port);
  try {
    const p = await b.page(`http://localhost:${port}/`);
    await until('book', () => p.place()); assert.equal(await p.place(), 61);
    await p.click('#btnPlay'); await until('TV plays', () => tv.s.playing);
    assert.equal(await p.hidden('#stage'), true); step('TV mode: plays on the TV only');

    await p.click('[data-v=tablet]'); await until('TV paused', () => !tv.s.playing);
    await p.shot('stick-page');
    await p.click('#btnPlay'); await until('stage', async () => !(await p.hidden('#stage')));
    const from = tv.s.index;
    await until('advance', async () => (await p.place()) > from + 3); assert.equal(tv.s.playing, false);
    await p.shot('stick-tablet-reading');
    await p.click('#stageTap'); const at = await p.place(); await sleep(400); assert.equal(await p.place(), at);
    await until('place on TV', () => tv.s.index === at); step('Tablet mode: reads here, TV stays paused, place reaches the TV');

    await p.click('#stageClose'); await p.click('[data-v=tv]'); await sleep(200);
    assert.equal(await p.place(), at); step('back to TV: same place');

    await p.click('[data-v=both]'); await p.click('#btnPlay'); await until('both', async () => tv.s.playing && !(await p.hidden('#stage')));
    await until('same words', async () => (await p.js(`document.querySelector('#stageWord').textContent`)) === tv.s.chunkText);
    await p.click('#stageTap'); await until('paused', () => !tv.s.playing); step('Both: same words, tap pauses the TV');
    await p.click('#stageClose');

    await p.click('[data-v=tablet]'); await p.click('#btnPlay'); await sleep(500);
    tv.send({ cmd: 'play' }); await until('yield', () => p.js(`document.querySelector('#readOn .on').dataset.v === 'tv'`));
    assert.equal(await p.hidden('#stage'), true); const y = tv.s.index; await sleep(500); assert.ok(tv.s.index >= y);
    step('TV started by someone else: tablet yields');
    tv.send({ cmd: 'pause' }); await until('paused', () => !tv.s.playing);

    await p.click('[data-v=tablet]'); await p.click('#btnPlay'); await sleep(300);
    const base = tv.s.index; tvp.kill(); await until('offline', () => p.js(`!document.querySelector('#conn').classList.contains('on')`));
    const d = await p.place(); await until('keeps reading', async () => (await p.place()) > d + 4);
    await p.click('#stageTap'); const off = await p.place(); step('stick unplugged mid-read: tablet keeps going');
    tvp = await mock(port); tv = tvClient(port); await until('tv', () => tv.s);
    // a restarted mock has a new book id, so put the same id and place back is impossible; check it recovers instead
    await until('reconnect', () => p.js(`document.querySelector('#conn').classList.contains('on')`), 15000);
    await until('recovers', async () => (await p.place()) === tv.s.index && (await p.text('#text')).length > 100);
    assert.ok(off > base); step('reconnects to a restarted stick');

    // drop only this page's connection: the unsent place must be delivered
    await p.click('#btnPlay'); await sleep(400);
    await p.c('Network.enable');
    await p.click('#stageTap'); const x = await p.place(); await until('delivered', () => tv.s.index === x);
    await p.js(`localStorage.setItem('pendingPlace', JSON.stringify({ bookId: ${JSON.stringify(tv.s.bookId)}, index: ${x + 7}, base: ${x} }))`);
    await p.c('Page.reload'); await until('sent on connect', () => tv.s.index === x + 7);
    await until('shown', async () => (await p.place()) === x + 7); step('unsent place is delivered on reconnect');
    await p.js(`localStorage.setItem('pendingPlace', JSON.stringify({ bookId: ${JSON.stringify(tv.s.bookId)}, index: 3, base: 1 }))`);
    await p.c('Page.reload'); await until('book', async () => (await p.place()) === x + 7); await sleep(300);
    assert.equal(tv.s.index, x + 7); step('a newer place on the TV wins');

    const n = await b.page(`http://localhost:${port}/`, 820, 1180); await until('book', () => n.place()); await n.shot('stick-portrait');
    const s = await b.page(`http://localhost:${port}/`, 390, 844); await until('book', () => s.place()); await s.shot('stick-phone');
    assert.ok(await s.js(`document.documentElement.scrollWidth <= innerWidth && document.querySelector('#btnSettings').getBoundingClientRect().right <= innerWidth`)); step('fits a phone');
  } finally { tvp.kill(); }
}

async function offlineCopy(b) {
  const dir = path.join(root, 'dist', 'tablet'), sockets = new Set();
  const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
  const srv = http.createServer((q, r) => { // under a sub-path, as on GitHub Pages
    const f = path.join(dir, q.url.replace(/^\/tvSpritz\//, '').split('?')[0] || 'index.html');
    if (!f.startsWith(dir) || !fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
    r.setHeader('Content-Type', mime[f.split('.').pop()] || 'application/octet-stream'); fs.createReadStream(f).pipe(r);
  });
  srv.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise((r) => srv.listen(8392, r));
  const p = await b.page('http://localhost:8392/tvSpritz/');
  const addFile = (sel, name, file) => p.js(`(async () => { const bin = Uint8Array.from(atob(${JSON.stringify(fs.readFileSync(file).toString('base64'))}), c => c.charCodeAt(0));
    const d = new DataTransfer(); d.items.add(new File([bin], ${JSON.stringify(name)})); const i = document.querySelector(${JSON.stringify(sel)}); i.files = d.files; i.dispatchEvent(new Event('change')); })()`);
  await until('saved', async () => (await p.text('#conn span')) === 'Ready offline', 20000);
  assert.equal(await p.hidden('#readOn'), true);
  assert.equal(await p.js(`[...document.querySelectorAll('body *')].some(e => e.offsetParent && [...e.childNodes].some(n => n.nodeType === 3 && /\\bTV\\b/.test(n.data)))`), false);
  await p.shot('offline-empty'); step('saved for offline; no TV wording');
  await addFile('.fileInput', 'moby.txt', path.join(__dirname, 'demo-moby-dick.txt'));
  await until('book', async () => (await p.text('#text')).length > 200);
  await p.click('#btnPlay'); await until('reading', async () => (await p.place()) > 4);
  await p.click('#stageLarger'); await p.click('#stageTap'); const at = await p.place(); await p.shot('offline-paused');
  await p.click('#stageClose'); await p.click('#wpmUp'); await sleep(200); step('adds a book and reads it');

  await new Promise((r) => { srv.close(r); sockets.forEach((s) => s.destroy()); });
  await assert.rejects(fetch('http://localhost:8392/tvSpritz/'));
  await p.c('Page.reload'); await until('offline reload', async () => (await p.place()) === at);
  assert.equal(await p.text('#wpmValue'), '325'); step('server gone, reopened: same book, place and speed');
  await p.click('#btnPlay'); await until('reads offline', async () => (await p.place()) > at + 2); await p.click('#stageClose');
  await until('paused on close', async () => (await p.js(`document.querySelector('#btnPlay').getAttribute('aria-label')`)) === 'Play');

  await addFile('#library .fileInput', 'second.txt', path.join(__dirname, 'sample.txt'));
  await p.click('#btnLibrary'); await until('two books', () => p.js(`document.querySelectorAll('#bookList li').length === 2`));
  await p.shot('offline-library'); const before = await p.place();
  await p.click('[data-open]'); await until('second', async () => (await p.text('#bookTitle .t')) === 'second');
  await p.click('#btnLibrary'); await until('list', () => p.js(`!!document.querySelector('[data-open]') && !document.querySelector('#library').classList.contains('hidden')`)); await sleep(200);
  await p.click('[data-open]'); await until('first again', async () => (await p.place()) === before); step('offline: adds another book, switches, keeps each place');
  // PDFs need their worker file from the offline copy too
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>endobj\n4 0 obj<</Length 56>>stream\nBT /F 18 Tf 20 200 Td (Hello from a paper page.) Tj ET  \nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n');
  const tmp = path.join(os.tmpdir(), 'tvspritz-test.pdf'); fs.writeFileSync(tmp, pdf);
  await addFile('#library .fileInput', 'paper.pdf', tmp); fs.unlinkSync(tmp);
  await until('pdf', async () => /Added “/.test(await p.text('.uploadStatus')) && /paper|PDF/.test(await p.text('#bookList'))); step('offline: PDFs work');
}

(async () => {
  execFileSync(process.execPath, [path.join(__dirname, 'build-tablet.js')], { stdio: 'inherit' });
  const b = await launch(); let failed = false;
  const r = await Promise.allSettled([withStick(b), offlineCopy(b)]);
  r.forEach((x, i) => { if (x.status === 'rejected') { failed = true; console.error('FAILED', ['with stick', 'offline copy'][i], x.reason); } });
  if (b.errors.length) { failed = true; console.error('page errors:', b.errors); }
  await b.close();
  console.log(failed ? 'FAILED' : 'all passed'); process.exit(failed ? 1 : 0);
})();
