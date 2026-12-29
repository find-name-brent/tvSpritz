// Dev-only stand-in for the TV app: serves the controller and fakes the API + WebSocket,
// so the web UI can be worked on without the stick.  Usage: node tools/mock-tv.js [port]
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const P = require('../app/src/main/assets/web/parsers.js');

const WEB = path.join(__dirname, '../app/src/main/assets/web');
const PORT = +process.argv[2] || 8080;
const MIME = { html: 'text/html', js: 'application/javascript', css: 'text/css', woff2: 'font/woff2', json: 'application/json' };

const books = {};
const meta = [];
let settings = {
  wpm: 300, fontSize: 300, wordsPerFlash: 1, maxChars: 16, sentencePause: 2.2, commaPause: 1.5,
  paragraphPause: 2.0, rampUp: true, highlightColor: '#FF3B30', textColor: '#F2F2F2', bgColor: '#000000',
  font: 'sans', bold: false, verticalOffset: 0, pivotPos: 45, showGuides: true, showContext: false, showProgress: true,
};
let cur = null;
const positions = {};

function addBook(b) {
  const id = 'b' + Date.now().toString(36);
  books[id] = { id, ...b };
  const words = b.chapters.reduce((n, c) => n + c.paragraphs.reduce((m, p) => m + P.tokenize(p).length, 0), 0);
  const m = { id, title: b.title, author: b.author, words, chapters: b.chapters.length, format: b.format, added: Date.now() };
  meta.push(m);
  return m;
}
function open(id) {
  const b = books[id]; if (!b) return;
  const words = [], chapterStarts = [];
  for (const c of b.chapters) { chapterStarts.push(words.length); for (const p of c.paragraphs) words.push(...P.tokenize(p)); }
  cur = { id, title: b.title, words, chapterStarts, index: positions[id] || 0, playing: false };
}
function chunkEnd(i) {
  let end = i + 1, len = cur.words[i].length;
  while (end < cur.words.length && end - i < settings.wordsPerFlash && !/[.!?…]["'”’)]*$/.test(cur.words[end - 1])
    && len + 1 + cur.words[end].length <= settings.maxChars) { len += 1 + cur.words[end].length; end++; }
  return end;
}
function state() {
  if (!cur) return { type: 'state', bookId: null, index: 0, chunkEnd: 0, chunkText: '', playing: false, total: 0, chapter: 0, settings };
  const e = chunkEnd(cur.index);
  let ch = 0; cur.chapterStarts.forEach((s, k) => { if (s <= cur.index) ch = k; });
  return { type: 'state', bookId: cur.id, title: cur.title, index: cur.index, chunkEnd: e,
    chunkText: cur.words.slice(cur.index, e).join(' '), playing: cur.playing, total: cur.words.length, chapter: ch, settings };
}
let timer = null;
function tick() {
  clearTimeout(timer);
  if (!cur || !cur.playing) return;
  const e = chunkEnd(cur.index);
  const last = cur.words[e - 1];
  let d = (60000 / settings.wpm) * (e - cur.index);
  if (/[.!?…]["'”’)]*$/.test(last)) d *= settings.sentencePause; else if (/[,;:]$/.test(last)) d *= settings.commaPause;
  timer = setTimeout(() => {
    if (e >= cur.words.length) { cur.playing = false; } else { cur.index = e; positions[cur.id] = e; }
    broadcast(); tick();
  }, d);
}
function boundaries(unit) {
  if (unit === 'chapter') return cur.chapterStarts;
  const b = [0];
  for (let i = 1; i < cur.words.length; i++) if (/[.!?…]["'”’)]*$/.test(cur.words[i - 1])) b.push(i);
  return b;
}
function handle(m) {
  if (m.cmd === 'settings') Object.assign(settings, m.settings);
  else if (m.cmd === 'open') open(m.bookId);
  else if (cur && (m.cmd === 'play' || m.cmd === 'pause')) { cur.playing = m.cmd === 'play'; tick(); }
  else if (cur && m.cmd === 'toggle') { cur.playing = !cur.playing; tick(); }
  else if (cur && m.cmd === 'seek') { cur.index = Math.max(0, Math.min(cur.words.length - 1, m.index)); tick(); }
  else if (cur && m.cmd === 'jump') {
    const b = boundaries(m.unit === 'paragraph' ? 'sentence' : m.unit);
    let k = 0; b.forEach((s, j) => { if (s <= cur.index) k = j; });
    if (m.delta < 0 && cur.index - b[k] > 1) k++;
    cur.index = b[Math.max(0, Math.min(b.length - 1, k + m.delta))]; tick();
  }
  broadcast();
}

// ---- minimal WebSocket (text frames only) ----
const sockets = new Set();
function wsSend(sock, str) {
  const data = Buffer.from(str);
  let hdr;
  if (data.length < 126) hdr = Buffer.from([0x81, data.length]);
  else if (data.length < 65536) { hdr = Buffer.alloc(4); hdr[0] = 0x81; hdr[1] = 126; hdr.writeUInt16BE(data.length, 2); }
  else { hdr = Buffer.alloc(10); hdr[0] = 0x81; hdr[1] = 127; hdr.writeBigUInt64BE(BigInt(data.length), 2); }
  sock.write(Buffer.concat([hdr, data]));
}
function broadcast() { const s = JSON.stringify(state()); for (const k of sockets) wsSend(k, s); }

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/api/books' && req.method === 'GET') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(meta.map((m) => ({ ...m, position: positions[m.id] || 0 }))));
  }
  if (url === '/api/books' && req.method === 'POST') {
    let body = ''; req.setEncoding('utf8');
    req.on('data', (c) => (body += c));
    req.on('end', () => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(addBook(JSON.parse(body)))); });
    return;
  }
  if (url.startsWith('/api/books/')) {
    const id = url.slice(11);
    if (req.method === 'DELETE') {
      delete books[id]; const i = meta.findIndex((m) => m.id === id); if (i >= 0) meta.splice(i, 1);
      if (cur && cur.id === id) cur = null; broadcast(); return res.end('{"ok":true}');
    }
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(books[id] || {}));
  }
  const file = path.join(WEB, url === '/' ? 'index.html' : url);
  if (!file.startsWith(WEB) || !fs.existsSync(file)) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('Content-Type', MIME[file.split('.').pop()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
server.on('upgrade', (req, sock) => {
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  sockets.add(sock);
  wsSend(sock, JSON.stringify(state()));
  let buf = Buffer.alloc(0);
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 2) {
      const op = buf[0] & 15; let len = buf[1] & 127, off = 2;
      if (len === 126) { len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (buf.length < off + 4 + len) return;
      const mask = buf.slice(off, off + 4), payload = buf.slice(off + 4, off + 4 + len);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      buf = buf.slice(off + 4 + len);
      if (op === 8) { sock.end(); return; }
      if (op === 1) { try { handle(JSON.parse(payload.toString())); } catch (e) { console.error(e); } }
    }
  });
  sock.on('close', () => sockets.delete(sock));
  sock.on('error', () => sockets.delete(sock));
});

// seed with the sample book so there's something to look at
if (!process.argv.includes('--empty')) {
  const b = P.parseTxtString(fs.readFileSync(path.join(__dirname, 'demo-moby-dick.txt'), 'utf8'), 'Moby-Dick.txt');
  b.title = 'Moby-Dick'; b.author = 'Herman Melville'; b.format = 'epub';
  const m = addBook(b);
  open(m.id); cur.index = 61; positions[m.id] = 61;
}
server.listen(PORT, () => console.log(`mock TV on http://localhost:${PORT}`));
