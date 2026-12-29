/* Book parsers. Run in the browser (iPad). Output:
 *   { title, author, format, chapters: [{ title, paragraphs: [string] }] }
 * Token rule (must match Tokenizer.kt): words are maximal runs of non-\s characters.
 */
(function (root) {
  'use strict';

  const normalize = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const tokenize = (p) => { const n = normalize(p); return n ? n.split(' ') : []; };

  function cleanBook(book) {
    const chapters = [];
    for (const ch of book.chapters) {
      const paragraphs = ch.paragraphs.map(normalize).filter(Boolean);
      if (paragraphs.length) chapters.push({ title: normalize(ch.title) || `Section ${chapters.length + 1}`, paragraphs });
    }
    return { title: normalize(book.title) || 'Untitled', author: normalize(book.author), format: book.format, chapters };
  }

  const baseName = (name) => name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ');

  // ---------------- TXT ----------------
  function decodeText(buf) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) { return new TextDecoder('windows-1252').decode(buf); }
  }

  const CHAPTER_RE = /^\s*(chapter|book|part|prologue|epilogue)\b[^\n]{0,60}$/i;

  function parseTxtString(text, name) {
    text = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '');
    const hasBlank = /\n[ \t]*\n/.test(text);
    const blocks = hasBlank ? text.split(/\n[ \t]*\n+/) : text.split('\n');
    const chapters = [];
    let cur = { title: 'Start', paragraphs: [] };
    for (const raw of blocks) {
      const b = raw.trim();
      if (!b) continue;
      if (!b.includes('\n') && CHAPTER_RE.test(b)) {
        if (cur.paragraphs.length) chapters.push(cur);
        cur = { title: b, paragraphs: [] };
        continue;
      }
      cur.paragraphs.push(b.replace(/-\n(?=[a-z])/g, '').replace(/\n/g, ' '));
    }
    chapters.push(cur);
    return cleanBook({ title: baseName(name), author: '', format: 'txt', chapters });
  }

  async function parseTxt(file) {
    return parseTxtString(decodeText(await file.arrayBuffer()), file.name);
  }

  // ---------------- EPUB ----------------
  const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ul', 'ol', 'blockquote',
    'pre', 'section', 'article', 'aside', 'header', 'footer', 'dt', 'dd', 'dl', 'table', 'tr', 'td', 'th',
    'tbody', 'thead', 'figure', 'figcaption', 'hr', 'body', 'main', 'nav', 'center']);
  const SKIP = new Set(['script', 'style', 'head', 'svg', 'math', 'rt', 'rp', 'noscript', 'title']);

  function extractParagraphs(body) {
    const out = [];
    let buf = '';
    const flush = () => { const n = normalize(buf); if (n) out.push(n); buf = ''; };
    const walk = (el) => {
      for (const node of el.childNodes) {
        if (node.nodeType === 3) { buf += node.nodeValue; continue; }
        if (node.nodeType !== 1) continue;
        const tag = (node.localName || node.nodeName).toLowerCase();
        if (SKIP.has(tag)) continue;
        if (tag === 'br') { buf += ' '; continue; }
        if (tag === 'img') { continue; }
        if (BLOCK.has(tag)) { flush(); walk(node); flush(); }
        else { walk(node); }
      }
    };
    walk(body);
    flush();
    return out;
  }

  function resolvePath(base, href) {
    href = decodeURIComponent(href.split('#')[0]);
    if (href.startsWith('/')) return href.slice(1);
    const parts = (base ? base.split('/') : []).concat(href.split('/'));
    const out = [];
    for (const p of parts) {
      if (p === '..') out.pop(); else if (p && p !== '.') out.push(p);
    }
    return out.join('/');
  }
  const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

  function parseXml(text, type) {
    const doc = new DOMParser().parseFromString(text, type);
    if (doc.getElementsByTagName('parsererror').length) return null;
    return doc;
  }

  const byLocal = (doc, name) => Array.from(doc.getElementsByTagNameNS('*', name));

  async function parseEpub(file, onProgress) {
    const zip = await JSZip.loadAsync(file);
    const read = (p) => {
      const f = zip.file(p) || zip.file(decodeURI(p));
      if (!f) throw new Error('Missing in EPUB: ' + p);
      return f.async('string');
    };
    const container = parseXml(await read('META-INF/container.xml'), 'application/xml');
    const opfPath = byLocal(container, 'rootfile')[0].getAttribute('full-path');
    const opfDir = dirOf(opfPath);
    const opf = parseXml(await read(opfPath), 'application/xml');

    const title = (byLocal(opf, 'title')[0] || {}).textContent || baseName(file.name);
    const author = (byLocal(opf, 'creator')[0] || {}).textContent || '';

    const manifest = {};
    for (const it of byLocal(opf, 'item')) {
      manifest[it.getAttribute('id')] = {
        href: resolvePath(opfDir, it.getAttribute('href')),
        type: it.getAttribute('media-type') || '',
        props: it.getAttribute('properties') || '',
      };
    }
    const spineEl = byLocal(opf, 'spine')[0];
    const spine = byLocal(opf, 'itemref')
      .filter((r) => r.getAttribute('linear') !== 'no')
      .map((r) => manifest[r.getAttribute('idref')]).filter(Boolean);

    // table of contents: file -> title
    const toc = {};
    try {
      const nav = Object.values(manifest).find((m) => m.props.split(/\s+/).includes('nav'));
      if (nav) {
        const doc = parseXml(await read(nav.href), 'application/xhtml+xml') ||
          new DOMParser().parseFromString(await read(nav.href), 'text/html');
        for (const a of doc.getElementsByTagName('a')) {
          const href = a.getAttribute('href');
          if (!href) continue;
          const p = resolvePath(dirOf(nav.href), href);
          if (!toc[p]) toc[p] = normalize(a.textContent);
        }
      } else if (spineEl && spineEl.getAttribute('toc') && manifest[spineEl.getAttribute('toc')]) {
        const ncxPath = manifest[spineEl.getAttribute('toc')].href;
        const ncx = parseXml(await read(ncxPath), 'application/xml');
        for (const np of byLocal(ncx, 'navPoint')) {
          const label = byLocal(np, 'text')[0];
          const content = byLocal(np, 'content')[0];
          if (!label || !content) continue;
          const p = resolvePath(dirOf(ncxPath), content.getAttribute('src'));
          if (!toc[p]) toc[p] = normalize(label.textContent);
        }
      }
    } catch (e) { console.warn('TOC parse failed', e); }

    const chapters = [];
    for (let i = 0; i < spine.length; i++) {
      const item = spine[i];
      if (onProgress) onProgress(i / spine.length);
      if (!/html|xml/.test(item.type)) continue;
      let text;
      try { text = await read(item.href); } catch (e) { console.warn(e); continue; }
      const doc = parseXml(text, 'application/xhtml+xml') || new DOMParser().parseFromString(text, 'text/html');
      const body = doc.getElementsByTagName('body')[0] || doc.documentElement;
      const paragraphs = extractParagraphs(body);
      if (!paragraphs.length) continue;
      let t = toc[item.href];
      if (!t) {
        const h = body.querySelector && body.querySelector('h1,h2,h3');
        t = h ? normalize(h.textContent) : '';
      }
      chapters.push({ title: t || `Section ${chapters.length + 1}`, paragraphs });
    }
    return cleanBook({ title, author, format: 'epub', chapters });
  }

  // ---------------- PDF ----------------
  async function parsePdf(file, onProgress) {
    const pdfjs = root.pdfjsLib;
    pdfjs.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    let title = baseName(file.name), author = '';
    try {
      const meta = await pdf.getMetadata();
      if (meta.info && meta.info.Title && meta.info.Title.trim().length > 2) title = meta.info.Title;
      if (meta.info && meta.info.Author) author = meta.info.Author;
    } catch (e) { /* ignore */ }

    // outline -> page starts
    const starts = []; // {page, title}
    try {
      const outline = await pdf.getOutline();
      if (outline) {
        for (const o of outline) {
          let dest = o.dest;
          if (typeof dest === 'string') dest = await pdf.getDestination(dest);
          if (!dest) continue;
          const page = await pdf.getPageIndex(dest[0]);
          starts.push({ page, title: o.title });
        }
        starts.sort((a, b) => a.page - b.page);
      }
    } catch (e) { console.warn('outline failed', e); }

    // per page: paragraphs
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      if (onProgress) onProgress((n - 1) / pdf.numPages);
      const page = await pdf.getPage(n);
      const tc = await page.getTextContent();
      pages.push(pageParagraphs(tc.items));
      page.cleanup();
    }

    // merge paragraphs that continue across a page break
    const merged = pages.map((ps) => ps.slice());
    for (let i = 0; i + 1 < merged.length; i++) {
      const a = merged[i], b = merged[i + 1];
      if (!a.length || !b.length) continue;
      const last = a[a.length - 1];
      if (!/[.!?:"”’)]$/.test(last) && /^[a-z]/.test(b[0])) {
        a[a.length - 1] = joinLines(last, b.shift());
      }
    }

    const chapters = [];
    if (starts.length) {
      if (starts[0].page > 0) starts.unshift({ page: 0, title: 'Front matter' });
      for (let k = 0; k < starts.length; k++) {
        const from = starts[k].page, to = k + 1 < starts.length ? starts[k + 1].page : merged.length;
        const paragraphs = [];
        for (let p = from; p < to; p++) paragraphs.push(...merged[p]);
        chapters.push({ title: starts[k].title, paragraphs });
      }
    } else {
      const PER = 10;
      for (let p = 0; p < merged.length; p += PER) {
        const paragraphs = [];
        for (let q = p; q < Math.min(merged.length, p + PER); q++) paragraphs.push(...merged[q]);
        chapters.push({ title: `Pages ${p + 1}–${Math.min(merged.length, p + PER)}`, paragraphs });
      }
    }
    return cleanBook({ title, author, format: 'pdf', chapters });
  }

  function joinLines(a, b) {
    if (/[A-Za-z]-$/.test(a) && /^[a-z]/.test(b)) return a.slice(0, -1) + b;
    return a + ' ' + b;
  }

  function pageParagraphs(items) {
    // group items into lines
    const lines = [];
    let cur = null;
    for (const it of items) {
      if (typeof it.str !== 'string') continue;
      const y = it.transform[5], x = it.transform[4], h = Math.abs(it.transform[3]) || it.height || 10;
      if (!cur || Math.abs(y - cur.y) > h * 0.5) {
        if (cur) lines.push(cur);
        cur = { y, x, h, text: '', right: x };
      }
      if (cur.text && !/\s$/.test(cur.text) && it.str && !/^\s/.test(it.str) && x - cur.right > h * 0.15) cur.text += ' ';
      cur.text += it.str;
      cur.right = x + (it.width || 0);
      if (it.hasEOL) { lines.push(cur); cur = null; }
    }
    if (cur) lines.push(cur);
    const clean = lines.map((l) => ({ ...l, text: normalize(l.text) }))
      .filter((l) => l.text && !/^\d{1,4}$/.test(l.text)); // drop bare page numbers
    if (!clean.length) return [];

    // typical spacing / width / left margin
    const gaps = [];
    for (let i = 1; i < clean.length; i++) {
      const g = clean[i - 1].y - clean[i].y;
      if (g > 0) gaps.push(g);
    }
    gaps.sort((a, b) => a - b);
    const gap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 12;
    const widths = clean.map((l) => l.right - l.x).sort((a, b) => a - b);
    const fullWidth = widths[Math.floor(widths.length * 0.8)] || 1;
    const xs = clean.map((l) => l.x).sort((a, b) => a - b);
    const leftMargin = xs[Math.floor(xs.length * 0.2)] || 0;

    const paras = [];
    let p = '';
    for (let i = 0; i < clean.length; i++) {
      const l = clean[i];
      if (p) {
        const prev = clean[i - 1];
        const vgap = prev.y - l.y;
        const shortPrev = (prev.right - prev.x) < fullWidth * 0.75 && /[.!?:"”’)]$/.test(prev.text);
        const indented = l.x - leftMargin > l.h * 0.8;
        if (vgap > gap * 1.45 || vgap < 0 || shortPrev || (indented && /[.!?:"”’)]$/.test(prev.text))) {
          paras.push(p); p = '';
        }
      }
      p = p ? joinLines(p, l.text) : l.text;
    }
    if (p) paras.push(p);
    return paras;
  }

  async function parseFile(file, onProgress) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (ext === 'epub') return parseEpub(file, onProgress);
    if (ext === 'pdf') return parsePdf(file, onProgress);
    if (ext === 'txt' || ext === 'text' || ext === 'md') return parseTxt(file);
    throw new Error('Unsupported file type: .' + ext);
  }

  const api = { normalize, tokenize, parseFile, parseTxtString, extractParagraphs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Parsers = api;
})(typeof window !== 'undefined' ? window : globalThis);
